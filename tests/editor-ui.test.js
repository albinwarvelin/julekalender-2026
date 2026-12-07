import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copyDemo, demo } from "./helpers.js";
import { DRAFT_KEY, LAYOUT_VERSION } from "../public/editor/model.js";
import { entities, projectFromEntities } from "../public/editor/shared-model.js";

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
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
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
async function load(t, { draft, panels, api, failStorage = false, status = 200, confirmResult = true } = {}) {
  const html = readFileSync(new URL("../public/editor/index.html", import.meta.url), "utf8");
  const elements = new Map([...html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(match => {
    const element = new Element(match[1]);
    element.hidden = /\bhidden\b/.test(match[0]); element.disabled = /\bdisabled\b/.test(match[0]);
    return [match[2], element];
  }));
  const names = ["document", "window", "localStorage", "fetch", "confirm", "setTimeout", "clearTimeout", "ResizeObserver"];
  const saved = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const storage = new Map(draft === undefined ? [] : [[DRAFT_KEY, draft]]);
  if (panels) storage.set("odag.editor.panels.v1", JSON.stringify(panels));
  elements.get("workspace").clientWidth = 1440;
  const downloaded = []; const timers = new Map(); let timerId = 0;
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
    createElement: tag => new Element(tag),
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
    const result = parent.all().find(child => child.tagName === "button" && child.text === label);
    assert.ok(result, `Mangler knapp: ${label}`); return result;
  }
  return {
    get, storage, downloaded, windowListeners, findField, findButton, confirmations,
    resizeText(input, width) { input.clientWidth = width; for (const observer of resizeObservers) if (observer.targets.has(input)) observer.callback([{ target: input }]); },
    pointTo(element) { pointTarget = element; },
    async shortcut(key, options = {}) {
      let prevented = false;
      await windowListeners.keydown({ key, target: get("graph-viewport"), preventDefault() { prevented = true; }, ...options });
      return prevented;
    },
    data: () => JSON.parse(storage.get(DRAFT_KEY)).story,
    async input(parent, label, value, event = "input") { const input = findField(parent, label); input.value = value; await input.fire(event); },
    async flush() { while (timers.size) { const [id, timer] = timers.entries().next().value; timers.delete(id); await timer.fn(); } },
    async tick(delay) { const entry = [...timers].find(([, timer]) => timer.delay === delay); assert.ok(entry, `Mangler timer på ${delay} ms`); timers.delete(entry[0]); await entry[1].fn(); },
    async chooseNode(id) {
      const button = get("graph-world").children.find(item => item.hasClass("graph-node") && item.children[2].textContent === id);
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

test("valg kobles om i skjemaet og sperring, hint og effekter beholdes ved eksport", async t => {
  const ui = await load(t);
  await ui.chooseNode("disco_party");
  const boxes = ui.get("node-form").children.filter(child => child.tagName === "fieldset");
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
  await ui.input(form, "Verdi", "60");
  await ui.flush();
  const node = ui.data().nodes[4];
  assert.equal(node.effects.stats.energy, -15);
  assert.equal(node.cases[0].when.value, 60);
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
  assert.match(ui.get("play-screen").textContent, /Et sjeldent tilfelle av riktig retning/);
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
  assert.equal(point.x % 22, 0); assert.equal(point.y % 22, 0);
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
  assert.equal(node.style.left, "154px"); assert.equal(node.style.top, "132px");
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
  assert.equal(first.at(-1), positions.friend_helped.y - 14);
  assert.ok(first.at(-1) > first[1]);
  assert.notEqual(first[0], second[0]);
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
  await world.children.find(item => item.hasClass("connection-input") && item.dataset.nodeId === "end_complete").click();
  assert.deepEqual(ui.data().nodes[4].cases[0], { ...data.nodes[4].cases[0], next: "end_complete" });
  await outputs()[1].click();
  await world.children.find(item => item.hasClass("connection-input") && item.dataset.nodeId === "end_home").click();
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
  assert.match(ui.get("play-screen").textContent, new RegExp(data.nodes[0].title));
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

test("feil i stats åpner innstillinger og markerer feltet som må rettes", async t => {
  const data = copyDemo(); data.stats.energy.min = 101;
  const ui = await load(t, { draft: JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: data, positions: {} }) });
  await ui.get("play").click();
  assert.equal(ui.get("settings-dialog").open, true);
  assert.equal(document.activeElement, ui.findField(ui.get("settings-form"), "Nedre grense"));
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
  await ui.get("play-screen").querySelector("button").click();
  assert.match(ui.get("play-screen").textContent, /\[Enter\] Gjør deg klar til neste fest/);
  assert.equal(document.activeElement.tagName, "button");
  let prevented = false;
  await ui.get("play-screen").fire("keydown", { key: "Enter", repeat: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.match(ui.get("play-screen").textContent, /Leteaksjonen/);
  await ui.get("play-screen").fire("keydown", { key: "Enter", preventDefault() {} });
  assert.match(ui.get("play-screen").textContent, /Veien videre/);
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
  project.story.nodes[3].text = "En annen blokk ble oppdatert"; versions["node:departure"]++; revision++;
  await ui.tick(4000);
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst"), input);
  assert.equal(document.activeElement, input);
  await ui.get("leave-shared").click();
  assert.equal(ui.findField(ui.get("node-form"), "Hendelsestekst").value, "Mitt lokale utkast");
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
