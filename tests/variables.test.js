import test from "node:test";
import assert from "node:assert/strict";
import { newStory, createEditor, defaultCondition, exportProject, links, readDraft, startPreview } from "../public/editor/model.js";
import { createGame } from "../public/js/engine.js";
import { validateStory } from "../public/js/validation.js";
import { interpolate, normalizeText, textConditionGroups, variableReferences } from "../public/js/variables.js";
import { inputStory, loopStory } from "./helpers.js";

function conditionalStory(condition = { variable: "name", op: "contains", value: "sara" }) {
  const story = inputStory(); story.nodes[0].next = "name_check";
  story.nodes[1].text = "Ingen treff for @name";
  story.nodes.push({ id: "matched", type: "end", title: "Treff", text: "Hei @name" },
    { id: "name_check", type: "check", title: "Navnesjekk", cases: [{ id: "match", when: condition, next: "matched" }], fallback: { next: "ending" } });
  return story;
}

test("stats, flagg og poeng settes inn i alle visningstekster med oppdatert verdi etter valg", () => {
  const story = loopStory(), room = story.nodes[0];
  story.initialState.stats.focus = 1.2000000000000002;
  story.initialState.score = 2.345;
  story.initialState.flags.helped = false;
  room.title = "Fokus @stats.focus";
  room.text = "Fokus: @stats.focus. Hjulpet: @flags.helped. Poeng: @score.";
  room.location = "Rom @stats.focus";
  room.choices[0].text = "Velg ved @stats.focus";
  room.choices[0].hint = "Hjulpet: @flags.helped";
  room.choices[0].effects = { stats: { focus: 0.2 }, flags: { helped: true }, score: 0.1 };
  Object.assign(room.choices[1], { availableIf: { stat: "focus", op: "gte", value: 9 }, unavailable: { mode: "disable", reason: "Fokus @stats.focus, hjulpet @flags.helped, poeng @score" } });
  const original = structuredClone(story), game = createGame(story);
  let view = game.getView();
  assert.equal(view.title, "Fokus 1,2");
  assert.equal(view.text, "Fokus: 1,2. Hjulpet: nei. Poeng: 2,35.");
  assert.equal(view.location, "Rom 1,2");
  assert.equal(view.choices[0].text, "Velg ved 1,2");
  assert.equal(view.choices[0].hint, "Hjulpet: nei");
  assert.equal(view.choices[1].disabledReason, "Fokus 1,2, hjulpet nei, poeng 2,35");
  game.choose({ nodeId: "room", revision: 0, choiceId: "again" });
  view = game.getView();
  assert.equal(view.text, "Fokus: 1,4. Hjulpet: ja. Poeng: 2,45.");
  assert.equal(view.choices[1].disabledReason, "Fokus 1,4, hjulpet ja, poeng 2,45");
  assert.equal(game.getState().stats.focus, 1.2000000000000002 + 0.2);
  assert.equal(game.getState().score, 2.345 + 0.1);
  assert.deepEqual(story, original);
});

test("spørsmål og slutttekst kan bruke stats, flagg og poeng uten innsamling i en tidligere blokk", () => {
  const story = inputStory();
  story.stats.energy = { label: "Energi", min: 0, max: 100 };
  story.initialState.stats.energy = 55;
  story.initialState.flags.helped = false;
  story.nodes[0].text = "Poeng: @score";
  story.nodes[0].fields[0].prompt = "@score poeng, hjulpet @flags.helped. Navn?";
  story.nodes[0].fields[1].prompt = "Energi @stats.energy. Alder?";
  story.nodes[0].effects = { stats: { energy: -10 }, score: -1.25, flags: { helped: true } };
  story.nodes[1].text = "@name: @stats.energy energi, @score poeng, hjulpet @flags.helped.";
  const game = createGame(story);
  assert.equal(game.getView().fields[0].prompt, "0 poeng, hjulpet nei. Navn?");
  assert.equal(game.getView().fields[1].prompt, `Energi ${story.initialState.stats.energy}. Alder?`);
  game.submit({ nodeId: "start", revision: 0, values: { name: "Albin", age: "25" } });
  assert.equal(game.getView().text, `Albin: ${story.initialState.stats.energy - 10} energi, −1,25 poeng, hjulpet ja.`);
});

test("henvisninger bruker ID, skiller navnerom og tolker verken escape eller innsatte verdier på nytt", () => {
  assert.equal(interpolate("@focus: @stats.focus, @flags.focus, @score. @@stats.focus @@flags.focus @@score @name", {
    focus: "Variabel", name: "<b>@stats.focus</b>",
  }, { stats: { focus: 2 }, flags: { focus: false }, score: -0.00001 }),
  "Variabel: 2, nei, 0. @stats.focus @flags.focus @score <b>@stats.focus</b>");
  assert.deepEqual(variableReferences("@name @stats.focus @flags.helped @@stats.focus @age"), ["name", "age"]);
  assert.throws(() => interpolate("@stats.missing", {}, { stats: {} }), /@stats.missing mangler en verdi/);
  assert.throws(() => interpolate("@flags.missing", {}, { flags: {} }), /@flags.missing mangler en verdi/);
  const story = loopStory(); story.nodes[0].text = "@@stats.missing @@flags.missing";
  assert.equal(createGame(story).getView().text, "@stats.missing @flags.missing");
});

