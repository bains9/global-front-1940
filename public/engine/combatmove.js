// How a combat move ends: which sea zones see a fight, and which moves can't stand (audit D28-D32, D35, D36).
import { getRules } from './rules.js';
import { isSeaZone, zoneName } from './map.js';
import { fail, findUnit, enemyUnits, blocksSea, unitList, countTypes } from './state.js';
import { destinations, relocate, detach, attach, trapped, landings, canEscape, scramblers, boardAgain, landingInReach, deckZones } from './move.js';

const spec = (s, u) => getRules(s).units[u.type];
const armed = (s, u) => (spec(s, u).att ?? 0) > 0;
const list = (s, units) => unitList(s, countTypes(units));

// Power p's ships and planes in sea zone zid that can fight there: not cargo, nor planes stuck on a damaged carrier.
// Where only ships have to fight or leave, planes left there on their own may wait for non-combat.
function present(s, p, zid) {
  const mine = s.zones[zid].units.filter((u) => u.owner === p && spec(s, u).kind !== 'land' && !trapped(s, zid, u));
  if (!getRules(s).fleeShipsOnly || mine.some((u) => spec(s, u).kind === 'sea')) return mine;
  return mine.filter((u) => u.cm);
}

/**
 * The sea zones power p shares with an enemy: [{ zone, forced, able, attack }].
 * forced: enemy warships are there, so p's units fight if they stay (D30). Lone submarines and transports are attacked
 * or ignored, all together, as p chooses (D31): until it says, a unit that can attack and was sent there attacks, and a
 * landing or ships that were there already leave them alone. able: something of p's there has an attack value (D29).
 */
export function seaFights(s, p) {
  const out = [], land = landings(s, p);
  for (const zone in s.zones) {
    if (!isSeaZone(zone) || !enemyUnits(s, p, zone).length) continue;
    const mine = present(s, p, zone);
    if (!mine.length) continue;
    const forced = enemyUnits(s, p, zone).some((u) => blocksSea(s, u)), able = mine.some((u) => armed(s, u));
    const sent = !land.has(zone) && mine.some((u) => u.cm && armed(s, u));
    out.push({ zone, forced, able, attack: able && (forced || (s.turnInfo.seaFights?.[zone] ?? sent)) });
  }
  return out;
}

/** Attack the lone enemy submarines and transports in a sea zone, or ignore them (D31). action: { zone, attack } */
export function chooseSeaFight(s, p, { zone, attack }) {
  if (s.phase !== 'combat') fail('Choose what to attack or ignore during combat move.');
  const f = seaFights(s, p).find((x) => x.zone === zone);
  if (!f) fail(`${s.zones[zone] ? zoneName(zone) : 'That zone'}: you have nothing there to attack or ignore.`);
  if (f.forced) fail(`Enemy warships in ${zoneName(zone)} can't be ignored: your ships there fight them or move out.`);
  if (attack && !f.able) fail(`Nothing of yours in ${zoneName(zone)} can attack.`);
  (s.turnInfo.seaFights ??= {})[zone] = !!attack;
}

/**
 * Why power p's combat move can't end yet: [{ why, units, landing?, kind?, zone? }]. `units` are the ones to take back (takeBack);
 * a fault without any is put right by moving. `kind` names those the page warns of beforehand: 'aboard', 'nowhere' (to land). Units moved before this check existed (no `began`) are let be.
 */
