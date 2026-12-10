import { formatNumber } from "./numbers.js";
import { conditionVariables } from "./conditions.js";
export { normalizeText, textConditionGroups } from "./conditions.js";

export const isInput = node => node.type === "start" || node.type === "input";
const references = () => /@@|@(stats|flags)\.([a-z0-9_]*)|@([a-z][a-z0-9_]*)/g;
function textReferences(text) {
  return [...String(text ?? "").matchAll(references())].filter(match => match[1] || match[3])
    .map(match => ({ collection: match[1] ?? "variables", id: match[2] ?? match[3], token: match[0] }));
}
export function variableReferences(text) {
  return textReferences(text).filter(ref => ref.collection === "variables").map(ref => ref.id);
}
export function interpolate(text, values, state = {}) {
  return String(text ?? "").replace(references(), (match, collection, qualifiedId, variableId) => {
    if (!collection && !variableId) return "@";
    const id = qualifiedId ?? variableId;
    if (collection) {
      if (!Object.hasOwn(state[collection] ?? {}, id)) throw new Error(`${collection === "stats" ? "Statshenvisningen" : "Flagghenvisningen"} ${match} mangler en verdi.`);
      return collection === "flags" ? (state.flags[id] ? "ja" : "nei") : formatNumber(state.stats[id]);
    }
    // Preserve existing stories that already use a custom variable named score.
    if (id === "score" && !Object.hasOwn(values, id) && Object.hasOwn(state, "score")) return formatNumber(state.score);
    if (!Object.hasOwn(values, id)) throw new Error(`Variabelen @${id} mangler en verdi.`);
    return typeof values[id] === "number" ? formatNumber(values[id]) : values[id];
  });
}
export function inputValues(fields, definitions, values) {
  const result = {};
  for (const field of fields) {
    const raw = values?.[field.variable], label = definitions[field.variable].label;
    if (raw === undefined || raw === null || String(raw).trim() === "") throw new Error(`Svar på «${label}» før du fortsetter.`);
    if (definitions[field.variable].type === "number") {
      const text = String(raw).trim().replace(",", ".");
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text))) throw new Error(`«${label}» må være et gyldig tall.`);
      result[field.variable] = Number(text);
    } else result[field.variable] = String(raw).trim();
  }
  return result;
}

export function validateVariables(...args) {
  const steps = validateVariableSteps(...args);
  while (!steps.next().done) { /* Synchronous callers use the same checks. */ }
}

