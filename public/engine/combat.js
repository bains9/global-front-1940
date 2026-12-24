// Battles: creation after combat move, dice rounds, casualties, retreats, bombing raids.
import { getRules } from './rules.js';
import { canBombard, isSurfaceWarship } from './units.js';
import { isLandZone, isSeaZone, neighbors, zoneName, zone, capitalZone } from './map.js';
import { fail, hostile, allied, landRelation, log, noteLoss, powerName, blocksSea, enemyUnits, atWar, findUnit, income, unitList } from './state.js';
import { capture, canCapture } from './conquest.js';
import { canalBlock, landPending, carrierWithRoom, landings, scramblers, boardAgain } from './move.js';
import { seaFights } from './combatmove.js';
import { noteAttack } from './politics.js';
import { roll, rollFor, withDice } from './dice.js';

// Hits a unit takes to sink, from the ruleset's own table (LHTR carriers take one).
const hitsOf = (s, type) => getRules(s).units[type]?.hits ?? 1;
const K = (s, u) => getRules(s).units[u.type].kind;

// ---------- creation ----------

/** After combat move: build the list of battles for power p. rng rolls Japan's kamikaze strikes, which come before any of them. */
export function createBattles(s, p, rng) {
  s.battles = {};
  // The sea first: which zones see a fight (D30, D31), where planes scramble, and which landings wait for a sea battle.
  for (const f of seaFights(s, p)) if (f.attack) seaBattle(s, f.zone, p);
  const from = landings(s, p);
  scramble(s, p, Object.keys(s.zones).filter((z) => s.battles[z] || from.has(z)));
  for (const sea of from.keys()) if (s.battles[sea]) boardAgain(s, p, sea);
  const strikes = kamikazes(s, p, from, rng);
  for (const zid in s.zones) {
    if (!isLandZone(zid)) continue;
    const units = s.zones[zid].units;
    const rel = landRelation(s, p, zid);
    const raiders = units.filter((u) => u.owner === p && u.raid);
    if (raiders.length) { noteAttack(s, p, zid); intercept(s, p, zid); s.battles[`raid:${zid}`] = newBattle(zid, 'raid', p); }
    if (rel !== 'enemy' && rel !== 'neutral') continue;
    const att = units.filter((u) => u.owner === p && u.cm && !u.raid);
    const waiting = neighbors(zid).filter((n) => isSeaZone(n) && s.zones[n].units.some((u) => u.owner === p && u.pend === zid));
    if (!att.length && !waiting.length) continue;
    noteAttack(s, p, zid);
    const def = units.filter((u) => hostile(s, p, u.owner) && !u.intercept);
    const hasLand = att.some((u) => canCapture(s, u));
    // No one to fight (AA guns alone only shoot at planes, D58): taken at once, but after a raid on it has been flown (D47).
    const idle = !def.length || (def.every((u) => u.type === 'aa') && !att.some((u) => K(s, u) === 'air'));
    if (idle && !waiting.length && !raiders.length) {
      if (hasLand) capture(s, zid, p);
      continue;
    }
    const b = newBattle(zid, 'land', p);
    b.deps = waiting;
    s.battles[zid] = b;
  }
  // The strikes are shown with the battle they came before: the one at sea, or else the landing's.
  for (const [sea, dice] of Object.entries(strikes)) {
    const b = s.battles[sea] ?? Object.values(s.battles).find((x) => x.kind === 'land' && attackers(s, x).some((u) => u.amph === sea));
    b?.rolls.push({ round: 0, side: 'def', label: 'Kamikaze strikes', dice });
    if (b?.kind === 'sea' && !attackers(s, b).length) finish(s, b, 'defender'); // all sunk before it began
  }
}

function newBattle(zone, kind, attacker) {
  return { zone, kind, attacker, round: 0, status: 'pending', pending: null, rolls: [], result: null, deps: [] };
}

// ---------- kamikaze strikes (audit D48) ----------

/** How many kamikaze strikes Japan may still use now: none in a ruleset without them, or where they are still locked (Bloodbath). */
export const kamikazesLeft = (s) => (getRules(s).kamikazeLocked && !s.kamikazeOpen ? 0 : s.kamikazes ?? getRules(s).kamikazes);

/** Bloodbath: as each turn ends, has Japan's income from its land reached 37, and has it fallen to 36 since? */
export function watchJapan(s) {
  if (!getRules(s).kamikazeLocked || s.kamikazeOpen) return;
  if (income(s, 'japan') >= 37) s.kamikazePeak = true;
  else if (s.kamikazePeak) s.kamikazeOpen = true;
}

/**
 * Before any battle, Japan may spend kamikaze strikes on p's surface warships in the marked sea zones p attacks Japanese
 * units in or lands from. Every strike is aimed before any is rolled, and hits on a 2. No one waits for Japan's player:
 * - a landing whose ships could bombard draws a strike, which stops the bombardment (at a ship one hit sinks, if there is one);
 * - then one strike at each ship a single hit would sink, dearest first, except where the defenders already expect twice
 *   the attackers' hits and nothing lands from there; in all, at most half the strikes left, rounded up;
 * - if Japan's home territory itself is being landed on, every strike left may go: one at each warship there, then a second.
 * from: p's landings (move.js). Returns { zone: dice }.
 */
function kamikazes(s, p, from, rng) {
  const R = getRules(s), left = kamikazesLeft(s), out = {};
  if (!left || !atWar(s, p, 'japan')) return out;
  const drawn = (z) => (R.kamikazeOn === 'entry' ? s.zones[z].units.some((u) => u.owner === p && u.cm && K(s, u) === 'sea')
    : from.has(z) || (s.battles[z] && defenders(s, s.battles[z]).some((u) => u.owner === 'japan')));
  const zones = Object.keys(s.zones).filter((z) => zone(z).kamikaze && drawn(z));
  const sinks = (u) => hitsOf(s, u.type) - (u.dmg || 0) === 1, cost = (u) => R.units[u.type].cost;
  // p's warships in these zones as { u, z }: first those one hit sinks, then the dearest.
  const ships = (zs) => zs.flatMap((z) => s.zones[z].units.filter((u) => u.owner === p && isSurfaceWarship(u.type)).map((u) => ({ u, z })))
    .sort((a, b) => sinks(b.u) - sinks(a.u) || cost(b.u) - cost(a.u));
  const ahead = (b) => expectedHits(s, defenders(s, b), 'def', attackers(s, b)) >= 2 * expectedHits(s, attackers(s, b), 'att', defenders(s, b));
  const aim = [], add = (x) => { if (!aim.some((y) => y.u === x.u)) aim.push(x); };
  if (R.kamikazeStopsBombard) {
    for (const z of zones) if (from.has(z) && !s.battles[z] && ships([z]).some((x) => bombards(s, x.u))) add(ships([z])[0]);
  }
  ships(zones.filter((z) => from.has(z) || !s.battles[z] || !ahead(s.battles[z]))).filter((x) => sinks(x.u)).forEach(add);
  const home = capitalZone('japan'), invaded = zones.filter((z) => from.get(z)?.some((u) => (u.pend ?? findUnit(s, u.id)[1]) === home));
  if (invaded.length) { ships(invaded).forEach(add); aim.push(...ships(invaded)); }
  aim.splice(invaded.length ? left : Math.ceil(left / 2));
  if (!aim.length) return out;
  s.kamikazes = left - aim.length;
  const grounded = new Set(aim.filter((x) => x.u.dmg > 0).map((x) => x.u)); // planes aboard a carrier damaged before now can't take off
  const names = (us) => us.map((u) => R.units[u.type].name).join(', ');
  for (const z of new Set(aim.map((x) => x.z))) {
    const targets = aim.filter((x) => x.z === z).map((x) => x.u), hit = [], sunk = [];
    out[z] = targets.map((u) => {
      const r = roll(rng);
      if (r <= 2) {
        hit.push(u);
        u.dmg = (u.dmg || 0) + 1;
        if (u.dmg === hitsOf(s, u.type)) {
          sunk.push(u);
          for (const x of s.zones[z].units.filter((y) => y.on === u.id && K(s, y) === 'air')) { if (x.owner === p && !grounded.has(u)) x.on = null; else x.cargo = true; }
          destroy(s, z, u, s.battles[z]);
        }
      }
      return { type: 'kamikaze', v: 2, r };
    });
    (s.turnInfo.kamikaze ??= {})[z] = targets.length;
    const hurt = [...new Set(hit)].filter((u) => !sunk.includes(u));
    log(s, `Kamikaze strikes in ${zoneName(z)}: ${hit.length} of ${targets.length} hit.${sunk.length ? ` Sunk: ${names(sunk)}.` : ''}${hurt.length ? ` Damaged: ${names(hurt)}.` : ''} ${
      s.kamikazes} strike${s.kamikazes === 1 ? '' : 's'} left.`, 'japan');
  }
  return out;
}

