<?php
declare(strict_types=1);

const EDITOR_USERS = ['Albin', 'Peter', 'Sondre', 'Isak'];

final class EditorRequestError extends RuntimeException {
    public function __construct(string $message, public int $status = 400) { parent::__construct($message); }
}
function editorJson(mixed $value): string {
    return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);
}
function editorNumber(mixed $value): bool { return (is_int($value) || is_float($value)) && is_finite((float)$value); }
function editorKeys(stdClass $value, array $allowed): void {
    foreach (array_keys(get_object_vars($value)) as $key) if (!in_array($key, $allowed, true)) throw new EditorRequestError('Ukjent felt i prosjektet: ' . $key . '.');
}
function editorMap(mixed $value, bool $flags = false): void {
    if (!$value instanceof stdClass) throw new EditorRequestError('Stats eller flagg har feil format.');
    foreach (get_object_vars($value) as $key => $item) if (!preg_match('/^[a-z][a-z0-9_]*$/D', $key) || ($flags ? !is_bool($item) : !editorNumber($item))) throw new EditorRequestError('En stat eller et flagg har ugyldig ID eller verdi.');
}
function editorCondition(mixed $value): void {
    if (!$value instanceof stdClass) throw new EditorRequestError('Et krav har feil format.');
    if (property_exists($value, 'expression')) {
        editorKeys($value, ['expression']);
        // Drafts may contain syntax errors; the client validates before play.
        if (!is_string($value->expression) || strlen($value->expression) > 16384) throw new EditorRequestError('Betingelsen må være tekst på høyst 4096 tegn.');
        return;
    }
    if (property_exists($value, 'variable')) {
        editorKeys($value, ['variable', 'op', 'value']);
        $text = is_string($value->value ?? null);
        if (!is_string($value->variable) || !preg_match('/^[a-z][a-z0-9_]*$/D', $value->variable) || (!$text && !editorNumber($value->value ?? null)) || !in_array($value->op ?? null, $text ? ['eq', 'ne', 'contains', 'not_contains'] : ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'], true)) throw new EditorRequestError('Et variabelkrav har ugyldig verdi eller sammenligning.');
        return;
    }
    $stat = property_exists($value, 'stat');
    editorKeys($value, [$stat ? 'stat' : 'flag', 'op', 'value']);
    $id = $stat ? ($value->stat ?? null) : ($value->flag ?? null);
    if (!is_string($id) || !preg_match('/^[a-z][a-z0-9_]*$/D', $id) || !in_array($value->op ?? null, $stat ? ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'] : ['eq', 'ne'], true) || ($stat ? !editorNumber($value->value ?? null) : !is_bool($value->value ?? null))) throw new EditorRequestError('Et krav har ugyldig verdi eller sammenligning.');
}
function editorEffects(mixed $value): void {
    if (!$value instanceof stdClass) throw new EditorRequestError('Effektene har feil format.');
    editorKeys($value, ['stats', 'score', 'flags', 'variables']);
    if (property_exists($value, 'stats')) editorMap($value->stats);
    if (property_exists($value, 'flags')) editorMap($value->flags, true);
    if (property_exists($value, 'score') && !editorNumber($value->score)) throw new EditorRequestError('Poengeffekten må være et tall.');
    if (property_exists($value, 'variables')) {
        if (!$value->variables instanceof stdClass) throw new EditorRequestError('Variabeleffektene har feil format.');
        foreach (get_object_vars($value->variables) as $id => $item) {
            if (!preg_match('/^[a-z][a-z0-9_]*$/D', $id) || (!is_string($item) && !editorNumber($item))) throw new EditorRequestError('En variabeleffekt har ugyldig ID eller verdi.');
        }
    }
}
function editorDatabase(): PDO {
    // The SQLite option is only available to the local CLI development server.
    $local = getenv('ODAG_EDITOR_SQLITE');
    if (PHP_SAPI === 'cli-server' && $local) {
        return new PDO('sqlite:' . $local, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5]);
    }
    $path = dirname(__DIR__, 3) . '/odag-private/database.php';
    if (!is_readable($path)) throw new EditorRequestError('PHP finner ikke odag-private/database.php ved siden av spillets mappe. Bruk samme private databaseoppsett som hostingtesten.', 503);
    $config = require $path;
    foreach (['host', 'database', 'username', 'password'] as $key) {
        if (!is_array($config) || !isset($config[$key]) || !is_string($config[$key]) || $config[$key] === '') throw new EditorRequestError('Den private databasekonfigurasjonen mangler et påkrevd felt.', 503);
    }
    return new PDO('mysql:host=' . $config['host'] . ';dbname=' . $config['database'] . ';charset=utf8mb4', $config['username'], $config['password'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_TIMEOUT => 5]);
}
function editorSetup(PDO $db): void {
    try { $db->query("SELECT p.id FROM odag_editor_project p LEFT JOIN odag_editor_activity a ON a.name = 'Albin' WHERE p.id = 1"); return; }
    catch (PDOException $error) {
        // Only a missing table triggers setup, never a failed connection or missing rights.
        if (!in_array($error->getCode(), ['42S02', 'HY000'], true)) throw $error;
        if ($error->getCode() === 'HY000' && !str_contains($error->getMessage(), 'no such table')) throw $error;
    }
    $mysql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    $suffix = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
    $db->exec('CREATE TABLE IF NOT EXISTS odag_editor_project (id INTEGER NOT NULL PRIMARY KEY, revision INTEGER NOT NULL, document LONGTEXT NULL, versions LONGTEXT NOT NULL)' . $suffix);
    $db->exec('CREATE TABLE IF NOT EXISTS odag_editor_presence (name VARCHAR(16) NOT NULL PRIMARY KEY, session_id VARCHAR(64) NOT NULL, node_id VARCHAR(200) NULL, seen_at BIGINT NOT NULL)' . $suffix);
    $db->exec('CREATE TABLE IF NOT EXISTS odag_editor_activity (name VARCHAR(16) NOT NULL PRIMARY KEY, changed_at BIGINT NOT NULL, changed_revision INTEGER NOT NULL)' . $suffix);
    $ignore = $mysql ? 'INSERT IGNORE' : 'INSERT OR IGNORE';
    $db->exec($ignore . " INTO odag_editor_project (id, revision, document, versions) VALUES (1, 0, NULL, '{}')");
    $insert = $db->prepare($ignore . ' INTO odag_editor_presence (name, session_id, node_id, seen_at) VALUES (?, ?, NULL, 0)');
    foreach (EDITOR_USERS as $name) $insert->execute([$name, '']);
    $insert = $db->prepare($ignore . ' INTO odag_editor_activity (name, changed_at, changed_revision) VALUES (?, 0, 0)');
    foreach (EDITOR_USERS as $name) $insert->execute([$name]);
}
function editorPresence(PDO $db, stdClass $input): array {
    $rows = $db->query('SELECT p.name, p.session_id, p.node_id, p.seen_at, a.changed_at, a.changed_revision FROM odag_editor_presence p LEFT JOIN odag_editor_activity a ON a.name = p.name')->fetchAll(PDO::FETCH_ASSOC);
    $now = time(); $activity = []; $peers = [];
    foreach ($rows as $row) {
        $online = (int)$row['seen_at'] >= $now - 25;
        $changedAt = (int)($row['changed_at'] ?? 0);
        // An open browser tab is not evidence that someone is still editing.
        $active = $online && $changedAt >= $now - 120;
        $activity[] = ['name' => $row['name'], 'online' => $online, 'active' => $active, 'lastChangedAt' => $changedAt, 'revision' => (int)($row['changed_revision'] ?? 0)];
        if ($active && $row['session_id'] !== $input->session && $row['node_id'] !== null) $peers[] = ['name' => $row['name'], 'nodeId' => $row['node_id']];
    }
    return ['activity' => $activity, 'peers' => $peers];
}
function editorRead(PDO $db, bool $lock = false): array {
    $sql = 'SELECT revision, document, versions FROM odag_editor_project WHERE id = 1';
    if ($lock && $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql') $sql .= ' FOR UPDATE';
    $row = $db->query($sql)->fetch(PDO::FETCH_ASSOC);
    if (!$row) throw new EditorRequestError('Fellesprosjektet mangler i databasen.', 503);
    return ['revision' => (int)$row['revision'], 'project' => $row['document'] === null ? null : json_decode($row['document'], false, 64, JSON_THROW_ON_ERROR), 'versions' => json_decode($row['versions'], false, 64, JSON_THROW_ON_ERROR)];
}
function editorPoll(PDO $db, stdClass $input): array {
    // Unchanged polls never fetch or decode the story document.
    $revision = $db->query('SELECT revision FROM odag_editor_project WHERE id = 1')->fetchColumn();
    if ($revision === false) throw new EditorRequestError('Fellesprosjektet mangler i databasen.', 503);
    if (($input->revision ?? null) === (int)$revision) return ['revision' => (int)$revision];
    return editorRead($db);
}
function editorResponse(array $state, stdClass $input): array {
    $since = $input->revision ?? -1;
    if (($input->delta ?? false) !== true || !is_int($since) || $since < 0 || $since > $state['revision'] || !isset($state['project'])) return $state;
    $entities = editorEntities($state['project']); $changes = [];
    foreach (get_object_vars($state['versions']) as $key => $version) {
        if ($version > $since) $changes[] = ['key' => $key, 'version' => $version, 'value' => $entities[$key] ?? null];
    }
    $result = ['revision' => $state['revision'], 'changes' => $changes];
    // Replacing a project may also reorder its blocks; normal block edits do not.
    if (array_filter($changes, fn($change) => $change['key'] === 'meta')) $result['nodeOrder'] = array_map(fn($node) => $node->id, $state['project']->story->nodes);
    return $result;
}
function editorProject(mixed $project): void {
    if (!$project instanceof stdClass || ($project->format ?? null) !== 1 || ($project->layoutVersion ?? null) !== 2 || !($project->story ?? null) instanceof stdClass || !($project->positions ?? null) instanceof stdClass) throw new EditorRequestError('Prosjektfilen har feil format. Bruk en .odag.json-fil fra editoren.');
    $story = $project->story;
    editorKeys($project, ['format', 'layoutVersion', 'story', 'positions']);
    editorKeys($story, ['schemaVersion', 'id', 'version', 'title', 'description', 'start', 'stats', 'variables', 'initialState', 'nodes']);
    if (property_exists($story, 'variables')) {
        if (!$story->variables instanceof stdClass) throw new EditorRequestError('Variablene har feil format.');
        foreach (get_object_vars($story->variables) as $id => $variable) {
            if (!preg_match('/^[a-z][a-z0-9_]*$/D', $id) || !$variable instanceof stdClass || !is_string($variable->label ?? null) || !in_array($variable->type ?? null, ['text', 'number'], true)) throw new EditorRequestError('En variabel mangler gyldig ID, visningsnavn eller type.');
            editorKeys($variable, ['label', 'type']);
        }
    }
    foreach (['id', 'title', 'start'] as $field) if (!isset($story->$field) || !is_string($story->$field)) throw new EditorRequestError('Prosjektet mangler ' . $field . '.');
    if (($story->schemaVersion ?? null) !== 1 || !is_int($story->version ?? null) || !($story->stats ?? null) instanceof stdClass || !($story->initialState ?? null) instanceof stdClass || !is_array($story->nodes ?? null) || count($story->nodes) < 1 || count($story->nodes) > 2000) throw new EditorRequestError('Historien har feil struktur eller for mange blokker.');
    $initial = $story->initialState;
    editorKeys($initial, ['stats', 'score', 'flags', 'variables']);
    if (property_exists($initial, 'variables')) {
        if (!$initial->variables instanceof stdClass) throw new EditorRequestError('Variabelverdiene har feil format.');
        foreach (get_object_vars($initial->variables) as $id => $value) if (!preg_match('/^[a-z][a-z0-9_]*$/D', $id) || (!is_string($value) && !editorNumber($value))) throw new EditorRequestError('En variabelverdi har feil format.');
    }
    editorMap($initial->stats ?? null); editorMap($initial->flags ?? null, true);
    if (!editorNumber($initial->score ?? null)) throw new EditorRequestError('Startpoengene må være et tall.');
    if (property_exists($story, 'description') && !is_string($story->description)) throw new EditorRequestError('Beskrivelsen må være tekst.');
    foreach (get_object_vars($story->stats) as $key => $stat) {
        if (!preg_match('/^[a-z][a-z0-9_]*$/D', $key) || !$stat instanceof stdClass || !is_string($stat->label ?? null) || !editorNumber($stat->min ?? null) || !editorNumber($stat->max ?? null)) throw new EditorRequestError('En stat mangler visningsnavn eller tallgrenser.');
        editorKeys($stat, ['label', 'min', 'max']);
    }
    $seen = [];
    foreach ($story->nodes as $node) {
        if (!$node instanceof stdClass || !is_string($node->id ?? null) || !preg_match('/^[a-z][a-z0-9_]*$/D', $node->id) || strlen($node->id) > 180 || isset($seen[$node->id]) || !is_string($node->title ?? null) || !in_array($node->type ?? null, ['scene', 'check', 'random', 'end', 'start', 'input'], true)) throw new EditorRequestError('Blokk-ID-er må være unike og bruke små engelske bokstaver, tall og understrek.');
        $seen[$node->id] = true;
        $input = in_array($node->type, ['start', 'input'], true);
        editorKeys($node, $node->type === 'random' ? ['id', 'type', 'title', 'effects', 'probability', 'success', 'failure'] : ($node->type === 'check' ? ['id', 'type', 'title', 'effects', 'cases', 'fallback'] : array_merge(['id', 'type', 'title', 'text', 'time', 'showTime', 'location'], $input ? ['fields', 'next', 'effects'] : ($node->type === 'scene' ? ['choices'] : []))));
        if ($node->type === 'random') {
            if (!editorNumber($node->probability ?? null)) throw new EditorRequestError('Sannsynligheten må være et tall.');
            foreach (['success', 'failure'] as $key) {
                $outcome = $node->$key ?? null;
                if (!$outcome instanceof stdClass || !is_string($outcome->next ?? null)) throw new EditorRequestError('Et tilfeldig utfall mangler neste-blokk-feltet.');
                editorKeys($outcome, ['next', 'effects']);
                if (property_exists($outcome, 'effects')) editorEffects($outcome->effects);
            }
        }
        if ($input) {
            if (!is_array($node->fields ?? null) || !is_string($node->next ?? null)) throw new EditorRequestError('En inndatablokk mangler feltliste eller neste blokk.');
            foreach ($node->fields as $field) {
                if (!$field instanceof stdClass || !is_string($field->variable ?? null) || !is_string($field->prompt ?? null)) throw new EditorRequestError('Et inndatafelt har feil format.');
                editorKeys($field, ['variable', 'prompt']);
            }
        }
        foreach (['time', 'location'] as $field) if (property_exists($node, $field) && !is_string($node->$field)) throw new EditorRequestError('Tid og sted må være tekstfelt.');
        if (property_exists($node, 'showTime') && !is_bool($node->showTime)) throw new EditorRequestError('Vis klokkeslett må være ja eller nei.');
        if (property_exists($node, 'effects')) editorEffects($node->effects);
        if (!in_array($node->type, ['check', 'random'], true) && !is_string($node->text ?? null)) throw new EditorRequestError('En hendelse mangler tekstfelt.');
        if ($node->type === 'scene' && !is_array($node->choices ?? null)) throw new EditorRequestError('En hendelse mangler valglisten.');
        if ($node->type === 'check' && (!is_array($node->cases ?? null) || !($node->fallback ?? null) instanceof stdClass)) throw new EditorRequestError('En betingelse mangler utfall eller Ellers.');
        foreach ($node->choices ?? $node->cases ?? [] as $item) {
            if (!$item instanceof stdClass || !is_string($item->id ?? null) || !is_string($item->next ?? null) || ($node->type === 'scene' && !is_string($item->text ?? null))) throw new EditorRequestError('Et valg eller utfall har feil struktur.');
            editorKeys($item, $node->type === 'scene' ? ['id', 'text', 'next', 'hint', 'showProbability', 'effects', 'availableIf', 'unavailable'] : ['id', 'when', 'next', 'effects']);
            if (property_exists($item, 'showProbability') && !is_bool($item->showProbability)) throw new EditorRequestError('Vis sannsynlighet må være ja eller nei.');
            if (property_exists($item, 'effects')) editorEffects($item->effects);
            if ($node->type === 'check') editorCondition($item->when ?? null);
            if (property_exists($item, 'hint') && !is_string($item->hint)) throw new EditorRequestError('Risikohint må være tekst.');
            if (property_exists($item, 'availableIf') || property_exists($item, 'unavailable')) {
                editorCondition($item->availableIf ?? null);
                if (!($item->unavailable ?? null) instanceof stdClass || !is_string($item->unavailable->reason ?? null) || !in_array($item->unavailable->mode ?? null, ['disable', 'hide'], true)) throw new EditorRequestError('Et sperret valg mangler forklaring eller visningsmåte.');
                editorKeys($item->unavailable, ['mode', 'reason']);
            }
        }
        if ($node->type === 'check') {
            editorKeys($node->fallback, ['next', 'effects']);
            if (!is_string($node->fallback->next ?? null)) throw new EditorRequestError('Ellers mangler neste-blokk-feltet.');
            if (property_exists($node->fallback, 'effects')) editorEffects($node->fallback->effects);
        }
    }
    foreach (get_object_vars($project->positions) as $point) {
        if (!$point instanceof stdClass || !editorNumber($point->x ?? null) || !editorNumber($point->y ?? null)) throw new EditorRequestError('En blokkplassering har feil format.');
        editorKeys($point, ['x', 'y']);
    }
    if (strlen(editorJson($project)) > 2000000) throw new EditorRequestError('Prosjektet er større enn 2 MB.', 413);
}
function editorEntities(stdClass $project): array {
    $meta = clone $project->story; unset($meta->nodes);
    $result = ['meta' => $meta];
    foreach ($project->story->nodes as $node) $result['node:' . $node->id] = (object)['node' => $node, 'position' => $project->positions->{$node->id} ?? null];
    return $result;
}
function editorAssemble(array $entities): stdClass {
    if (!isset($entities['meta']) || !$entities['meta'] instanceof stdClass) throw new EditorRequestError('Historieinnstillinger kan ikke slettes.');
    $story = clone $entities['meta']; $story->nodes = []; $positions = new stdClass();
    foreach ($entities as $key => $value) {
        if ($key === 'meta') continue;
        if (!str_starts_with($key, 'node:') || !$value instanceof stdClass || !($value->node ?? null) instanceof stdClass || $key !== 'node:' . ($value->node->id ?? '')) throw new EditorRequestError('En blokk har feil format.');
        $story->nodes[] = $value->node;
        if (($value->position ?? null) !== null) $positions->{$value->node->id} = $value->position;
    }
    $project = (object)['format' => 1, 'layoutVersion' => 2, 'story' => $story, 'positions' => $positions]; editorProject($project); return $project;
}
function editorWrite(PDO $db, stdClass $input): array {
    $db->beginTransaction();
    try {
        $state = editorRead($db, true);
        $versions = get_object_vars($state['versions']);
        if ($input->action === 'initialize' || $input->action === 'replace') {
            if ($input->action === 'initialize' && $state['project'] !== null) throw new EditorRequestError('En annen har allerede opprettet fellesprosjektet. Last det inn i stedet.', 409);
            if ($input->action === 'replace' && ($input->revision ?? null) !== $state['revision']) throw new EditorRequestError('Prosjektet er endret siden du åpnet det. Last nyeste versjon før du erstatter det.', 409);
            editorProject($input->project ?? null); $project = $input->project;
            $keys = array_unique(array_merge(array_keys($versions), array_keys(editorEntities($project))));
        } else {
            if ($state['project'] === null) throw new EditorRequestError('Fellesprosjektet er ikke opprettet ennå.', 409);
            if (!is_array($input->changes ?? null) || count($input->changes) > 2001) throw new EditorRequestError('Endringslisten har feil format.');
            $entities = editorEntities($state['project']); $keys = [];
            foreach ($input->changes as $change) {
                if (!$change instanceof stdClass || !is_string($change->key ?? null) || !is_int($change->version ?? null) || !property_exists($change, 'value') || in_array($change->key, $keys, true)) throw new EditorRequestError('En endring har feil format.');
                if (($versions[$change->key] ?? 0) !== $change->version) throw new EditorRequestError('En berørt blokk er endret av noen andre. Nyeste versjon lastes inn.', 409);
                $keys[] = $change->key;
                if ($change->value === null) unset($entities[$change->key]); else $entities[$change->key] = $change->value;
            }
            $project = editorAssemble($entities);
        }
        $revision = $state['revision'] + 1;
        // A block version is its latest project revision. Existing counters remain
        // valid until that block changes; new clients first load a full snapshot.
        foreach ($keys as $key) $versions[$key] = $revision;
        $update = $db->prepare('UPDATE odag_editor_project SET revision = ?, document = ?, versions = ? WHERE id = 1');
        $update->execute([$revision, editorJson($project), editorJson((object)$versions)]);
        if ($keys) {
            $activity = $db->prepare('UPDATE odag_editor_activity SET changed_at = ?, changed_revision = ? WHERE name = ?');
            $activity->execute([time(), $revision, $input->user]);
        }
        $db->commit(); return ['revision' => $revision, 'project' => $project, 'versions' => (object)$versions];
    } catch (Throwable $error) { if ($db->inTransaction()) $db->rollBack(); throw $error; }
}
