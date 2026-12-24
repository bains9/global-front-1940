// Movement: path search, validation and applying moves (incl. transports, carriers, blitz, neutrals).
import { getRules } from './rules.js';
import { ORDER } from './powers.js';
import { transportFits, carrierAir } from './units.js';
import { isLandZone, isSeaZone, neighbors, canalOn, zoneName, zone } from './map.js';
import {
  fail, findUnit, atWar, allied, shares, landRelation, enemyUnits, log, noteLoss, powerName, blocksSea, capitalHeld, factoryOutput, economies, purse, paidBy, chinaMayEnter, chinaLimit,
} from './state.js';
import { capture, attackNeutral, canCapture } from './conquest.js';
import { enterBlock, shipBlock, seaEndBlock, noteMove, noteAttack } from './politics.js';

const kindOf = (s, u) => getRules(s).units[u.type].kind;
// Does territory zid's base of this kind work? One taken this turn serves no one until the next turn (audit D41).
const opBase = (s, zid, kind) => {
  const b = s.zones[zid][kind];
  return !!b && b.dmg <= getRules(s).baseOpMaxDmg && !s.turnInfo.conquered.includes(zid);
};

/**
 * Movement allowance for this turn (base move + air/naval base bonus, fixed when the unit first moves). A same-side
 * power's base counts only while both powers are at war (audit D17, D18).
 */
export function maxMove(s, u, zid) {
  if (u.mx) return u.mx;
  const R = getRules(s);
  let m = R.units[u.type].move;
  const k = R.units[u.type].kind;
  if (k === 'air' && isLandZone(zid)) {
    const z = s.zones[zid];
    if (opBase(s, zid, 'airbase') && z.owner && shares(s, u.owner, z.owner, zid)) m += 1;
  }
  if (k === 'sea' && neighbors(zid).some((n) => isLandZone(n) && opBase(s, n, 'navalbase')
      && s.zones[n].owner && shares(s, u.owner, s.zones[n].owner, n))) m += 1;
  return m;
}
export const movesLeft = (s, u, zid) => maxMove(s, u, zid) - (u.spent || 0);

// Ships that make a zone hostile: surface warships, or under LHTR any enemy unit but a submerged sub.
const hasHostileWarship = (s, p, zid) => enemyUnits(s, p, zid).some((u) => blocksSea(s, u));
const hasHostileDestroyer = (s, p, zid) => enemyUnits(s, p, zid).some((u) => u.type === 'destroyer');

/**
 * Why unit u of power p can't sail the canal or strait between sea zones a and b; null when it can (or there's none).
 * Open when your side holds every controlling territory and held it at the start of your turn (audit D01). A power
 * you're not at war with must give permission (D03); that choice is made for it, as every choice during another
 * power's turn is (docs/spec.md): it lets its own side through and refuses the other side.
 */
export function canalBlock(s, p, u, a, b) {
  const c = canalOn(a, b);
  if (!c) return null;
  if (c.subsPass && u?.type === 'submarine') return null; // any power's subs pass the Strait of Gibraltar (D02)
  const ours = (o) => !!o && allied(p, o);
  const other = c.control.map((t) => s.zones[t]?.owner ?? null).find((o) => !ours(o));
  if (other === undefined) {
    const atStart = s.turnInfo.canalOwners; // kept when the ruleset needs the canal held since the turn began
    if (!atStart || c.control.every((t) => ours(atStart[t]))) return null;
    return `The ${c.name} was taken this turn: your ships can use it from your next turn.`;
  }
  if (!other) return `The ${c.name} is held by a neutral country: no ships may pass.`;
  if (atWar(s, p, other)) return `The ${c.name} is held by ${powerName(other, s)}: enemy ships can't pass.`;
  return `${powerName(other, s)} holds the ${c.name} and refuses passage: a power you're not at war with lets only its own side through.`;
}

/** If a sea move fails only because of a canal or strait, say which one and why. */
function canalReason(s, p, u, from, to, phase) {
  const path = destinations(s, p, u, from, phase, { ignoreCanals: true }).get(to);
  if (!path) return null;
  for (let i = 1; i < path.length; i++) {
    const why = canalBlock(s, p, u, path[i - 1], path[i]);
    if (why) return why;
  }
  return null;
}

/** Transport t moved, loaded, unloaded or fought in combat this turn, so it can't load or unload in non-combat (D68). */
const usedInCombat = (t) => !!(t.cm || t.fought || t.cmCargo || t.retreated);

/** Free air slots on carrier c in zone zid. */
export function carrierRoom(s, zid, c) {
  if (c.dmg > 0) return 0;
  const cap = getRules(s).units.carrier.air ?? 2;
  return cap - s.zones[zid].units.filter((x) => x.on === c.id).length;
}
// A same-side power's carrier takes p's planes only while both are at war (audit D17).
export function carrierWithRoom(s, p, zid) {
  return s.zones[zid].units.find((c) => c.type === 'carrier' && shares(s, p, c.owner, zid) && carrierRoom(s, zid, c) > 0);
}

/** Is air unit u stuck aboard a damaged carrier? Nothing takes off or lands there until it is repaired (audit D40). */
export const trapped = (s, zid, u) => !!u.on && s.zones[zid].units.some((c) => c.id === u.on && c.type === 'carrier' && c.dmg > 0);

