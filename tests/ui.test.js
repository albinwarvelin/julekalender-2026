import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { demo, copyDemo, inputStory, randomStory } from "./helpers.js";

// Minimal DOM-dobbel for å kjøre den faktiske adapteren uten en nettlesertjeneste.
// Denne sjekker hendelser og tekst, ikke layout, native fokus eller mobilvisning.
class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.text = "";
    this.attributes = {};
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(" "); }
  set innerHTML(value) { throw new Error("Historietekst skal settes med textContent."); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = [...children]; this.text = ""; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  fire(name, event = {}) { if (!this.disabled) return this.listeners[name]?.(event); }
  scrollIntoView() { this.scrolled = true; }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { document.activeElement = this; }
  querySelector(selector) {
    const all = element => element.children.flatMap(child => [child, ...all(child)]);
    return all(this).find(item => item.tagName === (selector.startsWith("input") ? "input" : "button") && !item.disabled);
  }
}

let sequence = 0;
async function load(t, { story = demo, status = 200, animate = false, desktop = true } = {}) {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element("div")]));
  elements.get("restart").hidden = true;
  const saved = { document: globalThis.document, fetch: globalThis.fetch, consoleError: console.error,
    matchMedia: globalThis.matchMedia, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const motion = { matches: !animate, addEventListener(name, listener) { this.change = listener; } };
  globalThis.matchMedia = query => query.includes("prefers-reduced-motion") ? motion : { matches: desktop };
  const timers = new Map();
  let timerId = 0;
  globalThis.setTimeout = callback => { timers.set(++timerId, callback); return timerId; };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.document = {
    getElementById(id) { assert.ok(elements.has(id), `Mangler element: ${id}`); return elements.get(id); },
    createElement(tag) { return new Element(tag); },
  };
  globalThis.fetch = async url => {
    assert.ok(url.pathname.endsWith("/public/story/demo.json"));
    return { ok: status === 200, json: async () => structuredClone(story) };
  };
  console.error = () => {};
  t.after(() => {
    if (saved.document === undefined) delete globalThis.document; else globalThis.document = saved.document;
    globalThis.fetch = saved.fetch;
    console.error = saved.consoleError;
    if (saved.matchMedia === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = saved.matchMedia;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  });
  await import(`../public/js/main.js?ui_test=${sequence++}`);
  const get = id => elements.get(id);
  return {
    get,
    motion,
    timers,
    tick() { const [id, callback] = timers.entries().next().value; timers.delete(id); callback(); },
    click(number) { get("choices").children[number - 1].children[0].fire("click"); },
    submit(value) {
      get("command").value = value;
      let prevented = false;
      get("command-form").fire("submit", { preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
    },
  };
}

for (const desktop of [true, false]) test(`skjult trekning og frivillig prosentvisning på ${desktop ? "PC" : "mobil"}, seed først ved avslutning`, async t => {
  const story = randomStory(); story.nodes.find(node => node.type === "random").probability = 0;
  const risk = story.nodes.find(node => node.id === "departure").choices[0]; risk.showProbability = true;
  const ui = await load(t, { story, desktop });
  assert.match(ui.get("choices").textContent, /0 % sannsynlighet for suksess/);
  assert.doesNotMatch(ui.get("transcript").textContent, /Seed:|Tilfeldig snarvei/);
  ui.click(1);
  assert.match(ui.get("transcript").textContent, /Dagens første bom/);
  assert.doesNotMatch(ui.get("transcript").textContent, /Seed:|Tilfeldig snarvei/);
  ui.click(1); ui.click(3);
  assert.match(ui.get("transcript").textContent, /Seed: \d+/);
  const row = ui.get("transcript").children[0].children.find(item => item.className === "seed-summary");
  const seed = row.children[0].textContent.replace("Seed: ", "");
  let copied;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { async writeText(value) { copied = value; } } } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator; });
  await row.children[1].fire("click"); assert.equal(copied, seed); assert.equal(row.children[2].textContent, "Seed kopiert.");
  globalThis.navigator.clipboard.writeText = async () => { throw new Error("Avvist"); };
  await row.children[1].fire("click"); assert.match(row.children[2].textContent, /Marker seed/);
  ui.get("restart").fire("click");
  assert.doesNotMatch(ui.get("transcript").textContent, /Seed:/);
});

test("terminalen laster første scene, stats og klikkbare valg", async t => {
  const ui = await load(t);
  assert.equal(ui.get("loading").hidden, true);
  assert.equal(ui.get("interaction").hidden, false);
  assert.equal(ui.get("choices").children.length, 2);
  assert.match(ui.get("transcript").textContent, /Ekspedisjonsfest/);
  assert.match(ui.get("stats").textContent, /55/);
  assert.equal(ui.get("score").textContent, "Poeng: 0");
});

