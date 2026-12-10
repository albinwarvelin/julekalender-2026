import { validateStory } from "./validation.js";
import { inputValues, interpolate, isInput, normalizeText, textConditionGroups } from "./variables.js";
import { formatNumber } from "./numbers.js";
import { createSeed, drawRandom } from "./random.js";
import { compileExpression } from "./conditions.js";
import { formatText } from "./text.js";

const MAX_AUTOMATIC_STEPS = 100;

export class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GameError";
    this.code = code;
  }
}

function meetsLegacy(condition, state) {
  if (!condition) return true;
  let actual = Object.hasOwn(condition, "stat") ? state.stats[condition.stat] : state.flags[condition.flag];
  const expected = condition.value;
  if (Object.hasOwn(condition, "variable")) {
    if (!Object.hasOwn(state.variables, condition.variable)) throw new GameError("unset-variable", `Variabelen @${condition.variable} mangler en verdi.`);
    actual = state.variables[condition.variable];
    if (typeof actual === "string") {
      actual = normalizeText(actual);
      const groups = textConditionGroups(expected);
      const substring = condition.op === "contains" || condition.op === "not_contains";
      const matched = groups.some(values => values.every(value => substring ? actual.includes(normalizeText(value)) : actual === normalizeText(value)));
      return condition.op === "ne" || condition.op === "not_contains" ? !matched : matched;
    }
  }
  switch (condition.op) {
    case "eq": return actual === expected;
    case "ne": return actual !== expected;
    case "gt": return actual > expected;
    case "gte": return actual >= expected;
    case "lt": return actual < expected;
    case "lte": return actual <= expected;
    case "contains": return actual.includes(expected);
    case "not_contains": return !actual.includes(expected);
    default: throw new GameError("invalid-condition", "Ukjent betingelsesoperator.");
  }
}

