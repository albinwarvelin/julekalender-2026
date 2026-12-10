import test from "node:test";
import assert from "node:assert/strict";
import { Worker as Thread } from "node:worker_threads";
import { createGraphWorker } from "../public/editor/worker-client.js";
import { createGraphJobs } from "../public/editor/graph-jobs.js";
import { findPlacement } from "../public/editor/placement.js";
import { links, createEditor, LAYOUT_VERSION } from "../public/editor/model.js";
import { createSharedEditor, entities } from "../public/editor/shared-model.js";
import { largeGraph } from "./graph-helpers.js";

// Execute the production worker entry point on a real secondary JS thread.
// This validates isolation/messages; it does not verify browser MIME/CSP setup.
class BrowserWorker {
  constructor(url) {
    this.thread = new Thread(`
      import { parentPort } from "node:worker_threads";
      globalThis.self = { postMessage: data => parentPort.postMessage(data) };
      await import(${JSON.stringify(url.href)});
      parentPort.on("message", data => self.onmessage({ data }));
    `, { eval: true });
    this.thread.on("message", data => this.onmessage?.({ data }));
    this.thread.on("error", error => this.onerror?.({ message: error.message }));
  }
  postMessage(data) { this.thread.postMessage(data); }
  terminate() { void this.thread.terminate(); }
}

for (const count of [100, 150, 250]) test(`${count} blokker med forgrening og retur rutes på en separat tråd`, async t => {
  const { story, blocks } = largeGraph(count), edges = links(story);
  const worker = createGraphWorker({ WorkerClass: BrowserWorker }); t.after(() => worker.dispose());
  const resultPromise = new Promise((resolve, reject) => worker.run("route", { edges, blocks, corridors: {} }, resolve, reject));
  let completed = false;
  void resultPromise.then(() => { completed = true; }, () => {});
  let mainThreadAvailable = false;
  await new Promise(resolve => setTimeout(() => { mainThreadAvailable = true; resolve(); }, 0));
  assert.equal(mainThreadAvailable, true);
  assert.equal(completed, false, "Hovedtråden behandler neste oppgave før worker-søket er ferdig");
  const { routes: result } = await resultPromise;
  assert.equal(result.length, edges.length);
  assert.ok(result.some(edge => edge.points.at(-1).y < edge.points[0].y));
  for (const edge of result) {
    assert.equal(edge.points.at(-1).y, blocks[edge.to].y);
    assert.equal(edge.points[0].y, blocks[edge.from].y + blocks[edge.from].height + 14);
    assert.ok(Array.isArray(edge.gaps));
  }
});

test("grafordning bruker geometri og etiketter uten å sende hele historien til worker", async t => {
  const { story, blocks } = largeGraph(12);
  const payload = { start: story.start, nodes: story.nodes.map(({ id }) => ({ id })), dimensions: blocks, edges: links(story) };
  const worker = createGraphWorker({ WorkerClass: BrowserWorker }); t.after(() => worker.dispose());
  const result = await new Promise((resolve, reject) => worker.run("layout", payload, resolve, reject));
  assert.equal(Object.keys(result.positions).length, 12);
  assert.ok(result.positions.node_5.y > result.positions.node_0.y);
  assert.ok(result.corridors);
});

test("worker-klienten avbryter gamle søk og ignorerer sene svar og feil", () => {
  const workers = [], results = [], errors = [];
  class ManualWorker {
    constructor() { workers.push(this); }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
  }
  const client = createGraphWorker({ WorkerClass: ManualWorker });
  client.run("route", {}, result => results.push(result), error => errors.push(error));
  const old = workers[0], oldReply = old.onmessage, oldError = old.onerror;
  client.run("route", {}, result => results.push(result), error => errors.push(error));
  assert.equal(old.terminated, true); assert.equal(workers.length, 2);
  oldReply({ data: { id: old.message.id, result: "gammelt" } }); oldError({ message: "gammel feil" });
  const current = workers[1]; current.onmessage({ data: { id: current.message.id, result: "nytt" } });
  assert.deepEqual(results, ["nytt"]); assert.deepEqual(errors, []);
  client.dispose(); assert.equal(current.terminated, true);
});

test("workerfeil rapporteres uten synkron tung reserveberegning", () => {
  let worker;
  class FailedWorker {
    constructor() { worker = this; }
    postMessage() {}
    terminate() { this.terminated = true; }
  }
  const client = createGraphWorker({ WorkerClass: FailedWorker }), errors = [];
  client.run("route", {}, () => assert.fail("Skal ikke gi resultat"), error => errors.push(error.message));
  worker.onerror({ message: "Kunne ikke laste modul" });
  assert.deepEqual(errors, ["Kunne ikke laste modul"]); assert.equal(worker.terminated, true); client.dispose();
});

test("live ruting beholder workeren og koaleserer pekerbevegelser til bare siste ventende jobb", () => {
  const workers = [], replies = [];
  class ManualWorker {
    constructor() { workers.push(this); this.messages = []; }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated = true; }
  }
  const client = createGraphWorker({ WorkerClass: ManualWorker, coalesce: true });
  client.run("route", { position: 0 }, value => replies.push(value));
  for (let position = 1; position <= 100; position++) client.run("route", { position }, value => replies.push(value));
  const worker = workers[0]; assert.equal(workers.length, 1); assert.equal(worker.messages.length, 1);
  worker.onmessage({ data: { id: worker.messages[0].id, result: "først" } });
  assert.equal(worker.messages.length, 2); assert.equal(worker.messages[1].payload.position, 100);
  worker.onmessage({ data: { id: worker.messages[1].id, result: "sist" } });
  assert.deepEqual(replies, ["først", "sist"]); assert.ok(!worker.terminated);
  client.dispose(); assert.equal(worker.terminated, true);
});