// ---------- the order of battles (audit D47) ----------

const isLanding = (s, b) => b.kind === 'land' && (b.deps?.length > 0 || attackers(s, b).some((u) => u.amph));
// 0: bombing raids; 1: landings, with the sea battles they wait for; 2: every other battle.
function stage(s, b) {
  if (b.kind === 'raid') return 0;
  if (b.kind === 'land') return isLanding(s, b) ? 1 : 2;
  return Object.values(s.battles).some((x) => x.deps?.includes(b.zone)) ? 1 : 2;
}

/**
 * Why battle b can't be fought yet, in words; null when it can. A landing waits for its sea battle. A battle under way is
 * finished before the next one begins, and those begin in the order of their stages; within one the attacker chooses.
 * A battle that has begun is never held up, so a game saved with several under way can finish them.
 */
export function battleBlock(s, b) {
  if (b.status === 'done') return null;
  const open = Object.values(s.battles).filter((x) => x !== b && x.status !== 'done');
  if (b.deps?.some((d) => open.includes(s.battles[d]))) return `Fight the sea battle off ${zoneName(b.zone)} first.`;
  if (b.round > 0) return null;
  const going = open.find((x) => x.round > 0);
  if (going) return `Finish the battle in ${zoneName(going.zone)} first.`;
  if (!getRules(s).battleOrder) return null;
  const [before] = open.filter((x) => stage(s, x) < stage(s, b)).sort((x, y) => stage(s, x) - stage(s, y));
  if (!before) return null;
  if (stage(s, before) === 0) return `Bombing raids come first: fly the one on ${zoneName(before.zone)} first.`;
  const land = before.kind === 'land' ? before : open.find((x) => x.deps?.includes(before.zone));
  return `Landings come before other battles: fight the landing on ${zoneName((land ?? before).zone)} first.`;
}

// A sea battle opens: the attacker's own planes are in the air from the start, but an ally's planes aboard its carriers are
// cargo (audit D39), and so is any plane aboard a carrier that was damaged before (D40). Cargo doesn't fight, and is lost
// with its ship.
function seaBattle(s, zid, p) {
  s.battles[zid] = newBattle(zid, 'sea', p);
  for (const u of s.zones[zid].units) {
    const c = K(s, u) === 'air' && u.on && deckOf(s, zid, u);
    if (!c) continue;
    if (c.dmg > 0 || (c.owner === p && u.owner !== p)) u.cargo = true;
    else if (u.owner === p) u.on = null;
  }
}

// The defenders' share of the hits both sides expect this round, and whether they expect at least as many as the attackers.
function defenceOdds(s, def, att) {
  if (!att.length) return { share: def.length ? 1 : 0, holds: true }; // a landing from an ally's transport, with no ships of the attacker's own
  const d = expectedHits(s, def, 'def', att), a = expectedHits(s, att, 'att', def);
  return { share: d + a > 0 ? d / (d + a) : 0, holds: d >= a };
}

// Defending fighters and tactical bombers at an air base may join the sea battles and meet the landings (D42) in the
// sea zones beside it: at most 3 from a territory, in all (D44), and then in no other battle (D45). The automatic
// defender keeps a base's planes together and sends them where they raise the defenders' share of the expected hits
// the most, if with them the defenders there expect at least the attackers' hits. Planes whose own territory is
// attacked as well go only if they add more at sea than at home. Ties go by the board's order of zones.
function scramble(s, p, seas) {
  const bases = new Map(), open = new Set(seas), defence = (u) => value(s, u, 'def');
  for (const sea of seas) for (const { land, planes } of scramblers(s, p, sea)) bases.set(land, [...planes].sort((x, y) => defence(y) - defence(x)).slice(0, 3));
  const atHome = new Map([...bases].map(([land, planes]) => [land, helpAtHome(s, p, land, planes)]));
  while (open.size && bases.size) {
    let best = null;
    for (const sea of open) {
      const b = { zone: sea, kind: 'sea', attacker: p }, def = defenders(s, b), att = attackers(s, b), before = defenceOdds(s, def, att).share;
      const after = (planes) => defenceOdds(s, [...def, ...planes], att);
      const from = neighbors(sea).filter((n) => bases.has(n) && after(bases.get(n)).share - before > atHome.get(n));
      const odds = after(from.flatMap((n) => bases.get(n))), gain = odds.share - before;
      if (from.length && odds.holds && gain > (best?.gain ?? 0)) best = { sea, from, gain };
    }
    if (!best) return;
    open.delete(best.sea);
    if (!s.battles[best.sea]) seaBattle(s, best.sea, p);
    for (const land of best.from) {
      const planes = bases.get(land), z = s.zones[land];
      bases.delete(land);
      for (const u of planes) {
        z.units.splice(z.units.indexOf(u), 1);
        s.zones[best.sea].units.push(u);
        u.scrambled = land;
      }
      log(s, `${planes.length} plane${planes.length > 1 ? 's scramble' : ' scrambles'} from ${zoneName(land)} to defend ${zoneName(best.sea)}.`, z.owner);
    }
  }
}

// The two sides of p's attack on territory `land`, with those still at sea waiting to come ashore.
function groundFight(s, p, land) {
  const b = { zone: land, kind: 'land', attacker: p };
  const afloat = neighbors(land).filter(isSeaZone).flatMap((n) => s.zones[n].units.filter((u) => u.owner === p && u.pend === land));
  return { def: defenders(s, b), att: [...attackers(s, b), ...afloat] };
}

