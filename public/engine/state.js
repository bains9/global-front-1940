// Game state: creation and the read-only queries every other module uses.
import { ORDER, POWERS, sideOf } from './powers.js';
import { getRules } from './rules.js';
import { isSurfaceWarship } from './units.js';
import { zone, zoneIds, landIds, seaIds, isLandZone, capitalZone, canals, neighbors, zoneName, pairKey } from './map.js';

export class GameError extends Error {}
export const fail = (msg) => { throw new GameError(msg); };

// Starting wars, summer 1940.
export const START_WARS = [
  ['germany', 'uk'], ['germany', 'france'], ['germany', 'anzac'],
  ['italy', 'uk'], ['italy', 'france'], ['italy', 'anzac'],
  ['japan', 'china'],
];

/** How a game is saved. One more whenever older saves need a change to go on (upgrade.js), so that a save tells its own age. */
export const SAVE_VERSION = 2;

/**
 * @param {{ rules?: string, options?: object, setup?: Array<[string,string,object]> }} opts
 */
export function newGame({ rules = 'standard', options = {}, setup = [] } = {}) {
  const s = {
    v: SAVE_VERSION, seq: 0, rules, options,
    round: 1, turn: 0, phase: 'purchase',
    powers: {}, zones: {}, war: [], nextId: 1,
    battles: {}, turnInfo: freshTurnInfo(),
    log: [], winner: null,
    politics: { declarations: [], acts: [], sovietAttack: null }, // politics.js: declarations made, acts of war, war-entry triggers
    objectivesPaid: [], // objectives that pay only once and have paid (bonuses.js `once`)
  };
  const R = getRules(s);
  if (R.victoryPoints) s.options = { ...options, gameRounds: R.gameRounds }; // kept, so the length of the game never changes under it
  for (const id of zoneIds()) {
    const z = zone(id);
    if (z.kind === 'sea') { s.zones[id] = { units: [] }; continue; }
    s.zones[id] = {
      owner: z.owner ?? null, orig: (R.chineseOrigin && z.china ? 'china' : z.owner) ?? null,
      // A neutral leans 'axis' or 'allies' or is 'strict'; unowned Dutch land is 'dutch', friendly to the Allies (audit D87).
      neutral: z.owner || z.impassable ? null : R.dutchGuardians && z.dutch ? 'dutch' : (z.neutral ?? 'strict'),
      units: [],
      factory: z.factory ? { size: R.facilityMap?.[z.factory] ?? z.factory, dmg: 0 } : null,
      airbase: R.bases && z.airbase ? { dmg: 0 } : null,
      navalbase: R.bases && z.navalbase ? { dmg: 0 } : null,
    };
    if (!z.owner && z.garrison) for (let i = 0; i < z.garrison; i++) addUnit(s, id, 'infantry', 'neutral');
  }
  for (const [zid, power, counts] of setup) {
    for (const [type, n] of Object.entries(counts)) {
      const t = R.unitMap?.[type] ?? type;
      if (!R.units[t]) continue;
      for (let i = 0; i < n; i++) addUnit(s, zid, t, power);
    }
  }
  seatCarriers(s);
  s.order = [...(R.order ?? ORDER)];
  if (R.politics) for (const [a, b] of START_WARS) setWar(s, a, b);
  else for (const a of ORDER) for (const b of ORDER) if (sideOf(a) !== sideOf(b)) setWar(s, a, b);
  s.usMobilized = atWarIn(s, 'usa'); // its factories become major once it is at war (politics.js mobilizeUsa, audit D74)
  for (const p of ORDER) {
    const [main, ...others] = economies(s, p), start = (e) => ({ pus: R.startPus?.[p] ?? income(s, p, e), bought: {}, unplaced: {} });
    s.powers[p] = start(main);
    for (const e of others) s.powers[p][e] = start(e);
  }
  s.turnInfo = startTurnInfo(s);
  return s;
}

export function freshTurnInfo() {
  // newWar: powers the active power went to war with by its own declaration this turn (audit D13).
  // Optional, added as needed: factoryCap { zone: most units it can place this turn }, for a new or upgraded factory (D70, D71);
  // took and lost, for the turn's record (report.js).
  return { heldAtStart: [], conquered: [], placedAt: {}, built: [], raided: [], warDeclared: [], newWar: [], moves: [] };
}

