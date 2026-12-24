// Computer players. One planner, three levels (BOT_LEVELS): each level switches parts of it on.
//
//   botPhase(state, { level, rng }) -> { state, actions }   plays the active power's current phase to its end
//   botTurn(state, { level, rng })  -> { state, actions }   plays the rest of the active power's turn
//   (strict: true makes an engine fault stop the bot instead of being passed over: for tests)
//
// The bot only ever acts through applyAction, like a player, so it can never make an illegal move: an order the
// engine refuses is dropped and the plan goes on without it. It reads the same state a player sees and keeps
// nothing between calls, so a game can be saved, loaded or handed to a person at any point.
import { getRules } from './rules.js';
import { sideOf, SIDES } from './powers.js';
import { transportFits, carrierAir } from './units.js';
import { zone, landIds, seaIds, neighbors, isLandZone, isSeaZone, capitalZone, vcCities, vcZone, vcTheatre } from './map.js';
import {
  GameError, activePower, atWar, allied, landRelation, enemyUnits, blocksSea, economies, purse, economyOf, economyCapital,
  capitalHeld, treasury, originalOwner, chinaMayEnter, shares, factoryOutput,
} from './state.js';
import { destinations, canLand, carrierRoom, flight, landingInReach, deckZones, scramblers, unloadBlock, canalBlock, movesLeft, trapped } from './move.js';
import { attackers, defenders, retreatOptions, battleBlock } from './combat.js';
import { seaFights } from './combatmove.js';
import { canDeclareWar } from './politics.js';
import { canCapture } from './conquest.js';
import { chinaCanBuy } from './bonuses.js';
import { applyAction, placeSpots, placingRoom, victoryStatus } from './index.js';

/**
 * What each level does. Easy plays legally and little more: it counts heads, never retreats, keeps its planes and
 * ships at home and leaves its islands' armies where they are. Normal weighs every battle by simulated odds, guards its
 * capitals and factories, lands from the sea and ferries troops. Hard is Normal with more armour, earlier wars,
 * forward factories, bombing raids, escorts, bolder fleets, a quicker retreat from a battle going badly, and a pull
 * towards capitals and victory cities. Each setting was kept only if it won more in bot-against-bot games.
 *   trials     battle simulations per estimate (0: count heads instead)
 *   winAt      chance of winning a land battle needed to start it
 *   retreatAt  chance of winning below which it retreats after a round
 *   reserve    how much of the threat to a capital or factory its garrison must match before units may leave
 *   safe       a stack moves up only where it is at least this much of the threat there
 *   peace      how much a power not yet at war with it counts as a threat
 *   navy       chance of winning needed to attack ships (0: never)
 *   mix        the army it buys (MIXES);  push  pull towards enemy capitals and victory cities;  pile  join won battles
 *   rally      how much of the strength that could reach its capital within two turns the capital's garrison must match:
 *              short of that, the armies within reach go home, and so does the money (0: sees one turn ahead only)
 *   forward    that only where the enemies near the capital outmatch its side: otherwise attack is the better defence
 *   yield      an army with less than this much of the threat to it falls back, but for one unit (0: stands and dies)
 *   aid        idle planes fly to an ally whose capital is in danger
 *   fetch      empty transports go where most troops wait, not to the nearest two
 *   deny       chance of winning at which it attacks a city or capital that would win the other side the game (0: like any
 *              other); one they need only one more of is guarded like its own capital
 *   dear       a capital in danger gets fighters and armour when its factories have no room for all the infantry it can pay for
 *   wary       how much the ships an enemy would sink next turn, in PUs, count against sailing there (0: a rough guess
 *              from the strengths alone)
 *   yard       the same for building them: only as many as it can keep afloat, with the warships that takes, at a port out
 *              of reach if there is one (0: anywhere no enemy is, with one destroyer)
 *   shore      the same for landing an army, which is worth some ships: they have done most of their work by then
 *   cover      planes in reach join a landing that needs them
 *   assault    chance of winning at which it throws every fleet, army and plane in reach at a place that wins the war, all at
 *              once (0: each fleet and army weighs its own attack)
 *   brush      a landing goes in past enemy transports and lone submarines, and past warships its escort beats at these odds
 *              (0: only from a sea zone with no enemy ship in it)
 *   envoy      one ship, not the whole fleet, goes to win over a friendly neutral
 *   empties    ships that are carrying troops don't count as ships for the army still at home
 *   watch      strength of the guard always kept on an island city the other side needs, once it is within three cities of
 *              winning; three times that at two, ten times at one (0: none unless an attack is in reach). Also counts transports that sail three zones from a naval base
 *   wings      idle planes no enemy could reach move up towards an enemy capital
 *   steady     an army that needs ships gathers at the port with the shortest road to an enemy capital, counting its own
 *              march there, and only the troops nearby go after a small landing at home (0: at the port nearest to any shore
 *              worth a landing, which changes from turn to turn). The number is the turns' march an island capital counts as further
 *   fleet      a rich power builds as many ships as its army waits for, and planes with what is left
 */
export const BOT_LEVELS = {
  easy: { name: 'Easy', trials: 0, winAt: 0, retreatAt: 0, reserve: 0, safe: 0, peace: 0, navy: 0 },
  normal: { name: 'Normal', trials: 50, winAt: 0.7, retreatAt: 0.2, reserve: 1, safe: 0.5, peace: 0.5, navy: 0.9,
    amph: true, ferry: true, repair: true, blockers: true },
  hard: { name: 'Hard', trials: 110, winAt: 0.7, retreatAt: 0.3, reserve: 1, safe: 0.5, peace: 0.5, navy: 0.72,
    amph: true, ferry: true, repair: true, blockers: true, escorts: true, factories: true, raids: true, earlyWar: true,
    mix: 'armour', push: 2, pile: true, rally: 0.9, yield: 0.5, aid: true, fetch: true, fleet: true, deny: 0.1, dear: true, forward: true, yard: 1, shore: 0.3, wary: 1, cover: true, steady: 4, wings: true, assault: 0.7, brush: 0.8, envoy: true, watch: 40, empties: true },
};
export const botLevel = (id) => (Object.hasOwn(BOT_LEVELS, id) ? id : 'normal');

// ---------- the bot's view of one phase ----------

function makeCtx(state, level, rng, strict = false) {
  const p = activePower(state), R = getRules(state);
  let seed = (state.seq * 2654435761 + state.round * 97 + 12345) >>> 0;
  return {
    s: state, p, R, rng, strict, side: sideOf(p), cfg: BOT_LEVELS[botLevel(level)], level: botLevel(level),
    actions: [], dc: new Map(), threat: new Map(), memo: new Map(),
    // The bot's own dice, for its estimates and coin flips: fixed by the position, so the same position plays the same way.
    rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; },
  };
}

/** Give an order. False if the engine refuses it (the reason is kept in B.refused). */
function act(B, action) {
  try {
    B.s = applyAction(B.s, action, { rng: B.rng, power: B.p });
  } catch (e) {
    // The engine never changes the state it is given, so an order that fails for any reason is simply not given.
    if (!(e instanceof GameError) && B.strict) throw e;
    B.refused = e.message;
    return false;
  }
  B.actions.push(action);
  B.dc.clear();
  return true;
}
const mark = (B) => ({ s: B.s, n: B.actions.length });
function rollback(B, m) { B.s = m.s; B.actions.length = m.n; B.dc.clear(); }

const spec = (B, u) => B.R.units[u.type];
const kindOf = (B, u) => B.R.units[u.type].kind;
const rival = (B, o) => !!o && o !== 'neutral' && sideOf(o) !== B.side;
const foe = (B, o) => o === 'neutral' || atWar(B.s, B.p, o);
const mineIn = (B, zid) => B.s.zones[zid].units.filter((u) => u.owner === B.p);
const foesIn = (B, zid) => B.s.zones[zid].units.filter((u) => foe(B, u.owner));
const hostileSea = (B, zid) => enemyUnits(B.s, B.p, zid).some((u) => blocksSea(B.s, u));
const atPeace = (B) => !!B.R.politics && !B.s.war.some((k) => k.split('|').includes(B.p));
const whereIs = (B, id) => { for (const z in B.s.zones) if (B.s.zones[z].units.some((u) => u.id === id)) return z; return null; };

function dests(B, u, zid, phase, opts) {
  const key = `${zid}|${u.type}|${u.spent || 0}|${u.mx || 0}|${u.cm ? 1 : 0}|${phase}|${opts?.blitz ? 1 : 0}|${u.on ? 'o' : ''}`;
  let d = B.dc.get(key);
  if (!d) { d = destinations(B.s, B.p, u, zid, phase, opts); B.dc.set(key, d); }
  return d;
}

// ---------- strength ----------

// Pips and hit points of a force. Its strength is their product: two forces are about even when these match.
function force(B, units, side) {
  let pips = 0, hp = 0;
  for (const u of units) {
    const st = B.R.units[u.type]; if (!st) continue;
    const w = u.w ?? 1;
    pips += (side === 'att' ? st.att : st.def) * w;
    hp += ((st.hits ?? 1) - (u.dmg || 0)) * w;
  }
  return { pips, hp, s: pips * hp };
}
const cost = (B, units) => units.reduce((n, u) => n + (B.R.units[u.type]?.cost ?? 0), 0);

/**
 * Fight a battle many times with the bot's own dice: { win, clear, attLoss, defLoss, left }. `win` is the share of
 * fights the attackers end holding the ground (in a land battle, with a unit that can take it); `clear`, the share where
 * no defender is left. Losses are in PUs, `left` is the share of the attackers still standing. An estimate, not the
 * rules: submarines' first strike and planes that can't see submarines are left out.
 */
function simulate(B, att, def, kind = 'land', trials = B.cfg.trials || 30) {
  const R = B.R, land = kind === 'land';
  const prep = (units, side) => units.filter((u) => R.units[u.type] && (kind === 'sea' ? R.units[u.type].kind !== 'land' : R.units[u.type].kind !== 'sea'))
    .map((u) => {
      const st = R.units[u.type], v = side === 'att' ? st.att : st.def;
      const last = R.transportsDefenseless && u.type === 'transport';
      return { t: u.type, air: st.kind === 'air', v, full: st.hits ?? 1, hp0: (st.hits ?? 1) - (u.dmg || 0), c: st.cost ?? 0,
        dice: side === 'att' ? st.dice || 1 : 1, cap: land && side === 'att' && canCapture(B.s, u), order: last ? 1e6 : (st.cost ?? 0) + 3 * v };
    }).sort((a, b) => a.order - b.order);
  const A = prep(att, 'att');
  let D = prep(def, 'def');
  const guns = land ? D.filter((u) => u.t === 'aa').length : 0;
  if (land && R.captureAA) D = D.filter((u) => u.t !== 'aa');
  const out = { win: 0, clear: 0, attLoss: 0, defLoss: 0, left: 0 };
  if (!A.length) return out;
  if (!D.length) return { win: A.some((u) => u.cap) || !land ? 1 : 0, clear: 1, attLoss: 0, defLoss: 0, left: 1 };
  const d6 = () => 1 + Math.floor(B.rand() * 6);
  const alive = (us) => { let n = 0; for (const u of us) if (u.hp > 0) n++; return n; };
  // One hit: a free one on an undamaged two-hit ship first, then the cheapest; an attacker keeps its last unit that can take land.
  const hit = (us, keep) => {
    for (const u of us) if (u.hp > 1 && u.hp === u.full) { u.hp--; return; }
    let spare = null;
    for (const u of us) {
      if (u.hp <= 0) continue;
      if (keep && u.cap && !spare && us.filter((x) => x.cap && x.hp > 0).length === 1) { spare = u; continue; }
      u.hp--; return;
    }
    if (spare) spare.hp--;
  };
  const fire = (us, side) => {
    let arts = 0, partners = 0, n = 0;
    if (side === 'att') for (const u of us) if (u.hp > 0) { if (u.t === 'artillery') arts++; if (u.t === 'fighter' || u.t === 'tank') partners++; }
    for (const u of us) {
      if (u.hp <= 0) continue;
      let v = u.v;
      if (side === 'att') {
        if (arts > 0 && (u.t === 'infantry' || u.t === 'mech')) { v++; arts--; }
        if (partners > 0 && u.t === 'tactical') { v = 4; partners--; }
      }
      for (let i = 0; i < u.dice; i++) if (v > 0 && d6() <= v) n++;
    }
    return n;
  };
  for (let t = 0; t < trials; t++) {
    for (const u of A) u.hp = u.hp0;
    for (const u of D) u.hp = u.hp0;
    if (guns) { // AA fire before the first round
      const planes = A.filter((u) => u.air);
      const shots = R.aaMode === 'each' ? planes.length : Math.min(3 * guns, planes.length);
      for (let i = 0; i < shots; i++) if (d6() === 1) { const x = planes.find((u) => u.hp > 0); if (x) x.hp = 0; }
    }
    for (let round = 0; round < 40; round++) {
      const a = alive(A), d = alive(D);
      if (!a || !d) break;
      const ah = fire(A, 'att'), dh = fire(D, 'def');
      for (let i = 0; i < ah; i++) hit(D, false);
      for (let i = 0; i < dh; i++) hit(A, land);
      if (!ah && !dh && !A.some((u) => u.hp > 0 && u.v > 0) && !D.some((u) => u.hp > 0 && u.v > 0)) break;
      // Transports alone can't fight back: they are sunk.
      if (kind === 'sea' && R.transportsDefenseless && D.every((u) => u.hp <= 0 || u.t === 'transport') && A.some((u) => u.hp > 0 && u.v > 0)) for (const u of D) u.hp = 0;
    }
    const a = alive(A), d = alive(D);
    if (!d && a) { out.clear++; if (!land || A.some((u) => u.cap && u.hp > 0)) out.win++; }
    for (const u of A) if (u.hp <= 0) out.attLoss += u.c;
    for (const u of D) if (u.hp <= 0) out.defLoss += u.c;
    out.left += a / A.length;
  }
  for (const k in out) out[k] /= trials;
  return out;
}