test("manglende libavoid-aktiva avslutter jobben og lar en ny jobb forsøkes", () => {
  const workers = [], errors = [];
  class FailedWorker {
    constructor() { workers.push(this); }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
  }
  const client = createGraphWorker({ WorkerClass: FailedWorker, coalesce: true });
  client.run("route", {}, () => assert.fail(), error => errors.push(error.message));
  workers[0].onerror({});
  assert.match(errors[0], /vendor\/libavoid/);
  client.run("route", {}, () => {}, error => errors.push(error.message));
  assert.equal(workers.length, 2); client.dispose();
});

test("en worker uten svar tidsavbrytes og sene svar kan ikke endre nyere jobber", t => {
  const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
  const timers = new Map(), workers = [], errors = [], results = []; let sequence = 0;
  globalThis.setTimeout = (fn, delay) => { timers.set(++sequence, { fn, delay }); return sequence; };
  globalThis.clearTimeout = id => timers.delete(id);
  t.after(() => { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; });
  class SilentWorker {
    constructor() { workers.push(this); }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
  }
  const client = createGraphWorker({ WorkerClass: SilentWorker, coalesce: true }); t.after(() => client.dispose());
  client.run("route", {}, value => results.push(value), error => errors.push(error.message));
  const first = workers[0], lateReply = first.onmessage, deadline = [...timers.values()][0];
  assert.equal(deadline.delay, 30000); deadline.fn();
  assert.equal(first.terminated, true); assert.match(errors[0], /svarte ikke.*30 sekunder/);
  client.run("route", {}, value => results.push(value), error => errors.push(error.message));
  lateReply({ data: { id: first.message.id, result: "gammelt" } });
  const current = workers[1]; current.onmessage({ data: { id: current.message.id, result: "nytt" } });
  assert.deepEqual(results, ["nytt"]); assert.equal(timers.size, 0);
  deadline.fn(); assert.equal(errors.length, 1);
  client.run("route", {}, () => {}, error => errors.push(error.message));
  current.onmessageerror(); assert.match(errors[1], /kunne ikke lese svaret/); assert.equal(timers.size, 0);
});

test("innsetting bevarer gamle posisjoner og lagres atomisk også i samarbeidsmodellen", () => {
  const { story, positions } = largeGraph(100);
  const project = { format: 1, layoutVersion: LAYOUT_VERSION, story, positions };
  const versions = Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1]));
  for (const editor of [createEditor(story, positions), createSharedEditor({ project, versions, revision: 1 }, "Albin")]) {
    const before = editor.snapshot();
    const id = editor.addAfterChoice(story.start, 0, "random", () => ({ x: -220, y: -440 }));
    const after = editor.read();
    assert.deepEqual(after.positions[id], { x: -220, y: -440 });
    for (const key of Object.keys(positions)) assert.deepEqual(after.positions[key], positions[key]);
    if (editor.changes) assert.deepEqual(editor.changes().map(change => change.key).sort(), [`node:${id}`, `node:${story.start}`].sort());
    editor.undo(); assert.deepEqual(editor.snapshot(), before); assert.equal(editor.canUndo(), false);
  }
});

test("plassering finner ledig synlig rutenettpunkt og tåler et fullt eller for lite utsnitt", () => {
  const bounds = { x: -220, y: -220, width: 880, height: 660 }, size = { width: 216, height: 108 }, center = { x: 220, y: 110 };
  const first = findPlacement(size, center, bounds, []);
  assert.ok(Math.abs(first.x + size.width / 2 - center.x) <= 11);
  assert.ok(Math.abs(first.y + size.height / 2 - center.y) <= 11);
  const second = findPlacement(size, center, bounds, [{ ...first, ...size }]);
  assert.ok(second.y + size.height + 22 <= first.y || second.y >= first.y + size.height + 22 || second.x + size.width + 22 <= first.x || second.x >= first.x + size.width + 22);
  assert.ok(second.x >= bounds.x && second.y >= bounds.y);
  assert.ok(second.x + size.width <= bounds.x + bounds.width && second.y + size.height <= bounds.y + bounds.height);
  assert.deepEqual(findPlacement(size, center, { ...bounds, width: 10, height: 10 }, []), first);
});

test("inkrementell ruting gjenbruker gyldige ruter, men oppdaterer flyttede innganger og nye hindringer", () => {
  const jobs = createGraphJobs();
  const blocks = { a: { x: 0, y: 0, width: 216, height: 108 }, b: { x: 0, y: 660, width: 216, height: 108 }, c: { x: 660, y: 0, width: 216, height: 108 }, d: { x: 660, y: 660, width: 216, height: 108 }, obstacle: { x: 330, y: 264, width: 216, height: 108 } };
  const edges = [{ from: "a", to: "b", index: 0 }, { from: "c", to: "d", index: 0 }];
  const { routes } = jobs.run("route", { edges, blocks });
  const changed = { ...blocks, obstacle: { x: 0, y: 264, width: 216, height: 108 } };
  const { routes: next } = jobs.run("route", { edges, blocks: changed });
  assert.notEqual(next[0].points, routes[0].points); assert.equal(next[1].points, routes[1].points);
  const joining = [...edges, { from: "c", to: "b", index: 1 }];
  const { routes: joined } = jobs.run("route", { edges: joining, blocks });
  assert.notEqual(joined[0].points.at(-1).x, routes[0].points.at(-1).x);
  assert.notEqual(joined[1].points[0].x, routes[1].points[0].x);
  jobs.dispose();
});
