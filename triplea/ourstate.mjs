// Builds, from the TripleA engine's state (the Java program's GET /state?units=1), a state our own rules engine can
// run: every unit with its movement, its damage and the ship it is on, who is at war with whom, the money, and what
// this turn has taken. Our computer players plan on it (public/engine/bot.js); nothing here plays or judges a move.
//
// Like translate.mjs it imports none of our engine: the caller hands its own copy in.
import { POWER, UNIT, BASE, phaseOf, theirUnit } from '../public/play/translate.mjs';

/** TripleA's three neutral players, as our map's leaning. Its Dutch and Mongolian land stays as our own map has it. */
const LEANING = { Neutral_True: 'strict', Neutral_Allies: 'allies', Neutral_Axis: 'axis' };
/** What our planner buys that is no unit, in TripleA's names. */
const FACILITY = { minor: 'factory_minor', major: 'factory_major', upgrade: 'factory_upgrade', airbase: 'airfield', navalbase: 'harbour' };
const FACILITY_BACK = Object.fromEntries(Object.entries(FACILITY).map(([ours, theirs]) => [theirs, ours]));

/** TripleA's name for a unit or a facility our planner buys; null for one it has no name for. */
export const fromOurUnit = (type) => FACILITY[type] ?? theirUnit(type);
/** Our name for what TripleA has waiting to be placed; null for a kind we do not know. A marine is infantry. */
export const toOurUnit = (type) => FACILITY_BACK[type] ?? UNIT[type] ?? null;

const pad = (n) => String(Math.max(0, Math.round(n))).padStart(4, '0');
/** What a unit is, as far as a planner can tell it from another: units with one sort are the same to it. */
const sort = (u) => `${u.type}|${u.owner}|${pad(u.left)}|${pad(u.moved)}|${pad(u.hits)}`;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @param state   the Java program's state, asked for with units=1: { board, pus, step, war, conquered, answered, question }
 * @param names   TripleA territory name → our zone id (public/play/names.json)
 * @param engine  our own engine (public/engine/index.js): newGame, addUnit, seatCarriers, startTurnInfo, setWar, atWarIn, isSeaZone
 * @returns { game, ours, theirs, seat, unknown }
 *   game     a state of ours, at the phase TripleA's step stands for, with the mover's units marked as they have moved
 *   ours     TripleA unit id → our unit id;  theirs  the other way
 *   seat     the TripleA player whose step it is. British and UK_Pacific are both our `uk`: which of the two it is
 *            says whose money a purchase spends and whose units a placement places
 *   unknown  every territory and kind of unit with no match of ours, each once; such a unit is left out
 */
