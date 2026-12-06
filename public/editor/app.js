import { validateStory } from "../js/validation.js";
import { createEditor, defaultCondition, DRAFT_KEY, exportStory, layoutGraph, newStory, parseStory, readDraft, saveDraft, startPreview } from "./model.js";
import { createGraph } from "./graph.js";

const $ = id => document.getElementById(id);
const types = { scene: "Hendelse", check: "Betingelse", end: "Slutt" };
let editor;
let selected;
let rawDraft;
let validation;
let validationTimer;
let storageFailed = false;
let previewGame;
let previewStory;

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
  $("notice").textContent = "";
  $("settings-error").textContent = "";
  try { return action(); } catch (error) {
    $($("settings-dialog").open ? "settings-error" : "notice").textContent = error.message;
  }
}
function field(parent, label, value, action, { type = "text", options, area = false, commit = false } = {}) {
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
    if (type === "number" && !Number.isFinite(Number(input.value))) return;
    attempt(() => action(type === "number" ? Number(input.value) : input.value));
  });
  wrapper.append(input); parent.append(wrapper);
  return input;
}
function group(parent, title) {
  const node = el("fieldset"); node.append(el("legend", title)); parent.append(node); return node;
}
function help(parent, text) { parent.append(el("p", text, "help")); }
function story() { return editor.snapshot().story; }
function nodeOptions() { return [["", "Velg neste blokk …"], ...story().nodes.map(node => [node.id, `${node.title || node.id} (${node.id})`])]; }
function persist() {
  try {
    saveDraft(localStorage, editor.snapshot());
    storageFailed = false;
    $("backup-draft").hidden = true;
    $("save-status").textContent = "Utkast lagret i denne nettleseren · Eksporter JSON for å beholde en fil";
  } catch {
    storageFailed = true;
    $("backup-draft").hidden = false;
    $("save-status").textContent = "Utkastet kunne ikke lagres i nettleseren. Last det ned før du lukker siden.";
  }
}
function changed(rebuild = false) {
  persist();
  renderOverview();
  if (rebuild) renderNode();
  clearTimeout(validationTimer);
  validationTimer = setTimeout(renderValidation, 180);
}
function editNode(edit, key, rebuild = false) {
  editor.change(data => edit(data.nodes.find(node => node.id === selected)), `${selected}/${key}`);
  changed(rebuild);
}
function select(id, center = false) {
  selected = id; editor.endGroup();
  renderOverview(); renderNode();
  if (center) graph.center(id);
}
const graph = createGraph({
  viewport: $("graph-viewport"), canvas: $("graph-canvas"), world: $("graph-world"), zoomLabel: $("zoom-label"),
  onSelect: id => select(id),
  onMove(id, position) { editor.change((data, positions) => { positions[id] = position; }); changed(); },
});

function renderOverview() {
  const snapshot = editor.snapshot(); const data = snapshot.story;
  if (!data.nodes.some(node => node.id === selected)) selected = data.nodes[0].id;
  $("story-name").textContent = data.title;
  $("node-count").textContent = `(${data.nodes.length})`;
  $("undo").disabled = !editor.canUndo(); $("redo").disabled = !editor.canRedo();
  const query = $("search").value.toLocaleLowerCase("nb");
  $("node-list").replaceChildren();
  for (const node of data.nodes.filter(node => `${node.title} ${node.id}`.toLocaleLowerCase("nb").includes(query))) {
    const item = button($("node-list"), node.title || "Uten tittel", () => select(node.id, true), "node-item");
    item.append(el("span", `${types[node.type]}${node.id === data.start ? " · Start" : ""}${node.time ? " · " + node.time : ""}`));
    item.setAttribute("aria-current", String(node.id === selected));
  }
  graph.render(data, snapshot.positions, selected);
}

