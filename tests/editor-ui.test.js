import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copyDemo, demo } from "./helpers.js";
import { DRAFT_KEY } from "../public/editor/model.js";

// Kjører den faktiske editoren og SVG-adapteren. Dobbelens hendelser bekrefter
// dataflyten, men sier ikke noe om native layout, fokus eller pekerruting.
class Element {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.listeners = {}; this.attributes = {};
    this.style = {}; this.value = ""; this.text = ""; this.disabled = false; this.hidden = false;
    this.scrollLeft = 0; this.scrollTop = 0; this.clientWidth = 600; this.clientHeight = 400;
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(" "); }
  get firstChild() { return this.children[0]; }
  set innerHTML(value) { throw new Error("Tekst skal aldri tolkes som HTML."); }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren(...children) { this.children = []; this.text = ""; this.append(...children); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, listener) { (this.listeners[name] ??= []).push(listener); }
  async fire(name, event = {}) { if (!this.disabled) for (const fn of this.listeners[name] ?? []) await fn(event); }
  click() { return this.fire("click", { detail: 0 }); }
  showModal() { this.open = true; }
  close() { this.open = false; return this.fire("close"); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  setPointerCapture() {}
  closest(selector) { return selector.startsWith(".") && (this.className ?? "").split(" ").includes(selector.slice(1)) ? this : this.parent?.closest(selector); }
  all() { return this.children.flatMap(child => [child, ...child.all()]); }
  querySelector(selector) { return this.all().find(child => child.tagName === selector); }
}

let sequence = 0;
async function load(t, { draft, failStorage = false, status = 200, confirmResult = true } = {}) {
  const html = readFileSync(new URL("../public/editor/index.html", import.meta.url), "utf8");
  const elements = new Map([...html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(match => {
    const element = new Element(match[1]);
    element.hidden = /\bhidden\b/.test(match[0]); element.disabled = /\bdisabled\b/.test(match[0]);
    return [match[2], element];
  }));
  const names = ["document", "window", "localStorage", "fetch", "confirm", "setTimeout", "clearTimeout"];
  const saved = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const storage = new Map(draft === undefined ? [] : [[DRAFT_KEY, draft]]);
  const downloaded = []; const timers = new Map(); let timerId = 0;
  globalThis.document = {
    body: new Element("body"),
    getElementById(id) { assert.ok(elements.has(id), `Mangler ${id}`); return elements.get(id); },
    createElement: tag => new Element(tag), createElementNS: (namespace, tag) => new Element(tag),
  };
  const windowListeners = {};
  globalThis.window = { addEventListener(name, listener) { windowListeners[name] = listener; } };
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) { if (failStorage) throw new Error("Full lagring"); storage.set(key, value); },
  };
  globalThis.fetch = async () => ({ ok: status === 200, text: async () => JSON.stringify(demo) });
  globalThis.confirm = () => confirmResult;
  globalThis.setTimeout = fn => { timers.set(++timerId, fn); return timerId; };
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
    get, storage, downloaded, windowListeners, findField, findButton,
    data: () => JSON.parse(storage.get(DRAFT_KEY)).story,
    async input(parent, label, value, event = "input") { const input = findField(parent, label); input.value = value; await input.fire(event); },
    async flush() { while (timers.size) { const [id, callback] = timers.entries().next().value; timers.delete(id); await callback(); } },
    async chooseNode(id) {
      const button = get("graph-world").children.find(item => item.className?.includes("graph-node") && item.children[2].textContent === id);
      assert.ok(button, `Mangler grafnode ${id}`); await button.click();
    },
  };
}

test("editoren åpner demoen med graf, skjema og automatisk nettleserutkast", async t => {
  const ui = await load(t);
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
  await ui.get("play").click(); assert.match(ui.get("notice").textContent, /Rett feilene/);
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
  await ui.get("backup-draft").click();
  assert.deepEqual(JSON.parse(await ui.downloaded[0].text()).story, demo);
  ui.get("file").files = [{ text: () => ui.downloaded[0].text() }];
  await ui.get("file").fire("change");
  assert.match(ui.get("notice").textContent, /importert/);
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
  const node = world.children.find(item => item.className?.includes("graph-node"));
  await node.fire("pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  await ui.get("graph-viewport").fire("pointermove", { clientX: 170, clientY: 150 });
  await ui.get("graph-viewport").fire("pointerup", { type: "pointerup" });
  const positions = JSON.parse(ui.storage.get(DRAFT_KEY)).positions;
  assert.deepEqual(positions.expedition_party, { x: 115, y: 95 });
  await ui.chooseNode("end_home");
  assert.equal(ui.findField(ui.get("node-form"), "Tittel").value, "Tidlig retrett");
});

test("HTML i tittel og historietekst behandles som tekst", async t => {
  const ui = await load(t);
  await ui.input(ui.get("node-form"), "Tittel", "<img src=x onerror=alert(1)>");
  assert.match(ui.get("graph-world").textContent, /<img src=x/);
  assert.match(ui.data().nodes[0].title, /<img src=x/);
});