/** The landings power p is making this combat move: Map<sea zone, land units ashore from it or waiting on its sea battle>. */
export function landings(s, p) {
  const out = new Map();
  for (const zid in s.zones) for (const u of s.zones[zid].units) {
    const sea = u.owner === p && u.cm ? (u.pend ? zid : u.amph) : null;
    if (sea) out.set(sea, [...(out.get(sea) ?? []), u]);
  }
  return out;
}

/**
 * The defenders' planes that could scramble into sea zone `sea` against power p: [{ land, planes }], one entry per
 * working air base beside it. An allied power's planes go only if it is at war with p (audit D45); China's never do (D92).
 */
export function scramblers(s, p, sea) {
  if (!getRules(s).scramble) return [];
  return neighbors(sea).filter((n) => isLandZone(n) && opBase(s, n, 'airbase'))
    .map((land) => ({ land, planes: s.zones[land].units.filter((u) => carrierAir(u.type) && u.owner !== 'china' && atWar(s, p, u.owner)) }))
    .filter((b) => b.planes.length);
}

/** May unit u use combat move just to get away from zone `from`: a sea zone with enemy units, or one it lands from where planes may scramble (audit D28)? */
export function canEscape(s, p, u, from) {
  if (!isSeaZone(from)) return false;
  if (getRules(s).fleeShipsOnly) return kindOf(s, u) === 'sea' && hasHostileWarship(s, p, from);
  return enemyUnits(s, p, from).length > 0 || (landings(s, p).has(from) && scramblers(s, p, from).length > 0);
}

// Does a neutral territory still have its standing army?
const hasArmy = (s, zid) => s.zones[zid].units.some((u) => u.owner === 'neutral');

// Political limits on moving (politics.js) apply only where war must be declared: not in LHTR.
const politicsOn = (s) => !!getRules(s).politics;
const landBlocked = (s, p, zid) => politicsOn(s) && !!enterBlock(s, p, zid);
// China's units stay in and around China (audit D91). One a game saved before that rule left outside may still cross other
// zones on its way home, but stop in none.
const offLimits = (s, p, zid) => p === 'china' && !chinaMayEnter(s, zid);

/** Can air unit u land in zid? (end of non-combat) */
export function canLand(s, p, u, zid) {
  if (p === 'china' && (isSeaZone(zid) || offLimits(s, p, zid))) return false;
  if (isLandZone(zid)) {
    const rel = landRelation(s, p, zid);
    return (rel === 'own' || rel === 'friendly') && !s.turnInfo.conquered.includes(zid);
  }
  if (!carrierAir(u.type)) return false;
  return (!hasHostileWarship(s, p, zid) && !!carrierWithRoom(s, p, zid))
    || economies(s, p).some((e) => carrierYards(s, p, e).has(zid) && waiting(s, p, e).length < newDecks(s, p, e));
}

// ---------- planes and carriers bought this turn (audit D69) ----------
// A fighter or tactical bomber may end its turn at sea beside its owner's factory, even among enemy ships, where a
// carrier bought this turn will be placed. If the carrier isn't placed there, the plane is lost as the turn ends.
// Each of the UK's economies places its own carriers beside its own factories (`eco`, D85).

/** Sea zones where p can place the carriers it has bought: beside a working factory it has held since its turn began. */
function carrierYards(s, p, eco) {
  if (!purse(s, p, eco).unplaced.carrier || !capitalHeld(s, p, eco)) return new Set();
  return new Set(s.turnInfo.heldAtStart.filter((f) => s.zones[f].owner === p && factoryOutput(s, f) > 0 && paidBy(s, p, f, eco)).flatMap(neighbors).filter(isSeaZone));
}
const newDecks = (s, p, eco) => (purse(s, p, eco).unplaced.carrier || 0) * (getRules(s).units.carrier.air ?? 2);
// p's planes in those zones beyond what the carriers already there have room for.
const waiting = (s, p, eco) => [...carrierYards(s, p, eco)].flatMap((z) => {
  const room = s.zones[z].units.filter((c) => c.type === 'carrier' && shares(s, p, c.owner, z)).reduce((n, c) => n + carrierRoom(s, z, c), 0);
  return s.zones[z].units.filter((u) => u.owner === p && carrierAir(u.type) && !u.on).slice(room);
});

/**
 * One step from a to b: can the unit enter b, and keep going after it? With `ignorePolitics` the political limits
 * are left out, to find a route that only politics closes (and say why).
 */
