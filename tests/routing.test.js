import test from "node:test";
import assert from "node:assert/strict";
import { createLinkRouter, crossingGaps, labelConnections, linkLabel, placeLinkLabel, routeConnectionPaths, routeConnections, routingScore, roundedPath } from "../public/editor/routing.js";
import { arrangeGraph, links, nodeDimensions } from "../public/editor/model.js";
import { demo } from "./helpers.js";

const block = (x, y) => ({ x, y, width: 216, height: 108 });
test("ny piltekst beholder uendrede plasseringer og finner plass uten å dekke dem", () => {
  const blocks = { a: block(0, 0), b: block(0, 400), c: block(500, 0), d: block(500, 400) };
  const routes = routeConnectionPaths([{ from: "a", to: "b", index: 0, label: "Fortsett" }, { from: "c", to: "d", index: 0, label: "Et annet valg" }], blocks);
  const before = labelConnections(routes, blocks);
  const after = labelConnections(routes.map((edge, index) => index ? edge : { ...edge, label: "En lengre tekst som trenger flere linjer" }), blocks, undefined, before);
  assert.equal(after[1], before[1]); assert.notEqual(after[0].label, before[0].label);
  assert.equal(after[0].points, before[0].points);
  const [a, b] = after.map(edge => edge.label);
  assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
});
const output = (node, fraction = 0.5) => ({ x: node.x + node.width * fraction, y: node.y + node.height + 14 });
const input = node => ({ x: node.x + node.width / 2, y: node.y - 14 });
function outside(points, blocks) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    assert.ok(a.x === b.x || a.y === b.y, "Segmentene skal være vannrette eller loddrette");
    for (const rect of blocks) {
      const crosses = a.x === b.x
        ? rect.x < a.x && a.x < rect.x + rect.width && Math.max(a.y, b.y) > rect.y && Math.min(a.y, b.y) < rect.y + rect.height
        : rect.y < a.y && a.y < rect.y + rect.height && Math.max(a.x, b.x) > rect.x && Math.min(a.x, b.x) < rect.x + rect.width;
      assert.equal(crosses, false, `Pilen krysser blokken ved ${rect.x}, ${rect.y}`);
    }
  }
  // Sample the actual rounded SVG, including quadratic corners. Every control
  // point lies within the safe corridor, but sampling also catches SVG mistakes.
  const commands = roundedPath(points).match(/[MLQ][^MLQ]*/g);
  let current;
  for (const command of commands) {
    const numbers = command.slice(1).trim().split(/\s+/).map(Number);
    const end = { x: numbers.at(-2), y: numbers.at(-1) };
    if (command[0] !== "M") {
      for (let step = 0; step <= 20; step++) {
        const t = step / 20, v = 1 - t;
        const sample = command[0] === "Q"
          ? { x: v * v * current.x + 2 * v * t * numbers[0] + t * t * end.x, y: v * v * current.y + 2 * v * t * numbers[1] + t * t * end.y }
          : { x: current.x + t * (end.x - current.x), y: current.y + t * (end.y - current.y) };
        for (const rect of blocks) assert.equal(sample.x > rect.x && sample.x < rect.x + rect.width && sample.y > rect.y && sample.y < rect.y + rect.height, false, "Avrundet hjørne krysser en blokk");
      }
    }
    current = end;
  }
}
function check(blocks, source = blocks[0], target = blocks.at(-1), fraction) {
  const start = output(source, fraction), end = input(target);
  const points = createLinkRouter(blocks)(start, end);
  assert.deepEqual(points[0], start); assert.deepEqual(points.at(-1), end);
  assert.equal(points[1].x, start.x); assert.ok(points[1].y > start.y);
  assert.equal(points.at(-2).x, end.x); assert.ok(points.at(-2).y < end.y);
  outside(points, blocks);
  assert.doesNotMatch(roundedPath(points), /NaN|Infinity/);
  assert.ok(Number.isFinite(linkLabel(points).x));
  return points;
}

test("en fri kobling går rett ned uten unødvendige svinger", () => {
  const points = check([block(0, 0), block(0, 300)]);
  assert.equal(points.length, 2);
  assert.equal(check([block(0, 0), block(0, 166)]).length, 2, "Korte mellomrom skal ikke gi en kunstig retur oppover");
});

