import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copyDemo, demo, inputStory, randomStory } from "./helpers.js";
import { DRAFT_KEY, LAYOUT_VERSION, links } from "../public/editor/model.js";
import { TODO_TEXT } from "../public/js/validation.js";
import { entities, projectFromEntities, USERS } from "../public/editor/shared-model.js";
import { createGraphJobs } from "../public/editor/graph-jobs.js";
import { largeGraph } from "./graph-helpers.js";

// Kjører den faktiske editoren og SVG-adapteren. Dobbelens hendelser bekrefter
// dataflyten, men sier ikke noe om native layout, fokus eller pekerruting.
class Element {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.listeners = {}; this.attributes = {};
    this.style = { setProperty(key, value) { this[key] = value; } }; this.dataset = {}; this.value = ""; this.text = ""; this.disabled = false; this.hidden = false;
    this.scrollLeft = 0; this.scrollTop = 0; this.clientWidth = 600; this.clientHeight = 400;
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(" "); }
  get firstChild() { return this.children[0]; }
  get scrollHeight() { return Math.max(40, Math.ceil(this.value.length / Math.max(1, Math.floor(this.clientWidth / 8))) * 24 + (this.value.match(/\n/g)?.length ?? 0) * 24); }
  get parentElement() { return this.parent; }
  set innerHTML(value) { throw new Error("Tekst skal aldri tolkes som HTML."); }
  append(...children) { for (const child of children) { child.remove(); child.parent = this; this.children.push(child); } }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  replaceChildren(...children) { this.children = []; this.text = ""; this.append(...children); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  addEventListener(name, listener) { (this.listeners[name] ??= []).push(listener); }
  async fire(name, event = {}) { if (!this.disabled) for (const fn of this.listeners[name] ?? []) await fn(event); }
  click() { return this.fire("click", { detail: 0 }); }
  showModal() { this.open = true; }
  close() { this.open = false; return this.fire("close"); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  focus() { document.activeElement = this; }
  scrollIntoView() { this.scrolledIntoView = true; }
  select() { this.selectedText = true; }
  hasClass(name) { return (typeof this.className === "string" ? this.className : this.className?.baseVal ?? "").split(" ").includes(name); }
  closest(selector) { return selector.startsWith(".") && this.hasClass(selector.slice(1)) ? this : this.parent?.closest(selector); }
  all() { return this.children.flatMap(child => [child, ...child.all()]); }
  querySelector(selector) { return this.all().find(child => child.tagName === selector); }
}

let sequence = 0;
function manualWorkers() {
  const requests = [];
  class WorkerClass {
    constructor() { this.jobs = createGraphJobs(); }
    postMessage(message) { requests.push({ worker: this, message: structuredClone(message) }); }
    terminate() { this.terminated = true; this.jobs.dispose(); }
  }
  return { WorkerClass, requests, complete(request = requests.at(-1)) {
    const { id, type, payload } = request.message;
    request.result ??= request.worker.jobs.run(type, payload);
    request.worker.onmessage({ data: { id, result: request.result } });
  } };
}
async function load(t, { draft, panels, api, workerClass, measureNodes = {}, failStorage = false, status = 200, confirmResult = true } = {}) {
  const html = readFileSync(new URL("../public/editor/index.html", import.meta.url), "utf8");
  const elements = new Map([...html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(match => {
    const element = new Element(match[1]);
    element.hidden = /\bhidden\b/.test(match[0]); element.disabled = /\bdisabled\b/.test(match[0]);
    return [match[2], element];
  }));
  const names = ["document", "window", "localStorage", "fetch", "confirm", "setTimeout", "clearTimeout", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia", "Worker"];
  const saved = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  globalThis.Worker = workerClass;
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const storage = new Map(draft === undefined ? [] : [[DRAFT_KEY, draft]]);
  if (panels) storage.set("odag.editor.panels.v1", JSON.stringify(panels));
  elements.get("workspace").clientWidth = 1440;
  const downloaded = [], opened = []; const timers = new Map(); let timerId = 0;
  const frames = new Map();
  const frame = () => { const pending = [...frames]; frames.clear(); for (const [, fn] of pending) fn(); };
  const background = async () => {
    for (let count = 0; count < 2000; count++) {
      const entry = [...timers].find(([, timer]) => timer.delay === 0);
      if (!entry) return;
      timers.delete(entry[0]); await entry[1].fn();
    }
    assert.fail("Bakgrunnsarbeidet fullførte ikke");
  };
  const pause = async () => {
    const entry = [...timers].find(([, timer]) => timer.delay === 300);
    if (entry) { timers.delete(entry[0]); await entry[1].fn(); }
    frame(); await background();
  };
  let pointTarget;
  const resizeObservers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.targets = new Set(); resizeObservers.push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
  };
  globalThis.document = {
    body: new Element("body"),
    getElementById(id) { assert.ok(elements.has(id), `Mangler ${id}`); return elements.get(id); },
    createElement(tag) {
      const element = new Element(tag);
      if (tag === "a") element.click = async () => {
        if (element.target === "_blank") opened.push({ href: element.href, rel: element.rel });
        return element.fire("click", { detail: 0 });
      };
      Object.defineProperty(element, "id", { set(id) { elements.set(id, element); }, get() { return [...elements].find(([, value]) => value === element)?.[0]; } });
      Object.defineProperties(element, {
        offsetWidth: { get() { return element.hasClass("graph-node") ? measureNodes[element.dataset.nodeId]?.width ?? 0 : 0; } },
        offsetHeight: { get() { return element.hasClass("graph-node") ? measureNodes[element.dataset.nodeId]?.height ?? 0 : 0; } },
      });
      return element;
    },
    createElementNS(namespace, tag) {
      const element = new Element(tag);
      // Real SVG nodes expose SVGAnimatedString, not a string, as className.
      Object.defineProperty(element, "className", { get() { return { baseVal: element.getAttribute("class") ?? "" }; } });
      return element;
    },
    elementFromPoint: () => pointTarget,
  };
  const windowListeners = {};
  globalThis.window = { innerWidth: 1440, addEventListener(name, listener) { windowListeners[name] = listener; } };
  globalThis.localStorage = {
    get length() { return storage.size; }, key: index => [...storage.keys()][index] ?? null,
    removeItem: key => storage.delete(key),
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) { if (failStorage) throw new Error("Full lagring"); storage.set(key, value); },
  };
  globalThis.fetch = async (url, options) => {
    if (url.pathname.endsWith("api.php") && api) {
      const result = await api(JSON.parse(options.body));
      return { ok: (result.status ?? 200) === 200, status: result.status ?? 200, json: async () => result.body };
    }
    return { ok: status === 200, text: async () => JSON.stringify(demo) };
  };
  const confirmations = [];
  globalThis.confirm = message => { confirmations.push(message); return confirmResult; };
  globalThis.setTimeout = (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.requestAnimationFrame = fn => { frames.set(++timerId, fn); return timerId; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  URL.createObjectURL = blob => { downloaded.push(blob); return "blob:test"; };
  URL.revokeObjectURL = () => {};
  t.after(() => {
    for (const name of names) { if (saved[name] === undefined) delete globalThis[name]; else globalThis[name] = saved[name]; }
    URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
  });
  await import(`../public/editor/app.js?test=${sequence++}`);
  const get = id => elements.get(id);
  function findField(parent, label) {
    const wrapper = parent.all().find(child => child.tagName === "label" && child.children[0]?.textContent === label);
    assert.ok(wrapper, `Mangler felt: ${label}`); return wrapper.children[1];
  }
  function findButton(parent, label) {
    const text = node => node.text + node.children.map(text).join("");
    const result = parent.all().find(child => child.tagName === "button" && text(child) === label);
    assert.ok(result, `Mangler knapp: ${label}`); return result;
  }
  return {
    get, storage, downloaded, opened, windowListeners, findField, findButton, confirmations, frame, background, pause,
    resizeText(input, width) { input.clientWidth = width; for (const observer of resizeObservers) if (observer.targets.has(input)) observer.callback([{ target: input }]); frame(); },
    resizeGraphNode(id, width, height) {
      measureNodes[id] = { width, height };
      const target = get("graph-world").children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === id);
      for (const observer of resizeObservers) if (observer.targets.has(target)) observer.callback([{ target }]);
    },
    pointTo(element) { pointTarget = element; },
    async shortcut(key, options = {}) {
      let prevented = false;
      await windowListeners.keydown({ key, target: get("graph-viewport"), preventDefault() { prevented = true; }, ...options });
      return prevented;
    },
    data: () => JSON.parse(storage.get(DRAFT_KEY)).story,
    async input(parent, label, value, event = "input") {
      const input = findField(parent, label); input.value = value; await input.fire(event); frame(); await pause();
      const draft = [...timers].find(([, timer]) => timer.delay === 350);
      if (draft) { timers.delete(draft[0]); await draft[1].fn(); }
    },
    async flush() { frame(); while (timers.size) { const [id, timer] = timers.entries().next().value; timers.delete(id); await timer.fn(); frame(); } },
    async tick(delay) { const entry = [...timers].find(([, timer]) => timer.delay === delay); assert.ok(entry, `Mangler timer på ${delay} ms`); timers.delete(entry[0]); await entry[1].fn(); },
    async chooseNode(id) {
      const button = get("graph-world").children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === id);
      assert.ok(button, `Mangler grafnode ${id}`); await button.click();
    },
  };
}

test("editoren åpner demoen med graf, skjema og automatisk nettleserutkast", async t => {
  const ui = await load(t);
  assert.equal(ui.get("load-error").hidden, true, ui.get("load-error-text").textContent);
  assert.equal(ui.get("workspace").hidden, false);
  assert.equal(ui.get("node-list").children.length, 12);
  assert.match(ui.get("validation-summary").textContent, /gyldig/);
  assert.deepEqual(ui.data(), demo);
  await ui.input(ui.get("node-form"), "Tittel", "Endret tittel");
  assert.equal(ui.data().nodes[0].title, "Endret tittel");
  await ui.get("undo").click(); assert.equal(ui.data().nodes[0].title, demo.nodes[0].title);
  await ui.get("redo").click(); assert.equal(ui.data().nodes[0].title, "Endret tittel");
});

test("ferdige piler vises selv om nettleserens bakgrunnskø står stille", async t => {
  const original = globalThis.scheduler, calls = [];
  globalThis.scheduler = { postTask(fn) { calls.push(fn); return new Promise(() => {}); } };
  t.after(() => { if (original === undefined) delete globalThis.scheduler; else globalThis.scheduler = original; });
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  workers.complete();
  const layer = ui.get("graph-world").querySelector("svg");
  assert.ok(layer.children.some(item => item.tagName === "path"));
  assert.equal(layer.children.some(item => item.tagName === "text"), false);
  for (let i = 0; i < calls.length && i < 1000; i++) calls[i]();
  assert.ok(layer.children.some(item => item.tagName === "text"));
});

test("feil i tekstmåling beholder pilene og gir synlig feilmelding", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  const original = document.createElementNS;
  document.createElementNS = (namespace, tag) => {
    const element = original(namespace, tag);
    if (tag === "text") element.getComputedTextLength = () => { throw new Error("Tekstmåling feilet"); };
    return element;
  };
  workers.complete(); await ui.background();
  assert.ok(ui.get("graph-world").querySelector("svg").children.some(item => item.tagName === "path"));
  assert.match(ui.get("notice").textContent, /Kunne ikke plassere piltekstene: Tekstmåling feilet/);
});

test("grafberegningsfeil kan trykkes på for å velge og sentrere blokken med den sperrede linjen", async t => {
  const { story } = largeGraph(3);
  const positions = { node_0: { x: 0, y: 0 }, node_1: { x: 0, y: 80 }, node_2: { x: 0, y: 440 } };
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story, positions }) });
  assert.match(ui.get("notice").textContent, /Grafberegning feilet: Linjen fra «Hendelse 0» til «Slutt 2»/);
  const link = ui.get("notice").querySelector("button"); assert.ok(link);
  await ui.chooseNode("node_2"); await ui.get("center").click();
  const before = ui.get("graph-world").style.transform;
  await link.click();
  assert.equal(ui.findField(ui.get("node-form"), "Blokk-ID").value, "node_0");
  assert.notEqual(ui.get("graph-world").style.transform, before);
  const source = ui.get("graph-world").children.find(node => node.dataset.nodeId === "node_0" && node.hasClass("graph-node"));
  assert.equal(source.getAttribute("aria-pressed"), "true");
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
  await ui.input(ui.get("node-form"), "Tittel", "Ny tittel");
  assert.equal(ui.get("notice").querySelector("button"), undefined, "En annen melding beholder ingen gammel hoppknapp");
});