// The defender's fighters in a territory p is about to bomb may rise to meet the raid, and then fight in no other battle
// (audit D49). The automatic defender sends them all up when the planes they expect to shoot down are worth at least the
// fighters they expect to lose: everyone hits on a 1, the escorts are lost first, and a bomber counts its cost and the
// damage it would have done. If the territory is attacked by land as well they stay for that, unless the defenders there
// expect twice the attackers' hits without them.
function intercept(s, p, zid) {
  const R = getRules(s), here = s.zones[zid].units, cost = (u) => R.units[u.type].cost;
  if (!R.raidEscorts) return;
  const up = here.filter((u) => u.type === 'fighter' && hostile(s, p, u.owner));
  const raiders = here.filter((u) => u.owner === p && u.raid), bombers = raiders.filter((u) => u.type !== 'fighter'), escorts = raiders.length - bombers.length;
  if (!up.length || !bombers.length) return;
  const shot = Math.min(up.length / 6, raiders.length), lost = Math.min(raiders.length / 6, up.length);
  const worth = bombers.reduce((n, u) => n + cost(u) + 3.5 + (u.type === 'bomber' ? R.sbrBonus : 0), 0) / bombers.length;
  if (Math.min(shot, escorts) * cost(up[0]) + Math.max(0, shot - escorts) * worth < lost * cost(up[0])) return;
  const { def, att } = groundFight(s, p, zid), rest = def.filter((u) => !up.includes(u));
  if (att.length && expectedHits(s, rest, 'def', att) < 2 * expectedHits(s, att, 'att', rest)) return;
  up.forEach((u) => { u.intercept = true; });
  log(s, `${up.length} fighter${up.length > 1 ? 's rise' : ' rises'} from ${zoneName(zid)} to meet the bombing raid.`, up[0].owner);
}

// How much these planes raise the defenders' share of the expected hits in their own territory; below any gain when no one attacks it.
function helpAtHome(s, p, land, planes) {
  const { def, att } = groundFight(s, p, land);
  if (!att.length) return -Infinity;
  return defenceOdds(s, def, att).share - defenceOdds(s, def.filter((u) => !planes.includes(u)), att).share;
}

// ---------- who fights ----------

export function attackers(s, b) {
  return s.zones[b.zone].units.filter((u) => {
    if (u.owner !== b.attacker || u.submerged || u.retreated) return false;
    const k = K(s, u);
    if (b.kind === 'raid') return !!u.raid && (!b.target || u.bombs === b.target); // while a target is being bombed, only the bombers over it
    if (b.kind === 'land') return k !== 'sea' && !u.raid;
    return k !== 'land' && !u.carried && !u.cargo;
  });
}
export function defenders(s, b) {
  return s.zones[b.zone].units.filter((u) => {
    if (!hostile(s, b.attacker, u.owner) || u.submerged || u.cargo) return false;
    if (b.kind === 'raid' || u.intercept) return b.kind === 'raid' && !!u.intercept;
    if (b.kind === 'sea' && K(s, u) === 'land') return false;
    return true;
  });
}

const bombards = (s, u) => (getRules(s).bombarders ? getRules(s).bombarders.includes(u.type) : canBombard(u.type));
const value = (s, u, side) => getRules(s).units[u.type][side === 'att' ? 'att' : 'def'];

/** Defence values with the ruleset's pairings (BBR: cruiser+battleship, transport pairs). Map<unitId, value>. */
function defenceValues(s, units) {
  const R = getRules(s);
  const vals = new Map(units.map((u) => [u.id, value(s, u, 'def')]));
  if (R.bbCruiser) {
    let bbs = units.filter((u) => u.type === 'battleship').length;
    for (const u of units) if (bbs > 0 && u.type === 'cruiser') { vals.set(u.id, vals.get(u.id) + 1); bbs--; }
  }
  if (R.transportPairs) {
    let pairs = Math.floor(units.filter((u) => u.type === 'transport').length / 2);
    for (const u of units) if (pairs > 0 && u.type === 'transport') { vals.set(u.id, 1); pairs--; }
  }
  return vals;
}
export const fireValues = (s, units, side) => (side === 'att' ? attackValues(s, units) : defenceValues(s, units));

// AA guns that change hands with a territory (BBR) never take hits in a land battle.
const shootable = (s, b, u) => !(b.kind === 'land' && u.type === 'aa' && getRules(s).captureAA);

/** Attack values with artillery and tactical-bomber pairing. Returns Map<unitId, value>. */
function attackValues(s, units) {
  const vals = new Map(units.map((u) => [u.id, value(s, u, 'att')]));
  let arts = units.filter((u) => u.type === 'artillery').length;
  for (const u of units) if (arts > 0 && (u.type === 'infantry' || u.type === 'mech')) { vals.set(u.id, vals.get(u.id) + 1); arts--; }
  let partners = units.filter((u) => u.type === 'fighter' || u.type === 'tank').length;
  for (const u of units) if (partners > 0 && u.type === 'tactical') { vals.set(u.id, 4); partners--; }
  return vals;
}

// ---------- hit allocation ----------

// What kind of target a hit may land on.
function canTake(s, kind, u) {
  if (kind.startsWith('t:')) return u.type === kind.slice(2); // LHTR AA: a fighter die only takes a fighter
  const k = K(s, u);
  if (kind === 'air') return k === 'air';
  if (kind === 'noAir') return k !== 'air';
  if (kind === 'noSub') return u.type !== 'submarine';
  return true;
}

// ---------- the automatic defender (2026-12-22) ----------
// Nobody has to be online to defend, so the defender's choices follow one written rule.
// The odds this round are each side's expected hits: every unit's chance to hit, added up.

// A unit counts only if it can hit something on the other side (subs can't hit planes; planes need a destroyer for subs).
function expectedHits(s, units, side, targets) {
  const vals = fireValues(s, units, side);
  const dd = has(units, 'destroyer'), airHitsSubs = getRules(s).airHitsSubs;
  const canHit = (f, t) => !(f.type === 'submarine' && K(s, t) === 'air')
    && !(K(s, f) === 'air' && t.type === 'submarine' && !dd && !airHitsSubs);
  return units.reduce((a, u) => a + (targets.some((t) => canHit(u, t)) ? Math.max(0, vals.get(u.id) || 0) / 6 : 0), 0);
}

/** How much a point of firepower counts against a PU when choosing a loss:
 *  1 well ahead (twice the foe's expected hits or more), 3 in an even fight, 6 behind. */
function lossWeight(own, foe) {
  if (foe > own) return 6;
  if (own >= 2 * foe) return 1;
  return 3;
}

/** Automatic casualties: list of unit ids (a 2-hit unit appears twice if sunk).
 *  side: the side taking the hits ('def' or 'att'); foes: the units firing at them. Without foes the fight counts as even.
 *  Free hits on undamaged two-hit ships come first, defenceless transports last; otherwise the unit with the lowest
 *  loss score goes: its cost plus its firepower times the odds weight, a carrier also counting the planes it carries and
 *  a transport the land units aboard.
 *  Ties go to the weaker unit, then the cheaper. even: every unit fires at the same number, as in a raid's air battle. */
