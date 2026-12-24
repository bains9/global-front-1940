// Politics (audit Section D, D12-D27): who may declare war on whom and when, what a power at peace may do, and the
// acts and captures that let a power declare. Standard Global 1940 2nd Edition rules. In a ruleset with
// `politics: false` (LHTR) everyone is at war from the start, so none of these limits ever applies there.
//
// The record lives in `s.politics`:
//   declarations: [{ by, on, round, provoked }]  every declaration, provoked or not (D14)
//   acts:         [{ by, against, round }]       acts of war: an Allied move into China against Japan (D24), a
//                                                European Axis move into Chinese land against China (D23)
//   usaMay, ussrMay: why the US (D20) or the Soviet Union (D21) may declare war early, once something opened it
//   sovietAttack: the Korean or Japanese land whose attack by the Soviet Union ended its pact with Mongolia (D66), or null
//   indochina: true once Japan has attacked French Indo-China (D77)
// A game saved before the record began (22 Dec 2026) has none; it is read from the game's board and log instead,
// and written out at the game's first political event (pastRecord below).
import { ORDER, SIDES, sideOf } from './powers.js';
import { getRules } from './rules.js';
import { zone, zoneName, neighbors, isLandZone, isSeaZone, landIds, capitalZone, theatreOf } from './map.js';
import { fail, atWar, setWar, allied, atWarIn, shares, log, powerName, chinaMayEnter } from './state.js';

const EUROPE_AXIS = ['germany', 'italy'];
export const INDOCHINA = 'french-indochina'; // an attack on it ends Japan's trade with the US (D77)
const CHINA_CLOSED = ['uk', 'anzac', 'usa']; // may not move into or through China while at peace with Japan (D18, D24)
const THEATRE_NAMES = { europe: 'Europe', pacific: 'the Pacific' };

/** The political record of game s; read-only. */
export const politicsRecord = (s) => s.politics ?? pastRecord(s);
const rec = politicsRecord;
const write = (s) => (s.politics ??= structuredClone(pastRecord(s)));

/**
 * The record a game saved before 22 Dec 2026 would have, from what it already shows: declarations from its log (those
 * the log still holds), and the US and Soviet triggers from the board and the log. Its earlier declarations count as
 * unprovoked, except a US or Soviet one made before the old free round, which the old rules allowed only once
 * attacked. Acts of war weren't recorded, so it has none. Never changes the game.
 */
const pastCache = new WeakMap();
function pastRecord(s) {
  if (pastCache.has(s)) return pastCache.get(s);
  const R = getRules(s);
  const P = { declarations: [], acts: [] };
  const byName = (n) => ORDER.find((q) => powerName(q, s) === n);
  for (const l of s.log ?? []) {
    const m = /^(.+?) declares war on (.+?)\.$/.exec(l.msg ?? '');
    const by = m && byName(m[1]), on = m && byName(m[2]);
    if (!by || !on) continue;
    const early = (by === 'usa' && l.r < R.usaFreeRound) || (by === 'ussr' && l.r < R.ussrFreeRound);
    P.declarations.push({ by, on, round: l.r, provoked: early });
    // Before 22 Dec France was linked with the UK and ANZAC, so a declaration on it was one on them too.
    if (by === 'japan' && ['uk', 'anzac', 'france'].includes(on)) P.usaMay ??= `Japan made an unprovoked declaration of war on ${m[2]}`;
  }
  const london = capitalZone('uk'), lo = london && s.zones[london]?.owner;
  if (sideOf(lo) === 'axis') {
    P.usaMay ??= `${powerName(lo, s)} captured ${zone(london).vc ?? zoneName(london)}`;
    P.ussrMay = `${powerName(lo, s)} captured ${zone(london).vc ?? zoneName(london)}`;
  }
  const na = landIds().find((id) => zone(id).northAmerica && sideOf(s.zones[id]?.owner) === 'axis');
  if (na) P.usaMay ??= `${powerName(s.zones[na].owner, s)} captured ${zoneName(na)}, in North America`;
  pastCache.set(s, P);
  return P;
}