test("grafberegningsfeil uten kjent blokk gir ingen villedende hoppknapp", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  workers.requests[0].worker.onerror({ message: "Kunne ikke laste linjeruteren" });
  assert.match(ui.get("notice").textContent, /Grafberegning feilet: Kunne ikke laste linjeruteren/);
  assert.equal(ui.get("notice").querySelector("button"), undefined);
});

test("kartet viser tittel og ID i én rad, tekstutdrag og hele tekstene på alle piler", async t => {
  const data = copyDemo();
  data.nodes[0].choices[0].text = "Dette er hele valgteksten som skal vises uten at noe kuttes bort fra pilen";
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  const world = ui.get("graph-world"), node = world.children.find(item => item.dataset.nodeId === data.start && item.hasClass("graph-node"));
  assert.equal(node.children[0].className, "node-header");
  assert.equal(node.children[0].children[0].textContent, data.nodes[0].title);
  assert.equal(node.children[0].children[1].textContent, data.start);
  assert.equal(node.children[1].className, "node-preview"); assert.equal(node.children[1].textContent, data.nodes[0].text);
  const labels = world.querySelector("svg").children.filter(item => item.tagName === "text");
  assert.equal(labels.length, data.nodes.reduce((sum, item) => sum + (item.choices?.length ?? (item.cases ? item.cases.length + 1 : 0)), 0));
  assert.equal(labels[0].children.map(item => item.textContent).join(" "), data.nodes[0].choices[0].text);
  assert.ok(labels[0].children.length > 1);
  assert.ok(labels.some(label => label.textContent === "Energi ≥ 40"));
  assert.ok(labels.some(label => label.textContent === "Ellers"));
  assert.deepEqual(world.children.filter(item => item.hasClass("connection-output") && item.dataset.nodeId === data.start).map(item => item.textContent), ["1", "2"]);
  assert.equal(world.querySelector("svg").children.filter(item => item.hasClass("link-label-anchor") || item.hasClass("link-label-leader")).length, 0);
  const masks = world.querySelector("svg").children.filter(item => item.hasClass("link-label-bg"));
  assert.equal(masks.length, labels.filter(item => item.hasClass("link-label-inline")).length);
  assert.ok(labels.some(item => item.hasClass("link-label-side")), "Korte forbindelser beholder hele linjen med teksten ved siden av");
  const departures = world.querySelector("svg").children.filter(item => item.tagName === "path" && item.children[0]?.textContent === "Gjør deg klar til neste fest");
  const ends = departures.map(item => item.attributes.d.match(/-?\d+(?:\.\d+)?/g).map(Number).at(-2));
  assert.equal(new Set(ends).size, departures.length, "Piler til samme blokk får separate ankomster");
});

test("valg av blokk markerer bare utgående piler, tekster og koblingspunkter uten å bygge grafen på nytt", async t => {
  const ui = await load(t), world = ui.get("graph-world"), layer = world.querySelector("svg"), edges = links(demo);
  const paths = () => layer.children.filter(item => item.tagName === "path" && !item.hasClass("crossing-gap"));
  const texts = () => layer.children.filter(item => item.tagName === "text");
  const originalPaths = paths(), originalTexts = texts();
  const checkSelection = id => {
    assert.equal(paths().length, edges.length);
    for (const [index, edge] of edges.entries()) {
      const selected = edge.from === id;
      assert.equal(paths()[index].hasClass("selected-link"), selected);
      assert.equal(paths()[index].getAttribute("marker-end"), selected ? "url(#edge-arrow-selected)" : "url(#edge-arrow)");
      assert.equal(texts()[index].hasClass("selected-link"), selected);
    }
    for (const node of world.children.filter(item => item.hasClass("graph-node"))) assert.equal(node.hasClass("selected"), node.dataset.nodeId === id);
    for (const port of world.children.filter(item => item.hasClass("connection-output"))) assert.equal(port.hasClass("selected-output"), port.dataset.nodeId === id);
    assert.deepEqual(paths(), originalPaths); assert.deepEqual(texts(), originalTexts);
    assert.deepEqual(ui.data(), demo);
  };
  checkSelection(demo.start);
  await ui.chooseNode("departure"); checkSelection("departure");
  await ui.chooseNode("shortcut_check"); checkSelection("shortcut_check");
  await ui.chooseNode("end_home"); checkSelection("end_home");
});

test("parametere starter kompakt, oppsummerer verdier og bevarer åpne rader ved angre", async t => {
  const ui = await load(t); await ui.get("variables").click();
  await ui.findButton(ui.get("variables-nav"), "Stats (2)").click();
  const entries = () => ui.get("variables-form").all().filter(item => item.hasClass("parameter-entry"));
  const energy = () => entries().find(item => item.dataset.parameter === "stats/energy");
  assert.ok(entries().every(item => item.open === false));
  assert.match(energy().children[0].textContent, /Energi.*energy.*Start: 55.*0–100/);
  energy().open = true; await energy().fire("toggle");
  const body = energy().children[1];
  const labels = body.children.filter(item => item.tagName === "label").map(item => item.children[0].textContent);
  assert.deepEqual(labels, ["Visningsnavn", "Startverdi", "Nedre grense", "Øvre grense"]);
  await ui.input(body, "Visningsnavn", "Overskudd");
  assert.match(energy().children[0].textContent, /Overskudd/);
  await ui.input(body, "Startverdi", "60");
  assert.match(energy().children[0].textContent, /Start: 60/);
  await ui.get("variables-undo").click();
  assert.equal(energy().open, true); assert.match(energy().children[0].textContent, /Start: 55/);
  await ui.findButton(ui.get("variables-nav"), "Flagg (1)").click();
  const flag = entries().find(item => item.dataset.parameter === "flags/helped_friend");
  assert.equal(flag.open, false); assert.match(flag.children[0].textContent, /Start: Nei/);
  await ui.findButton(ui.get("variables-nav"), "Stats (2)").click();
  assert.equal(energy().open, true);
  await ui.get("close-variables").click(); await ui.get("variables").click();
  assert.ok(entries().every(item => item.open === false));
});

test("betingelsesendringer gjenbruker blokker og ruter; bare Ordne graf flytter etter ny tekstlengde", async t => {
  const data = copyDemo(); data.variables = { name: { label: "Navn", type: "text" } }; data.initialState.variables = { name: "Sara" };
  data.nodes.find(node => node.type === "check").cases[0].when = { variable: "name", op: "contains", value: "sara" };
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.chooseNode("shortcut_check");
  const world = ui.get("graph-world"), layer = world.querySelector("svg");
  const blocks = world.children.filter(node => node.hasClass("graph-node"));
  const listItems = [...ui.get("node-list").children];
  const positions = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  const pathData = () => layer.children.filter(node => node.tagName === "path" && !node.hasClass("crossing-gap")).map(node => node.attributes.d);
  const initialPaths = pathData();
  for (const value of ["S", "Sa", "Sar", "Sara Hansen"]) {
    await ui.input(ui.get("node-form"), "Betingelse", `@name contains ${JSON.stringify(value)}`);
    assert.ok(world.children.filter(node => node.hasClass("graph-node")).every((node, index) => node === blocks[index]));
    assert.ok(ui.get("node-list").children.every((node, index) => node === listItems[index]));
    assert.deepEqual(pathData(), initialPaths, "Sammenligningstekst skal ikke beregne andre pilruter");
    assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
  }
  assert.match(world.textContent, /@name contains "Sara Hansen"/);
  await ui.input(ui.get("node-form"), "Betingelse", "stats.energy >= 55");
  assert.deepEqual(pathData(), initialPaths);
  await ui.input(ui.get("node-form"), "Betingelse", '@name contains "sara"');
  const paths = layer.children.filter(node => node.tagName === "path");
  await ui.chooseNode("departure");
  assert.ok(layer.children.filter(node => node.tagName === "path").every((node, index) => node === paths[index]), "Bytte av valgt blokk skal bare endre markering");
  await ui.chooseNode("shortcut_check");
  await ui.input(ui.get("node-form"), "Betingelse", `@name contains ${JSON.stringify("Et langt navn med mange mellomnavn som trenger mer plass på pilen. ".repeat(5))}`);
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
  await ui.get("arrange").click();
  assert.ok(JSON.parse(ui.storage.get(DRAFT_KEY)).positions.shortcut_success.y > positions.shortcut_success.y);
});

test("effekter og koblingsforhåndsvisning beholder eksisterende piler", async t => {
  const ui = await load(t); await ui.chooseNode("shortcut_check");
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport"), layer = world.querySelector("svg");
  const paths = layer.children.filter(node => node.tagName === "path");
  await ui.input(ui.get("node-form"), "Energi: endring", "-15");
  assert.deepEqual(layer.children.filter(node => node.tagName === "path"), paths);
  const output = world.children.find(node => node.hasClass("connection-output") && node.dataset.nodeId === "shortcut_check");
  await output.click();
  const pending = layer.children.find(node => node.hasClass("pending-link"));
  await viewport.fire("pointermove", { clientX: 900, clientY: 750 });
  assert.equal(layer.children.find(node => node.hasClass("pending-link")), pending);
  assert.deepEqual(layer.children.filter(node => node.tagName === "path" && !node.hasClass("pending-link")), paths);
  await ui.shortcut("Escape"); assert.equal(layer.children.some(node => node.hasClass("pending-link")), false);
});

test("feltet oppdateres straks mens kart og kontroll venter til skrivepausen", async t => {
  const ui = await load(t), world = ui.get("graph-world"), layer = world.querySelector("svg");
  const blocks = world.children.filter(item => item.hasClass("graph-node"));
  const paths = layer.children.filter(item => item.tagName === "path");
  const input = ui.findField(ui.get("node-form"), "Hendelsestekst"), saved = ui.storage.get(DRAFT_KEY);
  const preview = blocks.find(item => item.dataset.nodeId === demo.start).children[1];
  const before = preview.textContent;
  const clone = t.mock.method(globalThis, "structuredClone");
  for (const text of ["F", "Fo", "For", "Fort", "Fortelling"]) { input.value = text; await input.fire("input"); }
  assert.equal(preview.textContent, before); assert.equal(ui.storage.get(DRAFT_KEY), saved);
  assert.ok(clone.mock.calls.every(call => !call.arguments[0]?.story), "Ingen hele prosjektkopier under skriving");
  ui.frame();
  assert.equal(preview.textContent, before, "Kartet venter også gjennom nye skjermbilder");
  assert.equal(input.value, "Fortelling");
  await ui.pause();
  assert.equal(preview.textContent, "Fortelling");
  assert.deepEqual(world.children.filter(item => item.hasClass("graph-node")), blocks);
  assert.deepEqual(layer.children.filter(item => item.tagName === "path"), paths);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
  await ui.tick(350); assert.equal(ui.data().nodes[0].text, "Fortelling");
});

test("redigering av én piltekst beholder de andre SVG-tekstene og alle pilstier", async t => {
  const ui = await load(t), layer = ui.get("graph-world").querySelector("svg");
  const paths = layer.children.filter(item => item.tagName === "path"), labels = layer.children.filter(item => item.tagName === "text");
  await ui.input(ui.get("node-form"), "Tekst på valget", "Dette er en endret valgtekst med flere ord");
  const next = layer.children.filter(item => item.tagName === "text");
  assert.deepEqual(layer.children.filter(item => item.tagName === "path"), paths);
  assert.equal(next.length, labels.length);
  assert.equal(labels.filter(label => next.includes(label)).length, labels.length - 1);
  assert.match(layer.textContent, /Dette er en endret valgtekst/);
});

test("tittelendring gjenbruker kartblokken og blokklisteraden, også når størrelsen endres", async t => {
  const ui = await load(t), world = ui.get("graph-world"), blocks = world.children.filter(item => item.hasClass("graph-node"));
  const rows = [...ui.get("node-list").children], title = "Dette er en lang og helt synlig hendelsestittel";
  await ui.input(ui.get("node-form"), "Tittel", title);
  assert.deepEqual(world.children.filter(item => item.hasClass("graph-node")), blocks);
  assert.deepEqual(ui.get("node-list").children, rows);
  assert.equal(blocks[0].children[0].children[0].textContent, title);
  assert.match(rows[0].textContent, new RegExp(title));
  ui.resizeGraphNode(demo.start, 700, 140);
  const source = JSON.parse(ui.storage.get(DRAFT_KEY)).positions[demo.start];
  const port = world.children.find(item => item.hasClass("connection-output") && item.dataset.nodeId === demo.start);
  assert.equal(parseFloat(port.style.left), source.x + 700 / 3 - 14);
  assert.deepEqual(world.children.filter(item => item.hasClass("graph-node")), blocks);
});