/** The chance the attackers win, by the level's own lights: Easy counts heads, the others simulate. */
function odds(B, att, def, kind) {
  if (B.cfg.trials) return simulate(B, att, def, kind);
  const a = att.filter((u) => kindOf(B, u) !== 'sea' || kind === 'sea').length, d = def.length;
  return { win: a > d ? 1 : 0, clear: a > d ? 1 : 0, attLoss: 0, defLoss: cost(B, def), left: 1 };
}

// ---------- the map as the bot sees it ----------

function bfs(start, depth, ok) {
  const dist = new Map([[start, 0]]);
  let frontier = [start];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next = [];
    for (const cur of frontier) for (const nb of neighbors(cur)) {
      if (dist.has(nb) || !ok(nb, cur)) continue;
      dist.set(nb, d); next.push(nb);
    }
    frontier = next;
  }
  return dist;
}

/**
 * The enemy units that could attack zone zid on their next turn: [{ type, w, from }]. `w` weighs a power not yet at
 * war with the bot (cfg.peace). Rough on purpose: land units by distance over land, planes by range, and what the
 * transports within two sea zones could bring.
 */
function threatAt(B, zid) {
  let out = B.threat.get(zid);
  if (out) return out;
  out = [];
  const s = B.s, R = B.R;
  const w = (o) => (atWar(s, B.p, o) ? 1 : B.cfg.peace);
  const add = (z, test, scale = 1) => {
    for (const u of s.zones[z].units) if (rival(B, u.owner) && w(u.owner) > 0 && test(u, R.units[u.type])) out.push({ type: u.type, w: w(u.owner) * scale, from: z, owner: u.owner });
  };
  for (const [z, d] of bfs(zid, 5, () => true)) if (d > 0) add(z, (u, st) => st.kind === 'air' && st.move - 1 >= d);
  if (isLandZone(zid)) {
    const ring = neighbors(zid).filter((n) => isLandZone(n) && !zone(n).impassable);
    for (const z of ring) add(z, (u, st) => st.kind === 'land' && u.type !== 'aa');
    const far = new Set();
    for (const x of ring) {
      if (!s.zones[x].owner || s.zones[x].units.some((u) => u.owner !== 'neutral' && !rival(B, u.owner))) continue; // held against them
      for (const y of neighbors(x)) if (isLandZone(y) && y !== zid && !ring.includes(y)) far.add(y);
    }
    for (const z of far) add(z, (u, st) => st.kind === 'land' && st.move >= 2 && u.type !== 'aa');
    const seen = new Set();
    for (const sz of neighbors(zid).filter(isSeaZone)) for (const [z, d] of bfs(sz, B.cfg.watch ? 3 : 2, isSeaZone)) {
      for (const t of s.zones[z].units) {
        if (t.type !== 'transport' || !rival(B, t.owner) || seen.has(t.id) || !w(t.owner)) continue;
        if (d > 2 && !neighbors(z).some((n) => isLandZone(n) && s.zones[n].navalbase && s.zones[n].navalbase.dmg <= R.baseOpMaxDmg && allied(t.owner, s.zones[n].owner))) continue;
        seen.add(t.id);
        const cargo = s.zones[z].units.filter((u) => u.on === t.id);
        const ashore = neighbors(z).some((n) => isLandZone(n) && s.zones[n].units.some((u) => u.owner === t.owner && R.units[u.type].kind === 'land'));
        for (const u of cargo.length ? cargo : ashore ? [{ type: 'infantry' }, { type: 'infantry' }] : []) out.push({ type: u.type, w: w(t.owner) * 0.8, from: z });
      }
    }
  } else {
    for (const [z] of bfs(zid, 2, isSeaZone)) add(z, (u, st) => st.kind === 'sea' && st.att > 0);
  }
  B.threat.set(zid, out);
  return out;
}
/**
 * What the enemy would sink of `fleet` in sea zone zid on their next turn, in PUs less their own losses: the worst that any
 * one power at war with the bot could do with what is in reach. 0 if none would gain by trying. Our planes at an air base beside it help.
 */
function sinking(B, zid, fleet) {
  if (!fleet.length) return 0;
  const threat = threatAt(B, zid).filter((t) => t.owner && atWar(B.s, B.p, t.owner));
  if (!threat.length) return 0;
  const up = !B.R.scramble ? [] : neighbors(zid).filter((n) => isLandZone(n) && B.s.zones[n].airbase && B.s.zones[n].airbase.dmg <= B.R.baseOpMaxDmg)
    .flatMap((n) => B.s.zones[n].units.filter((u) => carrierAir(u.type) && allied(B.p, u.owner)).slice(0, 3));
  const key = `sink|${zid}|${[...fleet, ...up].map((u) => u.type + (u.dmg ? '-' : '')).sort().join()}`;
  if (!B.memo.has(key)) {
    let worst = 0;
    for (const q of new Set(threat.map((t) => t.owner))) {
      const r = simulate(B, threat.filter((t) => t.owner === q), [...fleet, ...up], 'sea', 40);
      if (r.clear >= 0.5) worst = Math.max(worst, r.defLoss - r.attLoss);
    }
    B.memo.set(key, worst);
  }
  return B.memo.get(key);
}
/** Our side's ships in sea zone zid, leaving out those whose ids are in `minus`. */
const shipsIn = (B, zid, minus = null) => B.s.zones[zid].units.filter((u) => u.owner !== 'neutral' && allied(B.p, u.owner) && kindOf(B, u) !== 'land' && !minus?.has(u.id));

/** The strength of the threat to zid, leaving out enemy units in the zones in `not` (they are being attacked). */
const threatS = (B, zid, not = null) => force(B, not ? threatAt(B, zid).filter((t) => !not.has(t.from)) : threatAt(B, zid), 'att').s;
/** The strength of the bot's side defending zid, without the units whose ids are in `minus`. */
const holdS = (B, zid, minus = null) => force(B, B.s.zones[zid].units.filter((u) => u.owner !== 'neutral' && allied(B.p, u.owner) && !(minus && minus.has(u.id))), 'def').s;

/**
 * The strength that could fall on land zone zid within two enemy turns: what can attack it next turn, and the armies
 * two moves off (three for armour), unless a force of ours stands between that could stop them.
 */
function loomS(B, zid, not = null) {
  const s = B.s, R = B.R, seen = new Set(), units = threatAt(B, zid).filter((t) => { seen.add(t.from); return !not?.has(t.from); });
  const ring = neighbors(zid).filter((n) => isLandZone(n) && !zone(n).impassable);
  const theirs = (z) => s.zones[z].units.filter((u) => rival(B, u.owner) && atWar(s, B.p, u.owner) && R.units[u.type]?.kind === 'land' && u.type !== 'aa');
  const near = new Set([zid, ...ring]);
  let edge = ring;
  for (let d = 2; d <= 3; d++) {
    const next = new Set();
    for (const x of edge) {
      const hold = holdS(B, x);
      for (const y of neighbors(x)) {
        if (!isLandZone(y) || near.has(y) || next.has(y) || zone(y).impassable || (!s.zones[y].owner && s.zones[y].neutral)) continue;
        if (hold && hold >= 0.8 * force(B, theirs(y), 'att').s) continue; // we are in their way
        next.add(y);
      }
    }
    for (const y of next) {
      near.add(y);
      if (not?.has(y)) continue;
      for (const u of theirs(y)) {
        const fast = R.units[u.type].move >= 2;
        if ((d === 2 || fast) && !(fast && seen.has(y))) units.push({ type: u.type, w: 1, from: y }); // threatAt has the armour that can come at once
      }
    }
    edge = [...next];
  }
  return force(B, units, 'att').s;
}

/** What wins side `foes` the game: [[land zones, how many of them it needs]]. Empty in a game decided by points. */
function aims(B, foes) {
  const v = victoryStatus(B.s), cities = (t) => vcCities().filter((c) => !t || vcTheatre(c) === t).map(vcZone);
  if (v.points) return [];
  if (foes === 'axis') return (v.theatres ?? [{ id: null, target: v.axisVcTarget }]).map((t) => [cities(t.id), t.target]);
  return [[SIDES.axis.map((q) => capitalZone(q)).filter(Boolean), v.alliesCapitals], [cities(null), v.alliesVcTarget]];
}
/**
 * The bot's cities no enemy can walk to, away from home, that the other side needs and is within three of winning with:
 * Map<zone, strength of the guard to keep there>.
 */
function outposts(B) {
  if (B.memo.has('outposts')) return B.memo.get('outposts');
  const s = B.s, out = new Map(), foes = B.side === 'axis' ? 'allies' : 'axis', front = frontMap(B), land = homeland(B);
  B.memo.set('outposts', out);
  if (B.cfg.watch) for (const [ids, need] of aims(B, foes)) {
    const short = need ? need - ids.filter((id) => sideOf(s.zones[id].owner) === foes).length : 9;
    if (short > 3) continue;
    for (const id of ids) if (s.zones[id].owner === B.p && !front.has(id) && !land?.has(id)) out.set(id, B.cfg.watch * (short > 2 ? 1 : short > 1 ? 3 : 10));
  }
  return out;
}

/**
 * How near the other side is to winning. `retake`: the places they hold of which losing any one takes their target from
 * them. `guard`: our side's places of which any one would complete it. Both empty in a game decided by points.
 */
function brink(B) {
  if (B.memo.has('brink')) return B.memo.get('brink');
  const s = B.s, out = { retake: new Set(), guard: new Set() }, foes = B.side === 'axis' ? 'allies' : 'axis';
  B.memo.set('brink', out);
  if (!B.cfg.deny) return out;
  const goals = aims(B, foes);
  const theirs = (id) => sideOf(s.zones[id].owner) === foes, held = ([ids]) => ids.filter(theirs).length;
  const met = goals.filter((g) => g[1] && held(g) >= g[1]);
  // With two targets met at once, one city can't stop them; with one to spare, neither can one attack.
  if (met.length === 1 && held(met[0]) === met[0][1]) for (const id of met[0][0]) if (theirs(id)) out.retake.add(id);
  for (const g of goals) if (g[1] && held(g) === g[1] - 1) for (const id of g[0]) if (sideOf(s.zones[id].owner) === B.side) out.guard.add(id);
  return out;
}

