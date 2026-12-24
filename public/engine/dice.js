// Where the engine's dice come from. Whoever calls applyAction passes them in as `rng`, a function returning 0 up to 1:
// the server its secure ones, a test the rolls it wants. There is no fallback, so a call that forgot them can't go unnoticed.
export const noDice = () => { throw new Error('This action rolls dice, and applyAction was given none (`rng`).'); };

export const roll = (rng) => 1 + Math.floor(rng() * 6);

// A battle rolls from many places, so its dice are kept beside the state while it does: never in it, where they'd be saved.
const inUse = new WeakMap();
export function withDice(s, rng, work) {
  inUse.set(s, rng);
  try { return work(); } finally { inUse.delete(s); }
}
export const rollFor = (s) => roll(inUse.get(s) ?? noDice);
