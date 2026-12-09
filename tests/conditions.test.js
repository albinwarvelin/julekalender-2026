import test from "node:test";
import assert from "node:assert/strict";
import { compileExpression, conditionExpression, ConditionError } from "../public/js/conditions.js";
import { createGame } from "../public/js/engine.js";
import { validateStory } from "../public/js/validation.js";
import { createEditor, exportProject, readDraft } from "../public/editor/model.js";
import { inputStory, copyDemo } from "./helpers.js";

function fixture() {
  const story = inputStory();
  story.stats = { energy: { label: "Energi", min: 0, max: 100 }, promille: { label: "Promille", min: 0, max: 3 } };
  story.initialState.stats = { energy: 100, promille: 0 };
  story.initialState.flags = { helped: false, other: true };
  story.initialState.variables = { name: "Sara", age: 20.125 };
  return story;
}

test("sammensatte uttrykk bruker vanlige operatorer, prioritet og full tallpresisjon", () => {
  const story = fixture(), state = structuredClone(story.initialState);
  for (const [expression, expected] of [
    ['(@name == sara && promille < 1.0) || (@name == peter && energy != 100)', true],
    ['(@name == peter && promille < 1.0) || (@name == sara && energy != 100)', false],
    ['false && false || true', true], ['false && (false || true)', false],
    ['!flags.helped && flags.other', true], ['!flags.helped == false', false],
    ['!(flags.helped || flags.other)', false], ['!!flags.other', true],
    ['(energy) >= 100 && @age > 20.124 && @age <= 20.125', true],
    ['@name contains "SARA" && @name != "Peter"', true],
    ['@name == " sara "', true], ['flags.other == true && flags.helped != true', true],
    ['-1e-3 < stats.promille && stats.energy == stats.energy', true],
    ['@name == @name', true],
    ['"A\\u030ASe" == "åse"', true],
    ['"a,b&c || !()" contains "b&c"', true],
  ]) assert.equal(compileExpression(expression, story).evaluate(state), expected, expression);
  const short = compileExpression('true || @name == sara', story);
  assert.equal(short.evaluate({ ...state, variables: {} }), true);
  assert.deepEqual(short.variables, ["name"], "Alle referanser registreres også ved kortslutning");
  assert.deepEqual(compileExpression('@name contains "@not_a_reference"', story).variables, ["name"]);
});

test("parseren gir konkrete feil, avviser kode og begrenser store eller dypt nøstede uttrykk", () => {
  const story = fixture();
  for (const expression of ["", "@name ==", "@name = sara", "energy < 1,0", "flags.helped & true", "flags.helped | true", "(true", "true)", "true false", '@name == "Sara', '@name == "bad\\q"', "@name", '@name < "sara"', "energy contains 1", 'energy == "100"', "0 < energy < 100", "process.exit()", 'globalThis.fetch("https://example.com")', "true; alert(1)", "!.5", "1e999 == 1", "!".repeat(70) + "true", "(".repeat(70) + "true" + ")".repeat(70), " ".repeat(4097)]) {
    assert.throws(() => compileExpression(expression, story), ConditionError, expression);
  }
  assert.throws(() => compileExpression("energi == 100", story), /ID «energy»/);
  assert.throws(() => compileExpression("true &&\n@name ==", story), /linje 2, kolonne/);
  assert.throws(() => compileExpression("@missing == sara", story), /Ukjent variabel @missing/);
  story.initialState.flags.energy = true;
  assert.throws(() => compileExpression("energy == 100", story), /både stat og flagg/);
  assert.equal(compileExpression("stats.energy == 100 && flags.energy", story).evaluate(story.initialState), true);
});

