// Order each layer before assigning coordinates. Temporary waypoints represent
// links that skip layers, so those links also influence the crossing count.
export function orderLayers(ids, depths, links, detailed = false) {
  const rows = new Map(), nodes = new Map(), boundaries = new Map(), counts = new Map();
  function add(id, depth, link = null) {
    const node = { id, depth, link, incoming: [], outgoing: [], index: 0 };
    if (!rows.has(depth)) rows.set(depth, []);
    rows.get(depth).push(node); return node;
  }
  for (const id of ids) nodes.set(id, add(id, depths.get(id)));
  for (const link of links) counts.set(link.from, (counts.get(link.from) ?? 0) + 1);
  for (const link of links) {
    let from = nodes.get(link.from);
    const target = nodes.get(link.to);
    if (!from || !target || target.depth <= from.depth) continue; // Real return links stay outside the layer ordering.
    const offset = (link.index + 1) / (counts.get(link.from) + 1) - 0.5;
    for (let depth = from.depth + 1; depth <= target.depth; depth++) {
      const to = depth === target.depth ? target : add(null, depth, link);
      const edge = { from, to, offset: from === nodes.get(link.from) ? offset : 0 };
      from.outgoing.push(edge); to.incoming.push(edge);
      if (!boundaries.has(depth)) boundaries.set(depth, []);
      boundaries.get(depth).push(edge); from = to;
    }
  }
  const layers = [...rows.keys()].sort((a, b) => a - b);
  const index = row => row.forEach((node, position) => { node.index = position; });
  for (const row of rows.values()) index(row);
  const position = node => node.index - (rows.get(node.depth).length - 1) / 2;
  function score() {
    let branches = 0, crossings = 0, length = 0;
    for (const edges of boundaries.values()) {
      const spans = edges.map(edge => [position(edge.from) + edge.offset, position(edge.to)]);
      for (let i = 0; i < spans.length; i++) {
        length += Math.abs(spans[i][0] - spans[i][1]);
        for (let j = i + 1; j < spans.length; j++) if ((spans[i][0] - spans[j][0]) * (spans[i][1] - spans[j][1]) < 0) {
          crossings++;
          if (edges[i].from === edges[j].from && edges[i].from.id !== null) branches++;
        }
      }
    }
    return { branches, crossings, length };
  }
  const snapshot = () => layers.map(depth => [...rows.get(depth)]);
  let best = score(), bestRows = snapshot();
  function remember() {
    const next = score();
    if (next.branches < best.branches || (next.branches === best.branches && (next.crossings < best.crossings || (next.crossings === best.crossings && next.length < best.length - 0.001)))) { best = next; bestRows = snapshot(); }
  }
  function sweep(down) {
    for (const depth of down ? layers : [...layers].reverse()) {
      const row = rows.get(depth), medians = new Map();
      for (const node of row) {
        const neighbours = (down ? node.incoming : node.outgoing)
          .map(edge => down ? position(edge.from) + edge.offset : position(edge.to) - edge.offset).sort((a, b) => a - b);
        const middle = Math.floor(neighbours.length / 2);
        medians.set(node, neighbours.length ? (neighbours[middle] + neighbours[Math.floor((neighbours.length - 1) / 2)]) / 2 : position(node));
      }
      row.sort((a, b) => medians.get(a) - medians.get(b) || a.index - b.index); index(row);
      // Swapping neighbours only affects crossings between their own incident
      // links. This keeps the refinement cheap even when the story grows.
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < row.length - 1; i++) {
        const left = row[i], right = row[i + 1];
        let delta = 0, branchDelta = 0;
        for (const a of left.incoming) for (const b of right.incoming) {
          const change = Math.sign(position(b.from) + b.offset - position(a.from) - a.offset);
          delta += change;
          if (a.from === b.from && a.from.id !== null) branchDelta += change;
        }
        for (const a of left.outgoing) for (const b of right.outgoing) delta += Math.sign(position(b.to) - position(a.to));
        if (branchDelta < 0 || (branchDelta === 0 && delta < 0)) { row[i] = right; row[i + 1] = left; right.index = i; left.index = i + 1; }
      }
    }
    remember();
  }
  // Fixed work limit: a heuristic, without promising an optimal layout.
  for (let pass = 0; pass < 6; pass++) { sweep(true); sweep(false); }
  return new Map(layers.map((depth, index) => [depth, bestRows[index].map(node => detailed ? node : node.id)]));
}
