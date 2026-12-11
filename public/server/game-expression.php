<?php
declare(strict_types=1);
namespace Odag\Game;
require_once __DIR__ . '/game-common.php';

// The same small typed expression language as js/conditions.js. No eval.
final class Expression {
    private array $tokens = [];
    private int $index = 0;
    private int $depth = 0;
    private array $ast;
    public function __construct(string $source, private array $story) {
        ensure(strlen($source) <= 16384, 'Betingelsen er for lang.');
        for ($offset = 0; $offset < strlen($source);) {
            $rest = substr($source, $offset);
            if (preg_match('/^[\p{Z}\s\x{FEFF}]+/u', $rest, $match)) { $offset += strlen($match[0]); continue; }
            ensure(count($this->tokens) < 1024, 'Betingelsen har for mange deler.');
            $pair = substr($rest, 0, 2); $char = $rest[0];
            if (in_array($pair, ['&&', '||', '==', '!=', '<=', '>='], true)) { $this->tokens[] = ['kind' => $pair]; $offset += 2; continue; }
            if (in_array($char, ['!', '<', '>', '(', ')'], true)) { $this->tokens[] = ['kind' => $char]; $offset++; continue; }
            if ($char === '"') {
                $end = 1;
                while ($end < strlen($rest)) { if ($rest[$end] === '\\') { $end += 2; continue; } if ($rest[$end++] === '"') break; }
                $value = json_decode(substr($rest, 0, $end), true, 64, JSON_THROW_ON_ERROR);
                ensure(is_string($value), 'Ugyldig tekst i betingelsen.');
                $this->tokens[] = ['kind' => 'literal', 'value' => $value]; $offset += $end; continue;
            }
            if (preg_match('/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i', $rest, $match)) {
                $value = (float)$match[0]; ensure(is_finite($value), 'Ugyldig tall i betingelsen.');
                $this->tokens[] = ['kind' => 'literal', 'value' => $value]; $offset += strlen($match[0]); continue;
            }
            if (preg_match('/^@([a-z][a-z0-9_]*)/', $rest, $match)) {
                $this->tokens[] = ['kind' => 'variable', 'value' => $match[1]]; $offset += strlen($match[0]); continue;
            }
            if (preg_match('/^[\p{L}_][\p{L}\p{N}_.-]*/u', $rest, $match)) {
                $word = $match[0]; $boolean = in_array($word, ['true', 'false'], true);
                $this->tokens[] = ['kind' => $boolean ? 'literal' : 'word', 'value' => $boolean ? $word === 'true' : $word]; $offset += strlen($word); continue;
            }
            throw new RequestError('Ugyldig tegn i betingelsen.');
        }
        $this->tokens[] = ['kind' => 'end']; $this->ast = $this->boolean($this->or());
        ensure($this->peek()['kind'] === 'end', 'Uventet tekst etter betingelsen.');
    }
    private function peek(): array { return $this->tokens[$this->index]; }
    private function take(string $kind): bool { if ($this->peek()['kind'] !== $kind) return false; $this->index++; return true; }
    private function boolean(array $node): array { ensure($node['type'] === 'boolean', 'Betingelsen må gi sant eller usant.'); return $node; }
    private function operand(bool $right): array {
        $token = $this->peek(); $this->index++;
        if ($token['kind'] === 'literal') return ['kind' => 'literal', 'value' => $token['value'], 'type' => is_string($token['value']) ? 'string' : (is_bool($token['value']) ? 'boolean' : 'number')];
        ensure(in_array($token['kind'], ['variable', 'word'], true), 'En betingelse mangler en verdi.');
        $id = $token['value'];
        if ($right && $token['kind'] === 'word' && !preg_match('/^(stats|flags)\./', $id)) return ['kind' => 'literal', 'value' => $id, 'type' => 'string'];
        if ($token['kind'] === 'variable') $collection = 'variables';
        elseif (str_starts_with($id, 'stats.')) { $collection = 'stats'; $id = substr($id, 6); }
        elseif (str_starts_with($id, 'flags.')) { $collection = 'flags'; $id = substr($id, 6); }
        else {
            $stat = array_key_exists($id, $this->story['stats']); $flag = array_key_exists($id, $this->story['initialState']['flags']);
            ensure(!($stat && $flag), 'Bruk stats. eller flags. for et tvetydig felt.'); $collection = $stat ? 'stats' : 'flags';
        }
        $definitions = $collection === 'flags' ? $this->story['initialState']['flags'] : ($this->story[$collection] ?? []);
        ensure(array_key_exists($id, $definitions), 'Ukjent felt i betingelsen: ' . $id);
        return ['kind' => 'reference', 'collection' => $collection, 'id' => $id,
            'type' => $collection === 'stats' ? 'number' : ($collection === 'flags' ? 'boolean' : ($definitions[$id]['type'] === 'text' ? 'string' : 'number'))];
    }
    private function unary(bool $right = false): array {
        ensure(++$this->depth <= 64, 'For mange nøstede betingelser.');
        if ($this->take('!')) $node = ['kind' => 'not', 'child' => $this->boolean($this->unary($right)), 'type' => 'boolean'];
        elseif ($this->take('(')) { $node = $this->or(); ensure($this->take(')'), 'Betingelsen mangler ).'); }
        else $node = $this->operand($right);
        $this->depth--; return $node;
    }
    private function comparison(): array {
        $left = $this->unary(); $token = $this->peek(); $op = $token['kind'] === 'word' ? $token['value'] : $token['kind'];
        if (!in_array($op, ['==', '!=', '<', '<=', '>', '>=', 'contains'], true)) return $left;
        $this->index++; $right = $this->unary(true);
        ensure($left['type'] === $right['type'], 'Ulike datatyper i betingelsen.');
        ensure($op !== 'contains' || $left['type'] === 'string', 'contains krever tekst.');
        ensure(!in_array($op, ['<', '<=', '>', '>='], true) || $left['type'] === 'number', 'Talloperatoren krever tall.');
        return ['kind' => 'comparison', 'op' => $op, 'left' => $left, 'right' => $right, 'type' => 'boolean'];
    }
    private function and(): array {
        $node = $this->comparison();
        while ($this->take('&&')) $node = ['kind' => 'and', 'left' => $this->boolean($node), 'right' => $this->boolean($this->comparison()), 'type' => 'boolean'];
        return $node;
    }
    private function or(): array {
        $node = $this->and();
        while ($this->take('||')) $node = ['kind' => 'or', 'left' => $this->boolean($node), 'right' => $this->boolean($this->and()), 'type' => 'boolean'];
        return $node;
    }
    public function evaluate(array $state): bool { return $this->value($this->ast, $state); }
    private function value(array $node, array $state): mixed {
        if ($node['kind'] === 'literal') return $node['value'];
        if ($node['kind'] === 'reference') {
            ensure(array_key_exists($node['id'], $state[$node['collection']]), 'En variabel mangler verdi.'); return $state[$node['collection']][$node['id']];
        }
        if ($node['kind'] === 'not') return !$this->value($node['child'], $state);
        if ($node['kind'] === 'and') return $this->value($node['left'], $state) && $this->value($node['right'], $state);
        if ($node['kind'] === 'or') return $this->value($node['left'], $state) || $this->value($node['right'], $state);
        $left = $this->value($node['left'], $state); $right = $this->value($node['right'], $state);
        if ($node['left']['type'] === 'string') { $left = normalize($left); $right = normalize($right); }
        return match ($node['op']) { '==' => equal($left, $right), '!=' => !equal($left, $right), '<' => $left < $right, '<=' => $left <= $right, '>' => $left > $right, '>=' => $left >= $right, 'contains' => str_contains($left, $right) };
    }
}
