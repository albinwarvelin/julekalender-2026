<?php
declare(strict_types=1);
namespace Odag\Game;
use PDO;
require_once __DIR__ . '/game-replay.php';

function database(): PDO {
    $local = PHP_SAPI === 'cli-server' ? getenv('ODAG_GAME_SQLITE') : false;
    if ($local) return new PDO('sqlite:' . $local, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5]);
    $path = dirname(__DIR__, 2) . '/odag-private/database.php';
    ensure(is_readable($path), 'PHP finner ikke den private databasekonfigurasjonen.', 503);
    $config = require $path;
    foreach (['host', 'database', 'username', 'password'] as $key) ensure(is_string($config[$key] ?? null) && $config[$key] !== '', 'Databasekonfigurasjonen mangler et felt.', 503);
    return new PDO('mysql:host=' . $config['host'] . ';dbname=' . $config['database'] . ';charset=utf8mb4', $config['username'], $config['password'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_TIMEOUT => 5]);
}
function setup(PDO $db): void {
    try { $db->query('SELECT r.id, n.name_key FROM odag_game_run r LEFT JOIN odag_game_name n ON n.name_key = r.name_key LIMIT 0'); return; } catch (\PDOException $error) { /* First installation. */ }
    $mysql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    $suffix = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin' : '';
    $db->exec('CREATE TABLE IF NOT EXISTS odag_game_name (name_key CHAR(64) NOT NULL PRIMARY KEY, last_number INTEGER NOT NULL)' . $suffix);
    $db->exec('CREATE TABLE IF NOT EXISTS odag_game_run (
        id CHAR(32) NOT NULL PRIMARY KEY, token_hash CHAR(64) NOT NULL, seed BIGINT NOT NULL, story_hash CHAR(64) NOT NULL,
        started_at BIGINT NOT NULL, completed_at BIGINT NULL, first_name VARCHAR(320) NULL, last_name VARCHAR(320) NULL,
        name_key CHAR(64) NULL, round_number INTEGER NULL, score DOUBLE NULL, ending_id VARCHAR(255) NULL,
        history LONGTEXT NULL, variables LONGTEXT NULL, stats LONGTEXT NULL, flags LONGTEXT NULL, route LONGTEXT NULL' .
        ($mysql ? ', INDEX odag_game_ranking (score, completed_at, id)' : '') . ')' . $suffix);
    if (!$mysql) $db->exec('CREATE INDEX IF NOT EXISTS odag_game_ranking ON odag_game_run (score, completed_at, id)');
}
function published(array $config): array {
    $path = PHP_SAPI === 'cli-server' && getenv('ODAG_GAME_STORY') ? getenv('ODAG_GAME_STORY') : $config['storyFile'];
    ensure(is_readable($path), 'Serveren finner ikke den publiserte historien.', 503);
    $source = file_get_contents($path); $story = json_decode($source, true, 64, JSON_THROW_ON_ERROR);
    ensure(($story['schemaVersion'] ?? null) === 1 && isset($story['nodes'], $story['start'], $story['initialState']), 'Den publiserte historien har feil format.', 503);
    return [$story, hash('sha256', $source), $source];
}
function nameVariable(array $story, array $config): string {
    if ($config['nameVariable'] !== null) $id = $config['nameVariable'];
    else {
        $nodes = array_column($story['nodes'], null, 'id'); $next = $story['start']; $seen = []; $id = null;
        while (isset($nodes[$next]) && !isset($seen[$next])) {
            $node = $nodes[$next]; $seen[$next] = true;
            if (!in_array($node['type'], ['start', 'input'], true)) break;
            foreach ($node['fields'] as $field) if (($story['variables'][$field['variable']]['type'] ?? null) === 'text') { $id = $field['variable']; break 2; }
            $next = $node['next'];
        }
    }
    ensure(is_string($id) && ($story['variables'][$id]['type'] ?? null) === 'text', 'Velg fornavnvariabel i server/game-config.php. Automatisk valg krever et tekstspørsmål før første hendelse.', 503);
    return $id;
}
function begin(PDO $db, array $config): array {
    [$story, $hash, $source] = published($config); $variable = nameVariable($story, $config);
    $id = bin2hex(random_bytes(16)); $token = bin2hex(random_bytes(32)); $seed = random_int(0, 4294967295);
    $db->prepare('INSERT INTO odag_game_run (id, token_hash, seed, story_hash, started_at) VALUES (?, ?, ?, ?, ?)')->execute([$id, hash('sha256', $token), $seed, $hash, time()]);
    // Keep JSON objects as objects in the response, including empty effects/maps.
    // The associative arrays above are only for server-side processing.
    return ['enabled' => true, 'runId' => $id, 'token' => $token, 'seed' => $seed, 'story' => json_decode($source, false, 64, JSON_THROW_ON_ERROR),
        'nameVariable' => $variable, 'showLeaderboardOnStart' => $config['showLeaderboardOnStart']];
}
function ownedRun(PDO $db, array $input): array {
    ensure(is_string($input['runId'] ?? null) && preg_match('/^[a-f0-9]{32}$/D', $input['runId']) && is_string($input['token'] ?? null), 'Runden mangler gyldig ID eller lagringsnøkkel.', 403);
    $sql = 'SELECT * FROM odag_game_run WHERE id = ?' . ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '');
    $query = $db->prepare($sql); $query->execute([$input['runId']]); $run = $query->fetch(PDO::FETCH_ASSOC);
    ensure($run && hash_equals($run['token_hash'], hash('sha256', $input['token'])), 'Rundens lagringsnøkkel er ugyldig.', 403); return $run;
}
function nextNumber(PDO $db, string $key): int {
    $insert = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'INSERT IGNORE' : 'INSERT OR IGNORE';
    $db->prepare($insert . ' INTO odag_game_name (name_key, last_number) VALUES (?, 0)')->execute([$key]);
    $db->prepare('UPDATE odag_game_name SET last_number = last_number + 1 WHERE name_key = ?')->execute([$key]);
    $query = $db->prepare('SELECT last_number FROM odag_game_name WHERE name_key = ?'); $query->execute([$key]); return (int)$query->fetchColumn();
}
function rank(PDO $db, array $row): int {
    $query = $db->prepare('SELECT COUNT(*) FROM odag_game_run WHERE completed_at IS NOT NULL AND (score > ? OR (score = ? AND (completed_at < ? OR (completed_at = ? AND id < ?))))');
    $query->execute([$row['score'], $row['score'], $row['completed_at'], $row['completed_at'], $row['id']]); return 1 + (int)$query->fetchColumn();
}
function publicEntry(array $row, int $rank): array {
    return ['id' => $row['id'], 'name' => trim($row['first_name'] . ' ' . $row['last_name']) . ' ' . $row['round_number'],
        'score' => (float)$row['score'], 'rank' => $rank, 'roundNumber' => (int)$row['round_number']];
}
function result(PDO $db, string $id): array {
    $query = $db->prepare('SELECT id, first_name, last_name, round_number, score, completed_at FROM odag_game_run WHERE id = ?'); $query->execute([$id]); $row = $query->fetch(PDO::FETCH_ASSOC);
    return ['entry' => publicEntry($row, rank($db, $row))];
}
function finish(PDO $db, array $input, array $config): array {
    $db->beginTransaction();
    try {
        $run = ownedRun($db, $input);
        if ($run['completed_at'] === null) {
            [$story, $hash] = published($config); ensure(hash_equals($run['story_hash'], $hash), 'Historiefilen er endret underveis. Denne runden kan ikke rangeres.', 409);
            ensure(is_array($input['history'] ?? null), 'Runden mangler handlingshistorikk.');
            $game = replay($story, (int)$run['seed'], $input['history']); $variable = nameVariable($story, $config); $first = null;
            foreach ($game->state['history'] as $action) if (isset($action['values']) && property_exists($action['values'], $variable)) { $first = $action['values']->$variable; break; }
            $first ??= $story['initialState']['variables'][$variable] ?? null;
            ensure(is_string($first), 'Runden mangler fornavnet fra starten.'); $first = displayName($first);
            $key = hash('sha256', normalize($first)); $number = nextNumber($db, $key);
            $update = $db->prepare('UPDATE odag_game_run SET completed_at = ?, first_name = ?, last_name = ?, name_key = ?, round_number = ?, score = ?, ending_id = ?, history = ?, variables = ?, stats = ?, flags = ?, route = ? WHERE id = ?');
            $state = $game->state;
            $update->execute([time(), $first, '', $key, $number, $state['score'], $state['nodeId'], json($state['history']), json((object)$state['variables']), json((object)$state['stats']), json((object)$state['flags']), json($game->route), $run['id']]);
        }
        $db->commit(); return result($db, $run['id']);
    } catch (\Throwable $error) { if ($db->inTransaction()) $db->rollBack(); throw $error; }
}
function surname(PDO $db, array $input): array {
    ensure(is_string($input['surname'] ?? null), 'Skriv et etternavn.'); $last = displayName($input['surname'], true);
    $db->beginTransaction();
    try {
        $run = ownedRun($db, $input); ensure($run['completed_at'] !== null, 'Fullfør runden før du legger til etternavn.');
        $key = hash('sha256', normalize(trim($run['first_name'] . ' ' . $last)));
        if ($key !== $run['name_key']) {
            $number = nextNumber($db, $key);
            $db->prepare('UPDATE odag_game_run SET last_name = ?, name_key = ?, round_number = ? WHERE id = ?')->execute([$last, $key, $number, $run['id']]);
        }
        $db->commit(); return result($db, $run['id']);
    } catch (\Throwable $error) { if ($db->inTransaction()) $db->rollBack(); throw $error; }
}
function listing(PDO $db, array $input): array {
    $limit = array_key_exists('limit', $input) ? $input['limit'] : 3;
    ensure($limit === null || (is_int($limit) && $limit >= 1 && $limit <= 100), 'Ugyldig størrelse på topplisten.');
    $rows = $db->query('SELECT id, first_name, last_name, round_number, score, completed_at FROM odag_game_run WHERE completed_at IS NOT NULL ORDER BY score DESC, completed_at ASC, id ASC' . ($limit === null ? '' : ' LIMIT ' . $limit))->fetchAll(PDO::FETCH_ASSOC);
    $entries = []; foreach ($rows as $index => $row) $entries[] = publicEntry($row, $index + 1);
    return ['entries' => $entries];
}
function route(PDO $db, array $input): array {
    ensure(($input['confirmSpoilers'] ?? false) === true, 'Bekreft spoilervarselet før du åpner ruten.');
    ensure(is_string($input['id'] ?? null), 'Velg en runde.');
    $query = $db->prepare('SELECT route FROM odag_game_run WHERE id = ? AND completed_at IS NOT NULL'); $query->execute([$input['id']]); $row = $query->fetchColumn();
    ensure($row !== false, 'Runden finnes ikke.', 404);
    // No history, input values, variables, token or final state in public replies.
    return ['titles' => array_column(json_decode($row, true, 64, JSON_THROW_ON_ERROR), 'title')];
}