/** The places the bot holds to the last, if an enemy could walk to them: its capitals, and what would win the other side the game. */
function homes(B) {
  if (B.memo.has('homes')) return B.memo.get('homes');
  const front = frontMap(B), all = new Set([...economies(B.s, B.p).map((e) => economyCapital(B.s, B.p, e)), ...brink(B).guard]);
  const out = [...all].filter((c) => c && front.has(c) && B.s.zones[c].owner === B.p);
  B.memo.set('homes', out);
  return out;
}
/** Are the enemies near land zone zid stronger than our side there? A side that isn't outmatched defends itself by going forward. */
function pressed(B, zid) {
  const key = `pressed|${zid}`;
  if (!B.memo.has(key)) {
    let ours = 0, theirs = 0;
    for (const id of bfs(zid, 5, (n) => isLandZone(n) && !zone(n).impassable).keys()) for (const u of B.s.zones[id].units) {
      if (kindOf(B, u) !== 'land' || u.owner === 'neutral') continue;
      if (allied(B.p, u.owner)) ours += spec(B, u).cost; else if (atWar(B.s, B.p, u.owner)) theirs += spec(B, u).cost;
    }
    B.memo.set(key, theirs > ours);
  }
  return B.memo.get(key);
}
/** The guard key zone zid (weight k) needs: enough for next turn's threat, and for a capital the one after too. */
function guardFor(B, zid, k, not = null) {
  const now = Math.max(B.cfg.reserve * k * threatS(B, zid, not), outposts(B).get(zid) ?? 0);
  return B.cfg.rally && homes(B).includes(zid) && (!B.cfg.forward || pressed(B, zid) || brink(B).guard.has(zid)) ? Math.max(now, B.cfg.rally * loomS(B, zid, not)) : now;
}
/** Is what stands in zid so outmatched that it would only be destroyed? Never true of a capital: that is held to the last. */
const hopeless = (B, zid) => !!B.cfg.yield && !homes(B).includes(zid) && B.cfg.yield * threatS(B, zid) > holdS(B, zid);
/** Land moves from the bot's capital zid to everywhere its units can go in non-combat. */
function homeMap(B, zid) {
  const key = `home|${zid}`;
  if (!B.memo.has(key)) B.memo.set(key, bfs(zid, 12, (n) => isLandZone(n) && !zone(n).impassable && ['own', 'friendly'].includes(landRelation(B.s, B.p, n))));
  return B.memo.get(key);
}
const RALLY_REACH = 4; // moves: an army further off comes too late, and is missed where it was
/** The capital land zone zid's army is called home to, or null. The nearest armies come, until the guard would be enough. */
function rallyTo(B, zid) {
  if (!B.cfg.rally) return null;
  if (!B.memo.has('rally')) {
    const calls = new Map(), s = B.s;
    for (const c of homes(B)) {
      const want = guardFor(B, c, 1), map = homeMap(B, c);
      const coming = s.zones[c].units.filter((u) => u.owner !== 'neutral' && allied(B.p, u.owner));
      if (force(B, coming, 'def').s >= want) continue;
      for (const id of [...map.keys()].filter((id) => id !== c && !calls.has(id) && map.get(id) <= RALLY_REACH).sort((a, b) => map.get(a) - map.get(b))) {
        const army = s.zones[id].units.filter((u) => u.owner === B.p && kindOf(B, u) === 'land' && u.type !== 'aa');
        if (!army.length) continue;
        calls.set(id, c); coming.push(...army);
        if (force(B, coming, 'def').s >= want) break;
      }
    }
    B.memo.set('rally', calls);
  }
  return B.memo.get('rally').get(zid) ?? null;
}
/** Allies' capitals in danger that planes could still save: not lost already, and short of what could come for them. */
function calls(B) {
  if (!B.cfg.aid) return [];
  if (!B.memo.has('calls')) {
    const s = B.s;
    B.memo.set('calls', s.order.filter((q) => q !== B.p && allied(B.p, q)).flatMap((q) => economies(s, q).map((e) => [q, economyCapital(s, q, e)]))
      .filter(([q, c]) => c && s.zones[c].owner === q && B.cfg.yield * threatS(B, c) <= holdS(B, c) && B.cfg.rally * loomS(B, c) > holdS(B, c)).map(([, c]) => c));
  }
  return B.memo.get('calls');
}

/** The places the bot must not lose: its capitals, its factories and the victory cities it holds. */
function keyZones(B) {
  if (B.memo.has('keys')) return B.memo.get('keys');
  const caps = new Set(economies(B.s, B.p).map((e) => economyCapital(B.s, B.p, e)).filter(Boolean));
  const out = new Map();
  for (const id of landIds()) {
    const z = B.s.zones[id];
    if (z.owner !== B.p) continue;
    if (caps.has(id) || brink(B).guard.has(id) || outposts(B).has(id)) out.set(id, 1); else if (z.factory || zone(id).vc) out.set(id, 0.7);
  }
  B.memo.set('keys', out);
  return out;
}
/** How far short of its guard a key zone is: the threat it must match, less what holds it. 0 when it is safe or not key. */
function shortfall(B, zid) {
  const k = keyZones(B).get(zid);
  if (!k || !B.cfg.reserve) return 0;
  return Math.max(0, guardFor(B, zid, k) - holdS(B, zid));
}

/**
 * How many moves each land zone is from the front, over land the bot's units can cross in non-combat: Map<zone, n>.
 * The front is land a rival holds (one step further if the bot isn't at war with it yet). A zone missing from the
 * map has no land route to any front: units there are stranded and wait for a ship.
 */
function frontMap(B) {
  if (B.memo.has('front')) return B.memo.get('front');
  const s = B.s, dist = new Map();
  let frontier = [];
  for (const id of landIds()) {
    const z = s.zones[id];
    if (zone(id).impassable || (B.p === 'china' && !chinaMayEnter(s, id))) continue;
    const enemyNeutral = !z.owner && z.neutral && z.neutral !== 'strict' && z.neutral !== 'dutch' && z.neutral !== B.side && B.R.neutrals;
    const dutch = !z.owner && z.neutral === 'dutch' && B.side === 'axis' && landRelation(s, B.p, id) === 'enemy';
    if (rival(B, z.owner)) { dist.set(id, atWar(s, B.p, z.owner) ? 0 : 1); frontier.push(id); }
    else if (enemyNeutral || dutch) { dist.set(id, 1); frontier.push(id); }
  }
  frontier.sort((a, b) => dist.get(a) - dist.get(b));
  const open = (id) => !zone(id).impassable && ['own', 'friendly'].includes(landRelation(s, B.p, id)) && !(B.p === 'china' && !chinaMayEnter(s, id));
  for (let i = 0; i < frontier.length; i++) {
    const cur = frontier[i], d = dist.get(cur);
    for (const nb of neighbors(cur)) {
      if (!isLandZone(nb) || dist.has(nb) || !open(nb)) continue;
      dist.set(nb, d + 1); frontier.push(nb);
    }
  }
  // A few enemies ashore at home are no front for the whole army: those within two moves see to them.
  const land = B.cfg.steady ? homeland(B) : null;
  if (land) {
    const at = (test, side) => force(B, [...land].flatMap((id) => s.zones[id].units.filter((u) => u.owner !== 'neutral' && test(u.owner) && kindOf(B, u) === 'land')), side).s;
    if (4 * at((o) => rival(B, o), 'att') < at((o) => o === B.p, 'def')) for (const id of land) if (dist.get(id) > 2) dist.delete(id);
  }
  B.memo.set('front', dist);
  return dist;
}

/** The land joined to the bot's capital, where no rival capital can be walked to: its army needs ships. Null otherwise. */
function homeland(B) {
  if (B.memo.has('homeland')) return B.memo.get('homeland');
  const home = capitalZone(B.p), seen = new Set(home ? [home] : []);
  for (const id of seen) for (const nb of neighbors(id)) if (isLandZone(nb) && !zone(nb).impassable) seen.add(nb); // (a Set grows as it is walked)
  const out = home && ![...seen].some((id) => zone(id).capital && sideOf(originalOwner(B.s, id)) !== B.side) ? seen : null;
  B.memo.set('homeland', out);
  return out;
}

/** Does taking land zone id help to win the war? A capital a rival holds; for the Axis, a victory city too. */
const winsWar = (B, id) => rival(B, B.s.zones[id].owner) && !!(zone(id).capital || (B.side === 'axis' && zone(id).vc));

/** How many turns, roughly, each zone is from the nearest place that wins the war. By land one zone a turn, by sea two;
 * further where the garrison is strong, and by cfg.steady for one on an
 * island, which has to be taken in a single landing.
 */
function roadMap(B) {
  if (B.memo.has('road')) return B.memo.get('road');
  const { s } = B, dist = new Map(), queue = [];
  const reach = (id, d) => { if (d < (dist.get(id) ?? 1e9)) { dist.set(id, d); queue.push([d, id]); } };
  for (const id of landIds()) {
    if (winsWar(B, id)) reach(id, Math.sqrt(force(B, foesIn(B, id), 'def').s) / 20 + (bfs(id, 3, isLandZone).size < 6 ? B.cfg.steady : 0));
  }
  while (queue.length) {
    queue.sort((a, b) => b[0] - a[0]);
    const [d, cur] = queue.pop();
    if (d > dist.get(cur)) continue;
    for (const nb of neighbors(cur)) {
      if (zone(nb).impassable || (isLandZone(nb) && !s.zones[nb].owner)) continue;
      reach(nb, d + (isLandZone(cur) && isLandZone(nb) ? 1 : 0.5));
    }
  }
  B.memo.set('road', dist);
  return dist;
}

/**
 * A power that can't walk to the enemy gathers its army at a port: the factory of each of its economies whose sea zone
 * is nearest to somewhere worth landing. { land, sea } per economy, or nothing for an economy with a front of its own.
 */
function ports(B) {
  if (B.memo.has('ports')) return B.memo.get('ports');
  const { s, p } = B, front = frontMap(B), out = new Map();
  B.memo.set('ports', out); // (seaGoals asks for the front only, never for the ports)
  if (!B.cfg.ferry || p === 'china') return out;
  const goals = seaGoals(B, true);
  for (const eco of economies(s, p)) {
    const home = economyCapital(s, p, eco);
    if (!home || front.has(home)) continue;
    let best = null;
    const army = B.cfg.steady ? landIds().filter((id) => !front.has(id)).map((id) => ({ id, n: s.zones[id].units.filter((u) => u.owner === p && kindOf(B, u) === 'land').length })).filter((x) => x.n) : [];
    for (const f of landIds()) {
      const z = s.zones[f];
      if (z.owner !== p || !z.factory || front.has(f) || economyOf(s, p, f) !== eco) continue;
      let walk = 0; // how far the army is from here, on average
      if (B.cfg.steady) {
        const way = bfs(f, 6, isLandZone), near = army.filter((x) => way.has(x.id));
        walk = near.reduce((n, x) => n + x.n * way.get(x.id), 0) / Math.max(1, near.reduce((n, x) => n + x.n, 0));
      }
      for (const sea of neighbors(f)) {
        if (!isSeaZone(sea) || enemyUnits(s, p, sea).length) continue;
        // A port where new ships would be sunk is worth going a long way round to avoid.
        const lost = B.cfg.yard ? sinking(B, sea, [...shipsIn(B, sea), ...Array(2).fill({ type: 'transport' }), ...Array(4).fill({ type: 'destroyer' })]) : 0;
        const d = (B.cfg.steady ? 2 * (roadMap(B).get(sea) ?? 30) + walk : goals.get(sea) ?? 60) - (f === home ? 0.5 : 0) + (lost > 7 ? 12 : 0);
        if (!best || d < best.d) best = { land: f, sea, d };
      }
    }
    if (best) out.set(eco, best);
  }
  return out;
}
/** How many moves each stranded land zone is from the bot's nearest port. */
function portMap(B) {
  if (B.memo.has('portmap')) return B.memo.get('portmap');
  const { s, p } = B, dist = new Map(), queue = [];
  for (const { land } of ports(B).values()) { dist.set(land, 0); queue.push(land); }
  for (let i = 0; i < queue.length; i++) for (const nb of neighbors(queue[i])) {
    if (!isLandZone(nb) || dist.has(nb) || zone(nb).impassable || !['own', 'friendly'].includes(landRelation(s, p, nb))) continue;
    dist.set(nb, dist.get(queue[i]) + 1); queue.push(nb);
  }
  B.memo.set('portmap', dist);
  return dist;
}
/** How far a land zone is from where its units are wanted: the front, or for stranded units the port they sail from. */
const march = (B, zid) => { const f = frontMap(B).get(zid); return f !== undefined ? f : 20 + (portMap(B).get(zid) ?? 9); };

/**
 * How many land moves each zone is from the nearest prize: a capital or victory city a rival holds (a factory of
 * theirs counts from two further off). The front says where the enemy is; this says which way to push.
 */
function prizeMap(B) {
  if (B.memo.has('prize')) return B.memo.get('prize');
  const s = B.s, dist = new Map(), rings = [[], [], []];
  for (const id of landIds()) {
    const z = s.zones[id], info = zone(id);
    if (!rival(B, z.owner) || (B.p === 'china' && !chinaMayEnter(s, id))) continue;
    if (info.vc || info.capital) rings[0].push(id); else if (z.factory) rings[2].push(id);
  }
  let frontier = [];
  for (let d = 0; d < 40 && (frontier.length || d < 3); d++) {
    for (const id of rings[d] ?? []) if (!dist.has(id)) { dist.set(id, d); frontier.push(id); }
    const next = [];
    for (const cur of frontier) for (const nb of neighbors(cur)) {
      if (!isLandZone(nb) || dist.has(nb) || zone(nb).impassable || (!s.zones[nb].owner && s.zones[nb].neutral)) continue;
      dist.set(nb, d + 1); next.push(nb);
    }
    frontier = next;
  }
  B.memo.set('prize', dist);
  return dist;
}

/** What taking land zone zid is worth to the bot, in PUs or thereabouts. */
function landValue(B, zid) {
  const z = B.s.zones[zid], info = zone(zid);
  let v = 1 + (info.value ?? 0) * (z.owner ? 2 : 1);
  if (info.vc) v += 6;
  if (z.factory) v += 6;
  if (z.owner && capitalZone(z.owner) === zid) v += 15 + treasury(B.s, z.owner);
  const orig = originalOwner(B.s, zid);
  if (orig && allied(B.p, orig)) v += 2; // freeing our own
  if (brink(B).retake.has(zid)) v += 100; // or the game is lost
  if (B.cfg.push) v += Math.max(0, 5 - (prizeMap(B).get(zid) ?? 9)); // on the way to somewhere that matters
  return v;
}

