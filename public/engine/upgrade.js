// Brings games saved by an older version up to the current one. Runs on every load.
import { getRules } from './rules.js';
import { sideOf } from './powers.js';
import { zone, zoneName, landIds, seaIds, neighbors } from './map.js';
import { SAVE_VERSION, activePower, powerName, atWarIn, economies, income } from './state.js';
import { attackNeutral, otherSide } from './conquest.js';
import { noteAttack, politicsRecord, INDOCHINA } from './politics.js';

// Until 22 Dec 2026 the board had territories and sea zones of our own; now it has the real map's. The pieces each of
// these was made from, by where they lay: the first one listed that the game has is the one that counts, and whoever
// holds it holds the whole. A territory not listed here is the one that had its id before. (Kwangtung: Hong Kong, the
// city. India: Calcutta, with the factory. Kansu, Hopei and Sakha are different places from the old ones of those names.)
const MADE_OF = {
  norway: ['norway', 'northern-norway'],
  hungary: ['hungary', 'bohemia'],
  'southern-italy': ['rome', 'southern-italy'],
  sardinia: ['sardinia', 'corsica'],
  greece: ['greece', 'dodecanese'],
  portugal: ['portugal', 'azores'],
  ukraine: ['ukraine', 'crimea'],
  rostov: ['rostov', 'eastern-ukraine'],
  caucasus: ['caucasus', 'transcaucasia'],
  vologda: ['gorky', 'kazan'],
  urals: ['urals', 'western-siberia'],
  kazakhstan: ['kazakhstan', 'uzbekistan'],
  yenisey: ['krasnoyarsk'],
  'yakut-ssr': ['irkutsk'],
  sakha: ['yakutia'],
  siberia: ['magadan'],
  amur: ['primorye', 'khabarovsk', 'amur', 'north-sakhalin', 'karafuto'],
  'soviet-far-east': ['kamchatka', 'chukotka'],
  'saudi-arabia': ['saudi-arabia', 'aden'],
  'west-india': ['west-india', 'northwest-india', 'bombay'],
  india: ['india', 'bengal', 'delhi', 'madras', 'assam'],
  'central-mongolia': ['central-mongolia', 'mongolia'],
  kansu: ['sinkiang'],
  suiyuyan: ['kansu'],
  chahar: ['shansi'],
  hopei: ['honan'],
  anhwe: ['hupeh'],
  shantung: ['shantung', 'hopei'],
  kiangsi: ['kiangsi', 'fukien'],
  manchuria: ['manchuria', 'mukden'],
  kwangtung: ['hong-kong', 'kwangtung'],
  japan: ['japan', 'western-japan'],
  'french-indochina': ['tonkin', 'cochinchina'],
  'british-borneo': ['british-borneo', 'dutch-borneo'],
  java: ['java', 'timor'],
  'new-hebrides': ['new-caledonia', 'new-hebrides'],
  'eastern-us': ['eastern-us', 'southeastern-us'],
  'central-us': ['central-us', 'southwestern-us'],
  'western-us': ['western-us', 'northwestern-us'],
  'west-indies': ['west-indies', 'puerto-rico', 'cuba', 'hispaniola', 'trinidad'],
  argentina: ['argentina', 'patagonia'],
  brazil: ['brazil', 'amazonia'],
};
// Territories cut out of a larger one: each starts as that one stands in the saved game (its id then), without its units.
const CUT_FROM = {
  vyborg: 'leningrad', nenetsia: 'archangel', bryansk: 'smolensk', bessarabia: 'western-ukraine', timguska: 'novosibirsk', buryatia: 'irkutsk',
  alexandria: 'egypt', sikang: 'sinkiang', 'shan-state': 'burma', johnston: 'hawaii', 'line-islands': 'hawaii',
  'northwest-persia': 'persia', 'eastern-persia': 'persia',
  olgiy: 'mongolia', dzavhan: 'mongolia', 'tsagaan-olom': 'mongolia', ulaanbaatar: 'mongolia', 'buyant-uhaa': 'mongolia',
  ecuador: 'colombia', bolivia: 'peru', paraguay: 'argentina', uruguay: 'argentina',
  'portuguese-guinea': 'french-west-africa', 'southeast-mexico': 'mexico',
};
// Where the water of each old sea zone 1-115 is now.
const SEAS_NOW = [14, 13, 26, 30, 51, 51, 1, 29, 52, 2, 10, 10, 28, 51, 52, 64, 65, 65, 66, 64, 101, 64, 89, 101, 106, 89, 90, 121, 117, 107,
  103, 88, 85, 67, 118, 108, 104, 87, 86, 84, 109, 91, 83, 70, 69, 68, 110, 105, 92, 125, 112, 93, 82, 95, 114, 97, 96, 115, 99, 98,
  127, 100, 81, 71, 81, 76, 72, 80, 79, 77, 75, 127, 39, 58, 59, 74, 39, 41, 38, 36, 37, 36, 42, 42, 56, 35, 3, 19, 20, 44,
  45, 55, 61, 6, 21, 46, 6, 5, 47, 7, 17, 23, 49, 54, 62, 7, 24, 31, 48, 53, 2, 15, 25, 30, 63];