function step(s, p, u, kind, a, b, phase, blitz, ignoreCanals, ignorePolitics) {
  const R = getRules(s);
  if (isLandZone(b) && zone(b).impassable) return null; // no unit may enter or pass (audit D04)
  if (isLandZone(b) && kind !== 'sea' && !ignorePolitics && landBlocked(s, p, b)) return null;
  const relOf = (zid) => { const r = landRelation(s, p, zid); return ignorePolitics && r === 'unshared' ? 'friendly' : r; };
  if (kind === 'air') {
    if (isLandZone(b)) {
      const rel = relOf(b);
      // Planes enter a neutral only to attack its army, and never fly over one (audit D63).
      if (rel === 'neutral') return R.neutrals && phase === 'combat' && hasArmy(s, b) ? { pass: false, pen: 0 } : null;
      if (rel === 'pro' || rel === 'closed' || rel === 'unshared') return null;
    }
    return { pass: true, pen: 0 };
  }
  if (kind === 'sea') {
    if (!isSeaZone(b) || (!ignoreCanals && canalBlock(s, p, u, a, b))) return null;
    const blocked = u.type === 'submarine' ? hasHostileDestroyer(s, p, b) : hasHostileWarship(s, p, b);
    if (phase === 'noncombat' && hasHostileWarship(s, p, b)) {
      if (u.type !== 'submarine') return null;
      // LHTR: a sub slips past in non-combat unless a destroyer is there, but can't stop among enemy ships.
      if (R.ncSubs === 'pass') return hasHostileDestroyer(s, p, b) ? null : { pass: true, pen: 0, noEnd: true };
      // Standard (D67): a sub moves through and into hostile zones as in combat move, stopping at a destroyer.
    }
    return { pass: !blocked, pen: enemyUnits(s, p, b).length ? 1 : 0 };
  }
  // land
  if (!isLandZone(b)) return null;
  const rel = relOf(b);
  if (rel === 'closed' || rel === 'unshared') return null;
  const enemies = s.zones[b].units.some((x) => x.owner === 'neutral' || atWar(s, p, x.owner));
  if (phase === 'noncombat') {
    if (rel === 'own' || rel === 'friendly') return { pass: true, pen: 0 };
    return rel === 'pro' && R.neutrals ? { pass: false, pen: 0 } : null; // into a friendly neutral, not through it (audit D65)
  }
  if (rel === 'own' || rel === 'friendly') return { pass: !enemies, pen: 0 };
  if (rel === 'enemy') {
    const z = s.zones[b];
    const stops = R.blitzStopFacilities && (z.factory || z.airbase || z.navalbase);
    return { pass: blitz && !enemies && !stops, pen: 1 };
  }
  return rel === 'neutral' && R.neutrals ? { pass: false, pen: 0 } : null;
}

// A land unit or ship that has met the enemy in combat move stops there: a second order can't take it further. A tank
// (or a mech with one) in empty enemy land may go on, as it could have in one order (audit D33, D34).
function stoppedAt(s, p, u, zid, phase, blitz) {
  const kind = kindOf(s, u);
  return phase === 'combat' && !!u.cm && kind !== 'air' && !step(s, p, u, kind, zid, zid, phase, blitz, true, true)?.pass;
}

// Combat moves end in hostile land. Land units may end in friendly land only after a blitz, planes only to get away from
// a contested sea zone (audit D28). A move that ends at sea is looked at when the phase ends (combatmove.js).
function endsWell(s, p, u, kind, path, blitz) {
  const to = path[path.length - 1];
  if (!isLandZone(to) || !['own', 'friendly'].includes(landRelation(s, p, to)) || enemyUnits(s, p, to).length) return true;
  if (kind === 'air') return canEscape(s, p, u, u.began ?? path[0]);
  // Combat moves all happen at once: land a tank has just blitzed was hostile when this unit set out too, whether this
  // one ends there or, blitzing itself, drives on from it or through it.
  const taken = (z) => s.turnInfo.conquered.includes(z);
  return taken(to) || path.slice(0, -1).some((z) => landRelation(s, p, z) === 'enemy' || (blitz && taken(z)));
}

const friendlyNeutral = (zid) => `${zoneName(zid)} is a friendly neutral, so it can't be attacked: move land units in during non-combat, and it joins you when that phase ends.`;

/**
 * Refuse a move that has no route, saying why when the reason isn't distance. Given the unit and where it starts,
 * a route that only politics closes is named by the territory that closes it.
 */
function unreachable(s, p, kind, name, to, phase, u = null, from = null, opts = {}) {
  const rel = isLandZone(to) ? landRelation(s, p, to) : null;
  if (offLimits(s, p, to)) fail(chinaLimit(s));
  if (u && from && stoppedAt(s, p, u, from, phase, opts.blitz)) fail(`${name} must stop in ${zoneName(from)}: that is where its combat move met the enemy.`);
  if (isLandZone(to) && zone(to).impassable) fail(`Units can't enter ${zoneName(to)}: it is impassable.`);
  if (!getRules(s).neutrals && (rel === 'neutral' || rel === 'pro')) fail(`${zoneName(to)} is neutral, and neutrals are closed in this ruleset.`);
  if (politicsOn(s) && kind !== 'sea') {
    if (isLandZone(to)) { const why = enterBlock(s, p, to); if (why) fail(why); }
    const path = u && from && destinations(s, p, u, from, phase, { ...opts, ignorePolitics: true }).get(to);
    for (const z of path ? path.slice(1) : []) { const why = isLandZone(z) && enterBlock(s, p, z); if (why) fail(why); }
  }
  if (kind === 'air' && rel === 'pro') fail(`Planes can't fly into ${zoneName(to)}: it is a friendly neutral, and only land units can move into it.`);
  if (kind === 'air' && rel === 'neutral') {
    if (phase !== 'combat') fail(`Planes can't fly into neutral ${zoneName(to)}: they enter a neutral only to attack it, in combat move.`);
    if (!hasArmy(s, to)) fail(`${zoneName(to)} has no army for planes to attack; only land units can take it.`);
  }
  if (rel === 'pro' && phase === 'combat') fail(friendlyNeutral(to));
  if (rel === 'neutral' && phase === 'noncombat') fail(`${zoneName(to)} is neutral and not on your side: it can only be attacked, in combat move.`);
  if (rel === 'closed') fail(`${name} can't enter ${zoneName(to)}: you're not at war with its owner.`);
  if (phase === 'combat' && u && from && destinations(s, p, u, from, phase, { ...opts, anyEnd: true }).has(to)) {
    fail(`${name} can't end its combat move in ${zoneName(to)}, which is friendly: move there in non-combat.`);
  }
  fail(`${name} can't reach ${zoneName(to)}${phase === 'noncombat' ? ' in non-combat' : ''}.`);
}