// ---------- purchase ----------

// The army a level buys, as shares of the units bought.
const MIXES = {
  even: { infantry: 0.48, artillery: 0.2, tank: 0.16, mech: 0.06, cavalry: 0.04, fighter: 0.1 },
  foot: { infantry: 0.6, artillery: 0.25, tank: 0.08, mech: 0.02, cavalry: 0.03, fighter: 0.05 },
  armour: { infantry: 0.4, artillery: 0.16, tank: 0.26, mech: 0.08, cavalry: 0.04, fighter: 0.1 },
  air: { infantry: 0.44, artillery: 0.18, tank: 0.14, mech: 0.04, cavalry: 0.04, fighter: 0.2 },
};

function doPurchase(B) {
  const { p, cfg } = B;
  if (cfg.repair) {
    for (const id of landIds()) {
      const z = B.s.zones[id];
      if (z.owner !== p || !z.factory?.dmg) continue;
      const have = purse(B.s, p, economyOf(B.s, p, id)).pus;
      if (have >= 1) act(B, { type: 'repair', zone: id, facility: 'factory', amount: Math.min(z.factory.dmg, have) });
    }
  }
  for (const eco of economies(B.s, p)) {
    if (!capitalHeld(B.s, p, eco)) continue;
    const cart = chooseCart(B, eco);
    if (Object.keys(cart).length && !act(B, { type: 'buy', units: cart, ...(eco ? { economy: eco } : {}) })) {
      // refused whole: fall back to what is always allowed
      const n = Math.min(Math.floor(purse(B.s, p, eco).pus / (B.R.units.infantry?.cost ?? 3)), placingRoom(B.s, p, eco));
      if (n > 0 && Number.isFinite(n)) act(B, { type: 'buy', units: { infantry: n }, ...(eco ? { economy: eco } : {}) });
    }
  }
  act(B, { type: 'endPhase' });
}

/** Is there a sea zone beside one of this economy's factories where a new ship would be safe? */
function shipyard(B, eco) {
  return [...placeSpots(B.s, B.p, 'transport', eco).keys()].some((z) => !enemyUnits(B.s, B.p, z).length);
}

function chooseCart(B, eco) {
  const { s, p, R, cfg } = B, money = purse(s, p, eco);
  let budget = money.pus, room = placingRoom(s, p, eco), seaRoom = room;
  const cart = {};
  const can = (t) => !!R.units[t] && (p !== 'china' || chinaCanBuy(s, R).includes(t)) && (!R.units[t].buyers || R.units[t].buyers.includes(p));
  const price = (t) => R.units[t]?.cost ?? R.facilities[t]?.cost ?? 1e9;
  const buy = (t, n = 1) => {
    n = Math.min(n, Math.floor(budget / price(t)), R.units[t] ? room : 1);
    if (n <= 0) return 0;
    cart[t] = (cart[t] || 0) + n; budget -= n * price(t);
    if (R.units[t]) { room -= n; if (R.units[t].kind === 'sea') seaRoom -= n; }
    return n;
  };
  const landTypes = ['infantry', 'artillery', 'tank', 'mech', 'cavalry'].filter(can);
  if (!landTypes.length || room <= 0) return cart;

  if (!cfg.trials) { // Easy: mostly infantry, with whatever else comes up
    const pool = ['infantry', 'infantry', 'infantry', 'infantry', 'artillery', 'artillery', 'tank', 'tank', 'mech', 'fighter'].filter(can);
    for (let i = 0; i < 60 && room > 0 && budget >= price('infantry'); i++) {
      const t = pool[Math.floor(B.rand() * pool.length)];
      if (!buy(t)) buy('infantry');
    }
    return cart;
  }

  const home = economyCapital(s, p, eco), front = frontMap(B);
  // 1. Hold what must be held: infantry for a capital or factory that is short of its guard.
  let need = 0;
  for (const [id, k] of keyZones(B)) {
    if (!s.zones[id].factory || economyOf(s, p, id) !== eco || !s.turnInfo.heldAtStart.includes(id)) continue;
    if (hopeless(B, id)) continue; // its garrison is leaving
    const want = guardFor(B, id, k);
    const f = force(B, s.zones[id].units.filter((u) => u.owner !== 'neutral' && allied(p, u.owner)), 'def');
    let n = 0;
    while ((f.pips + 2 * n) * (f.hp + n) < want && n < 30) n++;
    need = Math.max(need, n);
  }
  if (need) {
    // Where the factories' room runs out before the money does, each place goes to the best defender it can pay for.
    if (cfg.dear) for (const t of ['fighter', 'tank'].filter(can)) while (need > 0 && room > 0 && (budget - price(t)) >= (room - 1) * price('infantry') && buy(t)) need -= R.units[t].def / 2;
    if (need > 0) buy('infantry', Math.ceil(need));
  }

  // 2. A power whose capital has no land route to the enemy needs ships to carry its army, and no more army than they can carry.
  const stranded = home && !front.has(home), port = ports(B).get(eco);
  let lift = null, beached = false;
  if (cfg.ferry && stranded && port && can('transport') && shipyard(B, eco)) {
    const waiting = landIds().filter((id) => s.zones[id].owner === p && !front.has(id) && economyOf(s, p, id) === eco)
      .reduce((n, id) => n + s.zones[id].units.filter((u) => u.owner === p && R.units[u.type].kind === 'land' && u.type !== 'aa').length, 0);
    const near = [...bfs(port.sea, 5, isSeaZone).keys()];
    const ships = near.reduce((n, id) => n + s.zones[id].units.filter((u) => u.owner === p && u.type === 'transport' && !(cfg.empties && s.zones[id].units.some((c) => c.on === u.id))).length, 0);
    lift = { waiting: waiting + need, ships };
    const most = Math.max(cfg.escorts ? 3 : 2, cfg.fleet ? Math.floor(budget / 20) : 0); // more for a rich power
    let want = Math.max(0, Math.min(most, Math.ceil(waiting / 2) + 1 - ships)), bought = 0;
    if (cfg.yard && can('destroyer')) { // only as many as it can keep afloat, with the warships that takes
      const fleet = shipsIn(B, port.sea), n = (type, k) => Array(k).fill({ type });
      const yard = neighbors(port.sea).filter((f) => isLandZone(f) && s.zones[f].owner === p && s.zones[f].factory && s.turnInfo.heldAtStart.includes(f)).reduce((k, f) => k + factoryOutput(s, f), 0);
      let guard = 0;
      for (want = Math.min(want, yard); want > 0; want--) {
        const most = Math.min(8, Math.floor((budget - want * price('transport') - 2 * price('infantry')) / price('destroyer')), seaRoom - want, yard - want);
        for (guard = 0; guard <= most && sinking(B, port.sea, [...fleet, ...n('transport', want), ...n('destroyer', guard)]) > 7 / cfg.yard; guard++);
        if (guard <= most) break;
      }
      if (want > 0 && guard > 0) buy('destroyer', guard);
      beached = !want && waiting > 2 * ships;
    }
    // Keep enough back to fill the new ships.
    for (let i = 0; i < want && budget >= price('transport') + 2 * price('infantry') && seaRoom > 2; i++) bought += buy('transport');
    lift.ships += bought;
    if (cfg.escorts && can('destroyer') && (bought || ships)) { // Hard: something to guard them, if the enemy could reach the port
      const fleet = s.zones[port.sea].units.filter((u) => u.owner !== 'neutral' && allied(p, u.owner));
      const guard = force(B, fleet, 'def').s, warships = fleet.filter((u) => R.units[u.type].kind === 'sea' && u.type !== 'transport').length;
      if (!cfg.yard && threatS(B, port.sea) > guard && warships < ships + bought && budget >= price('destroyer') + 2 * price('infantry')) buy('destroyer');
    }
  }

  // 3. Hard: a factory nearer the fighting, for a power that has to ship everything it builds.
  if (cfg.factories && stranded && R.facilities.minor && s.round >= 2 && budget >= price('minor') + 9) {
    const built = landIds().filter((id) => s.zones[id].owner === p && s.zones[id].factory && front.has(id)).length;
    const site = [...placeSpots(s, p, 'minor', eco).keys()].some((id) => front.has(id) && front.get(id) <= 3 && threatS(B, id) <= 1.5 * holdS(B, id) + 4);
    if (site && built < 2) buy('minor');
  }

  // 4. The rest on the army, in a fixed mix.
  const mix = MIXES[cfg.mix] ?? MIXES.even;
  const types = Object.keys(mix).filter(can), got = Object.fromEntries(types.map((t) => [t, cart[t] || 0]));
  const isLand = (t) => R.units[t].kind === 'land';
  let army = 0;
  for (let i = 0; i < 80 && room > 0; i++) {
    const total = types.reduce((n, t) => n + got[t], 0) + 1;
    // With more troops waiting than ships to take them, the money goes on planes, or is kept for next turn's ships.
    const full = lift && lift.waiting + army >= 2 * lift.ships + 6;
    const pick = types.filter((t) => price(t) <= budget && (t !== 'fighter' || total > 5 || full) && !(full && isLand(t)))
      .sort((a, b) => (got[a] / total - mix[a]) - (got[b] / total - mix[b]))[0];
    if (!pick || !buy(pick)) break;
    got[pick]++;
    if (isLand(pick)) army++;
    if (full && !beached && got.fighter >= (cfg.fleet ? Math.max(2, Math.floor(money.pus / 40)) : 2)) break;
  }
  return cart;
}

// ---------- politics ----------

/** Does the bot want war with power t, now that it may declare it? */
function wantsWar(B, t) {
  const { s, p } = B, round = s.round;
  if (!B.cfg.trials) return true; // Easy declares as soon as it may
  const hard = !!B.cfg.earlyWar;
  switch (p) {
    case 'germany': case 'italy': {
      if (t === 'ussr') {
        if (p === 'italy') return atWar(s, 'germany', 'ussr');
        return round >= 3 || (hard && round >= 2 && borderEdge(B, 'ussr') >= 1.2);
      }
      if (t === 'usa') return atWar(s, 'japan', 'usa') || round >= 4;
      return t !== 'china';
    }
    case 'japan':
      if (t === 'uk' || t === 'anzac') return round >= (hard ? 2 : 3) || atWar(s, 'japan', 'usa');
      if (t === 'usa') return atWar(s, 'japan', 'uk') && round >= 3;
      if (t === 'france') return atWar(s, 'japan', 'uk');
      return false; // leaves the Soviet Union alone
    case 'ussr': return t !== 'japan';
    case 'uk': case 'anzac': case 'france':
      return t !== 'japan' || round >= 3 || atWar(s, 'japan', 'usa') || atWar(s, 'japan', 'uk');
    default: return true; // the United States and China, whenever they may
  }
}
// The bot's strength beside power t's land, over t's strength beside the bot's.
function borderEdge(B, t) {
  const s = B.s, near = (a, b) => landIds().filter((id) => s.zones[id].owner === a && neighbors(id).some((n) => isLandZone(n) && s.zones[n].owner === b));
  const mine = near(B.p, t).flatMap((id) => s.zones[id].units.filter((u) => u.owner === B.p));
  const theirs = near(t, B.p).flatMap((id) => s.zones[id].units.filter((u) => u.owner === t));
  return force(B, mine, 'att').s / Math.max(1, force(B, theirs, 'def').s);
}
function declareWars(B) {
  if (!B.R.politics) return;
  for (const t of B.s.order ?? []) {
    if (sideOf(t) === B.side || atWar(B.s, B.p, t) || canDeclareWar(B.s, B.p, t)) continue;
    if (wantsWar(B, t)) act(B, { type: 'declareWar', target: t });
  }
}

// ---------- combat move ----------

function doCombat(B) {
  declareWars(B);
  if (!atPeace(B)) {
    const plan = { taken: new Set(), targets: new Set() };
    if (B.cfg.assault) assaults(B, plan);
    if (B.cfg.navy) seaAttacks(B, plan);
    landAttacks(B, plan);
    if (B.cfg.amph) landings(B, plan);
    if (B.cfg.raids) bombingRaids(B, plan);
    seaChoices(B);
  }
  endCombat(B);
}

/** Move a set of units to one place, grouped by where they stand. Returns the ids that went. */
function sendAll(B, ids, to, extra = {}) {
  const from = new Map();
  for (const id of ids) { const z = whereIs(B, id); if (z && z !== to) from.set(z, [...(from.get(z) ?? []), id]); }
  const went = [];
  for (const group of from.values()) {
    if (act(B, { type: 'move', units: group, to, ...extra })) { went.push(...group); continue; }
    if (group.length > 1) for (const id of group) if (act(B, { type: 'move', units: [id], to, ...extra })) went.push(id);
  }
  return went;
}

