import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:net";
import { newStory, layoutGraph } from "../public/editor/model.js";
import { createSharedEditor } from "../public/editor/shared-model.js";

const portable = resolve(".local/php/php.exe");
const php = process.env.PHP_BINARY || (existsSync(portable) ? portable : "php");
const phpArgs = php === portable ? ["-n", "-d", `extension_dir=${resolve(".local/php/ext")}`, "-d", "extension=pdo_sqlite"] : [];
const available = spawnSync(php, [...phpArgs, "-m"], { encoding: "utf8", windowsHide: true });

test("PHP-API: samtidig redigering, atomiske konflikter, markeringer og prosjektbytte", { skip: available.status !== 0 || !available.stdout.includes("pdo_sqlite") ? "Krever PHP med PDO SQLite (sett PHP_BINARY)." : false }, async t => {
  mkdirSync(".local", { recursive: true });
  const database = resolve(`.local/shared-test-${process.pid}.sqlite`);
  const socket = createServer(); await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const child = spawn(php, [...phpArgs, "-S", `127.0.0.1:${port}`, "-t", "public"], { env: { ...process.env, ODAG_EDITOR_SQLITE: database }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise(resolve => child.once("exit", resolve));
  t.after(async () => { child.kill(); await exited; if (existsSync(database)) unlinkSync(database); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("PHP startet ikke")), 6000);
    child.once("error", reject);
    child.stderr.on("data", data => { if (String(data).includes("Development Server")) { clearTimeout(timeout); resolve(); } });
  });
  async function request(user, action, extra = {}, expected = 200) {
    const response = await fetch(`http://127.0.0.1:${port}/editor/api.php`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user, action, session: user.toLowerCase() + "_test_session", ...extra }) });
    const data = await response.json(); assert.equal(response.status, expected, JSON.stringify(data)); return data;
  }
  const story = newStory(); const project = { format: 1, layoutVersion: 2, story, positions: layoutGraph(story) };
  assert.equal((await request("Albin", "poll", { revision: -1 })).project, null);
  let current = await request("Albin", "initialize", { project });
  await t.test("eldre database får aktivitetsrader uten å endre prosjektet", async () => {
    const legacy = spawnSync(php, [...phpArgs, "-r", '$db = new PDO("sqlite:" . $argv[1]); $db->exec("DROP TABLE odag_editor_activity");', database], { encoding: "utf8", windowsHide: true });
    assert.equal(legacy.status, 0, legacy.stderr);
    const upgraded = await request("Albin", "poll", { revision: -1 });
    assert.equal(upgraded.revision, current.revision);
    assert.deepEqual(upgraded.project, current.project);
    assert.deepEqual(upgraded.versions, current.versions);
    assert.equal(upgraded.activity.length, 4);
    assert.ok(upgraded.activity.every(user => user.lastChangedAt === 0 && user.revision === 0));
  });
  await request("Peter", "initialize", { project }, 409);
  const a = structuredClone(current.project.story.nodes[0]); a.text = "Albin";
  current = await request("Albin", "save", { nodeId: "start", changes: [{ key: "node:start", version: 1, value: { node: a, position: project.positions.start } }] });
  const b = structuredClone(story.nodes[1]); b.text = "Peter";
  current = await request("Peter", "save", { nodeId: "ending", changes: [{ key: "node:ending", version: 1, value: { node: b, position: project.positions.ending } }] });
  assert.equal(current.project.story.nodes[0].text, "Albin");
  assert.equal(current.project.story.nodes[1].text, "Peter");
  assert.deepEqual(current.peers, [{ name: "Albin", nodeId: "start" }]);
  assert.equal(current.activity.find(user => user.name === "Albin").revision, 2);
  assert.equal(current.activity.find(user => user.name === "Peter").revision, 3);
  assert.ok(current.activity.find(user => user.name === "Peter").lastChangedAt > 0);
  await request("Sondre", "save", { changes: [{ key: "node:ending", version: 3, value: { node: { ...b, text: "Skal ikke lagres" }, position: null } }, { key: "node:start", version: 1, value: { node: a, position: null } }] }, 409);
  current = await request("Isak", "poll", { revision: -1 });
  assert.equal(current.revision, 3); assert.equal(current.project.story.nodes[1].text, "Peter");
  assert.equal(current.activity.find(user => user.name === "Sondre").lastChangedAt, 0, "Avvist lagring teller ikke som endring");
  assert.equal(current.activity.find(user => user.name === "Isak").lastChangedAt, 0, "Nettlesersjekker teller ikke som endring");
  assert.equal(Object.hasOwn(await request("Albin", "poll", { revision: 3 }), "project"), false);
  await request("Albin", "replace", { revision: 1, project }, 409);
  await request("Albin", "save", { changes: [{ key: "node:start", version: 2, value: { node: { ...a, type: "unknown" }, position: null } }] }, 400);
  current = await request("Albin", "save", { changes: [{ key: "node:ending", version: 3, value: null }] });
  assert.equal(current.versions["node:ending"], 4);
  await request("Peter", "save", { changes: [{ key: "node:ending", version: 0, value: { node: b, position: null } }] }, 409);
  current = await request("Albin", "save", { changes: [{ key: "node:ending", version: 4, value: { node: b, position: null } }] });
  assert.equal(current.versions["node:ending"], 5);
  const incomplete = structuredClone(current.project); incomplete.story.nodes[0].next = ""; incomplete.story.nodes[0].text = "";
  current = await request("Isak", "replace", { project: incomplete, revision: current.revision });
  assert.equal(current.project.story.nodes[0].text, "");
  await request("Peter", "leave");
  const afterLeave = await request("Albin", "poll", { revision: -1 });
  assert.equal(afterLeave.peers.some(peer => peer.name === "Peter"), false);
  assert.equal(afterLeave.activity.find(user => user.name === "Peter").online, false);
  assert.equal(afterLeave.activity.find(user => user.name === "Peter").lastChangedAt, current.activity.find(user => user.name === "Peter").lastChangedAt);
  await request("Ukjent", "poll", {}, 400);

  await t.test("åpen fane fra i går beholder endringstid, men ingen blokkmarkering", async () => {
    const yesterday = Math.floor(Date.now() / 1000) - 86400;
    const aged = spawnSync(php, [...phpArgs, "-r", '$db = new PDO("sqlite:" . $argv[1]); $db->prepare("UPDATE odag_editor_activity SET changed_at = ? WHERE name = ?")->execute([(int)$argv[2], "Sondre"]);', database, String(yesterday)], { encoding: "utf8", windowsHide: true });
    assert.equal(aged.status, 0, aged.stderr);
    await request("Sondre", "poll", { nodeId: "start", revision: current.revision });
    const result = await request("Albin", "poll", { revision: current.revision });
    const sondre = result.activity.find(user => user.name === "Sondre");
    assert.equal(sondre.lastChangedAt, yesterday);
    assert.equal(sondre.online, true); assert.equal(sondre.active, false);
    assert.equal(result.peers.some(user => user.name === "Sondre"), false);
  });

  await t.test("start, inndata og variabler lagres og deles som vanlige utkast", async () => {
    const draft = structuredClone(current.project);
    draft.story.variables = { name: { label: "Navn", type: "text" }, count: { label: "Antall", type: "number" } };
    draft.story.nodes[0].fields = [{ variable: "name", prompt: "Hva heter du?" }];
    draft.story.nodes.push({ id: "question", type: "input", title: "Spørsmål", text: "Hei @name", next: "ending", fields: [{ variable: "count", prompt: "Hvor mange?" }] });
    draft.story.nodes[0].next = "question";
    current = await request("Albin", "replace", { revision: current.revision, project: draft });
    const received = await request("Peter", "poll", { revision: -1 });
    assert.deepEqual(received.project, draft);
    const invalid = structuredClone(draft); invalid.story.variables.name.type = "html";
    await request("Peter", "replace", { revision: current.revision, project: invalid }, 400);
    const question = structuredClone(draft.story.nodes.at(-1)); question.fields[0].prompt = "";
    const saved = await request("Peter", "save", { delta: true, revision: current.revision, changes: [{ key: "node:question", version: current.versions["node:question"], value: { node: question, position: null } }] });
    assert.equal(saved.changes[0].value.node.fields[0].prompt, "");
    current = await request("Isak", "poll", { revision: -1 });
  });

  await t.test("variabelkrav i betingelser og spillerens valg lagres gjennom PHP", async () => {
    const draft = structuredClone(current.project);
    draft.story.nodes.push({ id: "name_check", type: "check", title: "Navnesjekk", cases: [{ id: "sara", when: { variable: "name", op: "contains", value: String.raw`sara&hansen,peter,Olsen\, Sara,A\&B` }, next: "ending" }], fallback: { next: "ending" } },
      { id: "name_choice", type: "scene", title: "Velg", text: "Velg", choices: [{ id: "special", text: "Spesielt valg", next: "ending", availableIf: { variable: "count", op: "gte", value: 2 }, unavailable: { mode: "disable", reason: "For få" } }] });
    current = await request("Albin", "replace", { revision: current.revision, project: draft });
    const received = await request("Peter", "poll", { revision: -1 }); assert.deepEqual(received.project, draft);
    const invalid = structuredClone(draft); invalid.story.nodes.at(-2).cases[0].when.op = "gte";
    await request("Peter", "replace", { revision: current.revision, project: invalid }, 400);
    const condition = structuredClone(draft.story.nodes.at(-2)); condition.cases[0].when.value = "";
    const saved = await request("Peter", "save", { revision: current.revision, delta: true, changes: [{ key: "node:name_check", version: current.versions["node:name_check"], value: { node: condition, position: null } }] });
    assert.equal(saved.changes[0].value.node.cases[0].when.value, "");
    current = await request("Isak", "poll", { revision: -1 });
  });

  await t.test("sammensatte uttrykk og uferdige uttrykksutkast deles uten å endre eldre krav", async () => {
    const draft = structuredClone(current.project);
    const expression = '@name == sara && @count >= 2 || @name contains "peter"';
    draft.story.nodes.push({ id: "expression_check", type: "check", title: "Uttrykk", cases: [{ id: "yes", when: { expression }, next: "ending" }], fallback: { next: "ending" } });
    draft.story.nodes.find(node => node.id === "name_choice").choices[0].availableIf = { expression };
    current = await request("Albin", "replace", { revision: current.revision, project: draft });
    const received = await request("Peter", "poll", { revision: -1 }); assert.deepEqual(received.project, draft);
    const invalid = structuredClone(draft); invalid.story.nodes.at(-1).cases[0].when.value = 1;
    await request("Peter", "replace", { revision: current.revision, project: invalid }, 400);
    for (const value of ["", "@name =="]) {
      const node = structuredClone(draft.story.nodes.at(-1)); node.cases[0].when.expression = value;
      const saved = await request("Peter", "save", { revision: current.revision, delta: true, changes: [{ key: "node:expression_check", version: current.versions["node:expression_check"], value: { node, position: null } }] });
      assert.equal(saved.changes[0].value.node.cases[0].when.expression, value);
      current = await request("Isak", "poll", { revision: -1 });
    }
  });

  await t.test("tilfeldige utfall og frivillig prosentvisning deles gjennom PHP", async () => {
    const draft = structuredClone(current.project);
    const random = { id: "roll", type: "random", title: "Et forsøk", probability: 30, effects: { score: -1 }, success: { next: "ending", effects: { score: 10 } }, failure: { next: "ending" } };
    const choice = { id: "risk", type: "scene", title: "Bli med?", text: "Velg", choices: [{ id: "yes", text: "Bli med", next: "roll", showProbability: true }, { id: "no", text: "La være", next: "ending" }] };
    draft.story.nodes.push(random, choice);
    current = await request("Albin", "replace", { revision: current.revision, project: draft });
    const received = await request("Peter", "poll", { revision: -1 });
    assert.deepEqual(received.project, draft);
    const invalid = structuredClone(draft); invalid.story.nodes.at(-1).choices[0].showProbability = "yes";
    await request("Peter", "replace", { revision: current.revision, project: invalid }, 400);
    const saved = await request("Peter", "save", { revision: current.revision, delta: true, changes: [{ key: "node:roll", version: current.versions["node:roll"], value: { node: { ...random, probability: 45 }, position: null } }] });
    assert.equal(saved.changes[0].value.node.probability, 45);
    current = await request("Isak", "poll", { revision: -1 });
  });

  await t.test("variabeleffekter lagres og deles av PHP, også ved endring av bare en blokk", async () => {
    const draft = structuredClone(current.project);
    draft.story.variables = { ...draft.story.variables, name: { label: "Navn", type: "text" }, age: { label: "Alder", type: "number" } };
    const node = draft.story.nodes.find(node => node.id === "start");
    node.effects = { variables: { name: "Albin", age: 25.125 } };
    current = await request("Albin", "replace", { revision: current.revision, project: draft });
    const received = await request("Peter", "poll", { revision: -1 });
    assert.deepEqual(received.project.story.nodes.find(node => node.id === "start").effects, node.effects);
    node.effects.variables.name = "Peter";
    const saved = await request("Peter", "save", { delta: true, revision: current.revision, changes: [{ key: "node:start", version: current.versions["node:start"], value: { node, position: null } }] });
    assert.equal(saved.changes.find(change => change.key === "node:start").value.node.effects.variables.name, "Peter");
    current = await request("Isak", "poll", { revision: -1 });
    const invalid = structuredClone(current.project); invalid.story.nodes.find(node => node.id === "start").effects.variables.name = true;
    await request("Peter", "replace", { revision: current.revision, project: invalid }, 400);
  });

  await t.test("deltasvar inneholder endringer fra andre, slettinger og nyeste verdi etter flere revisjoner", async () => {
    const since = current.revision;
    const ending = current.project.story.nodes.find(node => node.id === "ending");
    // A large untouched block makes accidental whole-project downloads visible.
    const large = { ...ending, id: "large", text: "Uendret historie. ".repeat(2000) };
    const added = await request("Peter", "save", { revision: since, delta: true, changes: [{ key: "node:large", version: 0, value: { node: large, position: null } }] });
    assert.deepEqual(added.changes.map(change => change.key), ["node:large"]);
    const base = added.revision;
    await request("Peter", "save", { changes: [{ key: "node:ending", version: current.versions["node:ending"], value: { node: { ...ending, text: "Peters siste" }, position: null } }] });
    const saved = await request("Albin", "save", { delta: true, revision: base, changes: [{ key: "node:start", version: current.versions["node:start"], value: { node: { ...a, text: "Albins siste" }, position: null } }] });
    assert.equal(Object.hasOwn(saved, "project"), false);
    assert.equal(Object.hasOwn(saved, "versions"), false);
    assert.deepEqual(saved.changes.map(change => change.key).sort(), ["node:ending", "node:start"]);
    assert.equal(saved.changes.find(change => change.key === "node:ending").value.node.text, "Peters siste");
    const full = await request("Isak", "poll", { revision: -1 });
    assert.ok(JSON.stringify(saved).length < JSON.stringify(full).length / 10);
    await request("Peter", "save", { changes: [{ key: "node:start", version: saved.revision, value: { node: { ...a, text: "Nyeste" }, position: null } }, { key: "node:ending", version: saved.changes.find(change => change.key === "node:ending").version, value: null }] });
    const delta = await request("Isak", "poll", { revision: base, delta: true });
    assert.equal(delta.changes.length, 2);
    assert.equal(delta.changes.find(change => change.key === "node:start").value.node.text, "Nyeste");
    const deleted = delta.changes.find(change => change.key === "node:ending");
    assert.equal(deleted.value, null);
    const unchanged = await request("Isak", "poll", { revision: delta.revision, delta: true });
    assert.deepEqual(Object.keys(unchanged).sort(), ["activity", "ok", "peers", "revision"]);
    const recreated = await request("Albin", "save", { revision: delta.revision, delta: true, changes: [{ key: "node:ending", version: deleted.version, value: { node: ending, position: null } }] });
    assert.deepEqual(recreated.changes.map(change => change.key), ["node:ending"]);
    const replacement = structuredClone(project); replacement.story.nodes.reverse();
    const replaced = await request("Albin", "replace", { revision: recreated.revision, project: replacement });
    const reset = await request("Isak", "poll", { revision: recreated.revision, delta: true });
    assert.deepEqual(reset.nodeOrder, replacement.story.nodes.map(node => node.id));
    assert.equal(reset.changes.find(change => change.key === "node:large").value, null);
    assert.equal(reset.revision, replaced.revision);
    assert.ok((await request("Isak", "poll", { revision: replaced.revision + 1, delta: true })).project);

    // Old installations used per-block counters rather than project revisions.
    // Loading that snapshot first must allow editing without a schema migration.
    const legacyVersions = Object.fromEntries(Object.keys(replaced.versions).map(key => [key, 1]));
    const legacy = spawnSync(php, [...phpArgs, "-r", '$db = new PDO("sqlite:" . $argv[1]); $db->prepare("UPDATE odag_editor_project SET versions = ?")->execute([$argv[2]]);', database, JSON.stringify(legacyVersions)], { encoding: "utf8", windowsHide: true });
    assert.equal(legacy.status, 0, legacy.stderr);
    const snapshot = await request("Albin", "poll", { revision: -1 });
    const albin = createSharedEditor(snapshot, "Albin"), peter = createSharedEditor(snapshot, "Peter");
    albin.change(story => { story.nodes.find(node => node.id === "start").text = "Albins tekst"; });
    peter.change(story => { story.nodes.find(node => node.id === "ending").text = "Peters tekst"; });
    async function saveEditor(name, editor) {
      const changes = editor.changes();
      const result = await request(name, "save", { revision: editor.revision(), delta: true, changes });
      assert.deepEqual(editor.receive(result, changes), []); return result;
    }
    const first = await saveEditor("Albin", albin);
    const second = await saveEditor("Peter", peter);
    assert.equal(second.changes.length, 2);
    albin.receive(await request("Albin", "poll", { revision: first.revision, delta: true }));
    albin.undo(); const undone = await saveEditor("Albin", albin);
    const afterUndo = await request("Isak", "poll", { revision: -1 });
    assert.equal(afterUndo.project.story.nodes.find(node => node.id === "start").text, project.story.nodes[0].text);
    assert.equal(afterUndo.project.story.nodes.find(node => node.id === "ending").text, "Peters tekst");

    // In this isolated test database, an unreadable document proves the unchanged
    // path does not decode the story. A full load still detects that corruption.
    const corrupted = spawnSync(php, [...phpArgs, "-r", '$db = new PDO("sqlite:" . $argv[1]); $db->exec("UPDATE odag_editor_project SET document = char(123)");', database], { encoding: "utf8", windowsHide: true });
    assert.equal(corrupted.status, 0, corrupted.stderr);
    assert.equal((await request("Isak", "poll", { revision: undone.revision, delta: true })).revision, undone.revision);
    await request("Isak", "poll", { revision: -1 }, 400);
  });
});
