import validateSchema from "./generated/story-schema.js";
import { isInput, textConditionGroups, validateVariableSteps } from "./variables.js";
import { compileExpression } from "./conditions.js";

export const TODO_TEXT = "TODO: skrive tekst";
const hasTodo = value => typeof value === "string" && /\bTODO\s*:/i.test(value);

export const pointerKey = value => String(value).replaceAll("~", "~0").replaceAll("/", "~1");
const unescapeKey = value => value.replaceAll("~1", "/").replaceAll("~0", "~");
export const fieldLabels = {
  id: "ID", title: "Tittel", text: "Hendelsestekst", time: "Klokkeslett", showTime: "Vis klokkeslett", location: "Sted",
  next: "Neste blokk", hint: "Risikohint", reason: "Forklaring på sperringen", choices: "Spillerens valg",
  cases: "Utfall", fallback: "Ellers (fallback)", start: "Startblokk", label: "Visningsnavn",
  min: "Nedre grense", max: "Øvre grense", value: "Verdi", op: "Sammenligning",
  version: "Innholdsversjon", description: "Beskrivelse", score: "Poeng", availableIf: "Tilgangskrav", when: "Krav",
  fields: "Spørsmål til spilleren", variable: "Variabel", prompt: "Spørsmål", type: "Type",
  probability: "Sannsynlighet for suksess (%)", showProbability: "Informasjon om risiko", success: "Lykkes", failure: "Mislykkes", expression: "Betingelse",
};

export function describeIssue(story, issue) {
  const parts = issue.path.split("/").slice(1).map(unescapeKey);
  const node = parts[0] === "nodes" ? story.nodes?.[Number(parts[1])] : null;
  const context = [];
  if (node) {
    context.push(`«${hasTodo(node.title) ? `${node.title} (${node.id})` : node.title || node.id}»`);
    if (parts[2] === "choices") context.push(`valg ${Number(parts[3]) + 1}`);
    if (parts[2] === "cases") context.push(`utfall ${Number(parts[3]) + 1}`);
    if (parts[2] === "fallback") context.push("Ellers");
    if (parts[2] === "success" || parts[2] === "failure") context.push(fieldLabels[parts[2]]);
    if (parts[2] === "fields") context.push(`spørsmål ${Number(parts[3]) + 1}`);
  } else {
    context.push(parts[0] === "variables" || parts[0] === "stats" || (parts[0] === "initialState" && ["stats", "flags", "variables"].includes(parts[1])) ? "Variabler" : "Historieinnstillinger");
    if (parts[0] === "variables" && parts[1]) context.push(`variabel «${parts[1]}»`);
    const statIndex = parts.indexOf("stats");
    if (statIndex >= 0 && parts[statIndex + 1]) context.push(`stat «${parts[statIndex + 1]}»`);
  }
  let label = fieldLabels[parts.at(-1)];
  if (parts.at(-1) === "id") label = node ? (parts[2] === "choices" ? "Valg-ID" : parts[2] === "cases" ? "Utfalls-ID" : "Blokk-ID") : "Historie-ID";
  if (parts.at(-1) === "text" && parts[2] === "choices") label = "Tekst på valget";
  if (parts[0] === "initialState" && parts[1] === "stats" && parts.length === 3) label = "Startverdi";
  if (label) context.push(label);
  return `${context.join(" → ")}: ${issue.message}`;
}

function schemaMessage(error, story) {
  const { params } = error;
  const value = error.instancePath.split("/").slice(1).map(unescapeKey).reduce((current, key) => current?.[key], story);
  switch (error.keyword) {
    case "required": return `Feltet «${fieldLabels[params.missingProperty] ?? params.missingProperty}» mangler. Fyll det inn.`;
    case "additionalProperties": return `Ukjent felt «${params.additionalProperty}».`;
    case "dependentRequired": return `«${params.deps}» kreves sammen med «${params.property}».`;
    case "type": return params.type === "number" || params.type === "integer" ? "Skriv et gyldig, endelig tall." : params.type === "string" ? "Skriv tekst i feltet." : `Feltet har feil datatype (forventet ${params.type}).`;
    case "pattern":
      if (error.instancePath.endsWith("/next") || error.instancePath === "/start") return "Velg en gyldig neste blokk i feltet, eller tegn en kobling i kartet.";
      if (error.instancePath.endsWith("/time")) return "Skriv et klokkeslett fra 00:00 til 23:59 (TT:MM), eller tøm feltet for å arve tiden.";
      if (params.pattern === "^[a-z][a-z0-9_]*$") return `ID-en «${typeof value === "string" ? value : error.propertyName ?? ""}» er ugyldig. Bruk små engelske bokstaver (a–z), tall og understrek (_), og start med en bokstav. Bytt for eksempel «å» med «a».`;
      return "Skriv tekst i feltet. Det kan ikke være tomt eller bare inneholde mellomrom.";
    case "minItems": return error.instancePath.endsWith("/choices") ? "Legg til minst ett valg med knappen «Legg til valg»." : error.instancePath.endsWith("/cases") ? "Legg til minst ett utfall med knappen «Legg til utfall»." : error.instancePath.endsWith("/fields") ? "Legg til minst ett spørsmål med knappen «Legg til spørsmål»." : `Listen må ha minst ${params.limit} element.`;
    case "minimum": return `Verdien må være minst ${params.limit}.`;
    case "maximum": return `Verdien kan være høyst ${params.limit}.`;
    case "maxLength": return `Teksten kan være høyst ${params.limit} tegn.`;
    case "const": return `Verdien må være «${params.allowedValue}».`;
    case "enum": return `Tillatte verdier: ${params.allowedValues.join(", ")}.`;
    case "oneOf": return "Verdien må passe én av de tillatte blokk- eller betingelsestypene.";
    case "discriminator": return "Ukjent eller manglende blokktype. Bruk scene, check, random, end, start eller input.";
    default: return "Verdien oppfyller ikke historieformatet.";
  }
}