export function autoCasualties(s, targets, groups, { keepLand = false, side = 'def', foes = null, even = false } = {}) {
  const R = getRules(s);
  const cap = new Map(targets.map((u) => [u.id, hitsOf(s, u.type) - (u.dmg || 0)]));
  const out = [];
  const weight = foes ? lossWeight(expectedHits(s, targets, side, foes), expectedHits(s, foes, side === 'att' ? 'def' : 'att', targets)) : 3;
  const fire = even ? new Map() : fireValues(s, targets, side);
  const cost = (u) => R.units[u.type].cost ?? 0;
  const worth = (units) => units.reduce((a, x) => a + cost(x), 0);
  // What goes down with a ship: a carrier's planes, a transport's land units (they aren't targets themselves).
  const aboard = (c) => worth(c.type === 'transport' ? Object.values(s.zones).flatMap((z) => (z.units.includes(c) ? z.units : [])).filter((x) => x.on === c.id)
    : targets.filter((x) => x.on === c.id && K(s, x) === 'air'));
  const score = (u) => {
    if (R.transportsDefenseless && u.type === 'transport') return 1e6;
    let v = cost(u) + weight * (fire.get(u.id) || 0) + (u.type === 'carrier' || u.type === 'transport' ? aboard(u) : 0);
    // An attacker keeps its last land unit, to take the territory.
    if (keepLand && K(s, u) === 'land' && targets.filter((x) => K(s, x) === 'land' && cap.get(x.id) > 0).length === 1) v += 1e5;
    return v;
  };
  const rank = (a, b) => score(a) - score(b) || (fire.get(a.id) || 0) - (fire.get(b.id) || 0) || cost(a) - cost(b);
  // restrictive groups first
  const order = { air: 0, noAir: 1, noSub: 2, any: 3 };
  for (const g of [...groups].sort((a, b) => (order[a.kind] ?? -1) - (order[b.kind] ?? -1))) {
    for (let i = 0; i < g.n; i++) {
      const pool = targets.filter((u) => cap.get(u.id) > 0 && canTake(s, g.kind, u));
      if (!pool.length) break;
      // free hits on undamaged two-hit ships first, but not on a carrier whose planes need its deck:
      // a damaged carrier can't land them, so losing a cheap ship costs less
      const strands = (u) => u.type === 'carrier'
        && targets.some((x) => K(s, x) === 'air' && x.owner === u.owner && cap.get(x.id) > 0);
      const absorb = pool.find((u) => hitsOf(s, u.type) > 1 && cap.get(u.id) === hitsOf(s, u.type) && !strands(u));
      const pick = absorb || pool.sort(rank)[0];
      cap.set(pick.id, cap.get(pick.id) - 1);
      out.push(pick.id);
    }
  }
  return out;
}

/** Most hits that can land on these targets (max matching of hits to damage slots). */
function maxAssign(s, targets, groups, chosen) {
  const slots = [];
  for (const u of targets) {
    const n = chosen ? chosen.filter((id) => id === u.id).length : hitsOf(s, u.type) - (u.dmg || 0);
    for (let i = 0; i < n; i++) slots.push(u);
  }
  const hits = groups.flatMap((g) => Array(g.n).fill(g.kind));
  const matchOfSlot = new Array(slots.length).fill(-1);
  const tryHit = (h, seen) => {
    for (let j = 0; j < slots.length; j++) {
      if (seen[j] || !canTake(s, hits[h], slots[j])) continue;
      seen[j] = true;
      if (matchOfSlot[j] === -1 || tryHit(matchOfSlot[j], seen)) { matchOfSlot[j] = h; return true; }
    }
    return false;
  };
  let n = 0;
  for (let h = 0; h < hits.length; h++) if (tryHit(h, new Array(slots.length).fill(false))) n++;
  return n;
}

function validateChoice(s, targets, groups, ids) {
  const R = getRules(s);
  const need = maxAssign(s, targets, groups, null);
  if (ids.length !== need) fail(`Choose exactly ${need} casualt${need === 1 ? 'y' : 'ies'}.`);
  for (const id of new Set(ids)) {
    const u = targets.find((x) => x.id === id);
    if (!u) fail('That unit isn\'t in this battle.');
    if (ids.filter((x) => x === id).length > hitsOf(s, u.type) - (u.dmg || 0)) fail('Too many hits on one unit.');
  }
  if (maxAssign(s, targets, groups, ids) !== need) fail('Those casualties don\'t match the hits (subs can\'t hit planes; planes can\'t hit subs without a destroyer).');
  if (R.transportsDefenseless && ids.some((id) => targets.find((u) => u.id === id).type === 'transport')) {
    const others = targets.filter((u) => u.type !== 'transport');
    const left = others.filter((u) => ids.filter((x) => x === u.id).length < hitsOf(s, u.type) - (u.dmg || 0));
    if (left.some((u) => groups.some((g) => canTake(s, g.kind, u)))) fail('Transports are taken last.');
  }
}

function applyHits(s, b, ids, removeNow) {
  for (const id of ids) {
    const u = s.zones[b.zone].units.find((x) => x.id === id);
    if (!u) continue;
    u.dmg = (u.dmg || 0) + 1;
    if (u.dmg >= hitsOf(s, u.type)) {
      if (removeNow) destroy(s, b.zone, u, b); else u.dead = true;
    }
  }
}

function destroy(s, zid, u, b) {
  const list = s.zones[zid].units;
  const i = list.indexOf(u);
  if (i >= 0) list.splice(i, 1);
  const lost = [u];
  if (u.type === 'transport' || u.type === 'carrier') { // a carrier takes down only its cargo: other planes are in the air
    for (const c of list.filter((x) => x.on === u.id && (u.type === 'transport' || x.cargo))) { list.splice(list.indexOf(c), 1); lost.push(c); }
  }
  for (const x of lost) noteLoss(s, x);
  if (b) for (const x of lost) (b.lost ||= []).push({ owner: x.owner, type: x.type, round: b.round });
}

/** "Germany: 2 Fighter, 1 Tactical Bomber; United Kingdom: 1 Transport" */
function lossText(s, b) {
  const R = getRules(s);
  const by = {};
  for (const { owner, type } of b.lost || []) ((by[owner] ||= {})[type] = (by[owner][type] || 0) + 1);
  return Object.entries(by).map(([o, t]) => `${powerName(o, s)}: ${unitList(s, t)}`).join('; ');
}

function sweepDead(s, b) {
  for (const u of [...s.zones[b.zone].units]) if (u.dead) destroy(s, b.zone, u, b);
}

// ---------- rounds ----------

const has = (units, t) => units.some((u) => u.type === t);

function rollGroup(s, b, side, units, vals, label) {
  const R = getRules(s);
  // Some units roll several dice on attack (BBR strategic bombers: two dice at 2).
  const dice = units.flatMap((u) => Array.from({ length: side === 'att' ? (R.units[u.type].dice || 1) : 1 },
    () => ({ id: u.id, owner: u.owner, type: u.type, v: vals.get(u.id), r: rollFor(s) })));
  const groups = { any: 0, noAir: 0, noSub: 0 };
  const targetsHaveSubs = (side === 'att' ? defenders(s, b) : attackers(s, b)).some((u) => u.type === 'submarine');
  const firerHasDD = has(side === 'att' ? attackers(s, b) : defenders(s, b), 'destroyer');
  for (const d of dice) {
    if (d.r > d.v) continue;
    const k = K(s, { type: d.type });
    if (d.type === 'submarine') groups.noAir++;
    else if (k === 'air' && targetsHaveSubs && !firerHasDD && !R.airHitsSubs) groups.noSub++;
    else groups.any++;
  }
  b.rolls.push({ round: b.round, side, label, dice: dice.map(({ owner, type, v, r }) => ({ owner, type, v, r })) });
  return Object.entries(groups).filter(([, n]) => n).map(([kind, n]) => ({ kind, n }));
}

