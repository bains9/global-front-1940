// Global Front 1940 rules engine: applyAction(state, action, { rng, power }) -> new state.
import { pointsStatus, suddenHeld } from './points.js';
import { ORDER, POWERS, SIDES, sideOf } from './powers.js';
import { getRules } from './rules.js';
import { isLandZone, isSeaZone, neighbors, zone, landIds, zoneName, capitalZone, vcCities, vcZone, vcTheatre, isCoastal, isIsland } from './map.js';
import { carrierAir } from './units.js';
import {
  unitList, countTypes,
  fail, activePower, atWar, setWar, allied, shares, addUnit, income, capitalHeld, factoryOutput, log, powerName, startTurnInfo, landRelation, originalOwner,
  economies, economyOf, economyCapital, purse, paidBy, ECONOMY_NAMES,
} from './state.js';
import { checkAction } from './action.js';
import { noDice } from './dice.js';
import { declareWar } from './politics.js';
import { applyMove, crashCheck } from './move.js';
import { createBattles, battleAction, watchJapan } from './combat.js';
import { combatFaults, chooseSeaFight, takeBack } from './combatmove.js';
import { settleJoins, settleMongolia } from './conquest.js';
import { bonusStatus, chinaCanBuy } from './bonuses.js';
import { convoyRisk, raidConvoys } from './convoy.js';
import { carrierRoom } from './move.js';
import { turnReport } from './report.js';

export * from './state.js';
export { RULESETS, OPTIONS, getRules, houseRules } from './rules.js';
export { moveBlock, destinations, movesLeft, maxMove, canLand, crashCheck, unloadBlock, transportFor, trapped, landingDistances } from './move.js';
export { attackers, defenders, retreatOptions, autoCasualties, battleBlock, kamikazesLeft } from './combat.js';
export { seaFights } from './combatmove.js';
export { joining } from './conquest.js';
export { victoryPoints, OIL, RESOURCES } from './points.js';
export { BONUSES, BURMA_ROAD, bonusStatus, burmaRoadOpen, chinaCanBuy } from './bonuses.js';
export { canDeclareWar, warGroup } from './politics.js';

export const PHASES = ['purchase', 'combat', 'battle', 'noncombat', 'place'];
export const PHASE_NAMES = {
  purchase: 'Purchase & repair', combat: 'Combat move', battle: 'Battles', noncombat: 'Non-combat move', place: 'Place units', over: 'Game over',
};

const clone = (s) => JSON.parse(JSON.stringify(s));

/** Apply one action for `power`. Throws GameError on an illegal action; never mutates the input. */
export function applyAction(state, action, { rng = noDice, power } = {}) {
  if (state.winner) fail('The game is over.');
  checkAction(state, action);
  const p = activePower(state);
  if (power && power !== p) fail(`It's ${powerName(p, state)}'s turn.`);
  const s = clone(state);
  const R = getRules(s);
  switch (action.type) {
    case 'buy': buy(s, p, action, R); break;
    case 'repair': repair(s, p, action, R); break;
    case 'declareWar': declareWar(s, p, action.target); break;
    case 'move':
      applyMove(s, p, action);
      break;
    case 'seaFight': chooseSeaFight(s, p, action); break;
    case 'takeBack': takeBack(s, p); break;
    case 'battle':
      if (s.phase !== 'battle') fail('No battles right now.');
      battleAction(s, p, action, rng);
      break;
    case 'place': placeAll(s, p, action, R); break;
    case 'endPhase': endPhase(s, p, action, R, rng); break;
    default: fail(`Unknown action ${action.type}.`);
  }
  s.seq++;
  return s;
}

// ---------- purchase ----------

export function cartCost(s, cart) {
  const R = getRules(s);
  let n = 0;
  for (const [t, c] of Object.entries(cart || {})) n += (R.units[t]?.cost ?? R.facilities[t]?.cost ?? 0) * c;
  return n;
}

