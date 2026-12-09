// Cooperative background work: every iterator step must itself be small.
// A new run cancels the previous generation, including its completion callback.
function scheduleBackground(callback, delay = 0) {
  if (!delay && globalThis.scheduler?.postTask) {
    const controller = new AbortController();
    void globalThis.scheduler.postTask(callback, { priority: "background", signal: controller.signal })
      .catch(error => { if (error.name !== "AbortError") setTimeout(() => { throw error; }, 0); });
    return () => controller.abort();
  }
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
}

export function createBackgroundTask({ canRun = () => true, budget = 4, now = () => performance.now(), schedule = scheduleBackground } = {}) {
  let generation = 0, cancelScheduled;
  function cancel() {
    generation++;
    cancelScheduled?.(); cancelScheduled = undefined;
  }
  return {
    cancel,
    start(iterator, complete, failed = error => { throw error; }) {
      cancel();
      const ticket = generation;
      function step() {
        if (ticket !== generation) return;
        cancelScheduled = undefined;
        if (!canRun()) { cancelScheduled = schedule(step, 16); return; }
        try {
          const start = now();
          let result;
          do {
            result = iterator.next();
            if (ticket !== generation) return;
            if (result.done) { complete(result.value); return; }
          } while (now() - start < budget);
          cancelScheduled = schedule(step);
        } catch (error) { failed(error); }
      }
      cancelScheduled = schedule(step);
    },
  };
}
