import { createEditor, LAYOUT_VERSION, readDraft } from "./model.js";

export const USERS = { Albin: "#79b5ff", Peter: "#ffbc70", Sondre: "#bd9aff", Isak: "#69d3ad" };
export const POLL_INTERVAL = 4000;
const clone = value => structuredClone(value);
const equal = (a, b) => a === b || (a?.node && b?.node && a.node === b.node && a.position === b.position) || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function entities(project, keys) {
  if (keys) return Object.fromEntries(keys.map(key => {
    if (key === "meta") { const { nodes, ...meta } = project.story; return [key, meta]; }
    const id = key.slice(5), node = project.story.nodes.find(node => node.id === id);
    return [key, node ? { node, position: project.positions[id] ?? null } : undefined];
  }));
  const { nodes, ...meta } = project.story;
  return Object.fromEntries([["meta", meta], ...nodes.map(node => [`node:${node.id}`, { node, position: project.positions[node.id] ?? null }])]);
}
export function projectFromEntities(records, { copy = true } = {}) {
  const nodes = Object.entries(records).filter(([key]) => key.startsWith("node:")).map(([, value]) => value);
  const value = item => copy ? clone(item) : item;
  return { format: 1, layoutVersion: LAYOUT_VERSION, story: { ...value(records.meta), nodes: nodes.map(item => value(item.node)) },
    positions: Object.fromEntries(nodes.filter(item => item.position).map(item => [item.node.id, value(item.position)])) };
}
function difference(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => !equal(before[key], after[key]));
}

// Own undo entries contain only the entities changed by that action.
export function createSharedEditor(state, user) {
  let remote = entities(clone(state.project)), versions = { ...state.versions }, revision = state.revision;
  const base = createEditor(state.project.story, state.project.positions, { idSuffix: user.toLowerCase(), history: false });
  const undo = [], redo = [];
  const dirty = new Set();
  let lastGroup;
  function markDirty(keys, local = entities(base.read())) {
    for (const key of keys) {
      if (equal(remote[key], local[key])) dirty.delete(key); else dirty.add(key);
    }
  }
  function edit(action, group, affected) {
    const before = entities(base.read(), affected);
    const result = action();
    const after = entities(base.read(), affected);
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
    markDirty(keys, after);
    return result;
  }
  function moveHistory(from, to, backwards) {
    const entry = from.at(-1); if (!entry) return;
    const current = entities(base.read());
    const expected = backwards ? entry.after : entry.before;
    for (const key of Object.keys(expected)) {
      if ((versions[key] ?? 0) !== entry.versions[key] || !equal(current[key], expected[key])) {
        throw new Error("Kan ikke angre eller gjøre om: en berørt blokk er endret etter handlingen din. Andres endringer beholdes.");
      }
    }
    for (const [key, value] of Object.entries(backwards ? entry.before : entry.after)) {
      if (value === null) delete current[key]; else current[key] = clone(value);
    }
    base.replace(projectFromEntities(current, { copy: false })); from.pop(); to.push(entry); lastGroup = undefined;
    markDirty(Object.keys(expected));
  }
  return {
    snapshot: base.snapshot, read: base.read,
    change(fn, group) { return edit(() => base.change(fn), group); },
    changeNode(id, fn, group) { return edit(() => base.changeNode(id, fn, group), group, [`node:${id}`]); },
    changeMeta(fn, group) { return edit(() => base.changeMeta(fn, group), group, ["meta"]); },
    move(id, point) { return edit(() => base.move(id, point), undefined, [`node:${id}`]); },
    rename(from, to) { return edit(() => base.rename(from, to)); },
    add(type, place) { return edit(() => base.add(type, place)); },
    addStart(place) { return edit(() => base.addStart(place)); },
    convert(id, type) { return edit(() => base.convert(id, type)); },
    addAfterChoice(id, index, type, place) { return edit(() => base.addAfterChoice(id, index, type, place)); },
    duplicate(id, place) { return edit(() => base.duplicate(id, place)); },
    remove(id) { return edit(() => base.remove(id)); },
    connect(id, index, target) { return edit(() => base.connect(id, index, target)); },
    endGroup() { lastGroup = undefined; },
    canUndo: () => undo.length > 0, canRedo: () => redo.length > 0,
    undo() { moveHistory(undo, redo, true); }, redo() { moveHistory(redo, undo, false); },
    revision: () => revision,
    changes() {
      const local = entities(base.read(), [...dirty]);
      return [...dirty].map(key => ({ key, version: versions[key] ?? 0, value: clone(local[key] ?? null) }));
    },
    hasChanges: () => dirty.size > 0,
    receive(next, sent = []) {
      let incoming, nextVersions;
      if (Object.hasOwn(next, "project")) {
        readDraft(JSON.stringify(next.project));
        incoming = entities(clone(next.project)); nextVersions = { ...next.versions };
      } else {
        incoming = { ...remote }; nextVersions = { ...versions };
        for (const change of next.changes) {
          if (change.value === null) delete incoming[change.key]; else incoming[change.key] = clone(change.value);
          nextVersions[change.key] = change.version;
        }
        if (next.nodeOrder) incoming = Object.fromEntries([["meta", incoming.meta], ...next.nodeOrder.map(id => [`node:${id}`, incoming[`node:${id}`]])]);
        readDraft(JSON.stringify(projectFromEntities(incoming, { copy: false })));
      }
      const local = entities(base.read()), fresh = { ...incoming };
      if (!sent.length && difference(remote, fresh).length) lastGroup = undefined;
      const acknowledged = new Map(sent.map(change => [change.key, change]));
      const conflicts = [];
      // A newer edit can equal the old remote value (e.g. undo during save).
      // It still differs from the acknowledged request and must be preserved.
      const affected = new Set([...dirty, ...acknowledged.keys()]);
      for (const key of affected) {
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
      base.replace(projectFromEntities(fresh, { copy: false }));
      markDirty(affected);
      return conflicts;
    },
  };
}
