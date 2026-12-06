<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    echo json_encode(['ok' => false, 'error' => 'Bruk POST.']);
    exit;
}

$input = json_decode(file_get_contents('php://input'), true);
if (!is_array($input) || !isset($input['message']) || !is_string($input['message'])) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Forventet JSON med en tekstmelding.']);
    exit;
}

echo json_encode([
    'ok' => true,
    'received' => $input['message'],
    'phpVersion' => PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION,
    'mysqlDrivers' => [
        'mysqli' => extension_loaded('mysqli'),
        'pdoMysql' => extension_loaded('pdo_mysql'),
    ],
], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
