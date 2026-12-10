import test from "node:test";
import assert from "node:assert/strict";
import { copyDemo, demo, loopStory, randomStory } from "./helpers.js";
import { TODO_TEXT, validateStory } from "../public/js/validation.js";
import { createEditor, defaultCondition, DRAFT_KEY, exportProject, exportStory, GRID_SIZE, layoutGraph, LAYOUT_VERSION, links, newStory, nodeDimensions, parseStory, readDraft, saveDraft, snapPosition, startPreview } from "../public/editor/model.js";

test("målrettet redigering deler uendret tilstand og holder lesninger og angrehistorikk skrivebeskyttet", t => {
  const editor = createEditor(demo), before = editor.read();
  const clones = t.mock.method(globalThis, "structuredClone");
  editor.changeNode(demo.start, node => { node.text = "Ny tekst"; }, "text");
  const after = editor.read();
  assert.equal(clones.mock.callCount(), 1, "Bare den redigerte blokken kopieres");
  assert.equal(after.story.nodes[1], before.story.nodes[1]);
  assert.equal(after.story.stats, before.story.stats); assert.equal(after.positions, before.positions);
  assert.throws(() => { after.story.nodes[1].text = "Utenom modellen"; }, TypeError);
  assert.throws(() => editor.changeNode(demo.start, node => { node.id = "other"; }), /rename/);
  assert.equal(editor.read(), after);
  editor.changeNode(demo.start, node => { node.text = "Ny tekst"; }, "text");
  assert.equal(editor.read(), after, "En tom endring lager ingen ny tilstand");
  editor.undo(); assert.equal(editor.read(), before);
  editor.redo(); assert.equal(editor.read(), after);
  const exported = editor.snapshot(); exported.story.nodes[0].text = "Ekstern kopi";
  assert.equal(editor.read().story.nodes[0].text, "Ny tekst");
});

test("metadata og flytting bevarer blokkene og kan angres hver for seg", () => {
  const editor = createEditor(demo), nodes = editor.read().story.nodes;
  editor.changeMeta(story => { story.title = "Ny tittel"; });
  assert.equal(editor.read().story.nodes, nodes);
  editor.move(demo.start, { x: 22, y: -44 });
  assert.equal(editor.read().story.nodes, nodes);
  assert.deepEqual(editor.read().positions[demo.start], { x: 22, y: -44 });
  editor.undo(); assert.equal(editor.read().positions[demo.start], undefined);
  assert.equal(editor.read().story.title, "Ny tittel");
  editor.undo(); assert.equal(editor.read().story.title, demo.title);
  assert.throws(() => editor.changeMeta(story => { story.nodes[0].text = "Feil vei"; }), TypeError);
  assert.equal(editor.read().story.nodes, nodes);
});

test("en ny historie er gyldig og kan spilles til avslutning uten demoens innhold", () => {
  const data = newStory(); assert.equal(validateStory(data).valid, true);
  const game = startPreview(data); const view = game.getView();
  game.submit({ nodeId: view.nodeId, revision: view.revision, values: {} });
  assert.equal(game.getView().type, "end");
  assert.deepEqual(data.stats, {});
});

test("nye blokker får TODO i forfattertekst uten å endre ID-er eller valgfrie felt", () => {
  const editor = createEditor(demo);
  for (const type of ["scene", "check", "random", "end", "input", "start"]) {
    const id = editor.add(type), node = editor.read().story.nodes.find(item => item.id === id);
    assert.match(id, /^[a-z][a-z0-9_]*$/);
    assert.equal(node.title, TODO_TEXT);
    if (["scene", "end", "input", "start"].includes(type)) assert.equal(node.text, TODO_TEXT);
    if (type === "scene") assert.equal(node.choices[0].text, TODO_TEXT);
    if (["input", "start"].includes(type)) assert.deepEqual(node.fields, []);
    assert.equal(Object.hasOwn(node, "time"), false);
    assert.equal(Object.hasOwn(node, "location"), false);
  }
  assert.deepEqual(editor.read().story.nodes.slice(0, demo.nodes.length), demo.nodes);
  for (const node of newStory().nodes) {
    assert.equal(node.title, TODO_TEXT); assert.equal(node.text, TODO_TEXT);
  }
});