/** May the unit leave zone zid for an attack: the guard of a key zone stays, and a border keeps one unit. */
function spare(B, zid, u, plan, target) {
  if (!B.cfg.reserve || !isLandZone(zid)) return true;
  const k = keyZones(B).get(zid);
  if (k) {
    const not = new Set([...plan.targets, target]);
    const gone = new Set([...plan.taken, u.id]);
    if (holdS(B, zid, gone) < guardFor(B, zid, k, not)) return false;
  }
  if (B.cfg.blockers && kindOf(B, u) === 'land' && (zone(zid).value ?? 0) > 0) {
    const left = B.s.zones[zid].units.filter((x) => x.owner === B.p && kindOf(B, x) === 'land' && !plan.taken.has(x.id) && x.id !== u.id);
    const others = neighbors(zid).some((n) => n !== target && isLandZone(n) && !plan.targets.has(n) && foesIn(B, n).some((x) => x.owner !== 'neutral'));
    if (!left.length && others) return false; // someone else could walk in behind us
  }
  return true;
}

// ---------- decks ----------

const NO_DECKS = new Set();
/** Is there land in reach for plane u, at zone z with `left` moves? Otherwise it needs a carrier. */
function landInReach(B, u, z, left) {
  const key = `land|${z}|${left}`;
  if (!B.dc.has(key)) B.dc.set(key, landingInReach(B.s, B.p, u, z, left, NO_DECKS));
  return B.dc.get(key);
}
function seasInReach(B, z, left) {
  const key = `seas|${z}|${left}`;
  if (!B.dc.has(key)) B.dc.set(key, new Set([...flight(B.s, B.p, z, left)].filter(isSeaZone)));
  return B.dc.get(key);
}
/** The bot's planes in the air that only a carrier can bring home: [{ id, z, left }]. */
function needDecks(B) {
  if (!B.dc.has('needDecks')) {
    const out = [];
    for (const z in B.s.zones) for (const u of mineIn(B, z)) {
      if (kindOf(B, u) !== 'air' || !u.spent || u.on) continue;
      const left = movesLeft(B.s, u, z);
      if (!landInReach(B, u, z, left)) out.push({ id: u.id, z, left });
    }
    B.dc.set('needDecks', out);
  }
  return B.dc.get('needDecks');
}

/**
 * Carriers to meet `planes` ([{ id, z, left }]), each with room for so many and in one place only: where each one sails
 * and whom it takes, [{ id, from, to, planes }], and how many planes are left without one. `going`: ships about to leave
 * for an attack, id -> zone; `flying`: planes about to leave their deck; `busy`: zones where a fleet is about to fight.
 */
function meet(B, planes, { going = new Map(), flying = new Set(), busy = new Set() } = {}) {
  const { s, p } = B, ships = [], sails = [];
  for (const from in s.zones) for (const c of s.zones[from].units) {
    if (c.type !== 'carrier' || !shares(s, p, c.owner, from)) continue;
    const room = carrierRoom(s, from, c) + (c.dmg ? 0 : s.zones[from].units.filter((x) => x.on === c.id && flying.has(x.id)).length);
    if (room <= 0) continue;
    const at = going.get(c.id), stays = c.owner !== p || c.cm || c.fought || busy.has(from) || enemyUnits(s, p, from).length;
    ships.push({ c, from, room, zones: at ? [at] : stays ? [from] : [from, ...[...dests(B, c, from, 'noncombat').keys()].filter((z) => isSeaZone(z) && !hostileSea(B, z))] });
  }
  let todo = [...planes];
  while (todo.length) {
    let best = null;
    for (const ship of ships) for (const to of ship.zones) {
      const can = todo.filter((x) => seasInReach(B, x.z, x.left).has(to)), n = Math.min(can.length, ship.room) - (to === ship.from ? 0 : 0.5);
      if (can.length && n > (best?.n ?? 0)) best = { ship, to, can, n };
    }
    if (!best) break;
    // the planes with the fewest places to go come first
    const took = best.can.sort((a, b) => seasInReach(B, a.z, a.left).size - seasInReach(B, b.z, b.left).size).slice(0, best.ship.room);
    sails.push({ id: best.ship.c.id, from: best.ship.from, to: best.to, planes: took });
    ships.splice(ships.indexOf(best.ship), 1);
    todo = todo.filter((x) => !took.includes(x));
  }
  return { sails, short: todo.length };
}

/** Can everything in the air come home if `picks` ([{ u, k, left }]) go to T as well? */
function comeHome(B, plan, picks, T) {
  const air = picks.filter((c) => c.k === 'air' && !landInReach(B, c.u, T, c.left)).map((c) => ({ id: c.u.id, z: T, left: c.left }));
  const going = new Map(picks.filter((c) => c.u.type === 'carrier').map((c) => [c.u.id, T]));
  if (!air.length && !going.size) return true;
  const all = [...needDecks(B), ...air];
  return !all.length || !meet(B, all, { going, flying: new Set(picks.map((c) => c.u.id)), busy: plan.targets }).short;
}

/** Carriers sail out to the planes that can't reach land, and those planes come down on them. */
function fetchPlanes(B) {
  for (const { id, from, to, planes } of meet(B, needDecks(B)).sails) {
    const aboard = mineIn(B, from).filter((u) => u.on === id).map((u) => u.id); // these sail with it, or they'd be left in the air
    if (to !== from && !act(B, { type: 'move', units: [id, ...aboard], to })) continue;
    for (const x of planes) if (x.z !== to) act(B, { type: 'move', units: [x.id], to });
  }
}

/** Land zones the bot may attack this turn: enemy land, and neutrals that already lean to the other side. */
function attackable(B, zid) {
  const rel = landRelation(B.s, B.p, zid);
  if (rel === 'enemy') return true;
  const n = B.s.zones[zid].neutral;
  return rel === 'neutral' && !!B.cfg.trials && n !== 'strict' && n !== 'dutch' && n !== B.side; // never a strict neutral: it turns them all
}

function landAttacks(B, plan) {
  const { s, p, cfg } = B, decks = deckZones(s, p);
  // Who can reach what.
  const reach = new Map();
  for (const zid in s.zones) {
    for (const u of s.zones[zid].units) {
      if (u.owner !== p || u.on || u.type === 'aa' || plan.taken.has(u.id)) continue;
      const k = kindOf(B, u);
      if (k === 'sea' || (k === 'air' && (!cfg.trials || trapped(s, zid, u)))) continue; // Easy keeps its planes home
      for (const [to, path] of dests(B, u, zid, 'combat')) {
        if (!isLandZone(to) || !attackable(B, to)) continue;
        const left = movesLeft(s, u, zid) - (path.length - 1);
        if (k === 'air' && !landingInReach(s, p, u, to, left, decks)) continue;
        if (!reach.has(to)) reach.set(to, []);
        reach.get(to).push({ u, zid, k, left, far: path.length - 1 });
      }
    }
  }
  const order = [...reach.keys()].sort((a, b) => landValue(B, b) - landValue(B, a)), won = [];
  for (const T of order) {
    const def = foesIn(B, T), V = landValue(B, T), must = brink(B).retake.has(T), bar = must ? cfg.deny : cfg.winAt;
    const fighters = def.filter((u) => u.type !== 'aa');
    const rank = (c) => (c.k === 'air' ? 100 + spec(B, c.u).cost : spec(B, c.u).cost + c.far);
    const cands = reach.get(T).filter((c) => !plan.taken.has(c.u.id) && whereIs(B, c.u.id) === c.zid).sort((a, b) => rank(a) - rank(b));
    const pick = [];
    const add = (c) => {
      if (!must && !spare(B, c.zid, c.u, { taken: new Set([...plan.taken, ...pick.map((x) => x.u.id)]), targets: plan.targets }, T)) return false;
      if (c.k === 'air' && !comeHome(B, plan, [...pick, c], T)) return false;
      pick.push(c);
      return true;
    };
    let r = null;
    if (!fighters.length) {
      // Nobody to fight: one unit walks in.
      const one = cands.find((c) => c.k === 'land' && add(c));
      if (!one) continue;
      r = { win: 1, attLoss: 0, defLoss: 0, left: 1 };
    } else {
      const want = force(B, def, 'def').s;
      let i = 0;
      const grow = (n) => { let g = 0; while (i < cands.length && g < n) if (add(cands[i++])) g++; return g; };
      while (i < cands.length && force(B, pick.map((c) => c.u), 'att').s < want) grow(1);
      for (let tries = 0; tries < (must ? 40 : 8); tries++) {
        if (!pick.some((c) => c.k === 'land')) break;
        r = odds(B, pick.map((c) => c.u), def, 'land');
        if (r.win >= cfg.winAt + 0.12 || !grow(2)) break;
      }
      if (!r || !pick.some((c) => c.k === 'land')) continue;
      if (r.win < Math.max(bar, 0.01)) continue;
      let ev = r.win * V + r.defLoss - r.attLoss;
      if (cfg.trials && ev <= 0 && !must) continue;
    }
    // Send them; if too few get there, call it off.
    const m = mark(B), ids = pick.map((c) => c.u.id);
    const went = sendAll(B, ids, T);
    const there = mineIn(B, T).filter((u) => went.includes(u.id));
    const ok = there.some((u) => canCapture(B.s, u)) && (went.length === ids.length || odds(B, there, foesIn(B, T), 'land').win >= bar);
    if (!ok) { rollback(B, m); continue; }
    for (const id of went) plan.taken.add(id);
    plan.targets.add(T);
    won.push(T);
  }
  // Overwhelm: units beside a battle with nothing else to do join it, so it is won with fewer losses and the army moves up together.
  if (cfg.pile) for (const T of won) {
    if (!foesIn(B, T).some((u) => u.type !== 'aa')) continue;
    const more = (reach.get(T) ?? []).filter((c) => c.k === 'land' && c.far === 1 && !plan.taken.has(c.u.id) && whereIs(B, c.u.id) === c.zid
      && !neighbors(c.zid).some((n) => isLandZone(n) && !plan.targets.has(n) && foesIn(B, n).some((x) => x.owner !== 'neutral')));
    const ids = [];
    for (const c of more) if (spare(B, c.zid, c.u, { taken: new Set([...plan.taken, ...ids]), targets: plan.targets }, T)) ids.push(c.u.id);
    for (const id of sendAll(B, ids, T)) plan.taken.add(id);
  }
}

/** Attack enemy ships where the odds are good enough for this level. */
function seaAttacks(B, plan) {
  const { s, p, cfg } = B, decks = deckZones(s, p);
  const reach = new Map();
  for (const zid in s.zones) {
    for (const u of s.zones[zid].units) {
      if (u.owner !== p || u.on && kindOf(B, u) === 'land') continue;
      const k = kindOf(B, u), st = spec(B, u);
      if (k === 'land' || !(st.att > 0) || u.type === 'transport' || (k === 'air' && trapped(s, zid, u))) continue;
      for (const [to, path] of dests(B, u, zid, 'combat')) {
        if (!isSeaZone(to) || !enemyUnits(s, p, to).length) continue;
        const left = movesLeft(s, u, zid) - (path.length - 1);
        if (k === 'air' && !landingInReach(s, p, u, to, left, decks)) continue;
        if (!reach.has(to)) reach.set(to, []);
        reach.get(to).push({ u, zid, k, left });
      }
    }
  }
  const worth = (z) => cost(B, enemyUnits(s, p, z));
  for (const T of [...reach.keys()].sort((a, b) => worth(b) - worth(a))) {
    let def = enemyUnits(B.s, p, T).filter((u) => kindOf(B, u) !== 'land');
    if (cfg.escorts) def = [...def, ...scramblers(B.s, p, T).flatMap((b) => b.planes.slice(0, 3))];
    const here = mineIn(B, T).filter((u) => kindOf(B, u) !== 'land' && spec(B, u).att > 0);
    const eff = (c) => -spec(B, c.u).att / spec(B, c.u).cost;
    const cands = reach.get(T).filter((c) => !plan.taken.has(c.u.id) && whereIs(B, c.u.id) === c.zid).sort((a, b) => eff(a) - eff(b));
    const pick = [];
    let r = null, i = 0;
    const take = () => { const c = cands[i++]; if ((c.k !== 'air' && c.u.type !== 'carrier') || comeHome(B, plan, [...pick, c], T)) pick.push(c); };
    for (let tries = 0; tries < 8 && (i < cands.length || !r); tries++) {
      while (i < cands.length && force(B, [...here, ...pick.map((c) => c.u)], 'att').s < force(B, def, 'def').s * (1 + tries)) take();
      if (!pick.length) break;
      // Planes can't hit submarines without a destroyer: a force of planes alone leaves them be.
      const dd = [...here, ...pick.map((c) => c.u)].some((u) => u.type === 'destroyer') || B.R.airHitsSubs;
      const allAir = [...here, ...pick.map((c) => c.u)].every((u) => kindOf(B, u) === 'air');
      const foes = allAir && !dd ? def.filter((u) => u.type !== 'submarine') : def;
      if (!foes.length) { r = null; break; }
      r = simulate(B, [...here, ...pick.map((c) => c.u)], foes, 'sea');
      if (r.win >= cfg.navy + 0.08 || i >= cands.length) break;
      take();
    }
    if (!r || r.win < cfg.navy || r.defLoss < r.attLoss) continue;
    const m = mark(B), ids = pick.map((c) => c.u.id);
    const went = sendAll(B, ids, T);
    if (went.length < ids.length && simulate(B, mineIn(B, T).filter((u) => kindOf(B, u) !== 'land'), def, 'sea').win < cfg.navy) { rollback(B, m); continue; }
    for (const id of went) plan.taken.add(id);
    plan.targets.add(T);
  }
}