function renderValidation() {
  if (!editor) return;
  validation = validateStory(story());
  $("validation-summary").textContent = validation.valid
    ? `Historien er gyldig · ${validation.warnings.length} varsler`
    : `${validation.errors.length} feil · ${validation.warnings.length} varsler`;
  $("issues").replaceChildren();
  if (!validation.errors.length && !validation.warnings.length) help($("issues"), "Alle koblinger og felt er kontrollert. Klar for testspilling og eksport.");
  for (const [level, items] of [["error", validation.errors], ["warning", validation.warnings]]) {
    for (const issue of items) {
      const match = /^\/nodes\/(\d+)/.exec(issue.path);
      const node = match ? story().nodes[Number(match[1])] : null;
      const item = button($("issues"), `${level === "error" ? "Feil" : "Varsel"}${node ? " i «" + (node.title || node.id) + "»" : ""}: ${issue.message}`, () => {
        if (node) select(node.id, true);
        else openSettings();
      }, `issue ${level}`);
      item.title = issue.path;
    }
  }
}

function conditionEditor(parent, condition, update, key) {
  const data = story();
  const isStat = Object.hasOwn(condition, "stat");
  const targets = [...Object.entries(data.stats).map(([id, stat]) => [`stat:${id}`, stat.label]),
    ...Object.keys(data.initialState.flags).map(id => [`flag:${id}`, `Flagg: ${id}`])];
  if (!targets.length) help(parent, "Legg til en stat eller et flagg i Historieinnstillinger for å definere dette kravet.");
  field(parent, "Krav til", `${isStat ? "stat" : "flag"}:${condition.stat ?? condition.flag}`, value => {
    const [kind, name] = value.split(":");
    update(() => ({ [kind]: name, op: kind === "stat" ? "gte" : "eq", value: kind === "stat" ? data.stats[name].min : true }), key, true);
  }, { options: targets });
  field(parent, "Sammenligning", condition.op, value => update(current => ({ ...current, op: value }), key), {
    options: isStat ? [["gte", "Minst (≥)"], ["gt", "Større enn (>)"], ["lte", "Høyst (≤)"], ["lt", "Mindre enn (<)"], ["eq", "Lik (=)"], ["ne", "Ulik (≠)"]]
      : [["eq", "Er"], ["ne", "Er ikke"]],
  });
  field(parent, isStat ? "Verdi" : "Flaggverdi", isStat ? condition.value : String(condition.value), value => update(current => ({ ...current, value: isStat ? value : value === "true" }), key),
    isStat ? { type: "number" } : { options: [["true", "Ja"], ["false", "Nei"]] });
}