test("lang kobling til beermile går rundt loftet og justeres når loftet flyttes", () => {
  const source = block(0, 0), loft = block(140, 220), target = block(380, 420);
  const route = check([source, loft, target], source, target, 0.75);
  const moved = block(320, 220);
  const rerouted = check([source, moved, target], source, target, 0.75);
  assert.notDeepEqual(route, rerouted);
});

test("en blokk rett mellom start og mål får pilen til å gå på utsiden", () => {
  const blocks = [block(0, 0), block(0, 220), block(0, 440)];
  const points = check(blocks);
  assert.ok(points.some(point => point.x <= -24 || point.x >= 240));
  assert.match(roundedPath(points), /Q/);
});

test("trange mellomrom ved Beermile bruker ledig plass uten reservevei rundt hele grafen", () => {
  const blocks = {
    beer: { x: 918, y: 636, width: 216, height: 108 },
    party: { x: 656, y: 766, width: 216, height: 108 },
    bathA: { x: 282, y: 812, width: 216, height: 108 },
    bathB: { x: 942, y: 790, width: 216, height: 108 },
    loft: { x: 1270, y: 370, width: 216, height: 108 },
  };
  const [route] = routeConnections([{ from: "beer", to: "bathA", index: 0, label: "Fortsett" }], blocks);
  outside(route.points, Object.values(blocks));
  assert.ok(route.points.every(point => point.x <= blocks.beer.x + blocks.beer.width), "En blokk langt til høyre skal ikke trekke pilen rundt hele kartet");
  assert.ok(route.points.every((point, index) => !index || point.y >= route.points[index - 1].y), "Det finnes en fri vei uten retur oppover");
});

test("en trang inngang kan bruke mindre klaring fra en naboblokk uten å krysse den", () => {
  for (const gap of [108, 130, 152]) {
    const blocks = { a: block(0, 0), b: block(132, 108 + gap), neighbour: block(242, 88) };
    const [route] = routeConnections([{ from: "a", to: "b", index: 0, label: "Fortsett" }], blocks);
    outside(route.points, Object.values(blocks));
    assert.ok(route.points.every(point => point.x <= blocks.b.x + blocks.b.width));
    assert.equal(route.points.at(-1).y, blocks.b.y);
  }
});

test("returpil og selvkobling går rundt blokkene med inngang ovenfra", () => {
  const top = block(0, 0), middle = block(250, 220), bottom = block(0, 440);
  check([top, middle, bottom], bottom, top);
  check([top, middle, bottom], middle, middle);
  check([block(-600, -600), block(-600, -160)]);
});

test("pilen finner flere korridorer gjennom forskjøvede rader av blokker", () => {
  const blocks = [block(0, 0), block(-120, 200), block(150, 200), block(0, 400), block(270, 400), block(150, 600)];
  check(blocks);
});

test("lange piletiketter finner ledig plass ved siden av blokker og andre etiketter", () => {
  const blocks = [block(0, 0), block(120, 220), block(0, 440)];
  const points = createLinkRouter(blocks)(output(blocks[0]), input(blocks[2])), occupied = [];
  const first = placeLinkLabel(points, ["Dette er en lang valgtekst", "som vises over to linjer"], blocks, occupied);
  const second = placeLinkLabel(points, ["En annen valgtekst"], blocks, occupied);
  const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  for (const label of [first, second]) for (const node of blocks) assert.equal(intersects(label, node), false);
  assert.equal(intersects(first, second), false);
});

