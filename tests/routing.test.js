import test from "node:test";
import assert from "node:assert/strict";
import { createLinkRouter, linkLabel, placeLinkLabel, roundedPath } from "../public/editor/routing.js";

const block = (x, y) => ({ x, y, width: 216, height: 108 });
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

test("etiketter har feste på egen pil nær utgangen og dekker ikke en annen pil", () => {
  const blocks = [block(0, 0), block(350, 0), block(0, 300), block(350, 300)], route = createLinkRouter(blocks);
  const paths = [route(output(blocks[0]), input(blocks[2])), route(output(blocks[1]), input(blocks[3]))];
  const occupied = [];
  for (const [index, points] of paths.entries()) {
    const label = placeLinkLabel(points, [index ? "1 · Fortsett videre" : "E · Ellers"], blocks, occupied, [paths[1 - index]]);
    assert.equal(label.anchor.x, points[0].x);
    assert.ok(label.anchor.y < points[0].y + 50, "Etiketten bør ligge ved utgangen når det er plass");
    assert.ok(label.attach.x === label.x || label.attach.x === label.x + label.width);
    const otherX = paths[1 - index][0].x;
    assert.ok(otherX < label.x || otherX > label.x + label.width);
  }
});