/** Why p counts as a power at peace here, in words: "Soviet Union is not at war in Europe". */
export function peaceText(s, p, theatre) {
  if (!ORDER.some((q) => atWar(s, p, q))) return `${powerName(p, s)} is at war with no one`;
  return `${powerName(p, s)} is not at war in ${THEATRE_NAMES[theatre] ?? theatre}`;
}

/** The powers that go to war together with p: the UK and ANZAC are linked (D15); everyone else stands alone. */
export function warGroup(s, p) {
  const g = (getRules(s).warLinks || []).find((x) => x.includes(p));
  return g ? [...g] : [p];
}

// ---------- when a power may declare ----------

function usaTrigger(s) {
  const by = SIDES.axis.find((x) => atWar(s, x, 'usa'));
  return by ? `${powerName(by, s)} is at war with it` : rec(s).usaMay ?? null;
}
function ussrTrigger(s) {
  const by = EUROPE_AXIS.find((x) => atWar(s, x, 'ussr'));
  return by ? `${powerName(by, s)} is at war with it` : rec(s).ussrMay ?? null;
}
// "One of those powers": either European Axis power declaring on China or entering Chinese land opens both (D23).
function chinaTrigger(s) {
  const war = EUROPE_AXIS.find((x) => atWar(s, x, 'china'));
  if (war) return `${powerName(war, s)} is at war with it`;
  const act = (rec(s).acts ?? []).find((a) => a.against === 'china' && EUROPE_AXIS.includes(a.by));
  return act ? `${powerName(act.by, s)} moved units into Chinese territory` : null;
}

/** Why p can't declare war on t right now; null when it can. */
export function canDeclareWar(s, p, t) {
  const R = getRules(s);
  if (!R.politics) return 'Everyone is already at war in this ruleset.';
  if (!ORDER.includes(t) || sideOf(t) === sideOf(p)) return 'Pick an enemy power.';
  if (atWar(s, p, t)) return 'Already at war.';
  // D20: the US may also declare at the start of collecting income in its turn 3, which is the end of its placement.
  const incomeTurn = p === 'usa' && s.phase === 'place' && s.round === R.usaIncomeWarRound;
  if (s.phase !== 'combat' && !incomeTurn) return 'War is declared at the start of combat move.';
  if (s.phase === 'combat' && (s.turnInfo?.moves ?? []).length) {
    return 'War is declared at the start of combat move, before any unit moves: take your moves back (Undo) to declare.'; // D12
  }
  if (p === 'usa' && !incomeTurn && s.round < R.usaFreeRound && !usaTrigger(s)) {
    return 'The United States may declare war only once an Axis power declares war on it, captures London or a territory in North America, '
      + `or Japan makes an unprovoked declaration of war on the UK or ANZAC; otherwise at the end of its turn ${R.usaIncomeWarRound}, `
      + `before collecting income, or from its turn ${R.usaFreeRound}.`;
  }
  if (p === 'ussr' && EUROPE_AXIS.includes(t) && s.round < R.ussrFreeRound && !ussrTrigger(s)) {
    return `The Soviet Union can't declare war on Germany or Italy before round ${R.ussrFreeRound} unless one of them declares war `
      + 'on it first, or an Axis power captures London. It may declare war on Japan at any time.';
  }
  if (p === 'china' && EUROPE_AXIS.includes(t) && !chinaTrigger(s)) {
    return 'China may declare war on Germany or Italy only after one of them declares war on China or moves units into a territory Chinese units may enter.';
  }
  return null;
}

/**
 * A declaration is provoked when it answers an act of war by the power declared on (or a power linked with it), or
 * when a political rule lets the declarer declare because of another power's action (D14). Returns the reason, or null.
 */
