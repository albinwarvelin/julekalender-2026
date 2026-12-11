<?php
declare(strict_types=1);
namespace Odag\Game;
require_once __DIR__ . '/game-expression.php';

function textGroups(string $value): array {
    $groups = [[]]; $current = '';
    for ($index = 0; $index < strlen($value); $index++) {
        $char = $value[$index]; $next = $value[$index + 1] ?? '';
        if ($char === '\\' && in_array($next, [',', '&', '\\'], true)) { $current .= $next; $index++; }
        elseif ($char === ',' || $char === '&') { $groups[array_key_last($groups)][] = trimText($current); $current = ''; if ($char === ',') $groups[] = []; }
        else $current .= $char;
    }
    $groups[array_key_last($groups)][] = trimText($current); return $groups;
}

final class Replay {
    private array $nodes = [], $expressions = [];
    public array $state, $route = [];
    public function __construct(private array $story, int $seed) {
        foreach ($story['nodes'] as $node) { ensure(!isset($this->nodes[$node['id']]), 'Duplisert blokk-ID.'); $this->nodes[$node['id']] = $node; }
        $this->state = $story['initialState']; $this->state['variables'] ??= [];
        $this->state += ['time' => null, 'location' => null];
        $this->state['seed'] = $seed; $this->state['randomState'] = $seed; $this->state['randomDraws'] = 0;
        $this->state['history'] = []; $this->settle($story['start']);
    }
    private function meets(?array $condition): bool {
        if ($condition === null) return true;
        if (isset($condition['expression'])) {
            $source = $condition['expression']; $this->expressions[$source] ??= new Expression($source, $this->story);
            return $this->expressions[$source]->evaluate($this->state);
        }
        $collection = isset($condition['variable']) ? 'variables' : (isset($condition['stat']) ? 'stats' : 'flags');
        $id = $condition['variable'] ?? $condition['stat'] ?? $condition['flag'];
        ensure(array_key_exists($id, $this->state[$collection]), 'Kravet viser til et felt uten verdi.');
        $actual = $this->state[$collection][$id]; $expected = $condition['value']; $op = $condition['op'];
        if ($collection === 'variables' && is_string($actual)) {
            $actual = normalize($actual); $substring = in_array($op, ['contains', 'not_contains'], true); $matched = false;
            foreach (textGroups($expected) as $group) {
                $all = true;
                foreach ($group as $value) $all = $all && ($substring ? str_contains($actual, normalize($value)) : $actual === normalize($value));
                $matched = $matched || $all;
            }
            return in_array($op, ['ne', 'not_contains'], true) ? !$matched : $matched;
        }
        return match ($op) { 'eq' => equal($actual, $expected), 'ne' => !equal($actual, $expected), 'gt' => $actual > $expected, 'gte' => $actual >= $expected, 'lt' => $actual < $expected, 'lte' => $actual <= $expected, default => throw new RequestError('Ukjent sammenligning.') };
    }
    private function apply(?array $effects): void {
        foreach ($effects['stats'] ?? [] as $id => $delta) {
            ensure(isset($this->story['stats'][$id]) && number($delta), 'Ugyldig statseffekt.');
            $value = (float)$this->state['stats'][$id] + $delta; ensure(is_finite($value), 'En effekt ga et ugyldig tall.');
            $definition = $this->story['stats'][$id]; $this->state['stats'][$id] = min($definition['max'], max($definition['min'], $value));
        }
        $this->state['score'] = (float)$this->state['score'] + ($effects['score'] ?? 0); ensure(is_finite($this->state['score']), 'Ugyldig poengsum.');
        foreach ($effects['flags'] ?? [] as $id => $value) $this->state['flags'][$id] = $value;
        foreach ($effects['variables'] ?? [] as $id => $value) $this->state['variables'][$id] = $value;
    }
    private function settle(string $id): void {
        $steps = 0;
        while (true) {
            ensure(isset($this->nodes[$id]), 'En kobling mangler målblokk.'); $node = $this->nodes[$id];
            if (in_array($node['type'], ['check', 'random'], true)) {
                ensure(++$steps <= 100, 'For mange automatiske overganger.');
                if ($node['type'] === 'random') {
                    $this->state['randomState'] = (1664525 * $this->state['randomState'] + 1013904223) & 0xffffffff;
                    $this->state['randomDraws']++;
                    $outcome = $this->state['randomState'] / 4294967296 < $node['probability'] / 100 ? $node['success'] : $node['failure'];
                } else {
                    $outcome = $node['fallback'];
                    foreach ($node['cases'] as $case) if ($this->meets($case['when'])) { $outcome = $case; break; }
                }
                $this->apply($node['effects'] ?? null); $this->apply($outcome['effects'] ?? null); $id = $outcome['next']; continue;
            }
            if (!empty($node['time'])) $this->state['time'] = $node['time'];
            if (!empty($node['location'])) $this->state['location'] = $node['location'];
            $this->state['nodeId'] = $id; $this->state['status'] = $node['type'] === 'end' ? 'ended' : 'playing';
            if ($node['type'] === 'scene') {
                $available = false; foreach ($node['choices'] as $choice) $available = $available || $this->meets($choice['availableIf'] ?? null);
                ensure($available, 'Alle valg er sperret.');
            }
            // Author titles only: never interpolate private player answers.
            $this->route[] = ['nodeId' => $id, 'title' => $node['title'], 'type' => $node['type']]; return;
        }
    }
    public function action(array $action): void {
        ensure($this->state['status'] !== 'ended' && ($action['nodeId'] ?? null) === $this->state['nodeId'], 'Handlingen tilhører ikke den aktuelle hendelsen.');
        $node = $this->nodes[$this->state['nodeId']];
        if (in_array($node['type'], ['start', 'input'], true)) {
            ensure(isset($action['values']) && is_array($action['values']) && !isset($action['choiceId']), 'Runden mangler svar.'); $values = [];
            foreach ($node['fields'] as $field) {
                $id = $field['variable']; $value = $action['values'][$id] ?? null;
                ensure((is_string($value) || number($value)) && trimText((string)$value) !== '', 'Alle spørsmål må besvares.');
                if ($this->story['variables'][$id]['type'] === 'number') {
                    if (number($value)) $values[$id] = (float)$value;
                    else {
                        $text = str_replace(',', '.', trimText($value));
                        ensure((bool)preg_match('/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iD', $text) && is_finite((float)$text), 'Et svar har ugyldig tallverdi.'); $values[$id] = (float)$text;
                    }
                } else { ensure(is_string($value), 'Et tekstsvar har feil datatype.'); $values[$id] = trimText($value); }
            }
            $this->state['variables'] = array_replace($this->state['variables'], $values); $this->apply($node['effects'] ?? null);
            $this->state['history'][] = ['nodeId' => $node['id'], 'values' => (object)$values]; $this->settle($node['next']); return;
        }
        ensure($node['type'] === 'scene' && !isset($action['values']) && is_string($action['choiceId'] ?? null), 'Ugyldig spillerhandling.');
        foreach ($node['choices'] as $choice) if ($choice['id'] === $action['choiceId']) {
            ensure($this->meets($choice['availableIf'] ?? null), 'Runden bruker et sperret valg.');
            $this->apply($choice['effects'] ?? null); $this->state['history'][] = ['nodeId' => $node['id'], 'choiceId' => $choice['id']]; $this->settle($choice['next']); return;
        }
        throw new RequestError('Ukjent valg i runden.');
    }
}
function replay(array $story, int $seed, array $history): Replay {
    ensure(count($history) <= 10000 && array_is_list($history), 'Runden har for mange handlinger eller ugyldig historikk.');
    $game = new Replay($story, $seed);
    foreach ($history as $action) { ensure(is_array($action), 'En handling har feil format.'); $game->action($action); }
    ensure($game->state['status'] === 'ended', 'Bare fullførte runder kan lagres.'); return $game;
}
