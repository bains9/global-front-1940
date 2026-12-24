// Dragging units on the map to where they go, then choosing how many (2026-12-23: "drag and drop units to where I am
// attacking...and then choose qty"). Pure functions over the groups the game screen builds for one territory (picks.js).
// Whether an order is allowed is always the engine's answer: it is asked to carry the order out, and the result is thrown away.
import {
  applyAction, activePower, atWar, canDeclareWar, canLand, countTypes, destinations, getRules, landStatus, landingDistances, movesLeft, powerName, seaFights,
} from '../engine/index.js';
import { ORDER, sideOf } from '../engine/powers.js';
import { isLandZone, isSeaZone, neighbors, zoneName } from '../engine/map.js';
import { byCost, landing, landings, warFirst } from './landing.js';
import { isFoe, pickAll, pickPiece, whyNot } from './picks.js';

const kindOf = (g, u) => getRules(g).units[u.type].kind;
const lonely = (g, p) => !!getRules(g).politics && !ORDER.some((q) => atWar(g, p, q)); // at war with no one: no combat moves (audit D16)

// ---------- what a press takes along ----------

/**
 * What goes along when a press on the map is dragged: { zone, pick }, or { stuck: why, type } for units that can't move now, or
 * null when it is the map itself that is dragged. `piece` is the unit piece pressed on: { type }, with no type for a stack
 * drawn as one disc; null on open ground, which takes the pick of its own territory along and pans the map anywhere else.
 */
export function dragPick(sel, zone, piece, groups) {
  const here = sel.zone === zone && groups.some((x) => !x.why && sel.pick[x.key] > 0);
  if (!piece) return here ? sel : null;
  const mine = groups.filter((x) => !piece.type || x.type === piece.type), able = mine.filter((x) => !x.why);
  const aboard = !able.length && piece.type === 'transport' ? groups.filter((x) => x.cargo && !x.why) : []; // the ship has sailed, the units on it can still land
  if (aboard.length) return { zone, pick: Object.fromEntries(aboard.map((x) => [x.key, x.units.length])) };
  if (!able.length) return mine.length ? { stuck: mine[0].why, type: mine[0].type } : null;
  if (here && able.some((x) => sel.pick[x.key] > 0)) return sel;
  return piece.type ? pickPiece(sel, zone, piece.type, groups) : { zone, pick: pickAll(groups) };
}

// ---------- where it can go ----------

/** The places each of these units, all in zone `from`, could go now: one Set for each. */
export function reaches(g, p, from, units) {
  if (g.phase === 'combat' && lonely(g, p)) return units.map(() => new Set());
  let tanks = units.filter((u) => u.type === 'tank').length; // one mech may blitz along with each
  const back = {}; // how far each zone is from a landing, for carrier planes and for bombers: an attack must leave the moves to get back
  const known = new Map(); // units alike in everything go to the same places
  const placesFor = (u, blitz) => {
    const kind = kindOf(g, u), out = new Set();
    // on and off a ship: the few places beside it, as the engine answers
    const ask = (zones) => { for (const n of zones) if (!refusal(g, [u], n)) out.add(n); };
    if (kind === 'land' && u.on) { ask(neighbors(from).filter(isLandZone)); return out; }
    const home = kind === 'air' && g.phase === 'combat' ? back[u.type === 'bomber'] ??= landingDistances(g, p, u) : null;
    for (const [d, path] of destinations(g, p, u, from, g.phase, { blitz })) {
      if (kind === 'air' && g.phase === 'noncombat' && !canLand(g, p, u, d)) continue; // the move would be refused
      if (!home || home.get(d) <= movesLeft(g, u, from) - (path.length - 1)) out.add(d);
    }
    if (kind === 'land') ask(neighbors(from).filter(isSeaZone));
    return out;
  };
  const sets = units.map((u) => {
    const blitz = u.type === 'mech' && tanks-- > 0, key = JSON.stringify([{ ...u, id: 0 }, blitz]);
    if (!known.has(key)) known.set(key, placesFor(u, blitz));
    return new Set(known.get(key));
  });
  // an AA gun can't bring a friendly neutral in on its own: only beside a unit that can
  units.forEach((u, i) => {
    if (u.type !== 'aa') return;
    for (const d of sets[i]) {
      const z = g.zones[d], takes = (x) => x.type !== 'aa' && kindOf(g, x) === 'land';
      if (isLandZone(d) && !z.owner && !z.units.some((x) => x.owner === p && takes(x)) && !units.some((x, j) => takes(x) && sets[j].has(d))) sets[i].delete(d);
    }
  });
  return sets;
}
/** The places all of them could go. */
export const together = (sets) => new Set(sets.length ? [...sets[0]].filter((z) => sets.every((x) => x.has(z))) : []);
/**
 * The places these units, all in zone `from`, could go in one order. That is where each of them could go alone, and where
 * their ships take them: planes land on the carrier that sails with them, cargo rides along on its transport.
 */
