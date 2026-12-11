import test from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../public/js/engine.js";
import { demo, copyDemo, choose, playHistory, reachDisco, loopStory } from "./helpers.js";

test("starttilstanden bruker historiedata og første hendelses tid og sted", () => {
  const game = createGame(demo, { seed: 123 });
  assert.deepEqual(game.getState(), {
    storyId: "odag_demo", storyVersion: 1, nodeId: "expedition_party", status: "playing",
    time: "10:00", location: "Første leilighet på Moholt", ...demo.initialState, variables: {}, seed: 123, randomState: 123, randomDraws: 0, history: [],
  });
  assert.deepEqual(game.getView().stats.map(item => [item.id, item.value]), [["energy", 55], ["dignity", 50]]);
});

test("hele hjelperuten gir riktig flagg, mislykket snarvei og sluttresultat", () => {
  const game = reachDisco(createGame(demo));
  assert.equal(game.getState().time, "12:00");
  assert.equal(game.getState().location, "Neste leilighet på Moholt");
  assert.equal(game.getState().flags.helped_friend, true);
  assert.equal(game.getView().choices[0].enabled, true);
  choose(game, "join_friend_team"); choose(game, "continue");
  assert.deepEqual(game.getState().stats, { energy: 25, dignity: 40 });
  assert.equal(game.getState().score, 45);
  assert.equal(game.getState().status, "ended");
  assert.equal(game.getView().endingId, "end_complete");
  assert.deepEqual(game.getView().choices, []);
});

test("sofapausen gir vellykket snarvei og lagvalget forblir sperret", () => {
  const game = createGame(demo);
  choose(game, "take_break"); choose(game, "continue"); choose(game, "try_shortcut");
  assert.equal(game.getState().nodeId, "shortcut_success");
  assert.deepEqual(game.getState().stats, { energy: 55, dignity: 50 });
  choose(game, "continue");
  const locked = game.getView().choices.find(choice => choice.id === "join_friend_team");
  assert.equal(locked.enabled, false);
  assert.ok(locked.disabledReason);
  const before = game.getState();
  assert.throws(() => choose(game, "join_friend_team"), { code: "choice-unavailable" });
  assert.deepEqual(game.getState(), before);
});

for (const [energy, result, remaining] of [[59, "shortcut_failure", 29], [60, "shortcut_success", 30]]) {
  test(`snarveiens terskel sjekkes før kostnad ved startenergi ${energy}`, () => {
    const story = copyDemo(); story.initialState.stats.energy = energy;
    const game = createGame(story);
    choose(game, "help_friend"); choose(game, "continue"); choose(game, "try_shortcut");
    assert.equal(game.getState().nodeId, result);
    assert.equal(game.getState().stats.energy, remaining);
  });
}

test("første oppfylte betingelse vinner, og senere utfall gir ingen effekter", () => {
  const story = copyDemo();
  const check = story.nodes.find(node => node.type === "check");
  check.cases.push({ id: "also_true", when: { stat: "energy", op: "gte", value: 0 }, effects: { score: 999 }, next: "shortcut_failure" });
  const game = createGame(story);
  choose(game, "take_break"); choose(game, "continue"); choose(game, "try_shortcut");
  assert.equal(game.getState().nodeId, "shortcut_success");
  assert.equal(game.getState().score, 15);
});

test("alle støttede sammenligninger virker ved likhet og på begge sider av grensen", () => {
  const comparisons = [
    ["eq", 55, true], ["eq", 54, false], ["ne", 55, false], ["ne", 54, true],
    ["gt", 55, false], ["gt", 54, true], ["gte", 55, true], ["gte", 56, false],
    ["lt", 55, false], ["lt", 56, true], ["lte", 55, true], ["lte", 54, false],
  ];
  for (const [op, value, expected] of comparisons) {
    const story = copyDemo(); story.start = "shortcut_check";
    story.nodes.find(node => node.type === "check").cases[0].when = { stat: "energy", op, value };
    assert.equal(createGame(story).getState().nodeId, expected ? "shortcut_success" : "shortcut_failure", `${op} ${value}`);
  }
  for (const [op, value, expected] of [["eq", false, true], ["eq", true, false], ["ne", false, false], ["ne", true, true]]) {
    const story = copyDemo(); story.start = "shortcut_check";
    story.nodes.find(node => node.type === "check").cases[0].when = { flag: "helped_friend", op, value };
    assert.equal(createGame(story).getState().nodeId, expected ? "shortcut_success" : "shortcut_failure", `${op} ${value}`);
  }
});

test("visninger og serialisering av tilstanden gjennomfører ingen effekter", () => {
  const game = createGame(demo);
  choose(game, "help_friend");
  const before = game.getState();
  for (let i = 0; i < 3; i++) { game.getView(); JSON.stringify(game.getState()); }
  assert.deepEqual(game.getState(), before);
});