for (const desktop of [true, false]) test(`inndata på ${desktop ? "PC" : "mobil"} krever svar og viser spørsmål etter historieteksten`, async t => {
  const ui = await load(t, { story: inputStory(), desktop });
  assert.equal(ui.get("command-form").hidden, true);
  assert.match(ui.get("transcript").textContent, /Her begynner historien/);
  const form = ui.get("choices").children[0].children[0];
  assert.match(form.textContent, /Hva heter du/);
  const first = form.children[0].children[1], second = form.children[1].children[1];
  assert.equal(document.activeElement, first);
  first.value = "   "; second.value = "20"; form.fire("submit", { preventDefault() {} });
  assert.match(ui.get("input-error").textContent, /Svar på/);
  assert.equal(ui.get("interaction").hidden, false);
  first.value = "<script>Albin</script>"; second.value = "25,123";
  form.fire("submit", { preventDefault() {} });
  assert.equal(ui.get("interaction").hidden, true);
  assert.match(ui.get("transcript").textContent, /Hei <script>Albin<\/script>, du er 25,12 år/);
  assert.equal(ui.get("input-error").textContent, "");
  form.fire("submit", { preventDefault() {} });
  assert.match(ui.get("input-error").textContent, /tidligere visning/);
});

test("tastatur spiller hjelperuten til slutt og omstart rydder historikk og stats", async t => {
  const ui = await load(t);
  for (let i = 0; i < 6; i++) ui.submit("1");
  assert.match(ui.get("transcript").textContent, /Fortsatt med!/);
  assert.equal(ui.get("interaction").hidden, true);
  assert.equal(ui.get("score").textContent, "Poeng: 45");
  assert.equal(ui.get("clock").textContent, "Klokken 12:00");
  assert.equal(ui.get("command").value, "");
  assert.equal(document.activeElement, ui.get("restart"));
  const count = ui.get("transcript").children.length;
  ui.submit("1");
  assert.equal(ui.get("transcript").children.length, count);
  ui.get("restart").fire("click");
  assert.equal(ui.get("transcript").children.length, 1);
  assert.equal(ui.get("interaction").hidden, false);
  assert.equal(ui.get("score").textContent, "Poeng: 0");
  assert.equal(ui.get("clock").textContent, "Klokken 10:00");
  assert.match(ui.get("stats").textContent, /55/);
});

test("nytt valg erstatter scenen og PC beholder fokus i kommandolinjen", async t => {
  const ui = await load(t);
  ui.submit("1");
  assert.equal(ui.get("transcript").children.length, 1);
  assert.doesNotMatch(ui.get("transcript").textContent, /Ekspedisjonsfest/);
  assert.match(ui.get("transcript").textContent, /Leteaksjonen/);
  assert.equal(document.activeElement, ui.get("command"));
});

test("rask skrivemaskineffekt kan hoppes over uten å ta et valg", async t => {
  const ui = await load(t, { animate: true });
  const scene = ui.get("transcript").children[0];
  const [source, output] = scene.children[2].children;
  assert.equal(source.textContent, demo.nodes[0].text);
  assert.equal(output.attributes["aria-hidden"], "true");
  assert.equal(output.textContent.length, 4);
  ui.tick();
  assert.equal(output.textContent.length, 8);
  ui.get("skip-typing").fire("click");
  assert.equal(output.textContent, source.textContent);
  assert.equal(ui.get("skip-typing").hidden, true);
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.get("score").textContent, "Poeng: 0");
});

test("valg og omstart avbryter gammel animasjon, og redusert bevegelse viser hele teksten", async t => {
  const ui = await load(t, { animate: true, desktop: false });
  assert.equal(document.activeElement, undefined);
  ui.click(1);
  assert.equal(ui.timers.size, 1);
  ui.get("restart").fire("click");
  assert.equal(ui.timers.size, 1);
  ui.motion.change({ matches: true });
  assert.equal(ui.timers.size, 0);
  const output = ui.get("transcript").children[0].children[2].children[1];
  assert.equal(output.textContent, demo.nodes[0].text);
  assert.equal(ui.get("skip-typing").hidden, true);
});

test("animasjonen fullføres automatisk og mobil får fokus på et valg etter hopp over", async t => {
  const ui = await load(t, { animate: true, desktop: false });
  while (ui.timers.size) ui.tick();
  assert.equal(ui.get("skip-typing").hidden, true);
  assert.equal(ui.get("transcript").children[0].children[2].children[1].textContent, demo.nodes[0].text);
  ui.click(1);
  ui.get("skip-typing").fire("click");
  assert.equal(document.activeElement, ui.get("choices").children[0].children[0]);
  assert.equal(ui.timers.size, 0);
});

