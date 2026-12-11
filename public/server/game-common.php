<?php
declare(strict_types=1);
namespace Odag\Game;

final class RequestError extends \RuntimeException {
    public function __construct(string $message, public int $status = 400) { parent::__construct($message); }
}
function ensure(bool $valid, string $message, int $status = 400): void { if (!$valid) throw new RequestError($message, $status); }
function json(mixed $value): string { return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR); }
function number(mixed $value): bool { return (is_int($value) || is_float($value)) && is_finite((float)$value); }
function unicodeReady(): void {
    ensure(class_exists('\Normalizer') && function_exists('mb_strtolower'), 'Topplisten krever PHP-utvidelsene intl og mbstring på serveren.', 503);
}
function trimText(string $value): string { return preg_replace('/^[\p{Z}\s\x{FEFF}]+|[\p{Z}\s\x{FEFF}]+$/u', '', $value); }
function normalize(string $value): string {
    unicodeReady();
    return trimText(preg_replace('/[\p{Z}\s\x{FEFF}]+/u', ' ', mb_strtolower(\Normalizer::normalize($value, \Normalizer::FORM_C), 'UTF-8')));
}
function displayName(string $value, bool $optional = false): string {
    $value = normalize($value);
    ensure(($optional && $value === '') || ($value !== '' && mb_strlen($value, 'UTF-8') <= 80 && !preg_match('/[\p{Cc}\p{Cf}]/u', $value)), 'Navnet må ha mellom 1 og 80 tegn.');
    return mb_strtoupper(mb_substr($value, 0, 1, 'UTF-8'), 'UTF-8') . mb_substr($value, 1, null, 'UTF-8');
}
function equal(mixed $left, mixed $right): bool {
    return number($left) && number($right) ? (float)$left === (float)$right : $left === $right;
}