// The UK's orders name the economy that pays (audit D85): action.economy, 'europe' or 'pacific'; without it, Europe's.
function economyIn(s, p, a) {
  const all = economies(s, p);
  if (all[0] && a.economy !== undefined && !all.includes(a.economy)) fail(`${powerName(p, s)}'s money is Europe's or the Pacific's: choose Europe or the Pacific.`);
  return all[0] && a.economy ? a.economy : all[0];
}
function needCapital(s, p, eco, what) {
  if (capitalHeld(s, p, eco)) return;
  const c = economyCapital(s, p, eco);
  fail(eco ? `${powerName(p, s)} can't ${what} in ${ECONOMY_NAMES[eco]} while ${zone(c).vc ?? zoneName(c)} is occupied.`
    : `${powerName(p, s)} can't ${what} while its capital is occupied.`);
}

function buy(s, p, a, R) {
  if (s.phase !== 'purchase') fail('Buy units in the purchase phase.');
  const eco = economyIn(s, p, a), money = purse(s, p, eco);
  const cart = {};
  for (const [t, c] of Object.entries(a.units || {})) {
    const n = Math.floor(+c);
    if (!n) continue;
    if (n < 0) fail('Bad count.');
    const isUnit = Object.hasOwn(R.units, t);
    const isFac = Object.hasOwn(R.facilities, t) && (R.bases || (t !== 'airbase' && t !== 'navalbase'));
    if (!isUnit && !isFac) fail(`${t} isn't available in this ruleset.`);
    if (p === 'china' && !chinaCanBuy(s, R).includes(t)) {
      fail(R.chinaRoadUnits.includes(t) ? `China can buy ${t} only while the Burma Road is open.` : `China can only buy ${chinaCanBuy(s, R).join(' and ')}.`);
    }
    if (isUnit && R.units[t].buyers && !R.units[t].buyers.includes(p)) fail(`${powerName(p, s)} can't buy ${R.units[t].name.toLowerCase()}.`);
    cart[t] = n;
  }
  if (Object.keys(cart).length) needCapital(s, p, eco, 'buy');
  if (cartCost(s, cart) > money.pus) fail('Not enough PUs.');
  money.bought = cart;
}

function repair(s, p, a, R) {
  if (s.phase !== 'purchase') fail('Repairs happen in the purchase phase.');
  if (p === 'china') fail('China can\'t repair the bases it takes.'); // audit D92
  const z = s.zones[a.zone], eco = z ? economyOf(s, p, a.zone) : null, money = purse(s, p, eco); // each economy repairs its own (D85)
  needCapital(s, p, eco, 'repair'); // audit D10
  if (!z || z.owner !== p) fail('You can only repair your own facilities.');
  const f = z[a.facility];
  if (!f || !f.dmg) fail('Nothing to repair there.');
  const n = Math.min(f.dmg, Math.max(1, Math.floor(+a.amount || f.dmg)));
  const reserved = cartCost(s, money.bought);
  if (money.pus - reserved < n) fail('Not enough PUs for that repair.');
  f.dmg -= n;
  money.pus -= n;
  log(s, `${powerName(p, s)} repairs ${n} damage at ${zoneName(a.zone)}.`);
  // A naval base repaired now repairs the ships beside it in this same phase (audit D11).
  if (a.facility === 'navalbase') repairShips(s, p, R);
}

// Politics (declaring war, what a power at peace may do) is in politics.js.

// ---------- placement ----------

/** What happens to units bought and not placed, by the ruleset's `unplaced` setting (audit D09). */
export const UNPLACED_NOTE = {
  refund: 'Units you can\'t place are refunded when you end the turn.',
  lose: 'Units you can\'t place are lost when you end the turn.',
  keep: 'The rest wait for a later turn.',
};

/** How many units power p's factories can take this turn: those it held as the turn began, and only one economy's with `eco`. China needs none. */
export function placingRoom(s, p, eco = null) {
  if (p === 'china') return Infinity;
  return landIds().filter((id) => s.zones[id].owner === p && s.zones[id].factory && s.turnInfo.heldAtStart.includes(id) && paidBy(s, p, id, eco))
    .reduce((n, id) => n + factoryOutput(s, id), 0);
}

