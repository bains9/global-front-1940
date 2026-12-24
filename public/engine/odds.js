// A battle before it's fought: who would face whom, and how it is likely to go. Nothing here changes the game it is given.
import { createBattles, battleAction, attackers, defenders, fireValues } from './combat.js';
import { activePower } from './state.js';
import { isLandZone } from './map.js';
import { getRules } from './rules.js';
import { sideOf } from './powers.js';

const MISS = () => 0.999; // every die a six

/** A copy to try things on, without the log: it is the bulk of a game, and no battle reads it. */
const copy = (s) => ({ ...structuredClone({ ...s, log: [] }) });

/** The battle in a zone as it stands, or as the combat moves made so far would start it: { s, id, b }. Null if none would be. */
export function battleIn(s, zone, rng = MISS) {
  const t = copy(s);
  if (t.phase === 'combat') createBattles(t, activePower(t), rng);
  const b = t.battles?.[zone];
  return b && b.status !== 'done' ? { s: t, id: zone, b } : null;
}

/** Both sides of a battle, each unit with the number it hits on now: { att: [{ u, v }], def: [{ u, v }] }. 0: it doesn't roll. */
export function lineUp(s, b) {
  const att = attackers(s, b).filter((u) => !u.dead && u.type !== 'aa'), def = defenders(s, b).filter((u) => !u.dead); // an AA gun never attacks: one there was just captured
  const flak = b.round === 0 && att.some((u) => getRules(s).units[u.type].kind === 'air'); // AA guns fire once, at planes, before the first round
  const with_ = (units, side) => { const v = fireValues(s, units, side); return units.map((u) => ({ u, v: u.type === 'aa' ? (flak ? 1 : 0) : Math.max(0, v.get(u.id) || 0) })); };
  return { att: with_(att, 'att'), def: with_(def, 'def') };
}

/**
 * How the battle in `zone` is likely to end if the attacker fights on to the finish: the battle itself, played out with
 * the real rules up to `runs` times or for `ms` milliseconds. A landing includes the sea battle it waits for.
 * { runs, win, take, attLoss, defLoss }: `win` and `take` are chances from 0 to 1 (`take`: the land changes hands; null
 * at sea or with only planes attacking), the losses average PUs. Null where there's no battle to fight, or for a raid.
 */
export function battleOdds(s, zone, { rng, runs = 400, ms = 1500 }) {
  const first = battleIn(s, zone);
  if (!first) return null;
  const p = first.b.attacker, R = getRules(s), cost = (u) => R.units[u.type]?.cost ?? 0;
  const canTake = isLandZone(zone) && [...attackers(first.s, first.b)].some((u) => R.units[u.type].kind === 'land');
  const out = { runs: 0, win: 0, take: canTake ? 0 : null, attLoss: 0, defLoss: 0 }, until = Date.now() + ms;
  while (out.runs < runs && (out.runs < 20 || Date.now() < until)) {
    const t = battleIn(s, zone, rng)?.s;
    out.runs++;
    if (!t) continue; // Japan's kamikazes stopped it before it began
    const order = [...(t.battles[zone].deps ?? []), zone].filter((id) => t.battles[id]);
    const fights = order.map((id) => t.battles[id]), before = fights.map((b) => b.lost?.length ?? 0); // losses from rounds already fought don't count
    t.battles = Object.fromEntries(order.map((id) => [id, t.battles[id]])); // the others don't bear on it
    for (const id of order) for (let i = 0; i < 99 && t.battles[id] && t.battles[id].status !== 'done'; i++) battleAction(t, p, { id, step: 'fire' }, rng);
    if (fights.at(-1).result === 'attacker') out.win++;
    if (canTake && sideOf(t.zones[zone].owner) === sideOf(p)) out.take++;
    for (const x of fights.flatMap((b, i) => (b.lost ?? []).slice(before[i]))) out[sideOf(x.owner) === sideOf(p) ? 'attLoss' : 'defLoss'] += cost(x);
  }
  for (const k of ['win', 'take', 'attLoss', 'defLoss']) if (out[k] != null) out[k] /= out.runs;
  return out;
}
