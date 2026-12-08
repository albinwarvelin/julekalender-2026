import { arrangeGraph, GRID_SIZE, layoutGraph, links, nodeDimensions, snapPosition } from "./model.js";
import { crossingGaps, routeConnections, roundedPath } from "./routing.js";
import { formatNumber } from "../js/numbers.js";
export { wrapLabel } from "./routing.js";

const SVG = "http://www.w3.org/2000/svg";
const labels = { scene: "Hendelse", check: "Betingelse", random: "Tilfeldighet", end: "Slutt", start: "Start", input: "Inndata" };
function svg(tag, attributes = {}, text = "") {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.textContent = text;
  return node;
}

export function createGraph({ viewport, world, zoomLabel, onSelect, onMove, onConnect }) {
  let zoom = 1;
  let camera = { x: 0, y: 0 };
  let data;
  let positions;
  let selected;
  let drag;
  let pan;
  let connection = null;
  const ports = new Map();
  const nodeElements = new Map();
  let dimensions = {};
  let plannedLayout, planSignature;
  function automaticPlan() {
    const signature = JSON.stringify([links(data), dimensions]);
    if (signature !== planSignature) { plannedLayout = arrangeGraph(data, dimensions); planSignature = signature; }
    return plannedLayout;
  }
  const nodeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
    let changed = false;
    for (const { target } of entries) {
      const id = target.dataset.nodeId;
      if (nodeElements.get(id) !== target || !target.offsetWidth || !target.offsetHeight) continue;
      if (dimensions[id].width !== target.offsetWidth || dimensions[id].height !== target.offsetHeight) {
        dimensions[id] = { width: target.offsetWidth, height: target.offsetHeight }; changed = true;
      }
    }
    if (changed) { positionPorts(); drawLinks(); }
  }) : null;
  let peers = [];
  function showPeers() {
    for (const button of world.children) {
      // The SVG link layer has an SVGAnimatedString as className.
      if (typeof button.className !== "string" || !button.className.split(" ").includes("graph-node")) continue;
      for (const label of [...button.children]) if (label.className === "peer-label") label.remove();
      const users = peers.filter(peer => peer.nodeId === button.dataset.nodeId);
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
        port.style.left = `${source.x - 14}px`; port.style.top = `${source.y - 14}px`;
      });
    }
  }
  function cancelConnection() {
    if (!connection) return false;
    connection.button.setAttribute("aria-pressed", "false");
    connection = null;
    world.dataset.connecting = "false";
    drawLinks();
    return true;
  }
  function beginConnection(id, index, button) {
    cancelConnection(); pan = null; drag = null;
    const point = sourcePoint(id, index);
    connection = { id, index, button, point: { x: point.x, y: point.y + 70 } };
    world.dataset.connecting = "true";
    button.setAttribute("aria-pressed", "true");
    drawLinks();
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

  function drawLinks() {
    const layer = world.querySelector("svg");
    layer.replaceChildren();
    const defs = svg("defs");
    const marker = svg("marker", { id: "edge-arrow", viewBox: "0 0 10 10", refX: 10, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
    marker.append(svg("polygon", { points: "0,0 10,5 0,10" })); defs.append(marker); layer.append(defs);
    const blocks = Object.fromEntries(data.nodes.map(node => [node.id, { ...positions[node.id], ...dimensions[node.id] }]));
    const plan = automaticPlan();
    const arranged = data.nodes.every(node => positions[node.id].x === plan.positions[node.id].x && positions[node.id].y === plan.positions[node.id].y);
    const measured = new Map();
    function measure(line) {
      if (!measured.has(line)) {
        const probe = svg("text", {}, line); layer.append(probe);
        measured.set(line, probe.getComputedTextLength?.() || line.length * 7.5); probe.remove();
      }
      return measured.get(line);
    }
    const routed = routeConnections(links(data), blocks, arranged ? plan.corridors : {}, measure), annotations = [];
    const drawn = [];
    for (const { points, lines, label, ...link } of routed) {
      for (const gap of crossingGaps(points, drawn)) layer.append(svg("path", { d: roundedPath(gap), class: "crossing-gap" }));
      const edge = svg("path", { d: roundedPath(points), "marker-end": "url(#edge-arrow)", class: link.from === selected ? "selected-link" : "" });
      edge.append(svg("title", {}, link.label)); layer.append(edge);
      drawn.push(points);
      {
        if (label.inline) annotations.push(svg("rect", { x: label.x, y: label.y, width: label.width, height: label.height, class: "link-label-bg" }));
        const text = svg("text", { x: label.textX, y: label.textY, class: label.inline ? "link-label-inline" : "link-label-side" });
        for (const [index, line] of lines.entries()) text.append(svg("tspan", { x: label.textX, dy: index ? 16 : 0 }, line));
        annotations.push(text);
      }
    }
    layer.append(...annotations);
    if (connection) {
      const source = sourcePoint(connection.id, connection.index), target = connection.point;
      const y = source.y + 14, bend = Math.max(45, Math.abs(target.y - y) / 2);
      layer.append(svg("path", { class: "pending-link", "marker-end": "url(#edge-arrow)",
        d: `M ${source.x} ${y} C ${source.x} ${y + bend}, ${target.x} ${target.y - bend}, ${target.x} ${target.y}` }));
    }
  }

  function size() {
    world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${zoom})`;
    // The grid is infinite; its dots follow the same camera as blocks and ports.
    const grid = GRID_SIZE * zoom;
    viewport.style.backgroundSize = `${grid}px ${grid}px`;
    viewport.style.backgroundPosition = `${camera.x - grid / 2}px ${camera.y - grid / 2}px`;
    zoomLabel.textContent = `${Math.round(zoom * 100)} %`;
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
      const bounds = viewport.getBoundingClientRect();
      connection.point = { x: (event.clientX - bounds.left - camera.x) / zoom, y: (event.clientY - bounds.top - camera.y) / zoom };
      drawLinks();
      return;
    }
    if (pan) {
      camera.x = pan.camera.x + event.clientX - pan.x;
      camera.y = pan.camera.y + event.clientY - pan.y;
      size();
    }
    if (!drag) return;
    const dx = (event.clientX - drag.x) / zoom, dy = (event.clientY - drag.y) / zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    const point = snapPosition({ x: drag.origin.x + dx, y: drag.origin.y + dy });
    positions[drag.id] = point;
    drag.button.style.left = `${point.x}px`; drag.button.style.top = `${point.y}px`;
    positionPorts(); drawLinks(); size();
  });
  function release(event) {
    pan = null;
    if (connection) {
      const targetId = event.type === "pointercancel" ? null : targetAt(event);
      if (targetId) completeConnection(targetId); else cancelConnection();
      return;
    }
    if (!drag) return;
    const { moved, id, origin, button } = drag;
    drag = null;
    if (event.type === "pointercancel") {
      positions[id] = origin;
      button.style.left = `${origin.x}px`; button.style.top = `${origin.y}px`;
      positionPorts(); drawLinks(); size();
    } else if (moved) onMove(id, positions[id]);
    else onSelect(id);
  }
  viewport.addEventListener("pointerup", release);
  viewport.addEventListener("pointercancel", release);

  return {
    cancelConnection,
    isInteracting: () => Boolean(drag || pan || connection),
    showPeers(users) { peers = users; showPeers(); },
    render(story, saved, selectedId) {
      connection = null; pan = null; drag = null;
      world.dataset.connecting = "false";
      data = story; positions = layoutGraph(story, saved); selected = selectedId; dimensions = {};
      for (const button of nodeElements.values()) nodeObserver?.unobserve(button);
      nodeElements.clear();
      ports.clear();
      world.replaceChildren();
      const layer = svg("svg", { width: "100%", height: "100%", class: "graph-links", "aria-hidden": "true" });
      world.append(layer);
      for (const node of story.nodes) {
        const button = document.createElement("button");
        button.className = `graph-node ${node.type}${node.id === selected ? " selected" : ""}`;
        button.dataset.nodeId = node.id;
        button.setAttribute("aria-pressed", String(node.id === selected));
        button.setAttribute("aria-label", `${node.title}, ${labels[node.type]}${node.id === story.start ? ", startblokk" : ""}`);
        const point = positions[node.id];
        button.style.left = `${point.x}px`; button.style.top = `${point.y}px`;
        const header = document.createElement("span"); header.className = "node-header";
        const title = document.createElement("strong"); title.textContent = node.title || "Uten tittel";
        title.title = title.textContent;
        const id = document.createElement("span"); id.className = "node-id"; id.textContent = node.id;
        id.title = node.id;
        header.append(title, id);
        const preview = document.createElement("span"); preview.className = "node-preview";
        preview.textContent = node.type === "random" ? `Lykkes ${formatNumber(node.probability)} % · Mislykkes ${formatNumber(100 - node.probability)} %` : node.text ?? `Betingelse med ${node.cases?.length ?? 0} utfall og Ellers.`;
        preview.title = preview.textContent;
        preview.style.width = `${nodeDimensions(node).width - 34}px`;
        button.append(header, preview);
        button.addEventListener("click", event => {
          // Pekerklikk håndteres ved pointerup fordi viewporten fanger pekeren.
          if (event.detail === 0) {
            if (connection) completeConnection(node.id); else onSelect(node.id);
          }
        });
        button.addEventListener("pointerdown", event => {
          if (connection || event.button !== 0) return;
          drag = { id: node.id, button, x: event.clientX, y: event.clientY, origin: { ...positions[node.id] }, moved: false };
          viewport.setPointerCapture(event.pointerId);
        });
        world.append(button);
        const fallback = nodeDimensions(node);
        dimensions[node.id] = { width: button.offsetWidth || fallback.width, height: button.offsetHeight || fallback.height };
        nodeElements.set(node.id, button); nodeObserver?.observe(button);
        const outputs = [];
        for (const link of links(data).filter(item => item.from === node.id)) {
          const port = document.createElement("button");
          port.className = "connection-port connection-output";
          port.dataset.nodeId = node.id; port.dataset.index = String(link.index);
          port.textContent = link.port;
          port.title = `Dra for å koble «${link.label}» fra «${node.title}»`;
          port.setAttribute("aria-label", port.title); port.setAttribute("aria-pressed", "false");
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
        ports.set(node.id, { outputs });
      }
      positions = layoutGraph(story, saved, dimensions);
      for (const button of world.children) if (typeof button.className === "string" && button.className.split(" ").includes("graph-node")) {
        const point = positions[button.dataset.nodeId]; button.style.left = `${point.x}px`; button.style.top = `${point.y}px`;
      }
      positionPorts(); drawLinks(); size(); showPeers();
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
    layout: () => structuredClone(automaticPlan().positions),
  };
}
