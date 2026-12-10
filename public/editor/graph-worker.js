import { createGraphJobs } from "./graph-jobs.js";
import { loadAvoid } from "./avoid-router.js";

const ready = loadAvoid().then(createGraphJobs);
let chain = Promise.resolve();
self.onmessage = ({ data: { id, type, payload } }) => {
  chain = chain.then(async () => {
    try { self.postMessage({ id, result: (await ready).run(type, payload) }); }
    catch (error) { self.postMessage({ id, error: error.message }); }
  });
};