/**
 * Where can power p place a unit/facility of this type? Returns Map<zoneId, factoryZoneId|null>. `eco`: only what that one
 * of its economies paid for (audit D85), so only at its own factories and in its own land.
 */
export function placeSpots(s, p, type, eco = null) {
  const R = getRules(s);
  const out = new Map();
  const held = new Set(s.turnInfo.heldAtStart);
  const used = s.turnInfo.placedAt;
  const room = (f) => factoryOutput(s, f) - (used[f] || 0);
  // China's units go on any Chinese land it holds, taken this turn or not, with no limit (audit D90).
  const lands = landIds().filter((id) => s.zones[id].owner === p && (held.has(id) || p === 'china') && paidBy(s, p, id, eco));
  if (R.facilities[type]) {
    for (const id of lands) {
      const z = s.zones[id], v = zone(id).value ?? 0;
      // One facility of each type to a territory (audit D73), and no new factory on an island (D72).
      const site = p !== 'china' && !z.factory && (R.islandFactories || !isIsland(id));
      if (type === 'minor' && site && v >= R.minorFactoryMinValue) out.set(id, null);
      if (type === 'major' && site && originalOwner(s, id) === p && v >= R.majorFactoryMinValue) out.set(id, null);
      // An upgrade needs an undamaged minor factory that stood there before this turn.
      if (type === 'upgrade' && z.factory?.size === 'minor' && !z.factory.dmg && !(id in (s.turnInfo.factoryCap ?? {})) && originalOwner(s, id) === p && v >= R.majorFactoryMinValue) out.set(id, null);
      if (type === 'airbase' && !z.airbase) out.set(id, null);
      if (type === 'navalbase' && !z.navalbase && isCoastal(id)) out.set(id, null);
    }
    return out;
  }
  const kind = R.units[type].kind;
  if (p === 'china') {
    for (const id of lands) if (zone(id).china && kind === 'land') out.set(id, null);
    return out;
  }
  for (const f of lands) {
    if (!s.zones[f].factory || room(f) <= 0) continue;
    if (kind !== 'sea') out.set(f, f);
    for (const n of neighbors(f)) {
      if (!isSeaZone(n)) continue;
      if (kind === 'sea' && !out.has(n)) out.set(n, f);
      if (kind === 'air' && (type === 'fighter' || type === 'tactical') && !out.has(n)
          && s.zones[n].units.some((c) => c.type === 'carrier' && c.owner === p && carrierRoom(s, n, c) > 0)) out.set(n, f);
    }
  }
  return out;
}

/** One order may place several units in a zone, all of them or none: `units`, { type: n }, instead of one `unit`. */
function placeAll(s, p, a, R) {
  if (a.units === undefined) { place(s, p, a, R); return; }
  const list = Object.entries(a.units ?? {});
  if (!list.length || list.some(([, n]) => !Number.isInteger(n) || n < 1)) fail('Choose how many to place.');
  list.sort(([x], [y]) => (y === 'carrier') - (x === 'carrier')); // a new carrier first: planes bought with it may land on it
  for (const [unit, n] of list) for (let i = 0; i < n; i++) place(s, p, { ...a, unit }, R);
}

