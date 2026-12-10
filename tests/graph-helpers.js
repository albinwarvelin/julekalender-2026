import { copyDemo } from "./helpers.js";

export function largeGraph(count) {
  const story = copyDemo(), positions = {}, blocks = {};
  story.start = "node_0";
  story.nodes = Array.from({ length: count }, (_, index) => {
    const id = `node_${index}`;
    positions[id] = { x: index % 2 * 400, y: Math.floor(index / 2) * 264 };
    blocks[id] = { ...positions[id], width: 216, height: 108 };
    if (index === count - 1) return { id, type: "end", title: `Slutt ${index}`, text: "Ferdig" };
    const choices = [{ id: "continue", text: "Fortsett", next: `node_${Math.min(count - 1, index + 2)}` }];
    if (index % 15 === 0 && index + 5 < count) choices.push({ id: "skip", text: "Ta en snarvei", next: `node_${index + 5}` });
    if (index === count - 2) choices.push({ id: "return", text: "Tilbake", next: "node_0" });
    return { id, type: "scene", title: `Hendelse ${index}`, text: "Historietekst", choices };
  });
  return { story, positions, blocks };
}