test("ukjente stats, flagg og manglende ID gir feil i det konkrete tekstfeltet", () => {
  for (const token of ["@stats.missing", "@flags.missing", "@stats.", "@flags.", "@stats.Fokus"]) {
    for (const field of ["title", "text", "location", "choices/0/text", "choices/0/hint", "choices/0/unavailable/reason"]) {
      const story = loopStory();
      story.nodes[0].choices[0].availableIf = { stat: "focus", op: "gte", value: 0 };
      story.nodes[0].choices[0].unavailable = { mode: "disable", reason: "Forklaring" };
      const parts = field.split("/"), key = parts.pop();
      parts.reduce((target, part) => target[part], story.nodes[0])[key] = token;
      const result = validateStory(story);
      assert.ok(result.errors.some(error => error.code === (token.startsWith("@stats") ? "unknown-stat" : "unknown-flag") && error.path === `/nodes/0/${field}`), `${token} i ${field}`);
      assert.throws(() => createGame(story), { code: "invalid-story" });
    }
    const story = inputStory(); story.nodes[0].fields[0].prompt = token;
    assert.ok(validateStory(story).errors.some(error => error.path === "/nodes/0/fields/0/prompt"));
  }
});

test("en eksisterende variabel med ID score beholder betydningen og utfyllingskontrollen", () => {
  const story = loopStory(); story.variables = { score: { label: "Egen verdi", type: "text" } };
  story.nodes[0].text = "Egen verdi: @score";
  assert.ok(validateStory(story).errors.some(error => error.code === "unset-variable"));
  story.initialState.variables = { score: "Min verdi" };
  assert.equal(createGame(story).getView().text, "Egen verdi: Min verdi");
});

test("kommaseparerte tekstverdier bevarer mellomrom, bokstavelige kommaer og andre tegn", () => {
  assert.deepEqual(textConditionGroups(" Sara, Peter , Isak "), [["Sara"], ["Peter"], ["Isak"]]);
  assert.deepEqual(textConditionGroups(String.raw`Olsen\, Sara, Peter`), [["Olsen, Sara"], ["Peter"]]);
  assert.deepEqual(textConditionGroups(String.raw`a\\,b\c,et "navn"`), [["a\\"], ["b\\c"], ['et "navn"']]);
  assert.deepEqual(textConditionGroups("sara,,peter,"), [["sara"], [""], ["peter"], [""]]);
  assert.deepEqual(textConditionGroups(String.raw`sara & hansen,peter & a\&b`), [["sara", "hansen"], ["peter", "a&b"]]);
});

test("tomme alternativer gir feltfeil, mens uferdige lister kan lagres som utkast", () => {
  for (const value of [",sara", "sara,", "sara,  ,peter", ",,,", "sara&", "&sara", "sara&&hansen", "sara,&hansen"]) {
    const story = conditionalStory({ variable: "name", op: "contains", value });
    const result = validateStory(story);
    assert.ok(result.errors.some(issue => issue.code === "condition-empty-value" && issue.path.endsWith("/when/value")));
    assert.throws(() => createGame(story), { code: "invalid-story" });
    assert.deepEqual(readDraft(exportProject(createEditor(story).snapshot())).story, story);
  }
});

test("tekstbetingelser normaliserer begge sider og bevarer spillerens tekst", () => {
  for (const [op, expected, name, matches] of [
    ["contains", "sara", "SARA   Hansen", true], ["contains", "  SARA  MARIE  ", "Anne Sara   Marie", true],
    ["contains", "sara", "Peter", false], ["not_contains", "sara", "Peter", true], ["not_contains", "sara", "SARA", false],
    ["eq", "åse", "A\u030ASe", true], ["eq", " sara marie ", "Sara  Marie", true], ["eq", "ase", "Åse", false],
    ["ne", "sara", "Sara", false], ["ne", "sara", "Sondre", true],
  ]) {
    const story = conditionalStory({ variable: "name", op, value: expected }), game = createGame(story);
    game.submit({ nodeId: "start", revision: 0, values: { name, age: "20" } });
    assert.equal(game.getView().nodeId, matches ? "matched" : "ending", `${name} ${op} ${expected}`);
    assert.equal(game.getState().variables.name, name);
    assert.match(game.getView().text, new RegExp(name));
  }
  assert.equal(normalizeText("  ÆØÅ\tSARA\nMarie  "), "æøå sara marie");
});

