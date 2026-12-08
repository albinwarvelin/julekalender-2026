import test from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../public/js/engine.js";
import { drawRandom } from "../public/js/random.js";
import { validateStory } from "../public/js/validation.js";
import { choose, playHistory, randomStory } from "./helpers.js";

test("seed gir stabile trekk med en fast 32-bits sekvens", () => {
  const state = { randomState: 0, randomDraws: 0 };
  for (const expected of [1013904223, 1196435762, 3519870697]) {
    assert.equal(drawRandom(state), expected / 4294967296);
    assert.equal(state.randomState, expected);
  }
  assert.equal(state.randomDraws, 3);
});

test("begge seed-styrte utfall går direkte til riktig hendelse og bruker bare riktige effekter", () => {
  for (const [seed, expected, score] of [[0, "shortcut_success", 12], [1000, "shortcut_failure", -3]]) {
    const story = randomStory(), random = story.nodes.find(node => node.type === "random");
    random.effects = { stats: { energy: -10 }, score: 2 };
    random.success.effects = { score: 10 }; random.failure.effects = { score: -5 };
    const game = createGame(story, { seed }); choose(game, "try_shortcut");
    assert.equal(game.getView().nodeId, expected); assert.equal(game.getView().type, "scene");
    assert.equal(game.getState().score, score); assert.equal(game.getState().stats.energy, 45);
    assert.equal(game.getState().randomDraws, 1);
    assert.deepEqual(playHistory(story, game.getState().history, seed).getState(), game.getState());
  }
});

test("trekningen og seed er skjult underveis; risiko er frivillig og prosent hentes fra blokken", () => {
  const story = randomStory(), random = story.nodes.find(node => node.type === "random");
  const choice = story.nodes.find(node => node.id === "departure").choices[0];
  assert.equal(createGame(story, { seed: 0 }).getView().choices[0].hint, null);
  choice.hint = "Dette kan gå galt";
  assert.equal(createGame(story).getView().choices[0].hint, choice.hint);
  delete choice.hint; choice.showProbability = true; random.probability = 30.5;
  const game = createGame(story, { seed: 0 });
  assert.equal(game.getView().choices[0].hint, "30,5 % sannsynlighet for suksess");
  assert.equal(game.getView().seed, null);
  choose(game, "try_shortcut"); choose(game, "continue"); choose(game, "go_home");
  assert.equal(game.getView().type, "end"); assert.equal(game.getView().seed, 0);
});

test("visninger, sperrede/gamle valg og risikofri vei bruker ingen trekk", () => {
  const story = randomStory(), game = createGame(story, { seed: 0 });
  const before = game.getState(); game.getView(); game.getView();
  assert.deepEqual(game.getState(), before);
  assert.throws(() => choose(game, "unknown")); assert.deepEqual(game.getState(), before);
  const action = { nodeId: "departure", revision: 0, choiceId: "try_shortcut" };
  game.choose(action); const after = game.getState();
  assert.throws(() => game.choose(action), { code: "stale-choice" }); assert.deepEqual(game.getState(), after);
  const safe = createGame(story, { seed: 0 }); choose(safe, "follow_group");
  assert.equal(safe.getState().randomDraws, 0);
  story.nodes.find(node => node.id === "departure").choices[0].availableIf = { stat: "energy", op: "gt", value: 99 };
  story.nodes.find(node => node.id === "departure").choices[0].unavailable = { mode: "disable", reason: "For sliten" };
  const locked = createGame(story, { seed: 0 }), lockedState = locked.getState();
  assert.throws(() => choose(locked, "try_shortcut"), { code: "choice-unavailable" }); assert.deepEqual(locked.getState(), lockedState);
});

test("løkker trekker på nytt; avbrutte overganger ruller tilbake også tilfeldig tilstand", () => {
  const story = randomStory(), random = story.nodes.find(node => node.type === "random");
  random.success.next = random.failure.next = "departure";
  const game = createGame(story, { seed: 0 });
  for (let i = 1; i <= 3; i++) { choose(game, "try_shortcut"); assert.equal(game.getState().randomDraws, i); }
  assert.deepEqual(playHistory(story, game.getState().history, 0).getState(), game.getState());
  random.probability = 100; random.success.next = random.id;
  const invalid = createGame(story, { seed: 0 }), before = invalid.getState();
  assert.throws(() => choose(invalid, "try_shortcut"), { code: "automatic-loop" }); assert.deepEqual(invalid.getState(), before);
});

test("0 og 100 prosent er sikre utfall og ugyldige prosenter/seeds gir tydelige feil", () => {
  for (const probability of [0, 100]) for (const seed of [0, 1000, 4294967295]) {
    const story = randomStory(); story.nodes.find(node => node.type === "random").probability = probability;
    const game = createGame(story, { seed }); choose(game, "try_shortcut");
    assert.equal(game.getView().nodeId, probability ? "shortcut_success" : "shortcut_failure");
  }
  for (const probability of [-1, 101, Infinity, "30"]) {
    const story = randomStory(); story.nodes.find(node => node.type === "random").probability = probability;
    assert.ok(validateStory(story).errors.some(error => error.path.endsWith("/probability")));
  }
  for (const seed of [-1, 4294967296, 1.1, NaN, "1", null]) assert.throws(() => createGame(randomStory(), { seed }), /Seed må være/);
});

test("tilfeldige grener inngår i koblings-, effekt- og variabelkontroll", () => {
  const story = randomStory(), random = story.nodes.find(node => node.type === "random");
  random.failure.next = "missing";
  assert.ok(validateStory(story).errors.some(error => error.path.endsWith("/failure/next")));
  random.failure.next = "shortcut_failure"; random.success.effects = { stats: { missing: 1 } };
  assert.ok(validateStory(story).errors.some(error => error.code === "unknown-stat" && error.path.includes("/success/")));
  delete random.success.effects;
  story.variables = { name: { label: "Navn", type: "text" } };
  story.nodes.find(node => node.id === "shortcut_success").text = "Hei @name";
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable"));
  const choice = story.nodes.find(node => node.id === "departure").choices[0]; choice.next = "group_walk"; choice.showProbability = true;
  assert.ok(validateStory(story).errors.some(error => error.code === "probability-target"));
});
