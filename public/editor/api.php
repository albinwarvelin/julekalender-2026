<?php
declare(strict_types=1);
require __DIR__ . '/server/store.php';
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Allow: POST'); throw new EditorRequestError('Bruk POST.', 405); }
    if (!str_starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) throw new EditorRequestError('Send JSON.', 415);
    $text = file_get_contents('php://input', false, null, 0, 2100001);
    if (strlen($text) > 2100000) throw new EditorRequestError('Forespørselen er for stor.', 413);
    $input = json_decode($text, false, 64, JSON_THROW_ON_ERROR);
    if (!$input instanceof stdClass || !in_array($input->user ?? null, EDITOR_USERS, true) || !is_string($input->session ?? null) || !preg_match('/^[a-zA-Z0-9_-]{8,64}$/D', $input->session) || !in_array($input->action ?? null, ['poll', 'save', 'initialize', 'replace', 'leave'], true)) throw new EditorRequestError('Velg et gyldig navn og åpne samarbeidet på nytt.');
    if (($input->nodeId ?? null) !== null && (!is_string($input->nodeId) || strlen($input->nodeId) > 180)) throw new EditorRequestError('Ugyldig valgt blokk.');
    $db = editorDatabase(); editorSetup($db);
    if ($input->action === 'leave') {
        $leave = $db->prepare('UPDATE odag_editor_presence SET seen_at = 0 WHERE name = ? AND session_id = ?');
        $leave->execute([$input->user, $input->session]);
    } else {
        $presence = $db->prepare('UPDATE odag_editor_presence SET session_id = ?, node_id = ?, seen_at = ? WHERE name = ?');
        $presence->execute([$input->session, $input->nodeId ?? null, time(), $input->user]);
    }
    $state = in_array($input->action, ['initialize', 'replace', 'save'], true) ? editorWrite($db, $input) : ($input->action === 'poll' ? editorPoll($db, $input) : []);
    if (in_array($input->action, ['poll', 'save'], true)) $state = editorResponse($state, $input);
    $peers = $db->prepare('SELECT name, node_id AS nodeId FROM odag_editor_presence WHERE seen_at >= ? AND session_id <> ?');
    $peers->execute([time() - 25, $input->session]);
    echo editorJson(['ok' => true, ...$state, 'peers' => $peers->fetchAll(PDO::FETCH_ASSOC)]);
} catch (EditorRequestError $error) {
    http_response_code($error->status); echo editorJson(['ok' => false, 'error' => $error->getMessage()]);
} catch (JsonException $error) {
    http_response_code(400); echo editorJson(['ok' => false, 'error' => 'Forespørselen inneholder ugyldig JSON.']);
} catch (PDOException $error) {
    http_response_code(503); echo editorJson(['ok' => false, 'error' => 'Databasen er ikke tilgjengelig for samarbeid. Kontroller tilkoblingen og rettighetene SELECT, INSERT, UPDATE og CREATE.']);
} catch (Throwable $error) {
    http_response_code(500); echo editorJson(['ok' => false, 'error' => 'Serveren kunne ikke behandle prosjektet. Prøv å koble til igjen.']);
}
