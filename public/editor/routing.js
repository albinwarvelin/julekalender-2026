// Orthogonal paths use the free corridors around padded block rectangles.
// Ports remain outside the blocks, and rounded corners retain a safety margin.
const PADDING = 24, STUB = 18, TURN_COST = 24;
const LANE_GAP = 20;
const same = (a, b) => a.x === b.x && a.y === b.y;
const segments = points => points.slice(1).map((end, index) => ({ start: points[index], end }));

export function wrapLabel(text, limit = 26) {
  const lines = [];
  for (const paragraph of String(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && line.length + word.length + 1 > limit) { lines.push(line); line = ""; }
      let part = word;
      while (part.length > limit) { if (line) { lines.push(line); line = ""; } lines.push(part.slice(0, limit)); part = part.slice(limit); }
      line = line ? `${line} ${part}` : part;
    }
    lines.push(line);
  }
  return lines;
}
export function labelSize(lines, measure = line => line.length * 7.5) {
  return { width: Math.max(...lines.map(measure), 1) + 10, height: lines.length * 16 + 8 };
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    if (result.length && same(result.at(-1), point)) continue;
    while (result.length > 1) {
      const a = result.at(-2), b = result.at(-1);
      if (!(a.x === b.x && b.x === point.x) && !(a.y === b.y && b.y === point.y)) break;
      result.pop();
    }
    result.push(point);
  }
  return result;
}

// Small priority queue for A*, with no dependency or persistent routing state.
function queue() {
  const heap = [];
  return {
    get length() { return heap.length; },
    push(item) {
      let index = heap.length; heap.push(item);
      while (index) {
        const parent = (index - 1) >> 1;
        if (heap[parent].priority <= item.priority) break;
        heap[index] = heap[parent]; index = parent;
      }
      heap[index] = item;
    },
    pop() {
      const first = heap[0], last = heap.pop();
      if (heap.length) {
        let index = 0;
        while (index * 2 + 1 < heap.length) {
          let child = index * 2 + 1;
          if (child + 1 < heap.length && heap[child + 1].priority < heap[child].priority) child++;
          if (last.priority <= heap[child].priority) break;
          heap[index] = heap[child]; index = child;
        }
        heap[index] = last;
      }
      return first;
    },
  };
}

export function createLinkRouter(blocks, reserved = []) {
  return linkRouter(blocks, PADDING, STUB, reserved.flatMap(points => segments(points).map(segment => ({ ...segment, target: points.at(-1) }))));
}

