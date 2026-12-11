import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:net";
import { createGame } from "../public/js/engine.js";
import { demo, randomStory, leaderboardStory } from "./helpers.js";

const portable = resolve(".local/php/php.exe"), php = process.env.PHP_BINARY || (existsSync(portable) ? portable : "php");
const args = php === portable ? ["-n", "-d", `extension_dir=${resolve(".local/php/ext")}`, "-d", "extension=pdo_sqlite", "-d", "extension=intl", "-d", "extension=mbstring"] : [];
const available = spawnSync(php, [...args, "-m"], { encoding: "utf8", windowsHide: true });
const skip = available.status !== 0 || !["pdo_sqlite", "intl", "mbstring"].every(name => available.stdout.includes(name)) ? "Krever PHP med PDO SQLite, intl og mbstring." : false;

function play(story, seed, name = "aLBIN", age = 25.123456789012345, choice = "join") {
  const game = createGame(story, { seed });
  let view = game.getView(); game.submit({ nodeId: view.nodeId, revision: view.revision, values: { name, age, secret: "PRIVATE_STATISTICS_ONLY" } });
  view = game.getView(); game.choose({ nodeId: view.nodeId, revision: view.revision, choiceId: choice }); return game.getState();
}

test("PHP gjenskaper samme tilstand som JS for valg, uttrykk, Unicode, effekter og tilfeldighet", { skip }, () => {
  const cases = [], fixture = leaderboardStory();
  for (const seed of [0, 1, 42, 4294967295]) for (const name of ["Albin", " PETER ", "Åse", "A\u030Ase"]) for (const choice of ["join", "leave"]) {
    cases.push({ story: fixture, seed, state: play(fixture, seed, name, 25.123456789012345, choice) });
  }
  for (const condition of [
    { expression: '!false && (flags.joined || @name == "ingen")' },
    { expression: '@name == "ÅSE" && stats.energy >= @age && @age != 100' },
    { expression: '!(flags.joined && @name contains "åse") || false' },
    { expression: 'true == flags.joined && @secret == "PRIVATE_STATISTICS_ONLY"' },
    { expression: '@age >= 25.123456789012344 && @age <= 25.123456789012345' },
    { variable: "name", op: "contains", value: "åse&ingen,peter" },
    { variable: "name", op: "not_contains", value: "åse&ingen,peter" },
    { variable: "name", op: "ne", value: "ÅSE,peter" },
    { variable: "name", op: "contains", value: String.raw`Olsen\, Sara,A\&B,åse` },
    { variable: "age", op: "eq", value: 25.123456789012345 },
    { flag: "joined", op: "ne", value: false },
    { stat: "energy", op: "gte", value: 100 },
  ]) {
    const story = structuredClone(fixture); story.nodes.find(node => node.type === "check").cases[0].when = condition;
    cases.push({ story, seed: 42, state: play(story, 42, "A\u030Ase") });
  }
  for (const probability of [0, 100]) {
    const story = structuredClone(fixture); story.nodes.find(node => node.type === "random").probability = probability;
    cases.push({ story, seed: 42, state: play(story, 42) });
  }
  for (const time of ["00:10", "09:00"]) {
    const story = structuredClone(fixture);
    story.nodes.find(node => node.id === "start").time = "23:50";
    story.nodes.find(node => node.id === "choice").time = time;
    for (const choice of ["join", "leave"]) cases.push({ story, seed: 42, state: play(story, 42, "Albin", 25, choice) });
  }
  const looping = structuredClone(fixture);
  looping.nodes.find(node => node.id === "choice").choices.push({ id: "again", text: "Vent", next: "choice", effects: { stats: { energy: -1 }, score: 1 } });
  const game = createGame(looping, { seed: 42 });
  game.submit({ nodeId: "start", revision: 0, values: { name: "Albin", age: 25, secret: "PRIVATE_STATISTICS_ONLY" } });
  for (const id of ["again", "again", "join"]) game.choose({ nodeId: "choice", revision: game.getView().revision, choiceId: id });
  cases.push({ story: looping, seed: 42, state: game.getState() });
  // Enumerate real complete paths in both existing fixtures, not only the new API story.
  for (const story of [demo, randomStory()]) for (const seed of [0, 42]) {
    const visit = history => {
      const game = createGame(story, { seed });
      for (const action of history) game.choose({ ...action, revision: game.getView().revision });
      const view = game.getView();
      if (view.type === "end") { cases.push({ story, seed, state: game.getState() }); return; }
      for (const choice of view.choices.filter(choice => choice.enabled)) visit([...history, { nodeId: view.nodeId, choiceId: choice.id }]);
    };
    visit([]);
  }
  const source = 'require $argv[1]; $input = json_decode(stream_get_contents(STDIN), true, 64, JSON_THROW_ON_ERROR); $out = []; foreach ($input as $case) { $game = \\Odag\\Game\\replay($case["story"], $case["seed"], $case["history"]); $out[] = $game->state; } echo json_encode($out, JSON_THROW_ON_ERROR);';
  const result = spawnSync(php, [...args, "-r", source.replaceAll("\\\\", "\\"), resolve("public/server/game-replay.php")], {
    input: JSON.stringify(cases.map(item => ({ story: item.story, seed: item.seed, history: item.state.history }))), encoding: "utf8", windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const states = JSON.parse(result.stdout);
  for (const [index, actual] of states.entries()) {
    const expected = cases[index].state;
    for (const field of ["score", "nodeId", "status", "time", "randomState", "randomDraws", "stats", "flags"]) assert.deepEqual(actual[field], expected[field], `${index}: ${field}`);
    assert.deepEqual(Object.entries(actual.variables), Object.entries(expected.variables));
    assert.deepEqual(actual.history, expected.history);
  }
});

test("PHP-toppliste lagrer, validerer, nummererer og holder statistikk privat", { skip }, async t => {
  mkdirSync(".local", { recursive: true });
  const database = resolve(`.local/game-test-${process.pid}.sqlite`), storyPath = resolve(`.local/game-story-${process.pid}.json`);
  const story = leaderboardStory();
  story.nodes.find(node => node.id === "start").time = "23:50";
  story.nodes.find(node => node.id === "choice").time = "00:10";
  for (const node of story.nodes.filter(node => node.type === "end")) node.time = "00:30";
  story.initialState.variables = {};
  story.nodes.find(node => node.id === "choice").choices.push(
    { id: "no_effects", text: "Videre", next: "failure", effects: {} },
    { id: "empty_effect_maps", text: "Videre uten endringer", next: "failure", effects: { stats: {}, flags: {}, variables: {} } },
  );
  story.nodes.find(node => node.id === "check").fallback.effects.flags = {};
  const source = JSON.stringify(story); writeFileSync(storyPath, source);
  const socket = createServer(); await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const child = spawn(php, [...args, "-S", `127.0.0.1:${port}`, "-t", "public"], { env: { ...process.env, ODAG_GAME_SQLITE: database, ODAG_GAME_STORY: storyPath }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise(resolve => child.once("exit", resolve));
  t.after(async () => { child.kill(); await exited; for (const file of [database, storyPath]) if (existsSync(file)) unlinkSync(file); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("PHP startet ikke")), 6000); child.once("error", reject);
    child.stderr.on("data", data => { if (String(data).includes("Development Server")) { clearTimeout(timeout); resolve(); } });
  });
  const endpoint = `http://127.0.0.1:${port}/api/game.php`;
  async function request(action, extra = {}, expected = 200) {
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { assert.fail(text); }
    assert.equal(response.status, expected, text); return data;
  }
  const credentials = session => ({ runId: session.runId, token: session.token });
  const first = await request("start"); assert.equal(first.showLeaderboardOnStart, false); assert.equal(first.nameVariable, "name");
  assert.deepEqual(first.story, story, "Spillstart skal bevare objekter og lister i den publiserte historien.");
  assert.doesNotThrow(() => createGame(first.story, { seed: first.seed }));
  assert.deepEqual((await request("list")).entries, []);
  await request("surname", { ...credentials(first), surname: "Hansen" }, 400);
  await request("finish", { ...credentials(first), history: [] }, 400);
  await request("finish", { ...credentials(first), history: [{ nodeId: "wrong", choiceId: "join" }] }, 400);
  await request("finish", { ...credentials(first), token: "wrong", history: [] }, 403);
  const state = play(story, first.seed);
  assert.equal(state.time, "00:30");
  const saved = await request("finish", { ...credentials(first), history: state.history, score: 9999999 });
  assert.equal(saved.entry.name, "Albin 1"); assert.equal(saved.entry.score, state.score);
  const duplicate = await request("finish", { ...credentials(first), history: [] }); assert.deepEqual(duplicate, saved);
  assert.equal((await request("list", { limit: null })).entries.length, 1);
  const renamed = await request("surname", { ...credentials(first), surname: "hANSEN" }); assert.equal(renamed.entry.name, "Albin Hansen 1");
  assert.deepEqual(await request("surname", { ...credentials(first), surname: "HANSEN" }), renamed);
  const sessions = await Promise.all([request("start"), request("start")]);
  const savedPeter = await Promise.all(sessions.map((session, index) => request("finish", { ...credentials(session), history: play(story, session.seed, index ? " PETER " : "peter").history })));
  assert.deepEqual(savedPeter.map(data => data.entry.name).sort(), ["Peter 1", "Peter 2"]);
  const another = await request("start");
  const albin = await request("finish", { ...credentials(another), history: play(story, another.seed, "ALBIN", 30, "leave").history });
  assert.equal(albin.entry.name, "Albin 2");
  const all = await request("list", { limit: null }), top = await request("list");
  assert.equal(all.entries.length, 4); assert.deepEqual(top.entries, all.entries.slice(0, 3));
  assert.ok(all.entries.every((entry, index) => entry.rank === index + 1 && (!index || all.entries[index - 1].score >= entry.score)));
  assert.ok(!JSON.stringify(all).includes("PRIVATE_STATISTICS_ONLY"));
  assert.ok(!JSON.stringify(all).includes(first.token)); assert.ok(!JSON.stringify(all).includes("variables"));
  await request("route", { id: first.runId }, 400);
  const route = await request("route", { id: first.runId, confirmSpoilers: true });
  assert.deepEqual(route.titles, ["Navn", "Velg", state.nodeId === "success" ? "En god dag" : "Hjem igjen"]);
  assert.ok(!JSON.stringify(route).includes("PRIVATE_STATISTICS_ONLY"));
  await request("statistics", {}, 400);
  const privateQuery = ' $db = new PDO("sqlite:" . $argv[1]); echo json_encode($db->query("SELECT history, variables FROM odag_game_run ORDER BY started_at LIMIT 1")->fetch(PDO::FETCH_ASSOC));';
  const privateResult = spawnSync(php, [...args, "-r", privateQuery, database], { encoding: "utf8", windowsHide: true });
  assert.equal(privateResult.status, 0, privateResult.stderr);
  const stored = JSON.parse(privateResult.stdout); assert.match(stored.history, /PRIVATE_STATISTICS_ONLY/); assert.equal(JSON.parse(stored.variables).secret, "Forhåndsbestemt");
  const changed = await request("start"); writeFileSync(storyPath, source + "\n");
  await request("finish", { ...credentials(changed), history: play(story, changed.seed).history }, 409); writeFileSync(storyPath, source);
  const forbidden = await fetch(endpoint); assert.equal(forbidden.status, 405);
});
