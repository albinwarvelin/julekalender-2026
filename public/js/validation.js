import validateSchema from "./generated/story-schema.js";

function schemaMessage(error) {
  const { params } = error;
  switch (error.keyword) {
    case "required": return `Feltet «${params.missingProperty}» mangler.`;
    case "additionalProperties": return `Ukjent felt «${params.additionalProperty}».`;
    case "dependentRequired": return `«${params.deps}» kreves sammen med «${params.property}».`;
    case "type": return `Ugyldig datatype; forventet ${params.type}.`;
    case "pattern": return "Ugyldig tekst, identifikator eller klokkeslett.";
    case "minItems": return `Listen må ha minst ${params.limit} element.`;
    case "minimum": return `Verdien må være minst ${params.limit}.`;
    case "const": return `Verdien må være «${params.allowedValue}».`;
    case "enum": return `Tillatte verdier: ${params.allowedValues.join(", ")}.`;
    case "oneOf": return "Verdien må passe én av de tillatte blokk- eller betingelsestypene.";
    case "discriminator": return "Ukjent eller manglende blokktype. Bruk scene, check eller end.";
    default: return "Verdien oppfyller ikke historieformatet.";
  }
}

function edges(node, path) {
  if (node.type === "scene") {
    return node.choices.map((choice, index) => ({ next: choice.next, path: `${path}/choices/${index}/next` }));
  }
  if (node.type === "check") {
    return [
      ...node.cases.map((outcome, index) => ({ next: outcome.next, path: `${path}/cases/${index}/next` })),
      { next: node.fallback.next, path: `${path}/fallback/next` },
    ];
  }
  return [];
}

