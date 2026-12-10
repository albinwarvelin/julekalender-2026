import { TODO_TEXT, validateStory } from "../js/validation.js";
import { createGame } from "../js/engine.js";
import { previewStory } from "../js/preview.js";
import { isInput, textConditionGroups } from "../js/variables.js";
import { formatNumber } from "../js/numbers.js";
import { orderLayers } from "./layout.js";
import { labelSize, routeConnections, routingScore, wrapLabel } from "./routing.js";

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
      { id: "start", type: "start", title: TODO_TEXT, text: TODO_TEXT, fields: [], next: "ending" },
      { id: "ending", type: "end", title: TODO_TEXT, text: TODO_TEXT },
    ],
  };
}

export function links(story) {
  return story.nodes.flatMap(node => {
    const items = node.type === "scene" ? node.choices.map(choice => [choice.next, choice.text])
      : node.type === "random" ? [[node.success.next, `${formatNumber(node.probability)} % · Lykkes`], [node.failure.next, `${formatNumber(100 - node.probability)} % · Mislykkes`]]
      : node.type === "check" ? [...node.cases.map(item => [item.next, conditionLabel(story, item.when)]), [node.fallback.next, "Ellers"]] : isInput(node) ? [[node.next, "Fortsett"]] : [];
    return items.map(([to, label], index) => ({ from: node.id, to, label, index,
      port: isInput(node) ? "↵" : node.type === "check" && index === node.cases.length ? "E" : String(index + 1) }));
  });
}

function conditionLabel(story, condition) {
  if (Object.hasOwn(condition, "expression")) return condition.expression || "Betingelse mangler";
  if (Object.hasOwn(condition, "variable")) {
    if (typeof condition.value === "string") {
      const operator = { eq: "er lik", ne: "er ikke lik", contains: "inneholder", not_contains: "inneholder ikke" }[condition.op] ?? condition.op;
      const groups = textConditionGroups(condition.value);
      const negative = condition.op === "ne" || condition.op === "not_contains";
      const conjunction = groups.some(values => values.length > 1);
      const labels = groups.map(values => {
        const text = values.map(value => `«${value}»`).join(" og ");
        return values.length > 1 && groups.length > 1 ? `(${text})` : text;
      });
      if (negative && conjunction) return `IKKE (@${condition.variable} ${condition.op === "ne" ? "er lik" : "inneholder"} ${labels.join(" eller ")})`;
      if (negative && groups.length > 1) return `@${condition.variable} ${condition.op === "ne" ? "er ikke lik noen av" : "inneholder ingen av"} ${labels.join(", ")}`;
      return `@${condition.variable} ${operator} ${labels.join(" eller ")}`;
    }
    const operator = { gte: "≥", gt: ">", lte: "≤", lt: "<", eq: "=", ne: "≠" }[condition.op] ?? condition.op;
    return `@${condition.variable} ${operator} ${formatNumber(condition.value)}`;
  }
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
  if (!["scene", "check", "random", "end", "input", "start"].includes(type)) throw new Error("Ukjent blokktype.");
  const node = { id: uniqueId(story, `${type}_1`), type, title: TODO_TEXT };
  if (isInput(node)) Object.assign(node, { text: TODO_TEXT, fields: [], next });
  else if (type === "scene") Object.assign(node, { text: TODO_TEXT, choices: [{ id: "continue", text: TODO_TEXT, next }] });
  else if (type === "end") node.text = TODO_TEXT;
  else if (type === "random") Object.assign(node, { probability: 50, success: { next }, failure: { next } });
  else Object.assign(node, { cases: [{ id: "outcome_1", when: defaultCondition(story), next }], fallback: { next } });
  return node;
}

function transitionItems(node) {
  return node.choices ?? node.cases ?? (node.type === "random" ? [node.success, node.failure] : []);
}