/**
 * All destinations of unit u from zone `from`: Map<zoneId, path>. Excludes loading/unloading, sea zones a ship may
 * pass but not end in for political reasons (politics.js seaEndBlock), and friendly land a combat move can't end in
 * (unless `anyEnd`).
 */
export function destinations(s, p, u, from, phase, { blitz = false, ignoreCanals = false, ignorePolitics = false, anyEnd = false } = {}) {
  const kind = kindOf(s, u);
  blitz ||= !!getRules(s).units[u.type]?.blitz;
  if (stoppedAt(s, p, u, from, phase, blitz) || (kind === 'air' && trapped(s, from, u))) return new Map();
  const endBlocked = (zid) => kind === 'sea' && !ignorePolitics && politicsOn(s) && !!seaEndBlock(s, p, u, zid);
  const left = movesLeft(s, u, from);
  const out = new Map();
  let frontier = [{ path: [from], pen: 0 }];
  const seen = new Set([from]);
  for (let d = 1; d <= left; d++) {
    frontier.sort((x, y) => x.pen - y.pen);
    const next = [];
    for (const { path, pen } of frontier) {
      const cur = path[path.length - 1];
      for (const nb of neighbors(cur)) {
        if (nb === from) continue;
        const st = step(s, p, u, kind, cur, nb, phase, blitz, ignoreCanals, ignorePolitics), away = offLimits(s, p, nb);
        if (!st || (away && !offLimits(s, p, cur))) continue;
        const np = [...path, nb];
        if (!out.has(nb) && !st.noEnd && !away && !endBlocked(nb) && (phase !== 'combat' || anyEnd || endsWell(s, p, u, kind, np, blitz))) out.set(nb, np);
        if (st.pass && !seen.has(nb)) { seen.add(nb); next.push({ path: np, pen: pen + st.pen }); }
      }
    }
    frontier = next;
  }
  return out;
}

// Everywhere p's carrier c could still sail this turn from zone `from`. Enemy ships in the way may be sunk by then, so they don't count.
function sailingRange(s, p, c, from) {
  const seen = new Set([from]);
  let frontier = [from];
  for (let left = movesLeft(s, c, from); left > 0; left--) {
    frontier = [...new Set(frontier.flatMap((a) => neighbors(a).filter((b) => isSeaZone(b) && !seen.has(b) && !canalBlock(s, p, c, a, b))))];
    for (const z of frontier) seen.add(z);
  }
  return [...seen].filter((z) => z === from || !politicsOn(s) || !seaEndBlock(s, p, c, z));
}

/**
 * Sea zones where one of p's fighters or tactical bombers might find a deck by the end of the turn (audit D32): p's own
 * carriers, where they are or could still sail in non-combat; its allies' where they are; and one it has bought. `busy`:
 * zones whose ships fight, so can't move on. Guests take up room, p's own planes can fly off. An attack is refused only
 * when no landing is possible at all: each plane is looked at on its own, so several may count on the same deck, and a
 * carrier may count on a fleet in its way being sunk.
 */
export function deckZones(s, p, busy = new Set()) {
  const out = new Set(economies(s, p).flatMap((e) => [...carrierYards(s, p, e)])), room = getRules(s).units.carrier.air ?? 2;
  for (const zid in s.zones) for (const c of s.zones[zid].units) {
    if (c.type !== 'carrier' || c.dmg > 0 || !shares(s, p, c.owner, zid)) continue;
    if (s.zones[zid].units.filter((x) => x.on === c.id && x.owner !== p).length >= room) continue;
    for (const z of c.owner === p && !c.cm && !busy.has(zid) ? sailingRange(s, p, c, zid) : [zid]) out.add(z);
  }
  return out;
}

const landsAt = (s, p, u, z, decks) => (isLandZone(z) ? canLand(s, p, u, z) : carrierAir(u.type) && decks.has(z));
// Land a plane can't fly over on its way to a landing.
const noOverflight = (s, p, z) => isLandZone(z) && (zone(z).impassable || ['neutral', 'pro', 'closed', 'unshared'].includes(landRelation(s, p, z)) || landBlocked(s, p, z));

/** Every zone one of p's planes at zid can fly to on its way to a landing, with `left` moves: the nearest first. */
export function* flight(s, p, zid, left) {
  let frontier = [zid];
  const seen = new Set([zid]);
  yield zid;
  for (let d = 1; d <= left; d++) {
    const next = [];
    for (const cur of frontier) for (const nb of neighbors(cur)) {
      if (seen.has(nb) || (offLimits(s, p, nb) && !offLimits(s, p, cur))) continue;
      if (noOverflight(s, p, nb)) continue;
      seen.add(nb);
      yield nb;
      next.push(nb);
    }
    frontier = next;
  }
}

/** Can an air unit that ends its combat move at zid with `left` moves still reach a landing spot? `decks`: see deckZones. */
export function landingInReach(s, p, u, zid, left, decks = deckZones(s, p)) {
  for (const z of flight(s, p, zid, left)) if (landsAt(s, p, u, z, decks)) return true;
  return false;
}

/**
 * How far every zone is from the nearest place a plane like u could land: Map<zoneId, moves>. The same question as
 * landingInReach, answered for the whole board at once, for the map's highlights.
 */