const costOf = (s, u) => getRules(s).units[u.type]?.cost ?? 0;
/** Units that can't stay where the board put them: their owner gets their cost back. A neutral army just goes home. */
const payBack = (s, units) => { for (const u of units) if (s.powers[u.owner]) s.powers[u.owner].pus += costOf(s, u); };

/** The new territory `id`, from the pieces of it the old board `old` had. */
function mergeLand(s, old, id, pieces) {
  const parts = pieces.map((p) => old[p]), [main, ...rest] = parts;
  const joins = (u) => !!main.owner && u.owner !== 'neutral' && sideOf(u.owner) === sideOf(main.owner);
  const others = rest.flatMap((z) => z.units);
  const neutrals = main.owner ? [] : others.filter((u) => u.owner === 'neutral');
  payBack(s, others.filter((u) => !joins(u)));
  const facility = (kind) => parts.find((z) => z[kind])?.[kind] ?? null;
  return { ...main, units: [...main.units, ...neutrals, ...others.filter(joins)], factory: facility('factory'), airbase: facility('airbase'), navalbase: facility('navalbase') };
}

/** Point everything in x (zone ids in text, lists and keys) at the new board. */
function rename(x, ids) {
  if (typeof x === 'string') return x.startsWith('raid:') ? `raid:${ids[x.slice(5)] ?? x.slice(5)}` : ids[x] ?? x;
  if (Array.isArray(x)) return x.map((v) => rename(v, ids)).filter((v, i, a) => typeof v !== 'string' || v !== a[i - 1]);
  if (!x || typeof x !== 'object') return x;
  const out = {};
  for (const [k, v] of Object.entries(x)) {
    const key = rename(k, ids), val = rename(v, ids);
    out[key] = typeof val === 'number' && typeof out[key] === 'number' ? out[key] + val : out[key] ?? val;
  }
  return out;
}

/** Move a game saved on an older board onto the real map's, once. */
function refitBoard(s) {
  if (!s.zones.rome) return; // every older board had Rome as a territory of its own; the real one has it in Southern Italy
  const old = s.zones, zones = {}, ids = {};
  const blank = (from) => ({ owner: from?.owner ?? null, orig: from?.orig ?? null, neutral: from?.neutral ?? null, ...(from?.attacked && { attacked: from.attacked }),
    units: [], factory: null, airbase: null, navalbase: null });
  for (const id of landIds()) {
    if (zone(id).impassable) { zones[id] = blank(); payBack(s, old[id]?.units ?? []); continue; } // Tibet, now the Himalayas
    const pieces = (MADE_OF[id] ?? (id in CUT_FROM && !old[id] ? [] : [id])).filter((p) => old[p]);
    for (const p of pieces) ids[p] = id;
    if (pieces.length) { zones[id] = mergeLand(s, old, id, pieces); continue; }
    zones[id] = blank(old[CUT_FROM[id]]);
    if (!zones[id].owner) for (let i = 0; i < (zone(id).garrison ?? 0); i++) zones[id].units.push({ id: s.nextId++, type: 'infantry', owner: 'neutral', spent: 0, dmg: 0 });
  }
  SEAS_NOW.forEach((n, i) => { ids[`sz${i + 1}`] = `sz${n}`; });
  for (const id of seaIds()) zones[id] = { units: [] };
  const mixed = new Set();
  for (const [from, to] of Object.entries(ids)) {
    if (!/^sz\d/.test(from) || !old[from]?.units.length) continue;
    const sides = (us) => new Set(us.map((u) => sideOf(u.owner)));
    if (zones[to].units.length && sides([...zones[to].units, ...old[from].units]).size > Math.max(sides(zones[to].units).size, sides(old[from].units).size)) mixed.add(to);
    zones[to].units.push(...old[from].units);
  }
  s.zones = zones;
  for (const z of Object.values(zones)) z.units = z.units.map((u) => rename(u, ids));
  s.turnInfo = rename(s.turnInfo, ids);
  if (s.turnInfo?.heldAtStart) s.turnInfo.heldAtStart = [...new Set(s.turnInfo.heldAtStart)];
  s.battles = rename(s.battles ?? {}, ids);
  if (s.politics) s.politics = rename(s.politics, ids);
  // Enemies who were in seas that are one now didn't meet there: the weaker side sails home, paid.
  for (const id of mixed) {
    if (s.battles[id]) continue;
    const worth = (side) => zones[id].units.filter((u) => sideOf(u.owner) === side).reduce((n, u) => n + costOf(s, u), 0);
    const loser = worth('axis') > worth('allies') ? 'allies' : 'axis';
    payBack(s, zones[id].units.filter((u) => sideOf(u.owner) === loser));
    zones[id].units = zones[id].units.filter((u) => sideOf(u.owner) !== loser);
  }
  // A battle whose enemy was paid back is over.
  for (const [k, b] of Object.entries(s.battles)) {
    const z = zones[b.zone];
    if (z && b.kind !== 'raid' && z.owner && sideOf(z.owner) === sideOf(b.attacker)) delete s.battles[k];
  }
}