test("navnelister bruker ELLER på positive krav og utelukker alle på negative krav", () => {
  for (const [op, value, name, matches] of [
    ["contains", "sara, PETER , Isak", "Anne PETER Hansen", true],
    ["contains", "sara,peter,isak", "Sondre", false],
    ["eq", "sara, åse, Peter", "A\u030ASe", true],
    ["eq", " sara marie ,peter", "SARA   Marie", true],
    ["eq", "sara,peter,isak", "Anne Sara", false],
    ["not_contains", "sara,peter,isak", "Anne Sara Hansen", false],
    ["not_contains", "sara,peter,isak", "Sondre", true],
    ["ne", "sara,peter,isak", "Peter", false],
    ["ne", "sara,peter,isak", "Sondre", true],
    ["ne", "sara,peter,isak", "Anne Sara", true],
    ["eq", String.raw`Olsen\, Sara,Peter`, "Olsen, SARA", true],
    ["contains", String.raw`Olsen\, Sara,Peter`, "Olsen alene", false],
  ]) {
    const story = conditionalStory({ variable: "name", op, value }), game = createGame(story, { seed: 123 });
    const action = { nodeId: "start", revision: 0, values: { name, age: "20" } };
    game.submit(action);
    assert.equal(game.getView().nodeId, matches ? "matched" : "ending", `${name} ${op} ${value}`);
    assert.equal(game.getState().variables.name, name);
    const replay = createGame(story, { seed: 123 }); replay.submit(action);
    assert.deepEqual(replay.getState(), game.getState());
  }
});

test("navnelister virker også i tilgangskrav og bevarer verdien gjennom prosjektfiler", () => {
  for (const mode of ["disable", "hide"]) {
    const story = inputStory(); story.nodes[0].next = "choose";
    story.nodes.push({ id: "choose", type: "scene", title: "Velg", text: "Velg", choices: [
      { id: "special", text: "Spesielt valg", next: "ending", availableIf: { variable: "name", op: "contains", value: "sara&hansen,peter,isak" }, unavailable: { mode, reason: "Kun navnene i listen" } },
      { id: "safe", text: "Vanlig vei", next: "ending" },
    ] });
    assert.deepEqual(readDraft(exportProject(createEditor(story).snapshot())).story, story);
    for (const name of ["Sara Hansen", "PETER", "Anne Isak", "Sondre", "Sara"]) {
      const game = createGame(story);
      game.submit({ nodeId: "start", revision: 0, values: { name, age: "20" } });
      const special = game.getView().choices.find(choice => choice.id === "special");
      if (name === "Sondre" || name === "Sara") {
        assert.equal(special?.enabled ?? false, false);
        if (mode === "hide") assert.equal(special, undefined);
      } else {
        assert.equal(special.enabled, true);
        const view = game.getView(); game.choose({ nodeId: view.nodeId, revision: view.revision, choiceId: "special" });
        assert.equal(game.getView().type, "end");
      }
    }
  }
});

test("OG krever alle delene og har høyere prioritet enn ELLER", () => {
  for (const [value, name, matches] of [
    ["sara&hansen,peter", "SARA   Hansen", true],
    ["sara&hansen,peter", "Peter", true],
    ["sara&hansen,peter", "Sara Olsen", false],
    ["sara&hansen,peter", "Hansen alene", false],
    ["sara,peter&hansen", "Sara Olsen", true],
    ["sara,peter&hansen", "Peter Olsen", false],
    ["sara&hansen,peter&olsen", "Peter Hansen", false],
    ["sara&hansen,peter&olsen", "PETER Olsen", true],
    ["a&b&c", "cba", true],
    [String.raw`a\&b,peter`, "a&b", true],
    [String.raw`a\&b,peter`, "a alene og b alene", false],
  ]) {
    const game = createGame(conditionalStory({ variable: "name", op: "contains", value }));
    game.submit({ nodeId: "start", revision: 0, values: { name, age: "20" } });
    assert.equal(game.getView().nodeId, matches ? "matched" : "ending", `${name} inneholder ${value}`);
  }
});

