export const normalizeText = value => value.normalize("NFC").toLocaleLowerCase("nb-NO").replace(/\s+/gu, " ").trim();

// Compatibility with the original list notation in legacy text conditions.
export function textConditionGroups(value) {
  const groups = [[]];
  let current = "";
  const append = () => { groups.at(-1).push(current.trim()); current = ""; };
  for (let index = 0; index < value.length; index++) {
    const char = value[index], next = value[index + 1];
    if (char === "\\" && [",", "&", "\\"].includes(next)) { current += next; index++; }
    else if (char === "," || char === "&") { append(); if (char === ",") groups.push([]); }
    else current += char;
  }
  append();
  return groups;
}

export const MAX_EXPRESSION_LENGTH = 4096;
const comparisons = ["==", "!=", "<", "<=", ">", ">=", "contains"];
const operators = { eq: "==", ne: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=", contains: "contains" };

export class ConditionError extends Error {
  constructor(message, source, offset = 0, code = "condition-expression") {
    const before = source.slice(0, offset).split("\n");
    super(`${message} (linje ${before.length}, kolonne ${before.at(-1).length + 1})`);
    this.name = "ConditionError"; this.code = code; this.offset = offset;
  }
}

function tokenize(source) {
  const tokens = [];
  let offset = 0;
  const fail = message => { throw new ConditionError(message, source, offset); };
  while (offset < source.length) {
    if (/\s/u.test(source[offset])) { offset++; continue; }
    if (tokens.length >= 1024) fail("Uttrykket har for mange deler. Del det opp i flere betingelsesblokker.");
    const start = offset, rest = source.slice(offset), pair = rest.slice(0, 2), char = rest[0];
    if (["&&", "||", "==", "!=", "<=", ">="].includes(pair)) { tokens.push({ kind: pair, start }); offset += 2; continue; }
    if (["!", "<", ">", "(", ")"].includes(char)) { tokens.push({ kind: char, start }); offset++; continue; }
    if (char === '"') {
      offset++;
      let closed = false;
      while (offset < source.length) {
        if (source[offset] === "\\") { offset += 2; continue; }
        if (source[offset++] === '"') { closed = true; break; }
      }
      if (!closed) throw new ConditionError('Teksten mangler avsluttende anførselstegn (").', source, start);
      let value;
      try { value = JSON.parse(source.slice(start, offset)); }
      catch { throw new ConditionError("Ugyldig tekststreng. Bruk JSON-anførselstegn og gyldige escape-sekvenser.", source, start); }
      tokens.push({ kind: "literal", value, start }); continue;
    }
    const number = rest.match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i)?.[0];
    if (number) {
      const value = Number(number);
      if (!Number.isFinite(value)) fail("Tallet må være endelig.");
      tokens.push({ kind: "literal", value, start }); offset += number.length; continue;
    }
    if (char === "@") {
      const id = rest.match(/^@([a-z][a-z0-9_]*)/)?.[1];
      if (!id) fail("Skriv en variabel-ID etter @, for eksempel @navn.");
      tokens.push({ kind: "variable", value: id, start }); offset += id.length + 1; continue;
    }
    const word = rest.match(/^[\p{L}_][\p{L}\p{N}_.-]*/u)?.[0];
    if (word) {
      tokens.push({ kind: word === "true" || word === "false" ? "literal" : "word", value: word === "true" ? true : word === "false" ? false : word, start });
      offset += word.length; continue;
    }
    if (char === "&" || char === "|") fail(`Bruk ${char}${char} som boolsk operator. Skriv bokstavelige tegn i anførselstegn.`);
    if (char === "=") fail("Bruk == for likhet.");
    if (char === ",") fail("Bruk || for ELLER og punktum i desimaltall.");
    fail(`Uventet tegn «${char}».`);
  }
  tokens.push({ kind: "end", start: source.length });
  return tokens;
}

