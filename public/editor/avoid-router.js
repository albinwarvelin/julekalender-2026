// Browser assets are served locally; production needs no npm or Node server.
let loading;
export function loadAvoid() {
  loading ??= (async () => {
    const module = typeof process !== "undefined" && process.versions?.node
      ? await import("libavoid-js") : await import("./vendor/libavoid/index.js");
    await module.AvoidLib.load();
    return module.AvoidLib.getInstance();
  })();
  return loading;
}

export function connectionGeometry(edges, blocks) {
  const counts = new Map(), targets = new Map(), incoming = new Map();
  for (const edge of edges) counts.set(edge.from, (counts.get(edge.from) ?? 0) + 1);
  const valid = edges.filter(edge => blocks[edge.from] && blocks[edge.to]);
  const source = edge => ({ x: blocks[edge.from].x + blocks[edge.from].width * (edge.index + 1) / (counts.get(edge.from) + 1), y: blocks[edge.from].y + blocks[edge.from].height + 14 });
  for (const edge of valid) { if (!incoming.has(edge.to)) incoming.set(edge.to, []); incoming.get(edge.to).push(edge); }
  for (const [id, group] of incoming) {
    const block = blocks[id], center = block.x + block.width / 2;
    group.sort((a, b) => source(a).x - source(b).x || a.from.localeCompare(b.from) || a.index - b.index);
    const spacing = Math.min(28, (block.width - 56) / Math.max(1, group.length - 1));
    group.forEach((edge, index) => {
      const aligned = group.length === 1 && counts.get(edge.from) === 1 && Math.abs(source(edge).x - center) <= 22;
      targets.set(edge, { x: aligned ? source(edge).x : center + (index - (group.length - 1) / 2) * spacing, y: block.y });
    });
  }
  return valid.map(edge => ({ ...edge, key: `${edge.from}/${edge.index}`, source: source(edge), target: targets.get(edge) }));
}

const samePoint = (a, b) => Math.abs(a.x - b.x) < 0.000001 && Math.abs(a.y - b.y) < 0.000001;
function cleanPath(points) {
  const result = [];
  for (const point of points) {
    const value = { x: point.x, y: point.y };
    if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) throw new Error("Linjeruteren returnerte ugyldige koordinater.");
    if (!result.length || !samePoint(result.at(-1), value)) result.push(value);
  }
  return result;
}

export function createAvoidRouter(Avoid) {
  let router, topology, lastBlocks = {}, shapes = new Map(), pins = new Map(), connectors = new Map(), cached = new Map();
  function reset() {
    router?.delete(); router = undefined; topology = undefined;
    shapes = new Map(); pins = new Map(); connectors = new Map(); cached = new Map(); lastBlocks = {};
  }
  function initialize() {
    router = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting);
    for (const [name, value] of Object.entries({ shapeBufferDistance: 16, idealNudgingDistance: 16, segmentPenalty: 35, reverseDirectionPenalty: 100 })) router.setRoutingParameter(Avoid.RoutingParameter[name], value);
    router.setRoutingOption(Avoid.RoutingOption.performUnifyingNudgingPreprocessingStep, false);
    router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments, true);
  }
  return {
    dispose: reset,
    route(edges, blocks, { reset: rebuild = false } = {}) {
      for (const block of Object.values(blocks)) if (![block.x, block.y, block.width, block.height].every(Number.isFinite) || block.width <= 0 || block.height <= 0) throw new Error("En blokk har ugyldig plassering eller størrelse.");
      const shape = JSON.stringify([Object.keys(blocks).sort(), edges.map(({ from, to, index }) => [from, to, index])]);
      if (rebuild || topology !== shape) reset();
      if (!router) { initialize(); topology = shape; }
      const geometry = connectionGeometry(edges, blocks);
      let moved = 0;
      for (const [id, block] of Object.entries(blocks)) {
        // Include the output circle so paths start below it.
        const rectangle = { ...block, height: block.height + 14 };
        if (!shapes.has(id)) shapes.set(id, router.addShape(rectangle));
        else if (JSON.stringify(lastBlocks[id]) !== JSON.stringify(block)) { router.moveShape(shapes.get(id), rectangle); moved++; }
      }
      function pin(id, name, point, down) {
        const key = `${id}/${name}`, block = blocks[id];
        const position = { x: (point.x - block.x) / block.width, y: down ? 1 : 0 };
        let item = pins.get(key);
        if (!item) {
          const classId = pins.size + 1;
          const handle = shapes.get(id).addPin({ classId, ...position, directions: down ? Avoid.ConnDirFlag.ConnDirDown : Avoid.ConnDirFlag.ConnDirUp });
          handle.setExclusive(false); item = { handle, classId, position }; pins.set(key, item);
        } else if (!samePoint(item.position, position)) { item.handle.updatePosition(position); item.position = position; }
        return { shape: shapes.get(id), pin: item.classId };
      }
      for (const edge of geometry) {
        const source = pin(edge.from, `out/${edge.index}`, edge.source, true), target = pin(edge.to, `in/${edge.key}`, edge.target, false);
        if (!connectors.has(edge.key)) connectors.set(edge.key, router.addConnector(source, target));
      }
      router.processTransaction(); lastBlocks = structuredClone(blocks);
      let changed = 0;
      const routes = geometry.map(({ key, source, target, ...edge }) => {
        const connector = connectors.get(key), invalid = !connector.hasValidRoute() || connector.hasCrossingObstacles();
        let points = cleanPath(connector.displayRoute());
        if (invalid || points.length < 2) points = cleanPath([source, { x: source.x, y: (source.y + target.y) / 2 }, { x: target.x, y: (source.y + target.y) / 2 }, target]);
        const before = cached.get(key);
        if (before && JSON.stringify(before.points) === JSON.stringify(points)) points = before.points; else changed++;
        const route = { ...edge, points, invalid }; cached.set(key, route); return route;
      });
      return { routes, stats: { changed, moved, total: routes.length } };
    },
  };
}
