import { formatNumber } from "./numbers.js";
import { isInput } from "./variables.js";
import { renderInputForm } from "./input-form.js";
import { renderSeed } from "./seed-view.js";

// The published game and editor use the same DOM, controls and transcript.
export function createPlayer(root, { createGame, animate = true, idPrefix = "", scroller, onClose } = {}) {
  function element(tag, text = "", className = "", id) {
    const node = document.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    if (id) node.id = idPrefix + id;
    return node;
  }
  root.replaceChildren();
  const consoleRoot = element("section", "", "console-player"); root.append(consoleRoot);
  const header = element("header", "", "game-header");
  header.append(element("h1", onClose ? "O-DAG SIMULATOR / TESTSPILL" : "O-DAG SIMULATOR"));
  const restart = element("button", "[ Start på nytt ]", "text-button", "restart"); restart.type = "button"; restart.hidden = true;
  header.append(restart);
  if (onClose) { const close = element("button", "[ Lukk testspill ]", "text-button"); close.type = "button"; close.addEventListener("click", onClose); header.append(close); }
  const transcript = element("div", "", "transcript", "transcript");
  transcript.setAttribute("role", "log"); transcript.setAttribute("aria-label", "Spillhistorikk");
  transcript.setAttribute("aria-live", "polite"); transcript.setAttribute("aria-relevant", "additions");
  const skip = element("button", "[ Vis hele teksten ]", "text-button", "skip-typing"); skip.type = "button"; skip.hidden = true;
  const interaction = element("section", "", "interaction", "interaction"); interaction.setAttribute("aria-label", "Dine valg"); interaction.hidden = true;
  const choices = element("ol", "", "choices", "choices");
  const commandForm = element("form", "", "desktop-command", "command-form"); commandForm.autocomplete = "off";
  const commandLine = element("div", "", "command-line");
  const command = element("input", "", "", "command"); command.type = "text"; command.inputMode = "numeric"; command.spellcheck = false;
  command.setAttribute("aria-describedby", idPrefix + "input-error");
  const enter = element("button", "[ Enter ]", "text-button"); enter.type = "submit";
  const prompt = element("span", ">"); prompt.setAttribute("aria-hidden", "true");
  commandLine.append(prompt, command, enter); commandForm.append(commandLine); interaction.append(choices, commandForm);
  const error = element("p", "", "input-error", "input-error"); error.setAttribute("role", "alert");
  const loading = element("p", "Laster historien …", "", "loading"); loading.setAttribute("role", "status");
  consoleRoot.append(header, transcript, skip, interaction, error, loading);
  const desktop = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)") ?? { matches: false };
  const motion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: true };
  scroller ??= document.scrollingElement;
  let game, view, scene, clock, stats, score, typing, timer, disposed = false;

  function stopTyping() { clearTimeout(timer); typing = null; skip.hidden = true; }
  function finishTyping() {
    if (!typing) return;
    typing.output.textContent = typing.text; typing.output.className = "scene-text"; stopTyping();
  }
  function focusControls() {
    if (view.type === "end") restart.focus({ preventScroll: true });
    else if (isInput(view)) (choices.querySelector("input") ?? choices.querySelector("button"))?.focus({ preventScroll: true });
    else if (desktop.matches) command.focus({ preventScroll: true });
  }
  function renderScene(previous) {
    scene = element("article", "", "scene");
    // Only the newest snapshot has these IDs; earlier totals and changes stay intact.
    for (const node of [clock, stats, score]) if (node) node.id = "";
    const meta = element("p", "", "scene-meta");
    clock = element("span", view.time ? `Klokken ${view.time}` : "", "", "clock"); clock.hidden = !view.time;
    meta.append(clock, element("span", `${view.time && view.location ? " · " : ""}${view.location ?? ""}`));
    meta.hidden = !view.time && !view.location; scene.append(meta);
    stats = element("div", "", "console-status", "stats"); stats.setAttribute("aria-label", "Stats og endringer ved denne hendelsen");
    const values = [...view.stats, { id: "$score", label: "Poeng", value: view.score }];
    for (const stat of values) {
      const column = element("div", "", "stat-column");
      const total = element("span", `${stat.label}: ${formatNumber(stat.value)}`, "stat-total", stat.id === "$score" ? "score" : undefined);
      if (stat.id === "$score") score = total;
      const before = stat.id === "$score" ? previous?.score : previous?.stats.find(item => item.id === stat.id)?.value;
      const delta = before === undefined ? 0 : stat.value - before;
      const text = formatNumber(delta) === formatNumber(0) ? "" : `${delta > 0 ? "+" : ""}${formatNumber(delta)}`;
      const change = element("span", text, "stat-delta"); change.style.paddingLeft = `${stat.label.length + 2}ch`;
      if (text) change.setAttribute("aria-label", `Endring i ${stat.label}: ${text}`);
      column.append(total, change); stats.append(column);
    }
    scene.append(stats);
    const copy = element("div", "", "scene-copy");
    const source = element("p", view.text, "scene-source");
    const output = element("p", "", "scene-text is-typing"); output.setAttribute("aria-hidden", "true");
    copy.append(source, output); scene.append(copy); transcript.append(scene);
    renderSeed(scene, view.seed, "text-button ascii-button");
    typing = { output, text: view.text };
    if (!animate || motion.matches) { finishTyping(); return; }
    skip.hidden = false;
    const characters = Array.from(view.text); let position = 0;
    function tick() {
      // Follow output only while already at the bottom. Scrolling up stays put.
      const follow = scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
      position += 4; output.textContent = characters.slice(0, position).join("");
      if (follow) scroller.scrollTop = scroller.scrollHeight;
      if (position >= characters.length) finishTyping(); else timer = setTimeout(tick, 16);
    }
    tick();
  }
  function renderControls() {
    choices.replaceChildren(); interaction.hidden = view.type === "end";
    commandForm.hidden = isInput(view) || !desktop.matches;
    if (isInput(view)) {
      const item = element("li"); choices.append(item);
      const current = view;
      renderInputForm(item, current, values => {
        if (disposed) return;
        try {
          const state = game.submit({ nodeId: current.nodeId, revision: current.revision, values });
          const answers = state.history.at(-1).values;
          advance(current.fields.map(field => `> ${field.prompt} ${typeof answers[field.variable] === "number" ? formatNumber(answers[field.variable]) : answers[field.variable]}`));
        } catch (failure) { error.textContent = failure.message; }
      });
    }
    const single = view.choices.length === 1;
    command.placeholder = single ? "Trykk Enter for å gå videre …" : "Skriv et nummer …";
    command.setAttribute("aria-label", single ? "Trykk Enter for å gå videre" : "Skriv nummeret på et valg og trykk Enter");
    for (const choice of view.choices) {
      const item = element("li"), button = element("button", `[${single ? "Enter" : choice.number}] ${choice.text}`, "choice-button");
      button.type = "button"; button.disabled = !choice.enabled;
      const current = view; button.addEventListener("click", () => choose(current, choice)); item.append(button);
      const note = choice.enabled ? choice.hint : choice.disabledReason;
      if (note) item.append(element("span", note, "choice-note"));
      choices.append(item);
    }
  }
  function advance(lines) {
    finishTyping();
    for (const line of lines) scene.append(element("p", line, "decision"));
    const previous = view; view = game.getView();
    error.textContent = ""; command.value = "";
    renderScene(previous); renderControls();
    scene.scrollIntoView({ block: "start" }); focusControls();
  }
  function choose(current, choice) {
    if (disposed) return;
    try {
      game.choose({ nodeId: current.nodeId, revision: current.revision, choiceId: choice.id });
      advance([`> ${choice.text}`]);
    } catch (failure) { error.textContent = failure.message; }
  }
  function start(initialGame) {
    if (disposed) return;
    const next = initialGame ?? createGame();
    stopTyping(); game = next; view = game.getView(); transcript.replaceChildren();
    error.textContent = ""; command.value = ""; loading.hidden = true; restart.hidden = false;
    renderScene(); renderControls(); focusControls();
  }
  commandForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!game || view.type === "end" || isInput(view) || !desktop.matches) return;
    const value = command.value.trim();
    const choice = !value && view.choices.length === 1 ? view.choices[0] : /^[1-9][0-9]*$/.test(value) ? view.choices.find(item => item.number === Number(value)) : null;
    if (!choice) error.textContent = view.choices.length === 1 ? "Trykk Enter uten å skrive et nummer, eller klikk på valget for å gå videre." : "Skriv nummeret på et av valgene som vises.";
    else if (!choice.enabled) error.textContent = choice.disabledReason;
    else choose(view, choice);
  });
  command.addEventListener("keydown", event => { if (event.key === "Enter" && (event.repeat || event.isComposing)) event.preventDefault(); });
  const rootKeyDown = event => {
    if (disposed || !desktop.matches || event.defaultPrevented || event.key !== "Enter" || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !game || isInput(view) || view.choices.length !== 1) return;
    if (["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(event.target?.tagName?.toUpperCase())) return;
    event.preventDefault(); if (!event.repeat && view.choices[0].enabled) choose(view, view.choices[0]);
  };
  root.addEventListener("keydown", rootKeyDown);
  skip.addEventListener("click", () => { finishTyping(); focusControls(); if (!desktop.matches && !isInput(view) && view.type !== "end") choices.querySelector("button:not(:disabled)")?.focus({ preventScroll: true }); });
  restart.addEventListener("click", () => { start(); consoleRoot.scrollIntoView({ block: "start" }); });
  const motionChanged = event => { if (event.matches) finishTyping(); };
  const desktopChanged = () => { if (view) commandForm.hidden = isInput(view) || !desktop.matches; };
  motion.addEventListener?.("change", motionChanged); desktop.addEventListener?.("change", desktopChanged);
  return {
    start,
    showError(message) { error.textContent = message; loading.hidden = true; },
    dispose() { disposed = true; stopTyping(); root.removeEventListener?.("keydown", rootKeyDown); motion.removeEventListener?.("change", motionChanged); desktop.removeEventListener?.("change", desktopChanged); },
  };
}
