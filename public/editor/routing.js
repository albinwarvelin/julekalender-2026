// Orthogonal paths use the free corridors around padded block rectangles.
// Ports remain outside the blocks, and rounded corners retain a safety margin.
const PADDING = 24, STUB = 18, TURN_COST = 24;
const LANE_GAP = 20;
const same = (a, b) => a.x === b.x && a.y === b.y;
const segments = points => points.slice(1).map((end, index) => ({ start: points[index], end }));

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

export function createLinkRouter(blocks) {
  const obstacles = blocks.map(({ x, y, width, height }) => ({ left: x - PADDING, right: x + width + PADDING, top: y - PADDING, bottom: y + height + PADDING }));
  const baseX = obstacles.flatMap(rect => [rect.left, rect.right]);
  const baseY = obstacles.flatMap(rect => [rect.top, rect.bottom]);
  const rows = new Map(), columns = new Map();
  const used = [];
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
  return function route(start, end) {
    const source = { x: start.x, y: start.y + STUB }, target = { x: end.x, y: end.y - STUB };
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
    const initial = key(sx, sy, 1), costs = new Map([[initial, 0]]), previous = new Map(), open = queue();
    open.push({ id: initial, x: sx, y: sy, axis: 1, cost: 0, priority: Math.abs(source.x - target.x) + Math.abs(source.y - target.y) });
    while (open.length) {
      const current = open.pop();
      if (costs.get(current.id) !== current.cost) continue;
      if (current.x === tx && current.y === ty) {
        const points = [];
        for (let id = current.id; id !== undefined; id = previous.get(id)) points.push(point(id));
        return finish([start, ...points.reverse(), end]);
      }
      for (const [dx, dy, axis] of [[0, 1, 1], [1, 0, 0], [-1, 0, 0], [0, -1, 1]]) {
        const x = current.x + dx, y = current.y + dy;
        if (x < 0 || y < 0 || x >= width || y >= ys.length || (current.id === initial && dy < 0) || (x === tx && y === ty && dy < 0)) continue;
        const from = { x: xs[current.x], y: ys[current.y] }, to = { x: xs[x], y: ys[y] };
        if (!clear(from, to)) continue;
        const cost = current.cost + Math.abs(to.x - from.x) + Math.abs(to.y - from.y) + (axis === current.axis ? 0 : TURN_COST) + traffic(from, to, end);
        const id = key(x, y, axis);
        if (cost >= (costs.get(id) ?? Infinity)) continue;
        costs.set(id, cost); previous.set(id, current.id);
        open.push({ id, x, y, axis, cost, priority: cost + Math.abs(to.x - target.x) + Math.abs(to.y - target.y) });
      }
    }
    // Overlapping blocks can cover a port and make a clear route impossible.
    // Still keep a visible outside connection until those blocks are separated.
    const outside = Math.max(source.x, target.x, ...baseX) + PADDING;
    return finish([start, source, { x: outside, y: source.y }, { x: outside, y: target.y }, target, end]);
  };
}

export function roundedPath(points) {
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

export function placeLinkLabel(points, lines, blocks, occupied, otherRoutes = []) {
  const width = Math.max(...lines.map(line => line.length), 1) * 7.5 + 12, height = lines.length * 16 + 10;
  const obstacles = [...blocks.map(block => ({ x: block.x - 12, y: block.y - 12, width: block.width + 24, height: block.height + 24 })), ...occupied];
  const wires = [points, ...otherRoutes].flatMap(route => segments(route).map(({ start, end }) => ({ x: Math.min(start.x, end.x) - 3, y: Math.min(start.y, end.y) - 3, width: Math.abs(start.x - end.x) + 6, height: Math.abs(start.y - end.y) + 6 })));
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  let best, bestScore = Infinity, distance = 0;
  // Work outwards from the output port. Every label retains an explicit anchor
  // on its own path, even if a busy corridor forces it farther from the source.
  for (const { start, end } of segments(points)) {
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const margin = Math.min(10 / length, 0.5);
    for (const fraction of [Math.min(0.5, 24 / length), 0.5, Math.min(0.8, 1 - margin)]) for (const side of [-1, 1]) {
      const horizontal = start.y === end.y, anchor = { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
      const rect = { x: horizontal ? anchor.x - width / 2 : anchor.x + (side > 0 ? 12 : -width - 12), y: horizontal ? anchor.y + (side > 0 ? 10 : -height - 10) : anchor.y - height / 2, width, height };
      const score = obstacles.reduce((sum, other) => sum + overlap(rect, other), 0) * 10000
        + wires.reduce((sum, wire) => sum + overlap(rect, wire), 0) * 100 + distance + length * fraction;
      if (score < bestScore) { best = { ...rect, anchor }; bestScore = score; }
    }
    distance += length;
  }
  occupied.push(best);
  return { ...best, textX: best.x + 6, textY: best.y + 17,
    attach: { x: Math.max(best.x, Math.min(best.x + width, best.anchor.x)), y: Math.max(best.y, Math.min(best.y + height, best.anchor.y)) } };
}
