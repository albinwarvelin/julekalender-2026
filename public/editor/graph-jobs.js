import { arrangeGraph } from "./model.js";
import { crossingGaps, labelConnections } from "./routing.js";
import { createAvoidRouter, loadAvoid } from "./avoid-router.js";

// Browsers load WASM only inside graph-worker.js, never on the UI thread.
const localAvoid = typeof process !== "undefined" && process.versions?.node ? await loadAvoid() : undefined;

export function createGraphJobs(Avoid = localAvoid) {
  if (!Avoid) throw new Error("Linjeruting krever en Web Worker i denne nettleseren.");
  const routing = createAvoidRouter(Avoid);
  let context;
  return {
    dispose: () => routing.dispose(),
    run(type, payload) {
      if (type === "layout") return arrangeGraph({ start: payload.start, nodes: payload.nodes }, payload.dimensions, payload.edges, (edges, blocks) => {
        const candidate = createAvoidRouter(Avoid);
        try { return labelConnections(candidate.route(edges, blocks).routes, blocks); }
        finally { candidate.dispose(); }
      });
      if (type !== "route") throw new Error("Ukjent grafoppgave.");
      const { routes, stats } = routing.route(payload.edges, payload.blocks, { reset: payload.reset || context !== payload.context });
      context = payload.context;
      const drawn = [];
      const result = routes.map(edge => {
        const gaps = payload.preview ? [] : crossingGaps(edge.points, drawn); drawn.push(edge.points);
        return { ...edge, gaps };
      });
      return { routes: result, stats };
    },
  };
}

export function runGraphJob(type, payload) {
  const jobs = createGraphJobs();
  try { return jobs.run(type, payload); } finally { jobs.dispose(); }
}
