<?php
declare(strict_types=1);

// CLI only: never install this script as a public API.
if (PHP_SAPI !== 'cli') { http_response_code(403); exit; }
ini_set('display_errors', '0');
try {
    if ($argc !== 2 || !is_readable($argv[1])) throw new RuntimeException('Bruk: php export.php /privat/sti/database.php');
    $config = require $argv[1];
    foreach (['host', 'database', 'username', 'password'] as $key) {
        if (!is_string($config[$key] ?? null) || $config[$key] === '') throw new RuntimeException('Ufullstendig databasekonfigurasjon.');
    }
    $db = new PDO('mysql:host=' . $config['host'] . ';dbname=' . $config['database'] . ';charset=utf8mb4', $config['username'], $config['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false,
        PDO::MYSQL_ATTR_MULTI_STATEMENTS => false, PDO::ATTR_TIMEOUT => 10,
    ]);
    $schema = json_decode(file_get_contents(__DIR__ . '/schema.json'), true, 64, JSON_THROW_ON_ERROR);
    $tables = []; $missing = [];
    foreach ($schema as $name => $definition) {
        $columns = implode(', ', array_map(fn($column) => '`' . $column . '`', array_keys($definition['columns'])));
        try {
            // Only fixed SELECT statements. Do not include game/editor setup code.
            $tables[$name] = $db->query('SELECT ' . $columns . ' FROM `' . $name . '`')->fetchAll(PDO::FETCH_ASSOC);
        } catch (PDOException $error) {
            if ($error->getCode() !== '42S02') throw $error;
            $tables[$name] = []; $missing[] = $name;
        }
    }
    // Buffer until all reads succeed, so a failed export never looks complete.
    echo json_encode(['format' => 'odag-analytics-v1', 'exported_at' => gmdate('c'), 'missing_tables' => $missing, 'tables' => $tables], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), "\n";
} catch (Throwable $error) {
    fwrite(STDERR, "Eksporten feilet. Kontroller argument, PHP PDO MySQL, lesetilgang og tabellformat. Ingen data er endret.\n");
    exit(1);
}