export function startTurnInfo(s) {
  const p = activePower(s);
  const t = freshTurnInfo();
  t.heldAtStart = landIds().filter((id) => s.zones[id].owner === p);
  t.hostileSeas = seaIds().filter((id) => enemyUnits(s, p, id).some((u) => blocksSea(s, u))); // no retreat there (audit D57)
  if (getRules(s).canalsHeldAtStart) {
    t.canalOwners = {};
    for (const c of canals()) for (const z of c.control) t.canalOwners[z] = s.zones[z]?.owner ?? null;
  }
  return t;
}

export function addUnit(s, zid, type, owner, extra = {}) {
  const R = getRules(s);
  const u = { id: s.nextId++, type, owner, spent: 0, dmg: 0, ...extra };
  if (!R.units[type]) fail(`Unknown unit ${type}`);
  s.zones[zid].units.push(u);
  return u;
}

// Put air units that start at sea onto carriers in the same zone.
export function seatCarriers(s) {
  const R = getRules(s);
  for (const id of zoneIds()) {
    if (isLandZone(id)) continue;
    const us = s.zones[id].units;
    const carriers = us.filter((u) => u.type === 'carrier');
    for (const a of us.filter((u) => R.units[u.type].kind === 'air' && !u.on)) {
      const c = carriers.find((c) => us.filter((x) => x.on === c.id).length < (R.units.carrier.air ?? 2));
      if (c) a.on = c.id;
    }
  }
}

// ---- queries ----
export const activePower = (s) => (s.order ?? ORDER)[s.turn];
export const unitsIn = (s, zid) => s.zones[zid].units;
export function findUnit(s, id) {
  for (const zid in s.zones) {
    const u = s.zones[zid].units.find((x) => x.id === id);
    if (u) return [u, zid];
  }
  return [null, null];
}
export const ownerOf = (s, zid) => s.zones[zid].owner ?? null;
/**
 * The power a territory originally belonged to. A former neutral has none, so it is only ever captured, never
 * liberated (audit D62); games saved before that rule recorded its first taker, which is ignored here. Chinese land
 * Japan holds at the start is China's (D95); games saved before that are put right as they load (upgrade.js).
 */
export const originalOwner = (s, zid) => (zone(zid)?.owner ? s.zones[zid].orig ?? null : null);
export const atWar = (s, a, b) => a !== b && s.war.includes(pairKey(a, b));
export function setWar(s, a, b) { const k = pairKey(a, b); if (!s.war.includes(k)) s.war.push(k); }
export const allied = (a, b) => a === b || (!!sideOf(a) && sideOf(a) === sideOf(b));

/**
 * Is power p at war in this theatre? A power at war with no one is a neutral power (audit D16). The Soviet Union's
 * war is split between the two halves of the standard board (D22): with Germany or Italy it is at war in Europe, with
 * Japan in the Pacific, and in the other half it is still a neutral power. With no theatre (a board without the tag),
 * any war counts.
 */
export function atWarIn(s, p, theatre) {
  if (p === 'ussr' && theatre) return (theatre === 'pacific' ? ['japan'] : ['germany', 'italy']).some((q) => atWar(s, p, q));
  return ORDER.some((q) => atWar(s, p, q));
}

/**
 * May same-side powers a and b share this space: stand in each other's territory, use each other's carriers,
 * transports and naval bases? Only while both are at war there (audit D17, D18, D22). Sea zones themselves are
 * shared whatever the war state; this is asked of the territory, or of the sea zone a carrier is in.
 */
export function shares(s, a, b, zid) {
  if (a === b) return true;
  if (!allied(a, b)) return false;
  const th = zone(zid)?.theatre ?? null;
  return atWarIn(s, a, th) && atWarIn(s, b, th);
}
// Is unit owner `o` an enemy of power `p`? Neutral garrisons are enemies of whoever attacks them.
export const hostile = (s, p, o) => o === 'neutral' ? true : atWar(s, p, o);

