import { validateStory } from "../js/validation.js";
import { createGame } from "../js/engine.js";
import { isInput } from "../js/variables.js";
import { formatNumber } from "../js/numbers.js";

export const DRAFT_KEY = "odag.editor.draft.v1";
export const LAYOUT_VERSION = 2;
export const GRID_SIZE = 22;
const ID = /^[a-z][a-z0-9_]*$/;

// A conservative fallback for layout before browser font measurements exist.
export function nodeDimensions(node) {
  const title = Array.from(node.title || "Uten tittel").reduce((width, char) => width + (/[MWÆØÅ@]/.test(char) ? 14 : /[il., ]/.test(char) ? 4.5 : 8.5), 0);
  return { width: Math.max(216, Math.ceil(title + node.id.length * 6.5 + 42)), height: 108 };
}

export function snapPosition(point) {
  return {
    x: Math.round(point.x / GRID_SIZE) * GRID_SIZE,
    y: Math.round(point.y / GRID_SIZE) * GRID_SIZE,
  };
}

export function newStory() {
  return {
    schemaVersion: 1, id: "new_story", version: 1, title: "Ny historie", start: "start",
    stats: {}, initialState: { stats: {}, score: 0, flags: {} },
    nodes: [
      { id: "start", type: "start", title: "Start", text: "Skriv starten på historien her.", fields: [], next: "ending" },
      { id: "ending", type: "end", title: "Avslutning", text: "Skriv hvordan historien slutter." },
    ],
  };
}

export function links(story) {
  return story.nodes.flatMap(node => {
    const items = node.type === "scene" ? node.choices.map(choice => [choice.next, choice.text])
      : node.type === "check" ? [...node.cases.map(item => [item.next, conditionLabel(story, item.when)]), [node.fallback.next, "Ellers"]] : isInput(node) ? [[node.next, "Fortsett"]] : [];
    return items.map(([to, label], index) => ({ from: node.id, to, label, index }));
  });
}

function conditionLabel(story, condition) {
  if (Object.hasOwn(condition, "stat")) {
    const operator = { gte: "≥", gt: ">", lte: "≤", lt: "<", eq: "=", ne: "≠" }[condition.op] ?? condition.op;
    return `${story.stats[condition.stat]?.label ?? condition.stat} ${operator} ${formatNumber(condition.value)}`;
  }
  const value = condition.op === "ne" ? !condition.value : condition.value;
  return `${condition.flag}: ${value ? "Ja" : "Nei"}`;
}

function uniqueId(story, base) {
  let id = base;
  let index = 2;
  while (story.nodes.some(node => node.id === id)) id = `${base}_${index++}`;
  return id;
}

function createNode(story, type, next) {
  if (!["scene", "check", "end", "input", "start"].includes(type)) throw new Error("Ukjent blokktype.");
  const node = { id: uniqueId(story, `${type}_1`), type, title: type === "scene" ? "Ny hendelse" : type === "check" ? "Ny betingelse" : "Ny avslutning" };
  if (isInput(node)) Object.assign(node, { title: type === "start" ? "Start" : "Nytt spørsmål", text: "Skriv hva som skjer her.", fields: [], next });
  else if (type === "scene") Object.assign(node, { text: "Skriv hva som skjer her.", choices: [{ id: "continue", text: "Fortsett", next }] });
  else if (type === "end") node.text = "Skriv hvordan historien avsluttes.";
  else Object.assign(node, { cases: [{ id: "outcome_1", when: defaultCondition(story), next }], fallback: { next } });
  return node;
}

function renameLinks(story, from, to) {
  if (story.start === from) story.start = to;
  for (const node of story.nodes) {
    for (const item of node.choices ?? node.cases ?? []) if (item.next === from) item.next = to;
    if (node.fallback?.next === from) node.fallback.next = to;
    if (isInput(node) && node.next === from) node.next = to;
  }
}