export function landingDistances(s, p, u, decks = deckZones(s, p)) {
  const out = new Map(Object.keys(s.zones).filter((z) => landsAt(s, p, u, z, decks)).map((z) => [z, 0]));
  for (const [z, d] of out) { // a Map also visits what is added on the way, so this goes outward from the landings
    if (noOverflight(s, p, z)) continue;
    // The way there runs from nb to z, and China's planes may not leave the land open to them (as in landingInReach).
    for (const nb of neighbors(z)) if (!out.has(nb) && !(offLimits(s, p, z) && !offLimits(s, p, nb))) out.set(nb, d + 1);
  }
  return out;
}

// ---------- applying moves ----------

export function detach(s, zid, u) {
  const list = s.zones[zid].units;
  list.splice(list.indexOf(u), 1);
}
export function attach(s, zid, u) { s.zones[zid].units.push(u); }

export function relocate(s, u, from, to) {
  detach(s, from, u); attach(s, to, u);
  // Cargo travels with its transport. A carrier takes only an ally's guest planes as cargo: its owner's planes
  // launch before it moves and act on their own (standard rules, audit D38), so they stay behind, airborne. Nothing
  // takes off from a damaged carrier (D40), so there they all ride along.
  if (u.type === 'transport' || u.type === 'carrier') {
    for (const c of s.zones[from].units.filter((x) => x.on === u.id)) {
      if (u.type === 'carrier' && c.owner === u.owner && !u.dmg) { c.on = null; continue; }
      detach(s, from, c); attach(s, to, c);
      if (u.type === 'carrier') c.carried = true;
    }
  }
}

/**
 * Move units. action: { units: id[], to: zoneId, raid?: bool }
 */
export function applyMove(s, p, action) {
  const phase = s.phase;
  if (phase !== 'combat' && phase !== 'noncombat') fail('You can only move units in a movement phase.');
  const R = getRules(s);
  // Combat move is for powers at war (audit D16): a power at war with no one moves only in non-combat.
  if (phase === 'combat' && R.politics && !ORDER.some((q) => atWar(s, p, q))) {
    fail(`${powerName(p, s)} is at war with no one, so it makes no combat moves: move units in non-combat.`);
  }
  const ids = [...new Set(action.units || [])];
  if (!ids.length) fail('No units selected.');
  const to = action.to;
  if (!s.zones[to]) fail('Unknown destination.');
  const picked = ids.map((id) => {
    const [u, zid] = findUnit(s, id);
    if (!u) fail('A selected unit no longer exists.');
    if (u.owner !== p) fail('You can only move your own units.');
    return { u, zid };
  });
  // Mechs blitz only along with tanks: one with each tank setting out from the same territory (audit D33).
  const pairs = {};
  for (const { u, zid } of picked) if (u.type === 'tank') pairs[zid] = R.mechBlitzPairs ? (pairs[zid] || 0) + 1 : Infinity;
  for (const it of picked) it.paired = it.u.type === 'mech' && pairs[it.zid]-- > 0;

  // A group moves together: every land route is checked on the board as it was before the move,
  // so a blitz by one unit doesn't open the way for the others.
  for (const { u, zid, paired } of picked) {
    if (kindOf(s, u) !== 'land' || u.on || !isLandZone(to) || zid === to) continue;
    const stuck = moveBlock(s, p, u, zid, phase);
    if (stuck) fail(stuck[1]); // before the route: what holds the unit is the better answer
    const blitz = !!R.units[u.type]?.blitz || paired;
    if (!destinations(s, p, u, zid, phase, { blitz }).has(to)) unreachable(s, p, 'land', R.units[u.type].name, to, phase, u, zid, { blitz });
  }

  // Cargo ordered along with its own transport: land units ride aboard to a sea zone. A carrier's own planes
  // are never cargo (audit D38): ordered with it, they fly alongside.
  const inGroup = new Set(picked.map(({ u }) => u.id));
  const rides = ({ u }) => !!u.on && inGroup.has(u.on) && kindOf(s, u) === 'land' && isSeaZone(to);
  const moving = picked.filter((it) => !rides(it));
  // Order: in combat planes take off first; in non-combat they go after the ships, so a carrier sailing with
  // them is there to land on. Infantry last, so heavier units load first.
  const rank = ({ u }) => (kindOf(s, u) === 'air' ? (phase === 'combat' ? 0 : 1.5) : u.type === 'infantry' ? 2 : 1);
  moving.sort((a, b) => rank(a) - rank(b));
  // Record the move for the map's arrows: one entry per route, with the units that took it.
  // A unit sent on from where an earlier order took it keeps one route, from where it set out (a blitz in two steps).
  const byRoute = new Map(), legs = [];
  for (const { u, zid, paired } of moving) {
    const onward = phase === 'combat' && u.cm && !(kindOf(s, u) === 'land' && (isSeaZone(zid) || isSeaZone(to)));
    const leg = moveOne(s, p, u, zid, to, phase, { ...action, groupHasTank: paired, groupTakes: picked.some((x) => canCapture(s, x.u)), R });
    legs.push(leg);
    const path = [...((onward && routeTo(s, u, zid)) || [zid]), ...leg.slice(1)];
    const key = path.join('>');
    if (!byRoute.has(key)) byRoute.set(key, { owner: p, phase, path, units: {}, ...(action.raid ? { raid: true } : {}) });
    const m = byRoute.get(key);
    m.units[u.type] = (m.units[u.type] || 0) + 1;
  }
  (s.turnInfo.moves ||= []).push(...byRoute.values());
  for (const leg of new Map(legs.map((l) => [l.join('>'), l])).values()) noteMove(s, p, leg); // acts of war the move commits (D23, D24)
}

