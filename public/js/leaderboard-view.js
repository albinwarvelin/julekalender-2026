import { formatNumber } from "./numbers.js";
import { createConsoleInput } from "./input-form.js";

// End-of-game commands live outside the engine: reading routes never plays one.
export function createLeaderboardView(parent, { service, desktop, onOpen, onClose, onRestart }) {
  function element(tag, text = "", className = "") {
    const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node;
  }
  const panel = element("section", "", "leaderboard-panel"); panel.setAttribute("aria-label", "Toppliste"); panel.hidden = true;
  const status = element("p"); status.setAttribute("role", "status");
  const content = element("div"), actions = element("div", "", "leaderboard-actions");
  const error = element("p", "", "input-error"); error.id = "leaderboard-error"; error.setAttribute("role", "alert");
  let form, cursor, command, submit;
  panel.append(status, content, actions, error); parent.append(panel);
  let generation = 0, mode = "list", full = false, entries = [], own = null, selected = null, state, round, pending = null, busy = false, ended = false;
  function button(parent, label, handler) {
    const node = element("button", label); node.type = "button"; node.addEventListener("click", () => { if (!busy) handler(); }); parent.append(node); return node;
  }
  function prompt() {
    if (!form) {
      form = element("form", "", "console-command"); form.autocomplete = "off";
      cursor = createConsoleInput(form, { id: "leaderboard-command", errorId: error.id }); command = cursor.input;
      submit = element("button", "[ Enter ]", "mobile-submit"); submit.type = "submit"; form.append(submit); panel.append(form);
      form.addEventListener("submit", handleSubmit);
      command.addEventListener("keydown", event => { if (event.key === "Enter" && (event.repeat || event.isComposing || cursor.isComposing())) event.preventDefault(); });
    }
    form.hidden = busy || (!desktop.matches && mode !== "surname"); submit.hidden = desktop.matches || mode !== "surname";
    command.disabled = form.hidden; command.inputMode = "text";
    command.setAttribute("aria-label", mode === "surname" ? "Etternavn, eller tomt for bare fornavn" : mode === "spoiler" ? "Skriv ja eller nei" : "Skriv plassnummer, toppliste, etternavn, tilbake eller omstart");
    cursor.update();
  }
  function focus() { prompt(); if (!form.hidden) { command.focus({ preventScroll: true }); cursor.update(); } }
  function open() { panel.hidden = false; onOpen(); }
  function menu() {
    actions.replaceChildren();
    if (mode !== "list") button(actions, "[ Tilbake til topplisten ]", () => showList(full));
    else if (!full) button(actions, "[ Toppliste ]", () => showList(true));
    if (ended && own && mode === "list") button(actions, "[ Legg til etternavn ]", askSurname);
    if (!ended) button(actions, "[ Tilbake til spillet ]", close);
    else button(actions, "[ Spill på nytt ]", onRestart);
  }
  async function request(work, apply, retry) {
    const current = ++generation; busy = true; error.textContent = ""; menu(); prompt();
    try { const result = await work(); if (current !== generation) return; apply(result); }
    catch (failure) {
      if (current !== generation) return;
      error.textContent = failure.message;
      if (retry) button(actions, "[ Prøv igjen ]", retry);
    } finally { if (current === generation) { busy = false; focus(); } }
  }
  function renderList() {
    content.replaceChildren(); mode = "list";
    status.textContent = own ? `Lagret som ${own.name}: ${formatNumber(own.score)} poeng.` : "";
    content.append(element("p", full ? "Toppliste" : "Topp 3"));
    if (!entries.length) content.append(element("p", "Ingen fullførte runder ennå."));
    for (const entry of entries) button(content, `[${entry.rank}] ${entry.name} · ${formatNumber(entry.score)} poeng`, () => warn(entry));
    menu();
  }
  function showList(all = false) {
    open(); full = all; mode = "list"; status.textContent = "Laster topplisten …"; content.replaceChildren(); menu();
    return request(() => service.list(full), data => { entries = data.entries; renderList(); }, () => showList(full));
  }
  function warn(entry) {
    selected = entry; mode = "spoiler"; content.replaceChildren(); actions.replaceChildren();
    content.append(element("p", `Spoilervarsel: Ruten til ${entry.name} avslører hendelser i historien. Vil du vise den?`));
    button(actions, "[ Ja, vis ruten ]", showRoute); button(actions, "[ Nei, tilbake ]", () => { renderList(); focus(); }); focus();
  }
  function showRoute() {
    const entry = selected; mode = "route"; status.textContent = "Laster ruten …"; content.replaceChildren(); menu();
    return request(() => service.route(entry.id), data => {
      status.textContent = `Ruten til ${entry.name}`; content.replaceChildren();
      for (const [index, title] of data.titles.entries()) content.append(element("p", `${index + 1}. ${title}`)); menu();
    }, showRoute);
  }
  function askSurname() {
    mode = "surname"; status.textContent = "Etternavn (valgfritt). Tomt svar bruker bare fornavn."; content.replaceChildren(); menu(); focus(); command.value = ""; cursor.update();
  }
  function saveSurname(value) {
    status.textContent = "Lagrer navnet …";
    return request(() => service.surname(value, round), data => { own = data.entry; showList(full); }, () => saveSurname(value));
  }
  function save() {
    status.textContent = "Lagrer runden …"; content.replaceChildren(); actions.replaceChildren(); menu();
    return request(async () => {
      if (!pending) return service.finish(state, round);
      const current = pending, result = await current; if (pending === current) pending = null;
      if (result.error) throw result.error; return result.data;
    }, data => { own = data.entry; showList(false); }, save);
  }
  function close() { generation++; busy = false; panel.hidden = true; command.value = ""; onClose(); }
  function handleSubmit(event) {
    event.preventDefault(); if (busy || panel.hidden || cursor.isComposing()) return;
    const value = command.value.trim(), lower = value.toLocaleLowerCase("nb-NO"); command.value = ""; error.textContent = "";
    if (mode === "surname") saveSurname(value);
    else if (mode === "spoiler") {
      if (["ja", "j"].includes(lower)) showRoute();
      else if (["nei", "n", "tilbake"].includes(lower)) { renderList(); focus(); }
      else error.textContent = "Skriv ja for å vise ruten, eller nei for å gå tilbake.";
    } else if (lower === "toppliste" || lower === "tilbake" && ended) showList(true);
    else if (lower === "tilbake" && !ended) close();
    else if (lower === "etternavn" && ended && own) askSurname();
    else if (lower === "omstart" && ended) onRestart();
    else if (mode === "list" && /^[1-9][0-9]*$/.test(value)) {
      const entry = entries.find(entry => entry.rank === Number(value));
      if (entry) warn(entry); else error.textContent = "Velg et plassnummer som vises i listen.";
    } else error.textContent = "Skriv et plassnummer eller toppliste. Du kan også bruke tekstknappene.";
    cursor.update();
  }
  return {
    reset() {
      generation++; busy = false; ended = false; own = null; entries = []; state = null; round = null; pending = null; mode = "list"; panel.hidden = true;
      cursor?.dispose(); form = cursor = command = submit = null; panel.replaceChildren(status, content, actions, error);
      content.replaceChildren(); actions.replaceChildren(); error.textContent = ""; onClose();
    },
    prepare(snapshot) {
      state = snapshot; round = service.session;
      if (round) pending = service.finish(snapshot, round).then(data => ({ data }), error => ({ error }));
    },
    complete() {
      ended = true; open();
      if (!round) { status.textContent = "Runden ble ikke registrert på topplisten."; error.textContent = service.error || "Ingen serverforbindelse ved spillstart."; menu(); prompt(); return; }
      save();
    },
    show: () => showList(true),
    dispose() { generation++; cursor?.dispose(); },
  };
}