export function createEditor(input, positions = {}, { idSuffix = "" } = {}) {
  let current = { story: structuredClone(input), positions: cleanPositions(positions), layoutVersion: LAYOUT_VERSION };
  const undo = [];
  const redo = [];
  let lastGroup;
  const snapshot = () => structuredClone(current);
  function change(edit, group) {
    const next = snapshot();
    edit(next.story, next.positions);
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    if (!group || group !== lastGroup) {
      undo.push(snapshot());
      if (undo.length > 80) undo.shift();
    }
    redo.length = 0;
    current = next;
    lastGroup = group;
  }
  return {
    snapshot,
    replace(snapshot) {
      current = { story: structuredClone(snapshot.story), positions: cleanPositions(snapshot.positions), layoutVersion: LAYOUT_VERSION };
      undo.length = 0; redo.length = 0; lastGroup = undefined;
    },
    change,
    endGroup() { lastGroup = undefined; },
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
    undo() {
      if (!undo.length) return;
      redo.push(snapshot()); current = undo.pop(); lastGroup = undefined;
    },
    redo() {
      if (!redo.length) return;
      undo.push(snapshot()); current = redo.pop(); lastGroup = undefined;
    },
    rename(from, to) {
      if (!ID.test(to)) throw new Error("Bruk små engelske bokstaver (a–z), tall og understrek (_). Start med en bokstav, for eksempel vaking_1.");
      change((story, layout) => {
        if (from === to) return;
        if (story.nodes.some(node => node.id === to)) throw new Error("Denne blokk-ID-en er allerede i bruk.");
        const node = story.nodes.find(node => node.id === from);
        if (!node) throw new Error("Blokken finnes ikke.");
        node.id = to;
        renameLinks(story, from, to);
        if (Object.hasOwn(layout, from)) { layout[to] = layout[from]; delete layout[from]; }
      });
    },
    add(type) {
      let id;
      change(story => {
        const next = story.nodes.find(node => node.type === "end")?.id ?? "";
        const node = createNode(story, type, next);
        if (idSuffix) node.id = uniqueId(story, `${node.id}_${idSuffix}`);
        id = node.id; story.nodes.push(node);
      });
      return id;
    },
    addStart() {
      let id;
      change((story, positions) => {
        if (story.nodes.some(node => node.type === "start")) throw new Error("Historien har allerede en startblokk.");
        const node = createNode(story, "start", story.start);
        if (idSuffix) node.id = uniqueId(story, `${node.id}_${idSuffix}`);
        const old = positions[story.start];
        if (old) positions[node.id] = snapPosition({ x: old.x, y: old.y - 220 });
        story.nodes.unshift(node); story.start = node.id; id = node.id;
      });
      return id;
    },
    convert(id, type) {
      change(story => {
        const node = story.nodes.find(node => node.id === id);
        if (!node || !["scene", "input"].includes(node.type) || !["scene", "input"].includes(type)) throw new Error("Bare hendelser og inndatablokker kan byttes mellom disse typene.");
        if (type === node.type) return;
        if (type === "input") {
          if (node.choices.length > 1 || node.choices.some(choice => choice.availableIf || choice.hint)) throw new Error("Behold ett valg uten tilgangskrav eller risikohint før du bytter til inndata. Da bevares veien videre.");
          node.next = node.choices[0]?.next ?? ""; node.fields = [];
          if (node.choices[0]?.effects) node.effects = node.choices[0].effects;
          delete node.choices;
        } else {
          node.choices = [{ id: "continue", text: "Fortsett", next: node.next, ...(node.effects ? { effects: node.effects } : {}) }];
          delete node.fields; delete node.next; delete node.effects;
        }
        node.type = type;
      });
    },
    addAfterChoice(nodeId, index) {
      let id;
      change((story, positions) => {
        const parent = story.nodes.find(node => node.id === nodeId);
        if (parent?.type !== "scene" || !Number.isInteger(index) || !parent.choices[index]) throw new Error("Valget finnes ikke i denne hendelsen.");
        const choice = parent.choices[index];
        const next = choice.next || (story.nodes.find(node => node.type === "end")?.id ?? "");
        const node = createNode(story, "scene", next);
        if (idSuffix) node.id = uniqueId(story, `${node.id}_${idSuffix}`);
        id = node.id; story.nodes.push(node); choice.next = id;
        for (const key of Object.keys(positions)) delete positions[key];
        Object.assign(positions, layoutGraph(story));
      });
      return id;
    },
    duplicate(id) {
      let copyId;
      change((story, layout) => {
        const original = story.nodes.find(node => node.id === id);
        if (!original) throw new Error("Blokken finnes ikke.");
        copyId = uniqueId(story, `${id}_copy${idSuffix ? "_" + idSuffix : ""}`);
        const copy = structuredClone(original);
        copy.id = copyId; copy.title += " (kopi)";
        for (const item of copy.choices ?? copy.cases ?? []) if (item.next === id) item.next = copyId;
        if (copy.fallback?.next === id) copy.fallback.next = copyId;
        if (isInput(copy) && copy.next === id) copy.next = copyId;
        if (copy.type === "start") copy.type = "input";
        story.nodes.push(copy);
        if (Object.hasOwn(layout, id)) layout[copyId] = snapPosition({ x: layout[id].x + 35, y: layout[id].y + 130 });
      });
      return copyId;
    },
    remove(id) {
      change((story, layout) => {
        if (story.start === id) throw new Error("Velg en annen startblokk før du sletter denne.");
        if (!story.nodes.some(node => node.id === id)) throw new Error("Blokken finnes ikke.");
        story.nodes = story.nodes.filter(node => node.id !== id);
        for (const node of story.nodes) {
          for (const item of node.choices ?? node.cases ?? []) if (item.next === id) item.next = "";
          if (node.fallback?.next === id) node.fallback.next = "";
          if (isInput(node) && node.next === id) node.next = "";
        }
        delete layout[id];
      });
    },
    connect(id, index, targetId) {
      change(story => {
        const node = story.nodes.find(item => item.id === id);
        if (!story.nodes.some(item => item.id === targetId)) throw new Error("Målblokken finnes ikke.");
        if (!Number.isInteger(index) || index < 0) throw new Error("Koblingspunktet finnes ikke.");
        const target = node?.type === "scene" ? node.choices[index]
          : node?.type === "check" ? (index === node.cases.length ? node.fallback : node.cases[index]) : node && isInput(node) && index === 0 ? node : null;
        if (!target) throw new Error("Koblingspunktet finnes ikke.");
        target.next = targetId;
      });
    },
  };
}