/** Take unit u off the combat route that brought it to zone zid, and return that route; null if none is recorded. */
function routeTo(s, u, zid) {
  const moves = s.turnInfo.moves ?? [], i = moves.findLastIndex((m) => m.phase === 'combat' && m.units[u.type] && m.path.at(-1) === zid);
  if (i < 0) return null;
  const m = moves[i];
  if (!--m.units[u.type]) delete m.units[u.type];
  if (!Object.keys(m.units).length) moves.splice(i, 1);
  return m.path;
}

/**
 * Why unit u of power p, in zone zid, can't move at all now, wherever it was sent: [a few words, the whole reason]. Null
 * when nothing holds it. One rule for both sides: the engine refuses with the second, and the move panel greys the unit
 * out with the first.
 */
export function moveBlock(s, p, u, zid, phase = s.phase) {
  const { kind, name } = getRules(s).units[u.type];
  if (u.fought && kind !== 'air') return ['fought', `${name} has already fought this turn.`];
  if (phase === 'noncombat' && u.cm && kind !== 'air') return ['moved in combat', `${name} moved in combat this turn and can't move again.`];
  if (kind === 'air' && trapped(s, zid, u)) return ['carrier damaged', `${name} can't take off: the carrier it is on is damaged. It is free once the carrier is repaired.`];
  if (u.carried) return ['carried', `${name} was carried this turn and can't fly off now.`];
  if (u.type === 'aa' && phase === 'combat') return ['moves in non-combat', 'AA guns only move in the non-combat phase.'];
  if (u.captured) return ['just captured', `${name} was captured this turn and can't move until your next turn.`];
  if (kind === 'sea' && u.unloadTo) return ['unloaded', 'A transport that unloaded can\'t move again this turn.'];
  const ship = kind === 'land' && u.on ? s.zones[zid].units.find((x) => x.id === u.on) : null;
  if (ship && ship.owner !== p && u.loadedFrom) return ['lands next turn', `${name} boarded an ally's transport this turn: it can land on your next turn.`]; // D37
  if (ship && phase === 'noncombat' && usedInCombat(ship)) return ['transport used in combat', 'That transport moved, loaded, unloaded or fought in combat this turn, so it can\'t unload in non-combat.'];
  return null;
}

function moveOne(s, p, u, from, to, phase, opts) {
  const R = opts.R;
  const kind = R.units[u.type].kind;
  const name = R.units[u.type].name;
  if (from === to) fail(`${name} is already there.`);
  const stuck = moveBlock(s, p, u, from, phase);
  if (stuck) fail(stuck[1]);

  // Only units that can take territory bring in a friendly neutral; an AA gun may come along (audit D65).
  const joins = kind === 'land' && isLandZone(to) && landRelation(s, p, to) === 'pro';
  if (joins && phase === 'noncombat' && R.neutrals && !opts.groupTakes && !s.zones[to].units.some((x) => x.owner === p && canCapture(s, x))) {
    fail(`${name} can't bring ${zoneName(to)} in on its own: infantry, artillery, mechanized infantry or tanks must move in too.`);
  }

  // Land unit getting off a transport.
  if (kind === 'land' && u.on) { unload(s, p, u, from, to, phase); return [from, to]; }
  // Land unit getting on a transport.
  if (kind === 'land' && isSeaZone(to)) { load(s, p, u, from, to, phase); return [from, to]; }

  if (!u.mx) u.mx = maxMove(s, u, from);
  u.spent ||= 0; // games saved before spent reset to 0 each turn
  const blitz = !!R.units[u.type]?.blitz || (u.type === 'mech' && opts.groupHasTank);
  if (kind === 'sea' && R.politics) { const why = seaEndBlock(s, p, u, to); if (why) fail(why); } // D19, D25
  const dest = destinations(s, p, u, from, phase, { blitz });
  const path = dest.get(to);
  if (!path && kind === 'sea') { const why = canalReason(s, p, u, from, to, phase); if (why) fail(why); }
  if (!path) unreachable(s, p, kind, name, to, phase, u, from, { blitz });
  const used = path.length - 1;

  if (kind === 'air') {
    const left = u.mx - u.spent - used;
    if (phase === 'noncombat' && !canLand(s, p, u, to)) {
      const why = R.politics && isSeaZone(to) && carrierAir(u.type) && shipBlock(s, p, to, 'carrier', (c) => carrierRoom(s, to, c) > 0);
      fail(why || `${name} can't land in ${zoneName(to)}.`);
    }
    if (opts.raid) {
      const z = s.zones[to];
      if (!isLandZone(to) || landRelation(s, p, to) !== 'enemy') fail('Bombing raids target enemy territory.');
      const escort = u.type === 'fighter' && R.raidEscorts; // audit D49
      if (u.type !== 'bomber' && u.type !== 'tactical' && !escort) fail(`Only bombers${R.units.tactical ? ' and tactical bombers' : ''} make bombing raids.`);
      if (!z.factory && !z.airbase && !z.navalbase) fail(`${zoneName(to)} has no factory${R.bases ? ', air base or naval base' : ''} to bomb.`);
      if (u.type === 'tactical' && !z.airbase && !z.navalbase) {
        fail(`Tactical bombers can bomb only air bases and naval bases, and ${zoneName(to)} has neither. Strategic bombers can bomb its factory; to attack the units there, move without a raid.`);
      }
    }
    if (phase === 'combat' && !landingInReach(s, p, u, to, left)) {
      fail(`${name} would have nowhere to land after flying to ${zoneName(to)}: a plane must keep enough range to reach friendly land, or a carrier that could be there.`);
    }
  }

  // Blitz: capture empty enemy territory passed through, or left by a second order.
  if (kind === 'land' && phase === 'combat') {
    for (const mid of path.slice(0, -1)) {
      if (landRelation(s, p, mid) === 'enemy') { noteAttack(s, p, mid); capture(s, mid, p); }
    }
  }
  u.spent += used;
  if (u.on && kind === 'air') u.on = null;
  relocate(s, u, from, to);
  u.from = path[path.length - 2];
  if (phase === 'combat') { u.cm = true; if (kind !== 'land') u.began ??= from; }
  if (opts.raid && kind === 'air') u.raid = true; else delete u.raid; // a raid is flown by the planes last ordered to make one
  if (kind === 'air' && phase === 'noncombat' && isSeaZone(to)) {
    u.on = carrierWithRoom(s, p, to)?.id ?? null; // none yet: it waits for a new carrier (D69)
  }
  if (kind !== 'sea' && phase === 'combat' && isLandZone(to) && landRelation(s, p, to) === 'neutral') attackNeutral(s, to, p);
  if (joins) u.spent = u.mx; // it stops there
  return path;
}