export function shared(g, p, from, units) {
  const sets = reaches(g, p, from, units), out = together(sets), sails = units.map((u) => kindOf(g, u) === 'sea');
  if (!sails.includes(true) || !sails.includes(false)) return out;
  for (const z of together(sets.filter((x, i) => sails[i]))) if (!out.has(z) && !refusal(g, units, z)) out.add(z);
  return out;
}
/** The places at least one of them could go. */
export const everywhere = (sets) => new Set(sets.flatMap((x) => [...x]));

// ---------- how many go ----------

// `raid` here and below: true for a bombing raid, or the way over of a landing across the sea (landing.js).
export const trial = (g, units, to, raid) => (raid?.sea ? landing(g, units, to, raid).state : applyAction(g, { type: 'move', units: units.map((u) => u.id), to, ...(raid ? { raid: true } : {}) }));
/** The engine's words for why these units can't go to `to` together; null when they can. */
export function refusal(g, units, to, raid = false) {
  try { trial(g, units, to, raid); return null; } catch (e) { return e.message; }
}

/**
 * The groups that would go, each with how many are wanted: { ...group, n }. Ships never go ashore, so a transport dropped on
 * land means its cargo; with only some of the transports picked, the cargo of that many, loaded ones first.
 */
export function party(groups, pick, to) {
  const picked = groups.filter((x) => !x.why && pick[x.key] > 0).map((x) => ({ ...x, n: Math.min(pick[x.key], x.units.length) }));
  if (!isLandZone(to) || !picked.some((x) => x.type === 'transport')) return picked;
  const aboard = groups.filter((x) => x.cargo && !x.why), ships = picked.find((x) => x.type === 'transport');
  const full = (t) => aboard.some((x) => x.units.some((u) => u.on === t.id));
  const some = ships.n < ships.units.length && new Set([...ships.units].sort((a, b) => full(b) - full(a)).slice(0, ships.n).map((t) => t.id));
  const cargo = picked.some((x) => x.cargo) ? [] : aboard.map((x) => (some ? { ...x, units: x.units.filter((u) => some.has(u.on)) } : x))
    .filter((x) => x.units.length).map((x) => ({ ...x, n: x.units.length }));
  const ashore = [...cargo, ...picked.filter((x) => !SHIPS.has(x.type))];
  return ashore.length ? ashore : picked;
}
const SHIPS = new Set(['transport', 'battleship', 'carrier', 'cruiser', 'destroyer', 'submarine']);

const chosen = (rows) => rows.flatMap((r) => r.units.slice(0, r.n));
const goes = (g, to, rows, raid) => { const us = chosen(rows); return !us.length || !refusal(g, us, to, raid); };
/** The most of row r, from `lo` (known to do) up to `hi`, that can go along with what `others` say. */
function most(g, to, others, r, lo, hi, raid) {
  const okay = (n) => goes(g, to, [...others, { ...r, n }], raid);
  if (lo >= hi || okay(hi)) return hi;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (okay(mid)) lo = mid; else hi = mid; }
  return lo;
}
// Who gets room first: ships (planes may land on them), tanks (mechs blitz beside them), the heavier units, and infantry last, as it fits beside them.
const RANK = { tank: 1, infantry: 3, aa: 4 };
const rank = (g, r) => ({ sea: 0, air: 5 })[kindOf(g, r)] ?? RANK[r.type] ?? 2;
const inTurn = (g, rows) => [...rows].sort((a, b) => rank(g, a) - rank(g, b));