function linkRouter(blocks, padding, stub, used) {
  const obstacles = blocks.map(({ x, y, width, height }) => ({ left: x - padding, right: x + width + padding, top: y - padding, bottom: y + height + padding }));
  const baseX = obstacles.flatMap(rect => [rect.left, rect.right]);
  const baseY = obstacles.flatMap(rect => [rect.top, rect.bottom]);
  const rows = new Map(), columns = new Map();
  let tightRoute;
  function traffic(a, b, terminal) {
    const horizontal = a.y === b.y, low = Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y), high = Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
    let cost = 0;
    for (const { start, end, target } of used) {
      if ((start.y === end.y) === horizontal) {
        const distance = Math.abs(horizontal ? a.y - start.y : a.x - start.x);
        if (distance >= LANE_GAP) continue;
        const overlap = Math.min(high, Math.max(horizontal ? start.x : start.y, horizontal ? end.x : end.y)) - Math.max(low, Math.min(horizontal ? start.x : start.y, horizontal ? end.x : end.y));
        if (overlap > 0) cost += overlap * 8 * (1 - distance / LANE_GAP);
      } else {
        const coordinate = horizontal ? start.x : start.y, cross = horizontal ? a.y : a.x;
        const junction = horizontal ? { x: coordinate, y: cross } : { x: cross, y: coordinate };
        const sharedEntrance = same(target, terminal) && junction.x === terminal.x && junction.y >= terminal.y - STUB;
        if (!sharedEntrance && low < coordinate && coordinate <= high && Math.min(horizontal ? start.y : start.x, horizontal ? end.y : end.x) < cross && cross < Math.max(horizontal ? start.y : start.x, horizontal ? end.y : end.x)) cost += 600;
      }
    }
    return cost;
  }
  function finish(points) {
    const result = simplify(points);
    used.push(...segments(result).map(segment => ({ ...segment, target: result.at(-1) }))); return result;
  }
  function clear(a, b) {
    const horizontal = a.y === b.y;
    const cache = horizontal ? rows : columns, coordinate = horizontal ? a.y : a.x;
    if (!cache.has(coordinate)) cache.set(coordinate, obstacles
      .filter(rect => horizontal ? rect.top < coordinate && coordinate < rect.bottom : rect.left < coordinate && coordinate < rect.right)
      .map(rect => horizontal ? [rect.left, rect.right] : [rect.top, rect.bottom]).sort((a, b) => a[0] - b[0]));
    const low = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const high = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    for (const [start, end] of cache.get(coordinate)) {
      if (start >= high) break;
      if (end > low) return false;
    }
    return true;
  }
  return function route(start, end, waypoints = []) {
    if (waypoints.length) {
      const stops = [start, ...waypoints, end], points = [];
      for (let i = 1; i < stops.length; i++) points.push(...route(stops[i - 1], stops[i]));
      return simplify(points);
    }
    const entryStub = Math.max(stub, ...blocks.filter(block => block.x <= end.x && end.x <= block.x + block.width && 0 <= block.y - end.y && block.y - end.y <= 14).map(block => padding - (block.y - end.y) + 4));
    const scale = end.y >= start.y ? Math.min(1, (end.y - start.y) / (stub + entryStub)) : 1;
    const source = { x: start.x, y: start.y + stub * scale }, target = { x: end.x, y: end.y - entryStub * scale };
    const middle = (source.y + target.y) / 2;
    // Prefer short forward routes, but keep separate lanes for nearby links.
    if (target.y >= source.y) {
      const candidates = [middle, middle - LANE_GAP, middle + LANE_GAP, source.y, target.y]
        .filter(y => source.y <= y && y <= target.y)
        .map(y => simplify([source, { x: source.x, y }, { x: target.x, y }, target]))
        .filter(points => segments(points).every(({ start, end }) => clear(start, end)))
        .map(points => ({ points, traffic: segments(points).reduce((sum, segment) => sum + traffic(segment.start, segment.end, end), 0) }));
      const free = candidates.find(candidate => candidate.traffic === 0);
      if (free) return finish([start, ...free.points, end]);
    }

    const xs = [...new Set([...baseX, source.x, target.x, ...used.filter(segment => segment.start.x === segment.end.x).flatMap(({ start }) => [start.x - LANE_GAP, start.x + LANE_GAP])])].sort((a, b) => a - b);
    const ys = [...new Set([...baseY, source.y, target.y, middle, ...used.filter(segment => segment.start.y === segment.end.y).flatMap(({ start }) => [start.y - LANE_GAP, start.y + LANE_GAP])])].sort((a, b) => a - b);
    const width = xs.length, key = (x, y, axis) => (y * width + x) * 2 + axis;
    const point = id => ({ x: xs[(id >> 1) % width], y: ys[Math.floor((id >> 1) / width)] });
    const sx = xs.indexOf(source.x), sy = ys.indexOf(source.y), tx = xs.indexOf(target.x), ty = ys.indexOf(target.y);
    function search(forwardOnly) {
      const initial = key(sx, sy, 1), costs = new Map([[initial, 0]]), previous = new Map(), open = queue();
      open.push({ id: initial, x: sx, y: sy, axis: 1, cost: 0, priority: Math.abs(source.x - target.x) + Math.abs(source.y - target.y) });
      while (open.length) {
        const current = open.pop();
        if (costs.get(current.id) !== current.cost) continue;
        if (current.x === tx && current.y === ty) {
          const points = [];
          for (let id = current.id; id !== undefined; id = previous.get(id)) points.push(point(id));
          return [start, ...points.reverse(), end];
        }
        for (const [dx, dy, axis] of [[0, 1, 1], [1, 0, 0], [-1, 0, 0], [0, -1, 1]]) {
          const x = current.x + dx, y = current.y + dy;
          if (x < 0 || y < 0 || x >= width || y >= ys.length || (current.id === initial && dy < 0) || (x === tx && y === ty && dy < 0) || (forwardOnly && (dy < 0 || y > ty))) continue;
          const from = { x: xs[current.x], y: ys[current.y] }, to = { x: xs[x], y: ys[y] };
          if (!clear(from, to)) continue;
          const cost = current.cost + Math.abs(to.x - from.x) + Math.abs(to.y - from.y) + (axis === current.axis ? 0 : TURN_COST) + traffic(from, to, end);
          const id = key(x, y, axis);
          if (cost >= (costs.get(id) ?? Infinity)) continue;
          costs.set(id, cost); previous.set(id, current.id);
          open.push({ id, x, y, axis, cost, priority: cost + Math.abs(to.x - target.x) + Math.abs(to.y - target.y) });
        }
      }
      return null;
    }
    // Crossing penalties must not send an otherwise forward link up the map.
    const points = (target.y >= source.y ? search(true) : null) ?? search(false);
    if (points) return finish(points);
    // Nearby blocks can seal off a port with their padding even when the real
    // rectangles leave a free corridor. Try tighter clearance before giving up.
    // Six pixels also leave room for the rounded corners, and both searches
    // share traffic reservations so this retry still respects earlier links.
    if (padding === PADDING) {
      tightRoute ??= linkRouter(blocks, 6, 2, used);
      return tightRoute(start, end);
    }
    // Overlapping blocks can cover a port and make a clear route impossible.
    // Still keep a visible outside connection until those blocks are separated.
    const outside = Math.max(source.x, target.x, ...baseX) + padding;
    return finish([start, source, { x: outside, y: source.y }, { x: outside, y: target.y }, target, end]);
  };
}