test("TODO-markeringer bevares i utkast og eksport og stopper ikke testspill", () => {
  const story = newStory();
  assert.equal(validateStory(story).warnings.filter(item => item.code === "todo-text").length, 4);
  const draft = readDraft(exportProject({ story, positions: {} }));
  assert.deepEqual(draft.story, story);
  assert.deepEqual(parseStory(exportStory(story)), story);
  assert.equal(startPreview(story).getView().text, TODO_TEXT);
});

test("tilfeldighetsblokker opprettes, kobles, kopieres, omdøpes og slettes med angre", () => {
  const editor = createEditor(randomStory());
  const id = editor.addAfterChoice("departure", 0, "random");
  let data = editor.snapshot().story;
  assert.equal(data.nodes.find(node => node.id === "departure").choices[0].next, id);
  assert.equal(data.nodes.find(node => node.id === id).success.next, "shortcut_check");
  editor.connect(id, 1, "end_home"); editor.rename("end_home", "go_home");
  assert.equal(editor.snapshot().story.nodes.find(node => node.id === id).failure.next, "go_home");
  editor.connect(id, 0, id); const copy = editor.duplicate(id);
  assert.equal(editor.snapshot().story.nodes.find(node => node.id === copy).success.next, copy);
  editor.remove("go_home");
  assert.equal(editor.snapshot().story.nodes.find(node => node.id === id).failure.next, "");
  editor.undo(); assert.equal(editor.snapshot().story.nodes.find(node => node.id === id).failure.next, "go_home");
  const read = readDraft(exportProject(editor.snapshot())); assert.deepEqual(read.story, editor.snapshot().story);
  data = randomStory(); const random = data.nodes.find(node => node.type === "random");
  assert.deepEqual(links(data).filter(edge => edge.from === random.id).map(edge => edge.label), ["30 % · Lykkes", "70 % · Mislykkes"]);
  assert.equal(startPreview(data, { seed: 0 }).getState().seed, 0);
  random.probability = 130; random.success.next = "";
  assert.deepEqual(readDraft(exportProject({ story: data, positions: {} })).story, data, "Uferdige prosentfelt og koblinger skal fortsatt kunne lagres");
});

test("lange titler og ID-er får større blokker og plass i automatisk oppsett", () => {
  const data = copyDemo(); data.nodes[1].title = "En veldig lang tittel som skal få plass i sin helhet";
  const short = nodeDimensions(data.nodes[0]), wide = nodeDimensions(data.nodes[1]);
  assert.ok(wide.width > short.width);
  assert.ok(nodeDimensions({ title: "Kort", id: "en_svært_lang_id_med_mange_tegn" }).width > 216);
  const positions = layoutGraph(data);
  for (let i = 0; i < data.nodes.length; i++) for (let j = i + 1; j < data.nodes.length; j++) {
    const a = { ...positions[data.nodes[i].id], ...nodeDimensions(data.nodes[i]) }, b = { ...positions[data.nodes[j].id], ...nodeDimensions(data.nodes[j]) };
    assert.equal(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, false);
  }
  assert.deepEqual(layoutGraph(data, { [data.start]: { x: -88, y: -44 } })[data.start], { x: -88, y: -44 });
});

test("import og eksport beholder hele historieformatet uten editorens plasseringer", () => {
  const editor = createEditor(demo, layoutGraph(demo));
  const exported = exportStory(editor.snapshot().story);
  assert.deepEqual(parseStory(exported), demo);
  assert.equal(Object.hasOwn(JSON.parse(exported), "positions"), false);
  assert.throws(() => parseStory('{"nodes":[]}'), /ikke en gyldig historie/);
  assert.throws(() => parseStory("{ødelagt"), SyntaxError);
});

test("endring av blokk-ID oppdaterer start, valg, utfall, fallback og plassering atomisk", () => {
  const data = loopStory();
  data.nodes.push({ id: "check", type: "check", title: "Test", cases: [{ id: "yes", when: { stat: "focus", op: "gte", value: 5 }, next: "room" }], fallback: { next: "room" } });
  const editor = createEditor(data, { room: { x: 10, y: 20 } });
  editor.rename("room", "new_room");
  const snapshot = editor.snapshot();
  assert.equal(snapshot.story.start, "new_room");
  assert.equal(snapshot.story.nodes[0].choices[0].next, "new_room");
  assert.equal(snapshot.story.nodes[2].cases[0].next, "new_room");
  assert.equal(snapshot.story.nodes[2].fallback.next, "new_room");
  assert.deepEqual(snapshot.positions.new_room, { x: 10, y: 20 });
  assert.equal(Object.hasOwn(snapshot.positions, "room"), false);
  editor.undo(); assert.deepEqual(editor.snapshot().story, data);
  editor.redo(); assert.equal(editor.snapshot().story.start, "new_room");
});

