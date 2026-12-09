import test from "node:test";
import assert from "node:assert/strict";
import { createEditor, newStory, layoutGraph, exportProject } from "../public/editor/model.js";
import { createSharedEditor, entities, projectFromEntities } from "../public/editor/shared-model.js";

function state() {
  const story = newStory();
  const project = JSON.parse(exportProject(createEditor(story, layoutGraph(story)).snapshot()));
  return { project, revision: 1, versions: Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1])) };
}
function commit(server, changes) {
  const records = entities(server.project);
  const versions = { ...server.versions };
  for (const change of changes) {
    assert.equal(change.version, versions[change.key] ?? 0);
    if (change.value === null) delete records[change.key]; else records[change.key] = structuredClone(change.value);
    versions[change.key] = server.revision + 1;
  }
  return { project: projectFromEntities(records), revision: server.revision + 1, versions };
}
function delta(server, since) {
  const records = entities(server.project);
  return { revision: server.revision, changes: Object.entries(server.versions).filter(([, version]) => version > since).map(([key, version]) => ({ key, version, value: records[key] ?? null })) };
}
function save(editor, server) { const changes = editor.changes(); const next = commit(server, changes); editor.receive(delta(next, editor.revision()), changes); return next; }
const node = (editor, id) => editor.snapshot().story.nodes.find(item => item.id === id);

test("tilfeldighet kan settes inn etter et valg i samarbeid og angres som én handling", () => {
  let server = state(); const editor = createSharedEditor(server, "Albin");
  const scene = editor.add("scene"); server = save(editor, server);
  const random = editor.addAfterChoice(scene, 0, "random");
  assert.equal(node(editor, random).type, "random");
  assert.equal(node(editor, scene).choices[0].next, random);
  server = save(editor, server);
  const peter = createSharedEditor(server, "Peter"); assert.equal(node(peter, random).probability, 50);
  editor.undo(); server = save(editor, server); peter.receive(server);
  assert.equal(node(peter, random), undefined); assert.equal(node(peter, scene).choices[0].next, "ending");
});

test("to redaktører endrer ulike blokker, og eget Angre bevarer den andres tekst", () => {
  let server = state(); const albin = createSharedEditor(server, "Albin"), peter = createSharedEditor(server, "Peter");
  albin.change(story => { story.nodes[0].text = "Albin skrev dette"; }, "text");
  peter.change(story => { story.nodes[1].text = "Peter skrev slutten"; }, "text");
  server = save(albin, server);
  assert.deepEqual(peter.receive(server), []);
  server = save(peter, server); albin.receive(server);
  albin.undo();
  assert.equal(node(albin, "ending").text, "Peter skrev slutten");
  assert.equal(node(albin, "start").text, newStory().nodes[0].text);
  server = save(albin, server); albin.redo(); server = save(albin, server);
  assert.equal(server.project.story.nodes[0].text, "Albin skrev dette");
  assert.equal(server.project.story.nodes[1].text, "Peter skrev slutten");
});

test("Angre stoppes når en annen har endret samme blokk, også etter en ny egen endring", () => {
  let server = state(); const albin = createSharedEditor(server, "Albin");
  albin.change(story => { story.nodes[0].title = "Albin"; }); server = save(albin, server);
  const peter = createSharedEditor(server, "Peter");
  peter.change(story => { story.nodes[0].text = "Peter"; }); server = save(peter, server); albin.receive(server);
  assert.throws(() => albin.undo(), /endret etter handlingen/);
  albin.change(story => { story.nodes[0].title = "Albin igjen"; }); server = save(albin, server);
  albin.undo(); server = save(albin, server);
  assert.throws(() => albin.undo(), /endret etter handlingen/);
  assert.equal(node(albin, "start").text, "Peter");
});

test("skriving under en pågående lagring beholdes og får riktig ny versjon", () => {
  let server = state(); const editor = createSharedEditor(server, "Albin");
  editor.changeNode("start", node => { node.text = "Første"; }, "text"); const sent = editor.changes();
  editor.changeNode("start", node => { node.text = "Første og andre"; }, "text");
  server = commit(server, sent); editor.receive(delta(server, editor.revision()), sent);
  assert.equal(node(editor, "start").text, "Første og andre");
  assert.equal(editor.changes()[0].version, 2);
  server = save(editor, server); editor.undo();
  assert.equal(node(editor, "start").text, newStory().nodes[0].text);
});

