// A landing in one drag: land units go aboard, sail and get off again across the sea (2026-12-23: "drag and drop to where
// ever the rules allow"). To the engine these stay separate orders. It is asked to carry them all out, one after another, and in
// combat move whether the phase could end like that. Nothing here knows a rule itself.
// A way over: { load: the sea zone where the units go aboard, null for units already on a ship; sea: where they land from;
// steps: how far the ship sails; fight: a sea battle there comes first; warn: what that still needs, in the engine's words }.
import { activePower, addUnit, applyAction, atWar, canDeclareWar, destinations, getRules, movesLeft } from '../engine/index.js';
import { combatFaults } from '../engine/combatmove.js';
import { sideOf } from '../engine/powers.js';
import { isLandZone, isSeaZone, neighbors } from '../engine/map.js';

const give = (g, units, to) => applyAction(g, { type: 'move', units, to });
const zoneOf = (g, id) => Object.keys(g.zones).find((z) => g.zones[z].units.some((u) => u.id === id));

/** These units, all in one place, brought to `to` that way: { orders: the moves to give, state: the game after them, ships }. Throws the engine's refusal. */
export function landing(g, units, to, { load, sea }) {
  const ids = units.map((u) => u.id), orders = [], at = load ?? zoneOf(g, ids[0]);
  let state = g;
  const order = (who, z) => { state = give(state, who, z); orders.push({ units: who, to: z }); };
  if (load) order(ids, load);
  const ships = [...new Set(state.zones[at].units.filter((u) => ids.includes(u.id)).map((u) => u.on))];
  if (sea !== at) order(ships, sea);
  order(ids, to);
  return { orders, state, ships };
}

/**
 * Can combat move end with unit u landed from `sea` by this ship? { ok, warn }: warn says what it still needs, when a warship sent
 * along would do. That others aboard the ship have yet to land is no fault of this landing: they can follow.
 */
function stands(state, p, u, ship, sea) {
  if (state.phase !== 'combat') return { ok: true, warn: '' };
  const has = (f, test) => f.units.some(test);
  const mine = (s) => combatFaults(s, p).filter((f) => f.landing === sea || has(f, (x) => x.id === u.id) || (has(f, (x) => x.id === ship.id) && !has(f, (x) => x.on === ship.id)));
  const faults = mine(state);
  if (!faults.length) return { ok: true, warn: '' };
  const helped = JSON.parse(JSON.stringify(state));
  addUnit(helped, sea, 'destroyer', p);
  return { ok: !mine(helped).length, warn: (faults.find((f) => f.landing === sea) ?? faults[0]).why };
}

/**
 * Every shore land unit u in `from` could be brought to across the sea now: Map of territory -> ways over, the best first.
 * A shore beside the ship it is on already is no landing of this kind: one plain move does that. `first`: one way over will do.
 */
function shoresFor(whole, from, u, only, first) {
  const g = whole.politics && whole.log?.length ? { ...whole, log: [] } : whole; // the log is half of a game, and copied with every order (bot.js, botPhase)
  const p = activePower(g), out = new Map(), starts = [];
  const shipOf = (s, at) => { const on = s.zones[at].units.find((x) => x.id === u.id)?.on; return s.zones[at].units.find((x) => x.id === on && x.owner === p); };
  if (isSeaZone(from)) starts.push({ load: null, at: from, s: g });
  else for (const at of neighbors(from).filter(isSeaZone)) { try { starts.push({ load: at, at, s: give(g, [u.id], at) }); } catch { /* no way aboard there */ } }
  for (const { load, at, s } of starts) {
    const ship = shipOf(s, at);
    if (!ship) continue; // an ally's: it doesn't sail this turn
    const seas = [...(load ? [[at, 0]] : []), ...[...destinations(s, p, ship, at, s.phase)].filter(([z]) => isSeaZone(z) && z !== at).map(([z, path]) => [z, path.length - 1])];
    for (const [sea, steps] of seas) {
      const shores = neighbors(sea).filter((z) => isLandZone(z) && z !== from && (!only || z === only) && !(first && out.has(z)));
      if (!shores.length) continue;
      let there = s;
      if (sea !== at) { try { there = give(s, [ship.id], sea); } catch { continue; } }
      for (const to of shores) {
        try {
          const state = give(there, [u.id], to), { ok, warn } = stands(state, p, u, ship, sea);
          if (!ok) continue;
          const fight = state.zones[sea].units.some((x) => x.id === u.id && x.pend);
          if (!out.has(to)) out.set(to, []);
          out.get(to).push({ load, sea, steps, fight, warn });
        } catch { /* not onto that shore */ }
      }
    }
  }
  return out;
}

const cost = (w) => (w.warn ? 1000 : 0) + (w.fight ? 100 : 0) + w.steps;
/** The best way first: no sea battle on the way if there is a choice, then the shortest. */
export const byCost = (a, b) => cost(a) - cost(b);

/** As above for several units in `from`, answered by the ones that can stand for the rest. `only`: just this shore. */
export function landings(g, from, units, only = null, first = false) {
  const R = getRules(g), here = g.zones[from].units, ship = (u) => here.find((x) => x.id === u.on);
  const land = units.filter((u) => R.units[u.type].kind === 'land'), out = new Map();
  if (!land.length || (g.phase !== 'combat' && g.phase !== 'noncombat')) return out;
  // from a shore, infantry finds room wherever anything does; at sea, one for each distance their ships can still go
  const asks = isLandZone(from)
    ? [land.filter((u) => !u.spent).sort((a, b) => (b.type === 'infantry') - (a.type === 'infantry'))[0]]
    : [...new Map(land.filter(ship).map((u) => [movesLeft(g, ship(u), from), u])).values()];
  for (const u of asks.filter(Boolean)) for (const [to, ways] of shoresFor(g, from, u, only, first)) {
    const all = out.get(to) ?? [];
    for (const w of ways) if (!all.some((x) => x.load === w.load && x.sea === w.sea)) all.push(w);
    out.set(to, all.sort(byCost));
  }
  return out;
}

/** The game as it would be with everybody ashore who waits at sea to land in `to` (a sea battle comes first): for a look at that battle. */
export function ashore(g, to) {
  const waits = (u) => u.pend === to, men = Object.values(g.zones).flatMap((z) => z.units.filter(waits));
  if (!men.length) return g;
  const zones = Object.fromEntries(Object.entries(g.zones).map(([id, z]) => [id, z.units.some(waits) ? { ...z, units: z.units.filter((u) => !waits(u)) } : z]));
  zones[to] = { ...zones[to], units: [...zones[to].units, ...men.map(({ pend, on, ...u }) => u)] };
  return { ...g, zones };
}

/** The power that war must be declared on before these units could be landed in `to`; null when that isn't what stops them. */
export function warFirst(g, from, to, units) {
  const p = activePower(g), q = g.zones[to].owner;
  if (g.phase !== 'combat' || !getRules(g).politics || !isLandZone(to) || !q || sideOf(q) === sideOf(p) || atWar(g, p, q) || canDeclareWar(g, p, q)) return null;
  try { return landings(applyAction(g, { type: 'declareWar', target: q }), from, units, to).has(to) ? q : null; } catch { return null; }
}
