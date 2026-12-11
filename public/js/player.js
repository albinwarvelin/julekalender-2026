import { formatNumber } from "./numbers.js";
import { inputValues, isInput } from "./variables.js";
import { createConsoleInput } from "./input-form.js";
import { renderSeed } from "./seed-view.js";
import { createTextWriter } from "./text.js";
import { typingFrames } from "./typing.js";
import { createLeaderboardView } from "./leaderboard-view.js";

// The published game and editor use the same DOM, controls and transcript.
export function createPlayer(root, { createGame, animate = true, idPrefix = "", scroller, onClose, leaderboard = null } = {}) {
  function element(tag, text = "", className = "", id) {
    const node = document.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    if (id) node.id = idPrefix + id;
    return node;
  }
  root.replaceChildren();
  const consoleRoot = element("section", "", "console-player"); root.append(consoleRoot);
  consoleRoot.tabIndex = -1;
  const header = element("header", "", "game-header");
  header.append(element("h1", onClose ? "O-DAG SIMULATOR / TESTSPILL" : "O-DAG SIMULATOR"));
  const restart = element("button", "[ Start på nytt ]", "text-button", "restart"); restart.type = "button"; restart.hidden = true;
  header.append(restart);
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
  let questionIndex = 0, answers = {}, questionShown = false, choiceButtons = [];
  let tap = null, suppressedClick = null;
  let leaderboardOpen = false, startSequence = 0;
  const boardButton = leaderboard ? element("button", "[ Toppliste ]", "text-button") : null;
  if (boardButton) { boardButton.type = "button"; boardButton.hidden = true; header.append(boardButton); }
  const board = leaderboard ? createLeaderboardView(consoleRoot, {
    service: leaderboard, desktop,
    onOpen() { leaderboardOpen = true; if (typing) finishTyping(); interaction.hidden = true; updatePromptVisibility(); },
    onClose() { leaderboardOpen = false; if (ready) { renderControls(); focusControls(); } },
    onRestart: () => start(),
  }) : null;
  boardButton?.addEventListener("click", () => board.show());

  function prefixParts(prefix, parts) { return parts && [{ text: prefix, highlight: false }, ...parts]; }
  function writeText(node, text, parts) { createTextWriter(node, text, parts).write(); return node; }
  function proseWriter(node, text, parts, pauseBefore = 0) { return { ...createTextWriter(node, text, parts), paced: true, pauseBefore }; }

  function followOutput(write) {
    const follow = scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
    write();
    if (follow) scroller.scrollTop = scroller.scrollHeight;
  }
  function stopTyping() { clearTimeout(timer); typing = null; }
  function focusControls() {
    if (!ready) return;
    if (view.type === "end") restart.focus({ preventScroll: true });
    else if (!commandForm.hidden) { command.focus({ preventScroll: true }); commandInput.update(); }
  }
  function finishTyping() {
    if (!typing) return;
    const job = typing;
    followOutput(() => {
      job.write(); stopTyping(); scene.setAttribute("aria-busy", "false"); interaction.setAttribute("aria-busy", "false");
      ready = true; job.done();
    });
    focusControls();
  }
  function playOutput(writers, done) {
    stopTyping(); ready = false; interaction.hidden = true; command.disabled = true;
    scene.setAttribute("aria-busy", "true"); interaction.setAttribute("aria-busy", "true");
    updatePromptVisibility();
    const job = {
      length: writers.reduce((sum, writer) => sum + writer.length, 0), done,
      write(count = Infinity) {
        for (const writer of writers) {
          if (count > 0 && writer.reveal) { writer.reveal(); writer.reveal = null; }
          writer.write(count); count -= writer.length;
        }
      },
    };
    typing = job;
    if (!animate || motion.matches || !job.length) { finishTyping(); return; }
    const frames = typingFrames(writers);
    let frameIndex = 0;
    const active = document.activeElement;
    if (desktop.matches && (!active || active === document.body || consoleRoot.contains(active))) consoleRoot.focus({ preventScroll: true });
    function tick() {
      if (typing !== job || disposed) return;
      const frame = frames[frameIndex++];
      followOutput(() => job.write(frame.position));
      if (frame.position >= job.length) finishTyping(); else timer = setTimeout(tick, frame.delay);
    }
    tick();
  }
  function renderScene(previous) {
    ready = false; questionIndex = 0; answers = {}; questionShown = false;
    const writers = [];
    interaction.hidden = true; command.disabled = true; choices.replaceChildren();
    scene = element("article", "", "scene"); scene.setAttribute("aria-busy", "true");
    if (previous) {
      const divider = element("p", "-".repeat(256), "scene-divider");
      divider.setAttribute("aria-hidden", "true"); scene.append(divider);
    }
    // Earlier snapshots remain complete and immutable in the scrollback.
    for (const node of [clock, stats, score]) if (node) node.id = "";
    const meta = element("p", "", "scene-meta");
    clock = element("span", view.time ? `Klokken ${view.time}` : "", "", "clock"); clock.hidden = !view.time;
    const locationPrefix = view.time && view.location ? " · " : "";
    const location = element("span");
    meta.append(clock, location);
    writers.push(createTextWriter(clock, clock.textContent), createTextWriter(location, locationPrefix + (view.location ?? ""), prefixParts(locationPrefix, view.locationParts)));
    meta.hidden = !view.time && !view.location; scene.append(meta);
    stats = element("div", "", "console-status", "stats"); stats.setAttribute("aria-label", "Stats og endringer ved denne hendelsen");
    const values = [...view.stats, { id: "$score", label: "Poeng", value: view.score }];
    const totals = [], changes = [];
    for (const stat of values) {
      const column = element("div", "", "stat-column");
      const total = element("span", `${stat.label}: ${formatNumber(stat.value)}`, "stat-total", stat.id === "$score" ? "score" : undefined);
      if (stat.id === "$score") score = total;
      const before = stat.id === "$score" ? previous?.score : previous?.stats.find(item => item.id === stat.id)?.value;
      const delta = before === undefined ? 0 : stat.value - before;
      const text = formatNumber(delta) === formatNumber(0) ? "" : `${delta > 0 ? "+" : ""}${formatNumber(delta)}`;
      const change = element("span", text, `stat-delta${text && delta < 0 ? " negative" : ""}`); change.style.paddingLeft = `${stat.label.length + 2}ch`;
      // Reserve both rows so partial output cannot move neighbouring stats.
      column.style.minWidth = `${Math.max(Array.from(total.textContent).length, stat.label.length + 2 + Array.from(text).length)}ch`;
      if (text) change.setAttribute("aria-label", `Endring i ${stat.label}: ${text}`);
      column.append(total, change); stats.append(column);
      totals.push(createTextWriter(total, total.textContent)); changes.push(createTextWriter(change, text));
    }
    writers.push(...totals, ...changes);
    scene.append(stats);
    const output = element("p", "", "scene-text"); scene.append(output); transcript.append(scene);
    writers.push(proseWriter(output, view.text, view.textParts));
    if (isInput(view)) appendQuestion(writers);
    prepareChoices(writers);
    if (view.type === "end") board?.prepare(game.getState());
    playOutput(writers, () => {
      renderControls(); renderSeed(scene, view.seed, "text-button ascii-button");
      if (view.type === "end") board?.complete();
    });
  }
  function updatePromptVisibility() {
    commandForm.hidden = leaderboardOpen || !ready || view.type === "end" || (!desktop.matches && !(isInput(view) && view.fields.length));
    command.disabled = commandForm.hidden;
    mobileSubmit.hidden = desktop.matches || !isInput(view) || !view.fields.length;
    commandInput.update();
  }
  function appendQuestion(writers) {
    const field = view.fields[questionIndex];
    if (!field || questionShown) return;
    const question = element("p", "", "question"); scene.append(question);
    writers.push(proseWriter(question, field.prompt, field.promptParts, questionIndex ? 150 : 300));
    questionShown = true;
  }
  function askQuestion() {
    const field = view.fields[questionIndex];
    command.value = field ? String(field.value) : "";
    command.name = field?.variable ?? "";
    command.inputMode = field?.type === "number" ? "decimal" : "text";
    command.enterKeyHint = field && questionIndex < view.fields.length - 1 ? "next" : "send";
    command.placeholder = "";
    command.setAttribute("aria-label", field?.prompt ?? "Trykk Enter for å gå videre");
    commandInput.update();
  }
  function prepareChoices(writers) {
    const actions = isInput(view) ? (view.fields.length ? [] : [{ text: "Fortsett", enabled: true }]) : view.choices;
    const single = actions.length === 1;
    const width = single ? "[Enter] ".length : `[${actions.length}] `.length;
    choiceButtons = [];
    for (const [index, choice] of actions.entries()) {
      const prefix = `[${single ? "Enter" : choice.number}] `;
      const item = element("li"), button = element("button", "", "choice-button");
      const marker = element("span", "", "choice-marker"), text = element("span", "", "choice-text");
      button.style.gridTemplateColumns = `${width}ch minmax(0, 1fr)`;
      button.type = "button"; button.disabled = true; item.hidden = true;
      const current = view;
      button.addEventListener("click", () => {
        if (isInput(current)) { if (current === view) submitAnswer(); }
        else choose(current, choice);
      });
      button.append(marker, text); item.append(button); choices.append(item);
      choiceButtons.push({ button, enabled: choice.enabled });
      const markerWriter = createTextWriter(marker, prefix);
      markerWriter.pauseBefore = index ? 150 : 400;
      markerWriter.reveal = () => { interaction.hidden = false; item.hidden = false; };
      writers.push(markerWriter, proseWriter(text, choice.text, choice.textParts));
      const note = choice.enabled ? choice.hint : choice.disabledReason;
      if (note) {
        const label = choice.enabled ? "Hint: " : "Utilgjengelig: ";
        const row = element("span", "", "choice-note", `choice-note-${index + 1}`);
        const noteLabel = element("span", "", "choice-note-label"), noteText = element("span");
        row.hidden = true; row.style.marginLeft = `${width}ch`;
        row.style.gridTemplateColumns = `${label.length}ch minmax(0, 1fr)`;
        row.append(noteLabel, noteText); item.append(row);
        button.setAttribute("aria-describedby", idPrefix + `choice-note-${index + 1}`);
        const labelWriter = createTextWriter(noteLabel, label);
        labelWriter.reveal = () => { row.hidden = false; };
        writers.push(labelWriter, proseWriter(noteText, note, choice.enabled ? choice.hintParts : choice.disabledReasonParts));
      }
    }
  }
  function renderControls() {
    interaction.hidden = leaderboardOpen || view.type === "end";
    for (const { button, enabled } of choiceButtons) button.disabled = !enabled;
    if (isInput(view)) {
      askQuestion();
    } else {
      command.value = ""; command.name = ""; command.inputMode = "numeric"; command.enterKeyHint = "send"; command.placeholder = "";
      const single = view.choices.length === 1;
      command.setAttribute("aria-label", single ? "Trykk Enter for å gå videre" : "Skriv nummeret på et valg og trykk Enter");
    }
    updatePromptVisibility();
  }
  function advance() {
    const previous = view; view = game.getView();
    error.textContent = ""; command.value = "";
    followOutput(() => renderScene(previous));
  }
  function choose(current, choice) {
    if (disposed || leaderboardOpen || !ready) return;
    try {
      game.choose({ nodeId: current.nodeId, revision: current.revision, choiceId: choice.id });
      followOutput(() => { scene.append(writeText(element("p", "", "decision"), `> ${choice.text}`, prefixParts("> ", choice.textParts))); advance(); });
    } catch (failure) { error.textContent = failure.message; }
  }
  function submitAnswer() {
    if (disposed || leaderboardOpen || !ready || !isInput(view) || commandInput.isComposing()) return;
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
        else {
          questionIndex++; questionShown = false;
          const writers = []; appendQuestion(writers);
          playOutput(writers, renderControls);
        }
      });
    } catch (failure) { error.textContent = failure.message; }
  }
  function start(initialGame) {
    if (disposed) return;
    const sequence = ++startSequence;
    stopTyping(); ready = false; board?.reset(); tap = null; suppressedClick = null;
    if (boardButton) boardButton.hidden = true;
    function activate(next) {
      if (disposed || sequence !== startSequence) return;
      game = next; view = game.getView(); transcript.replaceChildren();
      error.textContent = ""; command.value = ""; loading.hidden = true; restart.hidden = false; restart.disabled = false;
      if (boardButton) boardButton.hidden = !leaderboard.session?.showLeaderboardOnStart;
      followOutput(() => renderScene());
    }
    const next = initialGame ?? createGame();
    if (!next?.then) { activate(next); return; }
    loading.textContent = "Starter runden …"; loading.hidden = false; interaction.hidden = true; restart.disabled = true;
    return next.then(activate, failure => {
      if (disposed || sequence !== startSequence) return;
      loading.hidden = true; restart.disabled = false; error.textContent = `Kunne ikke starte spillet. ${failure.message}`;
    });
  }
  commandForm.addEventListener("submit", event => {
    event.preventDefault();
    if (disposed || leaderboardOpen || !game || !ready || view.type === "end" || commandInput.isComposing()) return;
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
    if (disposed || leaderboardOpen || event.defaultPrevented || event.key !== "Enter" || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !game) return;
    if (typing) {
      if (event.target?.tagName?.toUpperCase() === "BUTTON") return;
      event.preventDefault(); if (!event.repeat) finishTyping(); return;
    }
    if (!desktop.matches || isInput(view) || view.choices.length !== 1 || ["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(event.target?.tagName?.toUpperCase())) return;
    event.preventDefault(); if (!event.repeat && view.choices[0].enabled) choose(view, view.choices[0]);
  };
  root.addEventListener("keydown", rootKeyDown);
  const eventTime = event => event.timeStamp ?? performance.now();
  const pointerDown = event => {
    suppressedClick = null;
    if (disposed || !typing || event.pointerType !== "touch" || event.isPrimary === false || header.contains(event.target) || commandForm.contains(event.target)) { tap = null; return; }
    tap = { id: event.pointerId, x: event.clientX, y: event.clientY, time: eventTime(event), job: typing };
  };
  const pointerMove = event => {
    if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10) tap = null;
  };
  const pointerCancel = () => { tap = null; };
  const pointerUp = event => {
    const gesture = tap; tap = null;
    if (!gesture || gesture.id !== event.pointerId || disposed) return;
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) return;
    // The following click may target a choice enabled by finishTyping().
    // Consume it even if the animation finished while the finger was down.
    suppressedClick = { id: gesture.id, time: eventTime(event) };
    if (eventTime(event) - gesture.time > 500 || globalThis.getSelection?.()?.isCollapsed === false) return;
    if (typing === gesture.job) finishTyping();
  };
  const clickCapture = event => {
    if (!suppressedClick || event.detail === 0 || (event.pointerType && event.pointerType !== "touch")) return;
    const elapsed = eventTime(event) - suppressedClick.time;
    if (elapsed < 0 || elapsed > 700) { suppressedClick = null; return; }
    if (event.pointerId !== undefined && event.pointerId >= 0 && event.pointerId !== suppressedClick.id) return;
    suppressedClick = null; event.preventDefault(); event.stopImmediatePropagation();
  };
  const pointerListeners = { pointerdown: pointerDown, pointermove: pointerMove, pointerup: pointerUp, pointercancel: pointerCancel };
  for (const [name, listener] of Object.entries(pointerListeners)) root.addEventListener(name, listener, { capture: true, passive: true });
  root.addEventListener("click", clickCapture, true);
  restart.addEventListener("click", () => start());
  const motionChanged = event => { if (event.matches) finishTyping(); };
  const desktopChanged = () => { if (view) updatePromptVisibility(); };
  motion.addEventListener?.("change", motionChanged); desktop.addEventListener?.("change", desktopChanged);
  return {
    start,
    showError(message) { error.textContent = message; loading.hidden = true; },
    dispose() {
      disposed = true; stopTyping(); tap = null; suppressedClick = null; commandInput.dispose(); board?.dispose();
      root.removeEventListener?.("keydown", rootKeyDown); root.removeEventListener?.("click", clickCapture, true);
      for (const [name, listener] of Object.entries(pointerListeners)) root.removeEventListener?.(name, listener, true);
      motion.removeEventListener?.("change", motionChanged); desktop.removeEventListener?.("change", desktopChanged);
    },
  };
}
