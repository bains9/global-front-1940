// The play page's small decisions, kept apart from the screen so that they can be tested.
// Everything here is in TripleA's own names; the page turns them into ours to draw.
import { UNIT, BASE, POWER } from './translate.mjs';
import { likely, percent } from '../js/dice.js';
import { BONUSES } from '../engine/bonuses.js';
import { RULESETS, houseRules } from '../engine/rules.js';

/** The order kinds are listed in: land, air, sea, as our own panels do. */
const ORDER = ['infantry', 'marine', 'artillery', 'mech_infantry', 'armour', 'aaGun', 'fighter', 'tactical_bomber', 'bomber', 'submarine', 'destroyer', 'cruiser', 'carrier', 'battleship', 'transport'];
const rank = (type) => { const i = ORDER.indexOf(type); return i < 0 ? ORDER.length : i; };

export const total = (counts) => Object.values(counts ?? {}).reduce((n, c) => n + c, 0);
const picked = (counts) => Object.fromEntries(Object.entries(counts ?? {}).filter(([, n]) => n > 0));

/** A seat's own units in a territory, by kind, without factories and bases: [{ type, ours, count }]. */
export function stackOf(board, name, seat) {
  const types = board?.[name]?.units?.[seat] ?? {};
  return Object.entries(types).filter(([type, n]) => !BASE[type] && n > 0)
    .map(([type, count]) => ({ type, ours: UNIT[type] ?? null, count }))
    .sort((a, b) => rank(a.type) - rank(b.type) || a.type.localeCompare(b.type));
}

const countOf = (list) => { const counts = {}; for (const u of list) counts[u.type] = (counts[u.type] ?? 0) + 1; return counts; };
const byRank = (a, b) => rank(a) - rank(b) || a.localeCompare(b);

/**
 * A seat's lines in a territory: each is something the person can pick there.
 *  - a kind of loose unit, picked by count:        { key: type, type, ours, count }
 *  - a ship that carries something, picked by id:   { key: 'ship:<id>', type, ours, count: 1, ids: [id], ship: n, holds: { type: count } }
 *    (what it holds goes where it goes)
 *  - units of one kind aboard a ship, picked by id: { key: 'aboard:<ship id>:<type>', type, ours, count, ids, on: n, carrier: the ship's type }
 *    (picked to land; left alone, they go with their ship)
 * `n` numbers the ships with something of the seat's about them, in the order the engine lists them.
 */
export function linesOf(board, name, seat) {
  const ships = (board?.[name]?.aboard ?? []).filter((s) => s.owner === seat || s.holds.some((u) => u.owner === seat));
  const loose = Object.fromEntries(stackOf(board, name, seat).map((u) => [u.type, u.count]));
  const full = [], troops = [];
  ships.forEach((s, i) => {
    const mine = s.holds.filter((u) => u.owner === seat);
    if (s.owner === seat) { full.push({ key: `ship:${s.ship}`, type: s.type, ours: UNIT[s.type] ?? null, count: 1, ids: [s.ship], ship: i + 1, holds: countOf(s.holds) }); loose[s.type] -= 1; }
    for (const type of Object.keys(countOf(mine)).sort(byRank)) {
      const ids = mine.filter((u) => u.type === type).map((u) => u.id);
      troops.push({ key: `aboard:${s.ship}:${type}`, type, ours: UNIT[type] ?? null, count: ids.length, ids, on: i + 1, carrier: s.type });
      loose[type] -= ids.length;
    }
  });
  const kinds = Object.entries(loose).filter(([, n]) => n > 0).sort((a, b) => byRank(a[0], b[0])).map(([type, count]) => ({ key: type, type, ours: UNIT[type] ?? null, count }));
  return [...kinds, ...full, ...troops];
}

/** Where a selection starts: everything picked but the units aboard, which go with their ship unless picked to land. */
export const startCounts = (lines) => Object.fromEntries(lines.map((l) => [l.key, l.on ? 0 : l.count]));

/**
 * When the page looks at its game again by the clock, in milliseconds; null when it waits to be told (in a room whose
 * line is up, the room says when something has changed).
 * `behind`: the page's copy of the record is shorter than the game's; `trouble`: what failed last, 'look' or 'act'
 * (an answer, a seat change), or null; `misses`: how many looks have failed in a row; `waiting`: others are playing;
 * `asked`: a question is open.
 * A copy that is behind is brought up to date at once, but only of a game that is running and can be reached: a look
 * that failed, or a rested game shown as a picture (which has no record yet), is never asked for in a hurry.
 * In a room every look reaches the game's program, which is kept running, and paid for, as long as it is asked
 * things. So a page left open asks nothing by itself: an answer that failed stays on the screen and is no reason to
 * look, and a look that keeps failing is tried later and later (5 s, 10 s, … 5 minutes) and after LOOK_TRIES not at
 * all, until the person asks or the room says something has changed.
 */
export const LOOK_TRIES = 8;
export function lookAgainIn({ inRoom, connected, running, behind, trouble, misses = 1, waiting, asked }) {
  const miss = trouble === 'look', catchUp = behind && running && !miss;
  if (inRoom && miss) return misses > LOOK_TRIES ? null : Math.min(300_000, 5000 * 2 ** (Math.max(1, misses) - 1));
  if (inRoom && connected && !catchUp) return null;
  return catchUp ? 50 : inRoom ? 5000 : waiting ? 700 : running && asked && !trouble ? 4000 : 3000;
}

/**
 * Draws only what it has not just drawn: `draw(thing)` is called for a thing other than the last one it drew, and not
 * again for the same one. The page makes its game anew each time the game moves, so the board's units are drawn then
 * and not for a selection, a count or a box that opens: drawing every unit again is the page's dearest work by far.
 * One that could not be drawn (it threw) is not taken as drawn.
 */
export function onlyNew(draw) {
  let last; // undefined: nothing drawn yet
  return (thing) => {
    if (thing === last) return;
    draw(thing);
    last = thing;
  };
}

/**
 * What goes along when a press on the map is dragged from a place: a count for each line, or null when it is the map
 * itself that moves. `picked`: what is already picked there, if anything. `piece`: the person's own unit piece that was
 * pressed, { type } in our names, with no type for a stack drawn as one disc; null on open ground, which takes along
 * only what is already picked.
 */
export function dragCounts(lines, picked, piece) {
  const have = (l) => Math.min(picked?.[l.key] ?? 0, l.count);
  const pick = lines.some((l) => have(l) > 0) ? Object.fromEntries(lines.map((l) => [l.key, have(l)])) : null;
  const kind = piece ? lines.filter((l) => !piece.type || l.ours === piece.type) : [];
  if (!kind.length) return pick;
  if (pick && kind.some((l) => pick[l.key] > 0)) return pick; // a piece of what is picked: the whole pick comes
  if (!piece.type) return startCounts(lines);
  const ashore = kind.some((l) => !l.on); // those aboard a ship come only when none of the kind is ashore: to land them
  return Object.fromEntries(lines.map((l) => [l.key, kind.includes(l) && (!l.on || !ashore) ? l.count : 0]));
}

/**
 * What a click on one of the person's own pieces picks, as the original has it: every unit of that kind there, in place
 * of what was picked (those aboard a ship only when none of the kind is loose there). With `add` (a shift-click): one
 * more of that kind on top of what is picked there. `piece`: { type } in our names; with no type (a stack drawn as one
 * disc) it takes what a click on the place takes. Null with no piece, or none of that kind there.
 */
export function clickCounts(lines, picked, piece, add = false) {
  if (!piece) return null;
  if (!piece.type) return lines.length ? startCounts(lines) : null;
  const kind = lines.filter((l) => l.ours === piece.type);
  if (!kind.length) return null;
  const loose = kind.some((l) => !l.on), mine = kind.filter((l) => !l.on || !loose);
  if (!add) return Object.fromEntries(lines.map((l) => [l.key, mine.includes(l) ? l.count : 0]));
  const counts = Object.fromEntries(lines.map((l) => [l.key, Math.min(picked?.[l.key] ?? 0, l.count)]));
  const next = mine.find((l) => counts[l.key] < l.count);
  if (next) counts[next.key]++;
  return counts;
}

/**
 * What a click on a place means while moving: 'go' (it is in reach of what is picked: point them at it), 'wait' (the
 * engine has not said yet where they can go: keep it, and point them at it if they can), or 'pick' (the stack there).
 * A second click on the place kept picks there at once. `sel`: { zone, aim: { zone } | null }; `reach`: { asking, entries }.
 */
export function clickMeans(zone, sel, reach) {
  if (sel && reach?.entries.has(zone)) return 'go';
  return sel && reach?.asking && zone !== sel.zone && zone !== sel.aim?.zone ? 'wait' : 'pick';
}

/**
 * What sending units to a place the engine offered would do: { kind: 'attack' | 'move', text }. `spot`: the place as
 * the page keeps it ({ battle, takes, load, unload }); `there`: its name; `attack`: attack moves are being made.
 */
export function dropWords(spot, there, attack) {
  const text = spot.load ? `Board ships in ${there}`
    : attack && spot.battle ? (spot.unload ? `Attack ${there} from the sea` : `Attack ${there}`)
    : attack && spot.takes.length ? (spot.unload ? `Land in ${there} and take it` : `Take ${there}`)
    : spot.unload ? `Land in ${there}` : `Move to ${there}`;
  return { kind: attack && !spot.load && (spot.battle || spot.takes.length > 0) ? 'attack' : 'move', text };
}

/** What the lines picked name, for an answer or an ask: { units?: { type: count }, ids?: [id] }; null if that is nothing. */
export function pickOf(lines, counts) {
  const units = {}, ids = [];
  for (const l of lines) {
    const n = Math.min(counts?.[l.key] ?? 0, l.count);
    if (n <= 0) continue;
    if (l.ids) ids.push(...l.ids.slice(0, n)); else units[l.type] = (units[l.type] ?? 0) + n;
  }
  if (!ids.length && !total(units)) return null;
  return { ...(total(units) ? { units } : {}), ...(ids.length ? { ids } : {}) };
}

/**
 * The answer that makes a move the engine offered with what is picked (from pickOf), or null if nothing is.
 * `raid`: what the bombers are to bomb (a unit id, or true for the engine's first choice). `ship`: the ship to board.
 */
export function moveAnswer(from, entry, pick, { raid = null, ship = null } = {}) {
  return pick ? { from, to: entry.to, ...(entry.via?.length ? { via: entry.via } : {}), ...pick, ...(raid ? { raid } : {}), ...(ship ? { ship } : {}) } : null;
}