/** JSON-schema og konservativ grafkontroll. Krav kan gjøre strukturelt mulige veier utilgjengelige. */
export function validateStory(story) {
  if (!validateSchema(story)) {
    return {
      valid: false,
      errors: validateSchema.errors.map(error => ({
        code: "schema", path: error.instancePath || "/", message: schemaMessage(error),
      })),
      warnings: [],
    };
  }

  const errors = [];
  const warnings = [];
  const issue = (list, code, path, message) => list.push({ code, path, message });
  const nodes = new Map();
  const paths = new Map();
  const outgoing = new Map();
  for (const [index, node] of story.nodes.entries()) {
    const path = `/nodes/${index}`;
    if (nodes.has(node.id)) issue(errors, "duplicate-node", `${path}/id`, `Blokk-ID «${node.id}» er brukt flere ganger.`);
    nodes.set(node.id, node);
    paths.set(node.id, path);
    outgoing.set(node.id, edges(node, path));
  }
  if (!nodes.has(story.start)) issue(errors, "missing-start", "/start", "Startblokken finnes ikke.");

  for (const [name, definition] of Object.entries(story.stats)) {
    if (definition.min > definition.max) issue(errors, "stat-range", `/stats/${name}`, "Nedre grense er større enn øvre grense.");
    if (!Object.hasOwn(story.initialState.stats, name)) {
      issue(errors, "missing-initial-stat", `/initialState/stats`, `Startverdien for «${name}» mangler.`);
    } else {
      const value = story.initialState.stats[name];
      if (value < definition.min || value > definition.max) {
        issue(errors, "initial-stat-range", `/initialState/stats/${name}`, "Startverdien ligger utenfor statens grenser.");
      }
    }
  }
  for (const name of Object.keys(story.initialState.stats)) {
    if (!Object.hasOwn(story.stats, name)) issue(errors, "unknown-stat", `/initialState/stats/${name}`, `Ukjent stat «${name}».`);
  }

  function checkCondition(condition, path) {
    if (!condition) return;
    const stat = Object.hasOwn(condition, "stat");
    const name = stat ? condition.stat : condition.flag;
    if (!Object.hasOwn(stat ? story.stats : story.initialState.flags, name)) {
      issue(errors, stat ? "unknown-stat" : "unknown-flag", path, `Betingelsen viser til ukjent ${stat ? "stat" : "flagg"} «${name}».`);
    }
  }
  function checkEffects(effects, path) {
    if (!effects) return;
    for (const name of Object.keys(effects.stats ?? {})) {
      if (!Object.hasOwn(story.stats, name)) issue(errors, "unknown-stat", `${path}/stats/${name}`, `Ukjent stat «${name}».`);
    }
    for (const name of Object.keys(effects.flags ?? {})) {
      if (!Object.hasOwn(story.initialState.flags, name)) issue(errors, "unknown-flag", `${path}/flags/${name}`, `Ukjent flagg «${name}».`);
    }
  }
  function checkIds(items, path) {
    const seen = new Set();
    for (const [index, item] of items.entries()) {
      if (seen.has(item.id)) issue(errors, "duplicate-local-id", `${path}/${index}/id`, `ID «${item.id}» er brukt flere ganger i samme blokk.`);
      seen.add(item.id);
    }
  }
  for (const node of story.nodes) {
    const path = paths.get(node.id);
    for (const edge of edges(node, path)) {
      if (!nodes.has(edge.next)) issue(errors, "missing-target", edge.path, `Blokk «${edge.next}» finnes ikke.`);
    }
    if (node.type === "scene") {
      checkIds(node.choices, `${path}/choices`);
      for (const [index, choice] of node.choices.entries()) {
        checkCondition(choice.availableIf, `${path}/choices/${index}/availableIf`);
        checkEffects(choice.effects, `${path}/choices/${index}/effects`);
      }
      if (node.choices.every(choice => choice.availableIf)) {
        issue(warnings, "conditional-dead-end", path, "Alle valg har tilgangskrav. Noen spilltilstander kan bli låst her.");
      }
    } else if (node.type === "check") {
      checkIds(node.cases, `${path}/cases`);
      checkEffects(node.effects, `${path}/effects`);
      for (const [index, outcome] of node.cases.entries()) {
        checkCondition(outcome.when, `${path}/cases/${index}/when`);
        checkEffects(outcome.effects, `${path}/cases/${index}/effects`);
      }
      checkEffects(node.fallback.effects, `${path}/fallback/effects`);
    }
  }
  if (errors.length) return { valid: false, errors, warnings };

  const reachable = new Set();
  const pending = [story.start];
  while (pending.length) {
    const id = pending.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    pending.push(...outgoing.get(id).map(edge => edge.next));
  }
  for (const node of story.nodes) {
    if (!reachable.has(node.id)) issue(warnings, "unreachable", paths.get(node.id), `Blokk «${node.id}» kan ikke nås fra starten.`);
  }

  const reverse = new Map(story.nodes.map(node => [node.id, []]));
  for (const [id, targets] of outgoing) for (const { next } of targets) reverse.get(next).push(id);
  const canEnd = new Set();
  pending.push(...story.nodes.filter(node => node.type === "end").map(node => node.id));
  while (pending.length) {
    const id = pending.pop();
    if (canEnd.has(id)) continue;
    canEnd.add(id);
    pending.push(...reverse.get(id));
  }
  for (const id of reachable) {
    if (!canEnd.has(id)) issue(errors, "no-ending-path", paths.get(id), `Blokk «${id}» har ingen mulig vei til en sluttblokk.`);
  }

  const visited = new Set();
  const active = new Set();
  const trail = [];
  function visit(id) {
    if (active.has(id)) {
      const cycle = trail.slice(trail.indexOf(id));
      const automatic = cycle.every(item => nodes.get(item).type === "check");
      issue(warnings, automatic ? "automatic-cycle" : "cycle", paths.get(id),
        `Mulig ${automatic ? "automatisk " : ""}løkke: ${[...cycle, id].join(" → ")}.`);
      return;
    }
    if (visited.has(id)) return;
    visited.add(id); active.add(id); trail.push(id);
    for (const edge of outgoing.get(id)) visit(edge.next);
    trail.pop(); active.delete(id);
  }
  visit(story.start);

  const timedStates = new Set();
  const backwards = new Set();
  const timeline = [{ id: story.start, time: null }];
  while (timeline.length) {
    const { id, time } = timeline.pop();
    const key = `${id}/${time}`;
    if (timedStates.has(key)) continue;
    timedStates.add(key);
    const node = nodes.get(id);
    if (node.time && time && node.time < time && !backwards.has(id)) {
      backwards.add(id);
      issue(warnings, "time-backwards", `${paths.get(id)}/time`, `Klokken kan gå bakover fra ${time} til ${node.time}.`);
    }
    for (const edge of outgoing.get(id)) timeline.push({ id: edge.next, time: node.time ?? time });
  }
  return { valid: errors.length === 0, errors, warnings };
}