test("skjulte valg fjernes, nummereringen er sammenhengende og direkte valg avvises", () => {
  const story = copyDemo(); story.nodes.find(node => node.id === "disco_party").choices[0].unavailable.mode = "hide";
  const game = reachDisco(createGame(story), "take_break");
  assert.deepEqual(game.getView().choices.map(choice => [choice.id, choice.number]), [["cheer_from_side", 1], ["go_home", 2]]);
  assert.throws(() => choose(game, "join_friend_team"), { code: "choice-unavailable" });
});

test("visningen inneholder hint, uten betingelser, effekter eller automatiske blokker", () => {
  const game = createGame(demo); choose(game, "help_friend"); choose(game, "continue");
  const shortcut = game.getView().choices[0];
  assert.ok(shortcut.hint);
  assert.equal(shortcut.availableIf, undefined);
  assert.equal(shortcut.effects, undefined);
  choose(game, "try_shortcut");
  assert.equal(game.getView().type, "scene");
  assert.equal(game.getView().nodeId, "shortcut_failure");
});

test("ukjent valg og gammel visning endrer ikke tilstanden", () => {
  const game = createGame(demo);
  assert.throws(() => choose(game, "missing"), { code: "unknown-choice" });
  assert.equal(game.getState().history.length, 0);
  const old = { nodeId: game.getView().nodeId, revision: game.getView().revision, choiceId: "help_friend" };
  game.choose(old);
  const before = game.getState();
  assert.throws(() => game.choose(old), { code: "stale-choice" });
  assert.deepEqual(game.getState(), before);
});

test("revisjon hindrer dobbeltbehandling også når en handling returnerer til samme node", () => {
  const game = createGame(loopStory());
  const action = { nodeId: "room", revision: 0, choiceId: "again" };
  game.choose(action);
  assert.throws(() => game.choose(action), { code: "stale-choice" });
  assert.equal(game.getState().score, 1);
  choose(game, "again");
  assert.equal(game.getState().score, 2);
});

test("stats begrenses til grensene, mens poeng kan være negative", () => {
  const story = copyDemo();
  story.nodes[0].choices[0].effects = { stats: { energy: 1000, dignity: -1000 }, score: -100 };
  const game = createGame(story); choose(game, "help_friend");
  assert.deepEqual(game.getState().stats, { energy: 100, dignity: 0 });
  assert.equal(game.getState().score, -100);
});

test("en avsluttet runde avviser videre valg og skjuler tid og sted uten egne felt", () => {
  const game = reachDisco(createGame(demo)); choose(game, "go_home");
  assert.equal(game.getView().endingId, "end_home");
  assert.equal(game.getView().time, null);
  assert.equal(game.getView().location, null);
  const before = game.getState();
  assert.throws(() => choose(game, "go_home"), { code: "game-ended" });
  assert.deepEqual(game.getState(), before);
});

test("historie, tilstand og visninger er isolert fra endringer hos kalleren", () => {
  const story = copyDemo(); const game = createGame(story); const another = createGame(story);
  story.nodes[0].choices[0].effects.score = 999;
  const state = game.getState(); state.stats.energy = 0; state.history.push({});
  const view = game.getView(); view.choices[0].id = "missing"; view.stats[0].label = "Endret";
  choose(game, "help_friend");
  assert.equal(game.getState().score, 15);
  assert.equal(game.getState().stats.energy, 35);
  assert.equal(another.getState().stats.energy, 55);
  assert.equal(game.getView().stats[0].label, "Energi");
});

test("alle ti demoveier avsluttes og kan gjenskapes fra valghistorikken", () => {
  const endings = [];
  const seen = new Set();
  function visit(history) {
    assert.ok(history.length < 15);
    const game = playHistory(demo, history);
    const view = game.getView(); seen.add(view.nodeId);
    if (view.type === "end") {
      endings.push(view.endingId);
      assert.deepEqual(playHistory(demo, game.getState().history, game.getState().seed).getState(), game.getState());
      return;
    }
    for (const choice of view.choices.filter(choice => choice.enabled)) {
      visit([...history, { nodeId: view.nodeId, choiceId: choice.id }]);
    }
  }
  visit([]);
  assert.equal(endings.length, 10);
  assert.equal(endings.filter(id => id === "end_complete").length, 6);
  assert.equal(endings.filter(id => id === "end_home").length, 4);
  assert.equal(seen.size, demo.nodes.length - 1); // Check-blokken er automatisk.
});

test("automatisk løkke avbrytes og hele spillerhandlingen rulles tilbake", () => {
  const story = copyDemo(); story.nodes.find(node => node.type === "check").fallback.next = "shortcut_check";
  const game = createGame(story); choose(game, "help_friend"); choose(game, "continue");
  const before = game.getState();
  assert.throws(() => choose(game, "try_shortcut"), { code: "automatic-loop" });
  assert.deepEqual(game.getState(), before);
});