/** The rows brought down to what can go together. */
function fit(g, to, rows, raid) {
  if (goes(g, to, rows, raid)) return rows;
  const done = [];
  for (const r of inTurn(g, rows)) done.push({ ...r, n: most(g, to, done, r, 0, r.n, raid) });
  return rows.map((r) => done.find((x) => x.key === r.key));
}
/**
 * Units of a type needn't be alike (moves already made, the ship they are on): put first those that can go by themselves.
 * `able`: the rows with any such unit. When everybody can go, nothing needs asking one by one.
 */
function ableFirst(g, to, rows, raid) {
  if (goes(g, to, rows.map((r) => ({ ...r, n: r.units.length })), raid)) return { rows, able: new Set(rows.map((r) => r.key)) };
  const known = new Map(), able = new Set();
  const can = (u) => { // units alike in everything get the same answer
    const key = JSON.stringify({ ...u, id: 0 });
    if (!known.has(key)) known.set(key, !refusal(g, [u], to, raid));
    return known.get(key);
  };
  return { able, rows: rows.map((r) => {
    const yes = r.units.filter(can);
    if (yes.length) able.add(r.key);
    return { ...r, units: [...yes, ...r.units.filter((u) => !can(u))] };
  }) };
}
/** Each row with the most of it that can go along with the numbers of the others now. */
const limits = (g, to, rows, raid) => rows.map((r) => ({ ...r, max: most(g, to, rows.filter((x) => x !== r), r, r.n, r.units.length, raid) }));

/**
 * What dropping a party (above) on `to` offers: { rows: [{ ...group, n, max }], left: the groups that can't go there, why }.
 * With no rows, `why` says why not. Land of a power the mover is at peace with also gives `peace`, that power, and
 * `mayDeclare`: whether war on it can be declared now.
 */
export function offer(g, to, group, { raid = false } = {}) {
  const from = group.length ? Object.keys(g.zones).find((z) => g.zones[z].units.includes(group[0].units[0])) : null;
  if (!from || from === to) return { rows: [], left: group, why: null };
  const { rows, able } = ableFirst(g, to, group, raid);
  const fitted = fit(g, to, rows, raid), going = fitted.filter((r) => r.n > 0 || able.has(r.key)), left = fitted.filter((r) => !going.includes(r));
  if (going.some((r) => r.n > 0)) return { rows: limits(g, to, going, raid), left, why: null };
  return { rows: [], left, ...whyNone(g, from, to, group, raid) };
}

function whyNone(g, from, to, group, raid) {
  if (raid) return { why: refusal(g, chosen(group), to, true) };
  const near = whyNot(g, group.flatMap((r) => r.units.map((u) => u.id)), from, to);
  if (!near) {
    const q = warFirst(g, from, to, group.flatMap((r) => r.units)), brief = q && `You are at peace with ${powerName(q, g)}`;
    return q ? { peace: q, mayDeclare: true, brief, why: `${brief}.` } : { why: `Can't reach ${zoneName(to)} this turn` };
  }
  const p = activePower(g), q = g.zones[to].owner, name = (x) => powerName(x, g);
  if (g.phase === 'combat' && getRules(g).politics && isLandZone(to) && q && sideOf(q) !== sideOf(p) && !atWar(g, p, q)) {
    const block = canDeclareWar(g, p, q);
    return { peace: q, mayDeclare: !block, brief: `You are at peace with ${name(q)}`, why: block ? `You are at peace with ${name(q)}. ${block}` : `You are at peace with ${name(q)}.` };
  }
  return { why: near };
}

