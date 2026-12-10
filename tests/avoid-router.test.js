import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { Worker } from "node:worker_threads";
import { createAvoidRouter, loadAvoid, connectionGeometry } from "../public/editor/avoid-router.js";

const Avoid = await loadAvoid();
const block = (x, y) => ({ x, y, width: 216, height: 108 });

test("distribusjonen inneholder versjonslåst og uendret nettleser-JS, WASM og lisens", () => {
  const version = JSON.parse(readFileSync(new URL("../node_modules/libavoid-js/package.json", import.meta.url))).version;
  assert.equal(version, "0.5.0");
  for (const [source, target] of [["dist/index.js", "index.js"], ["dist/libavoid.wasm", "libavoid.wasm"], ["LICENSE", "LICENSE"]]) {
    const hash = url => createHash("sha256").update(readFileSync(url)).digest("hex");
    assert.equal(hash(new URL(`../node_modules/libavoid-js/${source}`, import.meta.url)), hash(new URL(`../public/editor/vendor/libavoid/${target}`, import.meta.url)));
  }
});

test("nettleserdistribusjonen laster WASM over HTTP fra en undermappe og kan rute", async t => {
  const wasm = readFileSync(new URL("../public/editor/vendor/libavoid/libavoid.wasm", import.meta.url)), requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url); response.writeHead(200, { "Content-Type": "application/wasm" }); response.end(wasm);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = new URL("../public/editor/vendor/libavoid/index.js", import.meta.url).href;
  const adapter = new URL("../public/editor/avoid-router.js", import.meta.url).href;
  const wasmUrl = `http://127.0.0.1:${server.address().port}/o-dag/editor/vendor/libavoid/libavoid.wasm`;
  const worker = new Worker(`
    import { parentPort } from "node:worker_threads";
    globalThis.WorkerGlobalScope = class {};
    globalThis.self = { location: { href: ${JSON.stringify(url)} } };
    const { AvoidLib } = await import(${JSON.stringify(url)});
    await AvoidLib.load(${JSON.stringify(wasmUrl)});
    const { createAvoidRouter } = await import(${JSON.stringify(adapter)});
    const router = createAvoidRouter(AvoidLib.getInstance());
    try { parentPort.postMessage(router.route([{ from: "a", to: "b", index: 0 }], { a: { x: 0, y: 0, width: 216, height: 108 }, b: { x: 0, y: 264, width: 216, height: 108 } })); }
    finally { router.dispose(); }
  `, { eval: true });
  t.after(() => worker.terminate());
  const result = await new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); });
  assert.deepEqual(requests, ["/o-dag/editor/vendor/libavoid/libavoid.wasm"]);
  assert.equal(result.routes[0].invalid, false);
  assert.deepEqual(result.routes[0].points, [{ x: 108, y: 122 }, { x: 108, y: 264 }]);
});

test("selvkoblinger, parallelle valg, hull i valglisten og endret topologi har riktige porter", () => {
  const router = createAvoidRouter(Avoid);
  try {
    const blocks = { a: block(0, 0), b: block(400, 264) };
    let edges = [{ from: "a", to: "b", index: 0 }, { from: "a", to: "", index: 1 }, { from: "a", to: "b", index: 2 }, { from: "b", to: "b", index: 0 }];
    for (let round = 0; round < 3; round++) {
      const { routes } = router.route(edges, blocks), endpoints = connectionGeometry(edges, blocks);
      assert.equal(routes.length, edges.filter(edge => edge.to).length);
      for (const [index, route] of routes.entries()) {
        assert.equal(route.invalid, false);
        assert.deepEqual(route.points[0], endpoints[index].source);
        assert.deepEqual(route.points.at(-1), endpoints[index].target);
        for (let i = 1; i < route.points.length; i++) assert.ok(route.points[i].x === route.points[i - 1].x || route.points[i].y === route.points[i - 1].y);
      }
      edges = edges.slice(1).map((edge, index) => ({ ...edge, index: edge.from === "a" ? index : 0 }));
    }
  } finally { router.dispose(); }
});

test("en sperret forbindelse markeres uten å hindre neste gyldige flytting", () => {
  const router = createAvoidRouter(Avoid);
  try {
    const edges = [{ from: "a", to: "b", index: 0 }];
    const blocked = { a: block(0, 0), cover: block(0, 80), b: block(0, 440) };
    const failed = router.route(edges, blocked);
    assert.equal(failed.routes[0].invalid, true);
    const restored = router.route(edges, { ...blocked, cover: block(440, 80) });
    assert.equal(restored.routes[0].invalid, false);
    assert.deepEqual(restored.routes[0].points, [{ x: 108, y: 122 }, { x: 108, y: 440 }]);
  } finally { router.dispose(); }
});