function renameLinks(story, from, to) {
  if (story.start === from) story.start = to;
  for (const node of story.nodes) {
    for (const item of transitionItems(node)) if (item.next === from) item.next = to;
    if (node.fallback?.next === from) node.fallback.next = to;
    if (isInput(node) && node.next === from) node.next = to;
  }
}

export function createEditor(input, positions = {}, { idSuffix = "", history = true } = {}) {
  // Reads share immutable state. Only snapshots intended for export or external
  // mutation need a deep copy; ordinary edits copy the affected entity.
  function freeze(value) {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
    for (const item of Object.values(value)) freeze(item);
    return Object.freeze(value);
  }
  let current = freeze({ story: structuredClone(input), positions: cleanPositions(positions), layoutVersion: LAYOUT_VERSION });
  const undo = [];
  const redo = [];
  let lastGroup;
  const snapshot = () => structuredClone(current);
  function commit(next, group) {
    if (history && (!group || group !== lastGroup)) {
      undo.push(current);
      if (undo.length > 80) undo.shift();
    }
    redo.length = 0;
    current = freeze(next);
    lastGroup = group;
  }
  function change(edit, group) {
    const next = snapshot();
    edit(next.story, next.positions);
    if (JSON.stringify(next) !== JSON.stringify(current)) commit(next, group);
  }
  function changeNode(id, edit, group) {
    const index = current.story.nodes.findIndex(node => node.id === id);
    if (index < 0) throw new Error("Blokken finnes ikke.");
    const node = structuredClone(current.story.nodes[index]);
    edit(node);
    if (node.id !== id) throw new Error("Bruk rename for å endre blokk-ID.");
    if (JSON.stringify(node) === JSON.stringify(current.story.nodes[index])) return;
    const nodes = [...current.story.nodes]; nodes[index] = node;
    commit({ ...current, story: { ...current.story, nodes } }, group);
  }
  function changeMeta(edit, group) {
    const { nodes, ...meta } = current.story;
    const next = { ...structuredClone(meta), nodes };
    edit(next);
    const { nodes: nextNodes, ...nextMeta } = next;
    if (nextNodes !== nodes) throw new Error("Bruk change for å endre blokkrekkefølgen.");
    if (JSON.stringify(meta) !== JSON.stringify(nextMeta)) commit({ ...current, story: next }, group);
  }
  return {
    snapshot, read: () => current, changeNode, changeMeta,
    move(id, point) {
      if (!current.story.nodes.some(node => node.id === id)) throw new Error("Blokken finnes ikke.");
      const position = cleanPositions({ [id]: point })[id];
      if (!position) throw new Error("Ugyldig blokkplassering.");
      if (current.positions[id]?.x === position.x && current.positions[id]?.y === position.y) return;
      commit({ ...current, positions: { ...current.positions, [id]: position } });
    },
    replace(snapshot) {
      const previous = new Map(current.story.nodes.map(node => [node.id, node]));
      const { nodes, ...meta } = snapshot.story;
      current = freeze({ story: { ...structuredClone(meta), nodes: nodes.map(node => {
        const old = previous.get(node.id);
        return old && JSON.stringify(old) === JSON.stringify(node) ? old : structuredClone(node);
      }) }, positions: cleanPositions(snapshot.positions), layoutVersion: LAYOUT_VERSION });
      undo.length = 0; redo.length = 0; lastGroup = undefined;
    },
    change,
    endGroup() { lastGroup = undefined; },
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
    undo() {
      if (!undo.length) return;
      redo.push(current); current = undo.pop(); lastGroup = undefined;
    },
    redo() {
      if (!redo.length) return;
      undo.push(current); current = redo.pop(); lastGroup = undefined;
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
    add(type, place) {
      let id;
      change((story, positions) => {
        const next = story.nodes.find(node => node.type === "end")?.id ?? "";
        const node = createNode(story, type, next);
        if (idSuffix) node.id = uniqueId(story, `${node.id}_${idSuffix}`);
        id = node.id; story.nodes.push(node);
        if (place) positions[id] = snapPosition(place(node));
      });
      return id;
    },
    addStart(place) {
      let id;
      change((story, positions) => {
        if (story.nodes.some(node => node.type === "start")) throw new Error("Historien har allerede en startblokk.");
        const node = createNode(story, "start", story.start);
        if (idSuffix) node.id = uniqueId(story, `${node.id}_${idSuffix}`);
        const old = positions[story.start];
        if (place) positions[node.id] = snapPosition(place(node));
        else if (old) positions[node.id] = snapPosition({ x: old.x, y: old.y - 220 });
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
          if (node.choices.length > 1 || node.choices.some(choice => choice.availableIf || choice.hint || choice.showProbability)) throw new Error("Behold ett valg uten tilgangskrav eller risikoinformasjon før du bytter til inndata. Da bevares veien videre.");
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
    addAfterChoice(nodeId, index, type = "scene", place) {
      let id;
      change((story, positions) => {
        const parent = story.nodes.find(node => node.id === nodeId);
        if (parent?.type !== "scene" || !Number.isInteger(index) || !parent.choices[index]) throw new Error("Valget finnes ikke i denne hendelsen.");
        const choice = parent.choices[index];
        if (!["scene", "random"].includes(type)) throw new Error("Velg hendelse eller tilfeldighet.");
        const next = choice.next || (story.nodes.find(node => node.type === "end")?.id ?? "");
        const node = createNode(story, type, next);
        if (idSuffix) node.id = uniqueId(story, `${node.id}_${idSuffix}`);
        id = node.id; story.nodes.push(node); choice.next = id;
        const parentPosition = positions[nodeId];
        positions[id] = snapPosition(place ? place(node) : { x: parentPosition?.x ?? 0, y: (parentPosition?.y ?? 0) + 220 });
      });
      return id;
    },
    duplicate(id, place) {
      let copyId;
      change((story, layout) => {
        const original = story.nodes.find(node => node.id === id);
        if (!original) throw new Error("Blokken finnes ikke.");
        copyId = uniqueId(story, `${id}_copy${idSuffix ? "_" + idSuffix : ""}`);
        const copy = structuredClone(original);
        copy.id = copyId; copy.title += " (kopi)";
        for (const item of transitionItems(copy)) if (item.next === id) item.next = copyId;
        if (copy.fallback?.next === id) copy.fallback.next = copyId;
        if (isInput(copy) && copy.next === id) copy.next = copyId;
        if (copy.type === "start") copy.type = "input";
        story.nodes.push(copy);
        if (place) layout[copyId] = snapPosition(place(copy));
        else if (Object.hasOwn(layout, id)) layout[copyId] = snapPosition({ x: layout[id].x + 35, y: layout[id].y + 130 });
      });
      return copyId;
    },
    remove(id) {
      change((story, layout) => {
        if (story.start === id) throw new Error("Velg en annen startblokk før du sletter denne.");
        if (!story.nodes.some(node => node.id === id)) throw new Error("Blokken finnes ikke.");
        story.nodes = story.nodes.filter(node => node.id !== id);
        for (const node of story.nodes) {
          for (const item of transitionItems(node)) if (item.next === id) item.next = "";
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
          : node?.type === "random" ? [node.success, node.failure][index]
          : node?.type === "check" ? (index === node.cases.length ? node.fallback : node.cases[index]) : node && isInput(node) && index === 0 ? node : null;
        if (!target) throw new Error("Koblingspunktet finnes ikke.");
        target.next = targetId;
      });
    },
  };
}

export function defaultCondition(story) {
  const stat = Object.keys(story.stats)[0];
  if (stat) return { expression: `stats.${stat} >= ${story.stats[stat].min}` };
  const flag = Object.keys(story.initialState.flags)[0];
  if (!flag) {
    const variable = Object.keys(story.variables ?? {})[0];
    if (variable) return { expression: story.variables[variable].type === "text" ? "" : `@${variable} >= 0` };
  }
  return { expression: flag ? `flags.${flag}` : "" };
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
    if (!["check", "random"].includes(node.type)) {
      node.text = "Utkast";
      if (Object.hasOwn(node, "time")) node.time = "00:00";
      if (Object.hasOwn(node, "location")) node.location = "Utkast";
    }
    if (node.type === "random" && typeof node.probability === "number" && Number.isFinite(node.probability)) node.probability = 50;
    for (const item of transitionItems(node)) {
      if (node.type !== "random") item.id = "draft";
      item.next = "draft";
      if (Object.hasOwn(item, "text")) item.text = "Utkast";
      if (Object.hasOwn(item, "hint")) item.hint = "Utkast";
      if (item.unavailable) item.unavailable.reason = "Utkast";
      const condition = item.when ?? item.availableIf;
      if (condition && typeof condition.value === "string") condition.value = "Utkast";
      if (condition && typeof condition.expression === "string") condition.expression = "true";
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
  // Ordinary edits keep the saved layout; only missing positions need arranging.
  if (story.nodes.every(node => Object.hasOwn(positions, node.id))) return positions;
  return buildLayout(story, positions, dimensions).positions;
}

export function arrangeGraph(story, dimensions = {}, edges = links(story), route = routeConnections) {
  let best, bestScore;
  for (const passes of [0, 2, 4]) {
    const candidate = buildLayout(story, {}, dimensions, passes, edges);
    const blocks = Object.fromEntries(story.nodes.map(node => {
      const { width, height } = dimensions[node.id] ?? nodeDimensions(node);
      return [node.id, { ...candidate.positions[node.id], width, height }];
    }));
    const score = routingScore(route(edges, blocks, candidate.corridors), blocks);
    const difference = bestScore ? score.findIndex((value, i) => Math.abs(value - bestScore[i]) > 0.001) : -1;
    if (!best || (difference >= 0 && score[difference] < bestScore[difference])) { best = candidate; bestScore = score; }
  }
  return best;
}

function buildLayout(story, positions, dimensions, alignmentPasses = 3, edges = links(story)) {
  const sizes = Object.fromEntries(story.nodes.map(node => [node.id, dimensions[node.id] ?? nodeDimensions(node)]));
  const depths = new Map(story.nodes.map(node => [node.id, 0]));
  const outgoing = new Map(story.nodes.map(node => [node.id, []]));
  for (const link of edges) {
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
  const rowWidths = new Map();
  const layers = orderLayers(story.nodes.map(node => node.id), depths, edges, true);
  const sizeOf = node => node.id === null ? { width: 32, height: 0 } : sizes[node.id];
  for (const [depth, row] of layers) {
    rowWidths.set(depth, row.reduce((sum, node) => sum + sizeOf(node).width + 74, -74));
  }
  const width = Math.max(216, ...rowWidths.values());
  for (const [depth, row] of layers) {
    let column = 0;
    for (const node of row) { node.size = sizeOf(node); node.center = (width - rowWidths.get(depth)) / 2 + column + node.size.width / 2; column += node.size.width + 74; }
  }
  // Align chains and shared continuations, then compact each ordered row without
  // losing the corridors reserved for links that pass through it.
  for (let pass = 0; pass < alignmentPasses; pass++) for (const down of [true, false]) {
    for (const row of down ? layers.values() : [...layers.values()].reverse()) {
      const wanted = row.map(node => {
        const neighbours = (down ? node.incoming : node.outgoing).map(edge => down
          ? edge.from.center + edge.offset * edge.from.size.width : edge.to.center - edge.offset * node.size.width);
        return neighbours.length ? neighbours.reduce((sum, value) => sum + value, 0) / neighbours.length : node.center;
      });
      const packed = [...wanted];
      for (let i = 1; i < row.length; i++) packed[i] = Math.max(packed[i], packed[i - 1] + (row[i - 1].size.width + row[i].size.width) / 2 + (row[i - 1].id === null || row[i].id === null ? 44 : 64));
      const shift = wanted.reduce((sum, value, i) => sum + value - packed[i], 0) / row.length;
      row.forEach((node, i) => { node.center = packed[i] + shift; });
    }
  }
  const left = Math.min(...[...layers.values()].flatMap(row => row.map(node => node.center - node.size.width / 2)));
  const automatic = !Object.keys(positions).length;
  const incoming = new Map(story.nodes.map(node => [node.id, []]));
  for (const edge of edges) if (incoming.has(edge.to) && depths.get(edge.from) < depths.get(edge.to)) incoming.get(edge.to).push(edge);
  function gap(edge) {
    const textHeight = labelSize(wrapLabel(edge.label)).height;
    const single = outgoing.get(edge.from).length === 1 && incoming.get(edge.to).length === 1;
    return textHeight + (single ? 36 : outgoing.get(edge.from).length > 1 ? 84 : 64);
  }
  const occupied = Object.entries(positions).filter(([id]) => sizes[id]).map(([id, point]) => ({ ...point, ...sizes[id] }));
  for (const row of layers.values()) {
    for (const node of row) {
      const { id, size } = node;
      if (id !== null && !Object.hasOwn(positions, id)) {
        const parents = incoming.get(id);
        const top = Math.max(45, ...parents.map(edge => positions[edge.from].y + sizes[edge.from].height + gap(edge)));
        const point = snapPosition({ x: 45 + node.center - size.width / 2 - left, y: top });
        if (parents.length && point.y < top) point.y += GRID_SIZE;
        // Nye blokker skal ikke dekke blokker brukeren allerede har plassert.
        let collision;
        while ((collision = occupied.find(other => point.x < other.x + other.width + 30 && point.x + size.width + 30 > other.x && point.y < other.y + other.height + 30 && point.y + size.height + 30 > other.y))) {
          if (automatic) point.y = Math.ceil((collision.y + collision.height + 30) / GRID_SIZE) * GRID_SIZE;
          else point.x += Math.ceil((size.width + 74) / GRID_SIZE) * GRID_SIZE;
        }
        positions[id] = point; occupied.push({ ...point, ...size });
      }
    }
  }
  const corridors = {};
  for (const row of layers.values()) {
    const actual = row.filter(node => node.id !== null);
    const top = Math.min(...actual.map(node => positions[node.id].y)), bottom = Math.max(...actual.map(node => positions[node.id].y + node.size.height));
    for (const node of row.filter(node => node.id === null)) {
      const { from, to, index } = node.link, key = `${from}/${index}`;
      const low = positions[from].y + sizes[from].height + 40, high = positions[to].y - 40;
      if (high < low) continue;
      const x = snapPosition({ x: 45 + node.center - node.size.width / 2 - left, y: 0 }).x + node.size.width / 2;
      for (const y of [Math.max(low, Math.min(high, top - 34)), Math.max(low, Math.min(high, bottom + 34))]) {
        if (Object.entries(positions).some(([id, point]) => sizes[id] && point.x - 24 < x && x < point.x + sizes[id].width + 24 && point.y - 24 < y && y < point.y + sizes[id].height + 24)) continue;
        (corridors[key] ??= []).push({ x, y });
      }
    }
  }
  for (const [key, points] of Object.entries(corridors)) {
    const ordered = [];
    for (const point of points.sort((a, b) => a.y - b.y)) {
      const previous = ordered.at(-1);
      if (previous && (point.y === previous.y && point.x === previous.x || point.x !== previous.x && point.y - previous.y < 36)) continue;
      ordered.push(point);
    }
    corridors[key] = ordered;
  }
  return { positions, corridors };
}

export function startPreview(story, options = {}) {
  return createGame(previewStory(story, options), { seed: options.seed });
}
