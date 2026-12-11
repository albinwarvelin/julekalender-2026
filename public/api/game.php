<?php
declare(strict_types=1);
use function Odag\Game\{ensure, json, unicodeReady, database, setup, begin, finish, surname, listing, route};
use Odag\Game\RequestError;
require __DIR__ . '/../server/game-store.php';
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff');
try {
    ensure($_SERVER['REQUEST_METHOD'] === 'POST', 'Bruk POST.', 405);
    ensure(str_starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json'), 'Send JSON.', 415);
    $source = file_get_contents('php://input', false, null, 0, 2100001); ensure(strlen($source) <= 2100000, 'Forespørselen er for stor.', 413);
    $input = json_decode($source, true, 64, JSON_THROW_ON_ERROR); ensure(is_array($input), 'Send et JSON-objekt.');
    $action = $input['action'] ?? null; ensure(in_array($action, ['start', 'finish', 'surname', 'list', 'route'], true), 'Ukjent handling.');
    $config = require __DIR__ . '/../server/game-config.php';
    if (!$config['enabled']) { echo json(['ok' => true, 'enabled' => false]); exit; }
    unicodeReady(); $db = database(); setup($db);
    $result = match ($action) { 'start' => begin($db, $config), 'finish' => finish($db, $input, $config), 'surname' => surname($db, $input), 'list' => listing($db, $input), 'route' => route($db, $input) };
    echo json(['ok' => true, ...$result]);
} catch (RequestError $error) { http_response_code($error->status); echo json(['ok' => false, 'error' => $error->getMessage()]); }
catch (JsonException $error) { http_response_code(400); echo json(['ok' => false, 'error' => 'Ugyldig JSON i runden eller historiefilen.']); }
catch (PDOException $error) { http_response_code(503); echo json(['ok' => false, 'error' => 'Topplistedatabasen er utilgjengelig. Kontroller tilkobling og SELECT, INSERT, UPDATE og CREATE.']); }
catch (Throwable $error) { http_response_code(500); echo json(['ok' => false, 'error' => 'Serveren kunne ikke behandle runden. Prøv igjen.']); }