const total = (groups) => groups.reduce((a, g) => a + g.n, 0);

/** Start (or continue) a round. */
function startRound(s, b) {
  b.round++;
  b.status = 'active';
  b.queue = [];
  if (b.round === 1 && b.kind === 'land') b.queue.push('aa', 'bombard');
  if (b.kind === 'sea') b.queue.push('dive', 'surprise');
  b.queue.push('main', 'end');
  if (b.kind === 'land' && defenders(s, b).every((u) => u.type === 'aa')) b.queue = ['aa', 'end']; // no combat: the guns fire, then settle (D58)
  b.marked = [];
  for (const u of s.zones[b.zone].units) delete u.first;
}

function advance(s, b, manual) {
  while (!b.pending && b.queue.length) {
    const [st, target] = b.queue.shift().split(':');
    STEPS[st](s, b, manual, target);
  }
}

// Attacker takes hits: pause for a choice in manual mode, else auto.
function attackerTakes(s, b, groups, step, manual, removeNow) {
  if (!total(groups)) return;
  const targets = attackers(s, b).filter((u) => !u.dead);
  const foes = defenders(s, b).filter((u) => !u.dead);
  const suggested = autoCasualties(s, targets, groups, { keepLand: b.kind === 'land', side: 'att', foes, even: b.kind === 'raid' });
  if (!suggested.length) return;
  if (manual) { b.pending = { step, groups, suggested, removeNow }; return; }
  applyHits(s, b, suggested, removeNow);
}
function defenderTakes(s, b, groups, removeNow) {
  if (!total(groups)) return;
  const targets = defenders(s, b).filter((u) => !u.dead && shootable(s, b, u));
  const foes = attackers(s, b).filter((u) => !u.dead);
  applyHits(s, b, autoCasualties(s, targets, groups, { side: 'def', foes }), removeNow);
}