export function* validateVariableSteps(story, { nodes, outgoing, reachable, reverse, paths }, issue) {
  const definitions = story.variables ?? {}, all = Object.keys(definitions), initial = story.initialState.variables ?? {};
  for (const [id, value] of Object.entries(initial)) {
    yield;
    if (!Object.hasOwn(definitions, id)) issue("unknown-variable", `/initialState/variables/${id}`, `Ukjent variabel @${id}.`);
    else if (definitions[id].type === "number" ? typeof value !== "number" || !Number.isFinite(value) : typeof value !== "string" || !value.trim()) issue("variable-value", `/initialState/variables/${id}`, `Startverdien for @${id} har feil type eller er tom.`);
  }
  const supplied = new Map();
  for (const node of nodes.values()) {
    yield;
    const fields = isInput(node) ? node.fields : [], seen = new Set();
    for (const [index, field] of fields.entries()) {
      const path = `${paths.get(node.id)}/fields/${index}/variable`;
      if (!Object.hasOwn(definitions, field.variable)) issue("unknown-variable", path, `Ukjent variabel @${field.variable}. Opprett den under «Variabler».`);
      if (seen.has(field.variable)) issue("duplicate-field", path, `@${field.variable} blir spurt om flere ganger i samme blokk.`);
      seen.add(field.variable);
    }
    supplied.set(node.id, new Set([...seen, ...Object.keys(node.effects?.variables ?? {})]));
    if (node.type === "start" && node.id !== story.start) issue("start-position", `${paths.get(node.id)}/type`, "En startblokk må være historiens start. Bruk en inndatablokk for spørsmål senere i historien.");
    if (node.type === "start" && reverse.get(node.id).length) issue("start-incoming", paths.get(node.id), "Startblokken kan ikke ha innkommende koblinger.");
  }
  // Keep individual incoming edges: two choices from the same parent can
  // guarantee different values, even when they lead to the same destination.
  const incoming = new Map([...nodes.keys()].map(id => [id, []]));
  for (const [from, edges] of outgoing) for (const edge of edges) incoming.get(edge.next).push({
    from, supplied: new Set([...supplied.get(from), ...Object.keys(edge.effects?.variables ?? {})]),
  });
  // Must-analysis: intersect values guaranteed by every reachable predecessor.
  // Start at the lattice top for other nodes so loops cannot invent values.
  const available = new Map([...reachable].map(id => [id, new Set(id === story.start ? Object.keys(initial) : all)]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of reachable) {
      yield;
      if (id === story.start) continue;
      const parents = incoming.get(id).filter(parent => reachable.has(parent.from));
      const next = new Set(all.filter(name => parents.length && parents.every(parent => available.get(parent.from).has(name) || parent.supplied.has(name))));
      if (next.size !== available.get(id).size || [...next].some(name => !available.get(id).has(name))) { available.set(id, next); changed = true; }
    }
  }
  for (const node of nodes.values()) {
    yield;
    const path = paths.get(node.id), texts = [["title", node.title], ["text", node.text], ["location", node.location]];
    for (const [index, choice] of (node.choices ?? []).entries()) {
      texts.push([`choices/${index}/text`, choice.text], [`choices/${index}/hint`, choice.hint], [`choices/${index}/unavailable/reason`, choice.unavailable?.reason]);
    }
    for (const [index, field] of (node.fields ?? []).entries()) texts.push([`fields/${index}/prompt`, field.prompt]);
    const references = [];
    for (const [field, text] of texts) {
      const seen = new Set();
      for (const { collection, id, token } of textReferences(text)) {
        const key = `${collection}/${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (collection === "variables") {
          if (id !== "score" || Object.hasOwn(definitions, id)) references.push([field, id]);
        } else if (!Object.hasOwn(collection === "stats" ? story.stats : story.initialState.flags, id)) {
          issue(collection === "stats" ? "unknown-stat" : "unknown-flag", `${path}/${field}`, id
            ? `Ukjent ${collection === "stats" ? "stat" : "flagg"} ${token}. Bruk ID-en fra «Variabler», eller opprett feltet der.`
            : `Henvisningen ${token} mangler en ID. Skriv @${collection}.id med ID-en fra «Variabler».`);
        }
      }
    }
    for (const [index, choice] of (node.choices ?? []).entries()) if (choice.availableIf) {
      for (const name of conditionVariables(choice.availableIf, story)) references.push([`choices/${index}/availableIf/${Object.hasOwn(choice.availableIf, "expression") ? "expression" : "variable"}`, name]);
    }
    for (const [index, outcome] of (node.cases ?? []).entries()) {
      for (const name of conditionVariables(outcome.when, story)) references.push([`cases/${index}/when/${Object.hasOwn(outcome.when, "expression") ? "expression" : "variable"}`, name]);
    }
    for (const [field, name] of references) {
      if (!Object.hasOwn(definitions, name)) issue("unknown-variable", `${path}/${field}`, `Ukjent variabel @${name}. Opprett den under «Variabler», eller rett navnet.`);
      else if (reachable.has(node.id) && !available.get(node.id).has(name)) {
        const missing = [...new Set(incoming.get(node.id).filter(parent => reachable.has(parent.from) && !available.get(parent.from).has(name) && !parent.supplied.has(name)).map(parent => parent.from))];
        issue("unset-variable", `${path}/${field}`, `@${name} har ikke garantert en verdi her.${missing.length ? ` Veien via ${missing.map(id => `«${nodes.get(id).title || id}»`).join(", ")} mangler utfylling.` : " Spør om verdien i en tidligere blokk."}`);
      }
    }
  }
}