function effectsEditor(parent, owner, getOwner, key) {
  const details = el("details", "", "effects");
  const effect = owner.effects ?? {};
  const parts = [];
  for (const [id, value] of Object.entries(effect.stats ?? {})) parts.push(`${story().stats[id]?.label ?? id} ${value >= 0 ? "+" : ""}${value}`);
  if (effect.score) parts.push(`Poeng ${effect.score >= 0 ? "+" : ""}${effect.score}`);
  for (const [id, value] of Object.entries(effect.flags ?? {})) parts.push(`${id}: ${value ? "ja" : "nei"}`);
  details.append(el("summary", parts.length ? `Effekter: ${parts.join(", ")}` : "Effekter · ingen endringer"));
  help(details, "Tall legges til dagens verdi. Negativt tall trekker fra. Tomme flaggvalg lar flagget være uendret.");
  function update(section, name, value) {
    editNode(node => {
      const target = getOwner(node);
      target.effects ??= {};
      if (section === "score") target.effects.score = value;
      else {
        target.effects[section] ??= {};
        if (value === "") delete target.effects[section][name];
        else target.effects[section][name] = section === "flags" ? value === "true" : value;
      }
    }, `${key}/effects/${section}/${name}`);
    details.firstChild.textContent = "Effekter · endringene er lagret";
  }
  for (const [id, stat] of Object.entries(story().stats)) {
    field(details, `${stat.label}: endring`, effect.stats?.[id] ?? 0, value => update("stats", id, value), { type: "number" });
  }
  field(details, "Poeng: endring", effect.score ?? 0, value => update("score", "score", value), { type: "number" });
  for (const id of Object.keys(story().initialState.flags)) {
    field(details, `Flagg: ${id}`, Object.hasOwn(effect.flags ?? {}, id) ? String(effect.flags[id]) : "", value => update("flags", id, value),
      { options: [["", "Uendret"], ["true", "Sett til ja"], ["false", "Sett til nei"]] });
  }
  parent.append(details);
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
  const data = story(); const node = data.nodes.find(node => node.id === selected);
  const form = $("node-form"); form.replaceChildren();
  const heading = el("div", "", "inspector-heading");
  heading.append(el("p", types[node.type], "muted"), el("h2", node.title || "Uten tittel")); form.append(heading);
  const actions = el("div", "", "toolbar");
  button(actions, "Kopier", () => { selected = editor.duplicate(selected); changed(true); });
  button(actions, "Slett", () => {
    if (!confirm(`Slett «${node.title}» fra utkastet? Du kan angre etterpå.`)) return;
    editor.remove(selected); selected = story().start; changed(true);
  }, "danger");
  const start = button(actions, node.id === data.start ? "Startblokk" : "Bruk som start", () => {
    editor.change(current => { current.start = selected; }); changed(true);
  }); start.disabled = node.id === data.start;
  form.append(actions);
  field(form, "Tittel", node.title, value => editNode(current => { current.title = value; }, "title"));
  field(form, "Blokk-ID (engelsk)", node.id, value => {
    editor.rename(selected, value.trim()); selected = value.trim(); changed();
  }, { commit: true });
  help(form, "Ved endring av blokk-ID oppdateres alle koblinger automatisk.");
  if (node.type !== "check") {
    field(form, "Hendelsestekst", node.text, value => editNode(current => { current.text = value; }, "text"), { area: true });
    const row = el("div", "", "field-row"); form.append(row);
    field(row, "Klokkeslett", node.time ?? "", value => editNode(current => {
      if (value) current.time = value; else delete current.time;
    }, "time"), { type: "time" });
    field(row, "Sted", node.location ?? "", value => editNode(current => {
      if (value) current.location = value; else delete current.location;
    }, "location"));
    help(form, "Tom tid eller sted beholder verdien fra forrige hendelse.");
  }
  if (node.type === "end") { help(form, "Her avsluttes runden. En sluttblokk har ingen videre kobling."); return; }
  if (node.type === "scene") {
    const header = el("div", "", "section-header"); header.append(el("h3", "Spillerens valg"));
    button(header, "Legg til valg", () => editNode(current => {
      current.choices.push({ id: localId(current.choices, "choice"), text: "Nytt valg", next: "" });
    }, "add-choice", true)); form.append(header);
    node.choices.forEach((choice, index) => {
      const box = group(form, `Valg ${index + 1}`);
      itemActions(box, index, node.choices.length,
        () => editNode(current => { current.choices.splice(index, 1); }, "remove-choice", true),
        direction => editNode(current => moveItem(current, "choices", index, direction), "move-choice", true));
      const set = (key, value, rebuild = false) => editNode(current => { current.choices[index][key] = value; }, `choices/${index}/${key}`, rebuild);
      field(box, "Tekst på valget", choice.text, value => set("text", value));
      field(box, "Valg-ID", choice.id, value => set("id", value));
      field(box, "Neste blokk", choice.next, value => set("next", value), { options: nodeOptions() });
      field(box, "Risikohint (valgfritt)", choice.hint ?? "", value => editNode(current => {
        if (value) current.choices[index].hint = value; else delete current.choices[index].hint;
      }, `choices/${index}/hint`));
      field(box, "Tilgang til valget", choice.availableIf ? "required" : "always", value => editNode(current => {
        const item = current.choices[index];
        if (value === "always") { delete item.availableIf; delete item.unavailable; }
        else { item.availableIf = defaultCondition(data); item.unavailable = { mode: "disable", reason: "Kravet er ikke oppfylt." }; }
      }, `choices/${index}/requirement`, true), { options: [["always", "Kan alltid forsøkes"], ["required", "Krever en stat eller et flagg"]] });
      if (choice.availableIf) {
        conditionEditor(box, choice.availableIf, (fn, key, rebuild) => editNode(current => {
          const item = current.choices[index]; item.availableIf = fn(item.availableIf);
        }, key, rebuild), `choices/${index}/condition`);
        field(box, "Når kravet ikke er oppfylt", choice.unavailable.mode, value => editNode(current => { current.choices[index].unavailable.mode = value; }, `choices/${index}/mode`),
          { options: [["disable", "Vis sperret valg"], ["hide", "Skjul valget"]] });
        field(box, "Forklaring på sperringen", choice.unavailable.reason, value => editNode(current => { current.choices[index].unavailable.reason = value; }, `choices/${index}/reason`));
      }
      effectsEditor(box, choice, current => current.choices[index], `choices/${index}`);
    });
    help(form, "Et forsøk som kan mislykkes, kan alltid velges og kobles til en betingelsesblokk. Bruk et risikohint fremfor å vise spilleren tallkravet.");
  } else {
    help(form, "Automatisk blokk: første oppfylte krav vinner. Felles effekter skjer etter at kravet er vurdert. Spilleren ser resultatteksten i neste hendelse.");
    effectsEditor(form, node, current => current, "shared");
    const header = el("div", "", "section-header"); header.append(el("h3", "Utfall i prioritert rekkefølge"));
    button(header, "Legg til utfall", () => editNode(current => {
      current.cases.push({ id: localId(current.cases, "outcome"), when: defaultCondition(data), next: "" });
    }, "add-case", true)); form.append(header);
    node.cases.forEach((item, index) => {
      const box = group(form, `Hvis · utfall ${index + 1}`);
      itemActions(box, index, node.cases.length,
        () => editNode(current => { current.cases.splice(index, 1); }, "remove-case", true),
        direction => editNode(current => moveItem(current, "cases", index, direction), "move-case", true));
      field(box, "Utfalls-ID", item.id, value => editNode(current => { current.cases[index].id = value; }, `cases/${index}/id`));
      conditionEditor(box, item.when, (fn, key, rebuild) => editNode(current => {
        const target = current.cases[index]; target.when = fn(target.when);
      }, key, rebuild), `cases/${index}/condition`);
      field(box, "Neste blokk", item.next, value => editNode(current => { current.cases[index].next = value; }, `cases/${index}/next`), { options: nodeOptions() });
      effectsEditor(box, item, current => current.cases[index], `cases/${index}`);
    });
    const fallback = group(form, "Ellers · når ingen krav er oppfylt");
    field(fallback, "Neste blokk", node.fallback.next, value => editNode(current => { current.fallback.next = value; }, "fallback/next"), { options: nodeOptions() });
    effectsEditor(fallback, node.fallback, current => current.fallback, "fallback");
  }
}

