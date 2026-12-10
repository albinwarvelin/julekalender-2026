import { GRID_SIZE, layoutGraph, links, nodeDimensions, snapPosition } from "./model.js";
import { labelConnections, labelConnectionSteps, roundedPath } from "./routing.js";
import { formatNumber } from "../js/numbers.js";
import { createBackgroundTask } from "./background.js";
import { findPlacement } from "./placement.js";
import { createGraphWorker } from "./worker-client.js";
export { wrapLabel } from "./routing.js";

const SVG = "http://www.w3.org/2000/svg";
const labels = { scene: "Hendelse", check: "Betingelse", random: "Tilfeldighet", end: "Slutt", start: "Start", input: "Inndata" };
function svg(tag, attributes = {}, text = "") {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.textContent = text;
  return node;
}

export function createGraph({ viewport, world, zoomLabel, onSelect, onMove, onConnect, onError = () => {}, canUpdate = () => true }) {
  let zoom = 1;
  let camera = { x: 0, y: 0 };
  let data;
  let positions;
  let selected;
  let drag;
  let dragFrame;
  let pan;
  let connection = null;
  const ports = new Map();
  const nodeElements = new Map();
  const nodeViews = new Map();
  let dimensions = {};
  let pathsSignature, labelSignature, cachedPaths, cachedLinks, pendingPath, pendingFrame, linkLayer;
  let drawnPathsSignature, pendingLabels, deferLinks = false;
  let labeledBlocks;
  let requestedPaths, baseSignature, baseVersion = 0, baseBlocks, geometryEdges;
  let liveBlocks, incidentRoutes = new Map();
  let routingContext = 0;
  let markersCreated = false;
  const routeWorker = createGraphWorker({ coalesce: true }), layoutWorker = createGraphWorker();
  let finishLayout;
  function cancelLayout() {
    layoutWorker.cancel();
    finishLayout?.(null); finishLayout = undefined;
  }
  const labelTask = createBackgroundTask({ canRun: () => canUpdate() && !drag && !pan && !connection });
  const drawnEdges = new Map(), measured = new Map();
  const topology = edges => edges.map(({ from, to, index }) => [from, to, index]);
  const layoutShape = () => JSON.stringify([data.start, data.nodes.map(node => node.id), topology(links(data)), dimensions]);
  const previewText = node => node.type === "random" ? `Lykkes ${formatNumber(node.probability)} % · Mislykkes ${formatNumber(100 - node.probability)} %` : node.text ?? `Betingelse med ${node.cases?.length ?? 0} utfall og Ellers.`;
  const nodeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
    let changed = false;
    for (const { target } of entries) {
      const id = target.dataset.nodeId;
      if (nodeElements.get(id) !== target || !target.offsetWidth || !target.offsetHeight) continue;
      if (dimensions[id].width !== target.offsetWidth || dimensions[id].height !== target.offsetHeight) {
        dimensions[id] = { width: target.offsetWidth, height: target.offsetHeight }; changed = true;
      }
    }
    if (changed && !drag) { positionPorts(); drawLinks(deferLinks); }
  }) : null;
  let peers = [], peersDirty = true;
  function showPeers() {
    if (!peersDirty) return;
    peersDirty = false;
    for (const [id, view] of nodeViews) {
      const button = view.button;
      const users = peers.filter(peer => peer.nodeId === id);
      const signature = JSON.stringify(users);
      if (view.peerSignature === signature) continue;
      view.peerSignature = signature; view.hasPeers = users.length > 0;
      for (const label of [...button.children]) if (label.className === "peer-label") label.remove();
      button.className = button.className.split(" ").filter(name => name !== "has-peer").concat(users.length ? ["has-peer"] : []).join(" ");
      button.style.setProperty("--peer-color", users[0]?.color ?? "transparent");
      if (users.length) {
        const label = document.createElement("span"); label.className = "peer-label";
        label.textContent = users.map(peer => peer.name).join(", "); button.append(label);
      }
    }
  }

  function sourcePoint(id, index) {
    const point = positions[id];
    const size = dimensions[id];
    return { x: point.x + size.width * (index + 1) / (ports.get(id).outputs.length + 1), y: point.y + size.height };
  }
  function positionPorts() {
    for (const [id, group] of ports) {
      group.outputs.forEach((port, index) => {
        const source = sourcePoint(id, index);
        const left = `${source.x - 14}px`, top = `${source.y - 14}px`;
        if (port.style.left !== left) port.style.left = left;
        if (port.style.top !== top) port.style.top = top;
      });
    }
  }
  function cancelConnection() {
    if (!connection) return false;
    connection.button.setAttribute("aria-pressed", "false");
    connection = null;
    world.dataset.connecting = "false";
    if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame);
    pendingFrame = undefined;
    pendingPath?.remove(); pendingPath = null;
    return true;
  }
  function beginConnection(id, index, button) {
    cancelConnection(); cancelDrag(); pan = null;
    const point = sourcePoint(id, index);
    connection = { id, index, button, point: { x: point.x, y: point.y + 70 } };
    world.dataset.connecting = "true";
    button.setAttribute("aria-pressed", "true");
    drawPending(linkLayer);
  }
  function completeConnection(targetId) {
    if (!connection) return;
    const { id, index } = connection;
    cancelConnection();
    onConnect(id, index, targetId);
  }
  function targetAt(event) {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    return element?.closest(".graph-node")?.dataset.nodeId;
  }

  function drawLinks(background = false) {
    if (background && (!canUpdate() || drag || pan || connection)) {
      pendingLabels = undefined;
      labelTask.start((function* () {})(), () => drawLinks(true), onError);
      return;
    }
    const layer = linkLayer;
    const edges = links(data);
    const blocks = Object.fromEntries(data.nodes.map(node => [node.id, { ...positions[node.id], ...dimensions[node.id] }]));
    const geometry = JSON.stringify([topology(edges), blocks]);
    if (geometry !== baseSignature) { baseSignature = geometry; baseVersion++; }
    baseBlocks = blocks; geometryEdges = edges.map(({ from, to, index }) => ({ from, to, index }));
    const nextPaths = `${baseVersion}/final`;
    const geometryChanged = nextPaths !== pathsSignature;
    if (geometryChanged || requestedPaths !== nextPaths) {
      if (requestedPaths !== nextPaths) {
        labelTask.cancel(); pendingLabels = undefined;
        requestRoutes(blocks, nextPaths, false, background);
      }
      for (const [key, view] of drawnEdges) styleEdge(view, { from: key.split("/")[0], invalid: view.invalid });
      return;
    }
    function measure(line) {
      if (!measured.has(line)) {
        const probe = svg("text", {}, line); layer.append(probe);
        measured.set(line, probe.getComputedTextLength?.() || line.length * 7.5); probe.remove();
      }
      return measured.get(line);
    }
    const nextLabels = JSON.stringify(edges.map(({ from, index, label, port }) => [from, index, label, port]));
    const requestSignature = JSON.stringify([pathsSignature, nextLabels]);
    if (pendingLabels && pendingLabels !== requestSignature) { labelTask.cancel(); pendingLabels = undefined; }
    if (nextLabels !== labelSignature) {
      const current = new Map(edges.map(edge => [`${edge.from}/${edge.index}`, edge]));
      const routes = cachedPaths.map(edge => ({ ...edge, ...current.get(`${edge.from}/${edge.index}`) }));
      if (background || typeof Worker === "function") {
        const signature = requestSignature;
        if (pendingLabels !== signature) {
          pendingLabels = signature;
          labelTask.start(labelConnectionSteps(routes, blocks, measure, cachedLinks, labeledBlocks), result => {
            labeledBlocks = blocks;
            cachedLinks = result; labelSignature = nextLabels; pendingLabels = undefined;
            drawResolvedLinks();
          }, error => {
            pendingLabels = undefined;
            onError(new Error(`Kunne ikke plassere piltekstene: ${error.message}`));
          });
        }
        return;
      }
      labelTask.cancel(); pendingLabels = undefined;
      cachedLinks = labelConnections(routes, blocks, measure, cachedLinks, labeledBlocks); labeledBlocks = blocks;
      labelSignature = nextLabels;
    }
    drawResolvedLinks();
  }
  function requestRoutes(blocks, signature, preview, background = true) {
    requestedPaths = signature;
    const version = baseVersion;
    routeWorker.run("route", { edges: geometryEdges, blocks, preview, context: routingContext }, result => {
      if (version !== baseVersion) return;
      liveBlocks = blocks; incidentRoutes = new Map();
      for (const edge of result.routes) for (const id of new Set([edge.from, edge.to])) {
        if (!incidentRoutes.has(id)) incidentRoutes.set(id, []);
        incidentRoutes.get(id).push(edge);
      }
      if (drag?.moved) { drawPreview(result.routes, blocks); return; }
      if (preview || signature !== requestedPaths) return;
      const old = new Map((cachedPaths ?? []).map(edge => [`${edge.from}/${edge.index}`, edge]));
      cachedPaths = result.routes.map(edge => {
        const before = old.get(`${edge.from}/${edge.index}`);
        return { ...edge, points: before && JSON.stringify(before.points) === JSON.stringify(edge.points) ? before.points : edge.points };
      });
      pathsSignature = signature; labelSignature = undefined;
      // Geometry is useful immediately, even while labels wait for a time slice.
      removeMissingEdges(cachedPaths); drawPreview(cachedPaths, blocks);
      const failed = result.routes.find(edge => edge.invalid);
      if (failed) {
        const name = id => data.nodes.find(node => node.id === id)?.title || id;
        onError(new Error(`Linjen fra «${name(failed.from)}» til «${name(failed.to)}» mangler fri vei. Flytt blokker som overlapper eller sperrer koblingspunktet.`), { nodeId: failed.from });
      }
      drawLinks(background || typeof Worker === "function");
    }, error => { if (signature === requestedPaths) requestedPaths = undefined; onError(error); });
  }
  function ensureMarkers() {
    if (markersCreated) return;
    markersCreated = true;
    const defs = svg("defs");
    for (const [id, className] of [["edge-arrow", ""], ["edge-arrow-selected", "selected-arrow"]]) {
      const marker = svg("marker", { id, class: className, viewBox: "0 0 10 10", refX: 10, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
      marker.append(svg("polygon", { points: "0,0 10,5 0,10" })); defs.append(marker);
    }
    linkLayer.append(defs);
  }
  function styleEdge(view, link) {
    view.invalid = link.invalid;
    const selectedClass = link.from === selected ? "selected-link" : "";
    const edgeClass = `${selectedClass}${link.invalid ? " invalid-link" : ""}`.trim();
    if (view.edge.getAttribute("class") !== edgeClass) view.edge.setAttribute("class", edgeClass);
    const marker = link.from === selected ? "url(#edge-arrow-selected)" : "url(#edge-arrow)";
    if (view.edge.getAttribute("marker-end") !== marker) view.edge.setAttribute("marker-end", marker);
    return selectedClass;
  }
  function drawPreview(routes, blocks, raiseLabels = true) {
    ensureMarkers();
    for (const link of routes) {
      const key = `${link.from}/${link.index}`;
      let view = drawnEdges.get(key);
      if (!view) {
        const edge = svg("path"); edge.append(svg("title")); linkLayer.append(edge);
        view = { edge, gaps: [] }; drawnEdges.set(key, view);
      }
      let points = link.points;
      // Keep endpoints attached to the current pointer while the worker catches up.
      if (drag?.moved && (link.from === drag.id || link.to === drag.id)) {
        points = points.map(point => ({ ...point }));
        const dx = drag.origin.x + drag.dx - blocks[drag.id].x, dy = drag.origin.y + drag.dy - blocks[drag.id].y;
        if (link.from === drag.id) {
          const start = { x: points[0].x + dx, y: points[0].y + dy };
          points = [start, { x: start.x, y: points[0].y + 18 }, { x: points[0].x, y: points[0].y + 18 }, ...points];
        }
        if (link.to === drag.id) {
          const end = points.at(-1), target = { x: end.x + dx, y: end.y + dy };
          points = [...points, { x: end.x, y: target.y - 18 }, { x: target.x, y: target.y - 18 }, target];
        }
      }
      const path = roundedPath(points);
      if (view.edge.getAttribute("d") !== path) view.edge.setAttribute("d", path);
      view.points = undefined; styleEdge(view, link);
      for (const gap of view.gaps ?? []) gap.remove(); view.gaps = []; view.gapSignature = undefined;
    }
    // Label placements stay still until drop; only path geometry is updated live.
    if (raiseLabels) for (const view of drawnEdges.values()) { if (view.rect) linkLayer.append(view.rect); if (view.text) linkLayer.append(view.text); }
  }
  function removeMissingEdges(routes) {
    const active = new Set(routes.map(link => `${link.from}/${link.index}`));
    for (const [key, view] of drawnEdges) if (!active.has(key)) { view.edge.remove(); view.text?.remove(); view.rect?.remove(); for (const gap of view.gaps ?? []) gap.remove(); drawnEdges.delete(key); }
  }
  function drawResolvedLinks() {
    const layer = linkLayer, geometryChanged = drawnPathsSignature !== pathsSignature;
    if (!layer || !cachedLinks) return;
    ensureMarkers();
    const routed = cachedLinks;
    removeMissingEdges(routed);
    for (const { points, lines, label, ...link } of routed) {
      const key = `${link.from}/${link.index}`;
      let view = drawnEdges.get(key);
      if (!view) {
        const edge = svg("path", { d: roundedPath(points), "marker-end": "url(#edge-arrow)" });
        edge.append(svg("title", {}, link.labelText)); layer.append(edge);
        view = { edge }; drawnEdges.set(key, view);
      }
      if (view.points !== points) { view.edge.setAttribute("d", roundedPath(points)); view.points = points; }
      const gaps = link.gaps ?? [];
      const gapSignature = JSON.stringify(gaps);
      if (view.gapSignature !== gapSignature) {
        for (const gap of view.gaps ?? []) gap.remove();
        view.gaps = gaps.map(gap => svg("path", { d: roundedPath(gap), class: "crossing-gap" }));
        for (const gap of view.gaps) layer.append(gap);
        layer.append(view.edge);
        view.gapSignature = gapSignature;
      }
      const edgeClass = styleEdge(view, link);
      if (view.label !== label) {
        view.text?.remove(); view.rect?.remove(); view.rect = null;
        view.edge.children[0].textContent = link.labelText;
        if (label.inline) { view.rect = svg("rect", { x: label.x, y: label.y, width: label.width, height: label.height, class: "link-label-bg" }); layer.append(view.rect); }
        const text = svg("text", { x: label.textX, y: label.textY, class: label.inline ? "link-label-inline" : "link-label-side" });
        for (const [index, line] of lines.entries()) text.append(svg("tspan", { x: label.textX, dy: index ? 16 : 0 }, line));
        layer.append(text); view.text = text; view.label = label;
      }
      const textClass = `${label.inline ? "link-label-inline" : "link-label-side"}${edgeClass ? " selected-link" : ""}`;
      if (view.text.getAttribute("class") !== textClass) view.text.setAttribute("class", textClass);
    }
    // Keep labels above every wire, including when only one label changed.
    if (geometryChanged) {
      for (const link of routed) {
        const view = drawnEdges.get(`${link.from}/${link.index}`);
        for (const gap of view.gaps) layer.append(gap);
        layer.append(view.edge);
      }
      for (const view of drawnEdges.values()) { if (view.rect) layer.append(view.rect); layer.append(view.text); }
    }
    drawnPathsSignature = pathsSignature;
    drawPending(layer);
  }
  function drawPending(layer) {
    if (connection) {
      const source = sourcePoint(connection.id, connection.index), target = connection.point;
      const y = source.y + 14, bend = Math.max(45, Math.abs(target.y - y) / 2);
      if (!pendingPath) { pendingPath = svg("path", { class: "pending-link", "marker-end": "url(#edge-arrow)" }); layer.append(pendingPath); }
      pendingPath.setAttribute("d", `M ${source.x} ${y} C ${source.x} ${y + bend}, ${target.x} ${target.y - bend}, ${target.x} ${target.y}`);
    } else { pendingPath?.remove(); pendingPath = null; }
  }

  function size() {
    const transform = `translate(${camera.x}px, ${camera.y}px) scale(${zoom})`;
    if (world.style.transform !== transform) world.style.transform = transform;
    // The grid is infinite; its dots follow the same camera as blocks and ports.
    const grid = GRID_SIZE * zoom;
    const gridSize = `${grid}px ${grid}px`, gridPosition = `${camera.x - grid / 2}px ${camera.y - grid / 2}px`;
    if (viewport.style.backgroundSize !== gridSize) viewport.style.backgroundSize = gridSize;
    if (viewport.style.backgroundPosition !== gridPosition) viewport.style.backgroundPosition = gridPosition;
    const label = `${Math.round(zoom * 100)} %`;
    if (zoomLabel.textContent !== label) zoomLabel.textContent = label;
  }
  function zoomAt(value, x, y) {
    const next = Math.max(0.15, Math.min(3, Math.round(value * 100000) / 100000));
    camera = { x: x - (x - camera.x) * next / zoom, y: y - (y - camera.y) * next / zoom };
    zoom = next;
    size();
  }
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    if (drag || connection) return;
    const bounds = viewport.getBoundingClientRect();
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) zoomAt(zoom * Math.exp(-event.deltaY * factor * 0.002), event.clientX - bounds.left, event.clientY - bounds.top);
    else {
      camera.x -= (event.shiftKey ? event.deltaY : event.deltaX) * factor;
      camera.y -= (event.shiftKey ? 0 : event.deltaY) * factor;
      size();
    }
  }, { passive: false });

  viewport.addEventListener("pointerdown", event => {
    if (connection || event.button !== 0 || event.target.closest(".graph-node") || event.target.closest(".connection-port")) return;
    event.preventDefault();
    pan = { x: event.clientX, y: event.clientY, camera: { ...camera } };
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove", event => {
    if (connection) {
      connection.clientPoint = { x: event.clientX, y: event.clientY };
      if (pendingFrame === undefined) pendingFrame = requestAnimationFrame(() => {
        pendingFrame = undefined;
        if (!connection) return;
        const bounds = viewport.getBoundingClientRect(), point = connection.clientPoint;
        connection.point = { x: (point.x - bounds.left - camera.x) / zoom, y: (point.y - bounds.top - camera.y) / zoom };
        drawPending(linkLayer);
      });
      return;
    }
    if (pan) {
      camera.x = pan.camera.x + event.clientX - pan.x;
      camera.y = pan.camera.y + event.clientY - pan.y;
      size();
    }
    if (!drag) return;
    updateDrag(event);
    if (dragFrame === undefined) dragFrame = requestAnimationFrame(paintDrag);
  });
  function updateDrag(event) {
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    drag.dx = (event.clientX - drag.x) / zoom; drag.dy = (event.clientY - drag.y) / zoom;
    if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) > 3) drag.moved = true;
  }
  function paintDrag() {
    dragFrame = undefined;
    if (!drag?.moved) return;
    const transform = `translate(${drag.dx}px, ${drag.dy}px)`;
    for (const element of [drag.button, ...ports.get(drag.id).outputs]) element.style.transform = transform;
    if (liveBlocks) drawPreview(incidentRoutes.get(drag.id) ?? [], liveBlocks, false);
    if (!baseBlocks) return;
    const blocks = { ...baseBlocks, [drag.id]: { ...baseBlocks[drag.id], x: drag.origin.x + drag.dx, y: drag.origin.y + drag.dy } };
    const signature = `${baseVersion}/drag/${drag.id}/${drag.dx}/${drag.dy}`;
    if (requestedPaths !== signature) requestRoutes(blocks, signature, true);
  }
  function clearDrag() {
    if (dragFrame !== undefined) cancelAnimationFrame(dragFrame);
    dragFrame = undefined;
    for (const element of [drag.button, ...ports.get(drag.id).outputs]) { element.style.transform = ""; element.style.willChange = ""; }
    drag = null;
  }
  function cancelDrag() {
    if (!drag) return false;
    clearDrag(); positionPorts(); drawLinks(true);
    return true;
  }
  function release(event) {
    pan = null;
    if (connection) {
      const targetId = event.type === "pointercancel" || event.type === "lostpointercapture" ? null : targetAt(event);
      if (targetId) completeConnection(targetId); else cancelConnection();
      return;
    }
    if (!drag) return;
    updateDrag(event);
    const { moved, id, origin, button } = drag;
    const point = snapPosition({ x: origin.x + drag.dx, y: origin.y + drag.dy });
    clearDrag();
    if (event.type === "pointercancel" || event.type === "lostpointercapture") { positionPorts(); drawLinks(true); }
    else if (moved && (point.x !== origin.x || point.y !== origin.y)) {
      positions[id] = point; button.style.left = `${point.x}px`; button.style.top = `${point.y}px`;
      positionPorts(); onMove(id, point); drawLinks(true);
    } else onSelect(id);
  }
  viewport.addEventListener("pointerup", release);
  viewport.addEventListener("pointercancel", release);
  viewport.addEventListener("lostpointercapture", release);

  return {
    cancelConnection,
    cancelDrag,
    cancelLayout,
    resetRouting() { routingContext++; baseSignature = undefined; },
    cancelBackground() { labelTask.cancel(); pendingLabels = undefined; },
    isInteracting: () => Boolean(drag || pan || connection),
    showPeers(users) { if (JSON.stringify(users) !== JSON.stringify(peers)) { peers = users; peersDirty = true; } showPeers(); },
    place(node, nearId) {
      const bounds = { x: -camera.x / zoom, y: -camera.y / zoom, width: viewport.clientWidth / zoom, height: viewport.clientHeight / zoom };
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const blocks = Object.entries(positions).map(([id, point]) => ({ ...point, ...dimensions[id] }));
      if (nearId && positions[nearId]) {
        const source = positions[nearId], size = dimensions[nearId], next = nodeDimensions(node);
        const point = snapPosition({ x: source.x + (size.width - next.width) / 2, y: source.y + size.height + 110 });
        if (point.x >= bounds.x && point.y >= bounds.y && point.x + next.width <= bounds.x + bounds.width && point.y + next.height <= bounds.y + bounds.height && blocks.every(block => point.x + next.width + 22 <= block.x || point.x >= block.x + block.width + 22 || point.y + next.height + 22 <= block.y || point.y >= block.y + block.height + 22)) return point;
      }
      return findPlacement(nodeDimensions(node), center, bounds, blocks);
    },
    render(story, saved, selectedId, { background = false } = {}) {
      if (story !== data) cancelLayout();
      if (!background) { labelTask.cancel(); pendingLabels = undefined; }
      deferLinks = background;
      cancelConnection(); if (drag) clearDrag(); pan = null;
      if (world.dataset.connecting !== "false") world.dataset.connecting = "false";
      data = story; selected = selectedId;
      const edges = links(data), outgoing = new Map(data.nodes.map(node => [node.id, []]));
      for (const edge of edges) outgoing.get(edge.from).push(edge);
      const ids = new Set(story.nodes.map(node => node.id));
      for (const [id, view] of nodeViews) if (!ids.has(id)) {
        nodeObserver?.unobserve(view.button); view.button.remove();
        for (const port of ports.get(id).outputs) port.remove();
        nodeViews.delete(id); nodeElements.delete(id); ports.delete(id); delete dimensions[id];
      }
      positions = layoutGraph(story, saved, dimensions);
      if (!linkLayer) { linkLayer = svg("svg", { width: "100%", height: "100%", class: "graph-links", "aria-hidden": "true" }); world.append(linkLayer); }
      const toMeasure = [];
      for (const node of story.nodes) {
        let view = nodeViews.get(node.id);
        if (!view) {
          const button = document.createElement("button"); button.className = "graph-node"; button.dataset.nodeId = node.id;
          const header = document.createElement("span"); header.className = "node-header";
          const title = document.createElement("strong");
          const id = document.createElement("span"); id.className = "node-id"; id.textContent = node.id; id.title = node.id;
          header.append(title, id);
          const preview = document.createElement("span"); preview.className = "node-preview";
          button.append(header, preview);
          button.addEventListener("click", event => {
            // Pekerklikk håndteres ved pointerup fordi viewporten fanger pekeren.
            if (event.detail === 0) {
              if (connection) completeConnection(node.id); else onSelect(node.id);
            }
          });
          button.addEventListener("pointerdown", event => {
            if (connection || event.button !== 0) return;
            drag = { id: node.id, button, x: event.clientX, y: event.clientY, origin: { ...positions[node.id] }, dx: 0, dy: 0, moved: false };
            for (const element of [button, ...ports.get(node.id).outputs]) element.style.willChange = "transform";
            viewport.setPointerCapture(event.pointerId);
          });
          world.append(button);
          view = { button, title, preview }; nodeViews.set(node.id, view); peersDirty = true;
          nodeElements.set(node.id, button); nodeObserver?.observe(button);
          ports.set(node.id, { outputs: [] });
        }
        const { button, title, preview } = view, point = positions[node.id];
        const className = `graph-node ${node.type}${node.id === selected ? " selected" : ""}${view.hasPeers ? " has-peer" : ""}`;
        if (button.className !== className) button.className = className;
        const pressed = String(node.id === selected);
        if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
        const description = `${node.title}, ${labels[node.type]}${node.id === story.start ? ", startblokk" : ""}`;
        if (button.getAttribute("aria-label") !== description) button.setAttribute("aria-label", description);
        if (button.style.left !== `${point.x}px`) button.style.left = `${point.x}px`;
        if (button.style.top !== `${point.y}px`) button.style.top = `${point.y}px`;
        const text = previewText(node), nextTitle = node.title || "Uten tittel";
        if (title.textContent !== nextTitle || preview.textContent !== text || !dimensions[node.id]) {
          if (title.textContent !== nextTitle) { title.textContent = nextTitle; title.title = nextTitle; }
          if (preview.textContent !== text) { preview.textContent = text; preview.title = text; }
          preview.style.width = `${nodeDimensions(node).width - 34}px`;
          toMeasure.push(node);
        }
        const outputs = ports.get(node.id).outputs, edges = outgoing.get(node.id);
        while (outputs.length > edges.length) outputs.pop().remove();
        for (const link of edges) {
          let port = outputs[link.index];
          if (!port) {
            port = document.createElement("button");
            port.className = "connection-port connection-output";
            port.dataset.nodeId = node.id; port.dataset.index = String(link.index);
            port.setAttribute("aria-pressed", "false");
            port.addEventListener("pointerdown", event => {
              if (event.button !== 0) return;
              event.preventDefault();
              beginConnection(node.id, link.index, port);
              viewport.setPointerCapture(event.pointerId);
            });
            port.addEventListener("click", event => {
              if (event.detail === 0) beginConnection(node.id, link.index, port);
            });
            outputs.push(port); world.append(port);
          }
          const portClass = `connection-port connection-output${node.id === selected ? " selected-output" : ""}`;
          if (port.className !== portClass) port.className = portClass;
          if (port.textContent !== link.port) port.textContent = link.port;
          const tip = `Dra for å koble «${link.label}» fra «${node.title}»`;
          if (port.title !== tip) { port.title = tip; port.setAttribute("aria-label", tip); }
        }
      }
      // All content writes precede dimension reads; don't alternate layout
      // invalidation and measurement for every block in the graph.
      for (const node of toMeasure) {
        const button = nodeElements.get(node.id), fallback = nodeDimensions(node);
        dimensions[node.id] = { width: button.offsetWidth || fallback.width, height: button.offsetHeight || fallback.height };
      }
      positionPorts(); drawLinks(background); size(); showPeers();
    },
    center(id = selected) {
      const point = positions && Object.hasOwn(positions, id) ? positions[id] : null;
      if (!point) return;
      const bounds = dimensions[id];
      camera = { x: viewport.clientWidth / 2 - (point.x + bounds.width / 2) * zoom, y: viewport.clientHeight / 2 - (point.y + bounds.height / 2) * zoom };
      size();
    },
    zoom(delta) {
      zoomAt(zoom + delta, viewport.clientWidth / 2, viewport.clientHeight / 2);
    },
    layout() {
      cancelLayout();
      const shape = layoutShape(), original = JSON.stringify(positions);
      // Only fields needed by layout/routing cross the worker boundary.
      const payload = { start: data.start, nodes: data.nodes.map(node => ({ id: node.id })), edges: links(data), dimensions };
      return new Promise((resolve, reject) => {
        finishLayout = resolve;
        layoutWorker.run("layout", payload, result => {
          finishLayout = undefined;
          if (shape !== layoutShape() || original !== JSON.stringify(positions)) { resolve(null); return; }
          resolve(structuredClone(result.positions));
        }, error => { finishLayout = undefined; reject(error); });
      });
    },
  };
}
