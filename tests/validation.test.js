import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { describeIssue, validateStory } from "../public/js/validation.js";
import validateGenerated from "../public/js/generated/story-schema.js";
import { demo, copyDemo, loopStory } from "./helpers.js";

test("demoen er gyldig uten varsler", () => {
  assert.deepEqual(validateStory(demo), { valid: true, errors: [], warnings: [] });
});

test("et tomt tekstfelt gir bare feil for den faktiske blokktypen", () => {
  const story = copyDemo(); story.nodes[0].text = "";
  const result = validateStory(story);
  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].path, "/nodes/0/text");
});

test("ID-reglene beholdes og feilen forklarer nøyaktig hvilket valg som må rettes", () => {
  for (const id of ["ovetileksamenpåloftet", "NorskID", "valg med rom", "1_valg", ""]) {
    const story = copyDemo(); story.nodes[0].choices[1].id = id;
    const result = validateStory(story);
    assert.equal(result.valid, false);
    assert.equal(result.errors[0].path, "/nodes/0/choices/1/id");
    assert.match(describeIssue(story, result.errors[0]), /valg 2 → Valg-ID/);
    assert.match(result.errors[0].message, /små engelske bokstaver/);
    assert.match(result.errors[0].message, /start med en bokstav/);
  }
});

test("tomt felt, manglende kobling og ugyldig tid får ulike rettingsforslag", () => {
  const story = copyDemo();
  story.nodes[0].text = ""; story.nodes[0].time = "27:00"; story.nodes[0].choices[0].next = "";
  const errors = validateStory(story).errors;
  assert.match(errors.find(e => e.path.endsWith("/text")).message, /Skriv tekst/);
  assert.match(errors.find(e => e.path.endsWith("/time")).message, /00:00 til 23:59/);
  assert.match(errors.find(e => e.path.endsWith("/next")).message, /tegn en kobling/);
});

test("manglende fallback gir én relevant feil på betingelsesblokken", () => {
  const story = copyDemo(); delete story.nodes[4].fallback;
  const result = validateStory(story);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].message, /fallback/);
  assert.equal(result.errors[0].path, "/nodes/4/fallback");
});

const invalidShapes = [
  ["manglende fallback", story => delete story.nodes.find(node => node.type === "check").fallback],
  ["tom valgliste", story => { story.nodes[0].choices = []; }],
  ["kobling fra sluttblokk", story => { story.nodes.at(-1).next = story.start; }],
  ["ukjent feltnavn", story => { story.nodes[0].typo = true; }],
  ["ugyldig klokkeslett", story => { story.nodes[0].time = "25:00"; }],
  ["ugyldig tidsvisning", story => { story.nodes[0].showTime = "false"; }],
  ["ukjent formatversjon", story => { story.schemaVersion = 2; }],
  ["manglende sperreforklaring", story => { delete story.nodes.find(node => node.id === "disco_party").choices[0].unavailable; }],
  ["ugyldig flaggoperator", story => { story.nodes.find(node => node.id === "disco_party").choices[0].availableIf.op = "gt"; }],
  ["tom tekst", story => { story.nodes[0].text = "  "; }],
  ["ikke-boolsk flagg", story => { story.initialState.flags.helped_friend = "false"; }],
  ["ikke-endelig tall", story => { story.initialState.score = Infinity; }],
];
for (const [label, change] of invalidShapes) {
  test(`schemaet avviser ${label}`, () => {
    const story = copyDemo(); change(story);
    const result = validateStory(story);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some(item => item.code === "schema"));
  });
}