// What a transport can still take aboard, given what it carries: the types of the units to load, heavier first.
function fill(B, aboard, pool) {
  const types = aboard.map((u) => u.type), out = [];
  for (const heavy of [true, false]) for (const u of pool) {
    if (out.includes(u) || (u.type !== 'infantry') !== heavy) continue;
    if (transportFits([...types, u.type])) { types.push(u.type); out.push(u); }
  }
  return out;
}

/** The bot's transports in sea zone Z that can still sail, what they carry, and what they could pick up from the shore. */
function convoy(B, Z, phase, plan = null) {
  const { s, p } = B, here = s.zones[Z].units;
  const used = (t) => !!(t.unloadTo || (phase === 'noncombat' && (t.cm || t.fought || t.cmCargo || t.retreated)) || (phase === 'combat' && t.cm));
  const ships = here.filter((t) => t.owner === p && t.type === 'transport' && !used(t));
  if (!ships.length) return null;
  const front = frontMap(B);
  const cargo = here.filter((u) => u.owner === p && u.on && ships.some((t) => t.id === u.on));
  const shore = hostileSea(B, Z) ? [] : neighbors(Z).filter((n) => isLandZone(n) && ['own', 'friendly'].includes(landRelation(s, p, n)));
  // Only troops with nowhere to walk to: the rest have a front of their own.
  const pool = shore.flatMap((L) => {
    if (front.has(L) && front.get(L) < 4) return [];
    const gone = { taken: new Set(plan?.taken), targets: plan?.targets ?? new Set() }, out = [];
    const men = s.zones[L].units.filter((u) => u.owner === p && kindOf(B, u) === 'land' && u.type !== 'aa' && !u.spent && !u.cm && !gone.taken.has(u.id));
    if (B.cfg.watch) men.sort((a, b) => spec(B, b).cost - spec(B, a).cost); // the infantry is what stays
    for (const u of men) if (spare(B, L, u, gone, null)) { out.push(u); if (B.cfg.watch) gone.taken.add(u.id); }
    return out;
  });
  const load = [];
  for (const t of ships) {
    const mine = cargo.filter((u) => u.on === t.id), others = here.filter((u) => u.on === t.id && u.owner !== p);
    const more = fill(B, [...mine, ...others], pool.filter((u) => !load.includes(u)));
    load.push(...more);
  }
  return { ships, cargo, load, warships: here.filter((u) => u.owner === p && kindOf(B, u) === 'sea' && u.type !== 'transport' && !u.cm && !u.fought) };
}

/** Put the convoy's chosen troops aboard, sail it (with its escort) to Z2. Returns the ids of the land units aboard. */
function embark(B, Z, c, Z2, phase) {
  for (const u of c.load) act(B, { type: 'move', units: [u.id], to: Z });
  const aboard = B.s.zones[Z].units.filter((u) => u.owner === B.p && u.on && c.ships.some((t) => t.id === u.on)).map((u) => u.id);
  if (Z2 !== Z) {
    const loaded = c.ships.filter((t) => B.s.zones[Z].units.some((u) => u.on === t.id)).map((t) => t.id);
    if (!loaded.length || !act(B, { type: 'move', units: loaded, to: Z2 })) return [];
    // The escort sails with it, carriers with their planes (which would otherwise be left in the air).
    if (B.cfg.ferry) for (const w of c.warships) {
      const planes = w.type === 'carrier' && phase === 'noncombat' ? B.s.zones[Z].units.filter((u) => u.on === w.id && u.owner === B.p).map((u) => u.id) : [];
      if (w.type === 'carrier' && phase === 'combat') continue;
      act(B, { type: 'move', units: [w.id, ...planes], to: Z2 });
    }
  }
  return aboard.filter((id) => whereIs(B, id) === Z2);
}

/** One attack on a place that wins the war, with every fleet, army and plane that can reach it. */
function assaults(B, plan) {
  const { p, cfg } = B;
  for (const T of landIds().filter((id) => winsWar(B, id)).sort((a, b) => landValue(B, b) - landValue(B, a))) {
    if (landRelation(B.s, p, T) !== 'enemy') continue;
    const def = foesIn(B, T), taken = new Set(plan.taken), shore = neighbors(T).filter(isSeaZone), ferries = [], men = [], wing = [];
    if (!def.some((u) => u.type !== 'aa')) continue; // nobody to fight: an ordinary attack will do
    if (cfg.amph && shore.length && !unloadBlock(B.s, p, T, 'combat')) for (const Z of seaIds()) {
      const c = convoy(B, Z, 'combat', { taken, targets: plan.targets });
      if (!c || !(c.cargo.length + c.load.length)) continue;
      const Z2 = [Z, ...dests(B, c.ships[0], Z, 'combat').keys()].find((z) => shore.includes(z) && canLandFrom(B, z, c.warships) && !risesAgainst(B, z, c.warships));
      if (!Z2) continue;
      ferries.push({ Z, Z2, ships: [...c.ships, ...c.warships] });
      for (const u of [...c.cargo, ...c.load]) { taken.add(u.id); men.push(u); }
    }
    const s = B.s, decks = deckZones(s, p), march = [];
    for (const [zid, d] of bfs(T, 6, () => true)) for (const u of d ? s.zones[zid].units : []) {
      if (u.owner !== p || u.on || u.cm || u.type === 'aa' || taken.has(u.id) || kindOf(B, u) === 'sea' || (kindOf(B, u) === 'land' && d > 3)) continue;
      const path = dests(B, u, zid, 'combat').get(T), left = path ? movesLeft(s, u, zid) - (path.length - 1) : 0;
      if (!path) continue;
      if (kindOf(B, u) === 'air') { if (!trapped(s, zid, u) && landingInReach(s, p, u, T, left, decks)) wing.push({ u, zid, k: 'air', left }); }
      else if (spare(B, zid, u, { taken, targets: plan.targets }, T)) { taken.add(u.id); march.push(u); men.push(u); }
    }
    if (!men.length) continue;
    if (force(B, [...men, ...wing.map((c) => c.u)], 'att').s < 0.7 * force(B, def, 'def').s) continue; // not worth a closer look
    let r = odds(B, men, def, 'land');
    const cover = [];
    wing.sort((a, b) => spec(B, a.u).cost - spec(B, b.u).cost);
    for (let i = 0; i < wing.length && r.win < 0.9;) {
      const n = cover.length;
      while (i < wing.length && cover.length < n + 3) { const c = wing[i++]; if (comeHome(B, plan, [...cover, c], T)) cover.push(c); }
      if (cover.length > n) r = odds(B, [...men, ...cover.map((c) => c.u)], def, 'land');
    }
    const lost = cfg.shore ? cfg.shore * ferries.reduce((n, f) => n + sinking(B, f.Z2, f.ships), 0) : 0;
    if (r.win < cfg.assault || r.win * landValue(B, T) + r.defLoss - r.attLoss - lost <= 0) continue;
    const m = mark(B), sent = new Set(), went = [];
    for (const f of ferries) {
      const c = convoy(B, f.Z, 'combat', { taken: new Set([...plan.taken, ...sent]), targets: plan.targets });
      const aboard = c ? embark(B, f.Z, c, f.Z2, 'combat') : [];
      for (const id of aboard.length ? sendAll(B, aboard, T) : []) { sent.add(id); went.push(id); }
    }
    went.push(...sendAll(B, march.map((u) => u.id), T), ...sendAll(B, cover.map((c) => c.u.id), T));
    const there = [...mineIn(B, T), ...shore.flatMap((z) => B.s.zones[z].units.filter((u) => u.owner === p && u.pend === T))].filter((u) => went.includes(u.id));
    if (!there.length || (there.length < men.length + cover.length && odds(B, there, foesIn(B, T), 'land').win < cfg.assault)) { rollback(B, m); continue; }
    for (const id of went) plan.taken.add(id);
    for (const z of shore) for (const u of B.s.zones[z].units) if (u.owner === p && u.cm) plan.taken.add(u.id);
    plan.targets.add(T);
  }
}

/** May a landing go in from sea zone z, with these warships beside the transports? */
function canLandFrom(B, z, warships) {
  const foes = enemyUnits(B.s, B.p, z);
  if (!foes.length) return true;
  if (!B.cfg.brush) return false;
  const armed = warships.filter((u) => u.type !== 'carrier' && spec(B, u).att > 0); // carriers stay out of combat moves
  if (!foes.some((u) => blocksSea(B.s, u))) return armed.length > 0 || !foes.some((u) => u.type === 'submarine'); // they can be ignored
  return armed.length > 0 && simulate(B, armed, foes.filter((u) => kindOf(B, u) !== 'land'), 'sea').win >= B.cfg.brush;
}

/** Would planes rise from an air base against ships that land troops from sea zone z, and beat these warships? */
function risesAgainst(B, z, warships) {
  const air = scramblers(B.s, B.p, z).flatMap((b) => b.planes.slice(0, 3));
  return air.length > 0 && (!B.cfg.escorts || !warships.length || simulate(B, warships, air, 'sea').win < 0.6);
}

/** The bot's planes that could still join an attack this turn and come home, by where they could go: zone -> [{ u, zid, k, left }]. */
function planesInReach(B, plan) {
  const { s, p } = B, decks = deckZones(s, p), reach = new Map();
  for (const zid in s.zones) for (const u of s.zones[zid].units) {
    if (u.owner !== p || kindOf(B, u) !== 'air' || u.cm || plan.taken.has(u.id) || trapped(s, zid, u)) continue;
    for (const [to, path] of dests(B, u, zid, 'combat')) {
      if (!isLandZone(to) || landRelation(s, p, to) !== 'enemy') continue;
      const left = movesLeft(s, u, zid) - (path.length - 1);
      if (!landingInReach(s, p, u, to, left, decks)) continue;
      if (!reach.has(to)) reach.set(to, []);
      reach.get(to).push({ u, zid, k: 'air', left });
    }
  }
  for (const list of reach.values()) list.sort((a, b) => spec(B, a.u).cost - spec(B, b.u).cost);
  return reach;
}

/** Landings from the sea: each convoy looks for the best enemy shore it can reach and take. */
function landings(B, plan) {
  const { p, cfg } = B;
  let planes = null;
  for (const Z of seaIds()) {
    const c = convoy(B, Z, 'combat', plan);
    if (!c || !(c.cargo.length + c.load.length)) continue;
    const force0 = [...c.cargo, ...c.load];
    const seas = [Z, ...dests(B, c.ships[0], Z, 'combat').keys()].filter((z) => isSeaZone(z) && canLandFrom(B, z, c.warships));
    let best = null;
    for (const Z2 of seas) {
      if (risesAgainst(B, Z2, c.warships)) continue; // only with an escort that beats them
      for (const T of neighbors(Z2)) {
        if (!isLandZone(T) || landRelation(B.s, p, T) !== 'enemy' || unloadBlock(B.s, p, T, 'combat')) continue;
        const def = foesIn(B, T), with_ = [...force0, ...mineIn(B, T).filter((u) => u.cm)], cover = [];
        let r = def.some((u) => u.type !== 'aa') ? odds(B, with_, def, 'land') : { win: 1, attLoss: 0, defLoss: 0, left: 1 };
        if (cfg.cover && r.win < cfg.winAt + 0.12) { // not sure of it alone: planes come too, as many as it takes
          planes ??= planesInReach(B, plan);
          const wing = (planes.get(T) ?? []).filter((c) => !plan.taken.has(c.u.id));
          for (let i = 0; i < wing.length && r.win < cfg.winAt + 0.12;) {
            const n = cover.length;
            while (i < wing.length && cover.length < n + 2) { const c = wing[i++]; if (comeHome(B, plan, [...cover, c], T)) cover.push(c); }
            if (cover.length > n) r = odds(B, [...with_, ...cover.map((c) => c.u)], def, 'land');
          }
        }
        if (r.win < (brink(B).retake.has(T) ? cfg.deny : cfg.winAt + 0.05)) continue;
        const V = landValue(B, T);
        let ev = r.win * V + r.defLoss - r.attLoss;
        if (cfg.shore) ev -= cfg.shore * sinking(B, Z2, [...c.ships, ...(Z2 === Z || cfg.ferry ? c.warships : []), ...(Z2 === Z ? [] : shipsIn(B, Z2))]); // the ships stay behind
        if (ev > (best?.ev ?? 0)) best = { Z2, T, ev, n: force0.length, cover: cover.map((c) => c.u.id) };
      }
    }
    if (!best) continue;
    const m = mark(B);
    const aboard = embark(B, Z, c, best.Z2, 'combat');
    const went = aboard.length ? sendAll(B, aboard, best.T) : [];
    if (went.length && best.cover.length) went.push(...sendAll(B, best.cover, best.T));
    const ashore = [...mineIn(B, best.T), ...B.s.zones[best.Z2].units.filter((u) => u.owner === p && u.pend === best.T)].filter((u) => went.includes(u.id));
    if (!ashore.length || (ashore.length < best.n + best.cover.length && odds(B, [...ashore, ...mineIn(B, best.T).filter((u) => u.cm && !went.includes(u.id))], foesIn(B, best.T), 'land').win < (brink(B).retake.has(best.T) ? cfg.deny : cfg.winAt))) {
      rollback(B, m); continue;
    }
    for (const id of went) plan.taken.add(id);
    for (const u of B.s.zones[best.Z2].units) if (u.owner === p && u.cm) plan.taken.add(u.id);
    plan.targets.add(best.T);
  }
}