test("negative tekstkrav negerer hele kombinasjonen av ELLER og OG", () => {
  for (const [op, value, name, matches] of [
    ["not_contains", "sara&hansen", "Sara Hansen", false],
    ["not_contains", "sara&hansen", "Sara Olsen", true],
    ["not_contains", "sara&hansen,peter", "Sara Olsen", true],
    ["not_contains", "sara&hansen,peter", "Peter Olsen", false],
    ["not_contains", "sara&hansen,peter&olsen", "Peter Hansen", true],
    ["not_contains", "sara&hansen,peter&olsen", "Peter Olsen", false],
    ["eq", "sara&sara,peter", "Sara", true],
    ["ne", "sara&sara,peter", "Sara", false],
    ["ne", "sara&hansen,peter", "Sara", true],
    ["ne", "sara&hansen,peter", "Peter", false],
  ]) {
    const story = conditionalStory({ variable: "name", op, value }), game = createGame(story, { seed: 123 });
    const action = { nodeId: "start", revision: 0, values: { name, age: "20" } };
    game.submit(action);
    assert.equal(game.getView().nodeId, matches ? "matched" : "ending", `${name} ${op} ${value}`);
    const replay = createGame(story, { seed: 123 }); replay.submit(action);
    assert.deepEqual(replay.getState(), game.getState());
  }
});

test("tallvariabler sammenlignes med full presisjon", () => {
  for (const [op, value, matches] of [["eq", 20.125, true], ["ne", 20.125, false], ["gt", 20.124, true], ["gte", 20.125, true], ["lt", 20.125, false], ["lte", 20.125, true]]) {
    const game = createGame(conditionalStory({ variable: "age", op, value }));
    game.submit({ nodeId: "start", revision: 0, values: { name: "Sara", age: "20,125" } });
    assert.equal(game.getView().nodeId, matches ? "matched" : "ending");
    assert.equal(game.getState().variables.age, 20.125);
  }
});

test("variabelkrav kan sperre og skjule valg uten å endre tilstanden ved avvisning", () => {
  for (const mode of ["disable", "hide"]) {
    const story = conditionalStory();
    story.nodes[0].next = "choose";
    story.nodes.push({ id: "choose", type: "scene", title: "Velg", text: "Hei", choices: [
      { id: "special", text: "Spesielt valg", next: "matched", availableIf: { variable: "name", op: "contains", value: "sara" }, unavailable: { mode, reason: "Kun Sara" } },
      { id: "safe", text: "Vanlig vei", next: "ending" },
    ] });
    const game = createGame(story);
    game.submit({ nodeId: "start", revision: 0, values: { name: "Peter", age: "20" } });
    assert.equal(game.getView().choices.length, mode === "hide" ? 1 : 2);
    const before = game.getState();
    assert.throws(() => game.choose({ nodeId: "choose", revision: 1, choiceId: "special" }), { code: "choice-unavailable" });
    assert.deepEqual(game.getState(), before);
    const allowed = createGame(story); allowed.submit({ nodeId: "start", revision: 0, values: { name: "SARA", age: "20" } });
    assert.equal(allowed.getView().choices[0].enabled, true);
  }
});

test("variabelkrav får feltfeil ved feil type, ukjent variabel eller manglende innsamling på en gren", () => {
  for (const [condition, code, field] of [
    [{ variable: "name", op: "eq", value: 12 }, "condition-value-type", "value"],
    [{ variable: "age", op: "eq", value: "20" }, "condition-value-type", "value"],
    [{ variable: "name", op: "gt", value: "sara" }, "condition-operator", "op"],
    [{ variable: "age", op: "contains", value: 20 }, "condition-operator", "op"],
    [{ variable: "unknown", op: "contains", value: "sara" }, "unknown-variable", "variable"],
  ]) assert.ok(validateStory(conditionalStory(condition)).errors.some(error => error.code === code && error.path.endsWith(`/${field}`)));
  const story = conditionalStory();
  story.start = "branch"; story.nodes[0].type = "input";
  story.nodes.push({ id: "branch", type: "scene", title: "Velg", text: "Velg", choices: [
    { id: "ask", text: "Spør om navn", next: "start" }, { id: "skip", text: "Hopp over", next: "name_check" },
  ] });
  let result = validateStory(story);
  assert.ok(result.errors.some(error => error.code === "unset-variable" && error.path.endsWith("/cases/0/when/variable")));
  story.nodes.at(-1).choices[1].next = "start";
  assert.equal(validateStory(story).valid, true);
  story.nodes[0].fields = story.nodes[0].fields.filter(field => field.variable !== "name");
  story.nodes.at(-1).choices[0].availableIf = { variable: "name", op: "contains", value: "sara" };
  story.nodes.at(-1).choices[0].unavailable = { mode: "disable", reason: "Mangler navn" };
  result = validateStory(story);
  assert.ok(result.errors.some(error => error.code === "unset-variable" && error.path.endsWith("/availableIf/variable")));
});

test("uferdige tekstkrav kan lagres og piltekst viser variabelkravet", () => {
  const story = conditionalStory();
  assert.equal(links(story).find(link => link.from === "name_check").label, "@name inneholder «sara»");
  assert.deepEqual(defaultCondition(story), { expression: "" });
  story.nodes.at(-1).cases[0].when.value = "";
  assert.deepEqual(readDraft(exportProject(createEditor(story).snapshot())).story, story);
  assert.equal(validateStory(story).valid, false);
});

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