function editStory(edit, key, rebuild = false) {
  editor.change(edit, `story/${key}`); changed();
  if (rebuild) renderSettings();
}
function openSettings() { editor.endGroup(); $("settings-error").textContent = ""; renderSettings(); $("settings-dialog").showModal(); }
function renderSettings() {
  const data = story(); const form = $("settings-form"); form.replaceChildren();
  field(form, "Historiens tittel", data.title, value => editStory(current => { current.title = value; }, "title"));
  field(form, "Historie-ID (engelsk)", data.id, value => editStory(current => { current.id = value; }, "id"));
  field(form, "Innholdsversjon", data.version, value => editStory(current => { current.version = value; }, "version"), { type: "number" });
  field(form, "Beskrivelse", data.description ?? "", value => editStory(current => {
    if (value) current.description = value; else delete current.description;
  }, "description"), { area: true });
  field(form, "Startblokk", data.start, value => editStory(current => { current.start = value; }, "start"), { options: nodeOptions() });
  field(form, "Poeng ved start", data.initialState.score, value => editStory(current => { current.initialState.score = value; }, "score"), { type: "number" });
  const stats = group(form, "Stats og startverdier");
  for (const [id, stat] of Object.entries(data.stats)) {
    const box = group(stats, id);
    field(box, "Visningsnavn", stat.label, value => editStory(current => { current.stats[id].label = value; }, `stats/${id}/label`));
    for (const [key, label] of [["min", "Nedre grense"], ["max", "Øvre grense"]]) {
      field(box, label, stat[key], value => editStory(current => { current.stats[id][key] = value; }, `stats/${id}/${key}`), { type: "number" });
    }
    field(box, "Startverdi", data.initialState.stats[id], value => editStory(current => { current.initialState.stats[id] = value; }, `stats/${id}/initial`), { type: "number" });
  }
  let newStat = "";
  field(stats, "ID for ny stat", "", value => { newStat = value.trim(); });
  button(stats, "Legg til stat", () => {
    checkId(newStat);
    if (Object.hasOwn(story().stats, newStat)) throw new Error("Denne staten finnes allerede.");
    editStory(current => { current.stats[newStat] = { label: newStat, min: 0, max: 100 }; current.initialState.stats[newStat] = 0; }, "add-stat", true);
  });
  const flags = group(form, "Flagg ved start");
  help(flags, "Flagg husker hva spilleren har gjort. De kan brukes i tilgangskrav og betingelsesblokker.");
  for (const [id, value] of Object.entries(data.initialState.flags)) {
    field(flags, id, String(value), next => editStory(current => { current.initialState.flags[id] = next === "true"; }, `flags/${id}`), { options: [["false", "Nei"], ["true", "Ja"]] });
  }
  let newFlag = "";
  field(flags, "ID for nytt flagg", "", value => { newFlag = value.trim(); });
  button(flags, "Legg til flagg", () => {
    checkId(newFlag);
    if (Object.hasOwn(story().initialState.flags, newFlag)) throw new Error("Dette flagget finnes allerede.");
    editStory(current => { current.initialState.flags[newFlag] = false; }, "add-flag", true);
  });
}
function checkId(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error("Bruk en engelsk ID med små bokstaver, tall og understrek. Start med en bokstav.");
}

