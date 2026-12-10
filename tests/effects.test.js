import test from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../public/js/engine.js";
import { validateStory } from "../public/js/validation.js";
import { createEditor, exportProject, readDraft } from "../public/editor/model.js";
import { choose, inputStory, loopStory, playHistory } from "./helpers.js";

function storyWithEffects() {
  const story = loopStory();
  story.variables = { name: { label: "Navn", type: "text" }, age: { label: "Alder", type: "number" } };
  story.nodes[0].choices = [
    { id: "albin", text: "Albin", next: "done", effects: { variables: { name: "Albin", age: 25.12345 } } },
    { id: "peter", text: "Peter", next: "done", effects: { variables: { name: "Peter", age: 26 } } },
  ];
  story.nodes[1].text = "Hei @name, @age år.";
  return story;
}

test("en effekt setter og overskriver tekst og tall, og bevares i prosjektfil og gjenskapt spill", () => {
  const story = storyWithEffects(); story.initialState.variables = { name: "Isak", age: 20 };
  const before = structuredClone(story), game = createGame(story, { seed: 123 });
  choose(game, "albin");
  assert.equal(game.getView().text, "Hei Albin, 25,12 år.");
  assert.deepEqual(game.getState().variables, { name: "Albin", age: 25.12345 });
  assert.deepEqual(playHistory(story, game.getState().history, 123).getState(), game.getState());
  assert.deepEqual(readDraft(exportProject(createEditor(story).snapshot())).story, story);
  assert.deepEqual(story, before);
});

test("to valg til samme blokk må begge sette variabelen, og egen valgtekst får ikke verdien på forhånd", () => {
  const story = storyWithEffects();
  assert.equal(validateStory(story).valid, true);
  delete story.nodes[0].choices[1].effects.variables.name;
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable" && error.path === "/nodes/1/text"));
  story.nodes[0].choices[1].effects.variables.name = "Peter";
  story.nodes[0].choices[0].text = "Bli @name";
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable" && error.path === "/nodes/0/choices/0/text"));
});

test("en annen gren og en løkke kan ikke gi verdien før effekten faktisk er gjennomført", () => {
  const story = storyWithEffects();
  story.nodes[0].choices[0].next = "room";
  delete story.nodes[0].choices[1].effects.variables.name;
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable"));
  story.nodes[0].choices[1].effects.variables.name = "Peter";
  story.nodes[0].text = "Du heter @name";
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable" && error.path === "/nodes/0/text"));
});

for (const type of ["check", "random"]) test(`${type}: felles variabeleffekter og utfall gjelder på hver sin vei`, () => {
  const story = storyWithEffects(); story.start = "automatic";
  const automatic = { id: "automatic", type, title: "Automatisk", effects: { variables: { age: 18 } } };
  const a = { next: "done", effects: { variables: { name: "Albin", age: 25 } } };
  const b = { next: "done", effects: { variables: { name: "Peter" } } };
  if (type === "check") Object.assign(automatic, { cases: [{ id: "a", when: { stat: "focus", op: "gte", value: 0 }, ...a }], fallback: b });
  else Object.assign(automatic, { probability: 100, success: a, failure: b });
  story.nodes.push(automatic);
  assert.equal(createGame(story).getView().text, "Hei Albin, 25 år.");
  if (type === "check") automatic.cases[0].when.value = 10; else automatic.probability = 0;
  assert.equal(createGame(story).getView().text, "Hei Peter, 18 år.");
  delete b.effects.variables.name;
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable"));
});

test("et variabelkrav vurderes før betingelsesblokkens felles effekter", () => {
  const story = storyWithEffects();
  story.nodes[0].choices.forEach(choice => { choice.next = "check"; });
  story.nodes.push({ id: "check", type: "check", title: "Sjekk", effects: { variables: { name: "Sondre" } },
    cases: [{ id: "albin", when: { expression: '@name == "Albin"' }, next: "done" }], fallback: { next: "done" } });
  const game = createGame(story); choose(game, "albin");
  assert.equal(game.getState().variables.name, "Sondre");
  story.start = "check";
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable" && error.path.endsWith("/when/expression")));
});

test("variabeleffekter etter inndata erstatter svaret, mens historikken beholder det spilleren skrev", () => {
  const story = inputStory(); story.nodes[0].effects = { variables: { name: "Albin", age: 42 } };
  const game = createGame(story);
  game.submit({ nodeId: "start", revision: 0, values: { name: "Peter", age: "20" } });
  assert.equal(game.getState().variables.name, "Albin"); assert.equal(game.getState().variables.age, 42);
  assert.deepEqual(game.getState().history[0].values, { name: "Peter", age: 20 });
  story.nodes[0].fields = [];
  assert.equal(createGame(story).getView().type, "start");
  const preset = createGame(story); preset.submit({ nodeId: "start", revision: 0, values: {} });
  assert.match(preset.getView().text, /Hei Albin, du er 42 år/);
});

test("ukjent variabel, tom tekst og feil datatype får feltfeil også på inndatablokker", () => {
  for (const [id, value, code] of [["missing", "Albin", "unknown-variable"], ["name", "  ", "variable-value"], ["name", 25, "variable-value"], ["age", "25", "variable-value"]]) {
    const story = inputStory(); story.nodes[0].effects = { variables: { [id]: value } };
    const result = validateStory(story);
    assert.ok(result.errors.some(error => error.code === code && error.path === `/nodes/0/effects/variables/${id}`));
    assert.throws(() => createGame(story), { code: "invalid-story" });
    assert.deepEqual(readDraft(exportProject(createEditor(story).snapshot())).story, story);
  }
});

test("variabeleffekter er bokstavelige data og blir ikke interpolert eller kjørt som kode", () => {
  const story = storyWithEffects();
  story.nodes[0].choices[0].effects.variables.name = '<script>@stats.focus</script>';
  const game = createGame(story); choose(game, "albin");
  assert.equal(game.getView().text, "Hei <script>@stats.focus</script>, 25,12 år.");
});

test("en avvist overgang ruller også tilbake variabeleffektene", () => {
  const story = storyWithEffects(); story.initialState.variables = { name: "Isak", age: 20 };
  story.nodes[1] = { id: "done", type: "check", title: "Løkke", cases: [{ id: "again", when: { stat: "focus", op: "gte", value: 0 }, next: "done" }], fallback: { next: "exit" } };
  story.nodes.push({ id: "exit", type: "end", title: "Slutt", text: "Slutt" });
  const game = createGame(story), before = game.getState();
  assert.throws(() => choose(game, "albin"), { code: "automatic-loop" });
  assert.deepEqual(game.getState(), before);
});