test("mange pekerhendelser endrer bare forhåndsvisningslinjen én gang per skjermbilde", async t => {
  const ui = await load(t), viewport = ui.get("graph-viewport"), world = ui.get("graph-world"), layer = world.querySelector("svg");
  await world.children.find(item => item.hasClass("connection-output")).click();
  const pending = layer.children.find(item => item.hasClass("pending-link"));
  const pathWrite = t.mock.method(pending, "setAttribute"), bounds = t.mock.method(viewport, "getBoundingClientRect");
  const otherWrites = layer.children.filter(item => item !== pending).map(item => t.mock.method(item, "setAttribute"));
  for (let i = 0; i < 40; i++) await viewport.fire("pointermove", { clientX: 400 + i, clientY: 600 + i });
  assert.equal(pathWrite.mock.callCount(), 0); assert.equal(bounds.mock.callCount(), 0);
  ui.frame();
  assert.equal(pathWrite.mock.callCount(), 1); assert.equal(bounds.mock.callCount(), 1);
  assert.ok(otherWrites.every(write => write.mock.callCount() === 0));
  assert.deepEqual(pending.attributes.d.match(/-?\d+(?:\.\d+)?/g).slice(-2).map(Number), [439, 639]);
  await viewport.fire("pointermove", { clientX: 800, clientY: 900 });
  await ui.shortcut("Escape"); ui.frame();
  assert.equal(pathWrite.mock.callCount(), 1); assert.equal(layer.children.includes(pending), false);
});

test("ventende karttekst avbryter ikke en kobling som nettopp er startet", async t => {
  const ui = await load(t), world = ui.get("graph-world"), layer = world.querySelector("svg");
  const input = ui.findField(ui.get("node-form"), "Tekst på valget");
  input.value = "Ny tekst før kobling"; await input.fire("input");
  await world.children.find(item => item.hasClass("connection-output")).click();
  const pending = layer.children.find(item => item.hasClass("pending-link"));
  ui.frame(); assert.equal(layer.children.includes(pending), true);
  assert.equal(world.dataset.connecting, "true");
  await ui.shortcut("Escape"); await ui.pause();
  assert.match(layer.textContent, /Ny tekst før kobling/);
  assert.equal(layer.children.includes(pending), false);
});

test("eksport og lukking bruker siste tekst selv før kartoppdatering og utkastlagring", async t => {
  const ui = await load(t), input = ui.findField(ui.get("node-form"), "Hendelsestekst");
  input.value = "Siste tekst før lagring"; await input.fire("input");
  await ui.get("save-project").click();
  assert.equal(JSON.parse(await ui.downloaded[0].text()).story.nodes[0].text, input.value);
  await ui.windowListeners.beforeunload({ preventDefault() { assert.fail("Utkastet kunne lagres"); } });
  assert.equal(ui.data().nodes[0].text, input.value);
  input.value = ""; await input.fire("input"); await ui.get("play").click();
  assert.match(ui.get("notice").textContent, /Testspill krever/);
});

test("ny skriving forkaster ventende piltekst og validering fra en eldre skrivepause", async t => {
  const ui = await load(t), form = ui.get("node-form"), layer = ui.get("graph-world").querySelector("svg");
  const choice = ui.findField(form, "Tekst på valget"), text = ui.findField(form, "Hendelsestekst");
  choice.value = "Mellomtekst som skal forkastes"; await choice.fire("input");
  text.value = ""; await text.fire("input");
  await ui.tick(300); ui.frame(); // Background jobs are queued, not completed.
  choice.value = "Den nyeste valgteksten"; await choice.fire("input");
  text.value = "Ferdig og gyldig hendelsestekst"; await text.fire("input");
  await ui.background();
  assert.doesNotMatch(layer.textContent, /Mellomtekst/);
  assert.match(ui.get("validation-summary").textContent, /gyldig/);
  await ui.pause();
  assert.match(layer.textContent, /Den nyeste valgteksten/);
  assert.match(ui.get("validation-summary").textContent, /gyldig/);
  assert.equal(ui.findField(form, "Hendelsestekst"), text);
});

test("menyvalg og blokkbytte bruker siste tekst uten å vente på skrivepausen", async t => {
  const ui = await load(t), form = ui.get("node-form"), text = ui.findField(form, "Hendelsestekst");
  text.value = "Siste tekst før et menyvalg"; await text.fire("input");
  const next = ui.findField(form, "Neste blokk"); next.value = "end_home"; await next.fire("change");
  assert.equal(ui.data().nodes[0].choices[0].next, "end_home");
  assert.equal(ui.data().nodes[0].text, text.value);
  text.value = "Siste tekst før blokkbytte"; await text.fire("input");
  await ui.chooseNode("end_home");
  const start = ui.get("graph-world").children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === demo.start);
  assert.equal(start.children[1].textContent, text.value);
  await ui.get("save-project").click();
  assert.equal(JSON.parse(await ui.downloaded[0].text()).story.nodes[0].text, text.value);
});

test("betingelseseditoren skriver sammensatte uttrykk og fokuserer syntaksfeil", async t => {
  const data = inputStory();
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  ui.get("new-type").value = "check"; await ui.get("add-node").click();
  const checkId = ui.data().nodes.at(-1).id;
  await ui.input(ui.get("node-form"), "Tittel", "Navnesjekk");
  assert.equal(ui.findField(ui.get("node-form"), "Betingelse").value, "");
  const conditionHelp = ui.get("node-form").all().find(item => item.getAttribute("aria-label") === "Hjelp: Betingelse");
  assert.equal(conditionHelp.textContent, "?");
  const tooltip = conditionHelp.parentElement.children.find(item => item.getAttribute("role") === "tooltip");
  assert.equal(conditionHelp.getAttribute("aria-describedby"), tooltip.id);
  assert.ok(ui.findField(ui.get("node-form"), "Betingelse").getAttribute("aria-describedby").split(" ").includes(tooltip.id));
  assert.match(tooltip.textContent, /@name.*@age/);
  assert.match(tooltip.textContent, /&&.*\|\|.*contains/);
  assert.equal(ui.get("node-form").all().some(item => item.tagName === "summary" && item.textContent === "Tilgjengelige felt og syntaks"), false);
  const beforeHelp = ui.storage.get(DRAFT_KEY);
  await conditionHelp.click();
  let dismissed = false;
  await conditionHelp.fire("keydown", { key: "Escape", preventDefault() { dismissed = true; }, stopPropagation() {} });
  assert.ok(dismissed); assert.equal(conditionHelp.parentElement.dataset.dismissed, "true");
  await conditionHelp.fire("focus"); assert.equal(conditionHelp.parentElement.dataset.dismissed, undefined);
  assert.equal(ui.storage.get(DRAFT_KEY), beforeHelp);
  const expression = '(@name == sara && @age > 20.125) || !(@name contains "peter")';
  await ui.input(ui.get("node-form"), "Betingelse", expression);
  const wire = ui.get("graph-world").querySelector("svg").children.find(item => item.tagName === "text" && item.textContent.includes("@name"));
  assert.equal(wire.children.map(item => item.textContent).join(" "), expression);
  await ui.input(ui.get("node-form"), "Betingelse", "@name ==");
  const error = ui.get("issues").children.find(item => item.textContent.includes("Skriv en verdi etter sammenligningen"));
  await error.click();
  assert.equal(document.activeElement, ui.findField(ui.get("node-form"), "Betingelse"));
  assert.equal(document.activeElement.attributes["aria-invalid"], "true");
  await ui.input(ui.get("node-form"), "Betingelse", expression);
  await ui.chooseNode("start");
  await ui.input(ui.get("node-form"), "Neste blokk", checkId, "change");
  await ui.flush(); assert.equal(ui.get("validation-summary").textContent, "Historien er gyldig · 0 varsler");
  await ui.get("export").click();
  const exported = JSON.parse(await ui.downloaded[0].text());
  assert.deepEqual(exported.nodes.at(-1).cases[0].when, { expression });
});

test("tilfeldighet redigeres, tegnes og testspilles med skjult trekning og seed på slutten", async t => {
  const data = randomStory();
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.chooseNode("shortcut_check");
  assert.equal(ui.get("node-form").all().some(item => item.tagName === "textarea"), false);
  await ui.input(ui.get("node-form"), "Sannsynlighet for suksess (%)", "130"); await ui.flush();
  assert.equal(ui.findField(ui.get("node-form"), "Sannsynlighet for suksess (%)").attributes["aria-invalid"], "true");
  assert.match(ui.get("issues").textContent, /Sannsynlighet for suksess.*høyst 100/);
  await ui.input(ui.get("node-form"), "Sannsynlighet for suksess (%)", "35");
  await ui.flush();
  assert.match(ui.get("node-form").textContent, /Mislykkes: 65 %/);
  assert.match(ui.get("graph-world").textContent, /35 % · Lykkes/);
  await ui.chooseNode("departure");
  await ui.input(ui.get("node-form"), "Informasjon om risiko", "probability", "change");
  assert.equal(ui.data().nodes.find(node => node.id === "departure").choices[0].showProbability, true);
  await ui.get("play").click();
  const setup = ui.get("play-setup"), screen = ui.get("play-screen");
  await ui.input(setup, "Seed (valgfritt)", "1000");
  await ui.findButton(setup, "Start test").click();
  assert.match(screen.textContent, /35 % sannsynlighet for suksess/); assert.doesNotMatch(screen.textContent, /Seed:/);
  await ui.findButton(screen, `[1] ${data.nodes.find(node => node.id === "departure").choices[0].text}`).click();
  assert.match(screen.textContent, /Den bratte stien/); assert.doesNotMatch(screen.textContent, /Dagens første bom|Tilfeldig snarvei|Seed:/);
  await ui.findButton(screen, "[Enter] Finn riktig dør").click();
  await ui.findButton(screen, `[3] ${data.nodes.find(node => node.id === "disco_party").choices[2].text}`).click();
  assert.match(screen.textContent, /Seed: 1000/);
  await ui.get("close-play").click();
  await ui.chooseNode("departure");
  await ui.input(ui.get("node-form"), "Informasjon om risiko", "hint", "change");
  assert.equal(ui.findField(ui.get("node-form"), "Risikohint (valgfritt)").value, TODO_TEXT);
  await ui.input(ui.get("node-form"), "Risikohint (valgfritt)", "Kanskje det går bra");
  await ui.input(ui.get("node-form"), "Informasjon om risiko", "none", "change");
  const choice = ui.data().nodes.find(node => node.id === "departure").choices[0];
  assert.equal(choice.hint, undefined); assert.equal(choice.showProbability, undefined);
});

test("målte blokkdimensjoner brukes av koblingspunkter, piler og sentrering", async t => {
  const ui = await load(t, { measureNodes: { expedition_party: { width: 700, height: 140 } } });
  const world = ui.get("graph-world"), positions = JSON.parse(ui.storage.get(DRAFT_KEY)).positions, origin = positions.expedition_party;
  const node = world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === "expedition_party");
  assert.equal(node.children[0].children[0].textContent, demo.nodes[0].title);
  assert.equal(world.children.some(item => item.hasClass("connection-input")), false);
  const output = world.children.find(item => item.hasClass("connection-output") && item.dataset.nodeId === "expedition_party" && item.dataset.index === "0");
  assert.equal(parseFloat(output.style.left), origin.x + 700 / 3 - 14);
  assert.equal(parseFloat(output.style.top), origin.y + 140 - 14);
  const path = world.querySelector("svg").children.find(item => item.tagName === "path").attributes.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.equal(path[1], origin.y + 140 + 14);
  await ui.get("center").click();
  const transform = camera(world);
  assert.equal(transform[0], 300 - origin.x - 350); assert.equal(transform[1], 200 - origin.y - 70);
  const saved = ui.storage.get(DRAFT_KEY);
  ui.resizeGraphNode("expedition_party", 900, 180);
  assert.equal(parseFloat(output.style.left), origin.x + 900 / 3 - 14);
  assert.equal(parseFloat(output.style.top), origin.y + 180 - 14);
  assert.equal(ui.storage.get(DRAFT_KEY), saved);
});