/**
 * Games saved before the neutral rules of 22 Dec 2026 (audit D64, D66, D87, D95): Dutch land gets its own status and
 * loses the army older boards gave it; Chinese land Japan started with is originally Chinese; a strict neutral that beat
 * off an attack leans to the other side. Whoever holds a territory keeps it.
 */
function refitNeutrals(s) {
  const R = getRules(s);
  if (R.mongoliaPact && s.politics?.sovietAttack === undefined) startPact(s);
  for (const id of landIds()) {
    const z = s.zones[id], info = zone(id);
    if (!z) continue;
    if (R.chineseOrigin && info.china) z.orig = 'china';
    if (R.dutchGuardians && info.dutch && !z.owner && z.neutral !== 'dutch') {
      z.neutral = 'dutch';
      z.units = z.units.filter((u) => u.owner !== 'neutral');
    }
    if (z.attacked && !z.owner && z.neutral === 'strict' && !(R.mongoliaPact && info.mongolia && z.attacked === 'allies')) z.neutral = otherSide(z.attacked);
    delete z.attacked;
  }
}

/**
 * The Soviet-Mongolian pact (D66) for a game that never kept track of it, once: from its log, as far back as that goes,
 * whether the Soviet Union attacked Korea or land beside Mongolia while Mongolia was strictly neutral, and whether it
 * attacked Mongolia itself. If it didn't, Mongolia can't be pro-Axis, so it is strict again. Then the turn in progress:
 * a landing on a strict neutral and an attack that calls the pact count as they do now.
 */
function startPact(s) {
  const soviets = powerName('ussr', s), mongolia = landIds().filter((id) => zone(id).mongolia);
  const byName = new Map(landIds().map((id) => [zoneName(id), id]));
  const beside = (id) => neighbors(id).some((n) => zone(n).mongolia);
  let strict = true, invader = null, sovietAttack = null;
  for (const { p, msg = '' } of s.log ?? []) {
    const inv = /^(.+) invades neutral (.+?); the other neutrals now lean to the (Axis|Allies)\.$/.exec(msg);
    if (inv && (inv[2] === 'Mongolia' || zone(byName.get(inv[2]))?.mongolia)) invader = inv[1];
    if (inv && (inv[3] === 'Allies' || invader === soviets)) strict = false;
    const fought = p === 'ussr' && (/^Battle for (.+?):/.exec(msg) ?? /^.+? (?:takes|liberates) (.+?)(?: for .+)?\.$/.exec(msg));
    const id = fought && byName.get(fought[1]);
    if (strict && id && (zone(id).korea || (!zone(id).mongolia && beside(id)))) sovietAttack ??= id;
  }
  // The Soviet Union is the only Ally with an army beside Mongolia, so an attack the log no longer names was its own.
  if (!invader && mongolia.some((id) => s.zones[id]?.attacked === 'allies')) invader = soviets;
  if (invader !== soviets) for (const id of mongolia) if (s.zones[id]?.neutral === 'axis') s.zones[id].neutral = 'strict';
  s.politics ??= structuredClone(politicsRecord(s));
  s.politics.sovietAttack = sovietAttack;
  if (s.phase !== 'combat' && s.phase !== 'battle') return;
  const active = activePower(s);
  for (const zid in s.zones) for (const u of s.zones[zid].units) if (u.pend && !s.zones[u.pend]?.owner) attackNeutral(s, u.pend, u.owner);
  for (const b of Object.values(s.battles ?? {})) if (zone(b.zone)?.kind !== 'sea' && s.zones[b.zone]) noteAttack(s, active, b.zone);
  const fell = active === 'japan' && (s.turnInfo?.conquered ?? []).find((id) => zone(id)?.owner === 'ussr' && beside(id));
  if (fell) s.turnInfo.pactAttack = fell;
}