// ---------------------------------------------------------------- placing: the box at the place
// The original's placing (js/placing.js) on this engine's answers. A spot is a place the engine offers for everything
// still to place, { at, max, kinds: { type: n } }: the kinds of it the place takes, how many of each, and the room it
// has for them together. Whether an order is allowed stays the engine's answer when it is given.

/**
 * The rows of the box where units are placed: [{ key, type, have, n, max }], one for each kind the place takes, in the
 * page's order of kinds. `want`, { type: n }, says how many are asked for: each kind gets what there is room for, the
 * first ones first. `have`: how many of it could go there; `max`: the most of it beside the others as they stand.
 */
export function putRows(spot, want = {}) {
  let room = spot?.max ?? 0;
  const rows = Object.keys(spot?.kinds ?? {}).filter((type) => spot.kinds[type] > 0).sort((a, b) => rank(a) - rank(b)).map((type) => {
    const have = spot.kinds[type], n = Math.max(0, Math.min(have, room, want[type] ?? 0));
    room -= n;
    return { key: type, type, have, n };
  });
  const used = rows.reduce((a, r) => a + r.n, 0);
  return rows.map((r) => ({ ...r, max: Math.max(0, Math.min(r.have, spot.max - (used - r.n))) }));
}
/** The kinds still to place, in the page's order of kinds. */
export const kindsToPlace = (toPlace) => Object.keys(picked(toPlace)).sort((a, b) => rank(a) - rank(b));
/** What is asked for when a kind is put on a place: all of it there is room for, and nothing of the others. */
export const putWant = (type) => ({ [type]: Infinity });
/** What "All" asks for: everything there is room for, the first kinds first. */
export const putAll = (spot) => Object.fromEntries(Object.keys(spot?.kinds ?? {}).map((type) => [type, Infinity]));
/**
 * What is asked for once row `key` is set to n: that row within the room left beside the others, which keep what they
 * have; a box with a single row never goes below one.
 */
export function putSet(rows, key, n) {
  return Object.fromEntries(rows.map((r) => [r.type, r.key === key ? Math.max(rows.length > 1 ? 0 : 1, Math.min(r.max, n)) : r.n]));
}
/** The words on the box's button: "Place 6 infantry and 1 tank in Germany"; with more than two kinds, "Place 10 units in Germany"; '' while nothing is chosen. */
export function putWords(rows, there, word) {
  const on = rows.filter((r) => r.n > 0), n = on.reduce((a, r) => a + r.n, 0);
  return !n ? '' : `Place ${on.length > 2 ? `${n} units` : and(on.map((r) => `${r.n} ${word(r.type, r.n)}`))} in ${there}`;
}
/** The answer that places what the rows say: { at, units }; null while nothing is chosen. */
export function putAnswer(spot, rows) {
  const units = Object.fromEntries(rows.filter((r) => r.n > 0).map((r) => [r.type, r.n]));
  return total(units) ? { at: spot.at, units } : null;
}
/** Under the rows, when the place cannot take all that could go there: "Germany can take 10 this turn." */
export const putNote = (spot, there) => (total(spot?.kinds) > (spot?.max ?? 0) ? `${there} can take ${spot.max} this turn.` : '');
/** Where a kind can go: the spots that take it. */
export const spotsFor = (places, type) => (places ?? []).filter((x) => (x.kinds?.[type] ?? 0) > 0);
/** One unit with nothing to choose about it: it just goes, with no box. */
export const putsAtOnce = (rows) => rows.length === 1 && rows[0].have === 1;
/**
 * What has been placed this turn, as the marks the map draws under a stack (the original's "+N new" plates): from the
 * placing question's `made`, { ourZone: { level: 'new', label, types: { ourKind: n }, owner } }. `zone(name)` and
 * `unit(type)` translate; a thing that is no unit of ours (a factory) is told by its name, when nothing else went there.
 */
export function placedMarks(made, { zone, unit, name, owner }) {
  const by = {};
  for (const m of made ?? []) { const id = zone(m.at); if (id) for (const [type, n] of Object.entries(m.units ?? {})) (by[id] ??= {})[type] = (by[id][type] ?? 0) + n; }
  return Object.fromEntries(Object.entries(by).map(([id, units]) => {
    const types = {};
    for (const [type, n] of Object.entries(units)) if (unit(type)) types[unit(type)] = (types[unit(type)] ?? 0) + n;
    const n = total(types);
    return [id, { level: 'new', label: n ? `+${n} new` : `New ${name(Object.keys(units)[0]).toLowerCase()}`, types, owner }];
  }));
}

const TROOPS = new Set(['infantry', 'marine', 'artillery', 'mech_infantry', 'armour']); // land units that take land: not the guns
/** The kinds that are land units: a landing across the sea is theirs alone. */
const LAND = new Set(['infantry', 'marine', 'artillery', 'mech_infantry', 'armour', 'aaGun']);

/** The lines a landing across the sea could take: loose land units on a shore, units aboard at sea. Never ships or planes. */
export const landingLines = (lines) => lines.filter((l) => LAND.has(l.type) && !l.ship);

/**
 * The engine's landings (its `landings` ask) as the page keeps them: Map of shore -> the ways over, one for each sea to
 * land from, the best first: no sea battle on the way, then the most aboard, then the shortest sail.
 */
export function landingWays(landings) {
  const room = (w) => (w.fits ? total(w.fits) : Infinity), better = (a, b) => a.fight - b.fight || room(b) - room(a) || a.steps - b.steps;
  const by = new Map();
  for (const w of landings ?? []) {
    if (!by.has(w.to)) by.set(w.to, []);
    const ways = by.get(w.to), at = ways.findIndex((x) => x.sea === w.sea);
    if (at < 0) ways.push(w); else if (better(w, ways[at]) < 0) ways[at] = w;
  }
  for (const ways of by.values()) ways.sort(better);
  return by;
}

/** The way over the sea to a place where the engine offers a landing: the one chosen, or the best; null where it offers none. */
const wayTo = (spot, way) => (spot.landing?.length ? way ?? spot.landing[0] : null);
/** Whether a line crosses the sea to a place: a land unit with no plain move there, where a landing is offered. What can walk there walks. */
const crosses = (spot, l) => !!spot.landing?.length && !spot.group && !spot.parts[l.key] && LAND.has(l.type) && !l.ship;

const TANK = 'armour', MECH = 'mech_infantry';
/**
 * The tanks and mechanized infantry picked, to be asked about as a pair besides the whole selection and each line:
 * { lines, counts }, with one mechanized infantry for each tank; null when there is no such pair, or the whole
 * selection is that pair already. Mechanized infantry blitz only beside tanks, and the engine says so only of a group.
 */
export function blitzPair(lines, counts) {
  const tank = lines.find((l) => l.key === TANK), mech = lines.find((l) => l.key === MECH);
  const t = tank ? Math.min(counts?.[TANK] ?? 0, tank.count) : 0, m = mech ? Math.min(counts?.[MECH] ?? 0, mech.count) : 0;
  if (!t || !m) return null;
  const others = lines.some((l) => l !== tank && l !== mech && (counts?.[l.key] ?? 0) > 0);
  if (!others && m <= t) return null;
  return { lines: lines.filter((l) => l === tank || l === mech), counts: { [MECH]: Math.min(m, t), [TANK]: t } };
}
/** How many tanks would go to a place where mechanized infantry get through only beside them (`spot.pair`, the pair's way): one may go with each. 0 where they need no tank. */
const tanksThrough = (spot, lines, counts) => {
  const tank = !spot.pair || spot.group || spot.parts[MECH] ? null : lines.find((l) => l.key === TANK);
  return tank ? Math.min(counts?.[TANK] ?? 0, tank.count) : 0;
};
/** The engine's entry a line goes to a place by: the pair's for mechanized infantry beside tanks, the way over the sea for a landing, else the selection's or its own. */
const entryFor = (spot, l, over, beside) => (l.key === MECH && beside > 0 ? spot.pair : crosses(spot, l) ? over : spot.group ?? spot.parts[l.key] ?? (l.key === TANK ? spot.pair : undefined));

/**
 * How many of each line would go to a place: { key: count }. `spot` is { group: entry | null, parts: { key: entry } }:
 * where the engine says the whole selection can go together, all of it goes; else each line that can get there by
 * its own way. Boarding takes only as many as the engine says fit (`fits`, by kind).
 *
 * `fits` holds for the units of one ask taken together. So where there is no entry for the whole selection, a
 * boarding place takes one line only (each line's `fits` was worked out as if the ships were empty, and they cannot
 * be added up), and nothing else goes there under "Board ships".
 *
 * Where the engine offers a landing across the sea (`spot.landing`, the ways over), the land units picked that have
 * no plain move there cross by `way`, or by the best of the ways. Planes picked with them fly, by their own move.
 *
 * Where mechanized infantry have no move of their own but the pair of them and tanks has (`spot.pair`: a blitz), one
 * goes beside each tank that goes.
 */
export function goingTo(spot, lines, counts, way = null) {
  const going = {}, over = wayTo(spot, way), beside = tanksThrough(spot, lines, counts);
  const boardingApart = !spot.group && Object.values(spot.parts).some((entry) => entry.fits);
  for (const l of lines) {
    // across the sea, as many as the engine says go aboard for this way over; beside tanks, one for each; else by the line's own plain move
    const entry = entryFor(spot, l, over, beside);
    if (!entry || (boardingApart && (!entry.fits || Object.keys(going).length))) continue;
    const n = Math.min(counts?.[l.key] ?? 0, l.count, entry === spot.pair && l.key === MECH ? beside : Infinity, entry.fits ? entry.fits[l.type] ?? 0 : Infinity);
    if (n > 0) going[l.key] = n;
  }
  return going;
}

/**
 * The orders that move a selection to a place: one order for the whole selection where the engine says the group can
 * go together (tanks and mechanized infantry blitz only as one group), else one order for each line. A landing across
 * the sea is one order, which the engine makes as its two or three moves or not at all.
 */