function openPlay() {
  renderValidation();
  if (!validation.valid) throw new Error("Rett feilene som vises under grafen før du testspiller.");
  previewStory = story(); previewGame = null;
  const setup = $("play-setup"); setup.replaceChildren(); $("play-screen").replaceChildren(); $("play-error").textContent = "";
  let nodeId = previewStory.start;
  const initialState = structuredClone(previewStory.initialState);
  help(setup, "Testen bruker en kopi av utkastet. Start ved begynnelsen eller ved en valgt blokk med egne startverdier. Tid og sted arves bare fra blokker du passerer i testen.");
  field(setup, "Start test ved", nodeId, value => { nodeId = value; }, { options: nodeOptions() });
  const selectedButton = button(setup, "Bruk valgt blokk", () => {
    nodeId = selected;
    setup.querySelector("select").value = selected;
  }); selectedButton.disabled = selected === previewStory.start;
  for (const [id, stat] of Object.entries(previewStory.stats)) {
    field(setup, `${stat.label} ved teststart`, initialState.stats[id], value => { initialState.stats[id] = value; }, { type: "number" });
  }
  field(setup, "Poeng ved teststart", initialState.score, value => { initialState.score = value; }, { type: "number" });
  for (const [id, value] of Object.entries(initialState.flags)) {
    field(setup, `Flagg: ${id}`, String(value), next => { initialState.flags[id] = next === "true"; }, { options: [["false", "Nei"], ["true", "Ja"]] });
  }
  button(setup, "Start test", () => {
    try {
      previewGame = startPreview(previewStory, { nodeId, initialState });
      $("play-error").textContent = ""; renderPlay();
    } catch (error) { $("play-error").textContent = error.message; }
  }, "primary");
  $("play-dialog").showModal();
}
function renderPlay() {
  const view = previewGame.getView(); const screen = $("play-screen"); screen.replaceChildren();
  screen.append(el("p", [view.time, view.location].filter(Boolean).join(" · "), "muted"), el("h3", view.title), el("p", view.text));
  help(screen, [...view.stats.map(stat => `${stat.label}: ${stat.value}`), `Poeng: ${view.score}`].join(" · "));
  for (const choice of view.choices) {
    const item = button(screen, `[${choice.number}] ${choice.text}`, () => {
      try {
        previewGame.choose({ nodeId: view.nodeId, revision: view.revision, choiceId: choice.id });
        $("play-error").textContent = ""; renderPlay();
      } catch (error) { $("play-error").textContent = error.message; }
    });
    item.disabled = !choice.enabled;
    if (choice.hint || choice.disabledReason) help(screen, choice.enabled ? choice.hint : choice.disabledReason);
  }
  if (view.type === "end") help(screen, "Testen er avsluttet. Bruk Start test for en ny runde.");
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const anchor = el("a"); anchor.href = url; anchor.download = name;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function openStory(data, positions = {}) {
  editor = createEditor(data, layoutGraph(data, positions)); selected = data.start;
  for (const id of ["settings", "export", "play"]) $(id).disabled = false;
  $("workspace").hidden = false; $("load-error").hidden = true;
  renderOverview(); renderNode(); renderValidation(); persist();
}

$("add-node").addEventListener("click", () => attempt(() => { selected = editor.add($("new-type").value); changed(true); graph.center(selected); }));
$("search").addEventListener("input", () => renderOverview());
$("undo").addEventListener("click", () => { editor.undo(); changed(true); });
$("redo").addEventListener("click", () => { editor.redo(); changed(true); });
$("zoom-in").addEventListener("click", () => graph.zoom(0.1));
$("zoom-out").addEventListener("click", () => graph.zoom(-0.1));
$("center").addEventListener("click", () => graph.center());
$("arrange").addEventListener("click", () => {
  editor.change((data, positions) => { for (const id of Object.keys(positions)) delete positions[id]; Object.assign(positions, layoutGraph(data)); });
  changed(); graph.center();
});
$("settings").addEventListener("click", () => attempt(openSettings));
$("close-settings").addEventListener("click", () => $("settings-dialog").close());
$("settings-dialog").addEventListener("close", () => { if (editor) { editor.endGroup(); renderNode(); } });
$("play").addEventListener("click", () => attempt(openPlay));
$("close-play").addEventListener("click", () => $("play-dialog").close());
$("export").addEventListener("click", () => attempt(() => {
  const data = story(); download(`${data.id}.json`, exportStory(data));
  $("notice").textContent = "JSON-eksporten er startet. Nettleserutkastet beholdes.";
}));
$("import").addEventListener("click", () => $("file").click());
$("new-story").addEventListener("click", () => {
  if ((editor || rawDraft) && !confirm("Erstatt det åpne utkastet med en ny historie? Eksporter først dersom du vil beholde det gamle.")) return;
  openStory(newStory());
});
$("backup-draft").addEventListener("click", () => download("odag-utkast.json", JSON.stringify({ format: 1, ...editor.snapshot() }, null, 2)));
$("file").addEventListener("change", async () => {
  const file = $("file").files[0]; if (!file) return;
  try {
    const text = (await file.text()).replace(/^\uFEFF/, "");
    const isDraft = JSON.parse(text)?.format === 1;
    const imported = isDraft ? readDraft(text) : { story: parseStory(text), positions: {} };
    if ((editor || rawDraft) && !confirm("Erstatt det åpne utkastet med denne historien? Eksporter først dersom du vil beholde det gamle.")) return;
    openStory(imported.story, imported.positions);
    $("notice").textContent = "Historien er importert. Originalfilen er ikke endret.";
  } catch (error) { $("notice").textContent = error.message; }
  finally { $("file").value = ""; }
});
$("download-draft").addEventListener("click", () => download("odag-bevart-utkast.json", rawDraft));
$("use-demo").addEventListener("click", async () => {
  if (rawDraft && !confirm("Erstatt det bevarte nettleserutkastet med demoen? Last det ned først hvis du vil beholde det.")) return;
  try { openStory(await loadDemo()); } catch (error) { $("load-error-text").textContent = error.message; }
});
window.addEventListener("beforeunload", event => {
  if (!storageFailed) return;
  event.preventDefault(); event.returnValue = "";
});
async function loadDemo() {
  const response = await fetch(new URL("../story/demo.json", import.meta.url));
  if (!response.ok) throw new Error("Kunne ikke laste demoen. Prøv å laste siden på nytt, eller importer en historiefil.");
  return parseStory(await response.text());
}
try {
  try { rawDraft = localStorage.getItem(DRAFT_KEY); } catch { storageFailed = true; }
  if (rawDraft) {
    const draft = readDraft(rawDraft); openStory(draft.story, draft.positions);
  } else openStory(await loadDemo());
} catch (error) {
  $("save-status").textContent = "Ingen historie er åpnet";
  $("load-error").hidden = false;
  $("load-error-text").textContent = `${error.message}${rawDraft ? " Det lagrede utkastet er bevart. Last det ned før du eventuelt åpner demoen i stedet." : ""}`;
  $("download-draft").hidden = !rawDraft;
}