test("Ellers og en naboblokk får adskilte ruter frem til siste inngangsstykke", () => {
  const blocks = [{ x: 0, y: 0, width: 280, height: 108 }, { x: 352, y: 0, width: 280, height: 108 },
    { x: -150, y: 230, width: 460, height: 108 }, { x: 400, y: 230, width: 320, height: 108 }];
  const route = createLinkRouter(blocks), target = input(blocks[3]);
  route(output(blocks[0], 1 / 3), input(blocks[2]));
  const otherwise = route(output(blocks[0], 2 / 3), target), neighbour = route(output(blocks[1]), target);
  outside(otherwise, blocks); outside(neighbour, blocks);
  for (let i = 1; i < otherwise.length; i++) for (let j = 1; j < neighbour.length; j++) {
    const a = otherwise[i - 1], b = otherwise[i], c = neighbour[j - 1], d = neighbour[j];
    if (a.x === b.x && c.x === d.x && a.x === c.x) {
      const shared = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
      assert.ok(shared <= 18, "Bare det siste korte stykket inn i felles mål kan deles");
    } else if ((a.y === b.y) !== (c.y === d.y)) {
      const [horizontalStart, horizontalEnd, verticalStart, verticalEnd] = a.y === b.y ? [a, b, c, d] : [c, d, a, b];
      const x = verticalStart.x, y = horizontalStart.y;
      const crosses = Math.min(horizontalStart.x, horizontalEnd.x) <= x && x <= Math.max(horizontalStart.x, horizontalEnd.x)
        && Math.min(verticalStart.y, verticalEnd.y) <= y && y <= Math.max(verticalStart.y, verticalEnd.y);
      if (crosses) assert.ok(x === target.x && y >= target.y - 18, "Rutene skal ikke krysse før felles inngang");
    }
  }
  const again = createLinkRouter(blocks);
  again(output(blocks[0], 1 / 3), input(blocks[2]));
  assert.deepEqual(again(output(blocks[0], 2 / 3), target), otherwise, "Samme oppsett gir stabil ruting");
});

test("etiketter følger egen pil nær utgangen og dekker ikke en annen pil", () => {
  const blocks = [block(0, 0), block(350, 0), block(0, 300), block(350, 300)], route = createLinkRouter(blocks);
  const paths = [route(output(blocks[0]), input(blocks[2])), route(output(blocks[1]), input(blocks[3]))];
  const occupied = [];
  for (const [index, points] of paths.entries()) {
    const label = placeLinkLabel(points, [index ? "1 · Fortsett videre" : "E · Ellers"], blocks, occupied, [paths[1 - index]]);
    assert.equal(label.anchor.x, points[0].x);
    assert.ok(label.anchor.y < points[0].y + 50, "Etiketten bør ligge ved utgangen når det er plass");
    if (label.inline) assert.equal(label.x + label.width / 2, label.anchor.x);
    else assert.ok(label.x >= label.anchor.x + 10 || label.x + label.width <= label.anchor.x - 10);
    assert.equal(label.y + label.height / 2, label.anchor.y);
    const otherX = paths[1 - index][0].x;
    assert.ok(otherX < label.x || otherX > label.x + label.width);
  }
});

test("korte piler beholder synlige ender og lange rette strekk kan ha teksten på linjen", () => {
  const points = [{ x: 0, y: 0 }, { x: 0, y: 40 }];
  const short = placeLinkLabel(points, ["1 · Dette er en lang", "valgtekst på en kort pil"], [], []);
  assert.equal(short.inline, false);
  assert.ok(short.x >= 10 || short.x + short.width <= -10, "Tekstfeltet skal ikke skjule den korte linjen");
  const long = placeLinkLabel([{ x: 0, y: 0 }, { x: 500, y: 0 }], ["1 · Fortsett"], [], []);
  assert.equal(long.inline, true);
  assert.ok(long.x >= 24); assert.ok(long.x + long.width <= 476, "Begge ender beholder synlig linje");
});

test("små senterforskjeller fra snapping gir en rett pil i en enkel kjede", () => {
  const blocks = { a: block(0, 0), b: { ...block(0, 176), width: 235 } };
  const [connection] = routeConnections([{ from: "a", to: "b", index: 0, label: "Fortsett" }], blocks);
  assert.equal(connection.points.length, 2);
  assert.equal(connection.points[0].x, connection.points[1].x);
  outside(connection.points, Object.values(blocks));
});