export function enemyUnits(s, p, zid) {
  return s.zones[zid].units.filter((u) => u.owner !== 'neutral' && atWar(s, p, u.owner));
}

/** Does enemy unit u make its sea zone hostile (stop ships, bar loading, force a sea battle before a landing)? */
export const blocksSea = (s, u) => (getRules(s).seaHostile === 'any' ? !u.submerged : isSurfaceWarship(u.type));

/**
 * What land no power holds is, whoever's turn it is: 'impassable' (no unit may ever enter: the Sahara, or any neutral
 * where the ruleset closes them), 'allies' or 'axis' (a neutral that leans to that side), 'strict', or 'dutch' (Allied land, open in
 * every ruleset). Null once a power holds it.
 */
export function landStatus(s, zid) {
  if (zone(zid)?.impassable) return 'impassable';
  const z = s.zones[zid];
  if (!z || z.owner) return null;
  return getRules(s).neutrals || z.neutral === 'dutch' ? z.neutral ?? 'strict' : 'impassable';
}
/** The side that holds all the land beside a canal or strait, so its ships may use it; null when it is split or neutral. */
export function canalHolder(s, id) {
  const sides = canals().find((c) => c.id === id).control.map((t) => sideOf(s.zones[t]?.owner));
  return sides[0] && sides.every((x) => x === sides[0]) ? sides[0] : null;
}

/**
 * How power p relates to a land zone: 'own' | 'friendly' | 'unshared' | 'enemy' | 'neutral' | 'pro' | 'closed'.
 * 'unshared': a same-side power's territory that can't be shared while one of the two is at peace (audit D17).
 * Dutch land no one holds counts as Allied land (D87): friendly to an Ally at war, enemy land to an Axis power at war
 * with its guardians, closed to one that isn't yet (D26).
 */
export function landRelation(s, p, zid) {
  const z = s.zones[zid];
  if (!z.owner) {
    if (z.neutral === 'dutch') {
      if (sideOf(p) === 'allies') return atWarIn(s, p, zone(zid)?.theatre ?? null) ? 'friendly' : 'unshared';
      return getRules(s).dutchGuardians.every((q) => atWar(s, p, q)) ? 'enemy' : 'closed';
    }
    if (z.neutral === sideOf(p)) return 'pro';      // pro-our-side neutral
    return 'neutral';
  }
  if (z.owner === p) return 'own';
  if (allied(p, z.owner)) return shares(s, p, z.owner, zid) ? 'friendly' : 'unshared';
  if (atWar(s, p, z.owner)) return 'enemy';
  return 'closed';                                   // a power we're not at war with
}

// ---- two economies (audit D85) ----
// The standard UK keeps two treasuries. `s.powers.uk` holds the Europe economy's money, purchases and units to place, and
// `s.powers.uk.pacific` the Pacific one's. Every other power has the one treasury in `s.powers[p]`. Moves and battles don't
// know about any of this.

/** The economies power p runs: ['europe', 'pacific'], or [null] for a power with a single treasury (or a board without both capitals). */
export function economies(s, p) {
  const split = getRules(s).economies?.[p];
  return split && Object.values(split).every((id) => zone(id)) ? Object.keys(split) : [null];
}
/** Which of p's economies a zone belongs to; null for a power with one. */
export const economyOf = (s, p, zid) => (economies(s, p)[0] ? zone(zid)?.economy ?? zone(zid)?.theatre ?? 'europe' : null);
/** The treasury of one of p's economies: { pus, bought, unplaced }. */
export const purse = (s, p, eco) => (eco && s.powers[p][eco]) || s.powers[p];
/** The capital of power p, or of one of its economies. */
export const economyCapital = (s, p, eco) => (eco ? getRules(s).economies[p][eco] : capitalZone(p));
/** The economy whose capital zone zid is (null for a power's only one); undefined when it is no capital of p's. */
export const capitalFor = (s, p, zid) => economies(s, p).find((e) => economyCapital(s, p, e) === zid);
/** May what economy `eco` bought go in (or at the factory of) territory zid? Units paid for before a saved game's UK was split go on either side that turn (`anySide`, upgrade.js). */
export const paidBy = (s, p, zid, eco) => !eco || !!s.powers[p].anySide || economyOf(s, p, zid) === eco;
/** All of p's money. */
export const treasury = (s, p) => economies(s, p).reduce((n, e) => n + purse(s, p, e).pus, 0);
export const ECONOMY_NAMES = { europe: 'Europe', pacific: 'the Pacific' };