test("gamle krav kan oversettes uten å endre betydning, inkludert listene med komma og &", () => {
  const story = fixture(); story.nodes[0].next = "check";
  const legacy = [
    { stat: "energy", op: "gte", value: 100 }, { stat: "promille", op: "lt", value: 1.0 },
    { flag: "helped", op: "ne", value: false }, { flag: "other", op: "eq", value: true },
    { variable: "age", op: "lte", value: 20.125 },
    ...["eq", "ne", "contains", "not_contains"].flatMap(op => ["sara", "sara&hansen,peter", String.raw`Olsen\, Sara,A\&B`].map(value => ({ variable: "name", op, value }))),
  ];
  story.nodes.push({ id: "matched", type: "end", title: "Treff", text: "Ferdig" }, { id: "check", type: "check", title: "Krav", cases: [], fallback: { next: "ending" } });
  for (const condition of legacy) for (const name of ["Sara", "Sara Hansen", "Peter", "Sondre", "Olsen, Sara", "A&B"]) {
    const original = structuredClone(story), converted = structuredClone(story);
    original.nodes.at(-1).cases = [{ id: "yes", when: condition, next: "matched" }];
    converted.nodes.at(-1).cases = [{ id: "yes", when: { expression: conditionExpression(condition) }, next: "matched" }];
    const a = createGame(original, { seed: 42 }), b = createGame(converted, { seed: 42 });
    const action = { nodeId: "start", revision: 0, values: { name, age: "20,125" } };
    a.submit(action); b.submit(action);
    assert.deepEqual(b.getState(), a.getState(), JSON.stringify(condition));
  }
});

test("uttrykk valideres i både betingelser og valg, og variabler må være garantert utfylt", () => {
  const story = fixture(); delete story.initialState.variables;
  story.nodes.push({ id: "choose", type: "scene", title: "Velg", text: "Velg", choices: [
    { id: "yes", text: "Ja", next: "ending", availableIf: { expression: '@name == sara && stats.energy >= 30 && !flags.helped' }, unavailable: { mode: "disable", reason: "Kravet feilet" } },
    { id: "no", text: "Nei", next: "ending" },
  ] });
  story.nodes[0].next = "choose";
  assert.equal(validateStory(story).valid, true);
  const game = createGame(story); game.submit({ nodeId: "start", revision: 0, values: { name: "SARA", age: "20" } });
  assert.equal(game.getView().choices[0].enabled, true);
  const before = game.getState(); game.getView(); assert.deepEqual(game.getState(), before);
  const no = createGame(story); no.submit({ nodeId: "start", revision: 0, values: { name: "Peter", age: "20" } });
  assert.equal(no.getView().choices[0].enabled, false);
  assert.throws(() => no.choose({ nodeId: "choose", revision: 1, choiceId: "yes" }), { code: "choice-unavailable" });
  story.nodes[0].fields = story.nodes[0].fields.filter(field => field.variable !== "name");
  const error = validateStory(story).errors.find(item => item.code === "unset-variable" && item.path.endsWith("/expression"));
  assert.equal(error.path, "/nodes/2/choices/0/availableIf/expression");
  story.nodes[2].choices[0].availableIf.expression = 'true || @name == sara';
  assert.ok(validateStory(story).errors.some(item => item.code === "unset-variable"));
  story.nodes[2].choices[0].availableIf.expression = '@name == 12';
  assert.ok(validateStory(story).errors.some(item => item.code === "condition-value-type"));
});

test("ugyldige og tomme uttrykk lagres som utkast, men stopper testspill og eksport", () => {
  for (const expression of ["", "@name ==", "unknown > 10", "@name == sara &&", " ".repeat(4097)]) {
    const story = fixture(); story.nodes[0].next = "check";
    story.nodes.push({ id: "check", type: "check", title: "Krav", cases: [{ id: "yes", when: { expression }, next: "ending" }], fallback: { next: "ending" } });
    const validation = validateStory(story);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.every(error => error.path.endsWith("/expression")), "Bare det aktuelle uttrykksfeltet skal markeres");
    const result = readDraft(exportProject(createEditor(story).snapshot()));
    assert.deepEqual(result.story, story);
    assert.throws(() => createGame(story), { code: "invalid-story" });
  }
  const original = copyDemo();
  assert.deepEqual(readDraft(exportProject(createEditor(original).snapshot())).story, original, "Eldre historier omskrives ikke ved åpning");
});