export function combatFaults(s, p) {
  const R = getRules(s), out = [], land = landings(s, p);
  const fights = new Map(seaFights(s, p).map((f) => [f.zone, f]));
  const decks = deckZones(s, p, new Set([...fights.values()].filter((f) => f.attack).map((f) => f.zone)));
  for (const zone in s.zones) {
    const units = s.zones[zone].units.filter((u) => u.owner === p);
    if (isSeaZone(zone)) {
      const name = zoneName(zone), f = fights.get(zone), mine = present(s, p, zone), foes = enemyUnits(s, p, zone);
      const hostile = foes.some((u) => blocksSea(s, u));
      if (f?.forced && !f.able) { // D29, D30
        const went = mine.filter((u) => u.began), stuck = mine.filter((u) => !u.began && canLeave(s, p, u, zone));
        if (went.length) out.push({ units: went, why: `${list(s, went)} can't attack the enemy warships in ${name}: something with an attack value must attack with them.` });
        if (stuck.length) out.push({ units: [], why: `${list(s, stuck)} must move out of ${name}: enemy warships are there, and nothing of yours there can attack them.` });
      }
      if (land.has(zone)) {
        const party = [...land.get(zone), ...s.zones[zone].units.filter((u) => u.type === 'transport' && u.unloadTo)];
        const warship = mine.some((u) => spec(s, u).kind === 'sea' && u.type !== 'transport' && (!R.landingGuardArmed || armed(s, u)));
        if (hostile && !f?.attack) out.push({ units: party, landing: zone, why: `The landing from ${name} needs ships or planes that can attack the enemy warships there.` });
        else if (!f?.attack && !warship && foes.some((u) => u.type === 'submarine')) { // D35
          out.push({ units: party, landing: zone, why: `Enemy submarines are in ${name}: a landing from there needs one of your warships${R.landingGuardArmed ? ' with an attack value' : ''} in the zone.` });
        }
      }
      // D36: what was loaded this phase and isn't going ashore, with the ship it is on
      const aboard = units.filter((u) => u.on && u.cm && u.loadedFrom && !u.pend);
      if (aboard.length) {
        out.push({ kind: 'aboard', zone, units: [...aboard, ...units.filter((t) => aboard.some((u) => u.on === t.id))], why: `${list(s, aboard)} loaded in ${name} this phase must land on enemy territory this turn. Load units to sail elsewhere in non-combat.` });
      }
      // D28: no fight here, no landing to support, nothing to get away from
      const idle = f?.attack ? [] : mine.filter((u) => u.cm && u.began && !canEscape(s, p, u, u.began)
        && !(land.has(zone) && (spec(s, u).kind === 'sea' || scramblers(s, p, zone).length)) && !out.some((x) => x.units.includes(u)));
      if (idle.length) out.push({ units: idle, why: `${list(s, idle)} moved to ${name} with nothing to attack there and no landing to support. Move there in non-combat instead.` });
    }
    // D49: escorts fly only with bombers
    const escorts = units.filter((u) => u.raid && u.type === 'fighter');
    if (escorts.length && !units.some((u) => u.raid && u.type !== 'fighter')) {
      out.push({ units: escorts, why: `${list(s, escorts)} sent to ${zoneName(zone)} on a bombing raid ${escorts.length > 1 ? 'have' : 'has'} no bombers to escort.` });
    }
    // D32: a carrier may have sailed off since the plane set out
    const doomed = units.filter((u) => u.cm && u.began && spec(s, u).kind === 'air' && !landingInReach(s, p, u, zone, u.mx - u.spent, decks));
    if (doomed.length) out.push({ kind: 'nowhere', zone, units: doomed, why: `${list(s, doomed)} in ${zoneName(zone)} would have nowhere to land.` });
  }
  return out;
}

// Can a ship that hasn't moved sail out of sea zone zid to one without enemy warships?
const canLeave = (s, p, u, zid) => [...destinations(s, p, u, zid, 'combat').keys()].some((z) => !enemyUnits(s, p, z).some((x) => blocksSea(s, x)));

const MOVE_FLAGS = ['cm', 'cmCargo', 'mx', 'from', 'began', 'amph', 'raid', 'pend', 'unloadTo', 'loadedFrom'];

/**
 * Take back every combat move that can't stand: those units return to where they began the phase and may move again.
 * Unlike undo it always works, however long ago the order was given, so a combat move can never get stuck. What an
 * order set off elsewhere (a blitzed territory, neutrals that turned) stays as it is.
 */
export function takeBack(s, p) {
  if (s.phase !== 'combat') fail('Only combat moves can be taken back.');
  const faults = combatFaults(s, p), units = [...new Set(faults.flatMap((f) => f.units))];
  if (!units.length) fail('Nothing to take back.');
  for (const f of faults) if (f.landing) boardAgain(s, p, f.landing);
  // Land units first, so what was loaded this phase is off the ship before it sails home.
  units.sort((a, b) => (spec(s, a).kind === 'land' ? 0 : 1) - (spec(s, b).kind === 'land' ? 0 : 1));
  for (const u of units) {
    const zid = findUnit(s, u.id)[1], land = spec(s, u).kind === 'land';
    forgetMoves(s, u, zid);
    const home = land ? u.loadedFrom : u.began;
    if (land && home) { detach(s, zid, u); attach(s, home, u); delete u.on; }
    else if (!land && home && home !== zid) relocate(s, u, zid, home);
    for (const k of MOVE_FLAGS) delete u[k];
    u.spent = 0;
  }
}

// The map draws an arrow for each recorded move: drop those of unit u, now in zone `at`, back to where it began.
function forgetMoves(s, u, at) {
  const moves = s.turnInfo.moves ?? [];
  const drop = (test) => {
    const i = moves.findLastIndex((m) => m.phase === 'combat' && m.units[u.type] && test(m.path));
    if (i < 0) return null;
    const m = moves[i];
    if (!--m.units[u.type]) delete m.units[u.type];
    if (!Object.keys(m.units).length) moves.splice(i, 1);
    return m.path[0];
  };
  if (u.pend) drop((path) => path[0] === at && path[1] === u.pend); // its landing
  if (u.loadedFrom) drop((path) => path[0] === u.loadedFrom && isSeaZone(path[1])); // its loading; the ship's arrows cover the voyage
  if (u.began) do at = drop((path) => path[path.length - 1] === at); while (at && at !== u.began);
}
