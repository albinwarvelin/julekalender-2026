// Parse author markup before inserting values: player input always stays literal.
export function formatText(source, replace = text => text) {
  source = String(source ?? "");
  const parts = [], words = /##(@(?:stats|flags)\.[a-z0-9_]+|@[a-z][a-z0-9_]*|[\p{L}\p{N}_][\p{L}\p{M}\p{N}_’'-]*)/gu;
  let position = 0;
  for (const match of source.matchAll(words)) {
    if (match.index > position) parts.push({ text: replace(source.slice(position, match.index)), highlight: false });
    parts.push({ text: replace(match[1]), highlight: true });
    position = match.index + match[0].length;
  }
  if (position < source.length || !parts.length) parts.push({ text: replace(source.slice(position)), highlight: false });
  return parts;
}

// Keep the same elements throughout animation; never interpret text as HTML.
export function createTextWriter(node, text, parts) {
  const runs = parts?.some(part => part.highlight) ? parts : [{ text, highlight: false }];
  const nested = runs.length > 1 || runs[0].highlight;
  node.textContent = "";
  const segments = runs.map(part => {
    const target = nested ? document.createElement("span") : node;
    if (part.highlight) target.className = "console-highlight";
    if (nested) node.append(target);
    return { target, characters: Array.from(part.text), shown: 0 };
  });
  return {
    text: runs.map(part => part.text).join(""),
    length: segments.reduce((sum, segment) => sum + segment.characters.length, 0),
    write(count = Infinity) {
      for (const segment of segments) {
        const visible = Math.min(Math.max(0, count), segment.characters.length);
        if (visible !== segment.shown) {
          segment.target.textContent = segment.characters.slice(0, visible).join("");
          segment.shown = visible;
        }
        count -= segment.characters.length;
      }
    },
  };
}