const invalidSemantics = [
  ["duplisert blokk-ID", "duplicate-node", story => story.nodes.push(structuredClone(story.nodes[0]))],
  ["duplisert valg-ID", "duplicate-local-id", story => story.nodes[0].choices.push(structuredClone(story.nodes[0].choices[0]))],
  ["duplisert utfalls-ID", "duplicate-local-id", story => { const node = story.nodes.find(node => node.type === "check"); node.cases.push(structuredClone(node.cases[0])); }],
  ["manglende start", "missing-start", story => { story.start = "missing"; }],
  ["manglende målblokk", "missing-target", story => { story.nodes[0].choices[0].next = "missing"; }],
  ["ukjent stat i betingelse", "unknown-stat", story => { story.nodes.find(node => node.type === "check").cases[0].when.stat = "missing"; }],
  ["ukjent flagg i betingelse", "unknown-flag", story => { story.nodes.find(node => node.id === "disco_party").choices[0].availableIf.flag = "missing"; }],
  ["ukjent statseffekt", "unknown-stat", story => { story.nodes[0].choices[0].effects.stats.missing = 1; }],
  ["ukjent flaggeffekt", "unknown-flag", story => { story.nodes[0].choices[0].effects.flags.missing = true; }],
  ["manglende startstat", "missing-initial-stat", story => { delete story.initialState.stats.energy; }],
  ["ukjent startstat", "unknown-stat", story => { story.initialState.stats.missing = 1; }],
  ["startstat utenfor grensene", "initial-stat-range", story => { story.initialState.stats.energy = 101; }],
  ["omvendte statsgrenser", "stat-range", story => { story.stats.energy.min = 101; }],
];
for (const [label, code, change] of invalidSemantics) {
  test(`grafkontrollen avviser ${label}`, () => {
    const story = copyDemo(); change(story);
    const result = validateStory(story);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some(item => item.code === code));
  });
}

test("gjentatt continue-ID i forskjellige hendelser er tillatt", () => {
  assert.equal(validateStory(demo).valid, true);
  assert.ok(demo.nodes.filter(node => node.choices?.some(choice => choice.id === "continue")).length > 1);
});

test("en nåbar lukket løkke uten vei til avslutning er en feil", () => {
  const story = loopStory(); story.nodes[0].choices.pop();
  assert.ok(validateStory(story).errors.some(item => item.code === "no-ending-path"));
});

test("en unåbar blokk varsles, mens historien fortsatt er gyldig", () => {
  const story = copyDemo(); story.nodes.push({ id: "unused", type: "end", title: "Ubrukt", text: "Ubrukt slutt." });
  const result = validateStory(story);
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some(item => item.code === "unreachable"));
});

test("løkke med mulig avslutning varsles uten å blokkere historien", () => {
  const result = validateStory(loopStory());
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some(item => item.code === "cycle"));
});

test("automatisk løkke med mulig utgang varsles", () => {
  const story = copyDemo(); story.nodes.find(node => node.type === "check").fallback.next = "shortcut_check";
  const result = validateStory(story);
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some(item => item.code === "automatic-cycle"));
});

test("baklengs tid oppdages også gjennom hendelser uten eget klokkeslett", () => {
  const story = copyDemo(); story.nodes.find(node => node.id === "disco_party").time = "09:00";
  assert.ok(validateStory(story).warnings.some(item => item.code === "time-backwards"));
});

test("bare betingede valg gir varsel om mulig låst hendelse", () => {
  const story = copyDemo();
  for (const choice of story.nodes[0].choices) {
    choice.availableIf = { flag: "helped_friend", op: "eq", value: true };
    choice.unavailable = { mode: "disable", reason: "Krever hjelp." };
  }
  assert.ok(validateStory(story).warnings.some(item => item.code === "conditional-dead-end"));
});

test("generert nettleservalidator følger JSON-schemaet og trenger ingen runtimepakker", () => {
  const schema = JSON.parse(readFileSync(new URL("../schemas/story.schema.json", import.meta.url), "utf8"));
  const validate = new Ajv2020().compile(schema);
  const samples = [null, {}, demo, loopStory()];
  for (const node of [null, "tekst", 42, [], {}, { id: "unknown", type: "unknown", title: "Ukjent" }]) {
    const story = copyDemo(); story.nodes[0] = node; samples.push(story);
  }
  for (const [, change] of invalidShapes) { const story = copyDemo(); change(story); samples.push(story); }
  for (const story of samples) assert.equal(validateGenerated(story), validate(story));
  const code = readFileSync(new URL("../public/js/generated/story-schema.js", import.meta.url), "utf8");
  assert.ok(!/\brequire\s*\(|\bfrom\s+["']|\bimport\s*\(/.test(code));
});
