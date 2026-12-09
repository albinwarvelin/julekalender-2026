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
