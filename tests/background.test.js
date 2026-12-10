import test from "node:test";
import assert from "node:assert/strict";
import { createBackgroundTask } from "../public/editor/background.js";

function fixture() {
  const callbacks = [], completed = [];
  let clock = 0, available = true;
  const task = createBackgroundTask({ budget: 4, now: () => clock, canRun: () => available,
    schedule(fn, delay = 0) { const item = { fn, delay, cancelled: false }; callbacks.push(item); return () => { item.cancelled = true; }; } });
  function* work(name, count) { for (let i = 0; i < count; i++) { clock += 2; yield; } return name; }
  return { task, work, completed, callbacks, available(value) { available = value; },
    run() { const next = callbacks.shift(); if (next && !next.cancelled) next.fn(); },
    finish() { for (let i = 0; callbacks.length && i < 100; i++) this.run(); assert.equal(callbacks.length, 0); },
  };
}

test("bakgrunnsarbeid gir fra seg tråden mellom små porsjoner", () => {
  const f = fixture(); f.task.start(f.work("ferdig", 10), value => f.completed.push(value));
  f.run(); assert.deepEqual(f.completed, []); assert.equal(f.callbacks.length, 1);
  f.finish(); assert.deepEqual(f.completed, ["ferdig"]);
});

test("nye jobber og avbrudd forkaster gamle resultater", () => {
  const f = fixture(); f.task.start(f.work("gammel", 10), value => f.completed.push(value));
  f.run(); const late = f.callbacks[0].fn;
  f.task.start(f.work("ny", 1), value => f.completed.push(value)); late(); f.finish();
  assert.deepEqual(f.completed, ["ny"]);
  f.task.start(f.work("avbrutt", 1), value => f.completed.push(value)); f.task.cancel(); f.finish();
  assert.deepEqual(f.completed, ["ny"]);
});

test("bakgrunnsarbeid venter mens brukeren har prioritert interaksjon", () => {
  const f = fixture(); f.available(false);
  f.task.start(f.work("ferdig", 1), value => f.completed.push(value)); f.run();
  assert.deepEqual(f.completed, []); assert.equal(f.callbacks[0].delay, 16);
  f.available(true); f.finish(); assert.deepEqual(f.completed, ["ferdig"]);
});

test("nettleserens oppgavekø brukes med bakgrunnsprioritet og avbruddssignal", t => {
  const original = globalThis.scheduler, calls = [];
  globalThis.scheduler = { postTask(fn, options) { calls.push({ fn, options }); return Promise.resolve(); } };
  t.after(() => { if (original === undefined) delete globalThis.scheduler; else globalThis.scheduler = original; });
  const task = createBackgroundTask(), completed = [];
  task.start((function* () { return "gammel"; })(), value => completed.push(value));
  task.start((function* () { return "ny"; })(), value => completed.push(value));
  assert.equal(calls[0].options.priority, "background"); assert.equal(calls[0].options.signal.aborted, true);
  calls[0].fn(); calls[1].fn(); assert.deepEqual(completed, ["ny"]);
});

function stalledScheduler(t, postTask) {
  const saved = Object.fromEntries(["scheduler", "setTimeout", "clearTimeout"].map(name => [name, globalThis[name]]));
  const timers = new Map(); let id = 0;
  globalThis.scheduler = { postTask };
  globalThis.setTimeout = (fn, delay) => { timers.set(++id, { fn, delay }); return id; };
  globalThis.clearTimeout = key => timers.delete(key);
  t.after(() => { for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[name]; else globalThis[name] = value; } });
  return { timers, run() { const [key, timer] = timers.entries().next().value; timers.delete(key); timer.fn(); } };
}

test("en bakgrunnskø som aldri kjører slipper til reservekøen uten dobbeltkjøring", t => {
  const calls = [], completed = [];
  const f = stalledScheduler(t, (fn, options) => { calls.push({ fn, options }); return new Promise(() => {}); });
  const task = createBackgroundTask();
  task.start((function* () { return "ferdig"; })(), value => completed.push(value));
  assert.equal([...f.timers.values()][0].delay, 100);
  f.run(); assert.deepEqual(completed, ["ferdig"]);
  assert.equal(calls[0].options.signal.aborted, true);
  calls[0].fn(); assert.deepEqual(completed, ["ferdig"]);
  task.start((function* () { return "avbrutt"; })(), value => completed.push(value));
  const late = [...f.timers.values()][0].fn; task.cancel(); late(); calls[1].fn();
  assert.equal(f.timers.size, 0); assert.deepEqual(completed, ["ferdig"]);
});

for (const mode of ["throw", "reject"]) test(`avvist bakgrunnsplanlegging bruker timer (${mode})`, async t => {
  const f = stalledScheduler(t, () => { if (mode === "throw") throw new Error("Blokkert"); return Promise.reject(new Error("Blokkert")); });
  const task = createBackgroundTask(), completed = [];
  task.start((function* () { return "ferdig"; })(), value => completed.push(value));
  await Promise.resolve();
  assert.equal([...f.timers.values()][0].delay, 0);
  f.run(); assert.deepEqual(completed, ["ferdig"]); assert.equal(f.timers.size, 0);
});