function provocation(s, p, t) {
  const group = warGroup(s, t);
  const act = (rec(s).acts ?? []).find((a) => a.against === p && group.includes(a.by));
  if (act) return `answering ${powerName(act.by, s)}'s act of war`;
  if (p === 'usa') return usaTrigger(s);
  if (p === 'ussr' && EUROPE_AXIS.includes(t)) return ussrTrigger(s);
  if (p === 'china' && EUROPE_AXIS.includes(t)) return chinaTrigger(s);
  return null;
}

export function declareWar(s, p, t) {
  const why = canDeclareWar(s, p, t);
  if (why) fail(why);
  const provoked = provocation(s, p, t);
  const was = new Set(s.war);
  for (const a of warGroup(s, p)) for (const b of warGroup(s, t)) if (sideOf(a) !== sideOf(b)) setWar(s, a, b);
  const fresh = s.war.filter((k) => !was.has(k)).map((k) => k.split('|'));
  s.turnInfo.warDeclared.push(t);
  // D13: the powers p went to war with this turn; its transports may still load in zones their ships made hostile.
  const foes = fresh.flat().filter((q) => q !== p && atWar(s, p, q));
  s.turnInfo.newWar = [...new Set([...(s.turnInfo.newWar ?? []), ...foes])];
  (write(s).declarations ??= []).push({ by: p, on: t, round: s.round, provoked: !!provoked });
  log(s, `${powerName(p, s)} declares war on ${powerName(t, s)} (${provoked ? `provoked: ${provoked}` : 'unprovoked'}).`);
  const also = fresh.filter(([a, b]) => !((a === p && b === t) || (a === t && b === p)));
  if (also.length) log(s, `${also.map(([a, b]) => `${powerName(a, s)} and ${powerName(b, s)}`).join(', ')} are now at war too.`);
  mobilizeUsa(s);
  // D20: Japan's unprovoked declaration on the UK or ANZAC lets the US declare war from its next turn.
  if (p === 'japan' && !provoked && (t === 'uk' || t === 'anzac')) openEntry(s, 'usa', `Japan made an unprovoked declaration of war on ${powerName(t, s)}`);
}

/**
 * The United States is at war for the first time: the factories it holds in its three home territories become major
 * ones, free, and work as such at once (audit D74). In a ruleset with one size of factory they are as big as they get.
 */
function mobilizeUsa(s) {
  if (s.usMobilized !== false || !atWarIn(s, 'usa')) return;
  s.usMobilized = true;
  if (!getRules(s).facilities.major) return;
  const held = landIds().filter((id) => zone(id).usFactory && s.zones[id].owner === 'usa' && s.zones[id].factory);
  const grown = held.filter((id) => s.zones[id].factory.size === 'minor');
  for (const id of held) { s.zones[id].factory.size = 'major'; delete s.turnInfo.factoryCap?.[id]; }
  if (grown.length) log(s, `The United States is at war: its factories in ${grown.map(zoneName).join(', ')} are now major factories.`);
}

// The US or the Soviet Union may declare war early, from its next turn (such an event always falls in another
// power's turn, so the next turn of its own is the "following turn" of the rules).
function openEntry(s, who, reason) {
  const P = write(s), key = `${who}May`;
  if (P[key]) return;
  P[key] = reason;
  if ((who === 'usa' ? SIDES.axis : EUROPE_AXIS).every((q) => atWar(s, who, q))) return;
  log(s, who === 'usa'
    ? `The United States may declare war from its next turn: ${reason}.`
    : `The Soviet Union may declare war on Germany and Italy from its next turn: ${reason}.`);
}

/** Called when power p takes land zone zid: an Axis capture of London or North America opens US (and Soviet) entry. */
export function noteCapture(s, zid, p) {
  if (!getRules(s).politics || sideOf(p) !== 'axis') return;
  if (zid === capitalZone('uk')) {
    const r = `${powerName(p, s)} captured ${zone(zid).vc ?? zoneName(zid)}`;
    openEntry(s, 'usa', r);
    openEntry(s, 'ussr', r);
  } else if (zone(zid)?.northAmerica) openEntry(s, 'usa', `${powerName(p, s)} captured ${zoneName(zid)}, in North America`);
}