/**
 * What dropping a party on a shore across the sea offers when one move won't do it: [{ way, rows, left }], the best way over
 * first: clear of enemy ships, then the one that brings the most units, then the shortest. Empty when it can't be done.
 */
export function landOffers(g, from, to, group) {
  const men = group.filter((r) => kindOf(g, r) === 'land'), total = (rows) => rows.reduce((n, r) => n + r.n, 0), risk = (w) => (w.warn ? 2 : 0) + (w.fight ? 1 : 0);
  const best = new Map(); // for each sea to land from, the shore's own best sea to load in
  for (const way of landings(g, from, men.flatMap((r) => r.units), to).get(to) ?? []) {
    const { rows, able } = ableFirst(g, to, men, way), fitted = fit(g, to, rows, way), going = fitted.filter((r) => r.n > 0 || able.has(r.key));
    if (!total(going)) continue;
    const left = [...group.filter((r) => !men.includes(r)), ...fitted.filter((r) => !going.includes(r))], old = best.get(way.sea);
    if (!old || total(going) > total(old.rows)) best.set(way.sea, { way, rows: going, left });
  }
  return [...best.values()].sort((a, b) => risk(a.way) - risk(b.way) || total(b.rows) - total(a.rows) || byCost(a.way, b.way))
    .map((o) => ({ ...o, rows: limits(g, to, o.rows, o.way) }));
}

/** The groups under `keys` as they are now, only the units in `ids`, each with how many are picked. */
export const rowsNow = (groups, keys, ids, pick) => keys.flatMap((k) => groups.filter((x) => x.key === k)).map((x) => {
  const units = x.units.filter((u) => ids.has(u.id));
  return { ...x, units, n: Math.min(pick[x.key] ?? 0, units.length) };
}).filter((r) => r.units.length);

/** Rows of the game as it is now, brought to what can go together, each with its most. */
export const recount = (g, to, rows, raid = false) => limits(g, to, fit(g, to, ableFirst(g, to, rows, raid).rows, raid), raid);
/** The rows after one is set to n. The others come down if they can't go along any more. */
export function setCount(g, to, rows, key, n, raid = false) {
  return limits(g, to, fit(g, to, rows.map((r) => (r.key === key ? { ...r, n: Math.max(0, Math.min(r.max, n)) } : r)), raid), raid);
}
/** Every row at the most that can go together. */
export const takeAll = (g, to, rows, raid = false) => limits(g, to, fit(g, to, rows.map((r) => ({ ...r, n: r.units.length })), raid), raid);

/** Why not every unit of a row can go along, in words; '' when they all can. */
export function short(g, to, rows, raid = false) {
  const r = rows.find((x) => x.max < x.units.length);
  if (!r) return '';
  const why = refusal(g, [...chosen(rows.filter((x) => x !== r)), ...r.units.slice(0, r.max + 1)], to, raid);
  if (r.max && /^No transport .* has room/.test(why ?? '')) return `The transports in ${zoneName(raid?.load ?? to)} have room for only ${r.max} of ${r.units.length} ${typeWord(g, r.type, r.units.length)}.`;
  return `${r.max ? `Only ${r.max}` : 'None'} of ${r.units.length} ${typeWord(g, r.type, r.units.length)} can go.${why ? ` For one more: ${why}` : ''}`;
}

// ---------- what it is called ----------

const SAME = new Set(['infantry', 'artillery', 'mech', 'cavalry']); // one and many are the same word
/** A unit type as it reads in a sentence: "infantry", "tank" or "tanks". */
export function typeWord(g, type, n) {
  const name = getRules(g).units[type].name.replace('Inf.', 'infantry').replace(/\b(?!AA\b)[A-Z]/g, (c) => c.toLowerCase());
  return n === 1 || SAME.has(type) ? name : `${name}s`;
}
/** "3 infantry and 1 tank"; more than two types are just counted. */
export function unitWords(g, rows) {
  const by = new Map();
  for (const r of rows) if (r.n > 0) by.set(r.type, (by.get(r.type) ?? 0) + r.n);
  const total = [...by.values()].reduce((a, n) => a + n, 0);
  if (by.size > 2) return `${total} units`;
  return [...by].map(([type, n]) => `${n} ${typeWord(g, type, n)}`).join(' and ');
}