// A small typed language, never JavaScript evaluation. Parsing also resolves
// IDs, so unknown fields and mixed types fail before gameplay starts.
export function compileExpression(source, story) {
  if (typeof source !== "string") throw new TypeError("Betingelsen må være tekst.");
  if (source.length > MAX_EXPRESSION_LENGTH) throw new ConditionError(`Betingelsen kan være høyst ${MAX_EXPRESSION_LENGTH} tegn.`, source);
  const tokens = tokenize(source), variables = new Set();
  let index = 0, depth = 0;
  const peek = () => tokens[index];
  const fail = (message, token = peek(), code) => { throw new ConditionError(message, source, token.start, code); };
  const take = kind => { if (peek().kind === kind) { index++; return true; } return false; };
  function reference(token) {
    const variable = token.kind === "variable";
    let id = token.value, collection;
    if (variable) collection = "variables";
    else if (id.startsWith("stats.")) { collection = "stats"; id = id.slice(6); }
    else if (id.startsWith("flags.")) { collection = "flags"; id = id.slice(6); }
    else {
      const stat = Object.hasOwn(story.stats, id), flag = Object.hasOwn(story.initialState.flags, id);
      if (stat && flag) fail(`«${id}» er både stat og flagg. Bruk stats.${id} eller flags.${id}.`, token);
      collection = stat ? "stats" : "flags";
    }
    const definitions = collection === "flags" ? story.initialState.flags : story[collection] ?? {};
    if (!Object.hasOwn(definitions, id)) {
      const suggestion = !variable && Object.entries(story.stats).find(([, definition]) => normalizeText(definition.label) === normalizeText(token.value));
      fail(variable ? `Ukjent variabel @${id}. Opprett den under «Variabler», eller rett ID-en.`
        : `Ukjent stat eller flagg «${token.value}».${suggestion ? ` Stat «${suggestion[1].label}» har ID «${suggestion[0]}».` : " Bruk en ID fra listen over tilgjengelige felt."}`, token, variable ? "unknown-variable" : "unknown-condition-reference");
    }
    if (variable) variables.add(id);
    return { kind: "reference", collection, id, type: collection === "stats" ? "number" : collection === "flags" ? "boolean" : definitions[id].type === "text" ? "string" : "number" };
  }
  function operand(right = false) {
    const token = peek();
    if (token.kind === "literal") { index++; return { kind: "literal", value: token.value, type: typeof token.value }; }
    if (token.kind === "variable" || token.kind === "word") {
      index++;
      if (right && token.kind === "word" && !/^(stats|flags)\./.test(token.value)) return { kind: "literal", value: token.value, type: "string" };
      return reference(token);
    }
    fail(right ? 'Skriv en verdi etter sammenligningen, for eksempel "sara", 1.0 eller true.' : "Skriv et krav, for eksempel @navn == sara eller energy >= 30.");
  }
  function comparison() {
    const left = unary(), token = peek(), op = token.kind === "word" ? token.value : token.kind;
    if (!comparisons.includes(op)) return left;
    index++;
    const right = unary(true);
    if (left.type !== right.type) fail("Begge sider må ha samme datatype. Bruk tekst med tekst, tall med tall og flagg med true/false.", token, "condition-value-type");
    if (op === "contains" && left.type !== "string") fail("contains kan bare brukes med tekst.", token, "condition-operator");
    if (["<", "<=", ">", ">="].includes(op) && left.type !== "number") fail("<, <=, > og >= kan bare brukes med tall.", token, "condition-operator");
    return { kind: "comparison", op, left, right, type: "boolean" };
  }
  function boolean(node) { if (node.type !== "boolean") fail("Uttrykket må gi sant eller usant. Legg til en sammenligning, for eksempel == eller contains."); return node; }
  function unary(right = false) {
    if (++depth > 64) fail("For mange nøstede parenteser eller !-operatorer.");
    let node;
    if (take("!")) node = { kind: "not", child: boolean(unary(right)), type: "boolean" };
    else if (take("(")) { node = or(); if (!take(")")) fail("Avslutt gruppen med )."); }
    else node = operand(right);
    depth--; return node;
  }
  function and() {
    let node = comparison();
    while (take("&&")) node = { kind: "and", left: boolean(node), right: boolean(comparison()), type: "boolean" };
    return node;
  }
  function or() {
    let node = and();
    while (take("||")) node = { kind: "or", left: boolean(node), right: boolean(and()), type: "boolean" };
    return node;
  }
  const ast = boolean(or());
  if (peek().kind !== "end") fail('Uventet tekst. Bruk && eller || mellom krav, og anførselstegn rundt tekst med mellomrom.');
  return { variables: [...variables], evaluate: state => evaluate(ast, state) };
}

function evaluate(node, state) {
  if (node.kind === "literal") return node.value;
  if (node.kind === "reference") {
    if (!Object.hasOwn(state[node.collection], node.id)) throw new Error(`Feltet ${node.collection}.${node.id} mangler en verdi.`);
    return state[node.collection][node.id];
  }
  if (node.kind === "not") return !evaluate(node.child, state);
  if (node.kind === "and") return evaluate(node.left, state) && evaluate(node.right, state);
  if (node.kind === "or") return evaluate(node.left, state) || evaluate(node.right, state);
  let left = evaluate(node.left, state), right = evaluate(node.right, state);
  if (node.left.type === "string") { left = normalizeText(left); right = normalizeText(right); }
  switch (node.op) {
    case "==": return left === right;
    case "!=": return left !== right;
    case "<": return left < right;
    case "<=": return left <= right;
    case ">": return left > right;
    case ">=": return left >= right;
    case "contains": return left.includes(right);
  }
}

export function conditionExpression(condition) {
  if (Object.hasOwn(condition, "expression")) return condition.expression;
  if (condition.variable && typeof condition.value === "string") {
    const groups = textConditionGroups(condition.value);
    const op = condition.op === "contains" || condition.op === "not_contains" ? "contains" : "==";
    const parts = groups.map(values => {
      const text = values.map(value => `@${condition.variable} ${op} ${JSON.stringify(value)}`).join(" && ");
      return values.length > 1 && groups.length > 1 ? `(${text})` : text;
    });
    const text = parts.join(" || ");
    return condition.op === "ne" || condition.op === "not_contains" ? `!(${text})` : text;
  }
  const target = condition.variable ? `@${condition.variable}` : condition.stat ? `stats.${condition.stat}` : `flags.${condition.flag}`;
  return `${target} ${operators[condition.op] ?? condition.op} ${JSON.stringify(condition.value)}`;
}

export function conditionVariables(condition, story) {
  if (Object.hasOwn(condition, "expression")) {
    try { return compileExpression(condition.expression, story).variables; } catch { return []; }
  }
  return condition.variable ? [condition.variable] : [];
}