test("arbeidsvisningen sletter flagg og stats, beholder referanser og støtter angre", async t => {
  const ui = await load(t); await ui.get("variables").click();
  await ui.findButton(ui.get("variables-nav"), "Flagg (1)").click();
  const flags = () => ui.get("variables-form").children.find(section => section.dataset.section === "flags");
  assert.equal(flags().hidden, false); assert.equal(flags().open, true);
  await ui.findButton(flags(), "Slett flagg").click();
  assert.deepEqual(ui.data().initialState.flags, {});
  assert.equal(ui.data().nodes[0].choices[0].effects.flags.helped_friend, true);
  assert.match(ui.get("variables-error").textContent, /Referanser i historien er beholdt/);
  assert.match(ui.get("issues").textContent, /Ukjent flagg|ukjent flagg/);
  assert.equal(await ui.shortcut("z", { ctrlKey: true }), true);
  assert.deepEqual(ui.data().initialState.flags, demo.initialState.flags);
  await ui.findButton(ui.get("variables-nav"), "Stats (2)").click();
  const stats = ui.get("variables-form").children.find(section => section.dataset.section === "stats");
  await ui.findButton(stats, "Slett stat").click();
  assert.equal(Object.hasOwn(ui.data().stats, "energy"), false); assert.equal(Object.hasOwn(ui.data().initialState.stats, "energy"), false);
  assert.equal(ui.data().nodes[0].choices[0].effects.stats.energy, -20);
  await ui.get("close-variables").click();
  const choice = ui.get("node-form").children.find(item => item.className === "choice-editor");
  await choice.all().find(item => item.getAttribute("aria-label") === "Fjern effekt: energy").click();
  assert.equal(Object.hasOwn(ui.data().nodes[0].choices[0].effects.stats, "energy"), false);
  assert.equal(ui.data().nodes[0].choices[0].effects.stats.dignity, 5);
  assert.equal(ui.confirmations.length, 0);
});

test("testspill skjuler oppsettet etter start, kan vise det igjen og bevarer kartet", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY), world = ui.get("graph-world"), transform = world.style.transform;
  await ui.get("play").click(); assert.equal(ui.get("play-setup").hidden, false);
  await ui.findButton(ui.get("play-setup"), "Start test").click();
  assert.equal(ui.get("play-setup").hidden, true); assert.equal(ui.get("toggle-play-setup").textContent, "[ Vis testoppsett ]");
  await ui.get("toggle-play-setup").click(); assert.equal(ui.get("play-setup").hidden, false);
  await ui.get("close-play").click();
  assert.equal(ui.get("play-dialog").open, false);
  assert.equal(ui.storage.get(DRAFT_KEY), before); assert.equal(world.style.transform, transform);
});

test("testspill som spiller åpner en separat lokal kopi med seed og startverdier i spillets egen side", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY);
  await ui.get("play").click();
  const setup = ui.get("play-setup");
  await ui.input(setup, "Visning", "player", "change");
  await ui.input(setup, "Start test ved", "departure", "change");
  await ui.input(setup, "Energi ved teststart", "70");
  await ui.input(setup, "Seed (valgfritt)", "1234");
  await ui.findButton(setup, "Start test").click();
  assert.equal(ui.get("play-error").textContent, ""); assert.equal(ui.opened.length, 1);
  const url = new URL(ui.opened[0].href); assert.ok(url.pathname.endsWith("/public/"));
  assert.equal(ui.opened[0].rel, "noopener");
  const snapshot = JSON.parse(ui.storage.get(`odag.player-preview.${url.searchParams.get("preview")}`));
  assert.equal(snapshot.story.start, "departure"); assert.equal(snapshot.story.initialState.stats.energy, 70); assert.equal(snapshot.seed, 1234);
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  assert.equal(ui.get("play-setup").hidden, false, "Editoren og lenken beholdes hvis nettleseren blokkerer åpningen");
  await ui.findButton(setup, "Start test").click(); assert.equal(ui.opened.length, 2);
  assert.notEqual(ui.opened[0].href, ui.opened[1].href, "Hver test har sitt eget øyeblikksbilde");
});

test("valg starter sammenfoldet og oppsummerer hele teksten og oppdaterte effekter", async t => {
  const ui = await load(t);
  const box = ui.get("node-form").children.find(item => item.className === "choice-editor");
  assert.equal(box.open, false);
  assert.match(box.children[0].textContent, /Valg 1 –/); assert.match(box.children[0].textContent, /Energi [−-]20/);
  box.open = true; await box.fire("toggle");
  await ui.input(box, "Tekst på valget", "Hele den nye teksten");
  await ui.input(box, "Poeng: endring", "12.5");
  assert.match(box.children[0].textContent, /Hele den nye teksten/); assert.match(box.children[0].textContent, /Poeng \+12,5/);
  await ui.chooseNode("departure"); await ui.chooseNode("expedition_party");
  assert.equal(ui.get("node-form").children.find(item => item.className === "choice-editor").open, true);
});

test("opprett variabel, bytt til inndata, skriv spørsmål og testspill med obligatorisk svar", async t => {
  const data = copyDemo(); data.start = "start";
  data.nodes = [{ id: "start", type: "scene", title: "Velkommen", text: "Først kommer historieteksten.", choices: [{ id: "continue", text: "Videre", next: "ending" }] }, { id: "ending", type: "end", title: "Slutt", text: "Hei @name" }];
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.get("settings").click();
  assert.doesNotMatch(ui.get("settings-form").textContent, /Stats og startverdier|Flagg ved start/);
  await ui.get("close-settings").click(); await ui.get("variables").click();
  const variableForm = ui.get("variables-form");
  assert.equal(variableForm.children[0].open, true);
  assert.ok(variableForm.children.slice(1).every(section => section.open === false && section.hidden));
  variableForm.children[0].open = true;
  await ui.input(variableForm, "ID for ny variabel", "name");
  await ui.findButton(variableForm, "Legg til variabel").click();
  assert.equal(variableForm.children[0].open, true);
  assert.deepEqual(ui.data().variables, { name: { label: "name", type: "text" } });
  await ui.get("close-variables").click();
  await ui.input(ui.get("node-form"), "Blokktype", "input", "change");
  await ui.findButton(ui.get("node-form"), "Legg til spørsmål").click();
  assert.equal(ui.findField(ui.get("node-form"), "Spørsmål").value, TODO_TEXT);
  await ui.flush(); assert.match(ui.get("issues").textContent, /spørsmål 1 → Spørsmål.*TODO/);
  await ui.input(ui.get("node-form"), "Spørsmål", "Hva heter du?");
  assert.equal(ui.data().nodes[0].next, "ending");
  await ui.get("play").click(); await ui.findButton(ui.get("play-setup"), "Start test").click();
  const screen = ui.get("play-screen"), form = ui.get("preview-command-form");
  assert.match(screen.textContent, /historieteksten[\s\S]*Hva heter du/);
  await form.fire("submit", { preventDefault() {} }); assert.match(ui.get("preview-input-error").textContent, /Svar på/);
  form.querySelector("input").value = "Isak";
  await form.fire("submit", { preventDefault() {} }); assert.match(screen.textContent, /Hei Isak/);
});

test("effektlisten viser bare valgte felt og legger til, redigerer, fjerner og angrer alle effekttyper", async t => {
  const data = copyDemo(); data.variables = { name: { label: "Navn", type: "text" }, age: { label: "Alder", type: "number" } };
  delete data.nodes[0].choices[1].effects;
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  const choice = () => ui.get("node-form").children.filter(item => item.className === "choice-editor")[1];
  const section = () => choice().all().find(item => item.className === "effects");
  assert.equal(section().tagName, "section"); assert.equal(section().children[0].textContent, "Effekter");
  assert.equal(section().children.filter(item => item.className === "effect-row").length, 0);
  assert.equal(section().all().some(item => item.tagName === "summary" || item.className === "help-tip"), false);
  const before = ui.data();
  await ui.findButton(section(), "+ Legg til effekt").click();
  assert.deepEqual(ui.data(), before, "Å åpne listen gjør ingen endring");
  await ui.input(section(), "Velg effekt", "stats/energy", "change");
  await ui.input(section(), "Energi: endring", "-10");
  async function add(value) {
    await ui.findButton(section(), "+ Legg til effekt").click();
    await ui.input(section(), "Velg effekt", value, "change");
  }
  await add("score/score"); await ui.input(section(), "Poeng: endring", "2.5");
  await add("flags/helped_friend"); await ui.input(section(), "Flagg: helped_friend", "false", "change");
  await add("variables/name"); await ui.flush();
  const error = ui.get("issues").all().find(item => item.tagName === "button" && item.textContent.includes("@name"));
  assert.ok(error); await error.click();
  assert.equal(document.activeElement, ui.findField(section(), "Variabel: @name"));
  await ui.input(section(), "Variabel: @name", "Albin");
  await add("variables/age"); await ui.input(section(), "Variabel: @age", "25.123");
  assert.deepEqual(ui.data().nodes[0].choices[1].effects, { stats: { energy: -10 }, score: 2.5, flags: { helped_friend: false }, variables: { name: "Albin", age: 25.123 } });
  assert.match(choice().children[0].textContent, /@name = "Albin"/);
  assert.equal(ui.findField(section(), "Velg effekt").children.some(option => option.value === "stats/energy"), false);
  await section().all().find(item => item.getAttribute("aria-label") === "Fjern effekt: name").click();
  assert.equal(Object.hasOwn(ui.data().nodes[0].choices[1].effects.variables, "name"), false);
  await ui.get("undo").click(); assert.equal(ui.data().nodes[0].choices[1].effects.variables.name, "Albin");
  await ui.get("export").click();
  assert.deepEqual(JSON.parse(await ui.downloaded[0].text()).nodes[0].choices[1].effects, ui.data().nodes[0].choices[1].effects);
});

test("valg kobles om i skjemaet og sperring, hint og effekter beholdes ved eksport", async t => {
  const ui = await load(t);
  await ui.chooseNode("disco_party");
  const boxes = ui.get("node-form").children.filter(child => child.className === "choice-editor");
  await ui.input(boxes[0], "Neste blokk", "end_home", "change");
  await ui.input(boxes[0], "Når kravet ikke er oppfylt", "hide", "change");
  await ui.input(boxes[0], "Poeng: endring", "37");
  await ui.get("export").click();
  const exported = JSON.parse(await ui.downloaded[0].text());
  const choice = exported.nodes.find(node => node.id === "disco_party").choices[0];
  assert.equal(choice.next, "end_home"); assert.equal(choice.unavailable.mode, "hide"); assert.equal(choice.effects.score, 37);
  assert.deepEqual(choice.availableIf, demo.nodes[8].choices[0].availableIf);
  assert.equal(exported.nodes[3].choices[0].hint, demo.nodes[3].choices[0].hint);
});

test("betingelser og felles effekter redigeres med vanlige felt", async t => {
  const ui = await load(t); await ui.chooseNode("shortcut_check");
  const form = ui.get("node-form");
  await ui.input(form, "Energi: endring", "-15");
  await ui.input(form, "Betingelse", "stats.energy >= 60");
  await ui.flush();
  const node = ui.data().nodes[4];
  assert.equal(node.effects.stats.energy, -15);
  assert.deepEqual(node.cases[0].when, { expression: "stats.energy >= 60" });
  assert.equal(node.fallback.next, "shortcut_failure");
});

test("ugyldige felt lagres i utkastet mens testspill og eksport avvises", async t => {
  const ui = await load(t);
  await ui.input(ui.get("node-form"), "Hendelsestekst", ""); await ui.flush();
  assert.match(ui.get("validation-summary").textContent, /feil/);
  assert.equal(ui.data().nodes[0].text, "");
  await ui.get("export").click(); assert.equal(ui.downloaded.length, 0);
  await ui.get("play").click(); assert.match(ui.get("notice").textContent, /Testspill krever at feilen er rettet/);
  assert.equal(ui.get("play-dialog").open, undefined);
});

test("utkast gjenåpnes uten å overskrive det med demoen", async t => {
  const data = copyDemo(); data.nodes[0].text = "Mitt lokale utkast";
  const ui = await load(t, { draft: JSON.stringify({ format: 1, story: data, positions: {} }) });
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst").value, "Mitt lokale utkast");
  assert.deepEqual(ui.data(), data);
});

test("ødelagt utkast beholdes og kan lastes ned uten å bli overskrevet", async t => {
  const broken = '{"format":1,"story":"ødelagt"}';
  const ui = await load(t, { draft: broken });
  assert.equal(ui.get("workspace").hidden, true);
  assert.equal(ui.get("load-error").hidden, false);
  assert.equal(ui.storage.get(DRAFT_KEY), broken);
  await ui.get("download-draft").click(); assert.equal(await ui.downloaded[0].text(), broken);
});

