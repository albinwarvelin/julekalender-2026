import { readFileSync } from "node:fs";
import { createGame } from "../public/js/engine.js";
import { newStory } from "../public/editor/model.js";

export const demo = JSON.parse(readFileSync(new URL("../public/story/demo.json", import.meta.url), "utf8"));
export const copyDemo = () => structuredClone(demo);
export function randomStory() {
  const story = copyDemo(); story.start = "departure";
  const index = story.nodes.findIndex(node => node.id === "shortcut_check");
  story.nodes[index] = { id: "shortcut_check", type: "random", title: "Tilfeldig snarvei", probability: 30,
    success: { next: "shortcut_success" }, failure: { next: "shortcut_failure" } };
  delete story.nodes.find(node => node.id === "departure").choices[0].hint;
  return story;
}
export function inputStory() {
  const story = newStory();
  Object.assign(story.nodes[0], { title: "Start", text: "Her begynner historien." });
  story.nodes[1].title = "Avslutning";
  story.variables = { name: { label: "Navn", type: "text" }, age: { label: "Alder", type: "number" } };
  story.nodes[0].fields = [{ variable: "name", prompt: "Hva heter du?" }, { variable: "age", prompt: "Hvor gammel er du?" }];
  story.nodes[1].text = "Hei @name, du er @age år. @@navn er et eksempel.";
  return story;
}

export function leaderboardStory() {
  return {
    schemaVersion: 1, id: "leaderboard_test", version: 1, title: "En runde", start: "start",
    stats: { energy: { label: "Energi", min: 0, max: 100 } },
    variables: { name: { label: "Navn", type: "text" }, age: { label: "Alder", type: "number" }, secret: { label: "Svar", type: "text" } },
    initialState: { stats: { energy: 95 }, flags: { joined: false }, score: 0 },
    nodes: [
      { id: "start", type: "start", title: "Navn", text: "Velkommen.", fields: [{ variable: "name", prompt: "Fornavn?" }, { variable: "age", prompt: "Alder?" }, { variable: "secret", prompt: "Et svar?" }], next: "choice" },
      { id: "choice", type: "scene", title: "Velg", text: "Velg en vei.", choices: [
        { id: "join", text: "Bli med", availableIf: { expression: '(@name contains "peter" || @age >= 18) && stats.energy != 0' }, unavailable: { mode: "disable", reason: "Du kan ikke bli med." }, next: "check", effects: { stats: { energy: 20 }, flags: { joined: true }, score: 0.1 } },
        { id: "leave", text: "Gå hjem", next: "failure", effects: { score: -5 } },
      ] },
      { id: "check", type: "check", title: "Krav", effects: { stats: { energy: -10 }, score: 0.2 }, cases: [
        { id: "adult", when: { expression: "flags.joined && @age >= 18 && stats.energy >= 40" }, effects: { variables: { secret: "Forhåndsbestemt" } }, next: "random" },
      ], fallback: { next: "failure", effects: { score: -2 } } },
      { id: "random", type: "random", title: "Trekning", probability: 30, effects: { stats: { energy: -5 } }, success: { next: "success", effects: { score: 10 } }, failure: { next: "failure", effects: { score: -1 } } },
      { id: "success", type: "end", title: "En god dag", text: "Ferdig." },
      { id: "failure", type: "end", title: "Hjem igjen", text: "Ferdig." },
    ],
  };
}

export function choose(game, choiceId) {
  const { nodeId, revision } = game.getView();
  return game.choose({ nodeId, revision, choiceId });
}

export function playHistory(story, history, seed) {
  const game = createGame(story, { seed });
  for (const action of history) {
    const { revision } = game.getView();
    if (action.values) game.submit({ ...action, revision }); else game.choose({ ...action, revision });
  }
  return game;
}

export function reachDisco(game, firstChoice = "help_friend", route = "try_shortcut") {
  choose(game, firstChoice);
  choose(game, "continue");
  choose(game, route);
  choose(game, "continue");
  return game;
}

export function loopStory() {
  return {
    schemaVersion: 1, id: "loop_demo", version: 1, title: "Løkketest", start: "room",
    stats: { focus: { label: "Fokus", min: 0, max: 10 } },
    initialState: { stats: { focus: 5 }, score: 0, flags: {} },
    nodes: [
      {
        id: "room", type: "scene", title: "Rom", text: "Du står i rommet.",
        choices: [
          { id: "again", text: "Prøv igjen", effects: { score: 1 }, next: "room" },
          { id: "finish", text: "Avslutt", next: "done" },
        ],
      },
      { id: "done", type: "end", title: "Ferdig", text: "Runden er ferdig." },
    ],
  };
}