const STEPS = {
  aa(s, b, manual) {
    const R = getRules(s);
    const guns = defenders(s, b).filter((u) => u.type === 'aa');
    const planes = attackers(s, b).filter((u) => K(s, u) === 'air');
    if (!guns.length || !planes.length) return;
    if (R.aaByType) {
      // One die per plane, rolled per type, fighters first; a hit only takes a plane of the type it was rolled for.
      const types = [...new Set(planes.map((u) => u.type))].sort((a, c) => (a === 'fighter' ? 0 : 1) - (c === 'fighter' ? 0 : 1));
      const groups = [];
      for (const t of types) {
        const dice = planes.filter((u) => u.type === t).map(() => rollFor(s));
        b.rolls.push({ round: b.round, side: 'def', label: `AA fire at ${R.units[t].name.toLowerCase()}s`, dice: dice.map((r) => ({ type: 'aa', v: 1, r })) });
        const n = dice.filter((r) => r <= 1).length;
        if (n) groups.push({ kind: `t:${t}`, n });
      }
      attackerTakes(s, b, groups, 'aa', manual, true);
      return;
    }
    const shots = R.aaMode === 'each' ? planes.length : Math.min(3 * guns.length, planes.length);
    const dice = Array.from({ length: shots }, () => rollFor(s));
    b.rolls.push({ round: b.round, side: 'def', label: 'AA fire', dice: dice.map((r) => ({ type: 'aa', v: 1, r })) });
    const n = dice.filter((r) => r <= 1).length;
    attackerTakes(s, b, n ? [{ kind: 'air', n }] : [], 'aa', manual, true);
  },
  bombard(s, b) {
    const R = getRules(s);
    const amph = attackers(s, b).filter((u) => u.amph);
    if (!amph.length) return;
    const seas = [...new Set(amph.map((u) => u.amph))].filter((z) => !(R.kamikazeStopsBombard && s.turnInfo.kamikaze?.[z])); // D48
    let ships = seas.flatMap((z) => s.zones[z].units.filter((u) => u.owner === b.attacker && bombards(s, u) && !u.fought && !u.bombarded));
    if (R.bombardCap) ships = ships.slice(0, amph.length);
    if (!ships.length) return;
    ships.forEach((u) => { u.bombarded = true; });
    const vals = new Map(ships.map((u) => [u.id, value(s, u, 'att')]));
    const groups = rollGroup(s, b, 'att', ships, vals, 'Shore bombardment');
    // LHTR: what bombardment hits is gone before it can fire back.
    defenderTakes(s, b, groups.map((g) => ({ ...g, kind: 'any' })), !!R.bombardFirstStrike);
  },
  // The automatic defender's subs dive (submerge) when the defenders are behind and no enemy destroyer is there.
  // Rulesets where subs submerge only after a round let them dive from round 2.
  dive(s, b) {
    if (getRules(s).submergeAfterRound && b.round === 1) return;
    const att = attackers(s, b), def = defenders(s, b);
    const subs = def.filter((u) => u.type === 'submarine');
    if (!subs.length || has(att, 'destroyer')) return;
    if (lossWeight(expectedHits(s, def, 'def', att), expectedHits(s, att, 'att', def)) !== 6) return;
    subs.forEach((u) => { u.submerged = true; });
    log(s, `${subs.length} submarine${subs.length > 1 ? 's' : ''} dive${subs.length > 1 ? '' : 's'} in ${zoneName(b.zone)} to escape the attack.`, subs[0].owner);
  },
  surprise(s, b, manual) {
    const att = attackers(s, b), def = defenders(s, b);
    const aSubs = att.filter((u) => u.type === 'submarine'), dSubs = def.filter((u) => u.type === 'submarine');
    if (getRules(s).subMode === 'lhtr') {
      // Every sub fires first, every round, and only then. Its victims are gone before they fire,
      // unless their side has a destroyer here: then they fire back in the main step before going.
      const ships = (us) => us.some((u) => K(s, u) === 'sea');
      const strike = (subs, side, targets) => {
        if (!subs.length) return [];
        subs.forEach((u) => { u.first = true; });
        if (!ships(targets)) return [];
        return rollGroup(s, b, side, subs, new Map(subs.map((u) => [u.id, value(s, u, side)])), 'Submarine first strike');
      };
      const ag = strike(aSubs, 'att', def), dg = strike(dSubs, 'def', att);
      defenderTakes(s, b, ag, !has(def, 'destroyer'));
      attackerTakes(s, b, dg, 'surprise', manual, !has(att, 'destroyer'));
      return;
    }
    const aFirst = aSubs.length && !has(def, 'destroyer'), dFirst = dSubs.length && !has(att, 'destroyer');
    let ag = [], dg = [];
    if (aFirst) { ag = rollGroup(s, b, 'att', aSubs, new Map(aSubs.map((u) => [u.id, value(s, u, 'att')])), 'Submarine surprise strike'); aSubs.forEach((u) => { u.first = true; }); }
    if (dFirst) { dg = rollGroup(s, b, 'def', dSubs, new Map(dSubs.map((u) => [u.id, value(s, u, 'def')])), 'Submarine surprise strike'); dSubs.forEach((u) => { u.first = true; }); }
    defenderTakes(s, b, ag, true);
    attackerTakes(s, b, dg, 'surprise', manual, true);
  },
  main(s, b, manual) {
    // Under LHTR an attacker already hit by a sub still fires here when its side has a destroyer.
    const att = attackers(s, b).filter((u) => !u.first && (!u.dead || getRules(s).subMode === 'lhtr'));
    const def = defenders(s, b).filter((u) => !u.first);
    const aFire = att.filter((u) => value(s, u, 'att') > 0);
    const dVals = defenceValues(s, def);
    const dFire = def.filter((u) => dVals.get(u.id) > 0);
    const ag = aFire.length && defenders(s, b).length ? rollGroup(s, b, 'att', aFire, attackValues(s, aFire), 'Attack') : [];
    const dg = dFire.length ? rollGroup(s, b, 'def', dFire, dVals, 'Defence') : [];
    defenderTakes(s, b, ag, false);
    b.afterMain = true;
    attackerTakes(s, b, dg, 'main', manual, false);
  },
  end(s, b) {
    sweepDead(s, b);
    // One-round attackers (BBR strategic bombers) leave the battle after round 1 and land in non-combat.
    if (b.round === 1) {
      const R = getRules(s);
      const gone = attackers(s, b).filter((u) => R.units[u.type].oneRound);
      gone.forEach((u) => { u.retreated = true; });
      if (gone.length) log(s, `${gone.length} bomber${gone.length > 1 ? 's' : ''} break${gone.length > 1 ? '' : 's'} off from ${zoneName(b.zone)} after the first round.`, b.attacker);
    }
    b.afterMain = false;
    settle(s, b);
  },
  // ---- bombing raids ----
  // The air battle before the bombs: one round, everyone at 1 (audit D49).
  air(s, b, manual) {
    const fly = (units, side) => {
      const dice = units.map((u) => ({ type: u.type, v: 1, r: rollFor(s) })), n = dice.filter((d) => d.r <= d.v).length;
      b.rolls.push({ round: b.round, side, label: 'Air battle', dice });
      return n ? [{ kind: 'any', n }] : [];
    };
    const ag = fly(attackers(s, b), 'att'), dg = fly(defenders(s, b), 'def');
    defenderTakes(s, b, ag, true);
    attackerTakes(s, b, dg, 'air', manual && mixed(attackers(s, b)), true);
  },
  airEnd(s, b) {
    if (attackers(s, b).some(carriesBombs)) { b.status = 'decide'; return; }
    log(s, `The bombers sent to ${zoneName(b.zone)} are shot down before they reach it.`, b.attacker);
    finish(s, b, 'defender');
  },
  // Each target fires at the bombers over it, one die each; the attacker chooses which are lost.
  flak(s, b, manual, target) {
    b.target = target;
    const planes = attackers(s, b);
    // LHTR: only an AA gun in the territory fires at raiders; with none there, there's no AA fire.
    const gun = s.zones[b.zone].units.some((u) => u.type === 'aa' && u.owner !== 'neutral' && hostile(s, b.attacker, u.owner));
    if (getRules(s).raidAA === 'gun' && !gun) return;
    const dice = planes.map((u) => ({ type: u.type, v: 1, r: rollFor(s) })), n = dice.filter((d) => d.r <= 1).length;
    b.rolls.push({ round: b.round, side: 'def', label: `Anti-aircraft${b.split ? `, ${TARGETS[target]}` : ''}`, dice });
    attackerTakes(s, b, n ? [{ kind: 'any', n }] : [], 'flak', manual && mixed(planes), true);
  },
  bomb(s, b, manual, target) {
    const R = getRules(s), z = s.zones[b.zone], owner = z.owner, planes = attackers(s, b), where = `${zoneName(b.zone)} ${TARGETS[target]}`;
    if (!planes.length) { log(s, `Bombing raid on ${where}: every bomber is shot down.`, b.attacker); return; }
    const dice = planes.map((u) => ({ type: u.type, v: 6, r: rollFor(s) }));
    b.rolls.push({ round: b.round, side: 'att', label: `Bomb damage${b.split ? `, ${TARGETS[target]}` : ''}`, dice });
    let dmg = dice.reduce((a, d) => a + d.r + (d.type === 'bomber' ? R.sbrBonus : 0), 0);
    b.bombed = true;
    if (R.sbr === 'treasury') {
      dmg = Math.min(dmg, zone(b.zone).value || 0, s.powers[owner].pus);
      s.powers[owner].pus -= dmg;
      b.damage = dmg;
      log(s, `Bombing raid on ${zoneName(b.zone)}: ${powerName(owner, s)} loses ${dmg} PUs.`, b.attacker);
      return;
    }
    const fac = z[target];
    const spec = target === 'factory' ? R.facilities[fac.size] : R.facilities[target];
    // BBR caps damage by the kind of bomber; the toughest raider over the target sets the cap.
    const max = spec.maxDmgBy ? Math.max(0, ...planes.map((u) => spec.maxDmgBy[u.type] ?? spec.maxDmg)) : spec.maxDmg;
    const before = fac.dmg;
    fac.dmg = Math.max(before, Math.min(max, fac.dmg + dmg));
    b.damage = (b.damage ?? 0) + fac.dmg - before; // the factory's and the bases', in turn
    log(s, `Bombing raid on ${where}: ${fac.dmg - before} damage (now ${fac.dmg}).`, b.attacker);
  },
  raidEnd(s, b) {
    delete b.target;
    finish(s, b, b.bombed ? 'attacker' : 'defender');
  },
};

/** Can units `from` (firing side) possibly hurt units `to`? */
function canHurt(s, b, from, to, side) {
  const fromDD = has(from, 'destroyer');
  const vals = fireValues(s, from, side);
  return from.some((f) => vals.get(f.id) > 0 && to.some((t) => {
    if (f.type === 'submarine' && K(s, t) === 'air') return false;
    if (K(s, f) === 'air' && t.type === 'submarine' && !fromDD && !getRules(s).airHitsSubs) return false;
    return true;
  }));
}

function settle(s, b) {
  const R = getRules(s);
  const sink = (units) => { units.forEach((u) => destroy(s, b.zone, u, b)); return []; };
  let att = attackers(s, b), def = defenders(s, b).filter((u) => shootable(s, b, u));
  // AA guns left alone are removed without a fight (audit D58).
  if (b.kind === 'land' && def.length && def.every((u) => u.type === 'aa')) def = sink(def);
  if (R.transportsDefenseless && b.kind === 'sea') {
    const ship = (u) => u.type === 'transport', fighting = (us) => us.filter((u) => !ship(u));
    const stuck = () => !canHurt(s, b, fighting(att), fighting(def), 'att') && !canHurt(s, b, fighting(def), fighting(att), 'def');
    // Defending transports are defenceless once no fighting units are left beside them, or those can't hit the attacker's nor
    // be hit by them (audit D55). BBR: only one transport on its own; a pair defends.
    const sweep = R.loneTransportOnly ? def.length === 1 && ship(def[0]) : def.some(ship) && stuck();
    if (sweep && att.some((u) => value(s, u, 'att') > 0)) {
      sink(def.filter(ship)); def = fighting(def);
      log(s, `Undefended transports in ${zoneName(b.zone)} are sunk.`, b.attacker);
    }
    // The attacker's are too, but only when they can't retreat (audit D56).
    if (att.some(ship) && stuck() && def.some((u) => value(s, u, 'def') > 0) && !retreatOptions(s, b).length) {
      sink(att.filter(ship)); att = fighting(att);
    }
  }
  if (!def.length) return finish(s, b, att.length ? 'attacker' : 'draw');
  if (!att.length) return finish(s, b, 'defender');
  if (!canHurt(s, b, att, def, 'att') && !canHurt(s, b, def, att, 'def')) {
    // Only transports are left on both sides: the attacker's stay or retreat (D56). To fire again is to stay.
    if (![...att, ...def].every((u) => u.type === 'transport') || !retreatOptions(s, b).length) return finish(s, b, 'stalemate');
    b.standoff = true;
  }
  b.status = 'decide';
}