test("klikk spiller sofaveien og sperret nummer avvises med forklaring", async t => {
  const ui = await load(t);
  ui.click(2); ui.click(1); ui.click(1);
  assert.match(ui.get("transcript").textContent, /Et sjeldent tilfelle av riktig retning/);
  ui.click(1);
  assert.equal(ui.get("choices").children[0].children[0].disabled, true);
  const count = ui.get("transcript").children.length;
  ui.submit("1");
  assert.match(ui.get("input-error").textContent, /Vennen reserverte/);
  assert.equal(ui.get("transcript").children.length, count);
  ui.click(3);
  assert.match(ui.get("transcript").textContent, /Tidlig retrett/);
  assert.equal(ui.get("input-error").textContent, "");
  assert.equal(ui.get("interaction").hidden, true);
});

test("ugyldige nummer lager ingen overganger eller historikk", async t => {
  const ui = await load(t);
  for (const value of ["", "abc", "0", "999", "1.0", "-1"]) {
    ui.submit(value);
    assert.match(ui.get("input-error").textContent, /Skriv nummeret/);
    assert.equal(ui.get("transcript").children.length, 1);
  }
  ui.submit(" 1 ");
  assert.equal(ui.get("input-error").textContent, "");
  assert.match(ui.get("transcript").textContent, /Leteaksjonen/);
});

test("et gammelt knappetrykk gjennomfører ikke valget på nytt", async t => {
  const ui = await load(t);
  const oldButton = ui.get("choices").children[0].children[0];
  oldButton.fire("click");
  const count = ui.get("transcript").children.length;
  oldButton.fire("click");
  assert.equal(ui.get("transcript").children.length, count);
  assert.match(ui.get("input-error").textContent, /tidligere visning/);
  assert.equal(ui.get("score").textContent, "Poeng: 15");
});

test("skjulte valg er utelatt og tastaturnummer følger de synlige valgene", async t => {
  const story = copyDemo(); story.nodes.find(node => node.id === "disco_party").choices[0].unavailable.mode = "hide";
  const ui = await load(t, { story });
  ui.click(2); ui.click(1); ui.click(2); ui.click(1);
  assert.equal(ui.get("choices").children.length, 2);
  assert.match(ui.get("choices").children[0].textContent, /\[1\] Hei/);
  ui.submit("1");
  assert.match(ui.get("transcript").textContent, /Fortsatt med!/);
});

test("nettverksfeil gir feilmelding uten aktive spillkontroller", async t => {
  const ui = await load(t, { status: 404 });
  assert.match(ui.get("input-error").textContent, /Kunne ikke starte/);
  assert.equal(ui.get("interaction").hidden, true);
  assert.equal(ui.get("loading").hidden, true);
  assert.equal(ui.get("restart").hidden, true);
});

test("ugyldig historie gir feilmelding uten aktive spillkontroller", async t => {
  const story = copyDemo(); story.nodes[0].choices[0].next = "missing";
  const ui = await load(t, { story });
  assert.match(ui.get("input-error").textContent, /Kunne ikke starte/);
  assert.equal(ui.get("interaction").hidden, true);
});

test("historietekst tolkes ikke som HTML", async t => {
  const story = copyDemo(); story.nodes[0].text = '<img src=x onerror="alert(1)">';
  const ui = await load(t, { story });
  assert.ok(ui.get("transcript").textContent.includes(story.nodes[0].text));
});

test("holdt Enter-tast hindrer repeterte innsendinger", async t => {
  const ui = await load(t);
  let prevented = false;
  ui.get("command").fire("keydown", { key: "Enter", repeat: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
});

test("ett synlig valg bruker Enter uten nummer og går videre med tom kommandolinje", async t => {
  const ui = await load(t);
  ui.submit("1");
  assert.match(ui.get("choices").textContent, /\[Enter\] Gjør deg klar til neste fest/);
  assert.doesNotMatch(ui.get("choices").textContent, /\[1\]/);
  assert.match(ui.get("command").placeholder, /Trykk Enter/);
  ui.submit("");
  assert.match(ui.get("transcript").textContent, /Veien videre/);
  assert.match(ui.get("choices").textContent, /\[1\]/);
  assert.equal(ui.get("input-error").textContent, "");
});

test("Enter-visningen fungerer som klikkbart valg på mobil", async t => {
  const ui = await load(t, { desktop: false });
  ui.click(1);
  assert.match(ui.get("choices").textContent, /\[Enter\]/);
  ui.click(1);
  assert.match(ui.get("transcript").textContent, /Veien videre/);
});

test("skjult tid og avrundede tall vises riktig i spillet", async t => {
  const story = copyDemo(); story.nodes[0].showTime = false;
  story.initialState.stats.energy = 1.2000000000000002; story.initialState.score = 3.1456;
  const ui = await load(t, { story });
  assert.equal(ui.get("clock").hidden, true);
  assert.doesNotMatch(ui.get("transcript").textContent, /10:00/);
  assert.match(ui.get("stats").textContent, /1,2/);
  assert.doesNotMatch(ui.get("stats").textContent, /000000/);
  assert.equal(ui.get("score").textContent, "Poeng: 3,15");
  ui.submit("1");
  assert.equal(ui.get("clock").hidden, false);
  assert.equal(ui.get("clock").textContent, "Klokken 10:00");
});