test("avvist ID-endring endrer verken historie eller angrehistorikk", () => {
  const editor = createEditor(demo); const before = editor.snapshot();
  assert.throws(() => editor.rename(demo.start, "disco_party"), /allerede/);
  assert.throws(() => editor.rename(demo.start, "Norsk ID"), /engelske bokstaver/);
  assert.deepEqual(editor.snapshot(), before);
  assert.equal(editor.canUndo(), false);
});

test("kopiering får unik ID, beholder betingelser og effekter og isolerer kopien", () => {
  const editor = createEditor(demo);
  const id = editor.duplicate("disco_party");
  const another = editor.duplicate("disco_party");
  assert.notEqual(id, another);
  editor.change(data => { data.nodes.find(node => node.id === id).choices[0].effects.score = 123; });
  assert.equal(editor.snapshot().story.nodes.find(node => node.id === "disco_party").choices[0].effects.score, 20);
  assert.deepEqual(editor.snapshot().story.nodes.find(node => node.id === id).choices[0].availableIf, { flag: "helped_friend", op: "eq", value: true });
  assert.deepEqual(demo.nodes.find(node => node.id === "disco_party").choices[0].effects.score, 20);
});

test("en kopiert selvkobling peker til kopien", () => {
  const editor = createEditor(loopStory()); const id = editor.duplicate("room");
  const copy = editor.snapshot().story.nodes.find(node => node.id === id);
  assert.equal(copy.choices[0].next, id);
  assert.equal(copy.choices[1].next, "done");
});

test("sletting beskytter start, tømmer innkommende koblinger og kan angres samlet", () => {
  const editor = createEditor(demo);
  assert.throws(() => editor.remove(demo.start), /startblokk/);
  const before = editor.snapshot();
  editor.remove("end_complete");
  const data = editor.snapshot().story;
  assert.equal(data.nodes.find(node => node.id === "disco_party").choices[1].next, "");
  assert.equal(data.nodes.find(node => node.id === "friend_team").choices[0].next, "");
  assert.equal(data.nodes.some(node => node.id === "end_complete"), false);
  editor.undo(); assert.deepEqual(editor.snapshot(), before);
  const id = editor.duplicate("end_home");
  editor.remove(id);
  assert.equal(editor.snapshot().story.nodes.some(node => node.id === id), false);
  editor.undo(); assert.equal(editor.snapshot().story.nodes.some(node => node.id === id), true);
});

test("nye blokker bruker dagens format, og manglende kobling oppdages før eksport", () => {
  const editor = createEditor(demo);
  for (const type of ["scene", "check", "end"]) {
    const id = editor.add(type);
    assert.equal(editor.snapshot().story.nodes.find(node => node.id === id).type, type);
    assert.equal(validateStory(editor.snapshot().story).valid, true);
  }
  editor.change(data => { data.nodes[0].choices[0].next = ""; });
  assert.throws(() => exportStory(editor.snapshot().story), /Rett feilene/);
});

test("redigering i samme felt grupperes, angre gjenoppretter og ny redigering fjerner gjør om", () => {
  const editor = createEditor(demo);
  editor.change(data => { data.nodes[0].title = "A"; }, "title");
  editor.change(data => { data.nodes[0].title = "AB"; }, "title");
  editor.undo(); assert.equal(editor.snapshot().story.nodes[0].title, demo.nodes[0].title);
  editor.redo(); assert.equal(editor.snapshot().story.nodes[0].title, "AB");
  editor.undo(); editor.change(data => { data.nodes[0].text = "Ny tekst"; }, "text");
  assert.equal(editor.canRedo(), false);
});

test("utkast tar vare på uferdige felt, tomme valglister, koblinger og egen grafplassering", () => {
  const data = copyDemo();
  data.title = ""; data.id = ""; data.version = 0; data.stats.energy.label = "";
  data.nodes[0].title = ""; data.nodes[0].text = ""; data.nodes[0].time = "";
  data.nodes[0].choices[0].id = ""; data.nodes[0].choices[0].next = "missing";
  data.nodes[1].choices = []; data.nodes[4].cases = [];
  data.nodes[8].choices[0].unavailable.reason = "";
  const storage = new Map();
  saveDraft({ setItem: (key, value) => storage.set(key, value) }, { story: data, positions: { expedition_party: { x: 123, y: 456 } } });
  const restored = readDraft(storage.get(DRAFT_KEY));
  assert.deepEqual(restored.story, data);
  assert.deepEqual(restored.positions.expedition_party, { x: 123, y: 456 });
});

