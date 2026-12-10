const CHARACTER_DELAY = 10, SLOW_DELAY = 20, CHARACTERS_PER_FRAME = 2;
const ABBREVIATION = /(?:^|[^\p{L}])(?:f\.eks|bl\.a|m\.a\.o|t\.o\.m|f\.o\.m|m\.m|osv|ca|kl|nr|dr|prof|evt|pga|dvs|vs)\.$/iu;
const INITIAL = /(?:^|[^\p{L}])\p{Lu}\.$/u;

// Positions count displayed Unicode code points, including coloured text.
// Compile once per message, independently of the game's random generator.
export function typingFrames(writers) {
  const durations = [], pauses = new Map();
  const pause = (position, delay) => pauses.set(position, Math.max(pauses.get(position) ?? 0, delay));
  for (const writer of writers) {
    const offset = durations.length, characters = Array.from(writer.text);
    for (const character of characters) durations.push(CHARACTER_DELAY);
    if (writer.pauseBefore) pause(offset, writer.pauseBefore);
    if (!writer.paced) continue;
    for (let index = 0; index < characters.length; index++) {
      const character = characters[index];
      if (character === "\n") {
        let end = index, lines = 0;
        while (/\s/u.test(characters[end] ?? "")) { if (characters[end] === "\n") lines++; end++; }
        if (lines > 1) pause(offset + end, 300);
        index = end - 1; continue;
      }
      const numberSeparator = /\d/.test(characters[index - 1] ?? "") && /\d/.test(characters[index + 1] ?? "");
      const afterWhitespace = start => {
        while (/\s/u.test(characters[start] ?? "")) start++;
        return start;
      };
      if ((character === "," || character === ":") && !numberSeparator) pause(offset + afterWhitespace(index + 1), 75);
      if (!/[.!?…]/u.test(character) || numberSeparator) continue;
      let end = index;
      while (/[.!?…]/u.test(characters[end + 1] ?? "")) end++;
      const punctuationEnd = end;
      while (/["'»”’\)\]]/u.test(characters[end + 1] ?? "")) end++;
      if (end + 1 < characters.length && !/\s/u.test(characters[end + 1])) { index = end; continue; }
      const word = characters.slice(Math.max(0, index - 15), index + 1).join("");
      if (character === "." && punctuationEnd === index && (ABBREVIATION.test(word) || INITIAL.test(word))) continue;
      for (let slow = Math.max(0, index - 3); slow <= index; slow++) {
        if (!/\s/u.test(characters[slow])) durations[offset + slow] = SLOW_DELAY;
      }
      pause(offset + afterWhitespace(end + 1), 220);
      index = end;
    }
  }
  const frames = [];
  if (pauses.has(0)) frames.push({ position: 0, delay: pauses.get(0) });
  for (let position = 0; position < durations.length;) {
    let end = Math.min(position + CHARACTERS_PER_FRAME, durations.length);
    for (let boundary = position + 1; boundary < end; boundary++) {
      if (pauses.has(boundary)) { end = boundary; break; }
    }
    const delay = Math.max(durations.slice(position, end).reduce((sum, duration) => sum + duration, 0), pauses.get(end) ?? 0);
    frames.push({ position: end, delay }); position = end;
  }
  return frames;
}