function finish(s, b, result) {
  b.status = 'done';
  b.result = result;
  b.queue = [];
  const p = b.attacker;
  const zid = b.zone;
  for (const u of s.zones[zid].units) if (u.owner === p) { u.fought = true; delete u.first; }
  if (b.kind === 'raid') {
    // nothing to settle
  } else if (b.kind === 'land') {
    const landLeft = attackers(s, b).some((u) => canCapture(s, u));
    if (result === 'attacker' && landLeft) capture(s, zid, p);
    else log(s, `Battle for ${zoneName(zid)}: ${result === 'defender' ? 'the defenders hold' : result === 'attacker' ? 'defenders destroyed, but no land units to take it' : 'no result'}.`, p);
  } else {
    const won = !defenders(s, b).some((u) => u.type !== 'transport' || blocksSea(s, u)); // a submarine or a scrambled plane stops the landing too (D42, D52)
    landPending(s, zid, won && result !== 'retreat');
    // A stalemate at sea is nearly always planes against a submarine: say so.
    const left = s.zones[zid].units;
    const subVsPlanes = left.some((u) => u.type === 'submarine') && !left.some((u) => u.type === 'destroyer')
      && left.some((u) => K(s, u) === 'air');
    const stale = subVsPlanes ? "stalemate, planes can't hit submarines without a destroyer" : 'stalemate, neither side can hit the other';
    log(s, `Sea battle in ${zoneName(zid)}: ${result === 'attacker' ? 'attacker wins' : result === 'defender' ? 'defender wins' : result === 'retreat' ? 'attacker retreats' : result === 'stalemate' ? stale : 'no result'}.`, p);
  }
  // Ships that took part in a sea battle can't bombard afterwards.
  if (b.kind === 'sea') for (const u of s.zones[zid].units) if (u.owner === p) u.fought = true;
  // LHTR: damaged battleships on both sides are whole again as the battle ends.
  if (getRules(s).bbRepair === 'battle') for (const u of s.zones[zid].units) if (u.dmg) u.dmg = 0;
  if (b.lost?.length) log(s, `Losses in ${zoneName(zid)}: ${lossText(s, b)}`.replace(/\.?$/, '.'), p);
  if (Object.values(s.battles).every((x) => x.status === 'done')) landDefenders(s, p);
}

// The carrier air unit u is aboard, if it is still afloat.
const deckOf = (s, zid, u) => s.zones[zid].units.find((c) => c.id === u.on);

/**
 * All combat is over, and the attacker hasn't moved on yet: the defenders' planes left in the air come down. Scrambled
 * planes go home if home still stands, and fighters that met a bombing raid never left theirs. Otherwise they, and planes
 * whose carrier was sunk or damaged, have 1 space to find a landing (audit D40, D46, D49, D59), or are lost.
 */
function landDefenders(s, p) {
  for (const zid in s.zones) {
    const here = s.zones[zid].units, sea = isSeaZone(zid);
    if (sea && s.battles[zid]?.kind !== 'sea') continue;
    for (const u of here.filter((x) => K(s, x) === 'air' && hostile(s, p, x.owner) && !x.cargo && (sea || x.intercept))) {
      const home = sea ? u.scrambled : zid;
      delete u.scrambled;
      delete u.intercept;
      const own = deckOf(s, zid, u);
      if (!home && own && !own.dmg) continue;
      const to = home && s.zones[home].owner && allied(u.owner, s.zones[home].owner) ? home : refuge(s, u, zid);
      if (to === home && !sea) continue;
      here.splice(here.indexOf(u), 1);
      u.on = null;
      if (to) { if (isSeaZone(to)) u.on = carrierWithRoom(s, u.owner, to).id; s.zones[to].units.push(u); }
      else { noteLoss(s, u); log(s, `${powerName(u.owner, s)} ${getRules(s).units[u.type].name} has nowhere to land and is lost near ${zoneName(zid)}.`, u.owner); }
    }
  }
}

// Where a stranded defending plane comes down, within 1 space: the automatic choice is the best defended place, the one
// where its side's units have the most defence in all. Ties: a carrier where it is, land, then a carrier in the next zone.
function refuge(s, u, zid) {
  const near = neighbors(zid), deck = (z) => isSeaZone(z) && !!carrierWithRoom(s, u.owner, z);
  const open = [...[zid].filter(deck), ...near.filter((n) => isLandZone(n) && ['own', 'friendly'].includes(landRelation(s, u.owner, n))), ...near.filter(deck)];
  const strength = (z) => s.zones[z].units.filter((x) => x !== u && allied(u.owner, x.owner)).reduce((n, x) => n + value(s, x, 'def'), 0);
  return open.sort((a, b) => strength(b) - strength(a))[0] ?? null;
}

// ---------- actions ----------

/** action: { id, step: 'fire'|'casualties'|'retreat'|'submerge', manual?, ids?, to?, target?, targets? } (the last two for a bombing raid: assignTargets) */
export function battleAction(s, p, a, rng) {
  const b = s.battles[a.id];
  if (!b) fail('No such battle.');
  if (b.status === 'done') fail('That battle is over.');
  const wait = battleBlock(s, b);
  if (wait) fail(wait);
  withDice(s, rng, () => battleStep(s, b, a));
}

function battleStep(s, b, a) {
  if (b.kind === 'raid' && a.step !== 'casualties') { if (b.pending) fail('Choose casualties first.'); return raid(s, b, a); }
  if (a.step === 'fire') {
    if (b.pending) fail('Choose casualties first.');
    if (b.status === 'active') fail('Round in progress.');
    if (b.standoff) return finish(s, b, 'stalemate');
    startRound(s, b);
    advance(s, b, !!a.manual);
  } else if (a.step === 'casualties') {
    if (!b.pending) fail('No casualties to choose.');
    const targets = attackers(s, b).filter((u) => !u.dead);
    const ids = a.ids === 'auto' ? b.pending.suggested : a.ids || [];
    validateChoice(s, targets, b.pending.groups, ids);
    applyHits(s, b, ids, b.pending.removeNow);
    b.pending = null;
    advance(s, b, true);
  } else if (a.step === 'retreat') {
    if (a.air) airDisengage(s, b); else retreat(s, b, a.to);
  } else if (a.step === 'submerge') {
    const R = getRules(s);
    if (R.submergeAfterRound ? b.status !== 'decide' : b.status !== 'decide' && b.status !== 'pending') fail(R.submergeAfterRound ? 'Subs submerge after a round of combat.' : 'Subs submerge between rounds.');
    if (has(defenders(s, b), 'destroyer')) fail('An enemy destroyer stops your subs submerging.');
    let subs = attackers(s, b).filter((u) => u.type === 'submarine');
    if (a.ids && R.submergeAfterRound) subs = subs.filter((u) => a.ids.includes(u.id));
    if (!subs.length) fail('No submarines here.');
    subs.forEach((u) => { u.submerged = true; u.fought = true; });
    if (!attackers(s, b).length) finish(s, b, 'retreat');
  } else fail('Unknown battle step.');
}