/** What moving these rows does, in words: { kind: 'attack' or 'move', act: "Attack France", order: "Attack France with 3 infantry" }. */
export function words(g, p, from, to, rows, { raid = false, way = null } = {}) {
  const there = zoneName(to), units = chosen(rows), who = unitWords(g, rows), z = g.zones[to];
  const put = (kind, act, order) => ({ kind, act, order: units.length ? order : '' });
  const land = units.length > 0 && units.every((u) => kindOf(g, u) === 'land');
  if (way) {
    const { kind, act } = landWords(g, p, to);
    return put(kind, act, kind === 'attack' ? `Attack ${there} with ${who}` : `Land ${who} in ${there}`);
  }
  if (raid) return put('attack', `Bomb ${there}`, `Bomb ${there} with ${who}`);
  if (isSeaZone(to)) {
    if (land && isLandZone(from)) return put('move', `Load onto ships in ${there}`, `Load ${who} onto ships in ${there}`);
    if (g.phase === 'combat' && fightsAt(g, p, to, units)) return put('attack', `Attack in ${there}`, `Attack in ${there} with ${who}`);
  } else if (g.phase === 'combat' && isFoe(g, p, to)) {
    const verb = z.units.some((u) => u.owner === 'neutral' || atWar(g, p, u.owner)) ? 'Attack' : 'Take';
    return put('attack', `${verb} ${there}`, `${verb} ${there} with ${who}`);
  } else if (land && isSeaZone(from)) return put('move', `Land in ${there}`, `Land ${who} in ${there}`);
  return put('move', `Move to ${there}`, `Move ${who} to ${there}`);
}
/** What a landing in `to` across the sea is called: { kind, act }. */
export const landWords = (g, p, to) => (g.phase === 'combat' && isFoe(g, p, to)
  ? { kind: 'attack', act: `Attack ${zoneName(to)} by sea` } : { kind: 'move', act: `Land in ${zoneName(to)} by sea` });

/** The orders of a landing by these rows in words, for the panel: { list, along: who else is on the ships that sail }. */
export function steps(g, to, rows, way) {
  const units = chosen(rows);
  if (!units.length) return { list: [], along: '' };
  const { ships } = landing(g, units, to, way), at = way.load ?? Object.keys(g.zones).find((z) => g.zones[z].units.some((u) => u.id === ships[0]));
  const fleet = `${ships.length} ${typeWord(g, 'transport', ships.length)}`, sails = way.sea !== at;
  const others = sails ? g.zones[at].units.filter((u) => ships.includes(u.on) && !units.some((x) => x.id === u.id)) : [];
  const by = countTypes(others), n = others.length;
  return {
    list: [way.load ? `Load onto ${fleet} in ${zoneName(way.load)}` : '', sails ? `Sail ${way.load ? '' : `${fleet} `}to ${zoneName(way.sea)}` : '', `Land in ${zoneName(to)}`].filter(Boolean),
    along: n ? `${Object.entries(by).map(([type, m]) => `${m} ${typeWord(g, type, m)}`).join(' and ')} already aboard ${n === 1 ? 'sails' : 'sail'} along.` : '',
  };
}

/** Would these units attack in sea zone `to` once there? The engine's answer: lone submarines and transports may be left alone. */
function fightsAt(g, p, to, units) {
  if (!units.length) return isFoe(g, p, to);
  try { return seaFights(trial(g, units, to), p).some((f) => f.zone === to && f.attack); } catch { return isFoe(g, p, to); }
}