export function ordersFor(spot, from, lines, counts, way = null) {
  const going = goingTo(spot, lines, counts, way), chosen = lines.filter((l) => going[l.key]);
  if (!chosen.length) return [];
  if (spot.group) return [moveAnswer(from, spot.group, pickOf(chosen, going))];
  // the landing first: if the engine refuses it, nothing else has gone either
  const w = wayTo(spot, way), men = chosen.filter((l) => crosses(spot, l));
  const landing = men.length ? [{ from, to: w.to, ...pickOf(men, going), landing: { ...(w.load ? { load: w.load } : {}), sea: w.sea, ...(w.via?.length ? { via: w.via } : {}) } }] : [];
  // mechanized infantry that get through only beside tanks go with them, in one order
  const duo = tanksThrough(spot, lines, counts) > 0 && going[MECH] ? chosen.filter((l) => l.key === MECH || l.key === TANK) : [];
  const together = duo.length ? [moveAnswer(from, spot.pair, pickOf(duo, going))] : [];
  return [...landing, ...together, ...chosen.filter((l) => !men.includes(l) && !duo.includes(l)).map((l) => moveAnswer(from, spot.parts[l.key] ?? spot.pair, pickOf([l], going)))];
}

/** What was picked stays picked only when the last answer was refused: the person tries again from where they were. */
export const staysPicked = (question) => refusal(question) !== null;

/**
 * What a question's own panel starts from, known from the question alone: { placing: { type } } for a placing (the
 * kind picked to begin with: the first still to place), { losing: { killed, hit } } for losses (the engine's own
 * suggestion), {} for any other. The page sets these the moment a question comes, so that its panel can always be drawn: also while the
 * page is still catching up with the record, when the rest of taking the question up is put off to the next look.
 */
export function startPicks(q) {
  if (q?.kind === 'place') return { placing: { type: kindsToPlace(q.toPlace)[0] ?? null } };
  if (q?.kind === 'losses') { const tough = lossesChoice(q).tough; return { losing: { killed: tough.length ? {} : lossesStart(q), hit: [...tough].slice(0, q.hits) } }; }
  return {};
}

/** The engine's own line about a throw of dice, as faces (1 to 6) and which of them hit; null if it holds no dice. */
export function diceWords(text) {
  const rolls = [...String(text ?? '').matchAll(/Die roll: (\d+) rolled at: (\d+) type: (HIT|MISS)/g)].map((m) => ({ face: Number(m[1]) + 1, hit: m[3] === 'HIT' }));
  return rolls.length ? { rolls, hits: rolls.filter((r) => r.hit).length } : null;
}

/** Words ended as a sentence: one full stop, also where the last word is short for something ("Mechanized Inf."). */
export const sentence = (text) => `${text.replace(/\.$/, '')}.`;

/** "3 Infantry, 1 Tank": what is picked, in words. `name` turns a kind into its name. */
export const unitWords = (counts, name) => Object.entries(picked(counts)).sort((a, b) => rank(a[0]) - rank(b[0])).map(([type, n]) => `${n} ${name(type)}`).join(', ') || 'nothing';

/**
 * What is picked on each line, in words: "1 Cruiser, Transport 1 with 2 Infantry aboard", "2 Infantry off Transport 1".
 * `bare` names a ship without what it carries (for ships that stay while units aboard them may be going).
 */
export function lineWords(lines, counts, name, bare = false) {
  const words = [];
  for (const l of lines) {
    const n = Math.min(counts?.[l.key] ?? 0, l.count);
    if (n <= 0) continue;
    if (l.ship) words.push(bare ? `${name(l.type)} ${l.ship}` : `${name(l.type)} ${l.ship} with ${unitWords(l.holds, name)} aboard`);
    else if (l.on) words.push(`${n} ${name(l.type)} off ${name(l.carrier)} ${l.on}`);
    else words.push(`${n} ${name(l.type)}`);
  }
  return words.join(', ') || 'nothing';
}

/** Who stands against a mover in a place: the fighting units of every seat that is neither the mover nor a friend, { type: n }. Factories and bases are not counted. */
export function standingAgainst(board, name, seat, friend = () => false) {
  const out = {};
  for (const other of Object.keys(board?.[name]?.units ?? {})) {
    if (other === seat || friend(other)) continue;
    for (const u of stackOf(board, name, other)) out[u.type] = (out[u.type] ?? 0) + u.count;
  }
  return out;
}

/**
 * What the box at the drop point shows (the original's how-many box) for units pointed at a place the engine offered:
 * { kind: 'attack' | 'move', title, against, order, rows: [{ key, type, name, n, max }], note }.
 * `spot`: the place as the page keeps it; `there`: its name; `attack`: attack moves are being made; `lines`: the stack
 * (linesOf); `counts`: what is picked; `keys`: the lines the box was opened for, which keep their rows at none;
 * `name`: a kind's name for a row; `word(type, n)`: a kind in a sentence ("tanks"); `defenders`: { type: n } standing
 * there against the mover, or null to leave them unsaid; `raid`: the bombers go to bomb, fighters that may escort them
 * fly along, and nobody else goes.
 * `order` is the words on the button, '' while nothing goes; `note` says who of the picked stays behind.
 * For land units that cross the sea to it (`spot.landing`): `way` is the way over the person chose (the best, if none),
 * `place` names a sea; `steps` are its orders in words, `ways` the seas to land from when there is a choice
 * ({ on, list: [{ key, name }] }), `warn` the sea battle that comes first. Null, null and '' for any other move.
 */
export function dropView({ spot, there, attack, lines, counts, keys, name, word, defenders = null, raid = false, way = null, place = (n) => n, joins = false }) {
  const over = keys.some((key) => lines.some((l) => l.key === key && crosses(spot, l))) ? wayTo(spot, way) : null; // the way over the sea, when the box is for a landing
  const going = goingTo(spot, lines, counts, way), beside = tanksThrough(spot, lines, counts);
  if (raid) for (const l of lines) if (!inRaid(spot, l)) delete going[l.key];
  const staying = Object.fromEntries(lines.map((l) => [l.key, Math.min(counts?.[l.key] ?? 0, l.count) - (going[l.key] ?? 0)]).filter(([, n]) => n > 0));
  const kindsOf = (test) => { const kinds = {}; for (const l of lines) if (going[l.key] && test(l)) kinds[l.type] = (kinds[l.type] ?? 0) + going[l.key]; return kinds; };
  const by = kindsOf(() => true);
  const said = (kinds, sep) => Object.keys(kinds).filter((t) => kinds[t] > 0).sort(byRank).map((t) => `${kinds[t]} ${word(t, kinds[t])}`).join(sep);
  const sum = total(by), who = Object.keys(by).length > 2 ? `${sum} units` : said(by, ' and ');
  // a raid: who bombs, and who flies with them as escorts; with no bomber in the box it is an escort for a raid sent by another move
  const bombs = raid ? kindsOf((l) => !!spot.parts[l.key]?.raid) : {}, escorts = raid ? kindsOf((l) => !spot.parts[l.key]?.raid) : {};
  const escort = raid && !keys.some((key) => spot.parts[key]?.raid), flown = total(escorts) ? `${said(escorts, ' and ')} as ${total(escorts) === 1 ? 'escort' : 'escorts'}` : '';
  const plain = dropWords(spot, there, attack), kind = raid ? 'attack' : plain.kind, title = raid ? (escort ? `Escort the raid on ${there}` : `Bomb ${there}`) : plain.text;
  const order = !sum ? '' : raid ? (total(bombs) ? `Bomb ${there} with ${said(bombs, ' and ')}${flown ? `, ${flown}` : ''}` : `Escort the raid on ${there} with ${said(escorts, ' and ')}`)
    : spot.load ? `Board ${who} onto ships in ${there}`
    : kind === 'attack' ? `${title} with ${who}` : spot.unload ? `Land ${who} in ${there}` : `Move ${who} to ${there}`;
  const against = raid || kind !== 'attack' || !defenders ? '' : total(defenders) ? `Against ${said(defenders, ', ')}` : spot.battle ? '' : 'Nobody defends it';
  const rows = keys.map((key) => lines.find((l) => l.key === key)).filter(Boolean).map((l) => {
    const entry = entryFor(spot, l, over, beside), max = Math.min(l.count, entry === spot.pair && l.key === MECH ? beside : Infinity, entry?.fits ? entry.fits[l.type] ?? 0 : Infinity);
    return { key: l.key, type: l.type, name: l.ship ? `${name(l.type)} ${l.ship}` : l.on ? `${name(l.type)} aboard ${name(l.carrier)} ${l.on}` : name(l.type), n: Math.min(counts?.[l.key] ?? 0, max), max };
  });
  const note = total(staying) ? sentence(`Staying: ${lineWords(lines, staying, name, true)}${spot.load ? ' (the ships there have no more room, or these cannot board)' : over ? ' (the ships have no more room, or these cannot make a landing)' : ''}`) : '';
  const fleet = over && `${over.ships.length} ${word('transport', over.ships.length)}`;
  const steps = over ? [over.load ? `Load onto ${fleet} in ${place(over.load)}` : '', over.steps > 0 ? `Sail ${over.load ? '' : `${fleet} `}to ${place(over.sea)}` : '', `Land in ${there}`].filter(Boolean) : null;
  const ways = over && spot.landing.length > 1 ? { on: over.sea, list: spot.landing.map((w) => ({ key: w.sea, name: place(w.sea) })) } : null;
  const warn = over?.fight ? `The sea battle in ${place(over.sea)} comes first: they land only if you win it.` : '';
  // a neutral that leans to this side goes over to whoever's troops walk in, at once (the engine's own rule); planes alone do not win it
  const joined = joins && !attack && Object.keys(by).some((type) => TROOPS.has(type) && by[type] > 0) ? `${there} becomes yours as they arrive.` : '';
  return { kind, title, against, order, rows, note, steps, ways, warn, joins: joined };
}

const byType = (question) => { const kinds = {}; for (const u of question.from) (kinds[u.type] ??= []).push(u.id); return kinds; };

/** How many of each kind the engine suggests losing: where the person's choice starts. */
export function lossesStart(question) {
  const suggested = new Set(question.suggested ?? []);
  return Object.fromEntries(Object.entries(byType(question)).map(([type, ids]) => [type, ids.filter((id) => suggested.has(id)).length]));
}
export const lossesOk = (counts, question) => total(counts) === question.hits && Object.entries(byType(question)).every(([type, ids]) => (counts[type] ?? 0) <= ids.length);

/** The answer for a choice of losses by kind: the units the engine suggested go first. */
export function lossesAnswer(question, counts) {
  const suggested = new Set(question.suggested ?? []);
  const killed = [];
  for (const [type, ids] of Object.entries(byType(question))) {
    const first = [...ids.filter((id) => suggested.has(id)), ...ids.filter((id) => !suggested.has(id))];
    killed.push(...first.slice(0, counts[type] ?? 0));
  }
  return { killed };
}