test("lagringsfeil vises og gir varsel ved lukking", async t => {
  const ui = await load(t, { failStorage: true });
  assert.equal(ui.get("workspace").hidden, false);
  assert.match(ui.get("save-status").textContent, /kunne ikke lagres/);
  let prevented = false;
  ui.windowListeners.beforeunload({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  await ui.get("save-project").click();
  assert.deepEqual(JSON.parse(await ui.downloaded[0].text()).story, demo);
  ui.get("file").files = [{ text: () => ui.downloaded[0].text() }];
  await ui.get("file").fire("change");
  assert.match(ui.get("notice").textContent, /Prosjektet er åpnet/);
  ui.downloaded.length = 0;
  await ui.get("export").click(); assert.equal(ui.downloaded.length, 1);
});

test("import valideres før gjeldende utkast erstattes", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY);
  ui.get("file").files = [{ text: async () => '{"title":"Ufullstendig"}' }];
  await ui.get("file").fire("change");
  assert.match(ui.get("notice").textContent, /ikke en gyldig historie/);
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  const next = copyDemo(); next.title = "Importert historie";
  ui.get("file").files = [{ text: async () => JSON.stringify(next) }];
  await ui.get("file").fire("change");
  assert.equal(ui.data().title, "Importert historie");
});

test("import som avbrytes beholder gjeldende utkast", async t => {
  const ui = await load(t, { confirmResult: false }); const before = ui.storage.get(DRAFT_KEY);
  const next = copyDemo(); next.title = "Skal ikke importeres";
  ui.get("file").files = [{ text: async () => JSON.stringify(next) }]; await ui.get("file").fire("change");
  assert.equal(ui.storage.get(DRAFT_KEY), before);
});

test("testspilling fra valgt blokk bruker egne startverdier uten å endre utkastet", async t => {
  const ui = await load(t); await ui.chooseNode("shortcut_check"); const before = ui.storage.get(DRAFT_KEY);
  await ui.get("play").click();
  assert.equal(ui.get("play-dialog").open, true);
  await ui.findButton(ui.get("play-setup"), "Bruk valgt blokk").click();
  await ui.input(ui.get("play-setup"), "Energi ved teststart", "40");
  await ui.findButton(ui.get("play-setup"), "Start test").click();
  assert.match(ui.get("play-screen").textContent, /Du holder retningen/);
  assert.match(ui.get("play-screen").textContent, /Energi: 30/);
  assert.equal(ui.storage.get(DRAFT_KEY), before);
});

test("grafdrag lagrer posisjon og tastaturvalg velger riktig blokk", async t => {
  const ui = await load(t);
  const world = ui.get("graph-world");
  const node = world.children.find(item => item.hasClass("graph-node"));
  const origin = { x: Number.parseFloat(node.style.left), y: Number.parseFloat(node.style.top) };
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  await ui.get("graph-viewport").fire("pointermove", { clientX: 170, clientY: 150 });
  await ui.get("graph-viewport").fire("pointerup", { type: "pointerup" });
  const positions = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  const point = positions.expedition_party;
  assert.equal(Math.abs(point.x % 22), 0); assert.equal(Math.abs(point.y % 22), 0);
  assert.ok(Math.abs(point.x - origin.x - 70) <= 11);
  assert.ok(Math.abs(point.y - origin.y - 50) <= 11);
  await ui.chooseNode("end_home");
  assert.equal(ui.findField(ui.get("node-form"), "Tittel").value, "Tidlig retrett");
});

test("snapping følger kartkoordinatene etter zoom og panorering og lagres med prosjektet", async t => {
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: demo, positions: { expedition_party: { x: 44, y: 66 } } }) });
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport");
  for (let i = 0; i < 5; i++) await ui.get("zoom-out").click();
  assert.match(world.style.transform, /scale\(0.5\)$/);
  assert.equal(viewport.style.backgroundSize, "11px 11px");
  await viewport.fire("pointerdown", { target: viewport, button: 0, clientX: 50, clientY: 50, pointerId: 1, preventDefault() {} });
  await viewport.fire("pointermove", { clientX: 80, clientY: 90 });
  await viewport.fire("pointerup", { type: "pointerup" });
  const node = world.children.find(item => item.hasClass("graph-node"));
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 2 });
  await viewport.fire("pointermove", { clientX: 150, clientY: 130 });
  ui.frame();
  assert.equal(node.style.left, "44px"); assert.equal(node.style.top, "66px");
  assert.equal(node.style.transform, "translate(100px, 60px)");
  await viewport.fire("pointerup", { type: "pointerup" });
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions.expedition_party, { x: 154, y: 132 });
  await ui.get("save-project").click();
  assert.deepEqual(JSON.parse(await ui.downloaded[0].text()).positions.expedition_party, { x: 154, y: 132 });
});

test("klikk og avbrutt drag flytter ikke en eksisterende blokk som ligger utenfor rutenettet", async t => {
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: demo, positions: { expedition_party: { x: 45, y: 45 } } }) });
  const before = ui.storage.get(DRAFT_KEY);
  const viewport = ui.get("graph-viewport");
  let node = ui.get("graph-world").children.find(item => item.hasClass("graph-node"));
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  await viewport.fire("pointermove", { clientX: 101, clientY: 101 });
  assert.equal(node.style.left, "45px");
  await viewport.fire("pointerup", { type: "pointerup" });
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  node = ui.get("graph-world").children.find(item => item.hasClass("graph-node"));
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 2 });
  await viewport.fire("pointermove", { clientX: 140, clientY: 140 });
  await viewport.fire("pointercancel", { type: "pointercancel" });
  assert.equal(node.style.left, "45px"); assert.equal(node.style.top, "45px");
  assert.equal(ui.storage.get(DRAFT_KEY), before);
});

test("piler går fra bunnen til toppen og fordeler forgreninger på egne utganger", async t => {
  const ui = await load(t);
  const positions = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  const paths = ui.get("graph-world").querySelector("svg").children.filter(child => child.tagName === "path");
  const first = paths[0].attributes.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  const second = paths[1].attributes.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.equal(first[1], positions.expedition_party.y + 122);
  assert.equal(first.at(-1), positions.friend_helped.y);
  assert.ok(first.at(-1) > first[1]);
  assert.notEqual(first[0], second[0]);
});

test("en pil går rundt en mellomliggende blokk og blir rett når blokken flyttes", async t => {
  const data = copyDemo(); data.start = "start";
  data.nodes = [
    { id: "start", type: "scene", title: "Start", text: "Start", choices: [{ id: "continue", text: "Videre", next: "ending" }] },
    { id: "middle", type: "end", title: "I veien", text: "Sidevei" },
    { id: "ending", type: "end", title: "Slutt", text: "Ferdig" },
  ];
  const positions = { start: { x: 0, y: 0 }, middle: { x: 0, y: 220 }, ending: { x: 0, y: 440 } };
  const ui = await load(t, { draft: JSON.stringify({ format: 1, story: data, positions, layoutVersion: LAYOUT_VERSION }) });
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport");
  const path = () => world.querySelector("svg").children.find(item => item.tagName === "path").attributes.d;
  const originalElement = world.querySelector("svg").children.find(item => item.tagName === "path");
  const routed = path(); assert.match(routed, /Q/);
  const middle = world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === "middle");
  await middle.fire("pointerdown", { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
  await viewport.fire("pointermove", { clientX: 550, clientY: 0 });
  ui.frame(); assert.notEqual(path(), routed);
  await viewport.fire("pointerup", { type: "pointerup" });
  await ui.background();
  assert.notEqual(path(), routed); assert.doesNotMatch(path(), /Q/);
  assert.equal(world.querySelector("svg").children.find(item => item.tagName === "path"), originalElement);
  assert.deepEqual(ui.data(), data);
});

test("Ordne graf snur eldre utkast og kan angres uten å endre historien", async t => {
  const positions = Object.fromEntries(demo.nodes.map((node, index) => [node.id, { x: 45 + index * 290, y: 45 }]));
  const ui = await load(t, { draft: JSON.stringify({ format: 1, story: demo, positions, layoutVersion: LAYOUT_VERSION }) });
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
  await ui.get("arrange").click();
  const arranged = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  assert.ok(arranged.disco_party.y > arranged.shortcut_success.y);
  assert.deepEqual(ui.data(), demo);
  await ui.get("undo").click();
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
});

for (const count of [100, 150, 250]) test(`${count} blokker: drag maler bare én blokk per skjermbilde og lagrer én angrehandling ved slipp`, async t => {
  const { story, positions } = largeGraph(count), workers = manualWorkers();
  const ui = await load(t, { workerClass: workers.WorkerClass, draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story, positions }) });
  assert.deepEqual(workers.requests.map(request => request.message.type), ["route"], "Åpning av et plassert kart starter ingen grafordning");
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport");
  const node = world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === story.start);
  const port = world.children.find(item => item.hasClass("connection-port") && item.dataset.nodeId === story.start);
  const input = ui.findField(ui.get("node-form"), "Hendelsestekst"), before = ui.storage.get(DRAFT_KEY);
  let paints = 0, transform, saves = 0;
  Object.defineProperty(node.style, "transform", { get: () => transform, set(value) { transform = value; paints++; } });
  const setItem = localStorage.setItem;
  localStorage.setItem = (key, value) => { if (key === DRAFT_KEY) saves++; setItem(key, value); };
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  for (let index = 0; index < 80; index++) await viewport.fire("pointermove", { clientX: 120 + index, clientY: 150 + index });
  assert.equal(paints, 0); ui.frame(); assert.equal(paints, 1);
  assert.equal(transform, "translate(99px, 129px)"); assert.equal(port.style.transform, transform);
  assert.equal(node.style.left, `${positions.node_0.x}px`);
  assert.equal(ui.storage.get(DRAFT_KEY), before); assert.equal(workers.requests.length, 1);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
  await viewport.fire("pointermove", { clientX: 210, clientY: 240 });
  await viewport.fire("pointerup", { type: "pointerup", clientX: 221, clientY: 251 });
  assert.equal(saves, 1); assert.equal(workers.requests.length, 1);
  workers.complete(workers.requests[0]);
  assert.equal(workers.requests.length, 2); assert.ok(!workers.requests[0].worker.terminated, "Ruteren beholdes mellom oppdateringer");
  const moved = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  assert.deepEqual(moved.node_0, { x: 132, y: 154 }, "Slipp bruker siste pekerposisjon også før neste rAF");
  assert.equal(node.style.transform, ""); ui.frame(); assert.equal(node.style.transform, "");
  assert.deepEqual(ui.data(), story);
  await ui.get("undo").click();
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
  assert.equal(ui.get("undo").disabled, true);
});

test("Escape og tapt pekerfangst avbryter drag uten lagring eller ny ruting", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  const node = ui.get("graph-world").children.find(item => item.hasClass("graph-node")), viewport = ui.get("graph-viewport"), before = ui.storage.get(DRAFT_KEY);
  for (const cancel of [() => ui.shortcut("Escape"), () => viewport.fire("lostpointercapture", { type: "lostpointercapture" })]) {
    await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    await viewport.fire("pointermove", { clientX: 300, clientY: 400 }); ui.frame();
    assert.equal(node.style.transform, "translate(200px, 300px)");
    await cancel(); assert.equal(node.style.transform, "");
    await viewport.fire("pointerup", { type: "pointerup" });
    assert.equal(ui.storage.get(DRAFT_KEY), before); assert.equal(workers.requests.length, 1);
  }
});

test("ny blokk plasseres synlig ved zoom og panorering uten å flytte kamera eller andre blokker", async t => {
  const workers = manualWorkers(), { story, positions } = largeGraph(100);
  const ui = await load(t, { workerClass: workers.WorkerClass, draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story, positions }) });
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport");
  for (let index = 0; index < 5; index++) await ui.get("zoom-out").click();
  await viewport.fire("wheel", { preventDefault() {}, deltaMode: 0, deltaX: -350, deltaY: 900 });
  const camera = world.style.transform;
  const [cx, cy, zoom] = camera.match(/-?\d+(?:\.\d+)?/g).map(Number);
  ui.get("new-type").value = "scene"; await ui.get("add-node").click();
  const added = ui.data().nodes.at(-1), layout = JSON.parse(ui.storage.get(DRAFT_KEY)).positions, point = layout[added.id];
  const node = world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === added.id);
  const width = Number.parseFloat(node.children[1].style.width) + 34;
  assert.equal(world.style.transform, camera);
  assert.ok(point.x * zoom + cx >= 0 && (point.x + width) * zoom + cx <= viewport.clientWidth);
  assert.ok(point.y * zoom + cy >= 0 && (point.y + 108) * zoom + cy <= viewport.clientHeight);
  assert.equal(Math.abs(point.x % 22), 0); assert.equal(Math.abs(point.y % 22), 0);
  for (const [id, before] of Object.entries(positions)) assert.deepEqual(layout[id], before);
  workers.complete(workers.requests[0]);
  assert.deepEqual(workers.requests.map(request => request.message.type), ["route", "route"]);
  await ui.get("undo").click(); assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
});