test("ødelagte utkast avvises og ugyldige grafkoordinater brukes ikke", () => {
  assert.throws(() => readDraft('{"format":2}'), /Ukjent/);
  const data = copyDemo(); data.nodes[0].choices = "feil";
  assert.throws(() => readDraft(JSON.stringify({ format: 1, story: data })));
  const restored = readDraft(JSON.stringify({ format: 1, story: demo, positions: { bad: { x: "feil", y: 0 }, good: { x: -10, y: 10 } } }));
  assert.equal(Object.hasOwn(restored.positions, "bad"), false);
  assert.deepEqual(restored.positions.good, { x: -10, y: 10 });
  assert.throws(() => saveDraft({ setItem() { throw new Error("Full lagring"); } }, { story: demo }), /Full lagring/);
});

test("testspill fra betingelsesblokk bruker egne stats og felles kostnad uten å endre utkastet", () => {
  const original = copyDemo(); const initialState = structuredClone(demo.initialState);
  initialState.stats.energy = 40;
  const game = startPreview(demo, { nodeId: "shortcut_check", initialState });
  assert.equal(game.getView().nodeId, "shortcut_success");
  assert.equal(game.getState().stats.energy, 30);
  assert.equal(game.getState().score, 15);
  assert.deepEqual(demo, original);
  assert.equal(initialState.stats.energy, 40);
  assert.throws(() => startPreview(demo, { initialState: { ...initialState, stats: { energy: 999, dignity: 50 } } }), /inneholder feil/);
});

test("testspill fra valgt scene respekterer egne flagg og kan fullføres med samme motor", () => {
  const initialState = structuredClone(demo.initialState); initialState.flags.helped_friend = true;
  const game = startPreview(demo, { nodeId: "disco_party", initialState });
  assert.equal(game.getView().choices[0].enabled, true);
  const play = id => { const view = game.getView(); game.choose({ nodeId: view.nodeId, revision: view.revision, choiceId: id }); };
  play("join_friend_team"); play("continue");
  assert.equal(game.getView().endingId, "end_complete");
  assert.equal(game.getView().score, 20);
});

test("grafen viser begge koblingstyper og layout tåler løkker og beholder flyttede noder", () => {
  assert.ok(links(demo).some(link => link.from === "shortcut_check" && link.label === "Energi ≥ 40"));
  const flags = copyDemo(); flags.nodes.find(node => node.type === "check").cases[0].when = { flag: "helped_friend", op: "ne", value: false };
  assert.ok(links(flags).some(link => link.label === "helped_friend: Ja"));
  assert.ok(links(demo).some(link => link.from === "shortcut_check" && link.to === "shortcut_failure" && link.label === "Ellers"));
  const data = loopStory(); const saved = { room: { x: 777, y: 888 } };
  const positions = layoutGraph(data, saved);
  assert.deepEqual(positions.room, saved.room);
  assert.ok(Number.isFinite(positions.done.x));
  assert.notDeepEqual(positions.done, positions.room);
  assert.deepEqual(saved, { room: { x: 777, y: 888 } });
});

test("oppsettet går ovenfra og ned og samler sideveier under den lengste veien", () => {
  const positions = layoutGraph(demo);
  for (const { from, to } of links(demo)) {
    assert.ok(positions[to].y > positions[from].y + 108, `${from} skal ligge over ${to}`);
  }
  // Branches need different heights when their arrow texts wrap differently.
  assert.ok(positions.departure.y > Math.max(positions.friend_helped.y, positions.break_taken.y) + 108);
  assert.notEqual(positions.friend_helped.x, positions.break_taken.x);
  const loop = layoutGraph(loopStory());
  assert.ok(loop.done.y > loop.room.y);
});

function layoutStory(paths) {
  const data = newStory(); data.start = "root";
  data.nodes = Object.entries(paths).map(([id, targets]) => targets.length
    ? { id, type: "scene", title: id, text: id, choices: targets.map((next, index) => ({ id: `choice_${index}`, text: next, next })) }
    : { id, type: "end", title: id, text: id });
  return data;
}