// Room for land unit u aboard transport t in sea zone zid?
const fits = (s, zid, t, u) => transportFits([...s.zones[zid].units.filter((c) => c.on === t.id).map((c) => c.type), u.type]);

/**
 * The transport in sea zone zid that land unit u of power p would board, or null: one of its own, or in non-combat an
 * ally's while both are at war (audit D37; it sails on its owner's turn, and the unit lands on its next). Chinese units
 * never board one. `stayed`: only transports that haven't moved this turn (D13).
 */
export function transportFor(s, p, u, zid, phase, stayed = false) {
  const here = s.zones[zid].units, aboard = (t) => here.filter((c) => c.on === t.id).length, own = (t) => (t.owner === p ? 1 : 0);
  if (p === 'china') return null;
  return here.filter((t) => t.type === 'transport' && !t.unloadTo && fits(s, zid, t, u) && !(phase === 'noncombat' && usedInCombat(t))
    && (own(t) ? !(stayed && t.cm) : phase === 'noncombat' && shares(s, p, t.owner, zid)))
    .sort((a, b) => own(b) - own(a) || aboard(b) - aboard(a))[0] ?? null;
}

function load(s, p, u, from, to, phase) {
  const R = getRules(s);
  if (!isLandZone(from)) fail('Units load from a coastal territory.');
  if (!neighbors(from).includes(to)) fail(`${zoneName(to)} isn't next to ${zoneName(from)}.`);
  if (u.spent > 0) fail(`${R.units[u.type].name} has already moved and can't load.`);
  // In the combat move of a declaration of war, transports already in a zone the declaration made hostile may
  // still load there (audit D13); any other hostile zone is closed to loading.
  let onlyStayed = false;
  if (hasHostileWarship(s, p, to)) {
    const fresh = s.turnInfo.newWar ?? [];
    const justHostile = phase === 'combat' && R.politics && enemyUnits(s, p, to).filter((x) => blocksSea(s, x)).every((x) => fresh.includes(x.owner));
    if (!justHostile) fail(`Enemy ${R.seaHostile === 'any' ? 'ships' : 'warships'} are in that sea zone.`);
    onlyStayed = true;
  }
  const t = transportFor(s, p, u, to, phase, onlyStayed), name = R.units[u.type].name;
  if (!t) {
    const ships = s.zones[to].units.filter((x) => x.type === 'transport' && allied(p, x.owner)), mine = ships.filter((x) => x.owner === p);
    if (p === 'china') fail('Chinese units can\'t board transports.');
    if (onlyStayed && !mine.some((x) => !x.cm && !x.unloadTo)) {
      fail(`Enemy warships are in ${zoneName(to)}: only transports already in it when you declared war may load there this turn.`);
    }
    if (phase === 'noncombat' && mine.some(usedInCombat)) {
      fail(`Your transports in ${zoneName(to)} moved, loaded, unloaded or fought in combat this turn, so they can't load in non-combat.`);
    }
    if (phase === 'combat' && ships.length > mine.length) fail(`${name} can board an ally's transport only in non-combat: the ally sails it on its own turn, and it lands on your next.`);
    fail(shipBlock(s, p, to, 'transport', (x) => fits(s, to, x, u)) || `No transport in ${zoneName(to)} has room for ${name}.`);
  }
  detach(s, from, u); attach(s, to, u);
  u.on = t.id;
  u.mx = R.units[u.type].move;
  u.spent = u.mx;
  u.loadedFrom = from;
  if (phase === 'combat') { u.cm = true; t.cmCargo = true; }
}

