import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { demo, copyDemo, inputStory, randomStory, loopStory, leaderboardStory } from "./helpers.js";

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
  get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
  set innerHTML(value) { throw new Error("Historietekst skal settes med textContent."); }
  append(...children) { this.children.push(...children); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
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
async function load(t, { story = demo, status = 200, animate = false, desktop = true, preview, api } = {}) {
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
  globalThis.fetch = async (url, options) => {
    fetches.push(url);
    if (url.pathname.endsWith("/api/game.php")) {
      if (!api) return { ok: false, json: async () => ({ ok: false, error: "Lokal test uten PHP." }) };
      const result = await api(JSON.parse(options.body));
      return { ok: result.ok !== false, json: async () => ({ ok: true, ...result }) };
    }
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
    finish() { get("terminal").fire("keydown", { key: "Enter", preventDefault() {} }); },
    async flush() { for (let index = 0; index < 50; index++) await Promise.resolve(); },
    boardSubmit(value) {
      const input = get("leaderboard-command"); input.value = value;
      // The native input is inside command-field and command-line, then form.
      const all = node => node.children.flatMap(child => [child, ...all(child)]);
      const form = all(get("terminal")).find(node => node.tagName === "form" && all(node).includes(input));
      form.fire("submit", { preventDefault() {} });
    },
    pointer(type, target, options = {}) {
      get("terminal").fire(type, { pointerType: "touch", pointerId: 1, clientX: 30, clientY: 30, timeStamp: 100, target, ...options });
    },
    clickTarget(target, options = {}) {
      // Route the capture listener before the target, as the browser does.
      let prevented = false, stopped = false;
      const event = { pointerType: "touch", pointerId: 1, detail: 1, timeStamp: 160, target,
        preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; }, ...options };
      get("terminal").fire("click", event);
      if (!stopped && !prevented) target.fire("click", event);
      return { prevented, stopped };
    },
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

test("skriveeffekten tar tid, sted og stats før teksten og åpner deretter valgene", async t => {
  const ui = await load(t, { animate: true });
  const scene = ui.get("transcript").children[0];
  const output = scene.children.find(item => item.className === "scene-text");
  assert.equal(ui.get("clock").textContent, "Kl");
  assert.equal(ui.get("stats").children[0].children[0].textContent, "");
  assert.equal(output.textContent, "");
  assert.equal(scene.attributes["aria-busy"], "true");
  assert.equal(ui.get("interaction").hidden, true);
  assert.ok(ui.get("choices").children.every(item => item.hidden));
  ui.submit("1"); assert.equal(ui.get("transcript").children.length, 1);
  ui.tick();
  assert.equal(ui.get("clock").textContent, "Klok");
  const energy = ui.get("stats").children[0].children[0];
  while (!energy.textContent) ui.tick();
  assert.ok(energy.textContent.length <= 2);
  assert.equal(output.textContent, "");
  while (!output.textContent) ui.tick();
  assert.equal(energy.textContent, "Energi: 55");
  assert.equal(ui.get("score").textContent, "Poeng: 0");
  assert.ok(ui.delays.every(delay => delay === 20));
  ui.finish();
  assert.equal(output.textContent, demo.nodes[0].text);
  assert.equal(scene.attributes["aria-busy"], "false");
  assert.equal(ui.get("interaction").hidden, false);
  assert.equal(ui.get("choices").children.length, 2);
  assert.equal(ui.get("skip-typing"), undefined);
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
  assert.equal(ui.get("skip-typing"), undefined);
});

test("animasjonen fullføres automatisk og Enter fullfører neste melding uten en egen knapp", async t => {
  const ui = await load(t, { animate: true, desktop: false });
  while (ui.timers.size) ui.tick();
  assert.equal(ui.get("skip-typing"), undefined);
  assert.equal(ui.get("transcript").children[0].children.find(item => item.className === "scene-text").textContent, demo.nodes[0].text);
  ui.click(1);
  ui.finish();
  assert.equal(ui.get("choices").children[0].children[0].disabled, false);
  assert.equal(ui.timers.size, 0);
});

test("Enter avbryter både setningspause og pause før valg uten å gjennomføre et valg", async t => {
  const story = copyDemo(); story.nodes[0].text = "Hei. Neste!";
  const ui = await load(t, { story, animate: true });
  const output = ui.get("transcript").children[0].children.find(item => item.className === "scene-text");
  while (output.textContent !== "Hei. ") ui.tick();
  assert.equal(ui.delays.at(-1), 220);
  const late = [...ui.timers.values()][0];
  ui.finish(); late();
  assert.equal(ui.timers.size, 0); assert.equal(ui.get("transcript").children.length, 1);
  assert.equal(ui.get("choices").children[0].children[0].disabled, false);
  assert.equal(ui.get("skip-typing"), undefined);
  assert.doesNotMatch(ui.get("terminal").textContent, /Vis hele teksten/);
  ui.get("restart").fire("click");
  const nextOutput = ui.get("transcript").children[0].children.find(item => item.className === "scene-text");
  while (nextOutput.textContent !== story.nodes[0].text) ui.tick();
  assert.equal(ui.delays.at(-1), 400);
  assert.ok(ui.get("choices").children.every(item => item.hidden));
  ui.finish(); assert.equal(ui.get("transcript").children.length, 1);
  ui.submit("1"); assert.equal(ui.get("transcript").children.length, 2);
});

for (const autoFinish of [false, true]) test(`mobiltapp fullfører uten klikk gjennom til valg${autoFinish ? ", også når utskriften avsluttes mens fingeren er nede" : ""}`, async t => {
  const ui = await load(t, { animate: true, desktop: false });
  const item = ui.get("choices").children[0], button = item.children[0];
  while (item.hidden) ui.tick();
  assert.equal(button.disabled, true);
  ui.pointer("pointerdown", button);
  if (autoFinish) while (ui.timers.size) ui.tick();
  ui.pointer("pointerup", button, { timeStamp: 150 });
  assert.equal(ui.timers.size, 0); assert.equal(button.disabled, false);
  assert.deepEqual(ui.clickTarget(button), { prevented: true, stopped: true });
  assert.equal(ui.get("transcript").children.length, 1);
  ui.pointer("pointerdown", button, { timeStamp: 200 });
  ui.pointer("pointerup", button, { timeStamp: 250 });
  assert.deepEqual(ui.clickTarget(button, { timeStamp: 260 }), { prevented: false, stopped: false });
  assert.equal(ui.get("transcript").children.length, 2);
});

for (const gesture of ["sveip", "avbrutt", "langt trykk", "mus"]) test(`${gesture} fullfører ikke skriveeffekten`, async t => {
  const ui = await load(t, { animate: true, desktop: false });
  const target = ui.get("transcript");
  ui.pointer("pointerdown", target, gesture === "mus" ? { pointerType: "mouse" } : {});
  if (gesture === "sveip") ui.pointer("pointermove", target, { clientY: 80, timeStamp: 120 });
  if (gesture === "avbrutt") ui.pointer("pointercancel", target);
  ui.pointer("pointerup", target, { timeStamp: gesture === "langt trykk" ? 800 : 150 });
  assert.equal(ui.timers.size, 1);
  assert.ok(ui.get("choices").children.every(item => item.hidden));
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
  const output = ui.get("transcript").children[0].children.find(item => item.className === "scene-text");
  while (!output.textContent) ui.tick();
  ui.scroller.scrollTop = 600; let height = 1000;
  let top = 600;
  Object.defineProperty(ui.scroller, "scrollHeight", { get: () => height });
  Object.defineProperty(ui.scroller, "scrollTop", { get: () => top, set(value) { top = Math.min(value, height - ui.scroller.clientHeight); } });
  // The browser updates layout when the new text is written.
  let text = output.textContent;
  Object.defineProperty(output, "textContent", { get: () => text, set(value) { text = value; height += 20; } });
  ui.tick(); assert.equal(ui.scroller.scrollTop, 620);
  ui.scroller.scrollTop = 100;
  ui.tick(); assert.equal(ui.scroller.scrollTop, 100);
  assert.doesNotMatch(ui.get("terminal").textContent, /Til siste hendelse/);
});

test("markerte ord skrives uten syntakstegn og beholder fargen i valg og historikk", async t => {
  const story = copyDemo();
  story.variables = { name: { type: "text", label: "Navn" } };
  const literal = "<b>##Sara @score</b>";
  story.initialState.variables = { name: literal };
  story.nodes[0].text = "Hei ##Marie ##Kvårme og ##@name!";
  story.nodes[0].location = "##Lia";
  story.nodes[0].choices[0].text = "Følg ##Marie";
  story.nodes[0].choices[0].hint = "Snakk med ##Marie";
  const ui = await load(t, { story, animate: true });
  const scene = ui.get("transcript").children[0];
  const output = scene.children.find(item => item.className === "scene-text");
  const content = node => node.text + node.children.map(content).join("");
  const highlights = node => node.children.filter(child => child.className === "console-highlight");
  while (ui.timers.size) {
    assert.ok(!content(output).includes("##Sara") || content(output).includes("<b>##Sara"));
    assert.doesNotMatch(content(output), /##Marie|##Kvårme|##@name/);
    ui.tick();
  }
  assert.equal(content(output), `Hei Marie Kvårme og ${literal}!`);
  assert.deepEqual(highlights(output).map(content), ["Marie", "Kvårme", literal]);
  const button = ui.get("choices").children[0].children[0];
  assert.equal(content(button), "[1] Følg Marie");
  assert.equal(highlights(button.children[1])[0].textContent, "Marie");
  assert.equal(content(ui.get("choices").children[0].children[1]), "Hint: Snakk med Marie");
  ui.click(1);
  const decision = scene.children.find(item => item.className === "decision");
  assert.equal(content(decision), "> Følg Marie");
  assert.equal(highlights(decision)[0].textContent, "Marie");
  assert.equal(content(output), `Hei Marie Kvårme og ${literal}!`);
  assert.equal(ui.get("transcript").children[0].children.some(item => item.className === "scene-divider"), false);
  const divider = ui.get("transcript").children[1].children.find(item => item.className === "scene-divider");
  assert.match(divider.textContent, /^-+$/); assert.equal(divider.attributes["aria-hidden"], "true");
});

test("negative og positive endringer beholder fortegn og skrives etter totalene", async t => {
  const story = copyDemo();
  story.nodes[0].choices[0].effects = { stats: { energy: -10, dignity: 5 }, score: -2 };
  const ui = await load(t, { story, animate: true });
  ui.finish(); ui.click(1);
  const [energy, dignity, points] = ui.get("stats").children;
  assert.equal(energy.children[0].textContent, ""); assert.equal(energy.children[1].textContent, "");
  while (!energy.children[1].textContent) ui.tick();
  assert.equal(points.children[0].textContent, "Poeng: −2");
  ui.finish();
  assert.equal(energy.children[1].textContent, "−10"); assert.equal(energy.children[1].className, "stat-delta negative");
  assert.equal(dignity.children[1].textContent, "+5"); assert.equal(dignity.children[1].className, "stat-delta");
  assert.equal(points.children[1].textContent, "−2"); assert.equal(points.children[1].className, "stat-delta negative");
});

for (const desktop of [true, false]) test(`valg og hint skrives i leserekkefølge på ${desktop ? "PC" : "mobil"} og ett Enter fullfører uten å velge`, async t => {
  const story = copyDemo();
  story.nodes[0].text = "Velg en vei.";
  story.nodes[0].choices[0].text = "Følg ##Marie.\nDette er neste linje i valget.";
  story.nodes[0].choices[0].hint = "Verdigheten kan øke.";
  const ui = await load(t, { story, animate: true, desktop });
  const [first, second] = ui.get("choices").children;
  const [button, hint] = first.children;
  const [marker, text] = button.children;
  const [label, hintText] = hint.children;
  assert.equal(first.hidden, true); assert.equal(second.hidden, true);
  assert.equal(marker.textContent, ""); assert.equal(text.textContent, "");
  while (first.hidden) ui.tick();
  assert.ok(marker.textContent.length > 0 && marker.textContent.length <= 2);
  assert.equal(ui.get("interaction").hidden, false);
  assert.equal(button.disabled, true); assert.equal(ui.get("command-form").hidden, true);
  assert.equal(hint.hidden, true); assert.equal(second.hidden, true);
  ui.click(1); ui.submit("1");
  assert.equal(ui.get("transcript").children.length, 1);
  while (hint.hidden) ui.tick();
  assert.equal(marker.textContent, "[1] ");
  assert.equal(text.textContent, "Følg Marie.\nDette er neste linje i valget.");
  assert.equal(text.children.find(child => child.className === "console-highlight").textContent, "Marie");
  assert.ok(label.textContent.length > 0 && label.textContent.length <= 2);
  assert.equal(second.hidden, true);
  while (!hintText.textContent) ui.tick();
  assert.equal(label.textContent, "Hint: "); assert.ok(hintText.textContent.length <= 2);
  assert.equal(button.disabled, true);
  let prevented = false;
  ui.get("terminal").fire("keydown", { key: "Enter", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(ui.get("transcript").children.length, 1);
  assert.equal(button.disabled, false); assert.equal(second.hidden, false);
  assert.equal(hint.textContent, "Hint: Verdigheten kan øke.");
  assert.equal(button.attributes["aria-describedby"], hint.id);
  assert.equal(ui.get("command-form").hidden, !desktop);
  assert.equal(ui.timers.size, 0);
  ui.click(1); assert.equal(ui.get("transcript").children.length, 2);
});

test("sperreforklaringer skilles fra hint og valget forblir sperret etter utskrift", async t => {
  const story = copyDemo(); story.start = "disco_party";
  const scene = story.nodes.find(node => node.id === story.start);
  scene.choices[0].unavailable.reason = "##Stopp: du mangler flagget.";
  scene.choices[0].hint = "Dette hintet skal ikke vises ved sperring.";
  const ui = await load(t, { story, animate: true });
  ui.finish();
  const [button, note] = ui.get("choices").children[0].children;
  assert.equal(button.disabled, true);
  assert.equal(note.textContent, "Utilgjengelig: Stopp: du mangler flagget.");
  assert.doesNotMatch(ui.get("choices").textContent, /Dette hintet/);
  ui.submit("1"); assert.match(ui.get("input-error").textContent, /Stopp: du mangler flagget/);
  assert.equal(ui.get("transcript").children.length, 1);
});

test("start uten spørsmål skriver Enter-valget før det kan brukes", async t => {
  const story = inputStory(); story.nodes[0].fields = []; story.nodes[1].text = "Ferdig.";
  const ui = await load(t, { story, animate: true });
  const item = ui.get("choices").children[0], button = item.children[0];
  assert.equal(item.hidden, true);
  while (item.hidden) ui.tick();
  assert.equal(button.disabled, true); ui.click(1);
  assert.equal(ui.get("transcript").children.length, 1);
  ui.finish();
  assert.equal(button.textContent, "[Enter] Fortsett"); assert.equal(button.disabled, false);
  ui.submit(""); assert.equal(ui.get("transcript").children.length, 2);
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
  assert.equal(ui.get("command").disabled, true);
  ui.submit("25"); assert.equal(ui.get("transcript").children.length, 1);
  while (ui.timers.size) ui.tick();
  assert.match(ui.get("transcript").textContent, /Hva heter du\?[\s\S]*> Albin[\s\S]*Hvor gammel/);
  assert.equal(ui.get("choices").children.length, 0);
  ui.submit("25");
  assert.equal(ui.get("interaction").hidden, true);
  assert.equal(ui.get("command").disabled, true);
  ui.finish();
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

function leaderboardMock(story, { showOnStart = false, failFirstSave = false, deferredSave } = {}) {
  const calls = []; let rounds = 0, failures = 0;
  let own = { id: "own", name: "Albin 1", rank: 4, score: 10.3, roundNumber: 1 };
  const others = [500, 300, 20].map((score, index) => ({ id: `run_${index}`, name: `Spiller ${index + 1}`, rank: index + 1, score, roundNumber: 1 }));
  return { calls, async api(input) {
    calls.push(structuredClone(input));
    if (input.action === "start") return { enabled: true, runId: `round_${++rounds}`, token: "private_token", seed: 42, story, showLeaderboardOnStart: showOnStart };
    if (input.action === "finish") {
      if (deferredSave) return deferredSave;
      if (failFirstSave && failures++ === 0) return { ok: false, error: "Midlertidig nettbrudd." };
      return { entry: own };
    }
    if (input.action === "list") return { entries: input.limit === 3 ? others : [...others, own] };
    if (input.action === "route") return { titles: ["Navn", "Velg", "En god dag"] };
    if (input.action === "surname") { own = { ...own, name: "Albin Hansen 1" }; return { entry: own }; }
    throw new Error(`Uventet API-handling: ${input.action}`);
  } };
}
const descendants = node => node.children.flatMap(child => [child, ...descendants(child)]);
function boardElements(ui) {
  const panel = descendants(ui.get("terminal")).find(node => node.className === "leaderboard-panel");
  return { panel, button: label => {
    const button = descendants(panel).find(node => node.tagName === "button" && node.textContent === label);
    assert.ok(button, `Mangler topplisteknapp: ${label}`); return button;
  } };
}
function finishLeaderboardStory(ui, animate = false) {
  if (animate) ui.finish();
  ui.submit("alBIN"); if (animate) ui.finish();
  ui.submit("25"); if (animate) ui.finish();
  ui.submit("PRIVATE_STATISTICS_ONLY"); if (animate) ui.finish();
  ui.click(1);
}

for (const desktop of [true, false]) test(`toppliste på ${desktop ? "PC" : "mobil"}: automatisk lagring, spoilerbekreftelse, full liste og etternavn`, async t => {
  const story = leaderboardStory(), mock = leaderboardMock(story);
  const ui = await load(t, { story, animate: true, desktop, api: mock.api });
  const { panel, button } = boardElements(ui);
  assert.equal(panel.hidden, true);
  assert.ok(descendants(ui.get("terminal")).filter(node => node.textContent === "[ Toppliste ]").every(node => node.hidden));
  finishLeaderboardStory(ui, true);
  assert.equal(mock.calls.filter(call => call.action === "finish").length, 1, "Lagring starter før sluttteksten er ferdig");
  assert.equal(panel.hidden, true);
  const save = mock.calls.find(call => call.action === "finish");
  assert.deepEqual(Object.keys(save).sort(), ["action", "history", "runId", "token"]);
  assert.equal(save.history[0].values.secret, "PRIVATE_STATISTICS_ONLY");
  ui.finish(); await ui.flush();
  assert.equal(panel.hidden, false); assert.match(panel.textContent, /Topp 3/);
  assert.match(panel.textContent, /Lagret som Albin 1: 10,3 poeng/);
  assert.doesNotMatch(panel.textContent, /PRIVATE_STATISTICS_ONLY|private_token/);
  assert.equal(ui.get("command-form").hidden, true);
  if (desktop) ui.boardSubmit("toppliste"); else button("[ Toppliste ]").fire("click");
  await ui.flush();
  assert.equal(mock.calls.filter(call => call.action === "list").at(-1).limit, null);
  if (desktop) ui.boardSubmit("4"); else button("[4] Albin 1 · 10,3 poeng").fire("click");
  assert.match(panel.textContent, /Spoilervarsel/);
  assert.equal(mock.calls.filter(call => call.action === "route").length, 0);
  if (desktop) ui.boardSubmit("nei"); else button("[ Nei, tilbake ]").fire("click");
  assert.doesNotMatch(panel.textContent, /Spoilervarsel/);
  button("[4] Albin 1 · 10,3 poeng").fire("click");
  if (desktop) ui.boardSubmit("ja"); else button("[ Ja, vis ruten ]").fire("click");
  await ui.flush();
  assert.deepEqual(mock.calls.find(call => call.action === "route"), { action: "route", id: "own", confirmSpoilers: true });
  assert.match(panel.textContent, /1\. Navn2\. Velg3\. En god dag/);
  button("[ Tilbake til topplisten ]").fire("click"); await ui.flush();
  button("[ Legg til etternavn ]").fire("click");
  assert.match(panel.textContent, /Etternavn/); assert.equal(ui.get("leaderboard-command").disabled, false);
  ui.boardSubmit("hANSEN"); await ui.flush();
  assert.match(panel.textContent, /Lagret som Albin Hansen 1/);
  assert.equal(mock.calls.find(call => call.action === "surname").runId, save.runId);
  button("[ Spill på nytt ]").fire("click"); await ui.flush();
  assert.equal(panel.hidden, true); assert.equal(mock.calls.filter(call => call.action === "start").length, 2);
  assert.equal(ui.get("transcript").children.length, 1);
});

test("innstillingsflagget åpner topplisten før avslutning og returnerer til samme spørsmål", async t => {
  const story = leaderboardStory(), mock = leaderboardMock(story, { showOnStart: true });
  const ui = await load(t, { story, api: mock.api });
  const headerButton = descendants(ui.get("terminal")).find(node => node.tagName === "button" && node.textContent === "[ Toppliste ]");
  assert.equal(headerButton.hidden, false); headerButton.fire("click"); await ui.flush();
  const { panel, button } = boardElements(ui); assert.equal(panel.hidden, false); assert.equal(ui.get("command-form").hidden, true);
  button("[ Tilbake til spillet ]").fire("click");
  assert.equal(panel.hidden, true); assert.equal(ui.get("command").attributes["aria-label"], "Fornavn?");
  assert.equal(ui.get("command-form").hidden, false); assert.equal(mock.calls.some(call => call.action === "finish"), false);
});

test("lagringsfeil kan prøves igjen med samme runde og uten å spille på nytt", async t => {
  const story = leaderboardStory(), mock = leaderboardMock(story, { failFirstSave: true });
  const ui = await load(t, { story, api: mock.api }); finishLeaderboardStory(ui); await ui.flush();
  const { panel, button } = boardElements(ui); assert.match(panel.textContent, /Midlertidig nettbrudd/);
  button("[ Prøv igjen ]").fire("click"); await ui.flush();
  const saves = mock.calls.filter(call => call.action === "finish"); assert.equal(saves.length, 2); assert.deepEqual(saves[0], saves[1]);
  assert.match(panel.textContent, /Lagret som Albin 1/);
});

test("et sent lagringssvar fra forrige runde kan ikke åpne topplisten i den nye", async t => {
  const story = leaderboardStory(); let release;
  const mock = leaderboardMock(story, { deferredSave: new Promise(resolve => { release = resolve; }) });
  const ui = await load(t, { story, api: mock.api }); finishLeaderboardStory(ui);
  ui.get("restart").fire("click"); await ui.flush();
  release({ entry: { id: "old", name: "Gammel 1", score: 10, rank: 1 } }); await ui.flush();
  assert.equal(boardElements(ui).panel.hidden, true); assert.doesNotMatch(ui.get("terminal").textContent, /Gammel 1/);
  assert.equal(mock.calls.some(call => call.action === "list"), false);
});

test("manglende testkopi viser feil og starter ikke demoen i stedet", async t => {
  const ui = await load(t, { preview: { id: "preview_missing" } });
  assert.equal(ui.fetches.length, 0); assert.equal(ui.get("interaction").hidden, true);
  assert.match(ui.get("input-error").textContent, /Testutkastet finnes ikke/);
});