export function defaultCondition(story) {
  const stat = Object.keys(story.stats)[0];
  if (stat) return { stat, op: "gte", value: story.stats[stat].min };
  const flag = Object.keys(story.initialState.flags)[0];
  return { flag: flag ?? "missing_flag", op: "eq", value: true };
}

export function parseStory(text) {
  const story = JSON.parse(text);
  const result = validateStory(story);
  if (!result.valid) throw new Error("Filen er ikke en gyldig historie: " + result.errors.slice(0, 3).map(item => `${item.path}: ${item.message}`).join(" "));
  return story;
}

export function exportStory(story) {
  if (!validateStory(story).valid) throw new Error("Rett feilene i historien før du eksporterer. Utkastet beholdes i nettleseren.");
  return JSON.stringify(story, null, 2) + "\n";
}

export function exportProject(snapshot) {
  return JSON.stringify({ format: 1, layoutVersion: LAYOUT_VERSION, story: snapshot.story, positions: cleanPositions(snapshot.positions) }, null, 2) + "\n";
}

function cleanPositions(input) {
  const positions = {};
  if (!input || typeof input !== "object") return positions;
  for (const [id, point] of Object.entries(input)) {
    if (ID.test(id) && Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
      positions[id] = { x: point.x, y: point.y };
    }
  }
  return positions;
}

// Utkast kan inneholde tomme felt og brutte koblinger mens brukeren redigerer.
// Kontroller strukturen før den brukes av skjemaene, uten å kreve en ferdig graf.
export function readDraft(text) {
  const draft = JSON.parse(text);
  if (draft.format !== 1 || !draft.story) throw new Error("Ukjent utkastformat.");
  if (draft.layoutVersion !== undefined && ![1, LAYOUT_VERSION].includes(draft.layoutVersion)) throw new Error("Prosjektets kartformat støttes ikke av denne editoren.");
  const probe = structuredClone(draft.story);
  if (!Array.isArray(probe.nodes) || !probe.nodes.length) throw new Error("Utkastet mangler blokker.");
  probe.id = "draft"; probe.title = "Utkast"; probe.version = 1;
  if (Object.hasOwn(probe, "description")) probe.description = "Utkast";
  for (const stat of Object.values(probe.stats ?? {})) stat.label = "Stat";
  for (const variable of Object.values(probe.variables ?? {})) variable.label = "Variabel";
  for (const node of probe.nodes) {
    node.id = "draft"; node.title = "Utkast";
    if (node.type !== "check") {
      node.text = "Utkast";
      if (Object.hasOwn(node, "time")) node.time = "00:00";
      if (Object.hasOwn(node, "location")) node.location = "Utkast";
    }
    for (const item of node.choices ?? node.cases ?? []) {
      item.id = "draft"; item.next = "draft";
      if (Object.hasOwn(item, "text")) item.text = "Utkast";
      if (Object.hasOwn(item, "hint")) item.hint = "Utkast";
      if (item.unavailable) item.unavailable.reason = "Utkast";
    }
    if (node.fallback) node.fallback.next = "draft";
    if (isInput(node)) {
      node.next = "draft";
      for (const field of node.fields ?? []) { field.variable = "draft"; field.prompt = "Spørsmål"; }
      if (node.type === "input" && node.fields?.length === 0) node.fields.push({ variable: "draft", prompt: "Spørsmål" });
    }
    // Tomme valglister er en redigerbar mellomtilstand.
    if (node.type === "scene" && node.choices?.length === 0) node.choices.push({ id: "draft", text: "Utkast", next: "draft" });
    if (node.type === "check" && node.cases?.length === 0) node.cases.push({ id: "draft", when: { flag: "draft", op: "eq", value: true }, next: "draft" });
  }
  const result = validateStory(probe);
  if (result.errors.some(item => item.code === "schema")) throw new Error("Utkastet har et format editoren ikke kan lese.");
  return { story: draft.story, positions: cleanPositions(draft.positions), layoutVersion: draft.layoutVersion ?? 1 };
}