/** Names one ask: a reply is only used if the question and the selection are still these. */
export const reachKey = (id, from, counts) => JSON.stringify([id, from, Object.entries(picked(counts)).sort((a, b) => a[0].localeCompare(b[0]))]);

/** Why the last answer was refused, or null if it was not. */
export const refusal = (question) => (typeof question?.last === 'string' && question.last.startsWith('refused:') ? question.last.slice(8).trim() : null);

// ---------------------------------------------------------------- the table: who sits where

/** The nine powers in turn order. The UK's row stands for both of TripleA's British players. */
export const SEAT_ROWS = [
  { power: 'germany', players: ['Germans'] }, { power: 'ussr', players: ['Russians'] }, { power: 'japan', players: ['Japanese'] },
  { power: 'usa', players: ['Americans'] }, { power: 'china', players: ['Chinese'] }, { power: 'uk', players: ['British', 'UK_Pacific'] },
  { power: 'italy', players: ['Italians'] }, { power: 'anzac', players: ['ANZAC'] }, { power: 'france', players: ['French'] },
];
/**
 * The turn as the original's "Your turn" notice reads one (js/alert.js, turnNews): { round, turn, order, winner }, from
 * the engine's step and the powers in the order the page lists them. Null where the step is no such power's (the
 * round's end, a neutral's step) or there is no game: the notice then stays as it was.
 */
export function turnOf(state, players) {
  const player = state?.step?.player ?? null, turn = players.indexOf(player);
  return turn < 0 ? null : { round: state.step.round, turn, order: players, winner: state.over ? true : null };
}
// ---------------------------------------------------------------- chat (the original's, js/game.js renderFeed)
const CHAT_KEPT = 200, CHAT_SHOWN = 120; // as many lines as the room keeps (src/room.js); as many as the original shows
/** The chat after a word from the room: the whole of it on arriving (`chat`), then a line at a time (`line`). */
export function takeChat(chat, m) {
  if (Array.isArray(m?.chat)) return m.chat.slice(-CHAT_KEPT);
  return m?.line ? [...chat, m.line].slice(-CHAT_KEPT) : chat;
}
/** The chat's lines for the panel: [{ key, who, text }], who with the power they play. `powerName(power)`: its name, or null. */
export function chatLines(chat, powerName) {
  return (chat ?? []).slice(-CHAT_SHOWN).map((l) => ({ key: `${l.at}|${l.name}|${l.text}`, who: `${l.name}${l.power && powerName(l.power) ? ` (${powerName(l.power)})` : ''}`, text: l.text }));
}
/** How many lines others have written since this person last had the chat open (`seenAt`: the time of the last line seen). */
export const chatUnseen = (chat, seenAt, me) => (chat ?? []).filter((l) => l.at > seenAt && l.name !== me).length;
/** The chat tab's words: "Chat", "Chat (4)", "Chat (4) · 2 new". */
export const chatLabel = (n, unseen) => `Chat${n ? ` (${n})` : ''}${unseen ? ` · ${unseen} new` : ''}`;

/**
 * What the banner over the map says of the connection (the original's "Connection lost. Reconnecting…", js/main.js),
 * or null when there is nothing to say. `lineDown`: the line to the room is down; `lookFailing`: looks at the game
 * fail; `gaveUp`: they are no longer tried by the clock; `gone`: the game was deleted.
 */
export function connectionWords({ lineDown, lookFailing, gaveUp, gone }) {
  if (gone || !(lineDown || lookFailing)) return null;
  // (a line that is down is opened again for as long as it takes, and a look follows when it is up: only looks that fail with no line trying are left to the person)
  return gaveUp && !lineDown ? 'The game cannot be reached. Press Try again in a moment.' : 'Connection lost. Reconnecting…';
}

/**
 * Going back into the phase before (the keeper's `before`; the original's "Back to Combat"): what its button says, what
 * is asked first, and what is said while it happens. Null for a step that is none of a turn's phases.
 * @param step  the engine's name for the step gone back into, such as "germansCombatMove"
 */
export function beforeWords(step) {
  const name = String(step ?? '');
  const to = /Purchase$/.test(name) ? ['buying', 'What you bought is put back, and you buy again.']
    : /Politics$/.test(name) ? ['war and peace', 'You are asked again whether to declare war.']
      : /NonCombatMove$/.test(name) ? ['the moves', 'They stand as you left them: only ending them is undone.', 'your moves']
        : /CombatMove$/.test(name) ? ['the attack moves', 'They stand as you left them: only ending them is undone.', 'your attack moves'] : null;
  return to && { button: `Back to ${to[0]}`, ask: `Go back to ${to[2] ?? to[0]}?\n\n${to[1]} Nothing has been rolled since, so nothing is lost.`, saying: `Going back to ${to[0]}…` };
}
/**
 * What the undo key does (the original's U and Ctrl+Z): on one's own question it takes back the newest thing done in
 * this phase, if that can be taken back; with nothing done in it, it goes back into the phase before, where that is
 * open. { undo: the made entry } | { before: step } | null.
 */
export function undoKey({ mine, made, before }) {
  if (!mine) return null;
  const last = made?.at(-1);
  if (last) return last.canUndo ? { undo: last } : null;
  return before ? { before: before.step } : null;
}

/**
 * What the panel says of seats while a game is played (the original's keptCard and waitingCard, js/game.js):
 * { kept, waiting }.
 *  - `kept`: the powers a computer is keeping for this person, in the order they play: they are taken back together;
 *  - `waiting`: of the seat whose turn it is, unless it is this person's own to play:
 *    { power, state, name, forWhom, theirs, take, give, standIn }
 *      state    'open' nobody holds it, and the game waits; 'away' its player is not at the page; 'here' they are;
 *               'computer' a computer's own seat; 'keeping' a computer plays it for someone (`forWhom`: their name, or 'you')
 *      theirs   every seat that player holds: a computer takes them over together
 *      take     anyone here may take an open seat;  give  the host may seat a computer on an open seat;
 *      standIn  the host may let a computer play for one who is away
 * @param seats  the room's seats by power, as it tells a page (null: open)
 * @param order  our powers in the order they play;  mover  the power whose turn it is
 */
export function seatNews(seats, { order, mover, isHost }) {
  if (!seats) return { kept: [], waiting: null };
  const kept = order.filter((id) => seats[id]?.bot && seats[id].yours), s = mover ? seats[mover] ?? null : undefined;
  if (s === undefined || s?.mine) return { kept, waiting: null };
  const state = !s ? 'open' : s.bot ? (s.for ? 'keeping' : 'computer') : s.online ? 'here' : 'away';
  return { kept, waiting: { power: mover, state, name: s?.name ?? null, forWhom: state === 'keeping' ? (s.yours ? 'you' : s.for) : null,
    theirs: s && !s.bot ? order.filter((id) => seats[id] && !seats[id].bot && seats[id].player === s.player) : [],
    take: state === 'open', give: state === 'open' && !!isHost, standIn: state === 'away' && !!isHost } };
}
/** What is asked before a computer is given a seat: for someone who is away (`who`), or on a seat nobody holds. The original's words. */
export function handOverAsk(names, who) {
  const all = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return who ? `Let the computer play ${all} for ${who}?\n\nIt plays this turn at once, and every turn after it until ${who} takes over again. Its turns can't be undone.`
    : `Let the computer play ${all}?\n\nNobody holds this seat. The computer plays this turn at once, and every turn after it. Its turns can't be undone.`;
}

/**
 * The menu's lines, in the original's order (js/game.js toggleMenu): [{ id, label, on?, radio? } | { rule: true }].
 * `on`: a switch, and whether it is on; `radio`: one of a set of which one is on (the map's looks). A part with nothing
 * in it leaves no rule behind.
 * @param recap   there is a "since your last turn" card to open again
 * @param inRoom  the page is a game's room, which has a link to invite with
 * @param skins   the map's looks, [[key, name]], and `skin` the one in use
 */
export function menuOf({ recap, inRoom, skins, skin, sound, dice, follow, install = false }) {
  const parts = [
    [recap && { id: 'recap', label: 'What happened since my last turn' }, inRoom && { id: 'invite', label: 'Copy invite link' }],
    skins.map(([key, name]) => ({ id: `skin:${key}`, label: `${name} map`, radio: true, on: skin === key })),
    [{ id: 'chime', label: "Chime when it's my turn", on: !!sound }, { id: 'dice', label: 'Throw the dice on screen', on: !!dice }, { id: 'follow', label: "Show the computers' turns", on: !!follow }],
    [install && { id: 'install', label: 'Install the game' }, { id: 'home', label: 'Leave to home screen' }]].map((part) => part.filter(Boolean)).filter((part) => part.length);
  return parts.flatMap((part, i) => (i ? [{ rule: true }, ...part] : part));
}

/**
 * How a game that has ended ended (the original's win screen, js/game.js `result`): { text, side, round, powers, mine },
 * or null while it is being played.
 *  - `text`: "The Allies win", "The Axis win", or "The game is over" where nobody won or the winners are of no one side;
 *  - `round`: the last round played. The engine's own step has gone on to the next round by then, so it is the round
 *    of the record's last step (`lastRound`), or the one before the engine's;
 *  - `powers`: the winners as our powers, each once, in the order they play;
 *  - `mine`: 'won' or 'lost' for a person who held a seat, null for one who did not or where nobody won.
 * @param side   (player) => 'axis' | 'allies' | null
 * @param power  (player) => our power, or null for a player of the engine's that is none of ours
 * @param order  our powers in the order they play
 * @param mine   the engine's players this person holds
 */
export function resultOf(state, { side, power, order, mine, lastRound }) {
  if (!state?.over) return null;
  const winners = state.winners ?? [], sides = new Set(winners.map(side).filter(Boolean)), won = sides.size === 1 ? [...sides][0] : null;
  const round = lastRound ?? Math.max(1, (state.step?.round ?? 1) - 1), held = new Set(winners.map(power).filter(Boolean));
  return { text: won === 'allies' ? 'The Allies win' : won === 'axis' ? 'The Axis win' : 'The game is over', side: won, round,
    powers: won ? order.filter((id) => held.has(id)) : [], mine: won && mine.length ? (mine.some((player) => side(player) === won) ? 'won' : 'lost') : null };
}

/**
 * The battles among `ids` that a turn which has just ended fought: those its players attacked in and that no earlier
 * turn was given. They are marked in `given`. A battle fought later in the same place by another power is not this
 * turn's; nor is one this power fights there a round later, once this turn has its own.
 * @param starts  each battle's opening event by its id: { attacker, at }
 */