test("sen grafordning forkastes når historien endres under beregningen", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  const before = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  const arranging = ui.get("arrange").click(), request = workers.requests.at(-1);
  assert.equal(request.message.type, "layout"); assert.equal(ui.get("arrange").disabled, true);
  await ui.input(ui.get("node-form"), "Hendelsestekst", "Ny tekst under beregning");
  workers.complete(request); await arranging;
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, before);
  assert.equal(ui.data().nodes[0].text, "Ny tekst under beregning");
  assert.match(ui.get("notice").textContent, /endret under beregningen/);
  assert.equal(ui.get("arrange").disabled, false);
});

test("pilresultat vises under drag, og eldre jobber kan ikke tegne over et nyere kart", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  const node = ui.get("graph-world").children.find(item => item.hasClass("graph-node")), viewport = ui.get("graph-viewport");
  const initial = workers.requests[0];
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  await viewport.fire("pointermove", { clientX: 200, clientY: 200 }); ui.frame();
  workers.complete(initial); await ui.background();
  assert.ok(ui.get("graph-world").querySelector("svg").children.length > 0);
  await viewport.fire("pointerup", { type: "pointerup" });
  const preview = workers.requests.at(-1); workers.complete(preview);
  const next = workers.requests.at(-1); assert.notEqual(next, initial);
  workers.complete(initial); workers.complete(next); await ui.background();
  const paths = ui.get("graph-world").querySelector("svg").children.filter(item => item.tagName === "path");
  assert.ok(paths.length > 0);
  const geometry = paths.map(path => path.attributes.d);
  workers.complete(initial); assert.deepEqual(paths.map(path => path.attributes.d), geometry);
});

test("blokkvalg tvinger ikke ventende piltekst til synkron beregning i worker-modus", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  workers.complete();
  const layer = ui.get("graph-world").querySelector("svg");
  const paths = layer.children.filter(item => item.tagName === "path");
  assert.ok(paths.length > 0);
  assert.equal(layer.children.some(item => item.tagName === "text"), false);
  await ui.chooseNode("departure");
  assert.equal(ui.findField(ui.get("node-form"), "Tittel").value, "Veien videre");
  assert.equal(layer.children.some(item => item.tagName === "text"), false, "Blokkvalget venter ikke på piltekstjobben");
  assert.deepEqual(layer.children.filter(item => item.tagName === "path"), paths);
  await ui.background(); assert.ok(layer.children.some(item => item.tagName === "text"));
});

test("worker-grafordning etterfulgt av live drag, lagring og ny innlasting beholder plasseringene", async t => {
  const workers = manualWorkers(), ui = await load(t, { workerClass: workers.WorkerClass });
  workers.complete(); await ui.background();
  const arranging = ui.get("arrange").click();
  assert.equal(workers.requests.at(-1).message.type, "layout"); workers.complete(); await arranging;
  assert.equal(workers.requests.at(-1).message.type, "route"); workers.complete(); await ui.background();
  const viewport = ui.get("graph-viewport"), world = ui.get("graph-world");
  const node = world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === demo.start);
  const origin = JSON.parse(ui.storage.get(DRAFT_KEY)).positions[demo.start];
  const before = ui.storage.get(DRAFT_KEY), paths = world.querySelector("svg").children.filter(item => item.tagName === "path" && !item.hasClass("crossing-gap"));
  const oldPath = paths[0].attributes.d;
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  await viewport.fire("pointermove", { clientX: 166, clientY: 166 }); ui.frame();
  assert.notEqual(paths[0].attributes.d, oldPath, "Endepunktet følger pekeren før workeren svarer");
  assert.ok(!paths.some(path => /NaN|Infinity/.test(path.attributes.d)));
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  const preview = workers.requests.at(-1); workers.complete(preview); await ui.background();
  assert.equal(ui.storage.get(DRAFT_KEY), before, "Forhåndsvisningen lagres aldri som spilldata");
  await viewport.fire("pointerup", { type: "pointerup", clientX: 166, clientY: 166 }); workers.complete(); await ui.background();
  const saved = ui.storage.get(DRAFT_KEY), moved = JSON.parse(saved).positions[demo.start];
  assert.deepEqual(moved, { x: origin.x + 66, y: origin.y + 66 });
  assert.deepEqual(ui.data(), demo);
  await t.test("gjenåpning", async child => {
    const reopened = await load(child, { draft: saved });
    assert.deepEqual(JSON.parse(reopened.storage.get(DRAFT_KEY)).positions, JSON.parse(saved).positions);
    const button = reopened.get("graph-world").children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === demo.start);
    assert.equal(button.style.left, `${moved.x}px`); assert.equal(button.style.top, `${moved.y}px`);
    assert.deepEqual(reopened.data(), demo);
  });
});

test("HTML i tittel og historietekst behandles som tekst", async t => {
  const ui = await load(t);
  await ui.input(ui.get("node-form"), "Tittel", "<img src=x onerror=alert(1)>");
  assert.match(ui.get("graph-world").textContent, /<img src=x/);
  assert.match(ui.data().nodes[0].title, /<img src=x/);
});

test("eldre vannrette utkast legges automatisk ovenfra og ned og kan gjenopprettes med Angre", async t => {
  const positions = Object.fromEntries(demo.nodes.map((node, index) => [node.id, { x: 45 + index * 290, y: 45 }]));
  const ui = await load(t, { draft: JSON.stringify({ format: 1, story: demo, positions }) });
  const migrated = JSON.parse(ui.storage.get(DRAFT_KEY));
  assert.ok(migrated.positions.disco_party.y > migrated.positions.shortcut_success.y);
  assert.equal(migrated.layoutVersion, LAYOUT_VERSION);
  assert.match(ui.get("notice").textContent, /eldre kartoppsettet/);
  assert.deepEqual(migrated.story, demo);
  await ui.get("undo").click();
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, positions);
  assert.equal(JSON.parse(ui.storage.get(DRAFT_KEY)).layoutVersion, LAYOUT_VERSION);
});

test("prosjektfil kan lagres og åpnes med uferdig historie og egne plasseringer", async t => {
  const ui = await load(t);
  await ui.input(ui.get("node-form"), "Hendelsestekst", "");
  await ui.get("save-project").click();
  const text = await ui.downloaded[0].text(); const project = JSON.parse(text);
  assert.equal(project.story.nodes[0].text, "");
  assert.equal(project.layoutVersion, LAYOUT_VERSION);
  await ui.input(ui.get("node-form"), "Hendelsestekst", "Endret etter lagring");
  ui.get("file").files = [{ text: async () => text }];
  await ui.get("file").fire("change");
  assert.equal(ui.data().nodes[0].text, "");
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, project.positions);
  await ui.get("export").click();
  assert.equal(ui.downloaded.length, 1);
  assert.match(ui.get("notice").textContent, /Rett feilene/);
});

test("opprett neste hendelse kobler, velger og fokuserer den nye blokken i ett steg", async t => {
  const ui = await load(t);
  const before = JSON.parse(ui.storage.get(DRAFT_KEY));
  await ui.findButton(ui.get("node-form"), "Opprett neste hendelse").click();
  const data = ui.data();
  const next = data.nodes[0].choices[0].next;
  const created = data.nodes.find(node => node.id === next);
  assert.equal(data.nodes.length, demo.nodes.length + 1);
  assert.equal(created.choices[0].next, demo.nodes[0].choices[0].next);
  const input = ui.findField(ui.get("node-form"), "Tittel");
  assert.equal(document.activeElement, input); assert.equal(input.selectedText, true);
  assert.equal(ui.findField(ui.get("node-form"), "Blokk-ID").value, next);
  await ui.get("undo").click();
  assert.deepEqual(ui.data(), before.story);
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, before.positions);
});

test("Slett fjerner tilkoblet blokk uten popup og Ctrl+Z gjenoppretter blokk og koblinger", async t => {
  const ui = await load(t); await ui.chooseNode("end_home");
  const before = JSON.parse(ui.storage.get(DRAFT_KEY));
  await ui.findButton(ui.get("node-form"), "Slett").click();
  assert.equal(ui.confirmations.length, 0);
  assert.equal(ui.data().nodes.some(node => node.id === "end_home"), false);
  assert.deepEqual(ui.data().nodes[8].choices[2], { ...demo.nodes[8].choices[2], next: "" });
  assert.match(ui.get("notice").textContent, /kobling er tømt/);
  assert.match(ui.get("issues").textContent, /Velg en gyldig neste blokk/);
  assert.equal(await ui.shortcut("z", { ctrlKey: true }), true);
  assert.deepEqual(ui.data(), before.story);
  assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, before.positions);
});

test("sletting av startblokk forklares ved knappen uten popup", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY);
  await ui.findButton(ui.get("node-form"), "Slett").click();
  assert.equal(ui.confirmations.length, 0);
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  assert.match(ui.get("node-form").textContent, /Velg en annen blokk og trykk «Bruk som start»/);
});

test("tastatursnarveier kopierer, angrer, gjør om, sletter og lagrer prosjekt", async t => {
  const ui = await load(t); await ui.chooseNode("end_home");
  await ui.shortcut("d", { ctrlKey: true });
  assert.equal(ui.data().nodes.length, 13);
  await ui.shortcut("z", { ctrlKey: true }); assert.equal(ui.data().nodes.length, 12);
  await ui.shortcut("z", { ctrlKey: true, shiftKey: true }); assert.equal(ui.data().nodes.length, 13);
  await ui.chooseNode("end_home_copy");
  await ui.shortcut("Delete"); assert.equal(ui.data().nodes.length, 12);
  await ui.shortcut("z", { ctrlKey: true }); assert.equal(ui.data().nodes.length, 13);
  await ui.shortcut("y", { ctrlKey: true }); assert.equal(ui.data().nodes.length, 12);
  await ui.shortcut("s", { ctrlKey: true });
  assert.deepEqual(JSON.parse(await ui.downloaded[0].text()).story, ui.data());
});

test("shortcuts lar tekstfelt, åpne dialoger og tastaturrepetisjon være i fred", async t => {
  const ui = await load(t); await ui.chooseNode("end_home"); const before = ui.storage.get(DRAFT_KEY);
  const input = ui.findField(ui.get("node-form"), "Hendelsestekst");
  for (const [key, options] of [["Delete", {}], ["z", { ctrlKey: true }], ["d", { ctrlKey: true }]]) {
    assert.equal(await ui.shortcut(key, { ...options, target: input }), false);
    assert.equal(ui.storage.get(DRAFT_KEY), before);
  }
  await ui.shortcut("Delete", { repeat: true }); assert.equal(ui.storage.get(DRAFT_KEY), before);
  await ui.get("settings").click();
  assert.equal(await ui.shortcut("Delete"), false); assert.equal(ui.storage.get(DRAFT_KEY), before);
  await ui.get("close-settings").click();
  assert.equal(await ui.shortcut("s", { ctrlKey: true, target: input }), true);
  assert.equal(ui.downloaded.length, 1);
});

test("dra fra valgpunkt til blokk tegner en kobling ved zoom og panorering", async t => {
  const ui = await load(t); const before = ui.data();
  for (let i = 0; i < 5; i++) await ui.get("zoom-out").click();
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport");
  await viewport.fire("wheel", { deltaX: 180, deltaY: 100, preventDefault() {} });
  const output = world.children.find(item => item.hasClass("connection-output") && item.dataset.nodeId === "departure" && item.dataset.index === "0");
  await output.fire("pointerdown", { button: 0, pointerId: 1, preventDefault() {} });
  await viewport.fire("pointermove", { clientX: 150, clientY: 130 });
  ui.frame();
  const pending = world.querySelector("svg").children.find(item => item.attributes.class === "pending-link");
  const endpoint = pending.attributes.d.match(/-?\d+(?:\.\d+)?/g).slice(-2).map(Number);
  assert.ok(Math.abs(endpoint[0] - 360) < 1e-8); assert.ok(Math.abs(endpoint[1] - 260) < 1e-8);
  assert.deepEqual(ui.data(), before);
  ui.pointTo(world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === "end_home"));
  await viewport.fire("pointerup", { type: "pointerup", clientX: 150, clientY: 130 });
  assert.deepEqual(ui.data().nodes[3].choices[0], { ...before.nodes[3].choices[0], next: "end_home" });
  assert.equal(world.querySelector("svg").children.some(item => item.attributes.class === "pending-link"), false);
  await ui.shortcut("z", { ctrlKey: true }); assert.deepEqual(ui.data(), before);
});

