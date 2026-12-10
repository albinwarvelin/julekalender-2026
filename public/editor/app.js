import { describeIssue, pointerKey, TODO_TEXT, validateStory, validateStorySteps } from "../js/validation.js";
import { createEditor, defaultCondition, DRAFT_KEY, exportProject, exportStory, layoutGraph, LAYOUT_VERSION, links, newStory, parseStory, readDraft, saveDraft, startPreview } from "./model.js";
import { createGraph } from "./graph.js";
import { initPanels } from "./panels.js";
import { formatNumber } from "../js/numbers.js";
import { createCollaboration } from "./collaboration.js";
import { USERS } from "./shared-model.js";
import { isInput } from "../js/variables.js";
import { createPlayer } from "../js/player.js";
import { savePlayerPreview } from "../js/preview.js";
import { createBackgroundTask } from "./background.js";
import { conditionExpression } from "../js/conditions.js";

const $ = id => document.getElementById(id);
const types = { scene: "Hendelse", check: "Betingelse", random: "Tilfeldighet", end: "Slutt", start: "Start", input: "Inndata" };
const choiceSummaries = new Map(), openChoices = new Set();
const nodeListItems = new Map();
let editor;
let selected;
let rawDraft;
let validation;
let validationTimer;
let draftTimer, overviewFrame, textAreaFrame;
const WRITE_PAUSE = 300;
let textInputEvent = false, typingPending = false;
const pendingTextAreas = new Set(), composingInputs = new Set();
const validationTask = createBackgroundTask({ canRun: () => !typingPending && !composingInputs.size && !graph.isInteracting() });
let storageFailed = false;
let previewPlayer;
let previewStory;
let nodeError;
let collaboration = null;
let sharedUser = null;
let sharedActivity = [];
let localSnapshot;
let chosenUser;
let selectedSignature;
let nodeListSignature;
let settingsSignature;
let parameterSection = "variables";
const expandedParameters = new Set(), parameterSummaries = new Map();
const fields = new Map();
let fieldSequence = 0;
const textAreas = new Map();
function growTextArea(input) {
  if (!input.clientWidth) return;
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight + 2}px`;
}
function queueTextArea(input) {
  pendingTextAreas.add(input);
  if (textAreaFrame !== undefined) return;
  textAreaFrame = requestAnimationFrame(() => {
    textAreaFrame = undefined;
    const inputs = [...pendingTextAreas].filter(input => input.isConnected !== false && input.clientWidth);
    pendingTextAreas.clear();
    for (const input of inputs) input.style.height = "auto";
    const heights = inputs.map(input => input.scrollHeight + 2);
    inputs.forEach((input, index) => { input.style.height = `${heights[index]}px`; });
  });
}
const textAreaObserver = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (textAreas.get(target) === target.clientWidth) continue;
    textAreas.set(target, target.clientWidth); queueTextArea(target);
  }
}) : null;
const fieldKeys = { "Tittel": "title", "Blokk-ID": "id", "Hendelsestekst": "text", "Klokkeslett": "time", "Sted": "location", "Tekst på valget": "text", "Valg-ID": "id", "Utfalls-ID": "id", "Neste blokk": "next", "Risikohint (valgfritt)": "hint", "Tilgang til valget": "availableIf", "Sammenligning": "op", "Verdi": "value", "Flaggverdi": "value", "Historiens tittel": "title", "Historie-ID": "id", "Innholdsversjon": "version", "Beskrivelse": "description", "Startblokk": "start", "Visningsnavn": "label", "Nedre grense": "min", "Øvre grense": "max" };

function fieldAt(path) {
  return fields.get(path) ?? [...fields].filter(([key]) => path.startsWith(key + "/")).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
}
function markFields() {
  for (const { input, error } of fields.values()) { input.setAttribute("aria-invalid", "false"); error.textContent = ""; }
  for (const issue of validation?.errors ?? []) {
    const target = fieldAt(issue.path);
    if (target) { target.input.setAttribute("aria-invalid", "true"); target.error.textContent = issue.message; }
  }
}
function goToIssue(issue) {
  $("validation").open = true;
  const match = /^\/nodes\/(\d+)/.exec(issue.path);
  if (match) select(story().nodes[Number(match[1])].id, true);
  else if (/^\/(variables|stats|initialState\/(stats|flags|variables))\b/.test(issue.path)) openVariables(issue.path.includes("/stats") ? "stats" : issue.path.includes("/flags") ? "flags" : "variables");
  else openSettings();
  markFields();
  const target = fieldAt(issue.path);
  if (!target) {
    const message = match ? nodeError : $($("variables-dialog").open ? "variables-error" : "settings-error");
    message.textContent = issue.message; message.tabIndex = -1;
    message.focus({ preventScroll: true }); message.scrollIntoView({ block: "nearest" });
    return;
  }
  for (let parent = target.input.parentElement; parent; parent = parent.parentElement) if (parent.tagName.toLowerCase() === "details") parent.open = true;
  target.input.focus({ preventScroll: true });
  target.input.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function el(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(parent, text, action, className = "") {
  const node = el("button", text, className);
  node.type = "button";
  node.addEventListener("click", () => attempt(action));
  parent.append(node);
  return node;
}
function attempt(action) {
  for (const id of ["notice", "settings-error", "variables-error"]) if ($(id).textContent) $(id).textContent = "";
  try { return action(); } catch (error) {
    $($("variables-dialog").open ? "variables-error" : $("settings-dialog").open ? "settings-error" : "notice").textContent = error.message;
  }
}
function field(parent, label, value, action, { type = "text", options, area = false, compact = false, commit = false, path, tip } = {}) {
  const wrapper = el("label", "", "field");
  wrapper.append(el("span", label));
  const input = document.createElement(options ? "select" : area ? "textarea" : "input");
  if (options) {
    const entries = [...options];
    if (!entries.some(([id]) => String(id) === String(value))) entries.push([value, `Mangler: ${value}`]);
    for (const [id, name] of entries) {
      const option = el("option", name); option.value = id; input.append(option);
    }
  } else if (!area) input.type = type;
  if (type === "number") input.step = "any";
  input.value = value ?? "";
  input.addEventListener(options || commit ? "change" : "input", () => {
    if (area) queueTextArea(input);
    if (type === "number" && !Number.isFinite(Number(input.value))) return;
    const previous = textInputEvent; textInputEvent = !options && !commit;
    try { attempt(() => action(type === "number" ? Number(input.value) : input.value)); }
    finally { textInputEvent = previous; }
  });
  input.addEventListener("compositionstart", () => composingInputs.add(input));
  input.addEventListener("compositionend", () => composingInputs.delete(input));
  input.addEventListener("blur", () => { composingInputs.delete(input); if (typingPending) settleEdits(); });
  wrapper.append(input); parent.append(wrapper);
  if (area) {
    input.rows = compact ? 2 : 5;
    if (compact) input.className = "compact-text";
    for (const previous of textAreas.keys()) if (previous.isConnected === false) { textAreaObserver?.unobserve(previous); textAreas.delete(previous); }
    textAreas.set(input, input.clientWidth); growTextArea(input); textAreaObserver?.observe(input);
  }
  path ??= parent.dataset.path !== undefined && fieldKeys[label] ? `${parent.dataset.path}/${fieldKeys[label]}` : undefined;
  if (path) {
    const error = el("span", "", "field-error");
    error.id = `field-error-${fieldSequence++}`;
    input.setAttribute("aria-describedby", error.id);
    wrapper.append(error); fields.set(path, { input, error });
  }
  if (tip) {
    const hint = helpTip(parent, `Hjelp: ${label}`, ...[tip].flat());
    input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), hint.id].filter(Boolean).join(" "));
  }
  return input;
}
function group(parent, title) {
  const node = el("fieldset"); if (parent.dataset.path !== undefined) node.dataset.path = parent.dataset.path;
  node.append(el("legend", title)); parent.append(node); return node;
}
function help(parent, text) { parent.append(el("p", text, "help")); }
function helpTip(parent, label, ...paragraphs) {
  const wrapper = el("div", "", "help-tip");
  const trigger = el("button", "?", "help-tip-trigger"); trigger.type = "button";
  const content = el("div", "", "help-tip-content"); content.id = `help-tip-${fieldSequence++}`;
  trigger.setAttribute("aria-label", label); trigger.setAttribute("aria-describedby", content.id);
  content.setAttribute("role", "tooltip");
  for (const text of paragraphs) content.append(el("p", text));
  trigger.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    wrapper.dataset.dismissed = "true"; event.preventDefault(); event.stopPropagation();
  });
  for (const event of ["mouseenter", "focus"]) trigger.addEventListener(event, () => { delete wrapper.dataset.dismissed; });
  wrapper.append(trigger, content); parent.append(wrapper); return content;
}
function story() { return editor.read().story; }
function nodeSignature(node) { const data = story(); return JSON.stringify([node, data.variables ?? {}, data.stats, Object.keys(data.initialState.flags)]); }
function nodeOptions() { return [["", "Velg neste blokk …"], ...story().nodes.map(node => [node.id, `${node.title || node.id} (${node.id})`])]; }
function persist() {
  clearTimeout(draftTimer); draftTimer = undefined;
  if (sharedUser) return;
  try {
    saveDraft(localStorage, editor.read());
    storageFailed = false;
    $("save-status").textContent = "Utkast lagret i denne nettleseren · Bruk Lagre prosjekt for å beholde en fil";
  } catch {
    storageFailed = true;
    $("save-status").textContent = "Utkastet kunne ikke lagres i nettleseren. Bruk Lagre prosjekt før du lukker siden.";
  }
}
function queueOverview() {
  if (overviewFrame !== undefined) return;
  overviewFrame = requestAnimationFrame(() => {
    overviewFrame = undefined;
    // A final keystroke may be queued when the user starts drawing a link.
    // Keep that interaction intact and apply the preview after it finishes.
    if (typingPending || composingInputs.size || graph.isInteracting()) { queueOverview(); return; }
    renderOverview(true);
  });
}
function stopTyping() {
  typingPending = false;
  clearTimeout(validationTimer); validationTimer = undefined;
}
function queueValidation() {
  const data = story();
  validationTask.start((function* () {
    const result = yield* validateStorySteps(data);
    const items = yield* validationItems(result, data);
    return { result, items };
  })(), ({ result, items }) => showValidation(result, items));
}
function settleEdits() {
  stopTyping();
  collaboration?.resume();
  queueOverview(); queueValidation();
}
function updateHistoryButtons() {
  $("undo").disabled = !editor.canUndo(); $("redo").disabled = !editor.canRedo();
  $("variables-undo").disabled = !editor.canUndo(); $("variables-redo").disabled = !editor.canRedo();
}
function changed(rebuild = false, typing = false) {
  validationTask.cancel(); graph.cancelBackground(); graph.cancelLayout();
  if (overviewFrame !== undefined) cancelAnimationFrame(overviewFrame);
  overviewFrame = undefined;
  if (sharedUser) collaboration.changed();
  else if (typing) {
    clearTimeout(draftTimer); draftTimer = setTimeout(persist, 350);
    if (!storageFailed) $("save-status").textContent = "Ulagrede endringer · Lagrer utkast automatisk …";
  } else persist();
  stopTyping();
  if (typing) { typingPending = true; updateHistoryButtons(); }
  else renderOverview();
  if (rebuild) { renderNode(); markFields(); }
  for (const [index, summary] of choiceSummaries) {
    const choice = story().nodes.find(node => node.id === selected)?.choices?.[index];
    if (choice) { summary.children[0].textContent = `Valg ${index + 1} – ${choice.text}`; summary.children[1].textContent = effectSummary(choice.effects); }
  }
  selectedSignature = nodeSignature(story().nodes.find(node => node.id === selected));
  settingsSignature = metadataSignature();
  validationTimer = setTimeout(settleEdits, WRITE_PAUSE);
}
function editNode(edit, key, rebuild = false) {
  editor.changeNode(selected, edit, `${selected}/${key}`);
  changed(rebuild, textInputEvent && !rebuild);
}
function select(id, center = false) {
  if (typingPending) { stopTyping(); queueValidation(); }
  selected = id; editor.endGroup();
  collaboration?.selected(id);
  renderOverview(); renderNode(); markFields();
  if (center) graph.center(id);
}
const graph = createGraph({
  viewport: $("graph-viewport"), canvas: $("graph-canvas"), world: $("graph-world"), zoomLabel: $("zoom-label"),
  onSelect: id => select(id),
  canUpdate: () => !typingPending && !composingInputs.size,
  onError(error, { nodeId } = {}) {
    const message = `Grafberegning feilet: ${error.message}`;
    if (!nodeId) { $("notice").textContent = message; return; }
    const link = el("button", `${message} Trykk for å vise blokken.`, "graph-error-link"); link.type = "button";
    link.addEventListener("click", () => { if (story().nodes.some(node => node.id === nodeId)) select(nodeId, true); });
    $("notice").replaceChildren(link);
  },
  onMove(id, position) {
    graph.cancelLayout();
    editor.move(id, position);
    if (sharedUser) collaboration.changed(); else persist();
    updateHistoryButtons();
  },
  onConnect(id, index, targetId) {
    attempt(() => {
      editor.connect(id, index, targetId);
      selected = id; changed(true);
    });
  },
});
initPanels({ workspace: $("workspace"), left: $("resize-left"), right: $("resize-right") });

function duplicateSelected() {
  selected = editor.duplicate(selected, node => graph.place(node)); changed(true);
}
function deleteSelected() {
  const incoming = links(story()).filter(link => link.to === selected && link.from !== selected).length;
  try { editor.remove(selected); }
  catch (error) {
    nodeError.textContent = error.message + (story().start === selected ? " Velg en annen blokk og trykk «Bruk som start» hvis du vil bytte startblokk." : "");
    return;
  }
  selected = story().start; changed(true); renderValidation();
  $("notice").textContent = `Blokken er slettet. ${incoming ? `${incoming} innkommende kobling${incoming === 1 ? "" : "er"} er tømt; velg ny neste blokk for disse.` : ""} Du kan angre med Ctrl+Z.`;
}

function renderOverview(background = false) {
  if (overviewFrame !== undefined) cancelAnimationFrame(overviewFrame);
  overviewFrame = undefined;
  const snapshot = editor.read(); const data = snapshot.story;
  if (!data.nodes.some(node => node.id === selected)) selected = data.nodes[0].id;
  $("story-name").textContent = data.title;
  $("settings").title = `Historieinnstillinger · ${data.title}`;
  document.title = `${data.title} · Historie-editor`;
  $("node-count").textContent = `(${data.nodes.length})`;
  updateHistoryButtons();
  const query = $("search").value.toLocaleLowerCase("nb");
  const nextList = JSON.stringify([query, selected, data.start, data.nodes.map(node => [node.id, node.title, node.type, node.time])]);
  if (nextList !== nodeListSignature) {
    nodeListSignature = nextList;
    const ids = new Set(data.nodes.map(node => node.id)), ordered = [];
    for (const [id, view] of nodeListItems) if (!ids.has(id)) { view.item.remove(); nodeListItems.delete(id); }
    for (const node of data.nodes.filter(node => `${node.title} ${node.id}`.toLocaleLowerCase("nb").includes(query))) {
      let view = nodeListItems.get(node.id);
      if (!view) {
        const item = button($("node-list"), "", () => select(node.id, true), "node-item");
        view = { item, meta: el("span") }; nodeListItems.set(node.id, view);
      }
      const title = node.title || "Uten tittel";
      if (view.title !== title) { view.item.textContent = title; view.item.append(view.meta); view.title = title; }
      const meta = `${types[node.type]}${node.id === data.start ? " · Start" : ""}${node.time ? " · " + node.time : ""}`;
      if (view.meta.textContent !== meta) view.meta.textContent = meta;
      const current = String(node.id === selected);
      if (view.item.getAttribute("aria-current") !== current) view.item.setAttribute("aria-current", current);
      ordered.push(view.item);
    }
    const children = [...$("node-list").children];
    if (children.length !== ordered.length || children.some((child, index) => child !== ordered[index])) $("node-list").replaceChildren(...ordered);
  }
  graph.render(data, snapshot.positions, selected, { background });
}

function renderValidation() {
  if (!editor) return;
  validationTask.cancel();
  const pending = typingPending; stopTyping();
  showValidation(validateStory(story()));
  if (pending) queueOverview();
}
function* validationItems(result, data) {
  const parent = el("div");
  if (!result.errors.length && !result.warnings.length) help(parent, "Alle koblinger og felt er kontrollert. Klar for testspilling og eksport.");
  for (const [level, items] of [["error", result.errors], ["warning", result.warnings]]) {
    for (const issue of items) {
      yield;
      const item = button(parent, `${level === "error" ? "Feil" : "Varsel"} · ${describeIssue(data, issue)}`, () => goToIssue(issue), `issue ${level}`);
      item.title = "Trykk for å gå til feltet som må rettes";
    }
  }
  return [...parent.children];
}
function showValidation(result, items) {
  validation = result;
  $("validation-summary").textContent = validation.valid
    ? `Historien er gyldig · ${validation.warnings.length} varsler`
    : `${validation.errors.length} feil · ${validation.warnings.length} varsler`;
  if (!items) {
    const steps = validationItems(result, story());
    let next;
    do { next = steps.next(); } while (!next.done);
    items = next.value;
  }
  $("issues").replaceChildren(...items);
  markFields();
}

function conditionEditor(parent, condition, update, key, path) {
  const content = el("div"); content.dataset.path = path; parent.append(content); parent = content;
  const data = story();
  const references = [
    ...Object.entries(data.variables ?? {}).map(([id, item]) => `@${id} (${item.label})`),
    ...Object.entries(data.stats).map(([id, item]) => `stats.${id} (${item.label})`),
    ...Object.keys(data.initialState.flags).map(id => `flags.${id}`),
  ];
  const input = field(parent, "Betingelse", conditionExpression(condition), value => update(() => ({ expression: value }), key), {
    area: true, compact: true, path: `${path}/expression`,
    tip: [
      'Bruk && (OG), || (ELLER), ! (IKKE) og parenteser. Sammenlign med ==, !=, <, <=, >, >= eller contains. Tekst kan stå i anførselstegn. Stat-ID-er brukes, ikke visningsnavn. ! vurderes før sammenligning, deretter && og ||. Tekst normaliseres som før.',
      references.length ? `Tilgjengelige felt: ${references.join(" · ")}` : "Opprett variabler, stats eller flagg under «Variabler».",
      'contains søker etter tekst. Eksempel: @navn contains "sara" && stats.energy >= 30. Bruk punktum i desimaltall.',
    ],
  });
  input.placeholder = '(@navn == "sara" && promille < 1.0) || flags.hjulpet_venn';
  // Old documents stay untouched until an author edits this expression.
  // Legacy validation paths still lead directly to this replacement field.
  const target = fields.get(`${path}/expression`);
  for (const suffix of ["stat", "flag", "variable", "op", "value"]) fields.set(`${path}/${suffix}`, target);
}

function effectsEditor(parent, owner, getOwner, key) {
  const section = el("section", "", "effects"); section.append(el("h3", "Effekter"));
  const base = ["shared", "input-effects"].includes(key) ? $("node-form").dataset.path : `${$("node-form").dataset.path}/${key}`;
  const effect = owner.effects ?? {};
  function update(collection, name, value, rebuild = false, remove = false) {
    editNode(node => {
      const target = getOwner(node); target.effects ??= {};
      if (collection === "score") {
        if (remove) delete target.effects.score; else target.effects.score = value;
      } else {
        target.effects[collection] ??= {};
        if (remove) delete target.effects[collection][name]; else target.effects[collection][name] = value;
        if (!Object.keys(target.effects[collection]).length) delete target.effects[collection];
      }
      if (!Object.keys(target.effects).length) delete target.effects;
    }, `${key}/effects/${collection}/${name}/${remove ? "remove" : rebuild ? "add" : "value"}`, rebuild);
  }
  function row(collection, id, label, value, options = {}) {
    const line = el("div", "", "effect-row"); section.append(line);
    field(line, label, value, next => update(collection, id, collection === "flags" ? next === "true" : next), {
      ...options, path: `${base}/effects/${collection}${collection === "score" ? "" : `/${pointerKey(id)}`}`,
    });
    const remove = button(line, "Fjern", () => update(collection, id, undefined, true, true), "danger");
    remove.title = `Fjern effekt: ${collection === "score" ? "Poeng" : id}`; remove.setAttribute("aria-label", remove.title);
  }
  for (const [id, value] of Object.entries(effect.stats ?? {})) {
    row("stats", id, `${story().stats[id]?.label ?? `${id} (slettet stat)`}: endring`, value, { type: "number" });
  }
  if (Object.hasOwn(effect, "score")) row("score", "score", "Poeng: endring", effect.score, { type: "number" });
  for (const [id, value] of Object.entries(effect.flags ?? {})) row("flags", id, `Flagg: ${id}`, String(value), { options: [["true", "Sett til ja"], ["false", "Sett til nei"]] });
  for (const [id, value] of Object.entries(effect.variables ?? {})) {
    const definition = story().variables?.[id];
    row("variables", id, `Variabel: @${id}${definition ? "" : " (slettet variabel)"}`, value, { type: definition?.type === "number" || (!definition && typeof value === "number") ? "number" : "text" });
  }
  const picker = el("div", "", "effect-picker"); picker.hidden = true;
  const available = [["", "Velg en effekt \u2026"]];
  for (const [id, stat] of Object.entries(story().stats)) if (!Object.hasOwn(effect.stats ?? {}, id)) available.push([`stats/${id}`, `Stat: ${stat.label} (${id})`]);
  if (!Object.hasOwn(effect, "score")) available.push(["score/score", "Poeng"]);
  for (const id of Object.keys(story().initialState.flags)) if (!Object.hasOwn(effect.flags ?? {}, id)) available.push([`flags/${id}`, `Flagg: ${id}`]);
  for (const [id, variable] of Object.entries(story().variables ?? {})) if (!Object.hasOwn(effect.variables ?? {}, id)) available.push([`variables/${id}`, `Variabel: ${variable.label} (@${id})`]);
  const input = field(picker, "Velg effekt", "", value => {
    if (!value) return;
    const [collection, id] = value.split("/");
    update(collection, id, collection === "flags" ? true : collection === "variables" && story().variables[id].type === "text" ? "" : 0, true);
    const added = fields.get(`${base}/effects/${collection}${collection === "score" ? "" : `/${pointerKey(id)}`}`)?.input;
    added?.focus(); added?.select?.();
  }, { options: available });
  input.size = Math.min(available.length, 8);
  const add = button(section, "+ Legg til effekt", () => { picker.hidden = !picker.hidden; if (!picker.hidden) input.focus(); });
  add.disabled = available.length === 1;
  section.append(picker); parent.append(section);
}

function itemActions(parent, index, count, remove, move) {
  const tools = el("div", "", "toolbar");
  const up = button(tools, "Opp", () => move(-1)); up.disabled = index === 0;
  const down = button(tools, "Ned", () => move(1)); down.disabled = index === count - 1;
  button(tools, "Fjern", remove, "danger"); parent.append(tools);
}
function moveItem(node, collection, index, direction) {
  const items = node[collection];
  [items[index], items[index + direction]] = [items[index + direction], items[index]];
}
function localId(items, base) {
  let index = 1;
  while (items.some(item => item.id === `${base}_${index}`)) index++;
  return `${base}_${index}`;
}

function renderNode() {
  choiceSummaries.clear();
  for (const path of fields.keys()) if (path.startsWith("/nodes/")) fields.delete(path);
  const data = story(); const node = data.nodes.find(node => node.id === selected);
  selectedSignature = nodeSignature(node);
  const form = $("node-form"); form.replaceChildren();
  form.dataset.path = `/nodes/${data.nodes.indexOf(node)}`;
  const heading = el("div", "", "inspector-heading");
  heading.append(el("p", types[node.type], "muted"), el("h2", node.title || "Uten tittel")); form.append(heading);
  const actions = el("div", "", "toolbar");
  button(actions, "Kopier", duplicateSelected).title = "Kopier blokk (Ctrl+D)";
  button(actions, "Slett", deleteSelected, "danger").title = "Slett blokk (Delete). Ctrl+Z angrer.";
  const start = button(actions, node.id === data.start ? "Startblokk" : "Bruk som start", () => {
    editor.change(current => { current.start = selected; }); changed(true);
  }); start.disabled = node.id === data.start || data.nodes.some(node => node.type === "start");
  form.append(actions);
  nodeError = el("p", "", "node-error"); nodeError.setAttribute("role", "alert"); form.append(nodeError);
  field(form, "Tittel", node.title, value => editNode(current => { current.title = value; }, "title"));
  if (["scene", "input"].includes(node.type)) field(form, "Blokktype", node.type, value => {
    try { editor.convert(selected, value); } catch (error) { renderNode(); throw error; }
    changed(true);
  }, { options: [["scene", "Hendelse med valg"], ["input", "Inndata uten valg"]], tip: "Bytte av type kan angres med Ctrl+Z. Inndata har én vei videre; ved bytte til hendelse erstattes spørsmålene av et Fortsett-valg." });
  field(form, "Blokk-ID", node.id, value => {
    editor.rename(selected, value.trim()); selected = value.trim(); changed();
  }, { commit: true, tip: "ID-er bruker små engelske bokstaver (a–z), tall og understrek (_), og starter med en bokstav. Koblingene oppdateres automatisk når du endrer blokk-ID." });
  if (!["check", "random"].includes(node.type)) {
    field(form, "Hendelsestekst", node.text, value => editNode(current => { current.text = value; }, "text"), { area: true,
      tip: "Skriv ## foran et ord for oransje tekst, for eksempel ##Marie ##Kvarme. ##@variabel markerer hele verdien. Sett inn verdier med @variabel, @stats.id, @flags.id og @score (poeng). Bruk ID-en fra «Variabler». Flagg vises som ja/nei. Skriv @@ for et vanlig @-tegn. En eksisterende variabel med ID score beholder @score." });
    const row = el("div", "", "field-row"); row.dataset.path = form.dataset.path; form.append(row);
    field(row, "Klokkeslett", node.time ?? "", value => editNode(current => {
      if (value) current.time = value; else delete current.time;
    }, "time"), { type: "time" });
    field(row, "Sted", node.location ?? "", value => editNode(current => {
      if (value) current.location = value; else delete current.location;
    }, "location"));
    field(form, "Vis klokkeslett", node.showTime === false ? "false" : "true", value => editNode(current => {
      if (value === "true") delete current.showTime; else current.showTime = false;
    }, "showTime"), { options: [["true", "Vis tiden på denne hendelsen"], ["false", "Skjul tiden på denne hendelsen"]], path: `${form.dataset.path}/showTime` });
    helpTip(form, "Hjelp til tid og sted", "Bare denne hendelsens tid og sted vises i spillet. Tomme felt vises ikke. Skjul klokkeslett hvis tiden er irrelevant her; tidligere tid huskes fortsatt ved kontroll av tidslinjen.");
  }
  if (node.type === "end") { helpTip(form, "Hjelp til sluttblokker", "Her avsluttes runden. En sluttblokk har ingen videre kobling."); return; }
  if (node.type === "random") {
    helpTip(form, "Hjelp til tilfeldighet", "Trekningen skjer automatisk og er skjult for spilleren. Resultatteksten skriver du i de neste hendelsene.");
    const failure = el("p", "", "help");
    const chance = field(form, "Sannsynlighet for suksess (%)", node.probability, value => {
      editNode(current => { current.probability = value; }, "probability");
      failure.textContent = `Mislykkes: ${formatNumber(100 - value)} %`;
    }, { type: "number", path: `${form.dataset.path}/probability` });
    chance.min = "0"; chance.max = "100";
    failure.textContent = `Mislykkes: ${formatNumber(100 - node.probability)} %`; form.append(failure);
    const shared = el("details"); shared.append(el("summary", "Felles effekter · kostnad for forsøket")); form.append(shared);
    effectsEditor(shared, node, current => current, "shared");
    for (const [key, label] of [["success", "Lykkes"], ["failure", "Mislykkes"]]) {
      const box = group(form, label); box.dataset.path = `${form.dataset.path}/${key}`;
      field(box, "Neste blokk", node[key].next, value => editNode(current => { current[key].next = value; }, `${key}/next`), { options: nodeOptions() });
      effectsEditor(box, node[key], current => current[key], key);
    }
    return;
  }
  if (isInput(node)) {
    helpTip(form, "Hjelp til spørsmål", "Spørsmålene vises etter hendelsesteksten. Spilleren må svare på alle før Fortsett. Bruk @variabel i tekst etter at den er fylt ut.");
    const header = el("div", "", "section-header"); header.append(el("h3", "Spørsmål til spilleren")); form.append(header);
    button(header, "Legg til spørsmål", () => {
      const variable = Object.keys(story().variables ?? {}).find(id => !node.fields.some(field => field.variable === id));
      if (!variable) { openVariables(); $("variables-error").textContent = "Opprett en variabel først. Gå så tilbake og legg til spørsmålet."; return; }
      editNode(current => { current.fields.push({ variable, prompt: TODO_TEXT }); }, "add-field", true);
    });
    node.fields.forEach((item, index) => {
      const box = group(form, `Spørsmål ${index + 1}`); box.dataset.path = `${form.dataset.path}/fields/${index}`;
      field(box, "Variabel", item.variable, value => editNode(current => { current.fields[index].variable = value; }, `fields/${index}/variable`), { options: Object.entries(data.variables ?? {}).map(([id, value]) => [id, `@${id} · ${value.label}`]), path: `${box.dataset.path}/variable` });
      field(box, "Spørsmål", item.prompt, value => editNode(current => { current.fields[index].prompt = value; }, `fields/${index}/prompt`), { area: true, compact: true, path: `${box.dataset.path}/prompt` });
      itemActions(box, index, node.fields.length, () => editNode(current => { current.fields.splice(index, 1); }, "remove-field", true), direction => editNode(current => moveItem(current, "fields", index, direction), "move-field", true));
    });
    field(form, "Neste blokk", node.next, value => editNode(current => { current.next = value; }, "next"), { options: nodeOptions(), path: `${form.dataset.path}/next` });
    effectsEditor(form, node, current => current, "input-effects");
    return;
  }
  if (node.type === "scene") {
    const header = el("div", "", "section-header"); header.append(el("h3", "Spillerens valg"));
    button(header, "Legg til valg", () => editNode(current => {
      current.choices.push({ id: localId(current.choices, "choice"), text: TODO_TEXT, next: "" });
    }, "add-choice", true)); form.append(header);
    node.choices.forEach((choice, index) => {
      const box = el("details", "", "choice-editor"), summary = el("summary");
      const key = `${node.id}/${choice.id}`; box.open = openChoices.has(key);
      box.addEventListener("toggle", () => { if (box.open) openChoices.add(key); else openChoices.delete(key); });
      summary.append(el("span", `Valg ${index + 1} – ${choice.text}`), el("span", effectSummary(choice.effects), "choice-effects"));
      box.append(summary); form.append(box); choiceSummaries.set(index, summary);
      box.dataset.path = `${form.dataset.path}/choices/${index}`;
      itemActions(box, index, node.choices.length,
        () => editNode(current => { current.choices.splice(index, 1); }, "remove-choice", true),
        direction => editNode(current => moveItem(current, "choices", index, direction), "move-choice", true));
      const set = (key, value, rebuild = false) => editNode(current => { current.choices[index][key] = value; }, `choices/${index}/${key}`, rebuild);
      field(box, "Tekst på valget", choice.text, value => set("text", value), { area: true, compact: true });
      field(box, "Valg-ID", choice.id, value => set("id", value));
      field(box, "Neste blokk", choice.next, value => set("next", value, true), { options: nodeOptions() });
      const createNext = button(box, "Opprett neste hendelse", () => {
        selected = editor.addAfterChoice(selected, index, "scene", node => graph.place(node, selected));
        changed(true);
        const title = $("node-form").querySelector("input");
        title.focus(); title.select();
      });
      createNext.title = "Opprett og koble inn en hendelse her. Den tidligere fortsettelsen og plasseringen til de andre blokkene beholdes. Du kan angre hele handlingen.";
      const randomTarget = data.nodes.find(node => node.id === choice.next)?.type === "random";
      if (!randomTarget) button(box, "Legg inn tilfeldighet", () => {
        selected = editor.addAfterChoice(selected, index, "random", node => graph.place(node, selected)); changed(true);
      });
      if (randomTarget || choice.showProbability) field(box, "Informasjon om risiko", choice.showProbability ? "probability" : choice.hint ? "hint" : "none", value => editNode(current => {
        const item = current.choices[index];
        if (value === "probability") item.showProbability = true; else delete item.showProbability;
        if (value === "hint") item.hint ??= TODO_TEXT; else delete item.hint;
      }, `choices/${index}/risk`, true), { options: [["none", "Ingen informasjon"], ["hint", "Eget hint"], ["probability", "Vis sannsynlighet for suksess"]], path: `${box.dataset.path}/showProbability` });
      if ((!randomTarget && !choice.showProbability) || (choice.hint && !choice.showProbability)) field(box, "Risikohint (valgfritt)", choice.hint ?? "", value => editNode(current => {
        if (value) current.choices[index].hint = value; else delete current.choices[index].hint;
      }, `choices/${index}/hint`));
      field(box, "Tilgang til valget", choice.availableIf ? "required" : "always", value => editNode(current => {
        const item = current.choices[index];
        if (value === "always") { delete item.availableIf; delete item.unavailable; }
        else { item.availableIf = defaultCondition(data); item.unavailable = { mode: "disable", reason: TODO_TEXT }; }
      }, `choices/${index}/requirement`, true), { options: [["always", "Kan alltid forsøkes"], ["required", "Krever en stat, et flagg eller en variabel"]] });
      if (choice.availableIf) {
        conditionEditor(box, choice.availableIf, (fn, key, rebuild) => editNode(current => {
          const item = current.choices[index]; item.availableIf = fn(item.availableIf);
        }, key, rebuild), `choices/${index}/condition`, `${box.dataset.path}/availableIf`);
        field(box, "Når kravet ikke er oppfylt", choice.unavailable.mode, value => editNode(current => { current.choices[index].unavailable.mode = value; }, `choices/${index}/mode`),
          { options: [["disable", "Vis sperret valg"], ["hide", "Skjul valget"]], path: `${box.dataset.path}/unavailable/mode` });
        field(box, "Forklaring på sperringen", choice.unavailable.reason, value => editNode(current => { current.choices[index].unavailable.reason = value; }, `choices/${index}/reason`), { path: `${box.dataset.path}/unavailable/reason` });
      }
      effectsEditor(box, choice, current => current.choices[index], `choices/${index}`);
    });
    helpTip(form, "Hjelp til valg", "Koble forsøket til Betingelse for krav til stats/flagg, eller Tilfeldighet for en trekning. Risikoinformasjon til spilleren er valgfritt.");
  } else {
    helpTip(form, "Hjelp til betingelsesblokker", "Automatisk blokk: første oppfylte krav vinner. Felles effekter skjer etter at kravet er vurdert. Spilleren ser resultatteksten i neste hendelse.");
    effectsEditor(form, node, current => current, "shared");
    const header = el("div", "", "section-header"); header.append(el("h3", "Utfall i prioritert rekkefølge"));
    button(header, "Legg til utfall", () => editNode(current => {
      current.cases.push({ id: localId(current.cases, "outcome"), when: defaultCondition(data), next: "" });
    }, "add-case", true)); form.append(header);
    node.cases.forEach((item, index) => {
      const box = group(form, `Hvis · utfall ${index + 1}`);
      box.dataset.path = `${form.dataset.path}/cases/${index}`;
      itemActions(box, index, node.cases.length,
        () => editNode(current => { current.cases.splice(index, 1); }, "remove-case", true),
        direction => editNode(current => moveItem(current, "cases", index, direction), "move-case", true));
      field(box, "Utfalls-ID", item.id, value => editNode(current => { current.cases[index].id = value; }, `cases/${index}/id`));
      conditionEditor(box, item.when, (fn, key, rebuild) => editNode(current => {
        const target = current.cases[index]; target.when = fn(target.when);
      }, key, rebuild), `cases/${index}/condition`, `${box.dataset.path}/when`);
      field(box, "Neste blokk", item.next, value => editNode(current => { current.cases[index].next = value; }, `cases/${index}/next`), { options: nodeOptions() });
      effectsEditor(box, item, current => current.cases[index], `cases/${index}`);
    });
    const fallback = group(form, "Ellers · når ingen krav er oppfylt");
    fallback.dataset.path = `${form.dataset.path}/fallback`;
    field(fallback, "Neste blokk", node.fallback.next, value => editNode(current => { current.fallback.next = value; }, "fallback/next"), { options: nodeOptions() });
    effectsEditor(fallback, node.fallback, current => current.fallback, "fallback");
  }
}

function editStory(edit, key, rebuild = false) {
  editor.changeMeta(edit, `story/${key}`); changed(false, textInputEvent && !rebuild);
  parameterSummaries.get(key.split("/").slice(0, 2).join("/"))?.();
  if (rebuild) { if ($("variables-dialog").open) renderVariables(); else renderSettings(); }
}
function effectSummary(effects = {}) {
  const values = Object.entries(effects.stats ?? {}).map(([id, value]) => `${story().stats[id]?.label ?? id} ${value > 0 ? "+" : ""}${formatNumber(value)}`);
  if (effects.score !== undefined) values.push(`Poeng ${effects.score > 0 ? "+" : ""}${formatNumber(effects.score)}`);
  values.push(...Object.entries(effects.flags ?? {}).map(([id, value]) => `${id}: ${value ? "Ja" : "Nei"}`));
  values.push(...Object.entries(effects.variables ?? {}).map(([id, value]) => `@${id} = ${typeof value === "number" ? formatNumber(value) : JSON.stringify(value)}`));
  return values.join(" · ") || "Ingen effekter";
}
function openSettings() { editor.endGroup(); $("settings-error").textContent = ""; renderSettings(); markFields(); $("settings-dialog").showModal(); }
function renderSettings() {
  for (const path of fields.keys()) if (!path.startsWith("/nodes/")) fields.delete(path);
  const data = story(); const form = $("settings-form"); form.replaceChildren();
  settingsSignature = metadataSignature();
  form.dataset.path = "";
  field(form, "Historiens tittel", data.title, value => editStory(current => { current.title = value; }, "title"));
  field(form, "Historie-ID", data.id, value => editStory(current => { current.id = value; }, "id"));
  field(form, "Innholdsversjon", data.version, value => editStory(current => { current.version = value; }, "version"), { type: "number" });
  field(form, "Beskrivelse", data.description ?? "", value => editStory(current => {
    if (value) current.description = value; else delete current.description;
  }, "description"), { area: true });
  field(form, "Startblokk", data.start, value => editStory(current => { current.start = value; }, "start"), { options: nodeOptions() });
  field(form, "Poeng ved start", data.initialState.score, value => editStory(current => { current.initialState.score = value; }, "score"), { type: "number", path: "/initialState/score" });
  if (!data.nodes.some(node => node.type === "start")) button(form, "Legg til startblokk", () => { selected = editor.addStart(node => graph.place(node)); changed(true); renderSettings(); });
}
function openVariables(section = "variables") { parameterSection = section; expandedParameters.clear(); editor.endGroup(); $("variables-error").textContent = ""; renderVariables(true); markFields(); $("variables-dialog").showModal(); }
function removeParameter(section, id) {
  editStory(current => {
    if (section === "stats") { delete current.stats[id]; delete current.initialState.stats[id]; }
    else if (section === "flags") delete current.initialState.flags[id];
    else { delete current.variables[id]; if (current.initialState.variables) delete current.initialState.variables[id]; }
  }, `remove-${section}/${id}`, true);
  renderValidation();
  $("variables-error").textContent = `«${id}» er slettet. Du kan angre med Ctrl+Z.${validation.errors.length ? " Referanser i historien er beholdt. Valideringen viser hva som må rettes." : ""}`;
}
function renderVariables(reset = false) {
  for (const path of fields.keys()) if (/^\/(variables|stats|initialState\/(stats|flags|variables))\b/.test(path)) fields.delete(path);
  const data = story(), form = $("variables-form");
  const opened = new Set(reset ? [] : [...form.children].filter(item => item.open).map(item => item.dataset.section));
  parameterSummaries.clear();
  form.replaceChildren(); settingsSignature = metadataSignature();
  $("variables-nav").replaceChildren();
  for (const [id, title, count] of [["variables", "Variabler", Object.keys(data.variables ?? {}).length], ["stats", "Stats", Object.keys(data.stats).length], ["flags", "Flagg", Object.keys(data.initialState.flags).length]]) {
    const item = button($("variables-nav"), `${title} (${count})`, () => { parameterSection = id; renderVariables(true); markFields(); });
    item.setAttribute("aria-current", String(parameterSection === id));
  }
  function section(id, title) { const box = el("details", "", "variable-section"); box.dataset.section = id; box.hidden = parameterSection !== id; box.open = parameterSection === id && (reset || opened.has(id)); box.append(el("summary", title)); form.append(box); return box; }
  function entry(parent, kind, id, describe) {
    const key = `${kind}/${id}`, item = el("details", "", "parameter-entry");
    item.dataset.parameter = key; item.open = expandedParameters.has(key);
    const summary = el("summary"), name = el("strong"), info = el("span", "", "parameter-info");
    summary.append(name, info); item.append(summary);
    const update = () => { const [title, description] = describe(story()); name.textContent = title; info.textContent = description; };
    update(); parameterSummaries.set(key, update);
    item.addEventListener("toggle", () => { if (item.open) expandedParameters.add(key); else expandedParameters.delete(key); });
    const content = el("div", "", "parameter-fields"); content.dataset.path = `/${kind}/${pointerKey(id)}`;
    item.append(content); parent.append(item); return content;
  }
  const variables = section("variables", "Variabler");
  helpTip(variables, "Hjelp til variabler", "Tekst- og tallverdier som spilleren fyller inn. Bruk @id i tekst etter en start- eller inndatablokk. @stats.id viser en stat, @flags.id viser ja/nei og @score viser poeng. Skriv @@ for et vanlig @-tegn. En eksisterende variabel med ID score beholder @score.");
  for (const [id, variable] of Object.entries(data.variables ?? {})) {
    const box = entry(variables, "variables", id, current => [current.variables?.[id]?.label ?? id, `@${id} · ${current.variables?.[id]?.type === "number" ? "Tall" : "Tekst"}`]);
    field(box, "Visningsnavn", variable.label, value => editStory(current => { current.variables[id].label = value; }, `variables/${id}/label`));
    field(box, "Felttype", variable.type, value => editStory(current => { current.variables[id].type = value; }, `variables/${id}/type`), { options: [["text", "Tekst"], ["number", "Tall"]], path: `${box.dataset.path}/type` });
    button(box, "Slett variabel", () => removeParameter("variables", id), "danger");
  }
  let newVariable = "", variableType = "text";
  field(variables, "ID for ny variabel", "", value => { newVariable = value.trim(); });
  field(variables, "Type for ny variabel", variableType, value => { variableType = value; }, { options: [["text", "Tekst"], ["number", "Tall"]] });
  button(variables, "Legg til variabel", () => {
    checkId(newVariable);
    if (Object.hasOwn(story().variables ?? {}, newVariable)) throw new Error("Denne variabelen finnes allerede.");
    expandedParameters.add(`variables/${newVariable}`);
    editStory(current => { current.variables ??= {}; current.variables[newVariable] = { label: newVariable, type: variableType }; }, "add-variable", true);
  });
  const stats = section("stats", "Stats og startverdier");
  helpTip(stats, "Hjelp til stats", "Bruk @stats.id i hendelsestekst, valg og spørsmål for å vise nåværende verdi. Bruk statens ID, ikke visningsnavnet. Tall vises med høyst to desimaler. @score viser poengsummen.");
  for (const [id, stat] of Object.entries(data.stats)) {
    const box = entry(stats, "stats", id, current => [current.stats[id]?.label ?? id, `${id} · Start: ${formatNumber(current.initialState.stats[id] ?? 0)} · ${formatNumber(current.stats[id]?.min ?? 0)}–${formatNumber(current.stats[id]?.max ?? 0)}`]);
    field(box, "Visningsnavn", stat.label, value => editStory(current => { current.stats[id].label = value; }, `stats/${id}/label`));
    field(box, "Startverdi", Object.hasOwn(data.initialState.stats, id) ? data.initialState.stats[id] : "", value => editStory(current => { current.initialState.stats[id] = value; }, `stats/${id}/initial`), { type: "number", path: `/initialState/stats/${pointerKey(id)}` });
    for (const [key, label] of [["min", "Nedre grense"], ["max", "Øvre grense"]]) {
      field(box, label, stat[key], value => editStory(current => { current.stats[id][key] = value; }, `stats/${id}/${key}`), { type: "number" });
    }
    button(box, "Slett stat", () => removeParameter("stats", id), "danger");
  }
  let newStat = "";
  field(stats, "ID for ny stat", "", value => { newStat = value.trim(); });
  button(stats, "Legg til stat", () => {
    checkId(newStat);
    if (Object.hasOwn(story().stats, newStat)) throw new Error("Denne staten finnes allerede.");
    expandedParameters.add(`stats/${newStat}`);
    editStory(current => { current.stats[newStat] = { label: newStat, min: 0, max: 100 }; current.initialState.stats[newStat] = 0; }, "add-stat", true);
  });
  const flags = section("flags", "Flagg ved start");
  helpTip(flags, "Hjelp til flagg", "Flagg husker hva spilleren har gjort. De kan brukes i tilgangskrav og betingelsesblokker. Bruk @flags.id i tekst for å vise ja eller nei.");
  for (const [id, value] of Object.entries(data.initialState.flags)) {
    const box = entry(flags, "flags", id, current => [id, `Start: ${current.initialState.flags[id] ? "Ja" : "Nei"}`]);
    field(box, id, String(value), next => editStory(current => { current.initialState.flags[id] = next === "true"; }, `flags/${id}`), { options: [["false", "Nei"], ["true", "Ja"]], path: `/initialState/flags/${pointerKey(id)}` });
    button(box, "Slett flagg", () => removeParameter("flags", id), "danger");
  }
  let newFlag = "";
  field(flags, "ID for nytt flagg", "", value => { newFlag = value.trim(); });
  button(flags, "Legg til flagg", () => {
    checkId(newFlag);
    if (Object.hasOwn(story().initialState.flags, newFlag)) throw new Error("Dette flagget finnes allerede.");
    expandedParameters.add(`flags/${newFlag}`);
    editStory(current => { current.initialState.flags[newFlag] = false; }, "add-flag", true);
  });
}
function checkId(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error("Bruk små engelske bokstaver (a–z), tall og understrek (_). Start med en bokstav, for eksempel energi_1.");
}

function openPlay() {
  renderValidation();
  if (!validation.valid) {
    goToIssue(validation.errors[0]);
    $("notice").textContent = `Testspill krever at ${validation.errors.length === 1 ? "feilen er rettet" : `de ${validation.errors.length} feilene er rettet`}. ${describeIssue(story(), validation.errors[0])} Trykk på en feil i listen for å gå til feltet.`;
    return;
  }
  previewPlayer?.dispose(); previewPlayer = null;
  previewStory = structuredClone(story()); showPlaySetup(true);
  const setup = $("play-setup"); setup.replaceChildren(); $("play-screen").replaceChildren(); $("play-error").textContent = "";
  let nodeId = previewStory.start;
  let seed = "";
  let display = "editor";
  field(setup, "Visning", display, value => { display = value; }, { options: [["editor", "Rask test i editoren"], ["player", "Som spiller (ny fane)"]] });
  const initialState = structuredClone(previewStory.initialState);
  field(setup, "Seed (valgfritt)", "", value => { seed = value; }, { tip: "La feltet stå tomt for en ny seed, eller skriv et heltall fra 0 til 4294967295 for å gjenskape en runde." });
  helpTip(setup, "Hjelp til testspilling", "Testen bruker en kopi av utkastet. Start ved begynnelsen eller ved en valgt blokk med egne startverdier. Tid og sted arves bare fra blokker du passerer i testen.");
  const startField = field(setup, "Start test ved", nodeId, value => { nodeId = value; }, { options: nodeOptions() });
  const selectedButton = button(setup, "Bruk valgt blokk", () => {
    nodeId = selected;
    startField.value = selected;
  }); selectedButton.disabled = selected === previewStory.start;
  for (const [id, stat] of Object.entries(previewStory.stats)) {
    field(setup, `${stat.label} ved teststart`, initialState.stats[id], value => { initialState.stats[id] = value; }, { type: "number" });
  }
  field(setup, "Poeng ved teststart", initialState.score, value => { initialState.score = value; }, { type: "number" });
  for (const [id, value] of Object.entries(initialState.flags)) {
    field(setup, `Flagg: ${id}`, String(value), next => { initialState.flags[id] = next === "true"; }, { options: [["false", "Nei"], ["true", "Ja"]] });
  }
  for (const [id, definition] of Object.entries(previewStory.variables ?? {})) {
    field(setup, `@${id} ved teststart`, initialState.variables?.[id] ?? "", value => {
      initialState.variables ??= {};
      if (String(value).trim()) initialState.variables[id] = definition.type === "number" ? Number(String(value).replace(",", ".")) : value;
      else delete initialState.variables[id];
    });
  }
  button(setup, "Start test", () => {
    try {
      if (seed.trim() && !/^\d+$/.test(seed.trim())) throw new Error("Seed må være et heltall mellom 0 og 4294967295.");
      const options = { nodeId, initialState: structuredClone(initialState), seed: seed.trim() ? Number(seed.trim()) : undefined };
      // Check the exact snapshot before opening another tab or replacing a test.
      const initialGame = startPreview(previewStory, options);
      $("play-error").textContent = "";
      if (display === "player") {
        const id = savePlayerPreview(localStorage, previewStory, options);
        const link = el("a", "Åpne spillvisningen"); link.href = new URL(`../?preview=${encodeURIComponent(id)}`, import.meta.url).href;
        link.target = "_blank"; link.rel = "noopener";
        external.replaceChildren(link); link.click();
      } else {
        previewPlayer?.dispose();
        previewPlayer = createPlayer($("play-screen"), { createGame: () => startPreview(previewStory, options), animate: false, idPrefix: "preview-", scroller: $("play-screen").parentElement });
        previewPlayer.start(initialGame); showPlaySetup(false);
      }
    } catch (error) { $("play-error").textContent = error.message; }
  }, "primary");
  const external = el("p"); setup.append(external);
  $("play-dialog").showModal();
}
function showPlaySetup(visible) {
  $("play-setup").hidden = !visible;
  $("play-dialog").dataset.setupHidden = String(!visible);
  $("toggle-play-setup").setAttribute("aria-expanded", String(visible));
  $("toggle-play-setup").textContent = visible ? "[ Skjul testoppsett ]" : "[ Vis testoppsett ]";
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const anchor = el("a"); anchor.href = url; anchor.download = name;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function openStory(data, positions = {}, layoutVersion = LAYOUT_VERSION) {
  editor = createEditor(data, layoutGraph(data, positions)); selected = data.start;
  if (layoutVersion !== LAYOUT_VERSION && Object.keys(positions).length) {
    editor.change((current, layout) => {
      for (const id of Object.keys(layout)) delete layout[id];
      Object.assign(layout, layoutGraph(current));
    });
    $("notice").textContent = "Det eldre kartoppsettet er lagt ovenfra og ned. Bruk Angre for å få tilbake de tidligere plasseringene.";
  }
  for (const id of ["settings", "variables", "save-project", "export", "play"]) $(id).disabled = false;
  $("workspace").hidden = false; $("load-error").hidden = true;
  renderOverview(); renderNode(); renderValidation(); persist();
}

function metadataSignature() { const { nodes, ...meta } = story(); return JSON.stringify(meta); }
function changeAge(timestamp) {
  if (!timestamp) return "Ingen registrerte endringer";
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - timestamp));
  if (seconds < 10) return "nettopp";
  if (seconds < 60) return `for ${seconds} sek siden`;
  if (seconds < 3600) return `for ${Math.floor(seconds / 60)} min siden`;
  if (seconds < 86400) return `for ${Math.floor(seconds / 3600)} t siden`;
  return `for ${Math.floor(seconds / 86400)} døgn siden`;
}
function showSharedPeers(peers, activity) {
  const visible = peers.filter(peer => Object.hasOwn(USERS, peer.name)).map(peer => ({ ...peer, color: USERS[peer.name] }));
  graph.showPeers(visible);
  $("shared-user").title = visible.length ? `Nylig aktive: ${[sharedUser, ...visible.map(peer => peer.name)].join(", ")}` : "Ingen andre er nylig aktive akkurat nå";
  if (activity) sharedActivity = activity.filter(item => Object.hasOwn(USERS, item.name));
  const latest = sharedActivity.filter(user => user.lastChangedAt > 0).sort((a, b) => b.revision - a.revision || b.lastChangedAt - a.lastChangedAt)[0];
  const label = latest ? `${latest.name} · ${changeAge(latest.lastChangedAt)}` : activity ? "Ingen registrerte endringer" : "Venter på aktivitetsstatus";
  $("shared-activity-label").textContent = label;
  $("shared-activity-dot").style.setProperty("--user-color", latest ? USERS[latest.name] : "#78869b");
  $("shared-activity-trigger").setAttribute("aria-label", `Siste lagrede endring: ${label}. Vis brukeraktivitet`);
  $("shared-activity-trigger").title = activity ? "Siste lagrede endring. Hold pekeren her for å se alle fire." : "Ingen oppdatert aktivitetsstatus fra serveren. Viser sist kjente endring.";
  const items = Object.entries(USERS).map(([name, color]) => {
    const user = sharedActivity.find(item => item.name === name);
    const item = el("li"); item.style.setProperty("--user-color", color);
    const dot = el("span", "", "activity-dot"); dot.setAttribute("aria-hidden", "true");
    item.append(dot, el("span", `${name} · ${user ? changeAge(user.lastChangedAt) : "Venter på aktivitetsstatus"}`));
    const state = !activity || !user ? "Status ukjent" : user.active ? "Aktiv nå" : user.online ? "Inaktiv · editoren er åpen" : "Frakoblet";
    item.title = user?.lastChangedAt
      ? `${state} · Sist lagret endring: ${new Date(user.lastChangedAt * 1000).toLocaleString("nb-NO", { dateStyle: "short", timeStyle: "short" })}` : state;
    return item;
  });
  $("shared-activity-list").replaceChildren(...items);
}
function receiveShared(nextEditor) {
  validationTask.cancel();
  editor = nextEditor;
  const nodes = story().nodes;
  if (!nodes.some(node => node.id === selected)) selected = nodes.some(node => node.id === story().start) ? story().start : nodes[0].id;
  collaboration.selected(selected);
  renderOverview(true);
  if (selectedSignature !== nodeSignature(nodes.find(node => node.id === selected))) renderNode();
  if ($("settings-dialog").open && settingsSignature !== metadataSignature()) renderSettings();
  if ($("variables-dialog").open && settingsSignature !== metadataSignature()) renderVariables();
  queueValidation();
  for (const id of ["settings", "variables", "save-project", "export", "play"]) $(id).disabled = false;
  $("workspace").hidden = false; $("load-error").hidden = true;
}
async function joinShared(name, initialize = false) {
  $("join-error").textContent = "";
  chosenUser = name;
  for (const item of $("user-options").children) item.disabled = true;
  $("close-join").disabled = true; $("share-current").disabled = true;
  const previous = editor;
  if (!sharedUser) {
    if (draftTimer !== undefined) persist();
    localSnapshot = editor?.snapshot();
  }
  sharedUser = name;
  collaboration?.stop();
  collaboration = createCollaboration({
    onState: receiveShared, onPeers: showSharedPeers,
    onStatus: text => { $("save-status").textContent = text; },
    onConflict: text => { $("notice").textContent = text; },
    canReceive: () => !typingPending && !graph.isInteracting() && !composingInputs.size,
  });
  collaboration.selected(selected);
  try {
    const result = await collaboration.join(name, initialize && localSnapshot ? JSON.parse(exportProject(localSnapshot)) : undefined);
    if (result.needsProject) {
      collaboration = null; sharedUser = null;
      $("initialize-shared").hidden = false;
      $("share-current").disabled = !localSnapshot;
      return;
    }
    $("shared-user").textContent = name; $("shared-user").hidden = false;
    $("shared-activity").hidden = false;
    $("shared-user").style.setProperty("--user-color", USERS[name]);
    $("collaborate").hidden = true; $("leave-shared").hidden = false;
    $("join-dialog").close();
  } catch (error) {
    collaboration.stop(); collaboration = null; sharedUser = null; editor = previous;
    $("join-error").textContent = error.message;
  } finally {
    for (const item of $("user-options").children) item.disabled = false;
    $("close-join").disabled = false;
  }
}
for (const name of Object.keys(USERS)) {
  const item = button($("user-options"), name, () => { $("initialize-shared").hidden = true; return joinShared(name); });
  item.style.setProperty("--user-color", USERS[name]);
}
$("collaborate").addEventListener("click", () => { $("join-error").textContent = ""; $("initialize-shared").hidden = true; $("join-dialog").showModal(); });
$("close-join").addEventListener("click", () => $("join-dialog").close());
$("join-dialog").addEventListener("cancel", event => { if ($("close-join").disabled) event.preventDefault(); });
$("share-current").addEventListener("click", () => joinShared(chosenUser, true));
$("leave-shared").addEventListener("click", () => {
  if (collaboration.pending() && !confirm("Forlat samarbeidet? Endringer som ikke er lagret på serveren, blir forkastet.")) return;
  collaboration.stop(); collaboration = null; sharedUser = null;
  graph.showPeers([]); $("shared-user").hidden = true; $("leave-shared").hidden = true; $("collaborate").hidden = false;
  $("shared-activity").hidden = true; sharedActivity = [];
  if (localSnapshot) openStory(localSnapshot.story, localSnapshot.positions);
  else openStory(newStory());
});

$("shared-activity-trigger").addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  $("shared-activity").dataset.dismissed = "true"; event.preventDefault(); event.stopPropagation();
});
for (const event of ["mouseenter", "focus"]) $("shared-activity-trigger").addEventListener(event, () => { delete $("shared-activity").dataset.dismissed; });

$("add-node").addEventListener("click", () => attempt(() => { selected = $("new-type").value === "start" ? editor.addStart(node => graph.place(node)) : editor.add($("new-type").value, node => graph.place(node)); changed(true); }));
$("search").addEventListener("input", () => renderOverview());
$("undo").addEventListener("click", () => attempt(() => { editor.undo(); changed(true); }));
$("redo").addEventListener("click", () => attempt(() => { editor.redo(); changed(true); }));
$("zoom-in").addEventListener("click", () => graph.zoom(0.1));
$("zoom-out").addEventListener("click", () => graph.zoom(-0.1));
$("center").addEventListener("click", () => graph.center());
$("arrange").addEventListener("click", async () => {
  const original = editor.read(), currentEditor = editor;
  $("arrange").disabled = true; $("arrange").textContent = "Ordner …";
  try {
    const layout = await graph.layout();
    if (!layout || editor !== currentEditor || editor.read() !== original) { $("notice").textContent = "Kartet ble endret under beregningen. Trykk Ordne graf igjen for å bruke de nyeste endringene."; return; }
    editor.change((data, positions) => { for (const id of Object.keys(positions)) delete positions[id]; Object.assign(positions, layout); });
    graph.resetRouting();
    changed(); graph.center();
  } catch (error) { $("notice").textContent = `Kunne ikke ordne grafen: ${error.message}`; }
  finally { $("arrange").disabled = false; $("arrange").textContent = "Ordne graf"; }
});
$("settings").addEventListener("click", () => attempt(openSettings));
$("variables").addEventListener("click", () => attempt(() => openVariables()));
function parameterHistory(action) { attempt(() => { editor[action](); changed(true); renderVariables(); renderValidation(); }); }
$("variables-undo").addEventListener("click", () => parameterHistory("undo"));
$("variables-redo").addEventListener("click", () => parameterHistory("redo"));
$("close-variables").addEventListener("click", () => $("variables-dialog").close());
$("variables-dialog").addEventListener("close", () => { if (editor) { editor.endGroup(); renderNode(); renderValidation(); } });
$("close-settings").addEventListener("click", () => $("settings-dialog").close());
$("settings-dialog").addEventListener("close", () => { if (editor) { editor.endGroup(); renderNode(); } });
$("play").addEventListener("click", () => attempt(openPlay));
$("close-play").addEventListener("click", () => $("play-dialog").close());
$("play-dialog").addEventListener("close", () => { previewPlayer?.dispose(); previewPlayer = null; });
$("toggle-play-setup").addEventListener("click", () => showPlaySetup($("play-setup").hidden));
$("export").addEventListener("click", () => attempt(() => {
  const data = story(); download(`${data.id}.json`, exportStory(data));
  $("notice").textContent = "JSON-eksporten er startet. Nettleserutkastet beholdes.";
}));
$("import").addEventListener("click", () => $("file").click());
$("new-story").addEventListener("click", async () => {
  if ((editor || rawDraft) && !confirm(sharedUser ? "Erstatt fellesprosjektet for alle med en ny historie? Bruk Lagre prosjekt først dersom dere vil beholde det gamle." : "Erstatt det åpne utkastet med en ny historie? Bruk Lagre prosjekt først dersom du vil beholde det gamle.")) return;
  if (sharedUser) {
    try { await collaboration.replace(JSON.parse(exportProject({ story: newStory(), positions: {} }))); }
    catch (error) { $("notice").textContent = error.message; }
    return;
  }
  openStory(newStory());
});
$("save-project").addEventListener("click", () => attempt(() => {
  const id = /^[a-z][a-z0-9_]*$/.test(story().id) ? story().id : "historie";
  download(`${id}.odag.json`, exportProject(editor.snapshot()));
  $("notice").textContent = "Nedlasting av prosjektfilen er startet. Åpne den igjen med Åpne fil, også når historien er uferdig.";
}));
$("file").addEventListener("change", async () => {
  const file = $("file").files[0]; if (!file) return;
  try {
    const text = (await file.text()).replace(/^\uFEFF/, "");
    const isDraft = JSON.parse(text)?.format === 1;
    const imported = isDraft ? readDraft(text) : { story: parseStory(text), positions: {} };
    if ((editor || rawDraft) && !confirm(sharedUser ? "Erstatt fellesprosjektet for alle med filen? Bruk Lagre prosjekt først dersom dere vil beholde det gamle." : "Erstatt det åpne utkastet med innholdet i filen? Bruk Lagre prosjekt først dersom du vil beholde det gamle.")) return;
    $("notice").textContent = "";
    if (sharedUser) { await collaboration.replace(JSON.parse(exportProject({ story: imported.story, positions: layoutGraph(imported.story, imported.positions) }))); return; }
    openStory(imported.story, imported.positions, imported.layoutVersion);
    if (!$("notice").textContent) $("notice").textContent = isDraft ? "Prosjektet er åpnet. Innhold og kartplasseringer er gjenopprettet." : "Historien er importert. Originalfilen er ikke endret.";
  } catch (error) { $("notice").textContent = error.message; }
  finally { $("file").value = ""; }
});
$("download-draft").addEventListener("click", () => download("odag-bevart-utkast.json", rawDraft));
$("use-demo").addEventListener("click", async () => {
  if (rawDraft && !confirm("Erstatt det bevarte nettleserutkastet med demoen? Last det ned først hvis du vil beholde det.")) return;
  try { openStory(await loadDemo()); } catch (error) { $("load-error-text").textContent = error.message; }
});
window.addEventListener("beforeunload", event => {
  if (draftTimer !== undefined) persist();
  if (!storageFailed && !collaboration?.pending()) return;
  event.preventDefault(); event.returnValue = "";
});
window.addEventListener("pagehide", () => { if (draftTimer !== undefined) persist(); });
document.addEventListener?.("visibilitychange", () => { if (document.hidden && draftTimer !== undefined) persist(); });
window.addEventListener("keydown", event => {
  if (!editor || event.defaultPrevented || event.isComposing || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "escape") {
    if (graph.cancelConnection() || graph.cancelDrag()) event.preventDefault();
    return;
  }
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && key === "s") {
    event.preventDefault();
    if (!event.repeat) return $("save-project").click();
    return;
  }
  const editing = ["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName?.toUpperCase()) || event.target?.isContentEditable;
  if (editing || event.target?.getAttribute?.("role") === "separator" || $("settings-dialog").open || $("play-dialog").open || $("join-dialog").open) return;
  if ($("variables-dialog").open) {
    const action = modifier && key === "z" ? (event.shiftKey ? "redo" : "undo") : modifier && key === "y" ? "redo" : null;
    if (action) { event.preventDefault(); if (!event.repeat) parameterHistory(action); }
    return;
  }
  let action;
  if (modifier && key === "z") action = () => $(event.shiftKey ? "redo" : "undo").click();
  else if (modifier && key === "y") action = () => $("redo").click();
  else if (modifier && key === "d") action = duplicateSelected;
  else if (!modifier && ["delete", "backspace"].includes(key)) action = deleteSelected;
  if (!action) return;
  event.preventDefault();
  if (!event.repeat) return attempt(action);
});
async function loadDemo() {
  const response = await fetch(new URL("../story/demo.json", import.meta.url));
  if (!response.ok) throw new Error("Kunne ikke laste demoen. Prøv å laste siden på nytt, eller importer en historiefil.");
  return parseStory(await response.text());
}
try {
  try { rawDraft = localStorage.getItem(DRAFT_KEY); } catch { storageFailed = true; }
  if (rawDraft) {
    const draft = readDraft(rawDraft); openStory(draft.story, draft.positions, draft.layoutVersion);
  } else openStory(await loadDemo());
} catch (error) {
  $("save-status").textContent = "Ingen historie er åpnet";
  $("load-error").hidden = false;
  $("load-error-text").textContent = `${error.message}${rawDraft ? " Det lagrede utkastet er bevart. Last det ned før du eventuelt åpner demoen i stedet." : ""}`;
  $("download-draft").hidden = !rawDraft;
}
if (new URLSearchParams(globalThis.location?.search ?? "").has("shared")) $("collaborate").click();