test("tidligere klokkeslett og overganger etter midnatt er tillatt", () => {
  for (const time of ["09:00", "00:30"]) {
    const story = copyDemo();
    story.nodes.find(node => node.id === "group_walk").time = "23:55";
    story.nodes.find(node => node.id === "disco_party").time = time;
    const game = createGame(story); choose(game, "help_friend"); choose(game, "continue"); choose(game, "follow_group");
    const before = game.getState();
    assert.equal(before.time, "23:55");
    choose(game, "continue");
    assert.equal(game.getState().nodeId, "disco_party");
    assert.equal(game.getState().time, time);
    assert.equal(game.getView().time, time);
    assert.equal(game.getState().history.length, before.history.length + 1);
    assert.deepEqual(playHistory(story, game.getState().history, game.getState().seed).getState(), game.getState());
  }
});

test("en hendelse med alle valg sperret stopper overgangen uten delvise effekter", () => {
  const story = copyDemo(); const party = story.nodes.find(node => node.id === "disco_party");
  for (const choice of party.choices) {
    choice.availableIf = { flag: "helped_friend", op: "eq", value: true };
    choice.unavailable = { mode: "disable", reason: "Krever tidligere hjelp." };
  }
  const game = createGame(story); choose(game, "take_break"); choose(game, "continue"); choose(game, "follow_group");
  const before = game.getState();
  assert.throws(() => choose(game, "continue"), { code: "no-available-choices" });
  assert.deepEqual(game.getState(), before);
});

test("talloverflyt avvises atomisk", () => {
  const story = copyDemo(); story.initialState.score = Number.MAX_VALUE;
  story.nodes[0].choices[0].effects.score = Number.MAX_VALUE;
  const game = createGame(story); const before = game.getState();
  assert.throws(() => choose(game, "help_friend"), { code: "invalid-number" });
  assert.deepEqual(game.getState(), before);
});

test("motoren støtter andre stats og starter også direkte i betingelse eller slutt", () => {
  const story = loopStory();
  story.nodes.unshift({
    id: "begin", type: "check", title: "Startkontroll", effects: { stats: { focus: -1 } },
    cases: [{ id: "ready", when: { stat: "focus", op: "gte", value: 5 }, next: "room" }],
    fallback: { next: "done" },
  });
  story.start = "begin";
  const game = createGame(story);
  assert.equal(game.getView().nodeId, "room");
  assert.equal(game.getState().stats.focus, 4);
  assert.equal(game.getView().time, null);
  story.start = "done";
  assert.equal(createGame(story).getView().endingId, "done");
});

test("ugyldig historie avvises med valideringsfeil", () => {
  const story = copyDemo(); story.nodes[0].choices[0].next = "missing";
  assert.throws(() => createGame(story), error => error.code === "invalid-story" && error.errors.some(item => item.code === "missing-target"));
});

test("skjult klokkeslett gjelder bare aktuell hendelse og endrer ikke tidslinjen", () => {
  const story = copyDemo(); story.nodes[0].showTime = false;
  const game = createGame(story);
  assert.equal(game.getView().time, null);
  assert.equal(game.getState().time, "10:00");
  choose(game, "help_friend");
  assert.equal(game.getView().time, null);
  assert.equal(game.getState().time, "10:00");
});

test("tid og sted vises bare der de er angitt, og tidskontrollen beholder forrige tidspunkt", () => {
  const story = loopStory();
  story.nodes = [
    { id: "room", type: "scene", title: "Start", text: "Start", time: "10:00", location: "Hjemme", choices: [{ id: "next", text: "Videre", next: "blank" }] },
    { id: "blank", type: "scene", title: "Uten metadata", text: "Uten metadata", choices: [{ id: "next", text: "Videre", next: "place" }] },
    { id: "place", type: "scene", title: "Bare sted", text: "Bare sted", location: "Ute", choices: [{ id: "next", text: "Videre", next: "done" }] },
    { id: "done", type: "end", title: "Bare tid", text: "Ferdig", time: "11:00" },
  ];
  const game = createGame(story);
  assert.equal(game.getView().time, "10:00"); assert.equal(game.getView().location, "Hjemme");
  choose(game, "next");
  assert.equal(game.getView().time, null); assert.equal(game.getView().location, null);
  assert.equal(game.getState().time, "10:00");
  choose(game, "next");
  assert.equal(game.getView().time, null); assert.equal(game.getView().location, "Ute");
  choose(game, "next");
  assert.equal(game.getView().time, "11:00"); assert.equal(game.getView().location, null);
});

test("også sluttblokker kan skjule klokkeslett uten å endre lagret tid", () => {
  const story = copyDemo(); story.start = "end_home";
  const ending = story.nodes.find(n => n.id === story.start);
  ending.time = "15:00"; ending.showTime = false;
  const game = createGame(story);
  assert.equal(game.getView().time, null);
  assert.equal(game.getState().time, "15:00");
});

test("visningsavrunding endrer ikke stats, poeng eller betingelser i motoren", () => {
  const story = copyDemo(); story.initialState.stats.energy = 1.2345;
  story.nodes[0].choices[0].effects = { stats: { energy: 0.0001 }, score: 0.12345 };
  const game = createGame(story); choose(game, "help_friend");
  assert.equal(game.getView().stats[0].value, 1.2346);
  assert.equal(game.getState().score, 0.12345);
});
