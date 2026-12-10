import test from "node:test";
import assert from "node:assert/strict";
import { copyDemo } from "./helpers.js";
import { previewStory, savePlayerPreview, readPlayerPreview } from "../public/js/preview.js";
import { createGame } from "../public/js/engine.js";

function memoryStorage() {
  const records = new Map();
  return {
    get length() { return records.size; }, key: index => [...records.keys()][index] ?? null,
    getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value), removeItem: key => records.delete(key),
  };
}

test("testkopier er separate fra historie og utkast og kan åpnes med valgte startverdier", () => {
  const storage = memoryStorage(), story = copyDemo(), original = structuredClone(story);
  storage.setItem("odag.editor.draft.v1", "behold dette utkastet");
  const initialState = structuredClone(story.initialState); initialState.stats.energy = 30;
  const options = { nodeId: "departure", initialState, seed: 123 };
  savePlayerPreview(storage, story, options, { id: "test_preview_one", now: 1000 });
  story.nodes[0].text = "Ny tekst etter at testen startet"; initialState.stats.energy = 99;
  const first = readPlayerPreview(storage, "test_preview_one", 2000);
  assert.equal(first.story.nodes[0].text, original.nodes[0].text);
  const game = createGame(first.story, { seed: first.seed });
  assert.equal(game.getView().nodeId, "departure"); assert.equal(game.getView().stats[0].value, 30); assert.equal(game.getState().seed, 123);
  savePlayerPreview(storage, story, {}, { id: "test_preview_two", now: 2000 });
  assert.equal(readPlayerPreview(storage, "test_preview_two", 3000).story.start, original.start);
  assert.equal(readPlayerPreview(storage, "test_preview_one", 3000).story.start, "departure");
  assert.equal(storage.getItem("odag.editor.draft.v1"), "behold dette utkastet");
  assert.deepEqual(previewStory(original).initialState, original.initialState);
});

test("opprydding gjelder bare utløpte testkopier og manglende eller utløpte lenker gir feil", () => {
  const storage = memoryStorage(), story = copyDemo();
  storage.setItem("odag.editor.draft.v1", "ufullstendig JSON er fortsatt brukerens utkast");
  savePlayerPreview(storage, story, {}, { id: "old_preview_one", now: 1 });
  assert.throws(() => readPlayerPreview(storage, "old_preview_one", 86400002), /utløpt/);
  savePlayerPreview(storage, story, {}, { id: "new_preview_one", now: 86400002 });
  assert.equal(storage.getItem("odag.player-preview.old_preview_one"), null);
  assert.ok(storage.getItem("odag.editor.draft.v1"));
  assert.throws(() => readPlayerPreview(storage, "old_preview_one", 86400003), /finnes ikke/);
  assert.throws(() => readPlayerPreview(storage, "../feil", 86400003), /ugyldig/);
  assert.equal(readPlayerPreview(storage, "new_preview_one", 86400003).story.id, story.id);
});

test("full nettleserlagring gir råd om rask test uten å endre historien", () => {
  const storage = memoryStorage(), story = copyDemo(), before = structuredClone(story);
  storage.setItem = () => { throw new Error("Full lagring"); };
  assert.throws(() => savePlayerPreview(storage, story, {}, { id: "test_preview_one" }), /Rask test i editoren/);
  assert.deepEqual(story, before);
});