function addAct(s, by, against, text) {
  const P = write(s);
  P.acts ??= [];
  if (P.acts.some((a) => a.by === by && a.against === against)) return;
  P.acts.push({ by, against, round: s.round });
  log(s, text, by);
}

/** Called after power p moves units along `path`: records the acts of war the move commits. */
export function noteMove(s, p, path) {
  if (!getRules(s).politics) return;
  const lands = path.slice(1).filter(isLandZone), china = lands.some((z) => zone(z).china);
  // D24: Japan treats any other Allied power's move into or through China as an act of war against it.
  if (china && sideOf(p) === 'allies' && p !== 'china' && !atWar(s, p, 'japan')) {
    addAct(s, p, 'japan', `Japan treats ${powerName(p, s)}'s move into China as an act of war against it.`);
  }
  // D23: a European Axis power moving into a territory Chinese units may enter (D91) lets China declare war.
  if (EUROPE_AXIS.includes(p) && !atWar(s, p, 'china') && lands.some((z) => chinaMayEnter(s, z))) {
    addAct(s, p, 'china', `${powerName(p, s)} has moved units into ${china ? 'Chinese territory' : 'land Chinese units may enter'}: China may declare war on Germany and Italy.`);
  }
}

// ---------- the Soviet-Mongolian Defense Pact (D66) ----------

/** The Mongolian territories no one holds that lean one of these ways. */
export const mongoliaLeaning = (s, ...ways) => landIds().filter((id) => zone(id).mongolia && !s.zones[id].owner && ways.includes(s.zones[id].neutral));

/**
 * Called when power p attacks land zone zid, before the land changes hands: units in battle there, a landing on its
 * way, a bombing raid or a blitz through it. If Japan attacks Soviet land beside Mongolia, the pact brings Mongolia in
 * when Japan's combat ends (conquest.js settleMongolia). It never will if the Soviet Union first attacks Korea, or
 * Japanese land beside Mongolia, while Mongolia is still strictly neutral.
 */
export function noteAttack(s, p, zid) {
  if (p === 'japan' && zid === INDOCHINA && getRules(s).politics && !rec(s).indochina) write(s).indochina = true;
  if (!getRules(s).mongoliaPact) return;
  const owner = s.zones[zid].owner, beside = neighbors(zid).some((n) => zone(n).mongolia);
  if (p === 'japan' && owner === 'ussr' && beside) s.turnInfo.pactAttack = zid;
  if (p === 'ussr' && (zone(zid).korea || (owner === 'japan' && beside)) && !rec(s).sovietAttack && mongoliaLeaning(s, 'strict').length) {
    write(s).sovietAttack = zid;
    log(s, `The Soviet Union has attacked ${zoneName(zid)}, so its pact with Mongolia is off: Mongolia will stay neutral.`);
  }
}

// ---------- what a power at peace may do ----------

/**
 * Why a unit of power p may not move into or through land zone zid for political reasons; null when it may.
 * - D24 (and D18): the UK, ANZAC and the US keep out of China while at peace with Japan.
 * - D16: only a power at war (in that half of the board, D22) may move into a neutral territory.
 * - D26: an Axis power may attack Dutch territory only once at war with both the UK and ANZAC.
 * - D17, D18, D22: same-side powers share territory only while both are at war; Dutch land counts as an Ally's (D87).
 */
