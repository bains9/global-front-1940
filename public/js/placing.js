// Placing what was bought: which units still wait, how many of them a place can take, and where the placed ones went
// (2026-12-24: "I don't know where any of my bought units went"). Pure functions; whether an order is allowed is always
// the engine's answer: it is asked to carry the order out, and the result is thrown away.
import { applyAction, economies, getRules, placeSpots, purse } from '../engine/index.js';
import { zoneName } from '../engine/map.js';
import { typeWord } from './drag.js';

/** What power p has bought and not placed yet: [{ eco, type, n }], by the treasury that paid for it. */
export const waiting = (g, p) => economies(g, p).flatMap((eco) => Object.entries(purse(g, p, eco).unplaced).map(([type, n]) => ({ eco, type, n })));

export const putOrder = (zone, eco, rows) => ({
  type: 'place', zone, units: Object.fromEntries(rows.filter((r) => r.n > 0).map((r) => [r.type, r.n])), ...(eco ? { economy: eco } : {}),
});
const refusal = (g, zone, eco, rows) => { try { applyAction(g, putOrder(zone, eco, rows)); return null; } catch (e) { return e.message; } };

/** The most of row r, up to `hi`, that can be placed along with `others`. */
function most(g, zone, eco, others, r, hi) {
  const okay = (n) => !n || !refusal(g, zone, eco, [...others, { ...r, n }]);
  let lo = 0;
  if (okay(hi)) return hi;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (okay(mid)) lo = mid; else hi = mid; }
  return lo;
}

/**
 * The units of one treasury that could be placed in `zone`: [{ key, type, have, n, max }]. `want`, { type: n }, says how many
 * are asked for; each kind gets what there is room for, the first ones first. `max` is the most of it beside the others as they are.
 */
export function putRows(g, p, eco, zone, want = {}) {
  const able = waiting(g, p).filter((x) => x.eco === eco && placeSpots(g, p, x.type, eco).has(zone)), rows = [];
  for (const { type, n: have } of able) rows.push({ key: type, type, have, n: most(g, zone, eco, rows, { type }, Math.max(0, Math.min(have, want[type] ?? 0))) });
  return rows.map((r) => ({ ...r, max: r.n === r.have ? r.n : most(g, zone, eco, rows.filter((x) => x !== r), r, r.have) }));
}
/** The engine's words for why a unit of this type can't be placed there. */
export const whyNotThere = (g, p, eco, type, zone) => refusal(g, zone, eco, [{ type, n: 1 }]);

const nameOf = (g, type, n) => (getRules(g).units[type] ? typeWord(g, type, n) : getRules(g).facilities[type].name.toLowerCase());
/** "6 infantry and 1 tank", from { type: n }. */
export function countWords(g, units) {
  const list = Object.entries(units).filter(([, n]) => n > 0).map(([type, n]) => `${n} ${nameOf(g, type, n)}`);
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '';
}
/** What the button of the how-many panel says; '' while nothing is chosen. */
export function putWords(g, zone, rows) {
  const n = rows.reduce((a, r) => a + r.n, 0), kinds = rows.filter((r) => r.n > 0).length;
  if (!n) return '';
  return `Place ${kinds > 2 ? `${n} units` : countWords(g, Object.fromEntries(rows.map((r) => [r.type, r.n])))} in ${zoneName(zone)}`;
}

/** What has been placed this turn: { zone: { type: n } }. */
export function placedNow(g) {
  const out = {};
  for (const { zone, type } of g.turnInfo?.placed ?? []) (out[zone] ??= {})[type] = (out[zone][type] ?? 0) + 1;
  return out;
}
/** The same as marks on the map, like those of atrisk.js: a plate under the stack, and the kinds it counts outlined. */
export function newMarks(g, placed, owner) {
  const out = {}, { units } = getRules(g);
  for (const [zone, by] of Object.entries(placed)) {
    const types = Object.fromEntries(Object.entries(by).filter(([type]) => units[type])), n = Object.values(types).reduce((a, x) => a + x, 0);
    out[zone] = { level: 'new', label: n ? `+${n} new` : `New ${nameOf(g, Object.keys(by)[0], 1)}`, types, owner };
  }
  return out;
}
