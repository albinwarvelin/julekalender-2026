<?php
declare(strict_types=1);

ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    echo json_encode(['ok' => false, 'error' => 'Bruk POST.']);
    exit;
}

$stage = 'configuration_path';
$pathDetails = '';

try {
    // This private file is created directly on NTNU, in the HTTP-blocked sibling directory.
    $configPath = dirname(__DIR__) . '/odag-private/database.php';
    if (!is_readable($configPath)) {
        // Report only filesystem metadata, never configuration values or exception messages.
        $pathDetails = sprintf(
            ' Privat mappe synlig for PHP: %s. Konfigurasjonsfil synlig: %s. open_basedir: %s.',
            is_dir(dirname($configPath)) ? 'ja' : 'nei',
            is_file($configPath) ? 'ja' : 'nei',
            ini_get('open_basedir') ?: '(ikke satt)'
        );
        throw new RuntimeException('Private configuration is not readable.');
    }

    $stage = 'configuration_load';
    $config = require $configPath;
    $stage = 'configuration_values';
    foreach (['host', 'database', 'username', 'password'] as $key) {
        if (!is_array($config) || !isset($config[$key]) || !is_string($config[$key]) || $config[$key] === '') {
            throw new RuntimeException('Private configuration is incomplete.');
        }
    }

    $stage = 'connection';
    $database = new PDO(
        'mysql:host=' . $config['host'] . ';dbname=' . $config['database'] . ';charset=utf8mb4',
        $config['username'],
        $config['password'],
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 5,
        ]
    );

    $stage = 'storage';
    $database->exec(
        'CREATE TABLE IF NOT EXISTS odag_hosting_test (
            id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
            message VARCHAR(64) NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
    );

    // A fixed primary key keeps repeated tests from adding more rows.
    $insert = $database->prepare('INSERT IGNORE INTO odag_hosting_test (id, message) VALUES (1, ?)');
    $insert->execute(['æ ø å Æ Ø Å']);
    $message = $database->query('SELECT message FROM odag_hosting_test WHERE id = 1')->fetchColumn();

    if ($message !== 'æ ø å Æ Ø Å') {
        throw new RuntimeException('Stored message does not match.');
    }

    echo json_encode(['ok' => true, 'message' => $message], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
} catch (Throwable $error) {
    $errors = [
        'configuration_path' => 'Webserverens PHP kan ikke lese konfigurasjonsfilen.' . $pathDetails,
        'configuration_load' => 'PHP kan lese filen, men klarer ikke å laste den som PHP-kode.',
        'configuration_values' => 'Filen ble lastet, men må returnere en liste med host, database, username og password som ikke-tomme tekster.',
        'connection' => 'PHP kunne ikke koble til MySQL. Kontroller databaseoppsettet og passordet.',
        'storage' => 'Tilkoblingen fungerte, men oppretting, lagring eller lesing av testmeldingen feilet.',
    ];
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => $errors[$stage]], JSON_UNESCAPED_UNICODE);
}