/** Motor uten DOM, nettverk eller lagring. Alle endringer fullføres før intern tilstand erstattes. */
export function createGame(input, { seed } = {}) {
  const validation = validateStory(input);
  if (!validation.valid) {
    const error = new GameError("invalid-story", "Historien inneholder feil og kan ikke startes.");
    error.errors = validation.errors;
    throw error;
  }
  const story = structuredClone(input);
  const nodes = new Map(story.nodes.map(node => [node.id, node]));
  const expressions = new Map();
  for (const node of story.nodes) {
    for (const condition of [...(node.cases ?? []).map(item => item.when), ...(node.choices ?? []).map(item => item.availableIf)]) {
      if (condition && Object.hasOwn(condition, "expression")) expressions.set(condition, compileExpression(condition.expression, story));
    }
  }
  const meets = (condition, state) => expressions.has(condition) ? expressions.get(condition).evaluate(state) : meetsLegacy(condition, state);
  seed = createSeed(seed);

  function apply(state, effects) {
    if (!effects) return;
    for (const [name, delta] of Object.entries(effects.stats ?? {})) {
      const value = state.stats[name] + delta;
      if (!Number.isFinite(value)) throw new GameError("invalid-number", "En statseffekt ga en ugyldig tallverdi.");
      const { min, max } = story.stats[name];
      state.stats[name] = Math.min(max, Math.max(min, value));
    }
    state.score += effects.score ?? 0;
    if (!Number.isFinite(state.score)) throw new GameError("invalid-number", "Poengsummen ble en ugyldig tallverdi.");
    Object.assign(state.flags, effects.flags);
    Object.assign(state.variables, effects.variables);
  }

  function settle(state, id) {
    let steps = 0;
    while (true) {
      const node = nodes.get(id);
      if (node.type === "check" || node.type === "random") {
        if (++steps > MAX_AUTOMATIC_STEPS) {
          throw new GameError("automatic-loop", "For mange automatiske overganger. Historien kan ha en uendelig løkke.");
        }
        const outcome = node.type === "random"
          ? (drawRandom(state) < node.probability / 100 ? node.success : node.failure)
          : node.cases.find(item => meets(item.when, state)) ?? node.fallback;
        apply(state, node.effects);
        apply(state, outcome.effects);
        id = outcome.next;
        continue;
      }
      if (node.time) {
        if (state.time && node.time < state.time) throw new GameError("time-backwards", "Denne overgangen ville sendt klokken bakover.");
        state.time = node.time;
      }
      if (node.location) state.location = node.location;
      state.nodeId = node.id;
      state.status = node.type === "end" ? "ended" : "playing";
      if (node.type === "scene" && !node.choices.some(choice => meets(choice.availableIf, state))) {
        throw new GameError("no-available-choices", "Ingen valg er tilgjengelige i denne hendelsen. Historien må ha en vei videre.");
      }
      return state;
    }
  }

  let state = settle({
    storyId: story.id,
    storyVersion: story.version,
    nodeId: story.start,
    status: "playing",
    time: null,
    location: null,
    ...structuredClone(story.initialState),
    variables: structuredClone(story.initialState.variables ?? {}),
    seed, randomState: seed, randomDraws: 0,
    history: [],
  }, story.start);

  function getState() {
    return structuredClone(state);
  }

  function getView() {
    const node = nodes.get(state.nodeId);
    const text = value => interpolate(value, state.variables, state);
    const present = (value, key = "text") => {
      const parts = formatText(value, text);
      return { [key]: parts.map(part => part.text).join(""), [`${key}Parts`]: parts };
    };
    const choices = [];
    for (const choice of node.choices ?? []) {
      const enabled = meets(choice.availableIf, state);
      if (!enabled && choice.unavailable.mode === "hide") continue;
      const target = nodes.get(choice.next);
      const hint = [choice.hint ?? null,
        choice.showProbability && target.type === "random" ? `${formatNumber(target.probability)} % sannsynlighet for suksess` : null].filter(Boolean).join(" · ");
      choices.push({
        id: choice.id,
        number: choices.length + 1,
        ...present(choice.text),
        ...(hint ? present(hint, "hint") : { hint: null }),
        enabled,
        ...(enabled ? { disabledReason: null } : present(choice.unavailable.reason, "disabledReason")),
      });
    }
    return {
      nodeId: node.id,
      revision: state.history.length,
      type: node.type,
      ...present(node.title, "title"),
      ...present(node.text),
      time: node.showTime === false ? null : node.time ?? null,
      ...(node.location ? present(node.location, "location") : { location: null }),
      score: state.score,
      stats: Object.entries(story.stats).map(([id, definition]) => ({ id, ...definition, value: state.stats[id] })),
      choices,
      fields: (node.fields ?? []).map(field => ({ ...field, ...story.variables[field.variable], ...present(field.prompt, "prompt"), value: state.variables[field.variable] ?? "" })),
      endingId: state.status === "ended" ? node.id : null,
      seed: state.status === "ended" ? state.seed : null,
    };
  }

  function choose(action) {
    if (state.status === "ended") throw new GameError("game-ended", "Spillrunden er avsluttet.");
    if (!action || action.nodeId !== state.nodeId || action.revision !== state.history.length) {
      throw new GameError("stale-choice", "Valget tilhører en tidligere visning av spillet.");
    }
    const node = nodes.get(state.nodeId);
    const choice = node.choices?.find(item => item.id === action.choiceId);
    if (!choice) throw new GameError("unknown-choice", "Valget finnes ikke i denne hendelsen.");
    if (!meets(choice.availableIf, state)) throw new GameError("choice-unavailable", "Kravene for dette valget er ikke oppfylt.");

    const next = structuredClone(state);
    apply(next, choice.effects);
    next.history.push({ nodeId: node.id, choiceId: choice.id });
    state = settle(next, choice.next);
    return getState();
  }

  function submit(action) {
    if (!action || action.nodeId !== state.nodeId || action.revision !== state.history.length) throw new GameError("stale-input", "Svaret tilhører en tidligere visning av spillet.");
    const node = nodes.get(state.nodeId);
    if (!isInput(node) || state.status === "ended") throw new GameError("not-input", "Denne hendelsen venter ikke på et tekstsvar.");
    const values = inputValues(node.fields, story.variables ?? {}, action.values);
    const next = structuredClone(state);
    Object.assign(next.variables, values); apply(next, node.effects);
    next.history.push({ nodeId: node.id, values });
    state = settle(next, node.next);
    return getState();
  }

  return Object.freeze({ getState, getView, choose, submit });
}