export function toRunnable(state, names, engine) {
  const { newGame, addUnit, seatCarriers, startTurnInfo, setWar, atWarIn, isSeaZone } = engine;
  const game = newGame({ rules: 'standard', setup: [] });
  const unknown = new Set(), ours = {}, theirs = {};
  const seat = state.step?.player ?? null, mover = POWER[seat] ?? null;
  game.round = state.step?.round ?? 1;
  const turn = game.order.indexOf(mover);
  if (turn >= 0) game.turn = turn;
  // The phase is the one the open question is about, whatever the rules file calls the step; without such a
  // question, the one the step stands for.
  const q = state.question;
  const asked = q?.kind === 'purchase' || q?.kind === 'place' ? q.kind : q?.kind === 'move' && (q.phase === 'combat' || q.phase === 'noncombat') ? q.phase : null;
  game.phase = asked ?? phaseOf(state.step) ?? 'purchase';
  game.seq = state.answered ?? 0;

  // ---- the land: who holds it, which way a neutral leans, and what is built there
  const places = []; // [zone id, TripleA's territory], in the order of TripleA's names
  for (const name of Object.keys(state.board ?? {}).sort(byText)) {
    const id = names[name], t = state.board[name];
    if (!id || !game.zones[id]) { unknown.add(`territory ${name}`); continue; }
    places.push([id, t]);
    const zone = game.zones[id];
    zone.units = [];
    if (isSeaZone(id)) continue;
    // Land nobody can enter (the Himalayas, which TripleA gives to China) stays as our own map has it.
    const impassable = zone.owner === null && zone.neutral === null;
    if (!impassable) {
      if (POWER[t.owner]) { zone.owner = POWER[t.owner]; zone.neutral = null; }
      else if (LEANING[t.owner]) { zone.owner = null; zone.neutral = LEANING[t.owner]; }
    }
    zone.factory = null; zone.airbase = null; zone.navalbase = null;
    for (const u of t.list ?? []) {
      const base = BASE[u.type], dmg = t.damage?.[u.type] ?? 0;
      if (base === 'air') zone.airbase = { dmg: (zone.airbase?.dmg ?? 0) + dmg };
      else if (base === 'naval') zone.navalbase = { dmg: (zone.navalbase?.dmg ?? 0) + dmg };
      else if (base) zone.factory = { size: base === 'major' || zone.factory?.size === 'major' ? 'major' : 'minor', dmg: (zone.factory?.dmg ?? 0) + dmg };
    }
  }

  // ---- the units. Our numbers go by where a unit is and what it is, and only last by TripleA's id: a new game gives
  // the starting units other ids, and the same board must still give the same state, so that it gives the same plan.
  let next = 1;
  for (const [zid, t] of places) {
    const known = (t.list ?? []).filter((u) => {
      if (BASE[u.type]) return false;
      if (UNIT[u.type]) return true;
      unknown.add(`piece ${u.type}`);
      return false;
    });
    const here = new Set(known.map((u) => u.id));
    const aboard = (ship) => known.filter((u) => u.on === ship.id).map(sort).sort(byText).join(',');
    const free = known.filter((u) => !u.on || !here.has(u.on)).map((u) => ({ u, key: `${sort(u)}|${aboard(u)}` }));
    free.sort((a, b) => byText(a.key, b.key) || byText(a.u.id, b.u.id));
    for (const { u } of free) ours[u.id] = next++;
    const cargo = known.filter((u) => u.on && here.has(u.on)).map((u) => ({ u, key: `${pad(ours[u.on])}|${sort(u)}` }));
    cargo.sort((a, b) => byText(a.key, b.key) || byText(a.u.id, b.u.id));
    for (const { u } of cargo) ours[u.id] = next++;
    for (const { u } of [...free, ...cargo]) {
      const owner = POWER[u.owner] ?? 'neutral', extra = { id: ours[u.id], dmg: u.hits ?? 0 };
      if (u.on && here.has(u.on)) extra.on = ours[u.on];
      // The mover's units as they have moved. TripleA counts a unit that went into a fight as having used more than
      // it walked, so what it has left is what is kept true: mx - spent. A unit that has moved at all is marked as
      // having moved while attack moves were made (as it has, by the time the moves without fighting are planned).
      if (owner === mover && u.moved > 0) { extra.spent = u.moved; extra.mx = u.moved + u.left; extra.cm = true; }
      addUnit(game, zid, UNIT[u.type], owner, extra);
      theirs[ours[u.id]] = u.id;
    }
  }
  game.nextId = next;
  seatCarriers(game); // TripleA does not say which plane is on which carrier

  // ---- the money, and what is waiting to be placed
  for (const [name, pus] of Object.entries(state.pus ?? {})) {
    const power = POWER[name];
    if (!power || !game.powers[power]) continue;
    if (name === 'UK_Pacific') { if (game.powers.uk.pacific) game.powers.uk.pacific.pus = pus; } else game.powers[power].pus = pus;
  }
  if (mover && state.question?.kind === 'place') {
    const purse = seat === 'UK_Pacific' && game.powers.uk.pacific ? game.powers.uk.pacific : game.powers[mover];
    for (const [type, n] of Object.entries(state.question.toPlace ?? {})) {
      const mine = toOurUnit(type);
      if (!mine) { unknown.add(`piece ${type}`); continue; }
      purse.unplaced[mine] = (purse.unplaced[mine] ?? 0) + n;
    }
  }

  // ---- who is at war with whom: TripleA's wars, not our own start
  game.war = [];
  for (const [a, b] of state.war ?? []) if (POWER[a] && POWER[b] && POWER[a] !== POWER[b]) setWar(game, POWER[a], POWER[b]);
  game.usMobilized = atWarIn(game, 'usa');

  // ---- the turn: what was held as it began, and what has been taken since
  game.turnInfo = startTurnInfo(game);
  const conquered = (state.conquered ?? []).map((name) => names[name]).filter((id) => id && game.zones[id]);
  game.turnInfo.conquered = conquered;
  game.turnInfo.heldAtStart = game.turnInfo.heldAtStart.filter((id) => !conquered.includes(id));
  // What has been placed already this step (the question says, after a restart in the middle of placing) counts
  // against its factory. Ships are left out: which factory a ship was built at is not known.
  if (state.question?.kind === 'place') {
    for (const made of state.question.made ?? []) {
      const id = names[made.at];
      if (!id || !game.zones[id] || isSeaZone(id)) continue;
      game.turnInfo.placedAt[id] = (game.turnInfo.placedAt[id] ?? 0) + Object.values(made.units ?? {}).reduce((n, c) => n + c, 0);
    }
  }

  return { game, ours, theirs, seat, unknown: [...unknown] };
}