test("Ordne graf fjerner kryss ved å endre radrekkefølge og respekterer utgangenes rekkefølge", () => {
  const data = layoutStory({ root: ["left", "right"], left: ["end_right"], right: ["end_left"], end_left: [], end_right: [] });
  const before = structuredClone(data), positions = layoutGraph(data);
  assert.ok(positions.left.x < positions.right.x, "Valg 1 skal ligge før valg 2 når dette gir færrest kryss");
  assert.ok(positions.end_right.x < positions.end_left.x, "Den siste raden skal bytte rekkefølge for å fjerne krysset");
  assert.equal(positions.left.x, positions.end_right.x);
  assert.equal(positions.right.x, positions.end_left.x);
  assert.deepEqual(layoutGraph(data), positions, "Samme historie gir samme oppsett");
  assert.deepEqual(data, before, "Historien og valgrekkefølgen endres aldri");
  const manual = { left: { x: -154, y: 88 }, end_left: { x: 1234, y: -66 } };
  const preserved = layoutGraph(data, manual);
  for (const [id, point] of Object.entries(manual)) assert.deepEqual(preserved[id], point);
});

test("piler som hopper over rader får plass ved siden av mellomliggende blokker", () => {
  const data = layoutStory({ root: ["ending", "chain"], chain: ["middle"], middle: ["ending"], ending: [] });
  const dimensions = { chain: { width: 600, height: 150 }, middle: { width: 350, height: 120 } };
  const positions = layoutGraph(data, {}, dimensions);
  const center = id => positions[id].x + (dimensions[id] ?? nodeDimensions(data.nodes.find(node => node.id === id))).width / 2;
  assert.ok(center("chain") > center("root"), "Første utgang hopper over kjeden og skal få plass til venstre");
  assert.ok(center("middle") > center("root"));
  assert.equal(Object.keys(positions).length, data.nodes.length, "Hjelpepunkter skal aldri lagres som blokker");
  assert.ok(positions.ending.y > positions.middle.y + dimensions.middle.height);
  assert.ok(positions.middle.y - positions.chain.y - dimensions.chain.height < 88, "Enkle kjeder får kortere avstand enn forgreninger");
  data.nodes[0].choices[0].text = "En lengre forklaring på valget som hopper over kjeden. ".repeat(4);
  const expanded = layoutGraph(data, {}, dimensions);
  assert.equal(expanded.chain.y, positions.chain.y, "En lang tekst på snarveien skal ikke skyve den parallelle kjeden ned");
  assert.equal(expanded.middle.y, positions.middle.y);
});

test("en ny blokk dekker ikke en lagret plassering", () => {
  const data = loopStory();
  const saved = layoutGraph(data);
  data.nodes.push({ id: "another", type: "end", title: "Annen slutt", text: "Ferdig" });
  const positions = layoutGraph(data, saved);
  for (const [id, point] of Object.entries(saved)) {
    assert.deepEqual(positions[id], point);
    assert.ok(Math.abs(point.x - positions.another.x) >= 246 || Math.abs(point.y - positions.another.y) >= 138);
  }
});

test("standardkrav kan bruke stat eller flagg", () => {
  assert.deepEqual(defaultCondition(demo), { expression: "stats.energy >= 0" });
  assert.deepEqual(defaultCondition({ stats: {}, initialState: { flags: { visited: false } } }), { expression: "flags.visited" });
});

test("nye og kopierte blokker følger prikkene, også utenfor det opprinnelige kartet", () => {
  assert.deepEqual(snapPosition({ x: 33, y: -15 }), { x: 44, y: -22 });
  for (const point of Object.values(layoutGraph(demo))) {
    assert.equal(point.x % GRID_SIZE, 0); assert.equal(point.y % GRID_SIZE, 0);
  }
  const editor = createEditor(demo, layoutGraph(demo));
  const id = editor.duplicate(demo.start);
  const point = editor.snapshot().positions[id];
  assert.equal(point.x % GRID_SIZE, 0); assert.equal(point.y % GRID_SIZE, 0);
});

test("prosjektfil bevarer uferdig innhold og kartplassering uten å kreve en spillbar historie", () => {
  const data = copyDemo(); data.nodes[0].text = ""; data.nodes[0].choices[0].next = "";
  const editor = createEditor(data, { expedition_party: { x: 725, y: 80 } });
  assert.throws(() => exportStory(data), /Rett feilene/);
  const project = readDraft(exportProject(editor.snapshot()));
  assert.deepEqual(project.story, data);
  assert.deepEqual(project.positions, editor.snapshot().positions);
  assert.equal(project.layoutVersion, LAYOUT_VERSION);
  assert.equal(readDraft(JSON.stringify({ format: 1, story: data })).layoutVersion, 1);
});

