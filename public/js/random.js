// Fixed 32-bit generator. Store the cursor in game state so rejected actions
// cannot consume a draw and the same seed/actions can be replayed elsewhere.
export function createSeed(seed) {
  if (seed === undefined) return crypto.getRandomValues(new Uint32Array(1))[0];
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Seed må være et heltall mellom 0 og 4294967295.");
  return seed;
}

export function drawRandom(state) {
  state.randomState = (Math.imul(1664525, state.randomState) + 1013904223) >>> 0;
  state.randomDraws++;
  return state.randomState / 0x100000000;
}
