import test from "node:test";
import assert from "node:assert/strict";
import { typingFrames } from "../public/js/typing.js";

test("prosa sakker inn før setningsslutt og tar pause før neste setning", () => {
  const text = "Dette er fint. Neste setning!", frames = typingFrames([{ text, paced: true }]);
  const boundary = text.indexOf("Neste");
  assert.equal(frames.find(frame => frame.position === boundary).delay, 220);
  assert.ok(frames.some(frame => frame.position < boundary && frame.delay > 20 && frame.delay < 75));
  assert.equal(frames[0].delay, 20);
  assert.equal(frames.at(-1).position, Array.from(text).length);
  assert.deepEqual(typingFrames([{ text, paced: true }]), frames, "Rytmen er deterministisk og bruker ingen spilltilstand");
});

test("tall, forkortelser og initialer gir ikke falske setningspauser", () => {
  const text = 'Dr. A. Hansen møter oss kl. 09:43 med 1.2 eller 1,2 i promille, f.eks. på badstua. «Ja!» Så går vi...';
  const frames = typingFrames([{ text, paced: true }]);
  const pauses = frames.filter(frame => frame.delay >= 75);
  assert.deepEqual(pauses.map(frame => frame.delay), [75, 220, 220, 220]);
  assert.deepEqual(pauses.map(frame => Array.from(text).slice(0, frame.position).join("").trimEnd().split(" ").at(-1)), ["promille,", "badstua.", "«Ja!»", "vi..."]);
});

test("avsnitt og overgangen til valg bruker den lengste pausen uten å summere", () => {
  const text = "Hei.\n\n", boundary = Array.from(text).length;
  const frames = typingFrames([{ text, paced: true }, { text: "[1] ", pauseBefore: 400 }, { text: "Bli med", paced: true }]);
  assert.deepEqual(frames.filter(frame => frame.delay >= 75), [{ position: boundary, delay: 400 }]);
  const paragraph = typingFrames([{ text: "Hei.\n\nNeste avsnitt", paced: true }]);
  assert.deepEqual(paragraph.filter(frame => frame.delay >= 75), [{ position: boundary, delay: 300 }]);
});

test("stats og klokkeslett har jevn rytme, mens nye valg kan få en egen pause", () => {
  const text = "Klokken 09:43. Energi: 1,23", frames = typingFrames([{ text }]);
  assert.ok(frames.every(frame => frame.delay <= 20));
  const choices = typingFrames([{ text: "[1] Ja" }, { text: "[2] Nei", pauseBefore: 150 }]);
  assert.deepEqual(choices.filter(frame => frame.delay > 20), [{ position: 6, delay: 150 }]);
  assert.deepEqual(typingFrames([{ text: "Hva heter du?", paced: true, pauseBefore: 150 }])[0], { position: 0, delay: 150 });
  assert.deepEqual(typingFrames([]), []);
});

test("posisjoner bruker viste Unicode-tegn, og lange tegnsettingsrekker behandles samlet", () => {
  const text = "🙂 Hei! Neste", boundary = Array.from("🙂 Hei! ").length;
  assert.equal(typingFrames([{ text, paced: true }]).find(frame => frame.position === boundary).delay, 220);
  const dots = ".".repeat(10000);
  const frames = typingFrames([{ text: dots + " neste", paced: true }]);
  assert.equal(frames.filter(frame => frame.delay >= 75).length, 1);
  assert.equal(frames.at(-1).position, dots.length + 6);
});