function place(s, p, a, R) {
  if (s.phase !== 'place') fail('Place units in the placement phase.');
  const type = a.unit;
  // The economy whose unit this is: the one named, or the one that has such a unit and may place it there (audit D85).
  const all = a.economy === undefined ? economies(s, p) : [economyIn(s, p, a)], have = all.filter((e) => Object.hasOwn(purse(s, p, e).unplaced, type));
  const able = have.filter((e) => capitalHeld(s, p, e));
  if (!able.length) needCapital(s, p, have[0] ?? all[0], 'place units'); // audit D10
  if (!have.length) fail('You have none of those to place.');
  const eco = able.find((e) => placeSpots(s, p, type, e).has(a.zone)) ?? able[0];
  const pool = purse(s, p, eco).unplaced, spots = placeSpots(s, p, type, eco);
  if (!spots.has(a.zone)) {
    if (s.zones[a.zone] && !paidBy(s, p, a.zone, eco)) {
      fail(`Can't place that in ${zoneName(a.zone)}: it was bought with ${eco === 'pacific' ? 'Pacific' : 'Europe'} money, so it goes to ${zone(economyCapital(s, p, eco)).vc}'s half of the empire.`);
    }
    // Say so when the reason is a full factory (ships count against the factory beside their sea zone).
    const facs = (isSeaZone(a.zone) ? neighbors(a.zone) : [a.zone]).filter((f) => s.zones[f]?.factory && s.zones[f].owner === p);
    const full = facs.filter((f) => factoryOutput(s, f) > 0 && (s.turnInfo.placedAt[f] || 0) >= factoryOutput(s, f));
    if (full.length && full.length === facs.length) {
      const f = full[0], n = factoryOutput(s, f);
      fail(`${zoneName(f)}'s factory is full: ${n} of ${n} units placed this turn. ${UNPLACED_NOTE[R.unplaced] ?? UNPLACED_NOTE.keep}`);
    }
    fail(`Can't place that in ${zoneName(a.zone)}.`);
  }
  let f = spots.get(a.zone);
  if (a.from && isSeaZone(a.zone)) {
    if (!neighbors(a.zone).includes(a.from) || factoryOutput(s, a.from) - (s.turnInfo.placedAt[a.from] || 0) <= 0) fail('That factory is full.');
    if (!paidBy(s, p, a.from, eco)) fail(`${zoneName(a.from)}'s factory belongs to the other economy.`);
    f = a.from;
  }
  const z = s.zones[a.zone];
  if (R.facilities[type]) {
    // A new factory takes no units this turn (audit D70), an upgraded one no more than it did before (D71).
    if (['minor', 'major', 'upgrade'].includes(type)) (s.turnInfo.factoryCap ??= {})[a.zone] = factoryOutput(s, a.zone);
    if (type === 'minor' || type === 'major') z.factory = { size: type, dmg: 0 };
    else if (type === 'upgrade') z.factory.size = 'major';
    else z[type] = { dmg: 0 };
    s.turnInfo.built.push(a.zone);
  } else {
    const u = addUnit(s, a.zone, type, p);
    if (isSeaZone(a.zone) && R.units[type].kind === 'air') {
      const c = z.units.find((x) => x.type === 'carrier' && x.owner === p && carrierRoom(s, a.zone, x) > 0);
      u.on = c.id;
    }
    if (type === 'carrier') { // planes that were waiting for it come aboard (audit D69)
      for (const w of z.units.filter((x) => x.owner === p && carrierAir(x.type) && !x.on)) if (carrierRoom(s, a.zone, u) > 0) w.on = u.id;
    }
    const key = p === 'china' ? a.zone : f;
    s.turnInfo.placedAt[key] = (s.turnInfo.placedAt[key] || 0) + 1;
  }
  pool[type]--;
  if (!pool[type]) delete pool[type];
  (s.turnInfo.placed ??= []).push({ zone: a.zone, type });
}

// ---------- phases ----------

// Combat is over: the Mongolian pact is settled (audit D66), and where each unit stands is kept for the log.
function startNonCombat(s, p) {
  settleMongolia(s);
  s.turnInfo.nonCombatFrom = Object.fromEntries(Object.entries(s.zones).flatMap(([id, z]) => z.units.filter((u) => u.owner === p).map((u) => [u.id, id])));
}

// What a power did at the end of its turn, for the log: a line for each route or place, as `where: 2 Infantry, 1 Tank`.
function logUnits(s, title, entries) {
  const R = getRules(s), lines = new Map();
  for (const [where, type] of entries) {
    if (!lines.has(where)) lines.set(where, new Map());
    lines.get(where).set(type, (lines.get(where).get(type) || 0) + 1);
  }
  if (!lines.size) return;
  log(s, [`${title}:`, ...[...lines].map(([where, types]) => `${where}: ${unitList(s, types)}`)].join('\n'));
}

