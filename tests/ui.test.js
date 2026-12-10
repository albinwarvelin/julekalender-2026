import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { demo, copyDemo, inputStory, randomStory, loopStory } from "./helpers.js";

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
    this.style = {};
    this.dataset = {};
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
async function load(t, { story = demo, status = 200, animate = false, desktop = true, preview } = {}) {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element("div")]));
  const saved = { document: globalThis.document, fetch: globalThis.fetch, consoleError: console.error,
    matchMedia: globalThis.matchMedia, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    location: globalThis.location, localStorage: globalThis.localStorage };
  globalThis.location = { search: preview ? `?preview=${preview.id}` : "" };
  globalThis.localStorage = { getItem: key => key === `odag.player-preview.${preview?.id}` ? preview?.record ?? null : null };
  const motion = { matches: !animate, addEventListener(name, listener) { this.change = listener; } };
  globalThis.matchMedia = query => query.includes("prefers-reduced-motion") ? motion : { matches: desktop };
  const timers = new Map();
  let timerId = 0;
  const delays = [];
  globalThis.setTimeout = (callback, delay) => { delays.push(delay); timers.set(++timerId, callback); return timerId; };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.document = {
    scrollingElement: { scrollTop: 600, scrollHeight: 1000, clientHeight: 400 },
    getElementById(id) { assert.ok(elements.has(id), `Mangler element: ${id}`); return elements.get(id); },
    createElement(tag) {
      const node = new Element(tag);
      Object.defineProperty(node, "id", { set(id) { elements.set(id, node); }, get() { return [...elements].find(([, value]) => value === node)?.[0]; } });
      return node;
    },
  };
  const fetches = [];
  globalThis.fetch = async url => {
    fetches.push(url);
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
    for (const name of ["location", "localStorage"]) { if (saved[name] === undefined) delete globalThis[name]; else globalThis[name] = saved[name]; }
  });
  await import(`../public/js/main.js?ui_test=${sequence++}`);
  const get = id => elements.get(id);
  return {
    get,
    motion,
    timers, delays,
    fetches, scroller: document.scrollingElement,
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
  assert.match(ui.get("transcript").textContent, /Den bratte stien/);
  assert.doesNotMatch(ui.get("transcript").textContent, /Seed:|Tilfeldig snarvei/);
  ui.click(1); ui.click(3);
  assert.match(ui.get("transcript").textContent, /Seed: \d+/);
  const row = ui.get("transcript").children.at(-1).children.find(item => item.className === "seed-summary");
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
  assert.doesNotMatch(ui.get("transcript").textContent, /Ekspedisjonsfest/);
  assert.ok(ui.get("transcript").textContent.includes(demo.nodes[0].text));
  assert.match(ui.get("stats").textContent, /55/);
  assert.equal(ui.get("score").textContent, "Poeng: 0");
});

for (const desktop of [true, false]) test(`inndata på ${desktop ? "PC" : "mobil"} krever svar og viser spørsmål etter historieteksten`, async t => {
  const ui = await load(t, { story: inputStory(), desktop });
  assert.equal(ui.get("command-form").hidden, false);
  assert.match(ui.get("transcript").textContent, /Her begynner historien/);
  const input = ui.get("command");
  assert.equal(input.attributes["aria-label"], "Hva heter du?");
  assert.equal(document.activeElement, input);
  ui.submit("   ");
  assert.match(ui.get("input-error").textContent, /Svar på/);
  assert.equal(ui.get("interaction").hidden, false);
  ui.submit("<script>Albin</script>");
  assert.equal(input.attributes["aria-label"], "Hvor gammel er du?");
  assert.equal(ui.get("transcript").children.length, 1, "Første svar gjør ingen overgang");
  ui.submit("ikke tall"); assert.match(ui.get("input-error").textContent, /gyldig tall/);
  assert.equal(input.attributes["aria-label"], "Hvor gammel er du?");
  ui.submit("25,123");
  assert.equal(ui.get("interaction").hidden, true);
  assert.match(ui.get("transcript").textContent, /Hei <script>Albin<\/script>, du er 25,12 år/);
  assert.equal(ui.get("input-error").textContent, "");
  const log = ui.get("transcript").textContent;
  ui.submit("igjen"); assert.equal(ui.get("transcript").textContent, log);
});