test("andre piler sender ikke en fremoverkobling nedenfor målet og tilbake opp", () => {
  const blocks = Array.from({ length: 9 }, (_, i) => block(i % 3 * 330, Math.floor(i / 3) * 230));
  const route = createLinkRouter(blocks);
  for (const [from, to, fraction] of [[1, 7, 0.25], [5, 7, 0.25], [5, 8, 0.5], [5, 6, 0.75]]) {
    const points = route(output(blocks[from], fraction), input(blocks[to]));
    outside(points, blocks);
    assert.ok(points.every((point, index) => index === 0 || point.y >= points[index - 1].y), "Pilen skal gå nedover og sideveis når det finnes en fri vei");
  }
});

test("en nødvendig omvei oppover er fortsatt mulig når blokker sperrer veien ned", () => {
  const source = block(0, 0), target = block(0, 500);
  const blocks = [source, { x: -200, y: -100, width: 80, height: 300 }, { x: 336, y: -100, width: 80, height: 300 }, { x: -200, y: 200, width: 616, height: 108 }, target];
  const points = check(blocks);
  assert.ok(points.some((point, index) => index && point.y < points[index - 1].y), "Pilen må kunne gå opp for å komme ut av den U-formede sperringen");
});

test("planlagte korridorer og separate ankomster tegnes uten blokkollisjoner i eksisterende historie", () => {
  const plan = arrangeGraph(demo), edges = links(demo);
  const blocks = Object.fromEntries(demo.nodes.map(node => [node.id, { ...plan.positions[node.id], ...nodeDimensions(node) }]));
  const routes = routeConnections(edges, blocks, plan.corridors);
  for (const route of routes) {
    outside(route.points, Object.values(blocks));
    const end = route.points.at(-1), previous = route.points.at(-2), target = blocks[route.to];
    assert.equal(end.y, target.y, "Pilspissen skal treffe blokkens overkant uten mellomrom");
    assert.ok(target.x < end.x && end.x < target.x + target.width);
    assert.equal(previous.x, end.x); assert.ok(previous.y < end.y);
    assert.ok(route.points.every((point, index) => !index || point.y >= route.points[index - 1].y));
    assert.ok(route.points.some((point, index) => index && Math.min(point.y, route.points[index - 1].y) <= route.label.anchor.y && route.label.anchor.y <= Math.max(point.y, route.points[index - 1].y)
      && Math.min(point.x, route.points[index - 1].x) <= route.label.anchor.x && route.label.anchor.x <= Math.max(point.x, route.points[index - 1].x)), "Teksten har senter på sin egen pil");
    for (const waypoint of plan.corridors[`${route.from}/${route.index}`] ?? []) {
      assert.ok(route.points.some((point, index) => index && point.x === route.points[index - 1].x && Math.abs(point.x - waypoint.x) < 22 && route.points[index - 1].y <= waypoint.y && waypoint.y <= point.y), "En lang pil følger korridoren gjennom hver mellomliggende rad");
    }
  }
  for (const id of Object.keys(blocks)) {
    const incoming = routes.filter(route => route.to === id).map(route => route.points.at(-1).x);
    assert.equal(new Set(incoming).size, incoming.length, "Ingen innkommende piler deler ankomstpunkt");
  }
  assert.ok(routingScore(routes, blocks).every(Number.isFinite));
});

test("enkle kjeder treffer overkanten også når sentrene er litt forskjøvet", () => {
  for (const offset of [-22, 0, 22]) {
    const blocks = { source: block(0, 0), target: block(offset, 240) };
    const [route] = routeConnections([{ from: "source", to: "target", index: 0, label: "Fortsett" }], blocks);
    assert.deepEqual(route.points.at(-1), { x: blocks.source.width / 2, y: blocks.target.y });
    outside(route.points, Object.values(blocks));
    assert.ok(route.points.every(point => point.x === blocks.source.width / 2), "En liten forskyvning skal fortsatt gi en rett pil");
  }
});

test("kryss får brudd i underliggende linje mens møte ved endepunkt beholdes", () => {
  const horizontal = [{ x: -30, y: 0 }, { x: 30, y: 0 }];
  const vertical = [{ x: 0, y: -30 }, { x: 0, y: 30 }];
  assert.deepEqual(crossingGaps(horizontal, [vertical]), [[{ x: -6, y: 0 }, { x: 6, y: 0 }]]);
  assert.deepEqual(crossingGaps(horizontal, [[{ x: 30, y: -30 }, { x: 30, y: 0 }]]), []);
});
