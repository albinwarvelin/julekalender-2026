const PREFIX = "odag.player-preview.";

export function previewStory(story, { nodeId = story.start, initialState = story.initialState } = {}) {
  const preview = structuredClone(story);
  preview.start = nodeId;
  if (nodeId !== story.start) preview.nodes = preview.nodes.filter(node => node.type !== "start" || node.id === nodeId);
  preview.initialState = structuredClone(initialState);
  return preview;
}

// A separate local snapshot for each tab; neither the draft nor the published story changes.
export function savePlayerPreview(storage, story, options = {}, { id = crypto.randomUUID(), now = Date.now() } = {}) {
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (!key?.startsWith(PREFIX)) continue;
    try { if (JSON.parse(storage.getItem(key)).createdAt < now - 86400000) storage.removeItem(key); } catch { storage.removeItem(key); }
  }
  try { storage.setItem(PREFIX + id, JSON.stringify({ story: previewStory(story, options), seed: options.seed, createdAt: now })); }
  catch { throw new Error("Kunne ikke lagre testkopien i nettleseren. Bruk «Rask test i editoren», eller frigjør lagringsplass og prøv igjen."); }
  return id;
}

export function readPlayerPreview(storage, id, now = Date.now()) {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) throw new Error("Testlenken er ugyldig. Start testen fra editoren igjen.");
  const text = storage.getItem(PREFIX + id);
  if (!text) throw new Error("Testutkastet finnes ikke i denne nettleseren. Start testen fra editoren igjen.");
  const value = JSON.parse(text);
  if (!Number.isFinite(value.createdAt) || value.createdAt < now - 86400000) throw new Error("Testutkastet har utløpt. Start testen fra editoren igjen.");
  return value;
}