export function battlesOfTurn(ids, starts, players, given) {
  const own = [...new Set(ids)].filter((id) => !given.has(id) && players.includes(starts.get(id)?.attacker));
  for (const id of own) given.add(id);
  return own;
}
/**
 * Which rules a game is played by, for the tag on the map (the original's, js/game.js rulesTag): { name, by, blurb }.
 * @param file     'standard' (our own Standard) or 'balanced' (TripleA's own file, which games made before ours play)
 * @param options  the host's switches, as the room keeps them
 */
export function rulesOf(file, options) {
  if (file !== 'standard') return { name: 'Global 1940 Balanced', by: 'TripleA\'s own rules file', blurb: 'This game was made before the new engine had our Standard rules. It plays TripleA\'s own rules for Global 1940, in their Balanced version, to its end.' };
  const house = houseRules('standard', options);
  return { name: RULESETS.standard.name, by: house.length ? `House rules: ${house.join(', ')}` : null, blurb: RULESETS.standard.blurb };
}
/** Our own words for a player's `n`th bonus in our Standard (engine/bonuses.js), or null where our list has none. */
export const ourBonus = (player, n) => BONUSES.standard[POWER[player]]?.[n - 1]?.text ?? null;
/**
 * A bonus in plain words, from the rules file's own name for it: "objectiveAttachment_Germans_1_Trade_with_Russia" →
 * "Trade with Russia". The file's names begin with what kind of thing it is, the player and a number; the rest is the
 * name. A name of another shape is shown as it is. In a game on our Standard (`standard`) the number is the bonus's
 * place in our own list for that power (engine/bonuses.js), and it is told in our own words.
 */
export function bonusName(name, standard = false) {
  const [, player, n, called] = /^(?:objective|trigger)Attachment_(.*?)_(\d+)_(.+)$/.exec(name) ?? [];
  const ours = standard && ourBonus(player, n);
  if (ours) return ours;
  const rest = called ?? name;
  return rest.replace(/_/g, ' ').replace(/ (Or|And|Of|The|In|With|At|To) /g, (m) => m.toLowerCase());
}
/**
 * What a player collects as its turn ends, as the engine reckons it now (state.collect, state.objectives; the original's
 * "Income" section, js/game.js): { land, total, other, held, atRisk, raided, bonuses: [{ text, value, met }] }.
 * `other`: income the list of bonuses does not explain; `held`: it has its capital (without it, nothing is collected);
 * `atRisk`: the most enemy ships in its convoy zones (`raided`, in the engine's names) can take, the dice not yet
 * thrown. `standard`: a game on our Standard, whose bonuses have our own words. Null where the engine has not said.
 */
export function incomeOf(state, player, standard = false) {
  const c = state?.collect?.[player];
  if (!c) return null;
  const bonuses = (state.objectives?.[player] ?? []).map((b) => ({ text: bonusName(b.name, standard), value: b.value, met: !!b.met }));
  const held = c.capital !== false, met = bonuses.reduce((n, b) => n + (b.met ? b.value : 0), 0);
  return { land: c.land, total: c.total, other: held ? c.total - c.land - met : 0, held, atRisk: c.atRisk ?? 0, raided: c.raided ?? [], bonuses };
}
/** What ending the turn collects, for its last button: "collect 40 PUs". Empty where the engine has not said. */
export function collectWords(inc) {
  if (!inc) return '';
  if (!inc.held) return 'no income this turn';
  return `collect ${inc.atRisk ? 'up to ' : ''}${inc.total} PU${inc.total === 1 ? '' : 's'}`;
}

/** The five phases of a turn in the top bar's words (the original's), and where the engine's steps between them fall. */
const BAR = [['purchase', 'Purchase'], ['combat', 'Combat'], ['battle', 'Battles'], ['noncombat', 'Non-combat'], ['place', 'Place units']];
/** How far through the bar a step is: the index of the phase being played; a half for a step between two; -1 before them all. */
function barAt(step) {
  switch (step.phase) {
    case 'purchase': return 0;
    case 'politics': return 0.5;
    case 'move': return /NonCombat/i.test(step.name ?? '') ? 3 : 1;
    case 'battle': return 2;
    case 'place': case 'placeNoAirCheck': return 4;
    case 'endTurn': return 4.5;
    default: return -1;
  }
}
/**
 * The top bar's turn strip and phase bar (the original's, js/game.js renderTop), from the engine's step:
 * { round, chips: [{ power, on, done, mine }], phases: [{ id, name, on, past }] }. `rows`: the powers in the order
 * they play, each with its engine players (SEAT_ROWS). A step that is no power's (the round's end) lights nobody, and
 * everybody has been. Null with no step.
 */
export function turnStrip(step, rows, mine) {
  if (!step) return null;
  const now = rows.findIndex((r) => r.players.includes(step.player)), at = barAt(step);
  return { round: step.round,
    chips: rows.map((r, i) => ({ power: r.power, on: i === now, done: now < 0 || i < now, mine: r.players.some(mine) })),
    phases: BAR.map(([id, name], i) => ({ id, name, on: i === at, past: i < at })) };
}
/** What a seat can be given to. */
export const SEAT_KINDS = [
  { kind: 'me', label: 'Me' }, { kind: 'other', label: 'Another person' },
  { kind: 'our-hard', label: 'Our Hard computer' }, { kind: 'our-normal', label: 'Our Normal computer' }, { kind: 'our-easy', label: 'Our Easy computer' },
  { kind: 'hard', label: 'TripleA\'s Hard computer' }, { kind: 'fast', label: 'TripleA\'s Fast computer' }, { kind: 'easy', label: 'TripleA\'s Easy computer' },
  { kind: 'none', label: 'Nobody' },
];
/** The table a new game starts from: this person as Germany, TripleA's Hard in the other seats. */
export const defaultRows = () => SEAT_ROWS.map((r) => ({ power: r.power, kind: r.power === 'germany' ? 'me' : 'hard', name: '' }));

/** The call that starts a game, from the table's rows ([{ power, kind, name? }]) and this tab's name. */
export function tableBody(rows, me, research) {
  const seats = {}, people = {};
  for (const row of rows) {
    for (const player of SEAT_ROWS.find((r) => r.power === row.power)?.players ?? []) {
      if (row.kind === 'me') { seats[player] = 'person'; people[player] = me; }
      else if (row.kind === 'other') { seats[player] = 'person'; people[player] = row.name?.trim() || 'Player 2'; }
      else seats[player] = row.kind;
    }
  }
  return { seats, people, options: { 'Tech Development': !!research } };
}

/**
 * Who holds a seat, from what the bridge says of the game: { kind, name, mine, canChange }.
 * A person's seat with no name is anybody's at the table. A seat can change hands only if it is a person's or one of
 * our own computer players'.
 */
export function whoHolds(info, player, me) {
  const kind = info?.seats?.[player] ?? 'person';
  const name = kind === 'person' ? info?.people?.[player] ?? null : null;
  return { kind, name, mine: kind === 'person' && (!name || name === me), canChange: kind === 'person' || kind.startsWith('our-') };
}
export const holderWords = (kind, name) => (kind === 'person' ? name ?? 'A person' : SEAT_KINDS.find((k) => k.kind === kind)?.label ?? kind);

// ---------------------------------------------------------------- every question has an answer

const and = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** The plain answer to a question: the same table as the bridge's, kept here so that the page imports nothing of it. */
export function plainAnswer(q) {
  switch (q?.kind) {
    case 'purchase': return { buy: {} };
    case 'battle': return { fight: q.battles?.[0]?.at, type: q.battles?.[0]?.type };
    case 'losses': return { suggested: true };
    case 'retreat': return { stay: true };
    case 'confirm': return { yes: true };
    case 'pickPlace': return { place: q.places?.[0] ?? null };
    case 'pickUnits': return { ids: [] };
    default: return { done: true };
  }
}

export const researchAnswer = (chart, buy) => (chart ? { roll: { chart, buy } } : { done: true });
export const battleAnswer = (battle) => ({ fight: battle.at, type: battle.type });
export const pickPlaceAnswer = (place) => ({ place: place ?? null });

/** What a political action does, in plain words. `name` gives a player's name. */
export function politicsWords(action, seat, name) {
  const wars = (action?.changes ?? []).filter((c) => c.to === 'War');
  const mine = wars.filter((c) => c.a === seat || c.b === seat).map((c) => (c.a === seat ? c.b : c.a));
  // by name, each once: a power of two players (the UK) is one power to a person
  const whom = [...new Set((mine.length ? mine : wars.map((c) => c.b)).map(name))];
  const cost = action?.cost > 0 ? ` (${action.cost} PUs)` : '';
  if (whom.length) return `Go to war with ${and(whom)}${cost}`;
  return `${String(action?.name ?? 'This action').replace(/^politicalActionAttachment_/, '').replace(/_/g, ' ')}${cost}`;
}

/** Whether two players are at war, by the engine's list of pairs (its state's `war`). */
export const atWar = (war, a, b) => (war ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));

/** What the war-and-peace step says first, of a `peaceList`: that there is a choice, or that there is none yet. */
export function politicsHead({ peace, others }) {
  if (others.length || peace.some((r) => r.action)) return 'You may do one of these now, or go on. It cannot be taken back.';
  return peace.length ? 'You cannot declare war on anybody yet. Go on to the moves.' : 'There is nothing to declare now. Go on to the moves.';
}

const TARGETS = ['destroyer', 'cruiser', 'carrier', 'battleship']; // surface warships: what a strike may be aimed at
/**
 * What a person making attack moves is told of strikes at their warships (the original's kamikazeNote), or null.
 * @param strikes  the engine's: { player: { left, zones, atBattles } }
 * @param words    { name(player), place(name) }
 */
export function strikeWords(q, strikes, war, board, { name, place }) {
  if (q?.kind !== 'move' || q.phase !== 'combat') return null;
  for (const [player, s] of Object.entries(strikes ?? {})) {
    if (!s.left || !atWar(war, q.seat, player)) continue;
    const at = s.zones.filter((z) => TARGETS.some((type) => (board?.[z]?.units?.[q.seat]?.[type] ?? 0) > 0)).map(place).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (at.length) return `${name(player)} has ${s.left} kamikaze strike${s.left === 1 ? '' : 's'} left. It may use ${s.left === 1 ? 'it' : 'them'} on your warships in ${at.length > 1 ? `${at.slice(0, -1).join(', ')} or ${at.at(-1)}` : at[0]} before the battles${s.atBattles ? ', if you attack there or land from there' : ''}.`;
  }
  return null;
}

