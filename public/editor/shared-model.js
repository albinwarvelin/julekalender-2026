import { createEditor, LAYOUT_VERSION, readDraft } from "./model.js";

export const USERS = { Albin: "#79b5ff", Peter: "#ffbc70", Sondre: "#bd9aff", Isak: "#69d3ad" };
export const POLL_INTERVAL = 4000;
const clone = value => structuredClone(value);
const equal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function entities(project) {
  const { nodes, ...meta } = project.story;
  return Object.fromEntries([["meta", meta], ...nodes.map(node => [`node:${node.id}`, { node, position: project.positions[node.id] ?? null }])]);
}
export function projectFromEntities(records) {
  const nodes = Object.entries(records).filter(([key]) => key.startsWith("node:")).map(([, value]) => value);
  return { format: 1, layoutVersion: LAYOUT_VERSION, story: { ...clone(records.meta), nodes: nodes.map(value => clone(value.node)) },
    positions: Object.fromEntries(nodes.filter(value => value.position).map(value => [value.node.id, clone(value.position)])) };
}
function difference(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => !equal(before[key], after[key]));
}

// Own undo entries contain only the entities changed by that action.
export function createSharedEditor(state, user) {
  let remote = entities(state.project), versions = { ...state.versions }, revision = state.revision;
  const base = createEditor(state.project.story, state.project.positions, { idSuffix: user.toLowerCase() });
  const undo = [], redo = [];
  let lastGroup;
  function edit(action, group) {
    const before = entities(base.snapshot());
    const result = action();
    const after = entities(base.snapshot());
    const keys = difference(before, after);
    if (!keys.length) return result;
    let entry = group && group === lastGroup ? undo.at(-1) : null;
    if (!entry) {
      entry = { before: {}, after: {}, versions: {} }; undo.push(entry);
      if (undo.length > 80) undo.shift();
    }
    for (const key of keys) {
      if (!Object.hasOwn(entry.before, key)) { entry.before[key] = clone(before[key] ?? null); entry.versions[key] = versions[key] ?? 0; }
      entry.after[key] = clone(after[key] ?? null);
    }
    redo.length = 0; lastGroup = group;
    return result;
  }
  function moveHistory(from, to, backwards) {
    const entry = from.at(-1); if (!entry) return;
    const current = entities(base.snapshot());
    const expected = backwards ? entry.after : entry.before;
    for (const key of Object.keys(expected)) {
      if ((versions[key] ?? 0) !== entry.versions[key] || !equal(current[key], expected[key])) {
        throw new Error("Kan ikke angre eller gjøre om: en berørt blokk er endret etter handlingen din. Andres endringer beholdes.");
      }
    }
    for (const [key, value] of Object.entries(backwards ? entry.before : entry.after)) {
      if (value === null) delete current[key]; else current[key] = clone(value);
    }
    base.replace(projectFromEntities(current)); from.pop(); to.push(entry); lastGroup = undefined;
  }
  return {
    snapshot: base.snapshot,
    change(fn, group) { return edit(() => base.change(fn), group); },
    rename(from, to) { return edit(() => base.rename(from, to)); },
    add(type) { return edit(() => base.add(type)); },
    addStart() { return edit(() => base.addStart()); },
    convert(id, type) { return edit(() => base.convert(id, type)); },
    addAfterChoice(id, index, type) { return edit(() => base.addAfterChoice(id, index, type)); },
    duplicate(id) { return edit(() => base.duplicate(id)); },
    remove(id) { return edit(() => base.remove(id)); },
    connect(id, index, target) { return edit(() => base.connect(id, index, target)); },
    endGroup() { lastGroup = undefined; },
    canUndo: () => undo.length > 0, canRedo: () => redo.length > 0,
    undo() { moveHistory(undo, redo, true); }, redo() { moveHistory(redo, undo, false); },
    revision: () => revision,
    changes() {
      const local = entities(base.snapshot());
      return difference(remote, local).map(key => ({ key, version: versions[key] ?? 0, value: clone(local[key] ?? null) }));
    },
    receive(next, sent = []) {
      let incoming, nextVersions;
      if (Object.hasOwn(next, "project")) {
        readDraft(JSON.stringify(next.project));
        incoming = entities(next.project); nextVersions = { ...next.versions };
      } else {
        incoming = clone(remote); nextVersions = { ...versions };
        for (const change of next.changes) {
          if (change.value === null) delete incoming[change.key]; else incoming[change.key] = clone(change.value);
          nextVersions[change.key] = change.version;
        }
        if (next.nodeOrder) incoming = Object.fromEntries([["meta", incoming.meta], ...next.nodeOrder.map(id => [`node:${id}`, incoming[`node:${id}`]])]);
        readDraft(JSON.stringify(projectFromEntities(incoming)));
      }
      const local = entities(base.snapshot()), fresh = clone(incoming);
      if (!sent.length && difference(remote, fresh).length) lastGroup = undefined;
      const dirty = new Set(difference(remote, local));
      const acknowledged = new Map(sent.map(change => [change.key, change]));
      const conflicts = [];
      for (const key of dirty) {
        const ack = acknowledged.get(key);
        if (ack) {
          // Keystrokes made while the request was in flight remain pending.
          if (!equal(local[key], ack.value)) {
            if (local[key] === undefined) delete fresh[key]; else fresh[key] = local[key];
          }
        } else if ((nextVersions[key] ?? 0) === (versions[key] ?? 0)) {
          if (local[key] === undefined) delete fresh[key]; else fresh[key] = local[key];
        } else conflicts.push(key);
      }
      for (const change of sent) {
        for (const entry of [...undo, ...redo]) {
          if (Object.hasOwn(entry.versions, change.key) && entry.versions[change.key] === (versions[change.key] ?? 0)) entry.versions[change.key] = nextVersions[change.key] ?? 0;
        }
      }
      remote = incoming; versions = nextVersions; revision = next.revision;
      base.replace(projectFromEntities(fresh));
      return conflicts;
    },
  };
}
