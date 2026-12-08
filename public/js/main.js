import { createGame } from "./engine.js";
import { formatNumber } from "./numbers.js";
import { isInput } from "./variables.js";
import { renderInputForm } from "./input-form.js";
import { renderSeed } from "./seed-view.js";

const transcript = document.getElementById("transcript");
const choices = document.getElementById("choices");
const stats = document.getElementById("stats");
const interaction = document.getElementById("interaction");
const form = document.getElementById("command-form");
const command = document.getElementById("command");
const errorMessage = document.getElementById("input-error");
const restart = document.getElementById("restart");
const loading = document.getElementById("loading");
const skipTyping = document.getElementById("skip-typing");
const desktopInput = matchMedia("(hover: hover) and (pointer: fine)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let story;
let game;
let typing = null;
let typingTimer;

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function stopTyping() {
  clearTimeout(typingTimer);
  typing = null;
  skipTyping.hidden = true;
}

function finishTyping() {
  if (!typing) return;
  typing.output.textContent = typing.text;
  typing.output.className = "scene-text";
  stopTyping();
}

function showScene(view) {
  stopTyping();
  const scene = document.createElement("article");
  scene.className = "scene";
  const meta = element("p", [view.time, view.location].filter(Boolean).join(" · "), "scene-meta");
  meta.hidden = !meta.textContent; scene.append(meta);
  scene.append(element("h3", view.title));
  const copy = element("div", "", "scene-copy");
  const source = element("p", view.text, "scene-text scene-source");
  const output = element("p", "", "scene-text is-typing");
  output.setAttribute("aria-hidden", "true");
  copy.append(source, output);
  scene.append(copy);
  transcript.replaceChildren(scene);
  renderSeed(scene, view.seed, "text-button");
  typing = { output, text: view.text };
  if (reducedMotion.matches) {
    finishTyping();
    return;
  }
  skipTyping.hidden = false;
  const characters = Array.from(view.text);
  let position = 0;
  function tick() {
    position += 4;
    output.textContent = characters.slice(0, position).join("");
    if (position >= characters.length) finishTyping();
    else typingTimer = setTimeout(tick, 16);
  }
  tick();
}

function renderControls(view) {
  const clock = document.getElementById("clock");
  clock.textContent = view.time ? `Klokken ${view.time}` : "";
  clock.hidden = !view.time;
  document.getElementById("score").textContent = `Poeng: ${formatNumber(view.score)}`;
  stats.replaceChildren();
  for (const stat of view.stats) {
    const group = document.createElement("div");
    group.append(element("dt", `${stat.label}:`), element("dd", formatNumber(stat.value)));
    stats.append(group);
  }
  choices.replaceChildren();
  interaction.hidden = view.type === "end";
  interaction.className = isInput(view) ? "input-interaction" : "";
  form.hidden = isInput(view);
  if (isInput(view)) {
    const item = document.createElement("li"); choices.append(item);
    renderInputForm(item, view, values => {
      try { game.submit({ nodeId: view.nodeId, revision: view.revision, values }); showNext(); }
      catch (error) { errorMessage.textContent = error.message; }
    });
  }
  const single = view.choices.length === 1;
  command.placeholder = single ? "Trykk Enter for å gå videre …" : "Skriv et nummer …";
  command.setAttribute("aria-label", single ? "Trykk Enter for å gå videre" : "Skriv nummeret på et valg og trykk Enter");
  for (const choice of view.choices) {
    const item = document.createElement("li");
    const button = element("button", `[${single ? "Enter" : choice.number}] ${choice.text}`, "choice-button");
    button.type = "button";
    button.disabled = !choice.enabled;
    button.addEventListener("click", () => makeChoice(view, choice));
    item.append(button);
    const note = choice.enabled ? choice.hint : choice.disabledReason;
    if (note) item.append(element("span", note, "choice-note"));
    choices.append(item);
  }
}

function makeChoice(view, choice) {
  try {
    game.choose({ nodeId: view.nodeId, revision: view.revision, choiceId: choice.id });
    showNext();
  } catch (error) {
    errorMessage.textContent = error.message;
  }
}
function focusControls(view) {
  if (view.type === "end") restart.focus({ preventScroll: true });
  else if (isInput(view)) (choices.querySelector("input") ?? choices.querySelector("button"))?.focus({ preventScroll: true });
  else if (desktopInput.matches) command.focus({ preventScroll: true });
}
function showNext() {
  errorMessage.textContent = ""; command.value = "";
  const next = game.getView(); showScene(next); renderControls(next);
  document.getElementById("terminal").scrollIntoView({ block: "start" }); focusControls(next);
}

function start() {
  game = createGame(story);
  errorMessage.textContent = "";
  command.value = "";
  showScene(game.getView());
  renderControls(game.getView());
  restart.hidden = false;
  focusControls(game.getView());
}

skipTyping.addEventListener("click", () => {
  finishTyping();
  // Knappen forsvinner; flytt tastaturfokus til et synlig spillvalg.
  if (isInput(game.getView()) || desktopInput.matches || game.getView().type === "end") focusControls(game.getView());
  else choices.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
});
reducedMotion.addEventListener("change", event => {
  if (event.matches) finishTyping();
});

form.addEventListener("submit", event => {
  event.preventDefault();
  if (!game) return;
  const view = game.getView();
  if (view.type === "end" || isInput(view)) return;
  const input = command.value.trim();
  const choice = input === "" && view.choices.length === 1 ? view.choices[0] : /^[1-9][0-9]*$/.test(input)
    ? view.choices.find(item => item.number === Number(input))
    : null;
  if (!choice) {
    errorMessage.textContent = view.choices.length === 1 ? "Trykk Enter uten å skrive et nummer, eller klikk på valget for å gå videre." : "Skriv nummeret på et av valgene som vises.";
  } else if (!choice.enabled) {
    errorMessage.textContent = choice.disabledReason;
  } else {
    makeChoice(view, choice);
  }
});
command.addEventListener("keydown", event => {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
});
restart.addEventListener("click", () => {
  start();
  document.getElementById("terminal").scrollIntoView({ block: "start" });
});
interaction.hidden = true;

try {
  const response = await fetch(new URL("../story/demo.json", import.meta.url));
  if (!response.ok) throw new Error("Historiefilen kunne ikke lastes.");
  story = await response.json();
  start();
} catch (error) {
  errorMessage.textContent = "Kunne ikke starte spillet. Prøv å laste siden på nytt.";
  console.error(error);
} finally {
  loading.hidden = true;
}