/** Whether a player is at war with nobody of the other side (the original's `lonely`). False when the wars are not known. */
export const atPeace = (player, war, players, side) => !!war && !!side(player) && !players.some((p) => side(p) && side(p) !== side(player) && atWar(war, player, p));

/**
 * What a moving phase is for and how it is done, for the head of its panel (the original's js/drag.js howTo): { peace, text, how }.
 * `peace`: the attack phase of a power with no enemy, which is the first thing to see. `back`: the step where war is
 * declared can be gone back into. `touch`: a finger, which has no click and no shift key.
 */
export function moveHelp({ attack, touch, peace, back, power }) {
  const how = touch ? 'Or tap a unit, then tap where it goes.' : 'Or click a unit, then click where it goes. Shift-click picks one more at a time.';
  if (!attack) return { peace: false, text: 'Move the units that didn\'t fight, and land your planes: drag a unit to where it should go and choose how many.', how };
  if (!peace) return { peace: false, text: 'Drag a unit onto an enemy and choose how many go. When all your attacks are set, press "Done attacking".', how };
  return { peace: true, text: `${power} is at peace with every power on the other side, so there is no enemy to attack. ${back ? 'War is declared in the step before this one, once the rules allow it: "Back to war and peace" is below.' : 'Press "Done attacking" and move your units in the next step.'}`, how: null };
}

/**
 * War and peace as the person sees it at the politics step: { peace: [{ name, action }], others: [action] }.
 * `peace`: each power of the other side the seat is not at war with, by name (a power of two players is one line),
 * with the action open now that goes to war with it, or null when there is none. `others`: the actions that are about
 * nobody on that list (the neutrals). `players`: every player, in turn order; `side(player)`: its side, null for a
 * neutral; `name(player)`: its power's name.
 */
export function peaceList(q, war, players, side, name) {
  const actions = q.actions ?? [], used = new Set(), peace = [];
  const declares = (a, p) => (a.changes ?? []).some((c) => c.to === 'War' && ((c.a === q.seat && c.b === p) || (c.b === q.seat && c.a === p)));
  for (const p of players) {
    if (p === q.seat || !side(p) || side(p) === side(q.seat) || atWar(war, q.seat, p)) continue;
    const action = actions.find((a) => declares(a, p)) ?? null, row = peace.find((r) => r.name === name(p));
    if (action) used.add(action);
    if (row) row.action ??= action; else peace.push({ name: name(p), action });
  }
  return { peace, others: actions.filter((a) => !used.has(a)) };
}

/**
 * Who else an action sets at war, besides the seat: ["Italy will be at war with Soviet Union too."]. Those who go to
 * war with the same are said in one line ("Germany and Italy will be at war with the strict neutrals and Mongolia too.").
 */
export function alsoWords(action, seat, name) {
  const foes = new Map(); // who -> whom, by name, in the order the engine lists them
  for (const c of action?.changes ?? []) {
    if (c.to !== 'War' || c.a === seat || c.b === seat) continue;
    const whom = foes.get(name(c.a)) ?? [];
    if (!whom.includes(name(c.b))) whom.push(name(c.b));
    foes.set(name(c.a), whom);
  }
  const lines = new Map(); // whom, as words -> who
  for (const [who, whom] of foes) lines.set(and(whom), [...(lines.get(and(whom)) ?? []), who]);
  return [...lines].map(([whom, who]) => `${and(who)} will be at war with ${whom} too.`);
}

/** The player a place belongs to, if it is a power of the other side that the seat is at peace with: its units do not go there. Null otherwise (a neutral is no power). */
export function peaceWith(board, place, seat, war, side) {
  const owner = board?.[place]?.owner;
  return owner && owner !== seat && side(owner) && side(owner) !== side(seat) && !atWar(war, seat, owner) ? owner : null;
}

/** The choices in a retreat question: [{ label, answer, main? }]. `place` gives a territory's name. */
export function retreatChoices(q, place) {
  const out = [{ label: 'Fight on', answer: { stay: true }, main: true }];
  if (q?.submerge) out.push({ label: 'Dive', answer: { submerge: true } });
  else for (const to of q?.to ?? []) out.push({ label: `Retreat to ${place(to)}`, answer: { to } });
  return out;
}

/** A yes-or-no question in plain words. */
export function confirmWords(q, place, pieceName) {
  const at = q?.at ? place(q.at) : null;
  const leave = 'If not, your ships leave them alone.';
  switch (q?.about) {
    case 'bombard': return `Fire at the shore from ${at} with ${unitWords(q.ships ?? {}, pieceName)} before the landing?`;
    case 'attackSubs': return `Attack the submarines in ${at}? ${leave}`;
    case 'attackTransports': return `Attack the troopships in ${at}? ${leave}`;
    case 'attackUnits': return `Attack the enemy units in ${at}? ${leave}`;
    default: return q?.about ? `${q.about}${at ? `, in ${at}` : ''}: yes or no?` : 'Yes or no?';
  }
}

/** The answer that picks units by kind: the first of each kind the engine offers. */
export function pickUnitsAnswer(q, counts) {
  const left = { ...counts }, ids = [];
  for (const u of q?.from ?? []) if ((left[u.type] ?? 0) > 0) { ids.push(u.id); left[u.type]--; }
  return { ids };
}

// ---------------------------------------------------------------- losses, where a ship can take a hit and stay afloat

/** What can be chosen: { kinds: { type: count }, tough: [ids of the ships the engine says can take a hit and stay afloat] }. */
export function lossesChoice(q) {
  return { kinds: countOf(q?.from ?? []), tough: [...(q?.suggestedDamaged ?? [])] };
}

/**
 * The answer for a choice { killed: { type: n }, hit: [ids of ships that take a hit and stay afloat] }.
 * A ship sunk from fresh takes two hits and is named in both lists; one that is only hit is not the one sunk while
 * another of its kind is left. With no such ship in the battle the answer is by kind, as before.
 */
export function lossesAnswerOf(q, choice) {
  const tough = new Set(q?.suggestedDamaged ?? []);
  if (!tough.size) return lossesAnswer(q, choice.killed ?? {});
  const hit = [...(choice.hit ?? [])], suggested = new Set(q.suggested ?? []), killed = [];
  for (const [type, ids] of Object.entries(byType(q))) {
    const order = (list) => [...list.filter((id) => suggested.has(id)), ...list.filter((id) => !suggested.has(id))];
    const first = [...order(ids.filter((id) => !hit.includes(id))), ...order(ids.filter((id) => hit.includes(id)))];
    killed.push(...first.slice(0, choice.killed?.[type] ?? 0));
  }
  return { killed, damaged: [...hit, ...killed.filter((id) => tough.has(id) && !hit.includes(id))] };
}

/** Whether a choice takes exactly the hits there are, with no more of a kind than there is. */
export function lossesFit(q, choice) {
  const kinds = byType(q);
  if (Object.entries(choice.killed ?? {}).some(([type, n]) => n > (kinds[type]?.length ?? 0))) return false;
  const answer = lossesAnswerOf(q, choice);
  return answer.killed.length + (answer.damaged?.length ?? 0) === q.hits;
}

// ---------------------------------------------------------------- buying with repairs; raids; a named ship; taking back

/** What a cart and a set of repairs ({ unit id: points }) cost, at the question's prices. */
export function purchaseCost(q, cart, repairs = {}) {
  const price = Object.fromEntries((q?.options ?? []).map((o) => [o.unit, o.cost]));
  const each = Object.fromEntries((q?.damaged ?? []).map((d) => [d.id, d.costEach ?? 1]));
  return Object.entries(cart ?? {}).reduce((sum, [unit, n]) => sum + n * (price[unit] ?? 0), 0)
    + Object.entries(repairs ?? {}).reduce((sum, [id, n]) => sum + n * (each[id] ?? 0), 0);
}
export function purchaseAnswer(cart, repairs = {}) {
  const repair = picked(repairs);
  return { buy: picked(cart), ...(total(repair) ? { repair } : {}) };
}

// ---------------------------------------------------------------- a place looked at
/** The order factories and bases are told in. */
const BUILT = ['factory_major', 'factory_minor', 'factory_upgrade', 'airfield', 'harbour'];
/**
 * What a place looked at says (the original's zone card), from the engine's own entry for the territory:
 * { name, sea, owner, line, chips: [text], units: [{ owner, type, n }] }; null with no entry. The page gives what the
 * engine does not tell: `line` (under the name: a sea's number, or the page's word for land nobody holds; by default
 * the holder's name), `owner` (to say that nobody holds it), `city` (a victory city there), `capital` (whose capital,
 * in words), `canals` ([{ name, side }]: the side whose ships may use it, or null), `closed` (no unit may enter).
 * `powerName(theirs)` names a player; `thing(type)` names a factory or base, and is null for a unit.
 */
export function placeView({ entry, name, line = null, owner, city = null, capital = null, canals = [], closed = false, powerName, thing }) {
  if (!entry) return null;
  const chips = [], holder = owner === undefined ? entry.owner ?? null : owner;
  if (!entry.sea) {
    if (closed) chips.push('No unit can enter'); else if (typeof entry.value === 'number') chips.push(`${entry.value} PU`);
    if (city) chips.push(`Victory city: ${city}`);
    if (capital) chips.push(`${capital} capital`);
    const built = new Set(Object.values(entry.units ?? {}).flatMap((types) => Object.keys(types).filter((type) => types[type] > 0 && thing(type))));
    for (const type of [...built].sort((a, b) => BUILT.indexOf(a) - BUILT.indexOf(b))) chips.push(`${thing(type)}${entry.damage?.[type] ? ` (${entry.damage[type]} damage)` : ''}`);
    for (const c of canals) chips.push(`${c.name}: ${c.side ? `open to the ${c.side === 'axis' ? 'Axis' : 'Allies'}` : 'closed'}`);
    if (entry.was) chips.push(`Originally ${powerName(entry.was)}`);
  }
  const units = [];
  for (const [who, types] of Object.entries(entry.units ?? {})) {
    for (const type of Object.keys(types).filter((t) => types[t] > 0 && !thing(t)).sort((a, b) => rank(a) - rank(b))) units.push({ owner: who, type, n: types[type] });
  }
  return { name, sea: !!entry.sea, owner: holder, line: line ?? (holder ? powerName(holder) : ''), chips, units };
}