// Non-combat moves by where each unit began and ended the phase, whatever way it went.
function logNonCombat(s, p) {
  const from = s.turnInfo.nonCombatFrom ?? {}, now = Object.entries(s.zones).flatMap(([id, z]) => z.units.filter((u) => from[u.id] && from[u.id] !== id).map((u) => ({ u, id })));
  logUnits(s, `${powerName(p, s)}'s non-combat moves`, now.sort((a, b) => a.u.id - b.u.id).map(({ u, id }) => [`${zoneName(from[u.id])} to ${zoneName(id)}`, u.type]));
  delete s.turnInfo.nonCombatFrom;
}

const logPlaced = (s, p) => logUnits(s, `${powerName(p, s)} places`, (s.turnInfo.placed ?? []).map((x) => [zoneName(x.zone), x.type]));

function endPhase(s, p, a, R, rng) {
  switch (s.phase) {
    case 'purchase': {
      const spent = [];
      for (const e of economies(s, p)) {
        const money = purse(s, p, e), cart = money.bought, cost = cartCost(s, cart);
        money.pus -= cost;
        for (const [t, n] of Object.entries(cart)) money.unplaced[t] = (money.unplaced[t] || 0) + n;
        money.bought = {};
        if (cost) spent.push(`${cost}${spent.length ? '' : ' PUs'}${e ? ` in ${ECONOMY_NAMES[e]}` : ''}`);
      }
      if (spent.length) log(s, `${powerName(p, s)} spends ${spent.join(' and ')}.`);
      s.phase = 'combat';
      break;
    }
    case 'combat': {
      const faults = combatFaults(s, p), first = faults.filter((f) => !f.units.length);
      if (first.length) fail(first.map((f) => f.why).join(' '));
      if (faults.length) fail(`TAKEBACK:${faults.map((f) => f.why).join(' ')}`); // the client offers takeBack
      createBattles(s, p, rng);
      s.phase = Object.keys(s.battles).length ? 'battle' : 'noncombat';
      if (s.phase === 'noncombat') startNonCombat(s, p);
      break;
    }
    case 'battle':
      if (Object.values(s.battles).some((b) => b.status !== 'done')) fail('Fight every battle first.');
      s.phase = 'noncombat';
      startNonCombat(s, p);
      break;
    case 'noncombat': {
      const lost = crashCheck(s, p, false);
      if (lost.length && !a.confirm) fail(`CRASH:${lost.length} plane${lost.length > 1 ? 's' : ''} would be lost with nowhere to land.`);
      crashCheck(s, p, true);
      logNonCombat(s, p);
      settleJoins(s, p); // friendly neutrals join as the phase ends (audit D65)
      s.phase = 'place';
      break;
    }
    case 'place': {
      // Units bought and not placed: refunded (standard, audit D09), lost (LHTR) or kept for a later turn.
      const money = economies(s, p).map((e) => purse(s, p, e)), left = money.flatMap((m) => Object.entries(m.unplaced));
      const waiting = crashCheck(s, p, false, true).length; // planes whose new carrier wasn't placed where they are (audit D69)
      const doomed = waiting ? `${waiting} plane${waiting > 1 ? 's' : ''} waiting for a new carrier would be lost.` : '';
      if (left.length && (R.unplaced === 'refund' || R.unplaced === 'lose')) {
        const n = left.reduce((a, [, c]) => a + c, 0);
        const worth = (m) => (R.unplaced === 'refund' ? cartCost(s, m.unplaced) : 0), refund = money.reduce((a, m) => a + worth(m), 0);
        const what = R.unplaced === 'refund' ? `will be refunded (${refund} PUs)` : 'will be lost';
        if (!a.confirm) fail(`UNPLACED:${n} unit${n > 1 ? 's' : ''} still to place ${what}.${doomed && ` ${doomed}`}`);
        const list = unitList(s, new Map(left));
        log(s, R.unplaced === 'refund'
          ? `${powerName(p, s)}: ${list} left unplaced ${n > 1 ? 'are' : 'is'} refunded, ${refund} PUs.`
          : `${powerName(p, s)}: ${list} left unplaced ${n > 1 ? 'are' : 'is'} lost.`);
        for (const m of money) { m.pus += worth(m); m.unplaced = {}; }
      }
      delete s.powers[p].anySide;
      if (doomed && !a.confirm) fail(`CRASH:${doomed}`);
      crashCheck(s, p, true, true);
      logPlaced(s, p);
      collectIncome(s, p, rng);
      nextTurn(s, R);
      break;
    }
    default: fail('Nothing to end.');
  }
}

