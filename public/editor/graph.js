import { layoutGraph, links } from "./model.js";

const SVG = "http://www.w3.org/2000/svg";
const labels = { scene: "Hendelse", check: "Betingelse", end: "Slutt" };
function svg(tag, attributes = {}, text = "") {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.textContent = text;
  return node;
}

export function createGraph({ viewport, canvas, world, zoomLabel, onSelect, onMove }) {
  let zoom = 1;
  let data;
  let positions;
  let selected;
  let drag;
  let pan;

  function drawLinks() {
    const layer = world.querySelector("svg");
    layer.replaceChildren();
    const defs = svg("defs");
    const marker = svg("marker", { id: "edge-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
    marker.append(svg("polygon", { points: "0,0 10,5 0,10" })); defs.append(marker); layer.append(defs);
    const pairs = new Map();
    for (const link of links(data)) {
      const from = positions[link.from]; const to = positions[link.to];
      if (!from || !to) continue;
      const key = `${link.from}/${link.to}`;
      const offset = (pairs.get(key) ?? 0) * 22;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
      const x1 = from.x + 216, y1 = from.y + 54 + offset;
      const x2 = to.x - 5, y2 = to.y + 54 + offset;
      const bend = Math.max(45, Math.abs(x2 - x1) / 2);
      const path = link.from === link.to
        ? `M ${x1} ${y1} C ${x1 + 100} ${y1 - 150}, ${from.x - 100} ${y1 - 150}, ${from.x - 5} ${y1}`
        : `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
      const edge = svg("path", { d: path, "marker-end": "url(#edge-arrow)", class: link.from === selected ? "selected-link" : "" });
      edge.append(svg("title", {}, link.label)); layer.append(edge);
      // Vis bare tekst på koblingene fra valgt blokk, så kartet forblir lesbart.
      if (link.from === selected) layer.append(svg("text", {
        x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 8 - offset, "text-anchor": "middle",
      }, link.label.length > 25 ? link.label.slice(0, 24) + "…" : link.label));
    }
  }

  function size() {
    const points = Object.values(positions);
    const width = Math.max(800, ...points.map(point => point.x + 400));
    const height = Math.max(500, ...points.map(point => point.y + 250));
    world.style.width = `${width}px`; world.style.height = `${height}px`;
    world.style.transform = `scale(${zoom})`;
    canvas.style.width = `${width * zoom}px`; canvas.style.height = `${height * zoom}px`;
    zoomLabel.textContent = `${Math.round(zoom * 100)} %`;
  }

  viewport.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.target.closest(".graph-node")) return;
    pan = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove", event => {
    if (pan) {
      viewport.scrollLeft = pan.left - event.clientX + pan.x;
      viewport.scrollTop = pan.top - event.clientY + pan.y;
    }
    if (!drag) return;
    const dx = (event.clientX - drag.x) / zoom, dy = (event.clientY - drag.y) / zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    const point = { x: Math.max(0, drag.origin.x + dx), y: Math.max(0, drag.origin.y + dy) };
    positions[drag.id] = point;
    drag.button.style.left = `${point.x}px`; drag.button.style.top = `${point.y}px`;
    drawLinks(); size();
  });
  function release(event) {
    pan = null;
    if (!drag) return;
    const { moved, id, origin, button } = drag;
    drag = null;
    if (event.type === "pointercancel") {
      positions[id] = origin;
      button.style.left = `${origin.x}px`; button.style.top = `${origin.y}px`;
      drawLinks(); size();
    } else if (moved) onMove(id, positions[id]);
    else onSelect(id);
  }
  viewport.addEventListener("pointerup", release);
  viewport.addEventListener("pointercancel", release);

  return {
    render(story, saved, selectedId) {
      data = story; positions = layoutGraph(story, saved); selected = selectedId;
      world.replaceChildren();
      const layer = svg("svg", { width: "100%", height: "100%", class: "graph-links", "aria-hidden": "true" });
      world.append(layer);
      for (const node of story.nodes) {
        const button = document.createElement("button");
        button.className = `graph-node ${node.type}${node.id === selected ? " selected" : ""}`;
        button.setAttribute("aria-pressed", String(node.id === selected));
        button.setAttribute("aria-label", `${node.title}, ${labels[node.type]}${node.id === story.start ? ", startblokk" : ""}`);
        const point = positions[node.id];
        button.style.left = `${point.x}px`; button.style.top = `${point.y}px`;
        const badge = document.createElement("span"); badge.className = "badge";
        badge.textContent = `${labels[node.type]}${node.id === story.start ? " · Start" : ""}${node.time ? " · " + node.time : ""}`;
        const title = document.createElement("strong"); title.textContent = node.title || "Uten tittel";
        const id = document.createElement("span"); id.className = "node-id"; id.textContent = node.id;
        button.append(badge, title, id);
        button.addEventListener("click", event => {
          // Pekerklikk håndteres ved pointerup fordi viewporten fanger pekeren.
          if (event.detail === 0) onSelect(node.id);
        });
        button.addEventListener("pointerdown", event => {
          if (event.button !== 0) return;
          drag = { id: node.id, button, x: event.clientX, y: event.clientY, origin: { ...positions[node.id] }, moved: false };
          viewport.setPointerCapture(event.pointerId);
        });
        world.append(button);
      }
      drawLinks(); size();
    },
    center(id = selected) {
      const point = positions?.[id];
      if (!point) return;
      viewport.scrollLeft = Math.max(0, (point.x + 108) * zoom - viewport.clientWidth / 2);
      viewport.scrollTop = Math.max(0, (point.y + 54) * zoom - viewport.clientHeight / 2);
    },
    zoom(delta) {
      const x = (viewport.scrollLeft + viewport.clientWidth / 2) / zoom;
      const y = (viewport.scrollTop + viewport.clientHeight / 2) / zoom;
      zoom = Math.max(0.4, Math.min(1.6, Math.round((zoom + delta) * 10) / 10));
      if (!positions) return;
      size();
      viewport.scrollLeft = x * zoom - viewport.clientWidth / 2;
      viewport.scrollTop = y * zoom - viewport.clientHeight / 2;
    },
  };
}