/** What a thing on offer costs and does, in the original's few words: "3 PUs · A1 D2 M1", "20 PUs · A4 D4 M2 · 2 hits"; the cost alone for a thing that is built, and from an engine that tells no numbers. */
export function optionStats(o) {
  const does = o.attack === undefined ? '' : ` · A${o.attack} D${o.defence} M${o.move}${o.hits > 1 ? ` · ${o.hits} hits` : ''}`;
  return `${o.cost} PUs${does}`;
}
/**
 * The room for what is bought (the original's capacity note): { over, text }, from the question's `room` (how many
 * units the seat's factories can place this turn, by TripleA's own reckoning) and `inHand` (bought on earlier turns and
 * still waiting: they need the room too). A thing that is built takes none of it. Null where the engine names no room.
 */
export function roomNote(q, cart) {
  if (typeof q?.room !== 'number') return null;
  const built = new Set(q.options.filter((o) => o.build).map((o) => o.unit));
  const bought = Object.entries(cart ?? {}).reduce((n, [unit, c]) => n + (built.has(unit) ? 0 : c), 0), waiting = total(q.inHand), units = bought + waiting;
  const later = [(cart?.factory_minor || cart?.factory_major) ? 'A new factory can place units from your next turn.' : '',
    cart?.factory_upgrade ? 'An upgraded factory places no more this turn than it did before.' : ''].filter(Boolean).join(' ');
  if (units <= q.room) return { over: false, text: [`Your factories can place ${q.room} ${q.room === 1 ? 'unit' : 'units'} this turn.`, waiting ? `${waiting} bought earlier ${waiting === 1 ? 'is' : 'are'} still waiting.` : '', later].filter(Boolean).join(' ') };
  return { over: true, text: [`That's ${units} units${waiting ? ` with the ${waiting} bought earlier` : ''}, but your factories can place only ${q.room} this turn.`, later, 'The rest wait for a later turn.'].filter(Boolean).join(' ') };
}
/**
 * What the seat has bought that is not on the map yet, for the steps before placing: [[type, n]] in the page's order of
 * kinds, from the state's `hand`. Nothing while buying (the panel counts them itself) or placing (it lists them).
 */
export function boughtWaiting(state, q) {
  if (!q || q.kind === 'purchase' || q.kind === 'place') return [];
  const hand = state?.hand?.[q.seat] ?? {};
  return kindsToPlace(hand).map((type) => [type, hand[type]]);
}

/** Whether a line takes part in a bombing raid on a place: it can bomb there, or the engine says it may fly as the raid's escort. */
export const inRaid = (spot, l) => !!(spot.parts?.[l.key]?.raid || spot.parts?.[l.key]?.escort);

/** Whether a raid there would be an escort alone for what is picked: some of it may escort, and none of it can bomb. */
export function escortOnly(spot, lines, counts) {
  const picked = lines.filter((l) => Math.min(counts?.[l.key] ?? 0, l.count) > 0);
  return picked.some((l) => spot.parts?.[l.key]?.escort) && !picked.some((l) => spot.parts?.[l.key]?.raid);
}

/**
 * The orders for a bombing raid: the lines whose own way there can bomb (the bombers), each with the target, and
 * after them the lines that may fly as its escort (fighters, where planes could rise to meet the raid), which name no
 * target. Anything else picked stays where it is: a raid with other units in it is refused whole.
 */
export function raidOrders(spot, from, lines, counts, raid) {
  const goes = (l) => Math.min(counts?.[l.key] ?? 0, l.count) > 0, part = (l) => spot.parts?.[l.key];
  const bombers = lines.filter((l) => part(l)?.raid && goes(l)), escorts = lines.filter((l) => part(l)?.escort && !part(l).raid && goes(l));
  return [...bombers.map((l) => moveAnswer(from, part(l), pickOf([l], counts), { raid })), ...escorts.map((l) => moveAnswer(from, part(l), pickOf([l], counts), { raid: true }))];
}

/** What a place offers to bomb: [{ label, raid }]. */
export const raidChoices = (entry, pieceName) => (entry?.raid ?? []).map((r) => ({ label: pieceName(r.type), raid: r.id }));
/** The ships a boarding can go aboard, when there is more than one: [{ label, ship }]. */
export function shipChoices(entry, pieceName) {
  const ships = entry?.ships ?? [];
  return ships.length < 2 ? [] : ships.map((s, i) => ({ label: `${pieceName(s.type)} ${i + 1} (room for ${s.fits})`, ship: s.id }));
}

/**
 * The moves or placements made this phase, in words: [{ n, text, canUndo }].
 * With `isSea(name)`, the moves of a landing across the sea are told as one: units that board, their ship's sailing if
 * it sailed, and the same units coming ashore, made one after the other (or a ship's sailing and its units coming
 * ashore). Such a row has `legs`, the numbers of its moves, the newest first: taken back in that order, the landing is
 * undone. `n` and `canUndo` are its last move's.
 */
export function madeWords(made, pieceName, place, isSea = null) {
  const list = made ?? [], out = [];
  const moves = (m) => !!m && m.from !== undefined && m.to !== undefined, same = (a, b) => total(a) === total(b) && holds(a, b);
  const holds = (big, small) => Object.entries(small ?? {}).every(([type, n]) => (big?.[type] ?? 0) >= n);
  const ashore = (m, sea, units, all) => moves(m) && m.from === sea && !isSea(m.to) && (all ? same(m.units, units) : holds(units, m.units));
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    let legs = null;
    if (isSea && moves(m) && isSea(m.to)) {
      if (!isSea(m.from)) { // boarding, perhaps a sailing, and the same units ashore
        const sails = moves(list[i + 1]) && list[i + 1].from === m.to && isSea(list[i + 1].to) && holds(list[i + 1].units, m.units), last = i + (sails ? 2 : 1);
        if (ashore(list[last], sails ? list[i + 1].to : m.to, m.units, true)) legs = list.slice(i, last + 1);
      } else if (ashore(list[i + 1], m.to, m.units, false)) legs = [m, list[i + 1]]; // a ship's sailing and units of its coming ashore
    }
    if (legs) {
      const end = legs.at(-1);
      out.push({ n: end.n, canUndo: !!end.canUndo, legs: legs.map((x) => x.n).reverse(), text: `${unitWords(end.units, pieceName)}: ${place(legs[0].from)} to ${place(end.to)} by sea, landed from ${place(end.from)}` });
      i += legs.length - 1;
    } else out.push({ n: m.n, canUndo: !!m.canUndo, text: m.at !== undefined ? `${unitWords(m.units, pieceName)} placed in ${place(m.at)}` : `${unitWords(m.units, pieceName)}: ${place(m.from)} to ${place(m.to)}` });
  }
  return out;
}

/**
 * The places the moves made in this phase went to where the seat's units now stand beside units of somebody who is not
 * a friend: where the card of a battle to come can be asked for, and where the map marks one. The newest move's place
 * first, each place once. `friend(player)`: on the seat's side. Whether there really is a battle is the engine's to
 * say: its "facing" ask refuses a place with none of the seat's.
 */
export function plannedAt(made, board, seat, friend = () => false, planned = null) {
  const out = [], raids = raidsAt(planned), fought = new Set((planned ?? []).filter((b) => !RAID.has(b.type)).map((b) => b.at));
  for (const m of [...(made ?? [])].reverse()) {
    if (m.to === undefined || out.includes(m.to) || !stackOf(board, m.to, seat).length) continue;
    if (raids.includes(m.to) && !fought.has(m.to)) continue; // the engine holds only a raid there: the planes bomb, and nobody fights
    if (Object.keys(board?.[m.to]?.units ?? {}).some((other) => other !== seat && !friend(other) && stackOf(board, m.to, other).length)) out.push(m.to);
  }
  return out;
}

const RAID = new Set(['raid', 'raidAir']);
/**
 * The places where the engine holds a bombing raid among the battles the attack moves have set up (a move question's
 * `planned`: [{ at, type }]), each once, in its order. A raid shows as 'raid', or as the air battle before it, 'raidAir'.
 */
export const raidsAt = (planned) => [...new Set((planned ?? []).filter((b) => RAID.has(b.type)).map((b) => b.at))];

/**
 * What is picked in a stack, by our kinds, for the map to outline and count ("3/4"): { ourKind: n }. `lines` as
 * linesOf gives them, `counts` by line. Never more than a line holds; a kind with no piece of its own on the map is
 * left out.
 */
export function pickedOurs(lines, counts) {
  const out = {};
  for (const l of lines ?? []) { const n = Math.min(counts?.[l.key] ?? 0, l.count); if (n > 0 && l.ours) out[l.ours] = (out[l.ours] ?? 0) + n; }
  return out;
}

const BATTLE_KIND = { air: 'Air battle', raidAir: 'Air battle before a raid', raid: 'Bombing raid' };
/**
 * The battles a "battle" question offers, as the panel lists them: [{ at, type, name, kind, odds, card }].
 * `word(at)`: what the engine has said of a place so far ({ odds }), asked for a plain battle only: the engine weighs
 * no raid and no air battle. `odds`: the chance to win as a percent and a word; "working out the odds…" until it is
 * known; null where there is none to be had. `card`: the battle has a card over the map.
 */
export function battleChoices(q, { word, place, isSea }) {
  return (q?.battles ?? []).map((b) => {
    const plain = b.type === 'normal', o = plain ? word(b.at)?.odds : null;
    return { at: b.at, type: b.type, name: place(b.at), kind: plain ? (isSea(b.at) ? 'Sea battle' : 'Land battle') : BATTLE_KIND[b.type] ?? b.type,
      odds: !plain || o === null ? null : o ? `${percent(o.win)} · ${likely(o.win)}` : 'working out the odds…', card: plain };
  });
}

/**
 * Moves as the map draws them (the board's drawMoves): [{ owner, phase, path, units }], the route through our zones
 * from the engine's { from, via, to }, the units by our kinds. `zone(name)` and `unit(type)` translate; a kind the
 * page has no piece for is drawn as infantry. A placement, and a route with fewer than two places the map knows, is
 * left out.
 */
export function arrowsOf(moves, { owner, phase, zone, unit }) {
  return (moves ?? []).filter((m) => m.from !== undefined && m.to !== undefined).map((m) => {
    const units = {};
    for (const [type, n] of Object.entries(m.units ?? {})) { const ours = unit(type) ?? 'infantry'; units[ours] = (units[ours] ?? 0) + n; }
    return { owner, phase, path: [m.from, ...(m.via ?? []), m.to].map(zone).filter(Boolean), units };
  }).filter((m) => m.path.length > 1);
}