/** The value of the land p holds, or only of the land in one of its economies. */
export function income(s, p, eco = null) {
  let n = 0;
  for (const id of landIds()) if (s.zones[id].owner === p && (!eco || economyOf(s, p, id) === eco)) n += zone(id).value ?? 0;
  return n;
}

// ---- where Chinese units may go (audit D91) ----
const outsideOpen = (s) => !getRules(s).chinaAlsoNeedsWar || atWar(s, 'japan', 'uk');
/** May Chinese units go into zone zid, or over it? Only into Chinese land and the ruleset's few places outside it (`chinaAlso`); never by ship. */
export function chinaMayEnter(s, zid) {
  const R = getRules(s), z = zone(zid);
  if (z.kind === 'sea') return R.chinaFlyAtSea && neighbors(zid).some((n) => isLandZone(n) && chinaMayEnter(s, n));
  return !!z.china || (R.chinaAlso.includes(zid) && outsideOpen(s));
}
/** Why it may not, in words. */
export function chinaLimit(s) {
  if (!outsideOpen(s)) return 'Chinese units may go only into Chinese land until Japan is at war with the UK.';
  const also = getRules(s).chinaAlso.filter((id) => zone(id)).map(zoneName);
  return `Chinese units may go only into Chinese land${also.length ? `, ${also.slice(0, -1).join(', ')} and ${also.at(-1)}` : ''}.`;
}

/** How many units the factory in territory zid can place this turn. */
export function factoryOutput(s, zid) {
  const R = getRules(s);
  const f = s.zones[zid].factory;
  if (!f) return 0;
  const cap = s.turnInfo.factoryCap?.[zid] ?? Infinity; // built or upgraded this turn (audit D70, D71)
  if (R.factoryOutput === 'value') return Math.min(cap, zone(zid).value ?? 0);
  return Math.min(cap, Math.max(0, R.facilities[f.size].output - (f.dmg || 0)));
}

/** Does p hold its capital, or the capital of this one of its economies? */
export function capitalHeld(s, p, eco = null) {
  const c = economyCapital(s, p, eco);
  return !c || s.zones[c].owner === p;
}

export function log(s, msg, p = activePower(s)) {
  s.log.push({ seq: s.seq, r: s.round, p, msg });
  if (s.log.length > 400) s.log.splice(0, s.log.length - 400);
}

/** Count a unit that is gone from the board, for the turn's record (report.js). */
export function noteLoss(s, { owner, type }) {
  const of = ((s.turnInfo.lost ??= {})[owner] ??= {});
  of[type] = (of[type] ?? 0) + 1;
}

/** A power's display name; pass the state so rulesets that rename a seat (BBR's Commonwealth) are honoured. */
/** "2 Infantry, 1 Tank", from how many there are of each kind (an object or a Map). Facilities too. */
export const unitList = (s, counts) => {
  const R = getRules(s);
  return (counts instanceof Map ? [...counts] : Object.entries(counts)).map(([t, n]) => `${n} ${R.units[t]?.name ?? R.facilities[t]?.name ?? t}`).join(', ');
};
/** How many there are of each kind of unit. */
export const countTypes = (units) => units.reduce((n, u) => { n[u.type] = (n[u.type] || 0) + 1; return n; }, {});

export const powerName = (p, s) => (s && getRules(s).powerNames?.[p]?.name) ?? POWERS[p]?.name ?? (p === 'neutral' ? 'Neutral' : p);
export const powerCode = (p, s) => (s && getRules(s).powerNames?.[p]?.code) ?? POWERS[p]?.code ?? '';
export const powerAdj = (p, s) => (s && getRules(s).powerNames?.[p]?.adj) ?? POWERS[p]?.adj ?? (p === 'neutral' ? 'Neutral' : p);
