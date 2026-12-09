import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { describeIssue, TODO_TEXT, validateStory, validateStorySteps } from "../public/js/validation.js";
import validateGenerated from "../public/js/generated/story-schema.js";
import { demo, copyDemo, inputStory, loopStory } from "./helpers.js";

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

test("TODO-varsler peker til hver forfattertekst og forsvinner når tekstene fylles ut", () => {
  const story = inputStory();
  story.nodes.push({ id: "scene", type: "scene", title: TODO_TEXT, text: TODO_TEXT, choices: [
    { id: "continue", text: TODO_TEXT, hint: TODO_TEXT, next: "ending", availableIf: { variable: "age", op: "gte", value: 18 }, unavailable: { mode: "disable", reason: TODO_TEXT } },
  ] });
  story.nodes[0].next = "scene";
  story.nodes[0].fields[0].prompt = TODO_TEXT;
  const result = validateStory(story);
  assert.equal(result.valid, true);
  assert.deepEqual(result.warnings.filter(item => item.code === "todo-text").map(item => item.path), [
    "/nodes/0/fields/0/prompt", "/nodes/2/title", "/nodes/2/text", "/nodes/2/choices/0/text", "/nodes/2/choices/0/hint", "/nodes/2/choices/0/unavailable/reason",
  ]);
  assert.match(describeIssue(story, result.warnings[1]), /scene.*Tittel.*TODO/);
  const filled = JSON.parse(JSON.stringify(story).replaceAll(TODO_TEXT, "Ferdig tekst"));
  assert.equal(validateStory(filled).warnings.some(item => item.code === "todo-text"), false);
});

test("TODO vises også ved uferdige koblinger og ugyldige importerte felt", () => {
  const story = copyDemo();
  story.nodes[0].choices[0].next = "";
  story.nodes[0].choices[0].text = "todo: fullfør dette valget";
  story.nodes.push(null, { choices: [null], fields: [null] });
  const result = validateStory(story);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(item => item.path === "/nodes/0/choices/0/next"));
  assert.deepEqual(result.warnings.map(item => item.path), ["/nodes/0/choices/0/text"]);
});

test("vanlig tekst og genererte ID-er uten TODO-markering gir ikke TODO-varsel", () => {
  const story = copyDemo(); story.nodes.at(-1).id = "todo_ending";
  story.nodes[0].choices[0].next = "todo_ending";
  story.nodes[0].text = "En todo-liste ligger på bordet.";
  assert.equal(validateStory(story).warnings.some(item => item.code === "todo-text"), false);
});

function timelineStory() {
  const story = loopStory(); story.start = "start";
  const scene = (id, time, targets) => ({ id, type: "scene", title: id, text: "Historietekst", ...(time ? { time } : {}),
    choices: targets.map((next, index) => ({ id: `choice_${index}`, text: "Gå videre", next })) });
  story.nodes = [scene("start", "09:00", ["early", "late"]), scene("early", "10:00", ["bridge"]),
    scene("late", "12:00", ["bridge"]), scene("bridge", null, ["ending"]),
    { id: "ending", type: "end", title: "Avslutning", text: "Ferdig", time: "11:00" }];
  return story;
}

test("tidsvarselet viser overgangen og arvet tid ved sammenslåing av grener", () => {
  const story = timelineStory(); story.nodes[2].showTime = false;
  const result = validateStory(story), warnings = result.warnings.filter(item => item.code === "time-backwards");
  assert.equal(result.valid, true);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].path, "/nodes/4/time");
  assert.match(warnings[0].message, /bridge.*valg 1.*ending.*12:00 til 11:00/);
  assert.match(warnings[0].message, /Endre klokkeslettet/);
  // The chunked editor and synchronous export enforce the same checks.
  const steps = validateStorySteps(story); let step;
  do { step = steps.next(); } while (!step.done);
  assert.deepEqual(step.value, result);
});

test("tid som står stille eller går fremover varsles ikke", () => {
  const story = timelineStory(); story.nodes[2].time = "11:00";
  assert.deepEqual(validateStory(story).warnings, []);
  delete story.nodes[4].time;
  assert.deepEqual(validateStory(story).warnings, []);
});

test("tidskontroll følger både betingelser, tilfeldigheter og inndata", () => {
  for (const bridge of [
    { type: "check", cases: [{ id: "yes", when: { stat: "focus", op: "gte", value: 5 }, next: "ending" }], fallback: { next: "ending" } },
    { type: "random", probability: 30, success: { next: "ending" }, failure: { next: "ending" } },
    { type: "input", text: "Skriv navnet ditt", fields: [{ variable: "name", prompt: "Navn?" }], next: "ending" },
  ]) {
    const story = timelineStory();
    story.variables = { name: { label: "Navn", type: "text" } };
    story.nodes[3] = { id: "bridge", title: "Mellomblokk", ...bridge };
    const result = validateStory(story), warnings = result.warnings.filter(item => item.code === "time-backwards");
    assert.equal(result.valid, true, JSON.stringify(result.errors));
    assert.equal(warnings.length, bridge.type === "input" ? 1 : 2);
    assert.ok(warnings.every(item => item.path === "/nodes/4/time" && item.message.includes("12:00 til 11:00")));
    if (bridge.type === "check") assert.match(warnings[1].message, /Ellers/);
    if (bridge.type === "random") assert.match(warnings[1].message, /Mislykkes/);
  }
});

test("ulike arvede tider kontrolleres, mens løkker ikke dupliserer tidsvarsler", () => {
  const story = timelineStory(); story.nodes[1].time = "13:00";
  const warnings = validateStory(story).warnings.filter(item => item.code === "time-backwards");
  assert.equal(warnings.length, 2);
  assert.ok(warnings.some(item => item.message.includes("13:00 til 11:00")));
  assert.ok(warnings.some(item => item.message.includes("12:00 til 11:00")));
  const loop = loopStory(); loop.nodes[0].time = "10:00"; loop.nodes[1].time = "09:00";
  assert.equal(validateStory(loop).warnings.filter(item => item.code === "time-backwards").length, 1);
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