test("opprett neste hendelse setter inn en blokk og beholder videre kobling, krav og effekter", () => {
  const editor = createEditor(demo, layoutGraph(demo)); const before = editor.snapshot();
  const id = editor.addAfterChoice("disco_party", 0);
  const { story, positions } = editor.snapshot();
  const original = demo.nodes.find(node => node.id === "disco_party").choices[0];
  const choice = story.nodes.find(node => node.id === "disco_party").choices[0];
  assert.deepEqual(choice, { ...original, next: id });
  const added = story.nodes.find(node => node.id === id);
  assert.equal(added.choices[0].next, original.next);
  assert.equal(added.type, "scene");
  assert.ok(positions[id].y > positions.disco_party.y);
  for (const [key, position] of Object.entries(before.positions)) assert.deepEqual(positions[key], position);
  assert.equal(validateStory(story).valid, true);
  editor.undo(); assert.deepEqual(editor.snapshot(), before);
  editor.redo(); assert.equal(editor.snapshot().story.nodes.length, demo.nodes.length + 1);
});

test("opprett neste hendelse støtter ukoblede valg og avviser ukjente valg atomisk", () => {
  const data = copyDemo(); data.nodes[0].choices[0].next = "";
  const editor = createEditor(data);
  const before = editor.snapshot();
  assert.throws(() => editor.addAfterChoice("shortcut_check", 0), /Valget finnes ikke/);
  assert.throws(() => editor.addAfterChoice(demo.start, 99), /Valget finnes ikke/);
  assert.deepEqual(editor.snapshot(), before);
  const id = editor.addAfterChoice(demo.start, 0);
  assert.equal(editor.snapshot().story.nodes[0].choices[0].next, id);
  assert.equal(validateStory(editor.snapshot().story).valid, true);
});

test("sletting tømmer også betingelsesutfall og fallback uten å endre tekst og effekter", () => {
  const data = copyDemo();
  data.nodes[4].cases[0].next = "end_complete";
  data.nodes[4].fallback.next = "end_complete";
  const editor = createEditor(data, layoutGraph(data)); const before = editor.snapshot();
  editor.remove("end_complete");
  const after = editor.snapshot();
  const expected = structuredClone(data);
  expected.nodes = expected.nodes.filter(node => node.id !== "end_complete");
  expected.nodes[4].cases[0].next = ""; expected.nodes[4].fallback.next = "";
  expected.nodes.find(node => node.id === "disco_party").choices[1].next = "";
  expected.nodes.find(node => node.id === "friend_team").choices[0].next = "";
  assert.deepEqual(after.story, expected);
  assert.equal(Object.hasOwn(after.positions, "end_complete"), false);
  assert.equal(validateStory(after.story).valid, false);
  assert.deepEqual(readDraft(exportProject(after)).story, expected);
  editor.undo(); assert.deepEqual(editor.snapshot(), before);
  editor.redo(); assert.deepEqual(editor.snapshot(), after);
});

test("tegnet kobling endrer bare valgt mål og støtter hendelse, betingelse og ellers", () => {
  const editor = createEditor(demo); const before = editor.snapshot();
  editor.connect("disco_party", 0, "end_home");
  const choice = editor.snapshot().story.nodes[8].choices[0];
  assert.deepEqual(choice, { ...demo.nodes[8].choices[0], next: "end_home" });
  editor.connect("shortcut_check", 0, "end_complete");
  editor.connect("shortcut_check", 1, "end_home");
  const node = editor.snapshot().story.nodes[4];
  assert.deepEqual(node.cases[0], { ...demo.nodes[4].cases[0], next: "end_complete" });
  assert.deepEqual(node.fallback, { ...demo.nodes[4].fallback, next: "end_home" });
  editor.undo(); editor.undo(); editor.undo(); assert.deepEqual(editor.snapshot(), before);
});

test("ukjente koblingspunkter og mål avvises uten delvise endringer", () => {
  const editor = createEditor(demo); const before = editor.snapshot();
  for (const [id, index, target] of [["disco_party", 0, "missing"], ["end_home", 0, demo.start], ["shortcut_check", 2, demo.start], ["disco_party", -1, demo.start]]) {
    assert.throws(() => editor.connect(id, index, target));
    assert.deepEqual(editor.snapshot(), before);
  }
  assert.equal(editor.canUndo(), false);
});
