import test from "node:test";
import assert from "node:assert/strict";
import { createCollaboration } from "../public/editor/collaboration.js";
import { newStory, layoutGraph } from "../public/editor/model.js";
import { entities, projectFromEntities, POLL_INTERVAL } from "../public/editor/shared-model.js";

function fixture() {
  const story = newStory(); const project = { format: 1, layoutVersion: 2, story, positions: layoutGraph(story) };
  let state = { project, revision: 1, versions: Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1])) };
  const timers = new Map(); let sequence = 0, current, fail = false, stopRequest;
  const calls = [], statuses = [];
  const request = async body => {
    calls.push(body);
    if (stopRequest) await stopRequest;
    if (fail) throw new Error("Nettbrudd");
    if (body.action === "save") {
      const records = entities(state.project);
      for (const change of body.changes) if ((state.versions[change.key] ?? 0) !== change.version) throw Object.assign(new Error("Konflikt"), { status: 409 });
      for (const change of body.changes) {
        if (change.value === null) delete records[change.key]; else records[change.key] = change.value;
        state.versions[change.key] = state.revision + 1;
      }
      state = { project: projectFromEntities(records), versions: { ...state.versions }, revision: state.revision + 1 };
    }
    if (body.delta && body.revision >= 0) {
      if (body.action === "poll" && body.revision === state.revision) return { revision: state.revision, peers: [] };
      const records = entities(state.project);
      return structuredClone({ revision: state.revision, changes: Object.entries(state.versions).filter(([, version]) => version > body.revision).map(([key, version]) => ({ key, version, value: records[key] ?? null })), peers: [] });
    }
    return { ...structuredClone(state), peers: [] };
  };
  const controller = createCollaboration({ request, session: "albin_test_session", onState(editor) { current = editor; }, onStatus(text) { statuses.push(text); }, onPeers() {},
    schedule(fn, delay) { timers.set(++sequence, { fn, delay }); return sequence; }, cancel(id) { timers.delete(id); } });
  return { controller, calls, timers, statuses, editor: () => current, state: () => state,
    fail(value) { fail = value; }, hold(value) { stopRequest = value; },
    remoteText(text) { state.project.story.nodes[0].text = text; state.versions["node:start"] = ++state.revision; },
  };
}

test("samarbeid sender valgt navn og blokk og planlegger deltasjekk hvert fjerde sekund", async () => {
  const f = fixture(); await f.controller.join("Albin");
  assert.equal(POLL_INTERVAL, 4000);
  assert.ok([...f.timers.values()].some(timer => timer.delay === 4000));
  f.controller.selected("ending"); await f.controller.poll();
  assert.equal(f.calls.at(-1).nodeId, "ending"); assert.equal(f.calls.at(-1).user, "Albin");
  assert.equal(f.calls.at(-1).delta, true); assert.equal(f.calls.at(-1).revision, 1);
  f.editor().change(story => { story.nodes[0].text = "Ny tekst"; }); f.controller.changed();
  assert.ok([...f.timers.values()].some(timer => timer.delay === 750));
  await f.controller.flush(); assert.equal(f.state().project.story.nodes[0].text, "Ny tekst");
  assert.equal(f.calls.at(-1).delta, true); assert.equal(f.calls.at(-1).revision, 1);
  f.remoteText("Endret av en annen"); await f.controller.poll();
  assert.equal(f.editor().snapshot().story.nodes[0].text, "Endret av en annen");
  await f.controller.poll(); assert.equal(f.calls.at(-1).revision, 3);
  f.controller.stop(); assert.equal(f.timers.size, 0);
});

test("deltasvar som kommer under flytting brukes før neste lagring", async () => {
  const story = newStory(), project = { format: 1, layoutVersion: 2, story, positions: layoutGraph(story) };
  let editor, receiving = true;
  const calls = [];
  const controller = createCollaboration({ session: "albin_test_session", canReceive: () => receiving, onState(value) { editor = value; }, onStatus() {}, onPeers() {}, schedule() {}, cancel() {},
    async request(body) {
      calls.push(body);
      if (calls.length === 1) return { project, revision: 1, versions: { meta: 1, "node:start": 1, "node:ending": 1 } };
      if (body.action === "poll") {
        receiving = false;
        return { revision: 2, changes: [{ key: "node:ending", version: 2, value: { node: { ...story.nodes[1], text: "Peters slutt" }, position: null } }] };
      }
      assert.equal(body.revision, 2);
      return { revision: 3, changes: body.changes.map(change => ({ ...change, version: 3 })) };
    },
  });
  await controller.join("Albin"); await controller.poll();
  editor.change(story => { story.nodes[0].text = "Albins tekst"; });
  receiving = true; await controller.flush();
  assert.equal(editor.snapshot().story.nodes[1].text, "Peters slutt");
  assert.equal(editor.snapshot().story.nodes[0].text, "Albins tekst");
  assert.equal(editor.changes().length, 0);
  controller.stop();
});