/** Whether units were landed in a place from the sea in the moves made so far: one of the moves into it came from a sea zone. */
export function landedAt(made, at, isSea) {
  return !isSea(at) && (made ?? []).some((m) => m.to === at && m.from !== undefined && isSea(m.from));
}

// ---------------------------------------------------------------- warnings before a phase ends

/** This seat's troops still aboard ships: { counts: { type: n }, places: [engine names] }. */
function aboardOf(q, board) {
  const counts = {}, places = [];
  for (const [name, t] of Object.entries(board ?? {})) {
    const mine = (t.aboard ?? []).flatMap((s) => s.holds).filter((u) => u.owner === q.seat);
    if (!mine.length) continue;
    places.push(name);
    for (const u of mine) counts[u.type] = (counts[u.type] ?? 0) + 1;
  }
  return { counts, places };
}
const aboardWords = (who, n, places) => (n === 1 ? `${who} is still aboard a ship in ${and(places)}. It stays aboard this turn.` : `${who} are still aboard ships in ${and(places)}. They stay aboard this turn.`);

const PLANES = new Set(['fighter', 'tactical_bomber', 'bomber']);
/**
 * What stands to be lost as the phase is now, for the red cards at the top of the panel, the plates on the map and the
 * line over the button that ends the phase (the original's atRisk and riskMarks, js/atrisk.js). The facts are the
 * engine's (`risks`: { cannotLand, waiting, cannotFight }, places by its names) and its board; no rule is worked out here.
 * { cards: [{ kind: 'fight' | 'plane' | 'deck', level: 'lost' | 'risk', title, advice, rows: [{ place, who, n, some? }] }],
 *   notes: [text], line: text | null, marks: { place: { level, label, types: { kind: n } } } }.
 * A mark's `types` are the pieces it is about, in the engine's kinds: the map rings them when it draws pieces one by one.
 * `some`: over a deck with too little room only some of the planes there are lost, and which is the engine's to say.
 * @param words  { place(name), unit(kind, n) }
 */
export function standingRisks(q, risks, board, { place, unit }) {
  const out = { cards: [], notes: [], line: null, marks: {} };
  if (!q || (q.kind !== 'move' && q.kind !== 'place')) return out;
  const mine = (name, only) => Object.entries(board?.[name]?.units?.[q.seat] ?? {}).filter(([type, n]) => n > 0 && !BASE[type] && (!only || only.has(type))).sort((a, b) => rank(a[0]) - rank(b[0]));
  const said = (list) => list.map(([type, n]) => unit(type, n)).join(', '), count = (list) => list.reduce((a, [, n]) => a + n, 0);
  const sum = (rows) => rows.reduce((a, r) => a + r.n, 0);
  if (q.kind === 'move' && q.phase === 'combat' && risks?.cannotFight?.length) {
    const rows = risks.cannotFight.map((name) => { const list = mine(name), n = count(list); return { place: name, who: n ? said(list) : 'Units', n }; }), n = sum(rows);
    out.cards.push({ kind: 'fight', level: 'lost', title: 'Cannot fight there', advice: 'They cannot fight the enemy there. Send something that can fight with them, or take the move back.', rows });
    out.line = n === 1 ? '1 unit cannot fight where it is' : `${n || 'Some'} units cannot fight where they are`;
    for (const r of rows) out.marks[r.place] = { level: 'lost', label: r.n ? `${r.n} cannot fight` : 'cannot fight', types: Object.fromEntries(mine(r.place)) };
  }
  // While attack moves are made a plane over enemy land or open sea "cannot land" where it is, and that is as it should
  // be: it lands a phase later (warningsFor says the same of the question asked as a phase ends).
  const landing = q.kind === 'place' || q.phase === 'noncombat' ? risks?.cannotLand ?? [] : [];
  // (`waiting`: as the moves end the engine spares planes at sea beside a factory when a carrier was bought; they are lost as placing ends if none is put there)
  const placing = q.kind === 'place', waits = new Set(placing ? [] : risks?.waiting ?? []);
  const row = (name) => {
    const list = mine(name, PLANES), n = count(list);
    const some = !n || (!!board?.[name]?.sea && Object.values(board[name].units ?? {}).some((types) => (types.carrier ?? 0) > 0));
    return { place: name, who: n ? `${some ? 'Some of ' : ''}${said(list)}` : 'Planes', n, ...(some && { some: true }) };
  };
  const rows = landing.filter((name) => !waits.has(name)).map(row), waiting = landing.filter((name) => waits.has(name)).map(row);
  const deck = (r) => (r.some ? 'planes need a carrier' : `${r.n} need${r.n === 1 ? 's' : ''} a carrier`);
  if (rows.length) {
    const n = sum(rows);
    out.cards.push(placing ? { kind: 'deck', level: 'lost', title: 'Waiting for a carrier', advice: 'Lost unless you place a new carrier there.', rows }
      : { kind: 'plane', level: 'risk', title: 'Planes still to land', advice: 'A plane that has not landed when this phase ends is lost.', rows });
    out.line = rows.some((r) => r.some) ? 'Planes will be lost if you end this now' : `${n} plane${n === 1 ? '' : 's'} will be lost if you end this now`;
    for (const r of rows) out.marks[r.place] = { level: placing ? 'lost' : 'risk', label: placing ? deck(r) : r.some ? 'planes must land' : `${r.n} must land`, types: Object.fromEntries(mine(r.place, PLANES)) };
  }
  if (waiting.length) {
    out.cards.push({ kind: 'deck', level: 'risk', title: 'Waiting for a carrier', advice: 'Safe as this phase ends. Lost at the end of your turn unless you place a new carrier there.', rows: waiting });
    for (const r of waiting) out.marks[r.place] = { level: 'risk', label: deck(r), types: Object.fromEntries(mine(r.place, PLANES)) };
  }
  if (q.kind === 'move' && q.phase === 'noncombat') {
    const { counts, places } = aboardOf(q, board);
    if (places.length) out.notes.push(aboardWords(said(Object.entries(counts).sort((a, b) => rank(a[0]) - rank(b[0]))), total(counts), places.map(place)));
  }
  return out;
}
/**
 * Of what stands to be lost now, what did not a moment ago, in words: each is said aloud once (the original's `fresh`).
 * Planes still to land are the ordinary state of the moves without fighting, and are not news. `before` null: the page
 * has only just opened, and shows its cards without saying anything.
 */
export function freshRisks(before, now, place = (t) => t) {
  if (!before) return [];
  const lost = (r) => r.cards.filter((c) => c.level === 'lost'), key = (c, row) => `${c.kind}:${row.place}`;
  const had = new Set(lost(before).flatMap((c) => c.rows.map((row) => key(c, row))));
  return lost(now).flatMap((c) => c.rows.filter((row) => !had.has(key(c, row))).map((row) => (c.kind === 'fight' ? `${row.who} in ${place(row.place)} cannot fight there.`
    : `${row.who} in ${place(row.place)} ${row.n === 1 ? 'is' : 'are'} waiting for a carrier. ${c.advice}`)));
}

/**
 * What would be lost, or left undone, if the phase ended now: [{ kind, places, text }].
 * @param risks  the engine's `risks` ask: { cannotLand, waiting, cannotFight }; null when it could not be asked
 * @param board  the engine's board (for troops still aboard ships)
 */
export function warningsFor(q, risks, board, place, pieceName) {
  const out = [];
  const land = () => {
    // (as the moves end the engine spares planes that wait at sea for a carrier that was bought: `waiting`)
    const waits = q?.kind === 'move' ? risks?.waiting ?? [] : [], lost = (risks?.cannotLand ?? []).filter((name) => !waits.includes(name)), spared = (risks?.cannotLand ?? []).filter((name) => waits.includes(name));
    if (lost.length) out.push({ kind: 'land', places: lost, text: `Planes in ${and(lost.map(place))} have nowhere to land as things stand, and would be lost.` });
    if (spared.length) out.push({ kind: 'wait', places: spared, text: `Planes in ${and(spared.map(place))} wait for a new carrier: place one there this turn, or they are lost.` });
  };
  if (q?.kind === 'move') {
    // While attack moves are made a plane over enemy land or open sea "cannot land" where it is, and that is as it
    // should be: it lands a phase later. So planes are warned of only as the moves without fighting end, as TripleA
    // itself does, and units that cannot fight only as the attack moves end.
    if (q.phase === 'noncombat') land();
    if (q.phase === 'combat' && risks?.cannotFight?.length) out.push({ kind: 'fight', places: risks.cannotFight, text: `Units in ${and(risks.cannotFight.map(place))} cannot fight there.` });
    if (q.phase === 'noncombat') {
      const { counts, places } = aboardOf(q, board);
      if (places.length) out.push({ kind: 'aboard', places, text: aboardWords(unitWords(counts, pieceName), total(counts), places.map(place)) });
    }
  } else if (q?.kind === 'place') {
    land();
    if (total(q.toPlace)) out.push({ kind: 'unplaced', places: [], text: `${unitWords(q.toPlace, pieceName)} are not placed yet. They stay in hand for a later turn.` });
  }
  return out;
}

// ---------------------------------------------------------------- a battle's rounds

/** One battle's throws, in order, each with what it cost the other side: [{ by, step, rolls: [{ face, hit }], hits, lost }]. */
export function roundsOf(events, battle) {
  const out = [];
  for (const e of events ?? []) {
    if (e.battle !== battle) continue;
    if (e.what === 'dice') out.push({ by: e.by, step: e.step, rolls: (e.rolls ?? []).map((r) => ({ face: r.value, hit: !!r.hit })), hits: e.hits ?? 0, lost: null });
    else if (e.what === 'losses' && out.length && !out.at(-1).lost) out.at(-1).lost = { of: e.of, killed: countOf(e.killed ?? []), damaged: countOf(e.damaged ?? []) };
  }
  return out;
}

// ---------------------------------------------------------------- in a game's room

/**
 * In a game's room (stage 4) who sits where is the room's to say, not the page's: what the room shows of its seats
 * (our nine powers, each `null`, a person `{ name, mine }` or a computer `{ bot }`) as what the engine's players
 * are (`seats`, as the bridge tells it) and which of them are this person's (`mine`).
 */
export function roomSeats(room) {
  const seats = {}, mine = [];
  for (const [theirs, ours] of Object.entries(POWER)) {
    const s = room?.seats?.[ours] ?? null;
    seats[theirs] = !s?.bot ? 'person' : s.bot.startsWith('t-') ? s.bot.slice(2) : `our-${s.bot}`;
    if (s && !s.bot && s.mine) mine.push(theirs);
  }
  return { seats, mine };
}