test("tastatur spiller hjelperuten til slutt og omstart rydder historikk og stats", async t => {
  const ui = await load(t);
  for (let i = 0; i < 6; i++) ui.submit("1");
  assert.match(ui.get("transcript").textContent, /Du har kommet deg gjennom/);
  assert.equal(ui.get("interaction").hidden, true);
  assert.equal(ui.get("score").textContent, "Poeng: 45");
  assert.equal(ui.get("clock").textContent, "");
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

test("nytt valg bevarer scenen og svaret i loggen og PC beholder fokus i kommandolinjen", async t => {
  const ui = await load(t);
  ui.submit("1");
  assert.equal(ui.get("transcript").children.length, 2);
  assert.doesNotMatch(ui.get("transcript").textContent, /Ekspedisjonsfest/);
  assert.match(ui.get("transcript").textContent, /Dere leter gjennom/);
  assert.ok(ui.get("transcript").children[0].textContent.includes(demo.nodes[0].text));
  assert.ok(ui.get("transcript").children[0].textContent.includes(`> ${demo.nodes[0].choices[0].text}`));
  assert.equal(document.activeElement, ui.get("command"));
});

test("roligere skrivemaskineffekt viser bare tekst frem til valg og kommandolinje er klare", async t => {
  const ui = await load(t, { animate: true });
  const scene = ui.get("transcript").children[0];
  const output = scene.children.find(item => item.className === "scene-text");
  assert.equal(output.textContent.length, 2);
  assert.equal(scene.attributes["aria-busy"], "true");
  assert.equal(ui.get("interaction").hidden, true);
  assert.equal(ui.get("choices").children.length, 0);
  ui.submit("1"); assert.equal(ui.get("transcript").children.length, 1);
  ui.tick();
  assert.equal(output.textContent.length, 4);
  assert.ok(ui.delays.every(delay => delay === 20));
  ui.get("skip-typing").fire("click");
  assert.equal(output.textContent, demo.nodes[0].text);
  assert.equal(scene.attributes["aria-busy"], "false");
  assert.equal(ui.get("interaction").hidden, false);
  assert.equal(ui.get("choices").children.length, 2);
  assert.equal(ui.get("skip-typing").hidden, true);
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.get("score").textContent, "Poeng: 0");
});

test("omstart avbryter gammel animasjon, og redusert bevegelse viser hele teksten", async t => {
  const ui = await load(t, { animate: true, desktop: false });
  assert.equal(document.activeElement, undefined);
  assert.equal(ui.timers.size, 1);
  const late = [...ui.timers.values()][0];
  ui.get("restart").fire("click");
  assert.equal(ui.timers.size, 1);
  late(); assert.equal(ui.timers.size, 1);
  ui.motion.change({ matches: true });
  assert.equal(ui.timers.size, 0);
  const output = ui.get("transcript").children[0].children.find(item => item.className === "scene-text");
  assert.equal(output.textContent, demo.nodes[0].text);
  assert.equal(ui.get("skip-typing").hidden, true);
});

test("animasjonen fullføres automatisk og mobil får fokus på et valg etter hopp over", async t => {
  const ui = await load(t, { animate: true, desktop: false });
  while (ui.timers.size) ui.tick();
  assert.equal(ui.get("skip-typing").hidden, true);
  assert.equal(ui.get("transcript").children[0].children.find(item => item.className === "scene-text").textContent, demo.nodes[0].text);
  ui.click(1);
  ui.get("skip-typing").fire("click");
  assert.equal(document.activeElement, ui.get("choices").children[0].children[0]);
  assert.equal(ui.timers.size, 0);
});

test("klikk spiller sofaveien og sperret nummer avvises med forklaring", async t => {
  const ui = await load(t);
  ui.click(2); ui.click(1); ui.click(1);
  assert.match(ui.get("transcript").textContent, /Du holder retningen/);
  ui.click(1);
  assert.equal(ui.get("choices").children[0].children[0].disabled, true);
  const count = ui.get("transcript").children.length;
  ui.submit("1");
  assert.match(ui.get("input-error").textContent, /Vennen reserverte/);
  assert.equal(ui.get("transcript").children.length, count);
  ui.click(3);
  assert.match(ui.get("transcript").textContent, /Du vinker til de andre/);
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
  assert.match(ui.get("transcript").textContent, /Dere leter gjennom/);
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
  assert.match(ui.get("transcript").textContent, /Du har kommet deg gjennom/);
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
  assert.equal(ui.get("command").placeholder, "");
  assert.match(ui.get("command").attributes["aria-label"], /Trykk Enter/);
  ui.submit("");
  assert.match(ui.get("transcript").textContent, /Gruppa setter kursen/);
  assert.match(ui.get("choices").textContent, /\[1\]/);
  assert.equal(ui.get("input-error").textContent, "");
});

test("Enter-visningen fungerer som klikkbart valg på mobil", async t => {
  const ui = await load(t, { desktop: false });
  ui.click(1);
  assert.match(ui.get("choices").textContent, /\[Enter\]/);
  ui.click(1);
  assert.match(ui.get("transcript").textContent, /Gruppa setter kursen/);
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
  assert.equal(ui.get("clock").hidden, true);
  assert.equal(ui.get("clock").textContent, "");
});

test("faktiske statsendringer samler automatiske overganger og viser totalen etter maksgrensen", async t => {
  const story = copyDemo(); story.start = "departure"; story.initialState.stats.energy = 95;
  story.nodes.find(node => node.id === "departure").choices[0].effects = { stats: { energy: 20 }, score: 0.1 };
  const check = story.nodes.find(node => node.id === "shortcut_check");
  check.effects = { stats: { dignity: -2 }, score: 0.2 };
  check.cases[0].effects = { stats: { dignity: 5 }, score: 3 };
  const ui = await load(t, { story }); ui.click(1);
  const [energy, dignity, points] = ui.get("stats").children;
  assert.equal(energy.children[0].textContent, "Energi: 100"); assert.equal(energy.children[1].textContent, "+5");
  assert.equal(dignity.children[0].textContent, "Verdighet: 53"); assert.equal(dignity.children[1].textContent, "+3");
  assert.equal(points.children[0].textContent, "Poeng: 3,3"); assert.equal(points.children[1].textContent, "+3,3");
  assert.doesNotMatch(ui.get("stats").textContent, /\+20|000000|nå /);
  assert.match(ui.get("stats").textContent, /100/); assert.equal(ui.get("score").textContent, "Poeng: 3,3");
});

test("logg ved gjenbesøk bevarer hver beslutning og har bare kontroller for siste hendelse", async t => {
  const ui = await load(t, { story: loopStory() });
  const first = ui.get("transcript").children[0];
  ui.click(1); ui.click(1);
  assert.equal(ui.get("transcript").children.length, 3);
  assert.equal(ui.get("transcript").children[0], first);
  assert.equal(first.children.filter(item => item.className === "decision").length, 1);
  assert.ok(ui.get("transcript").children.every(scene => !scene.children.some(item => item.tagName === "button" || item.tagName === "input")));
  assert.equal(ui.get("choices").children.length, 2);
  assert.equal(ui.get("score").textContent, "Poeng: 2");
});

test("nye animasjonstegn følger bunnen, men flytter ikke en spiller som har bladd opp", async t => {
  const ui = await load(t, { animate: true });
  ui.scroller.scrollTop = 600; let height = 1000;
  let top = 600;
  Object.defineProperty(ui.scroller, "scrollHeight", { get: () => height });
  Object.defineProperty(ui.scroller, "scrollTop", { get: () => top, set(value) { top = Math.min(value, height - ui.scroller.clientHeight); } });
  // The browser updates layout when the new text is written.
  const output = ui.get("transcript").children[0].children.find(item => item.className === "scene-text");
  let text = output.textContent;
  Object.defineProperty(output, "textContent", { get: () => text, set(value) { text = value; height += 20; } });
  ui.tick(); assert.equal(ui.scroller.scrollTop, 620);
  ui.scroller.scrollTop = 100;
  ui.tick(); assert.equal(ui.scroller.scrollTop, 100);
  assert.doesNotMatch(ui.get("terminal").textContent, /Til siste hendelse/);
});

test("mobil skjuler nummerkommandoen mens historiens skrivefelt fortsatt er tilgjengelig", async t => {
  const ui = await load(t, { desktop: false });
  assert.equal(ui.get("command-form").hidden, true);
  ui.submit("1"); assert.equal(ui.get("transcript").children.length, 1);
  ui.click(1); assert.equal(ui.get("transcript").children.length, 2);
});

test("spørsmål venter til teksten er ferdig og bruker bare ett aktivt felt med én markør", async t => {
  const ui = await load(t, { story: inputStory(), animate: true });
  assert.doesNotMatch(ui.get("transcript").textContent, /Hva heter du/);
  assert.equal(ui.get("command").disabled, true);
  let prevented = false;
  ui.get("terminal").fire("keydown", { key: "Enter", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(ui.get("transcript").children.length, 1);
  assert.match(ui.get("transcript").textContent, /Her begynner historien[\s\S]*Hva heter du/);
  const all = node => node.children.flatMap(child => [child, ...all(child)]);
  assert.equal(all(ui.get("terminal")).filter(node => node.tagName === "input").length, 1);
  assert.equal(all(ui.get("terminal")).filter(node => node.className === "console-prompt").length, 1);
  assert.equal(all(ui.get("terminal")).filter(node => node.className === "block-cursor").length, 1);
  ui.submit("Albin");
  assert.match(ui.get("transcript").textContent, /Hva heter du\?[\s\S]*> Albin[\s\S]*Hvor gammel/);
  assert.equal(ui.get("choices").children.length, 0);
  ui.submit("25");
  assert.equal(ui.get("interaction").hidden, true);
  assert.equal(ui.get("command").disabled, true);
  ui.get("skip-typing").fire("click");
  assert.equal(ui.get("transcript").children.length, 2);
});

test("blokkmarkøren følger innsettingspunkt og vannrett rulling, og IME kan ikke sende et uferdig svar", async t => {
  const ui = await load(t, { story: inputStory() });
  const input = ui.get("command"), surface = ui.get("command-form").children[0].children[1];
  const [, measure, cursor] = surface.children;
  Object.defineProperty(measure, "offsetWidth", { get: () => measure.textContent.length * 8 });
  input.value = "Albin"; input.selectionStart = 2; input.selectionEnd = 2;
  input.fire("select");
  assert.equal(measure.textContent, "Al"); assert.equal(cursor.style.left, "16px");
  assert.equal(surface.dataset.focused, "true"); assert.equal(cursor.hidden, false);
  input.scrollLeft = 8; input.fire("scroll"); assert.equal(cursor.style.left, "8px");
  input.selectionEnd = 4; input.fire("select"); assert.equal(cursor.hidden, true);
  input.selectionStart = input.selectionEnd = 5; input.scrollLeft = 16; input.clientWidth = 30;
  input.fire("keyup"); assert.equal(cursor.style.left, "24px"); assert.equal(cursor.hidden, false);
  input.fire("compositionstart"); assert.equal(surface.dataset.composing, "true"); assert.equal(cursor.hidden, true);
  ui.submit("Albin"); assert.equal(input.attributes["aria-label"], "Hva heter du?");
  input.fire("compositionend"); ui.submit("Albin");
  assert.equal(input.attributes["aria-label"], "Hvor gammel er du?");
  document.activeElement = undefined; input.fire("blur"); assert.equal(surface.dataset.focused, "false");
});

test("start uten spørsmål har klikkbar Fortsett på mobil og trenger ikke en skrivekommando", async t => {
  const story = inputStory(); story.nodes[0].fields = [];
  story.nodes[1].text = "Ferdig";
  const ui = await load(t, { story, desktop: false });
  assert.equal(ui.get("command-form").hidden, true);
  assert.match(ui.get("choices").textContent, /\[Enter\] Fortsett/);
  ui.click(1); assert.equal(ui.get("interaction").hidden, true);
  assert.match(ui.get("transcript").textContent, /> Fortsett[\s\S]*Ferdig/);
});

test("en overgang endrer ikke tidligere utskrift og hopper ikke ned når spilleren har bladd opp", async t => {
  const ui = await load(t, { story: loopStory() });
  ui.click(1);
  const first = ui.get("transcript").children[0], before = first.textContent;
  ui.scroller.scrollTop = 100;
  ui.click(1);
  assert.equal(first.textContent, before); assert.equal(ui.scroller.scrollTop, 100);
  assert.ok(ui.get("transcript").children.every(scene => !scene.scrolled));
});

test("ekte spillvisning laster testkopien lokalt med seed og laster aldri demohistorien", async t => {
  const story = randomStory(); story.nodes.find(node => node.type === "random").probability = 0;
  const ui = await load(t, { preview: { id: "preview_test_1", record: JSON.stringify({ story, seed: 1234, createdAt: Date.now() }) } });
  assert.equal(ui.fetches.length, 0);
  assert.equal(ui.get("clock").textContent, "");
  ui.click(1); ui.click(1); ui.click(3);
  assert.match(ui.get("transcript").textContent, /Seed: 1234/);
  ui.get("restart").fire("click");
  assert.equal(ui.get("transcript").children.length, 1);
});

test("manglende testkopi viser feil og starter ikke demoen i stedet", async t => {
  const ui = await load(t, { preview: { id: "preview_missing" } });
  assert.equal(ui.fetches.length, 0); assert.equal(ui.get("interaction").hidden, true);
  assert.match(ui.get("input-error").textContent, /Testutkastet finnes ikke/);
});
