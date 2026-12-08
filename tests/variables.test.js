import test from "node:test";
import assert from "node:assert/strict";
import { newStory, createEditor, exportProject, readDraft, startPreview } from "../public/editor/model.js";
import { createGame } from "../public/js/engine.js";
import { validateStory } from "../public/js/validation.js";
import { interpolate, variableReferences } from "../public/js/variables.js";
import { inputStory } from "./helpers.js";

test("tekst- og tallspørsmål må besvares; feil er atomiske og svar kan gjenskapes fra historikken", () => {
  const story = inputStory(), game = createGame(story), view = game.getView(), action = { nodeId: view.nodeId, revision: view.revision };
  const before = game.getState();
  for (const values of [{}, { name: "   ", age: "20" }, { name: "Albin", age: "" }, { name: "Albin", age: "NaN" }, { name: "Albin", age: "1e9999" }]) {
    assert.throws(() => game.submit({ ...action, values })); assert.deepEqual(game.getState(), before);
  }
  game.submit({ ...action, values: { name: "  <b>Albin</b>  ", age: "20,125" } });
  assert.match(game.getView().text, /Hei <b>Albin<\/b>, du er 20,13 år/);
  assert.match(game.getView().text, /@navn er et eksempel/);
  assert.equal(game.getState().variables.age, 20.125);
  const replay = createGame(story, { seed: game.getState().seed }); replay.submit({ nodeId: "start", revision: 0, values: game.getState().history[0].values });
  assert.deepEqual(replay.getState(), game.getState());
  assert.throws(() => game.submit({ ...action, values: { name: "Gammelt", age: "1" } }), { code: "stale-input" });
});

test("alle grener må fylle variabelen før en sammenslåing", () => {
  const story = inputStory();
  story.nodes[0] = { id: "start", type: "scene", title: "Velg", text: "Hvor?", choices: [{ id: "a", text: "Spør", next: "ask" }, { id: "b", text: "Hopp over", next: "ending" }] };
  story.nodes.push({ id: "ask", type: "input", title: "Spørsmål", text: "Svar", fields: [{ variable: "name", prompt: "Navn?" }, { variable: "age", prompt: "Alder?" }], next: "ending" });
  let result = validateStory(story);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.code === "unset-variable" && error.message.includes("@name") && error.message.includes("Velg")));
  story.nodes[0].choices[1].next = "ask";
  assert.equal(validateStory(story).valid, true);
  story.nodes[2].text = "Hei @name";
  result = validateStory(story);
  assert.ok(result.errors.some(error => error.path === "/nodes/2/text" && error.code === "unset-variable"));
});

test("løkker kan ikke gi en verdi før første utfylling, men beholder tidligere svar", () => {
  const story = inputStory();
  story.nodes[1] = { id: "ending", type: "scene", title: "Hei @name", text: "@age", choices: [{ id: "again", text: "Igjen", next: "ask_again" }, { id: "stop", text: "Slutt", next: "done" }] };
  story.nodes.push({ id: "ask_again", type: "input", title: "På nytt", text: "Du heter @name", fields: [{ variable: "name", prompt: "Nytt navn?" }], next: "ending" }, { id: "done", type: "end", title: "Slutt", text: "Ha det @name" });
  assert.equal(validateStory(story).valid, true);
  const game = createGame(story); game.submit({ nodeId: "start", revision: 0, values: { name: "Albin", age: "0" } });
  game.choose({ nodeId: "ending", revision: 1, choiceId: "again" });
  assert.equal(game.getView().fields[0].value, "Albin");
  game.submit({ nodeId: "ask_again", revision: 2, values: { name: "Peter" } });
  assert.equal(game.getView().title, "Hei Peter");
  story.start = "ending"; story.nodes.shift();
  assert.equal(validateStory(story).valid, false);
});

test("ukjente variabler og dobbeltspørsmål gir feltspesifikke feil", () => {
  const story = inputStory(); story.nodes[0].fields.push({ variable: "name", prompt: "Igjen?" }); story.nodes[1].text = "@unknown";
  const result = validateStory(story);
  assert.ok(result.errors.some(error => error.code === "duplicate-field" && error.path.endsWith("/2/variable")));
  assert.ok(result.errors.some(error => error.code === "unknown-variable" && error.path.endsWith("/text")));
  assert.deepEqual(variableReferences("@name @@escaped @age"), ["name", "age"]);
  assert.equal(interpolate("@name", { name: "@age" }), "@age");
});

test("startblokk kan legges foran gammel historie uten å endre teksten, og angres", () => {
  const story = newStory(); story.nodes[0] = { id: "start", type: "scene", title: "Gammel", text: "Behold", choices: [{ id: "continue", text: "Videre", next: "ending" }] };
  const editor = createEditor(story, { start: { x: 44, y: 44 } });
  const id = editor.addStart(), current = editor.snapshot();
  assert.equal(current.story.start, id); assert.equal(current.story.nodes[0].next, "start");
  assert.deepEqual(current.story.nodes[1], story.nodes[0]);
  assert.deepEqual(current.positions.start, { x: 44, y: 44 });
  editor.undo(); assert.deepEqual(editor.snapshot().story, story);
  editor.convert("start", "input"); assert.equal(editor.snapshot().story.nodes[0].next, "ending");
  editor.undo(); assert.deepEqual(editor.snapshot().story, story);
});

test("utkast og teststart midt i historien støtter nye felter uten å endre originalen", () => {
  const story = inputStory(), before = structuredClone(story);
  const snapshot = createEditor(story).snapshot(); snapshot.story.nodes[0].fields[0].prompt = "";
  assert.equal(readDraft(exportProject(snapshot)).story.nodes[0].fields[0].prompt, "");
  const game = startPreview(story, { nodeId: "ending", initialState: { ...story.initialState, variables: { name: "Sondre", age: 25 } } });
  assert.match(game.getView().text, /Sondre/); assert.deepEqual(story, before);
  assert.throws(() => startPreview(story, { nodeId: "ending" }), /Historien inneholder feil/);
});