/** Hard: strategic bombers with nothing better to do bomb a factory no fighter guards. */
function bombingRaids(B, plan) {
  const { s, p, R } = B;
  if (!R.units.bomber || R.sbr === 'treasury') return;
  const decks = deckZones(s, p);
  for (const zid of landIds()) {
    for (const u of s.zones[zid].units) {
      if (u.owner !== p || u.type !== 'bomber' || plan.taken.has(u.id) || u.cm) continue;
      let best = null;
      for (const [to, path] of dests(B, u, zid, 'combat')) {
        const z = s.zones[to];
        if (!isLandZone(to) || landRelation(s, p, to) !== 'enemy' || !z.factory || plan.targets.has(to)) continue;
        const roomLeft = (R.facilities[z.factory.size]?.maxDmg ?? 0) - (z.factory.dmg || 0);
        if (roomLeft < 4 || z.units.some((x) => x.type === 'fighter' && foe(B, x.owner))) continue;
        if (!landingInReach(s, p, u, to, movesLeft(s, u, zid) - (path.length - 1), decks)) continue;
        if (!best || roomLeft > best.room) best = { to, room: roomLeft };
      }
      if (best && act(B, { type: 'move', units: [u.id], to: best.to, raid: true })) plan.taken.add(u.id);
    }
  }
}

/**
 * The sea zones the bot shares with an enemy as its combat move ends. Lone transports and submarines are attacked when
 * that is a sure thing. Where enemy warships are, its ships fight only at this level's odds, and otherwise leave if they can.
 */
function seaChoices(B) {
  const { p, cfg } = B;
  for (const f of seaFights(B.s, p)) {
    const mine = mineIn(B, f.zone).filter((u) => kindOf(B, u) !== 'land');
    const def = enemyUnits(B.s, p, f.zone).filter((u) => kindOf(B, u) !== 'land');
    const win = mine.some((u) => spec(B, u).att > 0) ? simulate(B, mine, def, 'sea', 30).win : 0;
    if (!f.forced) {
      if (cfg.navy && f.able && !f.attack && win >= 0.9) act(B, { type: 'seaFight', zone: f.zone, attack: true });
      continue;
    }
    if (f.able && (!cfg.trials || win >= Math.min(cfg.navy || 0.5, 0.6))) continue; // stay and fight
    for (const u of mine.filter((x) => !x.cm && kindOf(B, x) === 'sea')) {
      const out = [...dests(B, u, f.zone, 'combat').keys()].filter((z) => isSeaZone(z) && !hostileSea(B, z))
        .sort((a, b) => threatS(B, a) - threatS(B, b))[0];
      if (!out) continue;
      act(B, { type: 'move', units: [u.id], to: out });
    }
  }
}

/** End the combat move, taking back whatever the rules won't let stand. */
function endCombat(B) {
  for (let i = 0; i < 6; i++) {
    if (act(B, { type: 'endPhase' })) return;
    if (B.refused.startsWith('TAKEBACK:')) { if (!act(B, { type: 'takeBack' })) break; continue; }
    // Ships that may not stay where they are and can't fight: get every one of them out.
    let moved = false;
    for (const f of seaFights(B.s, B.p)) {
      if (!f.forced || f.able) continue;
      for (const u of mineIn(B, f.zone).filter((x) => kindOf(B, x) !== 'land' && !x.cm)) {
        const out = [...dests(B, u, f.zone, 'combat').keys()].find((z) => !hostileSea(B, z));
        if (out && act(B, { type: 'move', units: [u.id], to: out })) moved = true;
      }
    }
    if (!moved) break;
  }
}

// ---------- battles ----------

function doBattles(B) {
  const stuck = new Set(), noRetreat = new Set();
  for (let guard = 0; guard < 600; guard++) {
    const open = Object.entries(B.s.battles).filter(([id, b]) => b.status !== 'done' && !stuck.has(id));
    if (!open.length) break;
    const [id, b] = open.find(([, x]) => !battleBlock(B.s, x)) ?? open[0];
    if (b.pending) { if (!act(B, { type: 'battle', id, step: 'casualties', ids: 'auto' })) stuck.add(id); continue; }
    B.memo.delete('brink'); // one battle won may have settled it
    if (b.kind !== 'raid' && b.status === 'decide' && !noRetreat.has(id) && B.cfg.retreatAt && !brink(B).retake.has(b.zone ?? id)) {
      const att = attackers(B.s, b), def = defenders(B.s, b);
      const r = simulate(B, att, def, b.kind, 40);
      if (r.win < B.cfg.retreatAt) {
        const to = retreatOptions(B.s, b).sort((x, y) => B.s.zones[y].units.length - B.s.zones[x].units.length)[0];
        if (act(B, { type: 'battle', id, step: 'retreat', to })) continue;
        noRetreat.add(id);
      }
    }
    if (!act(B, { type: 'battle', id, step: 'fire', target: 'factory' })) stuck.add(id);
  }
  act(B, { type: 'endPhase' });
}

// ---------- non-combat move ----------

function doNonCombat(B) {
  fetchPlanes(B);
  landPlanes(B);
  if (B.cfg.ferry) sailConvoys(B);
  marchArmies(B);
  if (!act(B, { type: 'endPhase' })) act(B, { type: 'endPhase', confirm: true });
}

/** Every plane that flew, or stands where it can't stay, comes down where it is safest and most use. */
function landPlanes(B) {
  const { p, cfg } = B, front = frontMap(B);
  for (const zid of Object.keys(B.s.zones)) {
    for (const u0 of B.s.zones[zid].units.filter((u) => u.owner === p && kindOf(B, u) === 'air')) {
      const s = B.s, u = s.zones[zid].units.find((x) => x.id === u0.id);
      if (!u || trapped(s, zid, u)) continue;
      const sea = isSeaZone(zid), aboard = sea && u.on && s.zones[zid].units.some((c) => c.id === u.on);
      const must = sea ? !aboard && !canLand(s, p, u, zid) : !canLand(s, p, u, zid);
      const key = keyZones(B).get(zid), help = key && holdS(B, zid, new Set([u.id])) < guardFor(B, zid, key) ? [] : calls(B); // its own capital comes first
      const idle = cfg.wings && !sea && !front.has(zid) && !threatAt(B, zid).length;
      if (!must && !u.cm && !idle && !shortfallNear(B, zid) && !help.length) continue; // settled, and not needed elsewhere
      if (aboard && !u.cm) continue;
      if (cfg.watch && !must && outposts(B).has(zid) && holdS(B, zid, new Set([u.id])) < guardFor(B, zid, key)) continue; // it is the guard
      let best = null;
      const score = (to) => {
        let v = 0;
        if (isSeaZone(to)) v = carrierAir(u.type) && u.began && isSeaZone(u.began) ? 12 : -6;
        else {
          v = Math.min(10, shortfall(B, to)) * 3 - (front.get(to) ?? 6) * (cfg.trials ? 3 : 1) + Math.min(6, s.zones[to].units.length) * 0.5;
          if (idle && !front.has(to)) v -= 3 * (roadMap(B).get(to) ?? 12);
          if (cfg.safe && threatS(B, to) * cfg.safe > holdS(B, to) + spec(B, u).def * 3) v -= 30;
          if (help.length) v += Math.max(...help.map((c) => 44 - 4 * (airMap(B, c).get(to) ?? 11)));
        }
        return v;
      };
      for (const to of dests(B, u, zid, 'noncombat').keys()) {
        if (!canLand(s, p, u, to)) continue;
        const v = score(to);
        if (!best || v > best.v) best = { to, v };
      }
      if (!must && best && isLandZone(zid) && best.v <= score(zid) + (idle ? 1 : 4)) continue;
      if (best) act(B, { type: 'move', units: [u.id], to: best.to });
    }
  }
}
/** Moves by air from capital zid. */
function airMap(B, zid) {
  const key = `air|${zid}`;
  if (!B.memo.has(key)) B.memo.set(key, bfs(zid, 12, (n) => !zone(n).impassable));
  return B.memo.get(key);
}
const shortfallNear = (B, zid) => B.cfg.reserve > 0 && [...keyZones(B).keys()].some((k) => k !== zid && shortfall(B, k) > 0);

/** How good land zone L is as a place to put troops ashore in non-combat; null if they may not land there. */
function dropScore(B, L) {
  const { s, p } = B, z = s.zones[L], rel = landRelation(s, p, L);
  if (unloadBlock(s, p, L, 'noncombat')) return null;
  const mine = z.units.some((u) => u.owner === p && canCapture(s, u));
  if (rel === 'pro' || (z.neutral === 'dutch' && B.R.dutchGuardians?.includes(p))) return mine ? null : 40 + (zone(L).value ?? 0) * 4;
  if (B.cfg.steady && homeland(B)?.has(L)) return null; // it is there already
  const f = frontMap(B).get(L);
  if (outposts(B).has(L)) return shortfall(B, L) > 0 ? 36 : null;
  if (f === undefined) return null; // an island with nowhere to go on to
  let v = 30 - 6 * f + Math.min(10, shortfall(B, L)) * 2;
  if (B.cfg.safe && threatS(B, L) * B.cfg.safe > holdS(B, L) + 8) v -= 25;
  return v;
}

/** How many sea moves each sea zone is from somewhere worth sailing to: a shore to land on, or an enemy coast to take. */
function seaGoals(B, forCargo) {
  const key = forCargo ? 'goalsCargo' : 'goalsEmpty';
  if (B.memo.has(key)) return B.memo.get(key);
  const { s, p } = B, front = frontMap(B), dist = new Map(), queue = [], few = [];
  for (const L of landIds()) {
    let goal = false, n = 0;
    if (forCargo) {
      const rel = landRelation(s, p, L);
      if (rel === 'enemy') goal = landValue(B, L) >= 3 && foesIn(B, L).length <= 4;
      else { const d = dropScore(B, L); goal = d !== null && d >= 5; }
    } else {
      n = s.zones[L].units.filter((u) => u.owner === p && kindOf(B, u) === 'land' && u.type !== 'aa').length;
      goal = s.zones[L].owner === p && !front.has(L) && n >= 2;
      if (goal && B.cfg.fetch && n < 6) { few.push(L); continue; } // worth a trip only when there is nothing better
    }
    if (goal) for (const n of neighbors(L)) if (isSeaZone(n) && !dist.has(n)) { dist.set(n, 0); queue.push(n); }
  }
  if (!queue.length) for (const L of few) for (const n of neighbors(L)) if (isSeaZone(n) && !dist.has(n)) { dist.set(n, 0); queue.push(n); }
  const ship = { type: 'transport', owner: p };
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const nb of neighbors(cur)) {
      if (!isSeaZone(nb) || dist.has(nb) || canalBlock(s, p, ship, cur, nb)) continue;
      dist.set(nb, dist.get(cur) + 1); queue.push(nb);
    }
  }
  B.memo.set(key, dist);
  return dist;
}

/** How many of convoy c's transports it takes to make up the guard of land zone L. */
function shipsToGuard(B, L, c) {
  const there = B.s.zones[L].units.filter((u) => u.owner !== 'neutral' && allied(B.p, u.owner)), men = [...c.cargo, ...c.load];
  let n = 1;
  while (n < c.ships.length && force(B, [...there, ...men.slice(0, 2 * n)], 'def').s < guardFor(B, L, 1)) n++;
  return n;
}

