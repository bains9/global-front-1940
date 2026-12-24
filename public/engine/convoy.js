// Convoy disruption (audit D84; Bloodbath's version, bloodbath.md 4.17): enemy warships and carrier planes in a convoy zone
// (the board's `convoy` flag) cut the income of the power whose land lies beside it, as that power collects.
import { getRules } from './rules.js';
import { zone, seaIds, neighbors, isLandZone } from './map.js';
import { atWar, capitalHeld, economyOf } from './state.js';
import { roll } from './dice.js';

const DICE = { battleship: 1, cruiser: 1, destroyer: 1, submarine: 2 };
/** Dice unit u rolls against a convoy: none for carriers, transports and cargo. Planes at sea are on carriers. */
const diceOf = (R, u) => DICE[u.type] ?? (R.units[u.type]?.kind === 'air' ? 2 : 0);

/**
 * The convoys of power p that are under attack: [{ zone, ships, lands, cap, dice }]. `lands`: its territories beside the
 * zone that are worth something, the richest first, and `cap` their worth: the most the zone can lose. Land in an economy
 * whose capital is lost earns nothing, so it has nothing to lose. Nobody raids China.
 */
export function convoyRaids(s, p) {
  const R = getRules(s);
  if (!R.convoys || p === 'china') return [];
  return seaIds().filter((z) => zone(z).convoy).flatMap((z) => {
    const ships = s.zones[z].units.filter((u) => atWar(s, p, u.owner) && diceOf(R, u)
      && !(R.convoys === 'choice' && (u.submerged || (u.type === 'battleship' && u.dmg))));
    const lands = neighbors(z).filter((n) => isLandZone(n) && s.zones[n].owner === p && zone(n).value > 0 && capitalHeld(s, p, economyOf(s, p, n)))
      .sort((a, b) => zone(b).value - zone(a).value);
    if (!ships.length || !lands.length) return [];
    return [{ zone: z, ships, lands, cap: lands.reduce((n, l) => n + zone(l).value, 0), dice: ships.reduce((n, u) => n + diceOf(R, u), 0) }];
  });
}

/**
 * Spread each zone's damage over the land beside it, so that no territory loses more than its worth to all of them
 * together and as much of the damage counts as can. Returns { raids: [PUs lost to each], lands: { zoneId: PUs lost } }.
 */
function spread(raids, damage) {
  const lost = raids.map(() => ({})), lands = {};
  // One PU at a time: into a territory with worth left, or into one whose loss another zone can take elsewhere.
  const place = (i, seen) => {
    for (const l of raids[i].lands) {
      if (seen.has(l)) continue;
      seen.add(l);
      if ((lands[l] ?? 0) < zone(l).value) lands[l] = (lands[l] ?? 0) + 1;
      else {
        const j = raids.findIndex((r, k) => k !== i && lost[k][l] > 0 && place(k, seen));
        if (j < 0) continue;
        lost[j][l]--;
      }
      lost[i][l] = (lost[i][l] ?? 0) + 1;
      return true;
    }
    return false;
  };
  raids.forEach((r, i) => { for (let n = Math.min(damage[i], r.cap); n > 0 && place(i, new Set()); n--); });
  return { raids: lost.map((x) => Object.values(x).reduce((a, b) => a + b, 0)), lands };
}

/** What `dice` dice can be expected to cost a zone that can lose at most `cap`: a die counts 1, 2 or 3, or nothing. */
function expected(dice, cap) {
  let odds = [1];
  for (let i = 0; i < dice; i++) {
    const next = Array(odds.length + 3).fill(0);
    odds.forEach((o, n) => { next[n] += o / 2; for (const k of [1, 2, 3]) next[n + k] += o / 6; });
    odds = next;
  }
  return odds.reduce((sum, o, n) => sum + o * Math.min(n, cap), 0);
}

/** Bloodbath's raiders may take 1 PU a unit instead of rolling. They do when that is worth more than the dice would be. */
const takesFlat = (s, r) => getRules(s).convoys === 'choice' && Math.min(r.ships.length, r.cap) > expected(r.dice, r.cap);

/** The most power p's convoys could lose now: { most, raids }. */
export function convoyRisk(s, p) {
  const raids = convoyRaids(s, p);
  const most = spread(raids, raids.map((r) => (takesFlat(s, r) ? r.ships.length : 3 * r.dice))).raids;
  return { most: most.reduce((a, b) => a + b, 0), raids };
}

/**
 * Raid power p's convoys. Returns { raids: [{ zone, ships, rolls, lost }], by: { economy: PUs lost } } (`rolls` null when
 * the raiders took 1 PU a unit). The raids don't change the game: collecting the income does (index.js).
 */
export function raidConvoys(s, p, rng) {
  const raids = convoyRaids(s, p).map((r) => ({ ...r, rolls: takesFlat(s, r) ? null : Array.from({ length: r.dice }, () => roll(rng)) }));
  const got = spread(raids, raids.map((r) => (r.rolls ? r.rolls.reduce((n, d) => n + (d <= 3 ? d : 0), 0) : r.ships.length)));
  const by = {};
  for (const [l, n] of Object.entries(got.lands)) { const e = economyOf(s, p, l); by[e] = (by[e] ?? 0) + n; }
  return { raids: raids.map((r, i) => ({ zone: r.zone, ships: r.ships, rolls: r.rolls, lost: got.raids[i] })), by };
}