test("målrettede endringer, metadata og flytting deler uendrede blokker og sender bare endrede enheter", () => {
  let server = state(); const a = createSharedEditor(server, "Albin"), b = createSharedEditor(server, "Peter");
  const ending = a.read().story.nodes[1];
  a.changeNode("start", node => { node.text = "Min tekst"; }, "text");
  assert.equal(a.read().story.nodes[1], ending);
  assert.equal(a.hasChanges(), true); assert.deepEqual(a.changes().map(item => item.key), ["node:start"]);
  a.changeNode("start", node => { node.text = newStory().nodes[0].text; }, "text");
  assert.equal(a.hasChanges(), false); assert.deepEqual(a.changes(), []);
  a.changeMeta(story => { story.title = "Felles tittel"; }); server = save(a, server);
  assert.equal(a.hasChanges(), false); b.receive(server);
  a.move("start", { x: 22, y: 44 }); server = save(a, server);
  b.changeNode("ending", node => { node.text = "Peters slutt"; }); server = save(b, server); a.receive(server);
  a.undo(); assert.equal(node(a, "ending").text, "Peters slutt");
  assert.notDeepEqual(a.read().positions.start, { x: 22, y: 44 });
  server = save(a, server); a.redo(); server = save(a, server);
  assert.deepEqual(a.read().positions.start, { x: 22, y: 44 });
  b.receive(server); b.changeNode("start", node => { node.text = "Peter endret samme blokk"; });
  server = save(b, server); a.receive(server);
  assert.throws(() => a.undo(), /endret etter handlingen/);
});

test("tilbakeskriving til gammel serververdi under lagring bevares etter kvitteringen", () => {
  let server = state(); const editor = createSharedEditor(server, "Albin");
  const original = node(editor, "start").text;
  editor.changeNode("start", node => { node.text = "Midlertidig tekst"; }, "text");
  const sent = editor.changes();
  editor.changeNode("start", node => { node.text = original; }, "text");
  assert.equal(editor.hasChanges(), false, "Verdien er lik forrige kjente serverversjon");
  server = commit(server, sent); editor.receive(delta(server, editor.revision()), sent);
  assert.equal(node(editor, "start").text, original);
  assert.equal(editor.hasChanges(), true, "Ny serververdi er den sendte mellomversjonen");
  assert.equal(editor.changes()[0].version, server.versions["node:start"]);
  server = save(editor, server); assert.equal(server.project.story.nodes[0].text, original);
});

test("konflikt laster nyeste berørte blokk og bevarer egne endringer i andre blokker", () => {
  let server = state(); const a = createSharedEditor(server, "Albin"), b = createSharedEditor(server, "Peter");
  a.change(story => { story.nodes[0].text = "Egen tekst"; });
  a.change(story => { story.nodes[1].text = "Egen slutt"; });
  b.change(story => { story.nodes[0].text = "Nyeste fra Peter"; }); server = save(b, server);
  assert.deepEqual(a.receive(delta(server, a.revision())), ["node:start"]);
  assert.equal(node(a, "start").text, "Nyeste fra Peter");
  assert.equal(node(a, "ending").text, "Egen slutt");
  assert.deepEqual(a.changes().map(change => change.key), ["node:ending"]);
});

test("tillegg får ulike ID-er, og sletting med koblinger kan angres samlet", () => {
  let server = state(); const a = createSharedEditor(server, "Albin"), b = createSharedEditor(server, "Peter");
  assert.notEqual(a.add("scene"), b.add("scene"));
  server = save(a, server); b.receive(server); server = save(b, server); a.receive(server);
  a.remove("ending"); assert.equal(node(a, "start").next, "");
  server = save(a, server); a.undo(); server = save(a, server);
  assert.equal(node(a, "start").next, "ending");
  assert.ok(node(a, "ending"));
});

test("delta håndterer sletting, gjenoppretting og endret blokkrekkefølge", () => {
  let server = state(); const a = createSharedEditor(server, "Albin"), b = createSharedEditor(server, "Peter");
  a.change(story => { story.nodes[0].text = "Ulagret tekst"; });
  b.remove("ending"); server = save(b, server);
  // Removing the ending also changes start's link, so that dirty block conflicts.
  assert.deepEqual(a.receive(delta(server, a.revision())), ["node:start"]);
  assert.equal(node(a, "ending"), undefined);
  b.undo(); server = save(b, server); a.receive(delta(server, a.revision()));
  assert.ok(node(a, "ending"));
  const replacement = structuredClone(server);
  replacement.project.story.nodes.reverse(); replacement.project.story.title = "Ny rekkefølge";
  replacement.revision++;
  for (const key of Object.keys(replacement.versions)) replacement.versions[key] = replacement.revision;
  const update = delta(replacement, a.revision()); update.nodeOrder = replacement.project.story.nodes.map(node => node.id);
  a.receive(update);
  assert.deepEqual(a.snapshot().story.nodes.map(node => node.id), ["ending", "start"]);
  assert.equal(a.snapshot().story.title, "Ny rekkefølge");
  assert.equal(node(a, "start").next, "ending");
});