// A land unit that came ashore in this battle: it can't retreat.
const seaborne = (s, u) => !!u.amph && K(s, u) === 'land';

// Attacking planes may leave a landing together after a round, while what came by sea fights on. Units that came by land
// may leave too, but then all of them go at once (audit D51), except under LHTR, where only the planes may go.
function airDisengage(s, b) {
  if (b.kind !== 'land' || b.status !== 'decide') fail('Planes pull out of a land battle after a round.');
  const att = attackers(s, b);
  if (!att.some((u) => seaborne(s, u))) fail('Planes pull out on their own only from a landing; otherwise retreat everything.');
  if (getRules(s).overlandRetreat && att.some((u) => K(s, u) === 'land' && !seaborne(s, u))) fail('Your planes and the units that came by land leave a landing together: choose where those retreat to.');
  const planes = att.filter((u) => K(s, u) === 'air');
  if (!planes.length) fail('No planes in this battle.');
  planes.forEach((u) => { u.retreated = true; });
  log(s, `${planes.length} plane${planes.length > 1 ? 's' : ''} pull${planes.length > 1 ? '' : 's'} out of ${zoneName(b.zone)}; the landing fights on.`, b.attacker);
}

export function retreatOptions(s, b) {
  const att = attackers(s, b);
  if (b.kind === 'land') {
    if (!getRules(s).overlandRetreat && att.some((u) => seaborne(s, u))) return [];
    const from = new Set(att.filter((u) => K(s, u) === 'land' && !seaborne(s, u)).map((u) => u.from));
    return [...from].filter((z) => z && isLandZone(z) && ['own', 'friendly'].includes(landRelation(s, b.attacker, z)));
  }
  const ships = att.filter((u) => K(s, u) === 'sea');
  // Ships that attacked where they lay came from nowhere, so they can't retreat (D30); LHTR lets them go to any zone beside them that they could sail to: not through a closed canal or strait.
  const beside = () => neighbors(b.zone).filter((z) => ships.every((u) => !canalBlock(s, b.attacker, u, b.zone, z)));
  const from = new Set(getRules(s).stayedRetreatAnywhere && ships.length && ships.every((u) => !u.cm) ? beside() : ships.map((u) => u.from));
  // The zone must be free of enemy warships now, and have been when the turn began (audit D57; not recorded in older saves).
  const closed = (z) => s.turnInfo.hostileSeas?.includes(z) || enemyUnits(s, b.attacker, z).some((u) => blocksSea(s, u));
  return [...from].filter((z) => z && isSeaZone(z) && !closed(z));
}

function retreat(s, b, to) {
  if (b.status !== 'decide') fail('You can retreat after a round of combat.');
  let att = attackers(s, b);
  const landing = att.some((u) => seaborne(s, u)); // what came by sea stays and fights on (audit D51)
  att = att.filter((u) => !seaborne(s, u));
  if (landing && !att.length) fail('Units that came by sea can\'t retreat.');
  const onlyAir = att.every((u) => K(s, u) === 'air');
  if (onlyAir && landing) return airDisengage(s, b);
  if (onlyAir) { att.forEach((u) => { u.retreated = true; }); return finish(s, b, 'retreat'); }
  if (!retreatOptions(s, b).includes(to)) fail('Retreat to a friendly place your attackers came from.');
  for (const u of att) {
    const list = s.zones[b.zone].units;
    if (K(s, u) === 'air') { u.retreated = true; continue; }
    list.splice(list.indexOf(u), 1);
    s.zones[to].units.push(u);
    u.retreated = true;
    if (getRules(s).bbRepair === 'battle') u.dmg = 0;
    // cargo and carried planes go with their ship
    for (const c of list.filter((x) => x.on === u.id)) { list.splice(list.indexOf(c), 1); s.zones[to].units.push(c); }
  }
  log(s, `${powerName(b.attacker, s)} retreats from ${zoneName(b.zone)} to ${zoneName(to)}${landing ? '; the landing fights on' : ''}.`, b.attacker);
  if (!landing) finish(s, b, 'retreat');
}

// ---------- bombing raids ----------

const TARGETS = { factory: 'factory', airbase: 'air base', navalbase: 'naval base' };
const carriesBombs = (u) => u.type !== 'fighter'; // fighters only escort
const mixed = (units) => new Set(units.map((u) => u.type)).size > 1; // is there a choice of what to lose?

/** The next step of a raid: the air battle if the defender's fighters rose to meet it, then the bombs. */
function raid(s, b, a) {
  const z = s.zones[b.zone], bombers = attackers(s, b).filter(carriesBombs);
  if (!bombers.length) return finish(s, b, 'draw');
  // Another battle may have taken the territory, or what was to be bombed there may be gone.
  const options = landRelation(s, b.attacker, b.zone) === 'enemy' ? Object.keys(TARGETS).filter((t) => z[t]) : [];
  if (!options.length) {
    log(s, `The bombing raid on ${zoneName(b.zone)} is called off: there is nothing left to bomb.`, b.attacker);
    return finish(s, b, 'draw');
  }
  if (!b.round && defenders(s, b).length) b.queue = ['air', 'airEnd'];
  else {
    assignTargets(s, bombers, options, a);
    const used = options.filter((t) => bombers.some((u) => u.bombs === t));
    b.split = used.length > 1;
    b.queue = [...used.flatMap((t) => [`flak:${t}`, `bomb:${t}`]), 'raidEnd'];
  }
  b.round++;
  b.status = 'active';
  advance(s, b, !!a.manual);
}

/**
 * Which facility each bomber goes for (audit D50): `targets` { facility: { type: count } } for every bomber, or `target`,
 * one facility for all. Tactical bombers can't bomb a factory: with one target for all, those go for a base.
 */
function assignTargets(s, bombers, options, { target, targets }) {
  const can = (u, t) => u.type === 'bomber' || t !== 'factory', name = (type) => getRules(s).units[type]?.name ?? type;
  for (const u of bombers) delete u.bombs;
  if (!targets) {
    const all = options.includes(target) ? target : options[0];
    for (const u of bombers) { const t = can(u, all) ? all : options.find((x) => can(u, x)); if (t) u.bombs = t; }
    return;
  }
  for (const [t, group] of Object.entries(targets)) for (const [type, count] of Object.entries(group ?? {})) {
    const n = Math.floor(+count) || 0;
    if (n <= 0) continue;
    if (!options.includes(t)) fail('That isn\'t there to bomb.');
    if (type === 'tactical' && t === 'factory') fail('Tactical bombers can\'t bomb a factory, only air bases and naval bases.');
    const free = bombers.filter((u) => u.type === type && !u.bombs);
    if (free.length < n) fail(`You only have ${bombers.filter((u) => u.type === type).length} ${name(type)} on this raid.`);
    for (const u of free.slice(0, n)) u.bombs = t;
  }
  if (bombers.some((u) => !u.bombs && options.some((t) => can(u, t)))) fail('Give every bomber a target.');
}
