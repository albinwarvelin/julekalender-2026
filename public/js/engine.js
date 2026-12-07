import { validateStory } from "./validation.js";

const MAX_AUTOMATIC_STEPS = 100;

export class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GameError";
    this.code = code;
  }
}

function meets(condition, state) {
  if (!condition) return true;
  const actual = Object.hasOwn(condition, "stat") ? state.stats[condition.stat] : state.flags[condition.flag];
  switch (condition.op) {
    case "eq": return actual === condition.value;
    case "ne": return actual !== condition.value;
    case "gt": return actual > condition.value;
    case "gte": return actual >= condition.value;
    case "lt": return actual < condition.value;
    case "lte": return actual <= condition.value;
    default: throw new GameError("invalid-condition", "Ukjent betingelsesoperator.");
  }
}

/** Motor uten DOM, nettverk eller lagring. Alle endringer fullføres før intern tilstand erstattes. */
export function createGame(input) {
  const validation = validateStory(input);
  if (!validation.valid) {
    const error = new GameError("invalid-story", "Historien inneholder feil og kan ikke startes.");
    error.errors = validation.errors;
    throw error;
  }
  const story = structuredClone(input);
  const nodes = new Map(story.nodes.map(node => [node.id, node]));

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
  }

  function settle(state, id) {
    let steps = 0;
    while (true) {
      const node = nodes.get(id);
      if (node.type === "check") {
        if (++steps > MAX_AUTOMATIC_STEPS) {
          throw new GameError("automatic-loop", "For mange automatiske overganger. Historien kan ha en uendelig løkke.");
        }
        const outcome = node.cases.find(item => meets(item.when, state)) ?? node.fallback;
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
    history: [],
  }, story.start);

  function getState() {
    return structuredClone(state);
  }

  function getView() {
    const node = nodes.get(state.nodeId);
    const choices = [];
    for (const choice of node.choices ?? []) {
      const enabled = meets(choice.availableIf, state);
      if (!enabled && choice.unavailable.mode === "hide") continue;
      choices.push({
        id: choice.id,
        number: choices.length + 1,
        text: choice.text,
        hint: choice.hint ?? null,
        enabled,
        disabledReason: enabled ? null : choice.unavailable.reason,
      });
    }
    return {
      nodeId: node.id,
      revision: state.history.length,
      type: node.type,
      title: node.title,
      text: node.text,
      time: node.showTime === false ? null : state.time,
      location: state.location,
      score: state.score,
      stats: Object.entries(story.stats).map(([id, definition]) => ({ id, ...definition, value: state.stats[id] })),
      choices,
      endingId: state.status === "ended" ? node.id : null,
    };
  }

  function choose(action) {
    if (state.status === "ended") throw new GameError("game-ended", "Spillrunden er avsluttet.");
    if (!action || action.nodeId !== state.nodeId || action.revision !== state.history.length) {
      throw new GameError("stale-choice", "Valget tilhører en tidligere visning av spillet.");
    }
    const node = nodes.get(state.nodeId);
    const choice = node.choices.find(item => item.id === action.choiceId);
    if (!choice) throw new GameError("unknown-choice", "Valget finnes ikke i denne hendelsen.");
    if (!meets(choice.availableIf, state)) throw new GameError("choice-unavailable", "Kravene for dette valget er ikke oppfylt.");

    const next = structuredClone(state);
    apply(next, choice.effects);
    next.history.push({ nodeId: node.id, choiceId: choice.id });
    state = settle(next, choice.next);
    return getState();
  }

  return Object.freeze({ getState, getView, choose });
}
