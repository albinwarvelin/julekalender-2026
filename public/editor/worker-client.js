import { createGraphJobs } from "./graph-jobs.js";

// Routing keeps its incremental WASM state: one active and one latest waiting
// request. Layout jobs can instead be interrupted by terminating their worker.
export function createGraphWorker({ WorkerClass = globalThis.Worker, coalesce = false, timeoutMs = 30000 } = {}) {
  let worker, generation = 0, sequence = 0, active, queued, fallback, timer;
  function cancel() {
    clearTimeout(timer); timer = undefined;
    generation++;
    queued = undefined;
    if (active) { worker?.terminate(); worker = undefined; active = undefined; }
    fallback?.dispose(); fallback = undefined;
  }
  function dispatch(request) {
    if (!WorkerClass) {
      try { fallback ??= createGraphJobs(); request.complete(fallback.run(request.type, request.payload)); }
      catch (error) { request.failed(error); }
      return;
    }
    const ticket = generation;
    try {
      worker ??= new WorkerClass(new URL("./graph-worker.js", import.meta.url), { type: "module" });
      active = request;
      const fail = error => {
        if (ticket !== generation || active !== request) return;
        clearTimeout(timer); timer = undefined;
        active = undefined; worker.terminate(); worker = undefined;
        request.failed(error);
        if (queued) { const next = queued; queued = undefined; dispatch(next); }
      };
      worker.onmessage = ({ data }) => {
        if (ticket !== generation || active?.id !== data.id) return;
        clearTimeout(timer); timer = undefined;
        const current = active; active = undefined;
        if (queued) { const next = queued; queued = undefined; dispatch(next); }
        try { if (data.error) current.failed(new Error(data.error)); else current.complete(data.result); }
        catch (error) { current.failed(error); }
      };
      worker.onerror = event => {
        fail(new Error(event.message || "Kunne ikke laste linjeruteren. Last opp hele editor-mappen, inkludert vendor/libavoid/, og last siden på nytt."));
      };
      worker.onmessageerror = () => fail(new Error("Nettleseren kunne ikke lese svaret fra linjeruteren. Last siden på nytt, eller prøv et privat vindu."));
      timer = setTimeout(() => fail(new Error(`Linjeruteren svarte ikke innen ${timeoutMs / 1000} sekunder. Last siden på nytt, eller prøv et privat vindu. Hvis problemet fortsetter, prøv en annen nettleser.`)), timeoutMs);
      worker.postMessage({ id: request.id, type: request.type, payload: request.payload });
    } catch (error) { clearTimeout(timer); timer = undefined; active = undefined; worker?.terminate(); worker = undefined; request.failed(error); }
  }
  return {
    cancel,
    dispose() { cancel(); worker?.terminate(); worker = undefined; },
    run(type, payload, complete, failed = error => { throw error; }) {
      if (!coalesce) cancel();
      const request = { id: ++sequence, type, payload, complete, failed };
      if (active) queued = request; else dispatch(request);
    },
  };
}