export function enterBlock(s, p, zid) {
  const info = zone(zid), z = s.zones[zid], th = theatreOf(zid);
  if (info.china && CHINA_CLOSED.includes(p) && !atWar(s, p, 'japan')) {
    return `${powerName(p, s)} may not move units into or through China while at peace with Japan.`;
  }
  if (z.neutral === 'dutch' && sideOf(p) === 'allies') {
    return atWarIn(s, p, th) ? null
      : `${zoneName(zid)} is Dutch: powers on the same side share territory only while both are at war, and ${peaceText(s, p, th)}.`;
  }
  if (!z.owner) {
    if (!atWarIn(s, p, th)) return `${zoneName(zid)} is neutral, and only a power at war may move into a neutral territory: ${peaceText(s, p, th)}.`;
    if (info.dutch && sideOf(p) === 'axis' && !(atWar(s, p, 'uk') && atWar(s, p, 'anzac'))) {
      return `${powerName(p, s)} may attack Dutch territories only once it is at war with both the United Kingdom and ANZAC.`;
    }
    return null;
  }
  if (z.owner !== p && allied(p, z.owner) && !shares(s, p, z.owner, zid)) {
    const who = atWarIn(s, p, th) ? z.owner : p;
    return `${zoneName(zid)} belongs to ${powerName(z.owner, s)}: powers on the same side share territory only while both are at war, and ${peaceText(s, who, th)}.`;
  }
  return null;
}

/** Why p can't use a same-side carrier or transport with room in sea zone zid (D17, D18); null if none is refused. */
export function shipBlock(s, p, zid, type, room) {
  const c = s.zones[zid].units.find((x) => x.type === type && x.owner !== p && allied(p, x.owner) && room(x) && !shares(s, p, x.owner, zid));
  if (!c) return null;
  const th = theatreOf(zid), who = atWarIn(s, p, th) ? c.owner : p;
  return `The ${type} in ${zoneName(zid)} is ${powerName(c.owner, s)}'s: powers on the same side share ${type}s only while both are at war, and ${peaceText(s, who, th)}.`;
}

/** Sea zones within 2 of the US mainland, which Japanese ships keep out of while at peace with the US (D25). */
const nearCache = new WeakMap(); // per loaded board
export function nearUsMainland() {
  const lands = landIds();
  if (nearCache.has(lands)) return nearCache.get(lands);
  const ring1 = new Set(lands.filter((id) => zone(id).usMainland).flatMap((id) => neighbors(id)).filter(isSeaZone));
  const out = new Set(ring1);
  for (const z of ring1) for (const n of neighbors(z)) if (isSeaZone(n)) out.add(n);
  nearCache.set(lands, out);
  return out;
}

/**
 * Why sea unit u of power p may not end its move in sea zone zid for political reasons; null when it may.
 * - D25: Japanese ships keep 2 sea zones away from the US mainland while Japan is at peace with the US.
 * - D19: US ships keep out of zones next to Japanese-held territory while at peace with Japan; and while at peace
 *   with both Germany and Italy, on the Europe side of the board they end only next to US territory, except that
 *   warships (not transports) may patrol into the patrol zone.
 */
export function seaEndBlock(s, p, u, zid) {
  if (p === 'japan' && !atWar(s, 'japan', 'usa') && nearUsMainland().has(zid)) {
    return 'Japanese ships may not end their move within 2 sea zones of the US mainland (Western US and Alaska) while Japan is at peace with the United States.';
  }
  if (p !== 'usa') return null;
  if (!atWar(s, 'usa', 'japan') && neighbors(zid).some((n) => isLandZone(n) && s.zones[n].owner === 'japan')) {
    return 'While at peace with Japan, US ships may not end their move next to Japanese-held territory.';
  }
  if (!atWar(s, 'usa', 'germany') && !atWar(s, 'usa', 'italy') && theatreOf(zid) === 'europe'
      && !neighbors(zid).some((n) => isLandZone(n) && s.zones[n].owner === 'usa')
      && !(zone(zid).usPatrol && u.type !== 'transport')) {
    const patrol = Object.keys(s.zones).find((id) => zone(id)?.usPatrol);
    return 'While at peace with Germany and Italy, US ships on the Europe side of the board may end their move only next to US territory'
      + `${patrol ? `; warships may also patrol into ${zoneName(patrol)}` : ''}.`;
  }
  return null;
}