/** Why power p can't unload land units into land zone zid in this phase; null when it can. */
export function unloadBlock(s, p, zid, phase) {
  const R = getRules(s), rel = landRelation(s, p, zid);
  if (zone(zid).impassable) return `Units can't enter ${zoneName(zid)}: it is impassable.`;
  if (offLimits(s, p, zid)) return chinaLimit(s);
  if (!R.neutrals && (rel === 'neutral' || rel === 'pro')) return `${zoneName(zid)} is neutral, and neutrals are closed in this ruleset.`;
  if (R.politics) { const why = enterBlock(s, p, zid); if (why) return why; } // D16, D17, D24, D26
  if (rel === 'closed') return `You're not at war with ${zoneName(zid)}'s owner.`;
  if (phase === 'combat') {
    if (rel === 'own' || rel === 'friendly') return 'Unload into friendly territory in the non-combat phase.';
    return rel === 'pro' ? friendlyNeutral(zid) : null;
  }
  return ['own', 'friendly', 'pro'].includes(rel) ? null : 'Non-combat unloading only into friendly territory.';
}

function unload(s, p, u, from, to, phase) {
  if (!isLandZone(to) || !neighbors(from).includes(to)) fail(`Can't unload into ${zoneName(to)} from here.`);
  const t = s.zones[from].units.find((x) => x.id === u.on);
  if (!t) fail('Transport missing.');
  if (t.unloadTo && t.unloadTo !== to) fail(`That transport already unloaded into ${zoneName(t.unloadTo)} this turn.`);
  const rel = landRelation(s, p, to);
  const why = unloadBlock(s, p, to, phase);
  if (why) fail(why);
  if (phase === 'noncombat' && hasHostileWarship(s, p, from)) fail('Enemy warships block unloading here.');
  t.unloadTo = to;
  t.mx = t.mx || maxMove(s, t, from);
  t.spent = t.mx;
  if (phase === 'combat') t.cmCargo = true;
  if (phase === 'combat' && rel === 'neutral') attackNeutral(s, to, p); // the attack counts even if the landing is stopped at sea
  if (phase === 'combat' && hasHostileWarship(s, p, from)) {
    // Lands only after the sea battle here is won.
    u.pend = to;
    u.cm = true;
    return;
  }
  detach(s, from, u); attach(s, to, u);
  u.on = null;
  u.amph = from;
  u.from = from;
  if (phase === 'combat') u.cm = true;
  u.mx = maxMove(s, u, to); u.spent = u.mx; // unloading is its whole move, even if it was aboard when the turn began (audit D96)
}

/**
 * Power p's landing from sea zone `sea` waits on a sea battle there after all: its units ashore go back aboard the
 * transports that put them there. Heavier units first, as only one fits on each.
 */
export function boardAgain(s, p, sea) {
  const ashore = (landings(s, p).get(sea) ?? []).filter((u) => !u.pend).sort((a, b) => (a.type === 'infantry' ? 1 : 0) - (b.type === 'infantry' ? 1 : 0));
  const afloat = s.zones[sea].units;
  for (const u of ashore) {
    const land = findUnit(s, u.id)[1];
    const t = afloat.find((x) => x.type === 'transport' && x.unloadTo === land && transportFits([...afloat.filter((c) => c.on === x.id).map((c) => c.type), u.type]));
    if (!t) continue;
    detach(s, land, u); attach(s, sea, u);
    u.on = t.id; u.pend = land;
    delete u.amph;
  }
}

/** Land units waiting on a sea battle in `sea` come ashore (or not). */
export function landPending(s, sea, ok) {
  for (const u of [...s.zones[sea].units.filter((x) => x.pend)]) {
    if (ok) {
      const to = u.pend;
      detach(s, sea, u); attach(s, to, u);
      u.on = null; u.amph = sea; u.from = sea; delete u.pend;
    } else delete u.pend;
  }
}

/**
 * End of non-combat: air units with nowhere to land are lost. Returns those destroyed. Planes waiting for a new carrier
 * (D69) are spared until the end of the turn (`placed`).
 */
export function crashCheck(s, p, apply, placed = false) {
  const R = getRules(s);
  const lost = [];
  const spared = new Set(placed ? [] : economies(s, p).flatMap((e) => waiting(s, p, e).slice(0, newDecks(s, p, e))));
  for (const zid in s.zones) {
    for (const u of s.zones[zid].units) {
      if (u.owner !== p || R.units[u.type].kind !== 'air') continue;
      if (isLandZone(zid)) {
        const rel = landRelation(s, p, zid);
        const fresh = s.turnInfo.conquered.includes(zid) && u.spent > 0; // can't land where we just conquered
        if ((rel === 'own' || rel === 'friendly') && !fresh) continue;
        // A plane that didn't move this turn stays where it is, even in an ally's territory it can't share now:
        // only a game saved before the sharing rule (audit D17) can have one there.
        if (rel === 'unshared' && !u.spent) continue;
      } else {
        if (u.on && s.zones[zid].units.some((c) => c.id === u.on)) continue;
        const c = carrierAir(u.type) && carrierWithRoom(s, p, zid);
        if (c) { if (apply) u.on = c.id; continue; }
        if (spared.has(u)) continue;
      }
      lost.push({ u, zid });
    }
  }
  if (apply) {
    for (const { u, zid } of lost) {
      s.zones[zid].units.splice(s.zones[zid].units.indexOf(u), 1);
      noteLoss(s, u);
      log(s, `${powerName(p, s)} ${R.units[u.type].name} ran out of fuel and was lost near ${zoneName(zid)}.`);
    }
  }
  return lost.map(({ u, zid }) => ({ id: u.id, type: u.type, zone: zid }));
}