function edges(node, path) {
  if (node.type === "random") return ["success", "failure"].map(key => ({ next: node[key].next, path: `${path}/${key}/next`, effects: node[key].effects }));
  if (isInput(node)) return [{ next: node.next, path: `${path}/next` }];
  if (node.type === "scene") {
    return node.choices.map((choice, index) => ({ next: choice.next, path: `${path}/choices/${index}/next`, effects: choice.effects }));
  }
  if (node.type === "check") {
    return [
      ...node.cases.map((outcome, index) => ({ next: outcome.next, path: `${path}/cases/${index}/next`, effects: outcome.effects })),
      { next: node.fallback.next, path: `${path}/fallback/next`, effects: node.fallback.effects },
    ];
  }
  return [];
}

/** JSON-schema og konservativ grafkontroll. Krav kan gjøre strukturelt mulige veier utilgjengelige. */
export function validateStory(story) {
  const steps = validateStorySteps(story);
  let result;
  do { result = steps.next(); } while (!result.done);
  return result.value;
}

// The editor can pause between steps. Export, gameplay and server-side tools
// drain this same validator synchronously, so both paths enforce identical rules.
export function* validateStorySteps(story) {
  // Drafts can contain unfinished connections or malformed imported fields.
  // Still report authoring markers alongside schema errors, without assuming
  // the rest of the document is valid. Yield per block as in the graph checks.
  const warnings = [];
  const checkTodo = (value, path) => {
    if (hasTodo(value)) warnings.push({ code: "todo-text", path, message: "TODO: skrive tekst. Erstatt TODO-markeringen med ferdig tekst." });
  };
  for (const [index, node] of (Array.isArray(story?.nodes) ? story.nodes : []).entries()) {
    yield;
    const path = `/nodes/${index}`;
    checkTodo(node?.title, `${path}/title`);
    checkTodo(node?.text, `${path}/text`);
    for (const [choiceIndex, choice] of (Array.isArray(node?.choices) ? node.choices : []).entries()) {
      const choicePath = `${path}/choices/${choiceIndex}`;
      checkTodo(choice?.text, `${choicePath}/text`);
      checkTodo(choice?.hint, `${choicePath}/hint`);
      checkTodo(choice?.unavailable?.reason, `${choicePath}/unavailable/reason`);
    }
    for (const [fieldIndex, field] of (Array.isArray(node?.fields) ? node.fields : []).entries()) {
      checkTodo(field?.prompt, `${path}/fields/${fieldIndex}/prompt`);
    }
  }
  if (!validateSchema(story)) {
    return {
      valid: false,
      errors: validateSchema.errors.filter(error => error.keyword !== "if").map(error => ({
        code: "schema", path: error.keyword === "required" ? `${error.instancePath}/${pointerKey(error.params.missingProperty)}` : error.instancePath || "/", message: schemaMessage(error, story),
      })),
      warnings,
    };
  }

  const errors = [];
  const issue = (list, code, path, message) => list.push({ code, path, message });
  const nodes = new Map();
  const paths = new Map();
  const outgoing = new Map();
  for (const [index, node] of story.nodes.entries()) {
    yield;
    const path = `/nodes/${index}`;
    if (nodes.has(node.id)) issue(errors, "duplicate-node", `${path}/id`, `Blokk-ID «${node.id}» er brukt flere ganger.`);
    nodes.set(node.id, node);
    paths.set(node.id, path);
    outgoing.set(node.id, edges(node, path));
  }
  if (!nodes.has(story.start)) issue(errors, "missing-start", "/start", "Startblokken finnes ikke.");

  for (const [name, definition] of Object.entries(story.stats)) {
    yield;
    if (definition.min > definition.max) issue(errors, "stat-range", `/stats/${pointerKey(name)}/min`, "Nedre grense er større enn øvre grense. Senk nedre grense eller øk øvre grense.");
    if (!Object.hasOwn(story.initialState.stats, name)) {
      issue(errors, "missing-initial-stat", `/initialState/stats/${pointerKey(name)}`, `Startverdien for «${name}» mangler. Fyll inn Startverdi.`);
    } else {
      const value = story.initialState.stats[name];
      if (value < definition.min || value > definition.max) {
        issue(errors, "initial-stat-range", `/initialState/stats/${pointerKey(name)}`, `Velg en startverdi mellom ${definition.min} og ${definition.max}.`);
      }
    }
  }
  for (const name of Object.keys(story.initialState.stats)) {
    if (!Object.hasOwn(story.stats, name)) issue(errors, "unknown-stat", `/initialState/stats/${pointerKey(name)}`, `Ukjent stat «${name}».`);
  }

  function checkCondition(condition, path) {
    if (!condition) return;
    if (Object.hasOwn(condition, "expression")) {
      try { compileExpression(condition.expression, story); }
      catch (error) { issue(errors, error.code ?? "condition-expression", `${path}/expression`, error.message); }
      return;
    }
    if (Object.hasOwn(condition, "variable")) {
      const definition = Object.hasOwn(story.variables ?? {}, condition.variable) ? story.variables[condition.variable] : null;
      if (!definition) { issue(errors, "unknown-variable", `${path}/variable`, `Betingelsen viser til ukjent variabel @${condition.variable}. Rett variabel-ID-en i betingelsen.`); return; }
      const text = definition.type === "text", operators = text ? ["eq", "ne", "contains", "not_contains"] : ["eq", "ne", "gt", "gte", "lt", "lte"];
      if (typeof condition.value !== (text ? "string" : "number")) issue(errors, "condition-value-type", `${path}/value`, `@${condition.variable} er en ${text ? "tekstvariabel. Skriv tekst" : "tallvariabel. Skriv et tall"} i «Verdi».`);
      if (text && typeof condition.value === "string" && textConditionGroups(condition.value).some(group => group.some(value => !value))) {
        issue(errors, "condition-empty-value", `${path}/value`, "Skriv en verdi på hver side av komma og &. Fjern ekstra skilletegn eller fyll inn den manglende verdien. Skriv \\, eller \\& når tegnet er del av teksten.");
      }
      if (!operators.includes(condition.op)) issue(errors, "condition-operator", `${path}/op`, `Velg en ${text ? "tekstsammenligning, som «Inneholder»" : "tallsammenligning, som «Minst (≥)»"}, for @${condition.variable}.`);
      return;
    }
    const stat = Object.hasOwn(condition, "stat");
    const name = stat ? condition.stat : condition.flag;
    if (!Object.hasOwn(stat ? story.stats : story.initialState.flags, name)) {
      issue(errors, stat ? "unknown-stat" : "unknown-flag", `${path}/${stat ? "stat" : "flag"}`, `Betingelsen viser til ukjent ${stat ? "stat" : "flagg"} «${name}». Rett referansen i betingelsen; bruk ID-en fra listen over tilgjengelige felt.`);
    }
  }
  function checkEffects(effects, path) {
    if (!effects) return;
    for (const name of Object.keys(effects.stats ?? {})) {
      if (!Object.hasOwn(story.stats, name)) issue(errors, "unknown-stat", `${path}/stats/${pointerKey(name)}`, `Ukjent stat «${name}».`);
    }
    for (const name of Object.keys(effects.flags ?? {})) {
      if (!Object.hasOwn(story.initialState.flags, name)) issue(errors, "unknown-flag", `${path}/flags/${pointerKey(name)}`, `Ukjent flagg «${name}».`);
    }
    for (const [name, value] of Object.entries(effects.variables ?? {})) {
      const definition = story.variables?.[name], field = `${path}/variables/${pointerKey(name)}`;
      if (!definition) issue(errors, "unknown-variable", field, `Effekten viser til ukjent variabel @${name}. Opprett den under «Variabler», eller fjern effekten.`);
      else if (definition.type === "number" ? typeof value !== "number" || !Number.isFinite(value) : typeof value !== "string" || !value.trim()) {
        issue(errors, "variable-value", field, `Skriv ${definition.type === "number" ? "et gyldig tall" : "en tekst som ikke er tom"} som verdi for @${name}.`);
      }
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
    yield;
    const path = paths.get(node.id);
    checkEffects(node.effects, `${path}/effects`);
    for (const edge of edges(node, path)) {
      if (!nodes.has(edge.next)) issue(errors, "missing-target", edge.path, `Blokk «${edge.next}» finnes ikke. Velg en annen «Neste blokk», eller tegn koblingen på nytt.`);
    }
    if (node.type === "scene") {
      checkIds(node.choices, `${path}/choices`);
      for (const [index, choice] of node.choices.entries()) {
        if (choice.showProbability && nodes.get(choice.next)?.type !== "random") issue(errors, "probability-target", `${path}/choices/${index}/showProbability`, "Koble valget direkte til en tilfeldighetsblokk, eller velg en annen informasjon om risiko.");
        checkCondition(choice.availableIf, `${path}/choices/${index}/availableIf`);
        checkEffects(choice.effects, `${path}/choices/${index}/effects`);
      }
      if (node.choices.every(choice => choice.availableIf)) {
        issue(warnings, "conditional-dead-end", path, "Alle valg har tilgangskrav. Noen spilltilstander kan bli låst her.");
      }
    } else if (node.type === "random") {
      for (const key of ["success", "failure"]) checkEffects(node[key].effects, `${path}/${key}/effects`);
    } else if (node.type === "check") {
      checkIds(node.cases, `${path}/cases`);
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
    yield;
    const id = pending.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    pending.push(...outgoing.get(id).map(edge => edge.next));
  }
  for (const node of story.nodes) {
    yield;
    if (!reachable.has(node.id)) issue(warnings, "unreachable", paths.get(node.id), `Blokk «${node.id}» kan ikke nås fra starten.`);
  }

  const reverse = new Map(story.nodes.map(node => [node.id, []]));
  for (const [id, targets] of outgoing) for (const { next } of targets) reverse.get(next).push(id);
  yield* validateVariableSteps(story, { nodes, outgoing, reachable, reverse, paths }, (code, path, message) => issue(errors, code, path, message));
  const canEnd = new Set();
  pending.push(...story.nodes.filter(node => node.type === "end").map(node => node.id));
  while (pending.length) {
    yield;
    const id = pending.pop();
    if (canEnd.has(id)) continue;
    canEnd.add(id);
    pending.push(...reverse.get(id));
  }
  for (const id of reachable) {
    if (!canEnd.has(id)) issue(errors, "no-ending-path", paths.get(id), `Blokk «${id}» har ingen mulig vei til en sluttblokk. Koble en vei videre til en sluttblokk, eller legg til en ny sluttblokk.`);
  }

  const visited = new Set();
  const active = new Set();
  const trail = [];
  function* visit(id) {
    yield;
    if (active.has(id)) {
      const cycle = trail.slice(trail.indexOf(id));
      const automatic = cycle.every(item => ["check", "random"].includes(nodes.get(item).type));
      issue(warnings, automatic ? "automatic-cycle" : "cycle", paths.get(id),
        `Mulig ${automatic ? "automatisk " : ""}løkke: ${[...cycle, id].join(" → ")}.`);
      return;
    }
    if (visited.has(id)) return;
    visited.add(id); active.add(id); trail.push(id);
    for (const edge of outgoing.get(id)) yield* visit(edge.next);
    trail.pop(); active.delete(id);
  }
  yield* visit(story.start);

  const timedStates = new Set();
  const backwards = new Set();
  const timeline = [{ id: story.start, time: null }];
  while (timeline.length) {
    yield;
    const { id, time: inheritedTime } = timeline.pop();
    const node = nodes.get(id);
    const time = node.time ?? inheritedTime;
    const key = JSON.stringify([id, time]);
    if (timedStates.has(key)) continue;
    timedStates.add(key);
    for (const [index, edge] of outgoing.get(id).entries()) {
      const target = nodes.get(edge.next);
      const warningKey = JSON.stringify([edge.path, time]);
      if (target.time && time && target.time < time && !backwards.has(warningKey)) {
        backwards.add(warningKey);
        const via = node.type === "scene" ? `, valg ${index + 1}`
          : node.type === "check" ? index === node.cases.length ? ", Ellers" : `, utfall ${index + 1}`
          : node.type === "random" ? index === 0 ? ", Lykkes" : ", Mislykkes" : "";
        issue(warnings, "time-backwards", `${paths.get(target.id)}/time`,
          `Overgangen fra «${node.title}» (${id})${via} til «${target.title}» (${target.id}) kan flytte klokken bakover fra ${time} til ${target.time}. Endre klokkeslettet i målblokken eller koblingen fra forrige blokk.`);
      }
      timeline.push({ id: edge.next, time });
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}