/**
 * What power p would collect now: { base, bonus, total, blocked }, with the same for each of its economies in `parts`
 * ([{ economy, base, bonus, total, blocked }]; one entry, economy null, for a power with one treasury). An economy whose
 * capital is lost collects nothing, and no other gets its share (audit D85). `convoys`: what enemy ships might still take
 * from the total as it is collected, { most, raids } (convoy.js).
 */
export function incomeFor(s, p) {
  const met = bonusStatus(s, p).filter((b) => b.met);
  const parts = economies(s, p).map((economy) => {
    if (!capitalHeld(s, p, economy)) return { economy, base: 0, bonus: 0, total: 0, blocked: true };
    const base = income(s, p, economy), bonus = met.filter((b) => !economy || b.economy === economy).reduce((n, b) => n + b.pu, 0);
    return { economy, base, bonus, total: base + bonus, blocked: false };
  });
  const sum = (k) => parts.reduce((n, x) => n + x[k], 0);
  return { base: sum('base'), bonus: sum('bonus'), total: sum('total'), blocked: parts.every((x) => x.blocked), parts, convoys: convoyRisk(s, p) };
}

// The ships at a convoy, by power: "2 Submarine, 1 Destroyer".
const shipList = (s, ships) => unitList(s, countTypes(ships));

function collectIncome(s, p, rng) {
  const inc = incomeFor(s, p), convoy = raidConvoys(s, p, rng);
  for (const r of convoy.raids) {
    const whose = [...new Set(r.ships.map((u) => u.owner))].map((q) => powerName(q, s)).join(' and ');
    log(s, `Convoy raid in ${zoneName(r.zone)} by ${whose}: ${shipList(s, r.ships)}${r.rolls ? ` roll ${r.rolls.join(', ')}` : ''}: ${powerName(p, s)} loses ${r.lost} PUs.`);
  }
  // An objective that pays once is spent when it is paid: not while the capital is lost.
  const once = bonusStatus(s, p).filter((b) => b.once && b.met && inc.parts.some((x) => !x.blocked && (!x.economy || x.economy === b.economy)));
  if (once.length) s.objectivesPaid = [...(s.objectivesPaid ?? []), ...once.map((b) => b.once)];
  for (const x of inc.parts) {
    const lost = convoy.by[x.economy] ?? 0;
    purse(s, p, x.economy).pus += x.total - lost;
    const c = x.economy && economyCapital(s, p, x.economy), where = c ? ` in ${ECONOMY_NAMES[x.economy]}` : '';
    const notes = [x.bonus ? `incl. ${x.bonus} bonus` : '', lost ? `less ${lost} lost to convoy raids` : ''].filter(Boolean).join(', ');
    log(s, x.blocked
      ? `${powerName(p, s)} collects nothing${where}: ${c ? zone(c).vc : 'its capital'} is occupied.`
      : `${powerName(p, s)} collects ${x.total - lost} PUs${where}${notes ? ` (${notes})` : ''}.`);
  }
}

const TURN_FLAGS = ['spent', 'mx', 'cm', 'cmCargo', 'fought', 'from', 'amph', 'raid', 'carried', 'retreated', 'submerged', 'bombarded', 'unloadTo', 'loadedFrom', 'first', 'pend', 'dead', 'captured', 'began', 'cargo', 'bombs', 'intercept'];