/**
 * The US factories (audit D74) for a game that never kept track of them, once. Until 22 Dec 2026 they started major: in
 * a game where the US is at war that is what they are now, and in one where it is still at peace they are minor again.
 */
function refitUsFactories(s) {
  if (s.usMobilized !== undefined) return;
  s.usMobilized = atWarIn(s, 'usa');
  if (s.usMobilized || !getRules(s).facilities.major) return;
  for (const id of landIds()) if (zone(id).usFactory && s.zones[id]?.factory?.size === 'major') s.zones[id].factory.size = 'minor';
}

/**
 * What the objectives need to know of the past (audit D77, bloodbath.md 4.18), for a game that never kept track of it.
 * Japan has attacked French Indo-China if it holds it, or if the log tells of a battle for it or of Japan taking it. A US
 * already at war when an earlier round ended is past its one-time payment for entering it.
 */
function pastObjectives(s) {
  const R = getRules(s), P = s.politics;
  if (R.politics && P && !P.indochina && s.zones[INDOCHINA]) {
    const name = zoneName(INDOCHINA), told = [`Battle for ${name}:`, `takes ${name}.`, `takes ${name} `];
    if (s.zones[INDOCHINA].owner === 'japan' || (s.log ?? []).some((l) => l.p === 'japan' && told.some((t) => l.msg?.includes(t)))) P.indochina = true;
  }
  if (R.objectives !== 'bloodbath' || s.objectivesPaid) return;
  const entered = (P?.declarations ?? []).filter((d) => d.by === 'usa' || d.on === 'usa').map((d) => d.round);
  const past = s.war?.some((k) => k.split('|').includes('usa')) && !(entered.length && Math.min(...entered) >= s.round);
  s.objectivesPaid = past ? ['us-entry'] : [];
}

/**
 * A game saved while the UK had one treasury (audit D85), once: its money is shared between London's economy and
 * Calcutta's in proportion to what each now earns, the Pacific's share rounded; an economy whose capital is lost gets
 * none. An order not yet paid for is cleared, to be made again side by side. Units already paid for may go on either
 * side until the turn ends.
 */
function splitTreasury(s) {
  const uk = s.powers?.uk;
  if (!uk || uk.pacific || economies(s, 'uk').length < 2) return;
  const { europe, pacific } = getRules(s).economies.uk, holds = (id) => s.zones[id]?.owner === 'uk';
  const east = income(s, 'uk', 'pacific'), all = income(s, 'uk');
  const share = !holds(pacific) || !all ? 0 : !holds(europe) ? uk.pus : Math.round((uk.pus * east) / all);
  uk.pus -= share;
  uk.pacific = { pus: share, bought: {}, unplaced: {} };
  uk.bought = {};
  if (Object.keys(uk.unplaced ?? {}).length) uk.anySide = true;
}

// Bloodbath games from before its points victory (N7) had no last round: they get the shortest length they haven't outlived.
function setLength(s) {
  if (!getRules(s).victoryPoints || s.options?.gameRounds !== undefined) return;
  s.options = { ...s.options, gameRounds: [8, 9, 10].find((n) => s.round <= n) ?? 10 };
}

/**
 * What brings a save up to each version, from the one before it. Every save was a 1 until 24 Dec 2026, whatever its age, so
 * the steps to 2 each look for themselves at whether they are needed. Later ones don't have to.
 */
const STEPS = {
  2: [refitBoard, refitNeutrals, refitUsFactories, pastObjectives, splitTreasury, setLength],
};

export function upgradeState(s) {
  if (!s?.zones) return s;
  for (let v = (s.v ?? 1) + 1; v <= SAVE_VERSION; v++) {
    for (const step of STEPS[v]) step(s);
    s.v = v;
  }
  return s;
}