/** Transports load the troops that are waiting for them, and carry them to a friendly shore or towards one worth taking. */
function sailConvoys(B) {
  const { p, cfg } = B, todo = seaIds().slice();
  while (todo.length) {
    const Z = todo.shift();
    let c = convoy(B, Z, 'noncombat');
    if (!c) continue;
    const loaded = c.cargo.length + c.load.length > 0;
    const seas = [Z, ...dests(B, c.ships[0], Z, 'noncombat').keys()].filter((z) => isSeaZone(z) && !hostileSea(B, z));
    const risky = (z) => cfg.safe > 0 && threatS(B, z) * cfg.safe > force(B, [...c.warships, ...B.s.zones[z].units.filter((u) => u.owner !== 'neutral' && allied(p, u.owner) && kindOf(B, u) === 'sea')], 'def').s + 6;
    const lose = (z) => cfg.wary * sinking(B, z, [...c.ships, ...c.warships, ...(z === Z ? [] : shipsIn(B, z))]);
    const price = (z) => (cfg.wary ? lose(z) : risky(z) ? 15 : 0);
    if (loaded) {
      let best = null;
      for (const Z2 of seas) for (const L of neighbors(Z2)) {
        if (!isLandZone(L)) continue;
        const v = dropScore(B, L);
        if (v !== null && v > (best?.v ?? 4) && v - price(Z2) > (best?.v ?? 4)) best = { Z2, L, v: v - price(Z2) };
      }
      if (best) {
        const all = c.ships.length, one = cfg.envoy && all > 1 && landRelation(B.s, p, best.L) === 'pro'; // a friendly neutral needs one man, not a fleet
        const few = one ? 1 : outposts(B).has(best.L) ? shipsToGuard(B, best.L, c) : all, part = few < all;
        if (part) {
          const full = (t) => c.cargo.some((u) => u.on === t.id), ships = [...c.ships].sort((a, b) => full(b) - full(a)).slice(0, few);
          const cargo = c.cargo.filter((u) => ships.some((t) => t.id === u.on)), room = ships.filter((t) => !full(t)).length;
          c = { ships, cargo, load: c.load.slice(0, one ? room : 2 * room), warships: [] };
        }
        const m = mark(B), aboard = embark(B, Z, c, best.Z2, 'noncombat');
        if (!aboard.length || !sendAll(B, aboard, best.L).length) rollback(B, m);
        else if (part && best.Z2 !== Z) todo.unshift(Z); // now the rest of them
        continue;
      }
    }
    // Nowhere to land this turn (or nothing to carry): sail towards where there will be.
    const goals = seaGoals(B, loaded), here = goals.get(Z) ?? 99;
    let Z2 = seas.filter((z) => (goals.get(z) ?? 99) < here && (cfg.wary ? lose(z) <= 7 : !risky(z))).sort((a, b) => (goals.get(a) ?? 99) - (goals.get(b) ?? 99) || threatS(B, a) - threatS(B, b))[0];
    if (Z2 === undefined && cfg.wary && lose(Z) > 7) { // no way forward, and no staying here: to the safest water in reach
      const safest = seas.map((z) => ({ z, lost: lose(z), d: goals.get(z) ?? 99 })).sort((a, b) => a.lost - b.lost || a.d - b.d)[0];
      if (safest.z !== Z && (safest.lost < lose(Z) || safest.d < here)) Z2 = safest.z; // no safer anywhere: then at least onward
    }
    if (Z2 === undefined) { if (c.load.length && here === 0) embark(B, Z, c, Z, 'noncombat'); continue; }
    const m = mark(B);
    if (loaded) { if (!embark(B, Z, c, Z2, 'noncombat').length) rollback(B, m); }
    else if (!act(B, { type: 'move', units: c.ships.map((t) => t.id), to: Z2 })) rollback(B, m);
    else for (const w of c.warships) {
      const planes = w.type === 'carrier' ? B.s.zones[Z].units.filter((u) => u.on === w.id && u.owner === p).map((u) => u.id) : [];
      act(B, { type: 'move', units: [w.id, ...planes], to: Z2 });
    }
  }
}

/** Land units move up: to a key zone that is short of its guard, else towards the front, gathering as they go. */
function marchArmies(B) {
  const { p, cfg } = B, front = frontMap(B);
  const zones = landIds().filter((id) => B.s.zones[id].units.some((u) => u.owner === p)).sort((a, b) => march(B, a) - march(B, b));
  for (const Z of zones) {
    const groups = new Map();
    for (const u of B.s.zones[Z].units) {
      if (u.owner !== p || kindOf(B, u) !== 'land' || u.cm || u.fought || u.captured || u.on) continue;
      if (movesLeft(B.s, u, Z) <= 0) continue;
      if (u.type === 'aa' && keyZones(B).has(Z)) continue; // the guns stay with what they guard
      groups.set(u.type, [...(groups.get(u.type) ?? []), u]);
    }
    for (const [type, units] of [...groups].sort((a, b) => (a[0] === 'infantry' ? 1 : 0) - (b[0] === 'infantry' ? 1 : 0))) {
      const s = B.s, here = front.get(Z);
      // Who stays: the guard of a key zone, and one unit on a border worth holding.
      let free = units.slice();
      const k = keyZones(B).get(Z), rally = rallyTo(B, Z), lost = hopeless(B, Z);
      if (cfg.reserve && k && !rally && !lost) {
        const gone = new Set(), guard = guardFor(B, Z, k);
        free = [];
        for (const u of units) {
          gone.add(u.id);
          if (holdS(B, Z, gone) >= guard) free.push(u); else gone.delete(u.id);
        }
      }
      if (cfg.blockers && here !== undefined && here <= 1 && (zone(Z).value ?? 0) > 0) {
        const others = s.zones[Z].units.filter((u) => u.owner === p && kindOf(B, u) === 'land' && !free.includes(u)).length;
        if (!others && free.length) free = free.slice(1);
      }
      if (!free.length) continue;
      // Everything free to leave this zone goes together, so it is judged together.
      const moving = force(B, [...free, ...[...groups].filter(([t]) => t !== type && t !== 'aa').flatMap(([, us]) => us)], 'def').s;
      const score = (to) => {
        const z = s.zones[to], rel = landRelation(s, p, to);
        const stack = z.units.filter((u) => u.owner !== 'neutral' && allied(p, u.owner) && kindOf(B, u) === 'land').length;
        const far = cfg.steady && here === undefined && homeland(B)?.has(to) ? 20 + (portMap(B).get(to) ?? 9) : march(B, to); // it keeps to its port
        let v = -far * 10 + Math.min(8, stack) * (cfg.trials ? 0.8 : 0) - (cfg.push ? (prizeMap(B).get(to) ?? 12) * cfg.push : 0);
        if (rally) v = 60 - (homeMap(B, rally).get(to) ?? 12) * 10 + Math.min(8, stack) * 0.5; // the capital needs them
        if (rel === 'pro') v = z.units.some((u) => u.owner === p) ? -1e3 : 60 + (zone(to).value ?? 0) * 3; // a friendly neutral joins us
        if (cfg.reserve && (!rally || to === rally)) v += Math.min(40, shortfall(B, to) * 2);
        if (cfg.safe && to !== Z && !keyZones(B).has(to)) {
          const t = threatS(B, to);
          if (t * cfg.safe > holdS(B, to) + moving + 2) v -= 35; // we would only be picked off
        }
        if (to === Z && lost) v -= 35; // and so we would here
        return v;
      };
      let best = null;
      const blitz = type === 'mech' && groups.has('tank');
      for (const to of dests(B, free[0], Z, 'noncombat', blitz ? { blitz } : undefined).keys()) {
        if (!isLandZone(to)) continue;
        const v = score(to);
        if (!best || v > best.v) best = { to, v };
      }
      if (!best || best.v <= score(Z) + 1) continue;
      // A friendly neutral needs only one unit to bring it in.
      const going = landRelation(s, p, best.to) === 'pro' ? free.slice(0, 1) : free;
      act(B, { type: 'move', units: going.map((u) => u.id), to: best.to });
    }
  }
}

// ---------- placing ----------

function doPlace(B) {
  const { p } = B;
  declareWars(B); // the United States may declare as it collects income in its third turn
  const front = frontMap(B);
  for (let guard = 0; guard < 120; guard++) {
    let placed = false;
    for (const eco of economies(B.s, p)) {
      const pool = purse(B.s, p, eco).unplaced;
      // Ships first (a carrier before the planes that need it), then the army; a factory takes no units the turn it is built.
      const rank = (t) => (B.R.facilities[t] ? 3 : t === 'carrier' ? 0 : B.R.units[t]?.kind === 'sea' ? 1 : 2);
      for (const type of Object.keys(pool).sort((a, b) => rank(a) - rank(b))) {
        const spots = placeSpots(B.s, p, type, eco);
        if (!spots.size) continue;
        const sea = B.R.units[type]?.kind === 'sea';
        const port = ports(B).get(eco);
        const score = (z) => {
          if (B.R.facilities[type]) return -(front.get(z) ?? 9) * 5 - threatS(B, z) / 10 + (zone(z).value ?? 0);
          if (isSeaZone(z)) return (enemyUnits(B.s, p, z).length ? -100 : 0) + (z === port?.sea ? 30 : 0) + mineIn(B, z).length * 2 - threatS(B, z) / 20 + (sea ? 0 : 5);
          const stack = B.s.zones[z].units.filter((u) => u.owner !== 'neutral' && allied(p, u.owner)).length;
          return Math.min(40, shortfall(B, z)) * (B.cfg.rally && homes(B).includes(z) ? 6 : 3) - (hopeless(B, z) ? 200 : 0) - march(B, z) * (B.cfg.trials ? 4 : 0) + (p === 'china' ? Math.min(6, stack) : 0) + B.rand();
        };
        const best = [...spots.keys()].sort((a, b) => score(b) - score(a))[0];
        if (act(B, { type: 'place', unit: type, zone: best, ...(eco ? { economy: eco } : {}) })) { placed = true; break; }
      }
      if (placed) break;
    }
    if (!placed) break;
  }
  if (!act(B, { type: 'endPhase' })) act(B, { type: 'endPhase', confirm: true });
}

/** The attacker's chance in a battle that is about to be fought or under way: { win, clear, attLoss, defLoss, left }. */
export function battleOdds(state, id, trials = 200) {
  const b = state.battles?.[id];
  if (!b || b.kind === 'raid') return null;
  const B = makeCtx(state, 'hard', Math.random);
  const waiting = b.kind === 'land' ? neighbors(b.zone).filter(isSeaZone).flatMap((n) => state.zones[n].units.filter((u) => u.owner === b.attacker && u.pend === b.zone)) : [];
  return simulate(B, [...attackers(state, b), ...waiting], defenders(state, b), b.kind, trials);
}

// ---------- entry points ----------

const LOG_KEPT = 400; // as the engine keeps (state.js, log)
const PHASE = { purchase: doPurchase, combat: doCombat, battle: doBattles, noncombat: doNonCombat, place: doPlace };

/** Thrown when the bot can't get a phase to end: the caller should hand the seat to a person. */
export class BotStuck extends Error {}

/** Play the active power's current phase to its end. Never mutates `state`. */
export function botPhase(state, { level = 'normal', rng = Math.random, strict = false } = {}) {
  if (state.winner || !PHASE[state.phase]) return { state, actions: [] };
  // The engine copies the whole game for every order, and nearly half of a game is its log. The bot gives dozens of
  // orders a turn, so it sets the log aside while it plays and puts it back, with what was added, at the end. (Only
  // in a game that keeps its record of declarations of war apart from the log: an older one reads them back from it.)
  const aside = state.politics && state.log?.length ? state.log : null;
  const B = makeCtx(aside ? { ...state, log: [] } : state, level, rng, strict), phase = state.phase, turn = state.turn, round = state.round;
  const moved = () => B.s.winner || B.s.phase !== phase || B.s.turn !== turn || B.s.round !== round;
  PHASE[phase](B);
  if (!moved()) { // the plan left the phase open: close it the plain way
    if (phase === 'combat') endCombat(B);
    if (phase === 'battle') doBattles(B);
    if (!moved() && !act(B, { type: 'endPhase', confirm: true })) throw new BotStuck(`${B.p} can't end its ${phase} phase: ${B.refused}`);
  }
  if (aside) B.s.log = [...aside, ...B.s.log].slice(-LOG_KEPT); // B.s is the engine's own fresh copy by now
  return { state: B.s, actions: B.actions };
}

/** Play the rest of the active power's turn. */
export function botTurn(state, opts = {}) {
  const p = activePower(state), round = state.round, actions = [];
  let s = state;
  for (let i = 0; i < 8 && !s.winner && activePower(s) === p && s.round === round; i++) {
    const r = botPhase(s, opts);
    actions.push(...r.actions);
    s = r.state;
  }
  return { state: s, actions };
}