function nextTurn(s, R) {
  const ended = activePower(s);
  for (const zid in s.zones) for (const u of s.zones[zid].units) {
    for (const f of TURN_FLAGS) delete u[f];
    u.spent = 0; // a number, not missing: movement sums on it
  }
  s.turns = [...(s.turns ?? []), turnReport(s, ended)].slice(-(s.order ?? ORDER).length); // a round of them, for the recap
  s.battles = {};
  watchJapan(s);
  if (R.victoryHold) {
    checkVictoryHeld(s, ended);
    if (s.winner) { s.phase = 'over'; return; }
  }
  s.turn++;
  if (s.turn >= (s.order ?? ORDER).length) {
    s.turn = 0;
    if (R.victoryPoints) countPoints(s);
    else if (!R.victoryHold) checkVictory(s);
    s.round++;
  }
  if (s.winner) { s.phase = 'over'; return; }
  s.phase = 'purchase';
  s.turnInfo = startTurnInfo(s);
  repairShips(s, activePower(s), R);
}

// Damaged battleships and carriers next to a friendly naval base (or anywhere, without bases) are repaired. A
// same-side power's base counts only while both are at war (audit D17, D18). Free ship repairs belong to the purchase &
// repair phase, which a power without its capital skips (audit D10); the UK skips it in the half whose capital is lost (D85).
function repairShips(s, p, R) {
  const able = (id) => capitalHeld(s, p, economyOf(s, p, id));
  for (const zid in s.zones) {
    if (!isSeaZone(zid)) continue;
    const near = !R.bases ? able(zid) : neighbors(zid).some((n) => isLandZone(n) && s.zones[n].navalbase && s.zones[n].navalbase.dmg <= R.baseOpMaxDmg
      && s.zones[n].owner && shares(s, p, s.zones[n].owner, n) && able(n));
    if (!near) continue;
    for (const u of s.zones[zid].units) if (u.owner === p && u.dmg) u.dmg = 0;
  }
}

// ---------- victory ----------

const SIDE_NAMES = { axis: 'The Axis', allies: 'The Allies' };
const THEATRE_NAMES = { europe: 'Europe', pacific: 'the Pacific' };
const cityName = (zid) => zone(zid)?.vc || zoneName(zid);

/**
 * Where each side stands. Standard (audit D05-D08): the Axis need 8 victory cities in Europe or 6 in the Pacific,
 * the Allies all three Axis capitals; the winners must also hold one of their own capitals, and hold it all for a
 * full round. `theatres` is null in rulesets that count cities on the whole board.
 */
export function victoryStatus(s) {
  const R = getRules(s);
  const total = vcCities().length;
  const sideAt = (zid) => sideOf(s.zones[zid].owner);
  const held = (side, cities = vcCities()) => cities.filter((c) => sideAt(vcZone(c)) === side).length;
  const axisCaps = SIDES.axis.filter((p) => capitalZone(p) && sideAt(capitalZone(p)) === 'allies').length;
  const wd = !!R.worldDomination;
  const theatres = R.vcTheatres ? Object.entries(R.vcTheatres).map(([id, target]) => {
    const cities = vcCities().filter((c) => vcTheatre(c) === id);
    return { id, name: THEATRE_NAMES[id] ?? id, target, total: cities.length, held: held('axis', cities) };
  }) : null;
  const axisVcs = held('axis'), alliesVcs = held('allies');
  const axisVcTarget = theatres ? null : wd ? total : R.axisVcTarget;
  const alliesVcTarget = wd ? total : R.alliesVcTarget;
  const own = R.victoryOwnCapital;
  const ownCapital = (side) => !own || own[side].some((p) => capitalZone(p) && sideAt(capitalZone(p)) === side);
  const points = R.victoryPoints ? pointsStatus(s) : null;
  const axisReached = points ? suddenHeld(s, 'axis').length > 0 : theatres ? theatres.some((t) => t.held >= t.target) : axisVcs >= axisVcTarget;
  const alliesReached = points ? suddenHeld(s, 'allies').length > 0 : (!!R.alliesCapitals && axisCaps >= R.alliesCapitals) || (!!alliesVcTarget && alliesVcs >= alliesVcTarget);
  return {
    axisVcs, axisVcTarget, alliesVcs, alliesVcTarget, capitalsTaken: axisCaps, alliesCapitals: R.alliesCapitals, totalVcs: total,
    theatres, points, hold: !!R.victoryHold,
    ownCapitals: own ? { axis: own.axis.map((p) => capitalZone(p)).filter(Boolean).map(cityName), allies: own.allies.map((p) => capitalZone(p)).filter(Boolean).map(cityName) } : null,
    axisReached, alliesReached, // the target alone
    axisMet: axisReached && ownCapital('axis'), alliesMet: alliesReached && ownCapital('allies'), // and an own capital
    claims: s.victoryClaims ?? {}, // { side: { by, round } }: a target being held for a full round (victoryHold)
  };
}