test("Escape og slipp uten mål avbryter kobling uten å endre historien", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY);
  const world = ui.get("graph-world"), viewport = ui.get("graph-viewport");
  const output = world.children.find(item => item.hasClass("connection-output"));
  await output.click();
  assert.equal(output.attributes["aria-pressed"], "true");
  assert.equal(await ui.shortcut("Escape"), true);
  assert.equal(output.attributes["aria-pressed"], "false");
  await output.fire("pointerdown", { button: 0, pointerId: 1, preventDefault() {} });
  ui.pointTo(undefined);
  await viewport.fire("pointerup", { type: "pointerup", clientX: 0, clientY: 0 });
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  assert.equal(world.querySelector("svg").children.some(item => item.attributes.class === "pending-link"), false);
});

test("betingelsesblokken har egne punkter for utfall og ellers, også uten et eksisterende mål", async t => {
  const data = copyDemo(); data.nodes[4].cases[0].next = "";
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  const world = ui.get("graph-world");
  const outputs = () => world.children.filter(item => item.hasClass("connection-output") && item.dataset.nodeId === "shortcut_check");
  assert.deepEqual(outputs().map(item => item.textContent), ["1", "E"]);
  await outputs()[0].click();
  assert.equal(world.dataset.connecting, "true");
  await world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === "end_complete").click();
  assert.equal(world.dataset.connecting, "false");
  assert.deepEqual(ui.data().nodes[4].cases[0], { ...data.nodes[4].cases[0], next: "end_complete" });
  await outputs()[1].click();
  await world.children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === "end_home").click();
  assert.deepEqual(ui.data().nodes[4].fallback, { ...data.nodes[4].fallback, next: "end_home" });
});

test("ugyldig valg-ID stopper testspill og fører direkte til riktig felt, uten å endre historien", async t => {
  const data = copyDemo(); data.nodes[0].choices[1].id = "ovetileksamenpåloftet";
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  assert.match(ui.get("issues").textContent, /valg 2 → Valg-ID/);
  await ui.get("play").click();
  const input = document.activeElement;
  assert.equal(input.value, "ovetileksamenpåloftet");
  assert.equal(input.attributes["aria-invalid"], "true");
  assert.equal(input.scrolledIntoView, true);
  assert.match(ui.get("notice").textContent, /små engelske bokstaver/);
  assert.deepEqual(ui.data(), data);
  input.value = "ovetileksamenpaloftet"; await input.fire("input"); await ui.flush();
  assert.equal(input.attributes["aria-invalid"], "false");
  await ui.get("play").click(); assert.equal(ui.get("play-dialog").open, true);
  await ui.findButton(ui.get("play-setup"), "Start test").click();
  assert.ok(ui.get("play-screen").textContent.includes(data.nodes[0].text));
  assert.ok(!ui.get("play-screen").textContent.includes(data.nodes[0].title));
});

test("klikk på koblingsfeil velger riktig blokk og fokuserer neste-blokk-feltet", async t => {
  const data = copyDemo(); data.nodes[3].choices[0].next = "";
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.get("issues").children[0].click();
  const input = ui.findField(ui.get("node-form"), "Neste blokk");
  assert.equal(document.activeElement, input);
  assert.equal(input.attributes["aria-invalid"], "true");
  assert.match(input.parentElement.textContent, /tegn en kobling/);
  await ui.input(ui.get("node-form"), "Neste blokk", "end_home", "change"); await ui.flush();
  assert.match(ui.get("validation-summary").textContent, /gyldig/);
});

test("TODO-varsler åpner riktig valgfelt og fjernes når teksten skrives ferdig", async t => {
  const ui = await load(t);
  ui.get("new-type").value = "scene"; await ui.get("add-node").click();
  await ui.flush();
  const id = ui.data().nodes.at(-1).id;
  assert.equal(ui.findField(ui.get("node-form"), "Tittel").value, TODO_TEXT);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst").value, TODO_TEXT);
  const issue = ui.get("issues").children.find(item => item.textContent.includes("Tekst på valget"));
  assert.match(issue.textContent, /Varsel.*TODO/);
  await ui.chooseNode(demo.start); await issue.click();
  const input = document.activeElement, box = input.closest(".choice-editor");
  assert.equal(input.value, TODO_TEXT); assert.equal(box.open, true);
  await ui.input(box, "Tekst på valget", "Gå videre");
  assert.equal(ui.get("issues").children.some(item => item.textContent.includes("Tekst på valget")), false);
  assert.equal(ui.data().nodes.find(item => item.id === id).choices[0].text, "Gå videre");
  await ui.findButton(ui.get("node-form"), "Legg til valg").click();
  await ui.flush();
  assert.match(ui.get("issues").textContent, /Velg en gyldig neste blokk/);
  const newIssue = ui.get("issues").children.find(item => item.textContent.includes("valg 2 → Tekst på valget"));
  assert.match(newIssue.textContent, /Varsel.*TODO/);
  await newIssue.click();
  assert.equal(document.activeElement.value, TODO_TEXT);
  assert.equal(document.activeElement.closest(".choice-editor").open, true);
});

test("tidsvarsel åpner klokkeslettet som må rettes og forsvinner etter retting", async t => {
  const data = copyDemo(); data.nodes.find(node => node.id === "disco_party").time = "09:00";
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  const issue = ui.get("issues").children.find(item => item.textContent.includes("klokken bakover"));
  assert.match(issue.textContent, /Overgangen fra.*valg 1/);
  await issue.click();
  assert.equal(document.activeElement, ui.findField(ui.get("node-form"), "Klokkeslett"));
  assert.equal(document.activeElement.value, "09:00");
  await ui.input(ui.get("node-form"), "Klokkeslett", "11:00");
  assert.equal(ui.get("issues").textContent.includes("klokken bakover"), false);
});

test("feil i stats åpner Variabler, utvider seksjonen og markerer feltet som må rettes", async t => {
  const data = copyDemo(); data.stats.energy.min = 101;
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.get("play").click();
  assert.equal(ui.get("variables-dialog").open, true);
  assert.equal(ui.get("variables-form").children.find(child => child.dataset.section === "stats").open, true);
  assert.equal(ui.get("variables-form").all().find(child => child.dataset.parameter === "stats/energy").open, true);
  assert.equal(document.activeElement, ui.findField(ui.get("variables-form"), "Nedre grense"));
  assert.match(document.activeElement.parentElement.textContent, /Senk nedre grense/);
});

function camera(world) { return world.style.transform.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g).map(Number); }

test("fri panorering og zoom ved pekeren endrer aldri historie eller blokkplasseringer", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY);
  const viewport = ui.get("graph-viewport"), world = ui.get("graph-world");
  await viewport.fire("pointerdown", { target: viewport, button: 0, clientX: 0, clientY: 0, pointerId: 1, preventDefault() {} });
  await viewport.fire("pointermove", { clientX: 900, clientY: 700 }); await viewport.fire("pointerup", { type: "pointerup" });
  assert.deepEqual(camera(world), [900, 700, 1]);
  await viewport.fire("wheel", { deltaX: 1400, deltaY: 1200, preventDefault() {} });
  assert.deepEqual(camera(world), [-500, -500, 1]);
  const x = 150, y = 120;
  const beforePoint = [(x + 500), (y + 500)];
  for (const deltaY of [-250, 100]) {
    await viewport.fire("wheel", { deltaY, ctrlKey: true, clientX: x, clientY: y, preventDefault() {} });
    const [tx, ty, scale] = camera(world);
    assert.ok(Math.abs((x - tx) / scale - beforePoint[0]) < 1e-8);
    assert.ok(Math.abs((y - ty) / scale - beforePoint[1]) < 1e-8);
  }
  assert.equal(ui.storage.get(DRAFT_KEY), before);
});

test("blokker kan flyttes til negative rutenettkoordinater og flyttingen kan angres", async t => {
  const ui = await load(t); const before = JSON.parse(ui.storage.get(DRAFT_KEY));
  const node = ui.get("graph-world").children.find(item => item.hasClass("graph-node"));
  await node.fire("pointerdown", { button: 0, clientX: 600, clientY: 700, pointerId: 1 });
  await ui.get("graph-viewport").fire("pointermove", { clientX: -100, clientY: -200 });
  await ui.get("graph-viewport").fire("pointerup", { type: "pointerup" });
  const moved = JSON.parse(ui.storage.get(DRAFT_KEY)).positions.expedition_party;
  assert.ok(moved.x < 0 && moved.y < 0);
  assert.equal(moved.x % 22, -0); assert.equal(moved.y % 22, -0);
  await ui.get("save-project").click();
  assert.deepEqual(JSON.parse(await ui.downloaded[0].text()).positions.expedition_party, moved);
  await ui.get("undo").click(); assert.deepEqual(JSON.parse(ui.storage.get(DRAFT_KEY)).positions, before.positions);
});

test("sidepaneler kan dras og justeres med tastatur, og breddene lagres separat fra historien", async t => {
  const ui = await load(t); const before = ui.storage.get(DRAFT_KEY);
  const right = ui.get("resize-right"), left = ui.get("resize-left"), workspace = ui.get("workspace");
  await right.fire("pointerdown", { button: 0, clientX: 1000, pointerId: 1, preventDefault() {} });
  await right.fire("pointermove", { clientX: 800 }); await right.fire("pointerup");
  assert.equal(workspace.style["--inspector-width"], "640px");
  await left.fire("keydown", { key: "ArrowRight", preventDefault() {} });
  assert.equal(workspace.style["--nav-width"], "235px");
  assert.deepEqual(JSON.parse(ui.storage.get("odag.editor.panels.v1")), { left: 235, right: 640 });
  await right.fire("pointerdown", { button: 0, clientX: 800, pointerId: 2, preventDefault() {} });
  await right.fire("pointermove", { clientX: 200 });
  assert.equal(right.attributes["aria-valuenow"], "949");
  await right.fire("pointercancel"); assert.equal(workspace.style["--inspector-width"], "640px");
  assert.equal(ui.storage.get(DRAFT_KEY), before);
});

test("lagrede panelbredder gjenopprettes og tilpasses et smalere vindu", async t => {
  const ui = await load(t, { panels: { left: 260, right: 620 } });
  const workspace = ui.get("workspace");
  assert.equal(workspace.style["--inspector-width"], "620px");
  workspace.clientWidth = 1000; await ui.windowListeners.resize();
  assert.equal(workspace.style["--inspector-width"], "484px");
  assert.equal(workspace.style["--nav-width"], "260px");
});

test("hendelsestekst og valg har tekstfelt som vokser ved skriving og smalere panel", async t => {
  const ui = await load(t); const form = ui.get("node-form");
  const text = "Lang tekst med linjeskift\n".repeat(20);
  for (const label of ["Hendelsestekst", "Tekst på valget"]) {
    const input = ui.findField(form, label);
    assert.equal(input.tagName, "textarea");
    await ui.input(form, label, text);
    assert.equal(input.style.height, `${input.scrollHeight + 2}px`);
    const oldHeight = parseFloat(input.style.height);
    ui.resizeText(input, 200);
    assert.ok(parseFloat(input.style.height) > oldHeight);
    await ui.input(form, label, "Kort tekst");
    assert.ok(parseFloat(input.style.height) < oldHeight);
  }
});

test("klokkeslett kan skjules per hendelse og bevares ved eksport og testspill", async t => {
  const ui = await load(t);
  await ui.input(ui.get("node-form"), "Vis klokkeslett", "false", "change");
  assert.equal(ui.data().nodes[0].showTime, false);
  await ui.get("save-project").click();
  assert.equal(JSON.parse(await ui.downloaded[0].text()).story.nodes[0].showTime, false);
  await ui.get("play").click(); await ui.findButton(ui.get("play-setup"), "Start test").click();
  assert.doesNotMatch(ui.get("play-screen").textContent, /10:00/);
  await ui.get("close-play").click();
  await ui.input(ui.get("node-form"), "Vis klokkeslett", "true", "change");
  assert.equal(Object.hasOwn(ui.data().nodes[0], "showTime"), false);
});

