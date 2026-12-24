// Picking units to move (2026-12-22: "focus on the individual units stacks instead of the territory").
// Pure functions over the groups the game screen builds for one territory: [{ key, type, cargo, why, units }],
// where `why` says why a group can't move and `cargo` marks land units aboard a transport.
// A pick maps a group's key to how many of its units go.
import { applyAction, atWar, movesLeft } from '../engine/index.js';
import { isLandZone, isSeaZone, neighbors, zoneName } from '../engine/map.js';

/** Open ground clicked: every unit that can move, except cargo (it moves with its transport unless picked). */
export function pickAll(groups) {
  const pick = {};
  for (const g of groups) if (!g.why && !g.cargo) pick[g.key] = g.units.length;
  return pick;
}

/**
 * A piece clicked: every movable unit of that type in the territory, replacing the other picks.
 * With `add` (shift-click): one more of that type, keeping this territory's other picks.
 */
export function pickPiece(sel, zone, type, groups, { add = false } = {}) {
  const mine = groups.filter((g) => g.type === type && !g.why);
  if (!add) {
    const pick = {};
    for (const g of mine) pick[g.key] = g.units.length;
    return { zone, pick };
  }
  const pick = sel.zone === zone ? { ...sel.pick } : {};
  const g = mine.find((x) => (pick[x.key] ?? 0) < x.units.length);
  if (g) pick[g.key] = (pick[g.key] ?? 0) + 1;
  return { zone, pick };
}

/** Does a click choose another of p's own armies, rather than send the picked units there? `groups` are p's units there, `piece` what was clicked. */
export const choosesArmy = (groups, piece, p) => piece?.owner === p || groups.some((g) => !g.why && !g.cargo);

/** How many of each unit type are picked, for the pieces on the map. Types with none picked are left out. */
export function pickedByType(pick, groups) {
  const out = {};
  for (const g of groups) {
    const n = Math.min(pick[g.key] ?? 0, g.units.length); // an undo can leave fewer units than were picked
    if (n > 0 && !g.why) out[g.type] = (out[g.type] ?? 0) + n;
  }
  return out;
}

/** Is this a place for power p to attack: enemy land, or anywhere with an enemy or neutral unit? */
export function isFoe(g, p, id) {
  const z = g.zones[id];
  return (isLandZone(id) && !!z.owner && atWar(g, p, z.owner)) || z.units.some((u) => u.owner === 'neutral' || atWar(g, p, u.owner));
}

/** The places in reach by name, for the side panel's list: `foes` are the ones to attack in combat move, `rest` the others. */
export function sortReach(g, p, reach) {
  const all = [...reach].sort((a, b) => zoneName(a).localeCompare(zoneName(b), 'en', { numeric: true }));
  const foes = g.phase === 'combat' ? all.filter((id) => isFoe(g, p, id)) : [];
  return { foes, rest: all.filter((id) => !foes.includes(id)) };
}

/**
 * Why the picked units can't go to a zone that was just clicked, in the engine's own words. Null when they can, when none
 * are picked, or when the zone is further off than any of them could move: then the click was only a look.
 */
export function whyNot(g, ids, from, to) {
  const units = g.zones[from]?.units.filter((u) => ids.includes(u.id)) ?? [];
  if (!units.length || from === to) return null;
  const range = Math.max(...units.map((u) => (u.on && isSeaZone(from) ? Math.max(1, movesLeft(g, u, from)) : movesLeft(g, u, from)))); // getting off a ship takes no moves
  let near = new Set([from]);
  for (let i = 0; i < range && !near.has(to); i++) near = new Set([...near, ...[...near].flatMap(neighbors)]);
  if (!near.has(to)) return null;
  try { applyAction(g, { type: 'move', units: ids, to }); return null; } catch (e) { return e.message; }
}