// What a side holds that meets its target, in words.
function targetText(s, side, v) {
  if (v.points) return suddenHeld(s, side).map(cityName).join(' and ');
  if (side === 'axis') {
    const t = v.theatres?.find((x) => x.held >= x.target);
    return t ? `${t.held} victory cities in ${t.name}` : `${v.axisVcs} victory cities`;
  }
  if (v.alliesCapitals && v.capitalsTaken >= v.alliesCapitals) {
    const caps = SIDES.axis.map((p) => capitalZone(p)).filter((z) => z && sideOf(s.zones[z].owner) === 'allies').map(cityName);
    return caps.length > 1 ? `${caps.slice(0, -1).join(', ')} and ${caps[caps.length - 1]}` : caps[0];
  }
  return `${v.alliesVcs} victory cities`;
}

function win(s, side, v, held) {
  s.winner = side;
  s.endRound = s.round;
  log(s, `${SIDE_NAMES[side]} win, holding ${targetText(s, side, v)}${held ? ' for a full round' : ''}.`);
}

// Rulesets without victoryHold: checked once, at the end of each round.
function checkVictory(s) {
  const v = victoryStatus(s);
  if (v.alliesMet) win(s, 'allies', v);
  else if (v.axisMet) win(s, 'axis', v);
}

// Bloodbath (points.js): the last round is over. A capital held now wins at once, without its full round; otherwise the points decide.
function countPoints(s) {
  const { held, target, rounds } = pointsStatus(s);
  if (s.round < rounds) return;
  const v = victoryStatus(s);
  if (v.alliesReached !== v.axisReached) { win(s, v.alliesReached ? 'allies' : 'axis', v); return; }
  s.winner = held >= target ? 'axis' : 'allies';
  s.endRound = s.round;
  log(s, `${SIDE_NAMES[s.winner]} win: after ${s.round} rounds the Axis hold ${held} victory points${s.winner === 'axis' ? ` of the ${target} they needed` : `, and they needed ${target}`}.`);
}

// Standard (audit D07, D08): checked as each turn ends. A side that reaches its target must hold it for a full round,
// to the end of the next turn of the power whose turn it reached it in, so every enemy power gets a turn to answer;
// at that moment it must also hold one of its own capitals. If it holds the target but no capital then, it wins at
// the end of a later turn of that power when it holds both. Games saved before this rule have no claims.
function checkVictoryHeld(s, p) {
  const v = victoryStatus(s);
  const claims = { ...(s.victoryClaims ?? {}) };
  for (const side of ['allies', 'axis']) {
    const c = claims[side];
    if (c && !v[`${side}Reached`]) {
      log(s, `${SIDE_NAMES[side]} no longer hold their target.`, p);
      delete claims[side];
    } else if (!c && v[`${side}Reached`]) {
      claims[side] = { by: p, round: s.round };
      const cap = v.ownCapitals ? ', and one of their own capitals,' : '';
      log(s, `${SIDE_NAMES[side]} hold ${targetText(s, side, v)}: they win if they still hold their target${cap} at the end of ${powerName(p, s)}'s next turn.`, p);
    } else if (c && c.by === p && s.round > c.round && v[`${side}Met`] && !s.winner) {
      win(s, side, v, true);
    }
  }
  s.victoryClaims = claims;
}

/** Short description of what the active power can do now (for the client). */
export function phaseInfo(s) {
  const p = activePower(s);
  return { power: p, phase: s.phase, name: PHASE_NAMES[s.phase], round: s.round };
}

export { landRelation, isLandZone, isSeaZone };