test("svar og markeringer som kommer under skriving venter til eksplisitt gjenopptak", async () => {
  const story = newStory(), project = { format: 1, layoutVersion: 2, story, positions: layoutGraph(story) };
  let receiving = true, editor, updates = 0, peers = 0;
  const calls = [];
  const controller = createCollaboration({ canReceive: () => receiving, onState(value) { editor = value; updates++; }, onPeers() { peers++; }, onStatus() {}, schedule() {}, cancel() {},
    async request(body) {
      calls.push(body);
      if (calls.length === 1) return { project, revision: 1, versions: Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1])) };
      receiving = false;
      return { revision: 2, changes: [{ key: "node:ending", version: 2, value: { node: { ...story.nodes[1], text: "Ny slutt" }, position: null } }], peers: [{ name: "Peter", nodeId: "ending" }] };
    },
  });
  await controller.join("Albin"); await controller.poll();
  editor.changeNode("start", node => { node.text = "Skriver fortsatt"; });
  assert.equal(updates, 1); assert.equal(peers, 1); assert.equal(controller.resume(), false);
  receiving = true; assert.equal(controller.resume(), true); assert.equal(calls.length, 2);
  assert.equal(updates, 2); assert.equal(peers, 2);
  assert.equal(editor.read().story.nodes[0].text, "Skriver fortsatt");
  assert.equal(editor.read().story.nodes[1].text, "Ny slutt");
  controller.stop();
});

test("forsinket lagringskvittering bevarer tekst som skrives tilbake til forrige verdi", async () => {
  const story = newStory(), project = { format: 1, layoutVersion: 2, story, positions: layoutGraph(story) };
  let receiving = true, editor, count = 0;
  const controller = createCollaboration({ canReceive: () => receiving, onState(value) { editor = value; }, onPeers() {}, onStatus() {}, schedule() {}, cancel() {},
    async request(body) {
      if (!count++) return { project, revision: 1, versions: Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1])) };
      editor.changeNode("start", node => { node.text = story.nodes[0].text; }); receiving = false;
      return { revision: 2, changes: body.changes.map(change => ({ ...change, version: 2 })) };
    },
  });
  await controller.join("Albin"); editor.changeNode("start", node => { node.text = "Sendt mellomversjon"; });
  await controller.flush();
  assert.equal(controller.pending(), true, "Kvitteringen er ikke brukt ennå");
  receiving = true; controller.resume();
  assert.equal(editor.read().story.nodes[0].text, story.nodes[0].text);
  assert.equal(editor.changes()[0].version, 2);
  controller.stop();
});

test("etter nettbrudd forkastes usendte endringer og nyeste serverversjon lastes", async () => {
  const f = fixture(); await f.controller.join("Albin");
  f.editor().change(story => { story.nodes[0].text = "Ikke sendt"; });
  f.fail(true); await f.controller.flush();
  assert.match(f.statuses.at(-1), /Frakoblet/);
  f.remoteText("Nyeste fra rommet"); f.fail(false); await f.controller.poll();
  assert.equal(f.editor().snapshot().story.nodes[0].text, "Nyeste fra rommet");
  assert.equal(f.editor().canUndo(), false);
  assert.equal(f.editor().changes().length, 0);
  f.controller.stop();
});

test("gamle markeringer utløper lokalt og slettes straks ved nettbrudd", async () => {
  const story = newStory(), project = { format: 1, layoutVersion: 2, story, positions: layoutGraph(story) };
  const timers = new Map(), updates = [], calls = []; let timerId = 0, fail = false;
  const activity = [{ name: "Peter", lastChangedAt: 1000, revision: 1, online: true, active: true }];
  const controller = createCollaboration({ session: "albin_test_session", onState() {}, onStatus() {},
    onPeers(peers, state) { updates.push({ peers, activity: state }); },
    schedule(fn, delay) { timers.set(++timerId, { fn, delay }); return timerId; }, cancel(id) { timers.delete(id); },
    async request(body) {
      calls.push(body);
      if (fail) throw new Error("Nettbrudd");
      return { project, revision: 1, versions: Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1])), peers: [{ name: "Peter", nodeId: "ending" }], activity };
    },
  });
  await controller.join("Albin");
  assert.deepEqual(updates.at(-1).activity, activity);
  await [...timers.values()].find(timer => timer.delay === 25000).fn();
  assert.deepEqual(updates.at(-1).peers, []); assert.equal(calls.length, 1, "Utløp krever ikke et nettverkskall");
  await controller.poll(); assert.equal(updates.at(-1).peers[0].name, "Peter");
  fail = true; await controller.poll(); assert.deepEqual(updates.at(-1).peers, []);
  controller.stop();
});

test("et sent svar etter at brukeren har forlatt samarbeid endrer ikke editoren", async () => {
  const f = fixture(); await f.controller.join("Albin");
  let release; f.hold(new Promise(resolve => { release = resolve; }));
  const oldEditor = f.editor(); const request = f.controller.poll();
  f.controller.stop(); f.remoteText("Et sent svar"); release(); await request;
  assert.equal(f.editor(), oldEditor);
  assert.notEqual(f.editor().snapshot().story.nodes[0].text, "Et sent svar");
});

test("serverkonflikt henter nyeste blokk og sender ikke gamle endringer om igjen", async () => {
  const f = fixture(); await f.controller.join("Albin");
  f.editor().change(story => { story.nodes[0].text = "Min gamle tekst"; });
  f.remoteText("Den andres nye tekst"); await f.controller.flush();
  assert.equal(f.editor().snapshot().story.nodes[0].text, "Den andres nye tekst");
  assert.equal(f.editor().changes().length, 0);
  assert.match(f.statuses.at(-1), /Konflikt/); f.controller.stop();
});