export function roundedPath(points) {
  points = points.filter((point, index) => !index || !same(point, points[index - 1]));
  const coordinate = value => Math.round(value * 1000) / 1000;
  const xy = point => `${coordinate(point.x)} ${coordinate(point.y)}`;
  let path = `M ${xy(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1], corner = points[i], after = points[i + 1];
    const incoming = Math.hypot(corner.x - before.x, corner.y - before.y), outgoing = Math.hypot(after.x - corner.x, after.y - corner.y);
    const radius = Math.min(10, incoming / 2, outgoing / 2);
    const enter = { x: corner.x + (before.x - corner.x) * radius / incoming, y: corner.y + (before.y - corner.y) * radius / incoming };
    const exit = { x: corner.x + (after.x - corner.x) * radius / outgoing, y: corner.y + (after.y - corner.y) * radius / outgoing };
    path += ` L ${xy(enter)} Q ${xy(corner)} ${xy(exit)}`;
  }
  return `${path} L ${xy(points.at(-1))}`;
}

export function linkLabel(points) {
  const segments = points.slice(1).map((end, index) => ({ start: points[index], end }));
  const horizontal = segments.filter(({ start, end }) => start.y === end.y);
  const { start, end } = (horizontal.length ? horizontal : segments).sort((a, b) => Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y) - Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y))[0];
  return { x: (start.x + end.x) / 2 + (start.x === end.x ? 8 : 0), y: (start.y + end.y) / 2 - 8, anchor: start.x === end.x ? "start" : "middle" };
}

const wireRectangle = ({ start, end }) => ({ x: Math.min(start.x, end.x) - 3, y: Math.min(start.y, end.y) - 3, width: Math.abs(start.x - end.x) + 6, height: Math.abs(start.y - end.y) + 6 });

export function placeLinkLabel(points, lines, blocks, occupied, otherRoutes = [], measure, prepared) {
  const { width, height } = labelSize(lines, measure);
  if (points.length < 2) {
    const anchor = points[0] ?? { x: 0, y: 0 }, rect = { x: anchor.x - width / 2, y: anchor.y - height / 2, width, height };
    occupied.push(rect); return { ...rect, anchor, inline: false, textX: rect.x + 5, textY: rect.y + 16 };
  }
  const own = prepared?.own ?? segments(points), ownBoxes = own.map(wireRectangle);
  const wires = prepared?.wires ?? otherRoutes.flatMap(route => segments(route).map(wireRectangle));
  function endCap(path) {
    const result = []; let remaining = 24;
    for (const { start, end } of segments(path)) {
      const length = Math.hypot(end.x - start.x, end.y - start.y), fraction = Math.min(1, remaining / length);
      result.push(wireRectangle({ start, end: { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction } }));
      remaining -= length; if (remaining <= 0) break;
    }
    return result;
  }
  const caps = [...endCap(points), ...endCap([...points].reverse())];
  const obstacles = [...(prepared?.blocks ?? blocks.map(block => ({ x: block.x - 16, y: block.y - 16, width: block.width + 32, height: block.height + 32 }))), ...occupied, ...caps];
  let best, bestScore = Infinity, distance = 0;
  // Short arrows stay intact. Inline labels need a sufficiently long straight
  // span, and must leave both ends and the nearby bends visible.
  for (const [index, { start, end }] of own.entries()) {
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const horizontal = start.y === end.y, extent = horizontal ? width : height;
    const margin = Math.min(0.5, (extent / 2 + 28) / length);
    const inlineFits = length >= extent + 48 && (horizontal || length >= 160);
    const inlineWires = ownBoxes.filter((_, i) => i !== index);
    for (const fraction of [...new Set([margin, 0.5, 1 - margin])]) {
      const anchor = { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
      const candidates = [-1, 1].map(side => ({ x: horizontal ? anchor.x - width / 2 : anchor.x + (side > 0 ? 10 : -width - 10),
        y: horizontal ? anchor.y + (side > 0 ? 10 : -height - 10) : anchor.y - height / 2, width, height, inline: false }));
      if (inlineFits) candidates.unshift({ x: anchor.x - width / 2, y: anchor.y - height / 2, width, height, inline: true });
      for (const rect of candidates) {
        if (rect.inline && caps.some(cap => rectangleOverlap(rect, cap))) continue;
        const score = obstacles.reduce((sum, other) => sum + rectangleOverlap(rect, other), 0) * 10000
          + (wires.reduce((sum, wire) => sum + rectangleOverlap(rect, wire), 0)
            + (rect.inline ? inlineWires : ownBoxes).reduce((sum, wire) => sum + rectangleOverlap(rect, wire), 0)) * 100
          + distance + length * fraction + (rect.inline ? 0 : 24);
        if (score < bestScore) { best = { ...rect, anchor }; bestScore = score; }
      }
    }
    distance += length;
  }
  occupied.push(best);
  return { ...best, textX: best.x + 5, textY: best.y + 16 };
}

// Shared by automatic placement and rendering: arrival slots are assigned from
// left to right, and long routes use the corridors reserved by the layout.
export function routeConnectionPaths(edges, blocks, corridors = {}, previous) {
  const valid = edges.filter(edge => Object.hasOwn(blocks, edge.from) && Object.hasOwn(blocks, edge.to)), targets = new Map(), counts = new Map();
  for (const edge of edges) counts.set(edge.from, (counts.get(edge.from) ?? 0) + 1);
  const key = edge => `${edge.from}/${edge.index}`;
  const source = edge => ({ x: blocks[edge.from].x + blocks[edge.from].width * (edge.index + 1) / (counts.get(edge.from) + 1), y: blocks[edge.from].y + blocks[edge.from].height + 14 });
  const incoming = new Map();
  for (const edge of valid) { if (!incoming.has(edge.to)) incoming.set(edge.to, []); incoming.get(edge.to).push(edge); }
  for (const [id, entries] of incoming) {
    const block = blocks[id];
    const approach = edge => corridors[key(edge)]?.at(-1)?.x ?? source(edge).x;
    entries.sort((a, b) => approach(a) - approach(b) || source(a).x - source(b).x || source(a).y - source(b).y || a.index - b.index);
    const spacing = Math.min(28, (block.width - 56) / Math.max(1, entries.length - 1));
    entries.forEach((edge, index) => {
      const center = block.x + block.width / 2;
      const aligned = entries.length === 1 && counts.get(edge.from) === 1 && Math.abs(source(edge).x - center) <= 22;
      const x = aligned ? source(edge).x : center + (index - (entries.length - 1) / 2) * spacing;
      targets.set(edge, { x, y: block.y });
    });
  }
  const old = new Map((previous?.routes ?? []).map(edge => [key(edge), edge]));
  const changedBlocks = [...new Set([...Object.keys(blocks), ...Object.keys(previous?.blocks ?? {})])]
    .filter(id => JSON.stringify(blocks[id]) !== JSON.stringify(previous?.blocks[id]))
    .flatMap(id => [blocks[id], previous?.blocks[id]].filter(Boolean).map(block => ({ id, block })));
  const paths = new Map();
  for (const edge of valid) {
    const before = old.get(key(edge));
    if (!before || before.to !== edge.to || !same(before.points[0], source(edge)) || !same(before.points.at(-1), targets.get(edge))) continue;
    if (corridors[key(edge)] && JSON.stringify(corridors[key(edge)]) !== JSON.stringify(previous.corridors?.[key(edge)])) continue;
    if (changedBlocks.some(({ id, block }) => id !== edge.from && id !== edge.to && pathHitsBlock(before.points, block))) continue;
    paths.set(edge, before.points);
  }
  const route = createLinkRouter(Object.values(blocks), [...paths.values()]);
  const span = edge => targets.get(edge).y - source(edge).y;
  // Short connections establish the local flow before skip/return links.
  for (const edge of [...valid].sort((a, b) => (span(a) < 0 ? Infinity : span(a)) - (span(b) < 0 ? Infinity : span(b)))) {
    if (paths.has(edge)) continue;
    const start = source(edge);
    const waypoints = (corridors[key(edge)] ?? []).map(point => {
      const clearColumn = Object.entries(blocks).every(([id, block]) => id === edge.from || start.x <= block.x - PADDING || start.x >= block.x + block.width + PADDING || point.y <= block.y - PADDING || start.y >= block.y + block.height + PADDING);
      return Math.abs(point.x - start.x) < 22 && clearColumn ? { ...point, x: start.x } : point;
    });
    paths.set(edge, route(start, targets.get(edge), waypoints));
  }
  return valid.map(edge => ({ ...edge, points: paths.get(edge) }));
}

export function pathHitsBlock(points, block, padding = PADDING) {
  const rect = { x: block.x - padding, y: block.y - padding, width: block.width + padding * 2, height: block.height + padding * 2 };
  return segments(points).some(segment => rectangleOverlap(wireRectangle(segment), rect) > 0);
}

export function labelConnections(routes, blocks, measure, previous = [], previousBlocks = blocks) {
  const steps = labelConnectionSteps(routes, blocks, measure, previous, previousBlocks);
  let result;
  do { result = steps.next(); } while (!result.done);
  return result.value;
}

export function* labelConnectionSteps(routes, blocks, measure, previous = [], previousBlocks = blocks) {
  // Keep valid placements, including across an incremental geometry update.
  const old = new Map(previous.map(edge => [`${edge.from}/${edge.index}`, edge]));
  const rectangles = Object.values(blocks);
  const padded = rectangles.map(block => ({ x: block.x - 16, y: block.y - 16, width: block.width + 32, height: block.height + 32 }));
  const changedObstacles = Object.entries(blocks).filter(([id, block]) => JSON.stringify(block) !== JSON.stringify(previousBlocks?.[id])).map(([, block]) => ({ x: block.x - 16, y: block.y - 16, width: block.width + 32, height: block.height + 32 }));
  const changedWires = routes.filter(edge => old.get(`${edge.from}/${edge.index}`)?.points !== edge.points).flatMap(edge => segments(edge.points).map(wireRectangle));
  const retained = new Map(routes.flatMap(edge => {
    const before = old.get(`${edge.from}/${edge.index}`);
    return before?.points === edge.points && before.labelText === edge.label && before.port === edge.port && ![...changedObstacles, ...changedWires].some(rect => rectangleOverlap(before.label, rect)) ? [[edge, before]] : [];
  }));
  const occupied = [...retained.values()].map(edge => edge.label);
  const wires = new Map(routes.map(edge => [edge, segments(edge.points)]));
  const boxes = new Map(routes.map(edge => [edge, wires.get(edge).map(wireRectangle)]));
  const result = [];
  for (const edge of routes) {
    yield;
    if (retained.has(edge)) {
      const before = retained.get(edge);
      result.push(before.gaps === edge.gaps ? before : { ...before, gaps: edge.gaps }); continue;
    }
    const lines = wrapLabel(edge.label);
    const label = placeLinkLabel(edge.points, lines, rectangles, occupied, [], measure,
      { own: wires.get(edge), wires: routes.flatMap(other => other === edge ? [] : boxes.get(other)), blocks: padded });
    result.push({ ...edge, labelText: edge.label, lines, label });
  }
  return result;
}

export function routeConnections(edges, blocks, corridors = {}, measure) {
  return labelConnections(routeConnectionPaths(edges, blocks, corridors), blocks, measure);
}

const rectangleOverlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
function intersection(a, b, c, d, margin = 0) {
  if ((a.y === b.y) === (c.y === d.y)) return null;
  const [h, hEnd, v, vEnd] = a.y === b.y ? [a, b, c, d] : [c, d, a, b];
  return Math.min(h.x, hEnd.x) + margin < v.x && v.x < Math.max(h.x, hEnd.x) - margin && Math.min(v.y, vEnd.y) + margin < h.y && h.y < Math.max(v.y, vEnd.y) - margin ? { x: v.x, y: h.y } : null;
}

export function crossingGaps(points, earlierRoutes) {
  const gaps = [];
  for (const { start, end } of segments(points)) for (const route of earlierRoutes) for (const other of segments(route)) {
    const point = intersection(start, end, other.start, other.end, 10);
    if (!point) continue;
    gaps.push(start.y === end.y ? [{ x: point.x - 6, y: point.y }, { x: point.x + 6, y: point.y }] : [{ x: point.x, y: point.y - 6 }, { x: point.x, y: point.y + 6 }]);
  }
  return gaps;
}

// Compare complete drawings, including label collisions. The bounded layout
// search uses this score; it is not a claim of a globally optimal graph.
export function routingScore(routes, blocks) {
  let collisions = 0, backwards = 0, crossings = 0, shared = 0, length = 0, bends = 0;
  const rectangles = Object.values(blocks), labels = routes.map(route => route.label);
  const wires = routes.map(route => segments(route.points));
  for (let i = 0; i < routes.length; i++) {
    const route = routes[i]; bends += Math.max(0, route.points.length - 2);
    for (const block of rectangles) collisions += rectangleOverlap(route.label, block);
    for (let j = i + 1; j < routes.length; j++) collisions += rectangleOverlap(route.label, labels[j]);
    for (const { start, end } of wires[i]) {
      length += Math.hypot(end.x - start.x, end.y - start.y);
      if (route.points.at(-1).y > route.points[0].y) backwards += Math.max(0, start.y - end.y);
      const wireBox = { x: Math.min(start.x, end.x) - 1, y: Math.min(start.y, end.y) - 1, width: Math.abs(start.x - end.x) + 2, height: Math.abs(start.y - end.y) + 2 };
      for (let j = 0; j < routes.length; j++) if (i !== j) collisions += rectangleOverlap(wireBox, labels[j]);
      for (let j = i + 1; j < routes.length; j++) for (const other of wires[j]) {
        if (intersection(start, end, other.start, other.end)) crossings++;
        if (start.y === end.y && other.start.y === other.end.y && start.y === other.start.y) shared += Math.max(0, Math.min(Math.max(start.x, end.x), Math.max(other.start.x, other.end.x)) - Math.max(Math.min(start.x, end.x), Math.min(other.start.x, other.end.x)));
        if (start.x === end.x && other.start.x === other.end.x && start.x === other.start.x) shared += Math.max(0, Math.min(Math.max(start.y, end.y), Math.max(other.start.y, other.end.y)) - Math.max(Math.min(start.y, end.y), Math.min(other.start.y, other.end.y)));
      }
    }
  }
  const all = [...rectangles, ...labels];
  const width = Math.max(...all.map(rect => rect.x + rect.width)) - Math.min(...all.map(rect => rect.x));
  const height = Math.max(...all.map(rect => rect.y + rect.height)) - Math.min(...all.map(rect => rect.y));
  return [collisions, backwards, crossings * 160 + shared * 4 + bends * 14 + length * 0.04 + width * height * 0.00008];
}