test("testspill bruker Enter for ett valg og viser stats med høyst to desimaler", async t => {
  const data = copyDemo(); data.initialState.stats.energy = 55.123456; data.initialState.score = 1.2000000000000002;
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.get("play").click(); await ui.findButton(ui.get("play-setup"), "Start test").click();
  assert.match(ui.get("play-screen").textContent, /55,12/);
  assert.match(ui.get("play-screen").textContent, /Poeng: 1,2/);
  await ui.findButton(ui.get("play-screen"), `[1] ${demo.nodes[0].choices[0].text}`).click();
  assert.match(ui.get("play-screen").textContent, /\[Enter\]\s+Gjør deg klar til neste fest/);
  assert.equal(document.activeElement, ui.get("preview-command"));
  let prevented = false;
  await ui.get("play-screen").fire("keydown", { key: "Enter", repeat: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.match(ui.get("play-screen").textContent, /Dere leter gjennom/);
  await ui.get("play-screen").fire("keydown", { key: "Enter", preventDefault() {} });
  assert.match(ui.get("play-screen").textContent, /Gruppa setter kursen/);
});

test("samarbeid velger navn, lagrer felles, viser andres markering og bevarer lokalt utkast", async t => {
  let project = { format: 1, layoutVersion: LAYOUT_VERSION, story: copyDemo(), positions: {} };
  project.story.nodes[0].text = "Fra fellesprosjektet";
  let revision = 1;
  const versions = Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1]));
  const calls = [];
  const ui = await load(t, { api: async body => {
    calls.push(body);
    if (body.action === "save") {
      const records = entities(project);
      for (const change of body.changes) { records[change.key] = change.value; versions[change.key]++; }
      project = projectFromEntities(records); revision++;
    }
    return { body: { ok: true, project, revision, versions: { ...versions }, peers: [{ name: "Peter", nodeId: "departure" }] } };
  } });
  await ui.input(ui.get("node-form"), "Hendelsestekst", "Mitt lokale utkast");
  const localDraft = ui.storage.get(DRAFT_KEY);
  await ui.get("collaborate").click();
  await ui.findButton(ui.get("user-options"), "Albin").click();
  assert.equal(ui.get("join-dialog").open, false);
  assert.equal(ui.get("shared-user").textContent, "Albin");
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst").value, "Fra fellesprosjektet");
  assert.equal(ui.storage.get(DRAFT_KEY), localDraft);
  const peerNode = ui.get("graph-world").children.find(item => item.dataset.nodeId === "departure" && item.hasClass("graph-node"));
  assert.match(peerNode.className, /has-peer/); assert.match(peerNode.textContent, /Peter/);
  await ui.input(ui.get("node-form"), "Hendelsestekst", "Min felles endring");
  await ui.tick(750);
  assert.equal(project.story.nodes[0].text, "Min felles endring");
  assert.equal(ui.storage.get(DRAFT_KEY), localDraft);
  const input = ui.findField(ui.get("node-form"), "Hendelsestekst"); input.focus();
  const blocks = ui.get("graph-world").children.filter(item => item.hasClass("graph-node"));
  project.story.nodes[3].text = "En annen blokk ble oppdatert"; versions["node:departure"]++; revision++;
  await ui.tick(4000);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
  assert.deepEqual(ui.get("graph-world").children.filter(item => item.hasClass("graph-node")), blocks);
  assert.equal(document.activeElement, input);
  await ui.get("leave-shared").click();
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst").value, "Mitt lokale utkast");
});

test("aktivitetsprikken følger siste lagring og viser alle fire uten å bygge editoren på nytt", async t => {
  const project = { format: 1, layoutVersion: LAYOUT_VERSION, story: copyDemo(), positions: {} };
  const versions = Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1]));
  const now = Math.floor(Date.now() / 1000);
  let activity = [
    { name: "Albin", lastChangedAt: now - 320, revision: 3, online: true, active: false },
    { name: "Peter", lastChangedAt: now - 320, revision: 4, online: true, active: false },
    { name: "Sondre", lastChangedAt: now - 90000, revision: 2, online: true, active: false },
    { name: "Isak", lastChangedAt: 0, revision: 0, online: false, active: false },
  ];
  const calls = [];
  const ui = await load(t, { api: async body => {
    calls.push(body);
    return { body: { ok: true, ...(body.revision < 0 ? { project, versions } : {}), revision: 4, peers: [], activity } };
  } });
  assert.equal(ui.get("shared-activity").hidden, true);
  await ui.get("collaborate").click(); await ui.findButton(ui.get("user-options"), "Albin").click();
  assert.equal(ui.get("shared-activity").hidden, false);
  assert.equal(ui.get("shared-activity-label").textContent, "Peter · for 5 min siden", "Revisjonen avgjør rekkefølgen ved lagring i samme sekund");
  assert.equal(ui.get("shared-activity-dot").style["--user-color"], USERS.Peter);
  const rows = ui.get("shared-activity-list").children;
  assert.equal(rows.length, 4);
  Object.entries(USERS).forEach(([name, color], index) => {
    assert.equal(rows[index].style["--user-color"], color);
    assert.equal(rows[index].children[0].hasClass("activity-dot"), true);
    assert.ok(rows[index].textContent.includes(name));
  });
  assert.match(rows[2].textContent, /Sondre · for 1 døgn siden/);
  assert.match(rows[3].textContent, /Isak · Ingen registrerte endringer/);
  const input = ui.findField(ui.get("node-form"), "Hendelsestekst");
  input.focus();
  activity = activity.map(user => user.name === "Sondre" ? { ...user, lastChangedAt: now - 30, revision: 5, active: true } : user);
  await ui.tick(4000);
  assert.match(ui.get("shared-activity-label").textContent, /Sondre · for \d+ sek siden/);
  assert.equal(ui.get("shared-activity-dot").style["--user-color"], USERS.Sondre);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
  assert.equal(document.activeElement, input);
  assert.equal(calls.length, 2, "Aktivitetsstatus følger eksisterende polling");
  await ui.tick(25000);
  assert.ok(ui.get("shared-activity-label").textContent.includes("Sondre"), "Sist kjente endring bevares når tilstedeværelse utløper");
  assert.match(ui.get("shared-activity-trigger").title, /Ingen oppdatert aktivitetsstatus/);
  await ui.get("leave-shared").click(); assert.equal(ui.get("shared-activity").hidden, true);
});

test("samarbeidsdrag sender bare den flyttede blokken én gang etter slipp og kan angres", async t => {
  const { story, positions } = largeGraph(150), workers = manualWorkers(), calls = [];
  let project = { format: 1, layoutVersion: LAYOUT_VERSION, story, positions }, revision = 1;
  const versions = Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1]));
  const ui = await load(t, { workerClass: workers.WorkerClass, api: async body => {
    calls.push(body);
    if (body.action === "save") {
      const records = entities(project);
      for (const change of body.changes) { records[change.key] = change.value; versions[change.key]++; }
      project = projectFromEntities(records); revision++;
    }
    return { body: { ok: true, project, revision, versions: { ...versions }, peers: [] } };
  } });
  await ui.get("collaborate").click(); await ui.findButton(ui.get("user-options"), "Albin").click();
  const before = ui.storage.get(DRAFT_KEY), viewport = ui.get("graph-viewport");
  const node = ui.get("graph-world").children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === story.start);
  const field = ui.findField(ui.get("node-form"), "Hendelsestekst"), jobs = workers.requests.length;
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  for (let index = 0; index < 40; index++) { await viewport.fire("pointermove", { clientX: 120 + index, clientY: 130 + index }); ui.frame(); }
  assert.equal(workers.requests.length, jobs);
  assert.equal(calls.filter(call => call.action === "save").length, 0);
  await viewport.fire("pointerup", { type: "pointerup" });
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), field);
  await ui.tick(750);
  const saved = calls.filter(call => call.action === "save");
  assert.equal(saved.length, 1); assert.deepEqual(saved[0].changes.map(change => change.key), ["node:node_0"]);
  assert.deepEqual(project.positions.node_0, { x: 66, y: 66 });
  assert.deepEqual(project.story, story); assert.equal(ui.storage.get(DRAFT_KEY), before);
  await ui.get("undo").click(); await ui.tick(750);
  assert.deepEqual(project.positions, positions); assert.deepEqual(project.story, story);
  await ui.get("leave-shared").click();
});

test("pågående tekstkomposisjon utsetter samarbeidsmottak til teksten er ferdig", async t => {
  const project = { format: 1, layoutVersion: LAYOUT_VERSION, story: copyDemo(), positions: {} }, calls = [];
  const versions = Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1]));
  const ui = await load(t, { api: async body => { calls.push(body.action); return { body: { ok: true, project, revision: 1, versions, peers: [] } }; } });
  await ui.get("collaborate").click(); await ui.findButton(ui.get("user-options"), "Albin").click();
  const input = ui.findField(ui.get("node-form"), "Hendelsestekst");
  await input.fire("compositionstart"); await ui.tick(4000);
  assert.deepEqual(calls, ["poll"]);
  await input.fire("compositionend"); await ui.tick(4000);
  assert.deepEqual(calls, ["poll", "poll"]);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
});

test("samarbeidssvar midt i skriving venter og bevarer det aktive tekstfeltet", async t => {
  const project = { format: 1, layoutVersion: LAYOUT_VERSION, story: copyDemo(), positions: {} };
  const versions = Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1]));
  let requests = 0, release;
  const ui = await load(t, { api: async body => {
    if (body.action === "leave") return { body: { ok: true } };
    if (!requests++) return { body: { ok: true, project, revision: 1, versions, peers: [] } };
    return new Promise(resolve => { release = () => resolve({ body: { ok: true, revision: 2, peers: [{ name: "Peter", nodeId: "departure" }],
      changes: [{ key: "node:departure", version: 2, value: { node: { ...project.story.nodes[3], text: "Peters nyeste tekst" }, position: null } }] } }); });
  } });
  await ui.get("collaborate").click(); await ui.findButton(ui.get("user-options"), "Albin").click();
  const pending = ui.tick(4000), input = ui.findField(ui.get("node-form"), "Hendelsestekst");
  input.focus(); input.value = "Min pågående skriving"; await input.fire("input");
  release(); await pending;
  const other = ui.get("graph-world").children.find(item => item.hasClass("graph-node") && item.dataset.nodeId === "departure");
  assert.doesNotMatch(other.textContent, /Peters nyeste tekst|Peter$/);
  await ui.pause();
  assert.match(other.textContent, /Peters nyeste tekst/); assert.match(other.textContent, /Peter/);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
  assert.equal(document.activeElement, input); assert.equal(input.value, "Min pågående skriving");
});

test("tomt fellesprosjekt opprettes først når brukeren deler utkastet uttrykkelig", async t => {
  let project = null; const calls = [];
  const ui = await load(t, { api: async body => {
    calls.push(body.action);
    if (body.action === "initialize") project = body.project;
    return { body: { ok: true, project, revision: project ? 1 : 0, versions: project ? Object.fromEntries(Object.keys(entities(project)).map(key => [key, 1])) : {}, peers: [] } };
  } });
  await ui.get("collaborate").click(); await ui.findButton(ui.get("user-options"), "Sondre").click();
  assert.equal(ui.get("initialize-shared").hidden, false);
  assert.equal(project, null); assert.deepEqual(calls, ["poll"]);
  await ui.get("share-current").click();
  assert.equal(project.story.title, demo.title); assert.equal(ui.get("shared-user").textContent, "Sondre");
  await ui.get("leave-shared").click();
});

test("en utilgjengelig samarbeidsserver viser feilen og bevarer det lokale utkastet", async t => {
  const ui = await load(t, { api: async () => ({ status: 503, body: { ok: false, error: "Databasen mangler UPDATE-rettighet." } }) });
  const before = ui.storage.get(DRAFT_KEY);
  await ui.get("collaborate").click(); await ui.findButton(ui.get("user-options"), "Isak").click();
  assert.match(ui.get("join-error").textContent, /UPDATE/);
  assert.equal(ui.storage.get(DRAFT_KEY), before);
  assert.equal(ui.get("collaborate").hidden, false);
  assert.equal(ui.get("shared-user").hidden, true);
  await ui.input(ui.get("node-form"), "Tittel", "Fortsatt lokalt");
  assert.equal(ui.data().nodes[0].title, "Fortsatt lokalt");
});
