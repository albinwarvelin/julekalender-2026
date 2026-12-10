import { formatNumber } from "./numbers.js";
import { inputValues, isInput } from "./variables.js";
import { createConsoleInput } from "./input-form.js";
import { renderSeed } from "./seed-view.js";

const TYPING_INTERVAL = 20, CHARACTERS_PER_TICK = 2;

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
  const skip = element("button", "[ Vis hele teksten ]", "text-button", "skip-typing"); skip.type = "button"; skip.hidden = true;
  header.append(restart, skip);
  if (onClose) { const close = element("button", "[ Lukk testspill ]", "text-button"); close.type = "button"; close.addEventListener("click", onClose); header.append(close); }
  const transcript = element("div", "", "transcript", "transcript");
  transcript.setAttribute("role", "log"); transcript.setAttribute("aria-label", "Spillhistorikk");
  transcript.setAttribute("aria-live", "polite"); transcript.setAttribute("aria-relevant", "additions");
  const interaction = element("section", "", "interaction", "interaction"); interaction.setAttribute("aria-label", "Dine valg"); interaction.hidden = true;
  const choices = element("ol", "", "choices", "choices");
  const commandForm = element("form", "", "console-command", "command-form"); commandForm.autocomplete = "off";
  const commandInput = createConsoleInput(commandForm, { id: idPrefix + "command", errorId: idPrefix + "input-error" });
  const command = commandInput.input;
  // Mobile decimal keyboards may lack Enter: retain a plain text submit action.
  const mobileSubmit = element("button", "[ Enter ]", "mobile-submit text-button"); mobileSubmit.type = "submit"; commandForm.append(mobileSubmit);
  interaction.append(choices, commandForm);
  const error = element("p", "", "input-error", "input-error"); error.setAttribute("role", "alert");
  const loading = element("p", "Laster historien …", "", "loading"); loading.setAttribute("role", "status");
  consoleRoot.append(header, transcript, error, interaction, loading);
  const desktop = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)") ?? { matches: false };
  const motion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: true };
  scroller ??= document.scrollingElement;
  let game, view, scene, clock, stats, score, typing, timer, ready = false, disposed = false;
  let questionIndex = 0, answers = {};

  function followOutput(write) {
    const follow = scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
    write();
    if (follow) scroller.scrollTop = scroller.scrollHeight;
  }
  function stopTyping() { clearTimeout(timer); typing = null; skip.hidden = true; }
  function focusControls() {
    if (!ready) return;
    if (view.type === "end") restart.focus({ preventScroll: true });
    else if (!commandForm.hidden) { command.focus({ preventScroll: true }); commandInput.update(); }
  }
  function finishTyping() {
    if (!typing) return;
    const job = typing;
    followOutput(() => {
      job.output.textContent = job.text; stopTyping(); scene.setAttribute("aria-busy", "false");
      ready = true; renderControls(); renderSeed(scene, view.seed, "text-button ascii-button");
    });
    focusControls();
  }
  function renderScene(previous) {
    ready = false; questionIndex = 0; answers = {};
    interaction.hidden = true; command.disabled = true; choices.replaceChildren();
    scene = element("article", "", "scene"); scene.setAttribute("aria-busy", "true");
    // Earlier snapshots remain complete and immutable in the scrollback.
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
    const output = element("p", "", "scene-text"); scene.append(output); transcript.append(scene);
    const job = { output, text: view.text }; typing = job;
    if (!animate || motion.matches) { finishTyping(); return; }
    skip.hidden = false;
    const characters = Array.from(view.text); let position = 0;
    function tick() {
      if (typing !== job || disposed) return;
      position += CHARACTERS_PER_TICK;
      followOutput(() => { output.textContent = characters.slice(0, position).join(""); });
      if (position >= characters.length) finishTyping(); else timer = setTimeout(tick, TYPING_INTERVAL);
    }
    tick();
  }
  function updatePromptVisibility() {
    commandForm.hidden = !ready || view.type === "end" || (!desktop.matches && !(isInput(view) && view.fields.length));
    command.disabled = commandForm.hidden;
    mobileSubmit.hidden = desktop.matches || !isInput(view) || !view.fields.length;
    commandInput.update();
  }
  function askQuestion() {
    const field = view.fields[questionIndex];
    if (field) scene.append(element("p", field.prompt, "question"));
    command.value = field ? String(field.value) : "";
    command.name = field?.variable ?? "";
    command.inputMode = field?.type === "number" ? "decimal" : "text";
    command.enterKeyHint = field && questionIndex < view.fields.length - 1 ? "next" : "send";
    command.placeholder = "";
    command.setAttribute("aria-label", field?.prompt ?? "Trykk Enter for å gå videre");
    commandInput.update();
  }
  function renderControls() {
    choices.replaceChildren(); interaction.hidden = view.type === "end";
    if (isInput(view)) {
      askQuestion();
      if (!view.fields.length) {
        const item = element("li"), button = element("button", "[Enter] Fortsett", "choice-button");
        button.type = "button"; button.addEventListener("click", () => submitAnswer()); item.append(button); choices.append(item);
      }
    } else {
      command.value = ""; command.name = ""; command.inputMode = "numeric"; command.enterKeyHint = "send"; command.placeholder = "";
      const single = view.choices.length === 1;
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
    updatePromptVisibility();
  }
  function advance() {
    const previous = view; view = game.getView();
    error.textContent = ""; command.value = "";
    followOutput(() => renderScene(previous));
  }
  function choose(current, choice) {
    if (disposed || !ready) return;
    try {
      game.choose({ nodeId: current.nodeId, revision: current.revision, choiceId: choice.id });
      followOutput(() => { scene.append(element("p", `> ${choice.text}`, "decision")); advance(); });
    } catch (failure) { error.textContent = failure.message; }
  }
  function submitAnswer() {
    if (disposed || !ready || !isInput(view) || commandInput.isComposing()) return;
    try {
      const field = view.fields[questionIndex];
      const value = field ? inputValues([field], { [field.variable]: field }, { [field.variable]: command.value }) : {};
      const nextAnswers = { ...answers, ...value };
      const last = questionIndex >= view.fields.length - 1;
      // The game and its revision change only after every question is answered.
      if (last) game.submit({ nodeId: view.nodeId, revision: view.revision, values: nextAnswers });
      error.textContent = ""; answers = nextAnswers;
      followOutput(() => {
        if (field) scene.append(element("p", `> ${typeof value[field.variable] === "number" ? formatNumber(value[field.variable]) : value[field.variable]}`, "decision"));
        else scene.append(element("p", "> Fortsett", "decision"));
        if (last) advance();
        else { questionIndex++; askQuestion(); focusControls(); }
      });
    } catch (failure) { error.textContent = failure.message; }
  }
  function start(initialGame) {
    if (disposed) return;
    const next = initialGame ?? createGame();
    stopTyping(); game = next; view = game.getView(); transcript.replaceChildren();
    error.textContent = ""; command.value = ""; loading.hidden = true; restart.hidden = false;
    followOutput(() => renderScene());
  }
  commandForm.addEventListener("submit", event => {
    event.preventDefault();
    if (disposed || !game || !ready || view.type === "end" || commandInput.isComposing()) return;
    if (isInput(view)) { submitAnswer(); return; }
    if (!desktop.matches) return;
    const value = command.value.trim();
    const choice = !value && view.choices.length === 1 ? view.choices[0] : /^[1-9][0-9]*$/.test(value) ? view.choices.find(item => item.number === Number(value)) : null;
    if (!choice) error.textContent = view.choices.length === 1 ? "Trykk Enter uten å skrive et nummer, eller klikk på valget for å gå videre." : "Skriv nummeret på et av valgene som vises.";
    else if (!choice.enabled) error.textContent = choice.disabledReason;
    else choose(view, choice);
  });
  command.addEventListener("keydown", event => { if (event.key === "Enter" && (event.repeat || event.isComposing || commandInput.isComposing())) event.preventDefault(); });
  const rootKeyDown = event => {
    if (disposed || event.defaultPrevented || event.key !== "Enter" || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !game) return;
    if (typing) {
      if (event.target?.tagName?.toUpperCase() === "BUTTON") return;
      event.preventDefault(); if (!event.repeat) finishTyping(); return;
    }
    if (!desktop.matches || isInput(view) || view.choices.length !== 1 || ["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(event.target?.tagName?.toUpperCase())) return;
    event.preventDefault(); if (!event.repeat && view.choices[0].enabled) choose(view, view.choices[0]);
  };
  root.addEventListener("keydown", rootKeyDown);
  skip.addEventListener("click", () => { finishTyping(); if (!desktop.matches && !isInput(view) && view.type !== "end") choices.querySelector("button:not(:disabled)")?.focus({ preventScroll: true }); });
  restart.addEventListener("click", () => start());
  const motionChanged = event => { if (event.matches) finishTyping(); };
  const desktopChanged = () => { if (view) updatePromptVisibility(); };
  motion.addEventListener?.("change", motionChanged); desktop.addEventListener?.("change", desktopChanged);
  return {
    start,
    showError(message) { error.textContent = message; loading.hidden = true; },
    dispose() { disposed = true; stopTyping(); commandInput.dispose(); root.removeEventListener?.("keydown", rootKeyDown); motion.removeEventListener?.("change", motionChanged); desktop.removeEventListener?.("change", desktopChanged); },
  };
}