/** Who defends a place power p would attack, in a line: "Against 5 infantry"; '' where there is nothing to attack, and for a bombing raid, which the troops there take no part in. */
export function facing(g, p, to, { raid = false } = {}) {
  if (raid || g.phase !== 'combat' || !isFoe(g, p, to)) return '';
  const by = countTypes(g.zones[to].units.filter((u) => u.owner === 'neutral' || atWar(g, p, u.owner)));
  const who = Object.keys(getRules(g).units).filter((type) => by[type]).map((type) => `${by[type]} ${typeWord(g, type, by[type])}`).join(', ');
  if (!who) return 'Nobody defends it';
  const strict = isLandZone(to) && landStatus(g, to) === 'strict' ? `. The other strict neutrals will then lean to the ${sideOf(p) === 'axis' ? 'Allies' : 'Axis'}.` : '';
  return `Against ${who}${strict}`;
}

// ---------- what the pointer means ----------

/** The place meant by a pointer over all of these, from the top down: the first where a drop is allowed (`can`), or else the topmost. */
export const pointedAt = (zones, can) => zones.find(can) ?? zones[0] ?? null;

// ---------- at the edge of the map ----------

const EDGE = 44, FAST = 14; // how near the edge counts, and the most the map moves in a frame, in pixels
/** How far the map slides in this frame while something is held at x,y in a map w by h: [dx, dy], none away from the edges. */
export function edgePush(x, y, w, h) {
  const one = (v, size) => {
    const near = v < EDGE ? EDGE - v : v > size - EDGE ? size - EDGE - v : 0;
    return near ? Math.round((Math.max(-EDGE, Math.min(EDGE, near)) / EDGE) * FAST) || 0 : 0;
  };
  return [one(x, w), one(y, h)];
}

/** How many of the pieces at `units` a card of cw by ch at `spot` lies on, wholly or partly. */
export const covers = ([x, y], cw, ch, units) => units.filter((u) => u.x > x - 20 && u.x < x + cw + 20 && u.y > y - 20 && u.y < y + ch + 20).length;

/**
 * Where on a map w by h the card of a battle at `at` goes, cw by ch: [x, y]. Beside the battle, or in a corner of the map when
 * that keeps it off the routes there (`legs`, pairs of points) and off the player's units still to be moved (`units`).
 */
export function cardSpot({ at, w, h, cw, ch, legs = [], units = [] }) {
  const clamp = (v, most) => Math.max(10, Math.min(most, v)), gap = 46;
  const R = at.x + gap, L = at.x - cw - gap, below = at.y + gap / 2, above = at.y - ch - gap / 2; // beside it, then its corners, over and under it, and the map's corners
  const spots = [[R, at.y - ch / 2], [L, at.y - ch / 2], [R, below], [L, below], [R, above], [L, above], [at.x - cw / 2, at.y + gap], [at.x - cw / 2, at.y - ch - gap], [w, 0], [w, h], [0, 0], [0, h]]
    .map(([x, y]) => [clamp(x, w - cw - 10), clamp(y, h - ch - 10)]);
  const cost = ([x, y]) => { // the battle's own mark weighs most, then each quarter of a route and each piece under the card
    const hit = (p, pad = 0) => p.x > x - pad && p.x < x + cw + pad && p.y > y - pad && p.y < y + ch + pad;
    return (hit(at, 24) ? 100 : 0) + legs.reduce((n, [a, b]) => n + [0, 0.25, 0.5, 0.75].filter((t) => hit({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })).length, 0)
      + covers([x, y], cw, ch, units);
  };
  return spots.map((spot) => [cost(spot), spot]).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}

// ---------- the first step ----------

/** How to attack, for the head of the combat move panel; `peace` when the mover is at war with nobody, and so can't. */
export function howTo(g) {
  const p = activePower(g);
  if (!lonely(g, p)) return { peace: false, text: 'Drag a unit onto an enemy (outlined in red) and choose how many go. When all your attacks are set, press "Done: to battle".' };
  const may = ORDER.some((q) => sideOf(q) !== sideOf(p) && !canDeclareWar(g, p, q));
  return { peace: true, text: `${powerName(p, g)} is at peace with everybody, so it can't attack. ${may ? 'To attack, declare war first, here:' : 'It can\'t declare war yet either: press "Done" and move your units in non-combat.'}` };
}