export function saveDraft(storage, snapshot) {
  storage.setItem(DRAFT_KEY, exportProject(snapshot));
}

export function layoutGraph(story, saved = {}, dimensions = {}) {
  const positions = cleanPositions(saved);
  const sizes = Object.fromEntries(story.nodes.map(node => [node.id, dimensions[node.id] ?? nodeDimensions(node)]));
  const depths = new Map(story.nodes.map(node => [node.id, 0]));
  const outgoing = new Map(story.nodes.map(node => [node.id, []]));
  for (const link of links(story)) {
    if (outgoing.has(link.to)) outgoing.get(link.from).push(link.to);
  }
  // Bruk lengste vei fremover, så sideveier møtes under alle forgjengerne.
  // Returkoblinger i løkker tegnes, men øker ikke dybden i oppsettet.
  const visited = new Set();
  const active = new Set();
  const order = [];
  const forward = new Map(story.nodes.map(node => [node.id, []]));
  function visit(id) {
    if (visited.has(id) || !outgoing.has(id)) return;
    visited.add(id); active.add(id);
    for (const next of outgoing.get(id)) {
      if (active.has(next) || next === story.start) continue;
      forward.get(id).push(next);
      visit(next);
    }
    active.delete(id); order.push(id);
  }
  visit(story.start);
  for (const node of story.nodes) visit(node.id);
  for (const id of order.reverse()) {
    for (const next of forward.get(id)) depths.set(next, Math.max(depths.get(next), depths.get(id) + 1));
  }
  const rowWidths = new Map(), rowHeights = new Map(), rowTops = new Map();
  for (const node of story.nodes) {
    const depth = depths.get(node.id), size = sizes[node.id];
    rowWidths.set(depth, (rowWidths.get(depth) ?? -74) + size.width + 74);
    rowHeights.set(depth, Math.max(rowHeights.get(depth) ?? 0, size.height));
  }
  let top = 45;
  for (const depth of [...rowHeights.keys()].sort((a, b) => a - b)) { rowTops.set(depth, top); top += rowHeights.get(depth) + 112; }
  const width = Math.max(216, ...rowWidths.values());
  const rows = new Map();
  const occupied = Object.entries(positions).filter(([id]) => sizes[id]).map(([id, point]) => ({ ...point, ...sizes[id] }));
  for (const node of story.nodes) {
    const depth = depths.get(node.id);
    const column = rows.get(depth) ?? 0, size = sizes[node.id];
    if (!Object.hasOwn(positions, node.id)) {
      const point = snapPosition({ x: 45 + (width - rowWidths.get(depth)) / 2 + column, y: rowTops.get(depth) });
      // Nye blokker skal ikke dekke blokker brukeren allerede har plassert.
      while (occupied.some(other => point.x < other.x + other.width + 30 && point.x + size.width + 30 > other.x && point.y < other.y + other.height + 30 && point.y + size.height + 30 > other.y)) point.x += Math.ceil((size.width + 74) / GRID_SIZE) * GRID_SIZE;
      positions[node.id] = point; occupied.push({ ...point, ...size });
    }
    rows.set(depth, column + size.width + 74);
  }
  return positions;
}

export function startPreview(story, { nodeId = story.start, initialState = story.initialState } = {}) {
  const preview = structuredClone(story);
  preview.start = nodeId;
  if (nodeId !== story.start) preview.nodes = preview.nodes.filter(node => node.type !== "start" || node.id === nodeId);
  preview.initialState = structuredClone(initialState);
  return createGame(preview);
}
