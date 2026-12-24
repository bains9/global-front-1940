// National objectives: the extra income a power collects while it holds what mattered to it (audit D75-D83; Bloodbath's own
// list, bloodbath.md 4.18). Checked as the power collects income at the end of its turn.
//
// Each entry: { text, pu, test, each?, economy?, once? }
//   test(s): is it met; with `each`, how many of the listed places count, at `pu` apiece
//   economy: which of the UK's two treasuries it pays into (D85)
//   once: paid one time in the game, remembered under this name in s.objectivesPaid
import { sideOf } from './powers.js';
import { getRules } from './rules.js';
import { isSurfaceWarship } from './units.js';
import { landIds, zone, vcZone } from './map.js';
import { activePower, atWar, economyOf, originalOwner } from './state.js';
import { politicsRecord, INDOCHINA } from './politics.js';

// ---------- what an objective can ask ----------

const AXIS = ['germany', 'italy', 'japan'];
/** `who`: a power or a side. */
const holds = (s, who, id) => { const o = s.zones[id]?.owner; return !!o && (o === who || sideOf(o) === who); };
const all = (who, ...ids) => (s) => ids.every((id) => holds(s, who, id));
const count = (who, ...ids) => (s) => ids.filter((id) => holds(s, who, id)).length;
const held = (s, p) => landIds().filter((id) => s.zones[id].owner === p);
const war = (p, ...foes) => (s) => foes.some((q) => atWar(s, p, q));
const warships = (s, side, zones, test) => zones.flatMap((z) => s.zones[z]?.units ?? []).filter((u) => sideOf(u.owner) === side && test(u.type));
const surfaceOrSub = (type) => isSurfaceWarship(type) || type === 'submarine';
const landUnits = (s, p, ...ids) => ids.flatMap((id) => s.zones[id]?.units ?? []).filter((u) => u.owner === p && getRules(s).units[u.type]?.kind === 'land').length;
const ownLand = (s, p, half = null) => landIds().filter((id) => originalOwner(s, id) === p && (!half || (economyOf(s, p, id) ?? half) === half)).every((id) => s.zones[id].owner === p);
/** Land power p holds that was originally one of these powers', or a neutral leaning to the Axis. */
const wasAxis = (p, ...from) => (s) => held(s, p).filter((id) => from.includes(originalOwner(s, id)) || zone(id).neutral === 'axis').length;
/** Objectives that count only while `on` is true, which `what` says in words. */
const during = (what, on, list) => list.map((b) => ({ ...b, text: `${what}: ${b.text}`, test: (s) => (on(s) ? b.test(s) : false) }));

/** The Burma Road: the land it passes through. While the Allies hold all of it, China earns more and may buy artillery (audit D79, D89). */
export const BURMA_ROAD = ['india', 'burma', 'yunnan', 'szechwan'];
export const burmaRoadOpen = (s) => BURMA_ROAD.every((id) => sideOf(s.zones[id]?.owner) === 'allies');

/** The units China may buy now. */
export const chinaCanBuy = (s, R) => [...R.chinaUnits, ...(burmaRoadOpen(s) ? R.chinaRoadUnits : [])];

const OIL = ['iraq', 'persia', 'northwest-persia'];
const MEDITERRANEAN = ['sz92', 'sz93', 'sz94', 'sz95', 'sz96', 'sz97', 'sz98', 'sz99'];
const NORTH_AFRICA = ['morocco', 'algeria', 'tunisia', 'tripolitania', 'cyrenaica', 'alexandria'];
const swedenOpen = (s) => s.zones.sweden?.neutral !== 'allies' && !holds(s, 'allies', 'sweden');
const quietMed = (s) => MEDITERRANEAN.every((z) => s.zones[z]) && !warships(s, 'allies', MEDITERRANEAN, isSurfaceWarship).length;
// Japan's trade with the United States: it ends with war between them, an attack on French Indo-China, or a declaration of
// war on the UK or ANZAC that nothing provoked (D14).
const tradesWithUs = (s) => !atWar(s, 'japan', 'usa') && !politicsRecord(s).indochina
  && !(politicsRecord(s).declarations ?? []).some((d) => d.by === 'japan' && !d.provoked && ['uk', 'anzac'].includes(d.on));
const berlin = (s) => s.zones[vcZone('Berlin')]?.owner;
const BURMA = { text: 'The Burma Road is open: the Allies hold India, Burma, Yunnan and Szechwan', pu: 6, test: burmaRoadOpen };

// ---------- Standard and Short War ----------

const STANDARD = {
  germany: [
    { text: 'At peace with the Soviet Union, which sends grain and oil', pu: 5, test: (s) => !atWar(s, 'germany', 'ussr') },
    ...during('At war with the Soviet Union', war('germany', 'ussr'), [
      { text: 'each of Leningrad, Stalingrad and Moscow that Germany holds', pu: 5, each: true, test: count('germany', 'leningrad', 'stalingrad', 'moscow') },
      { text: 'the Axis hold Caucasus', pu: 5, test: all('axis', 'caucasus') },
    ]),
    ...during('At war with the UK and France', (s) => atWar(s, 'germany', 'uk') && atWar(s, 'germany', 'france'), [
      { text: 'a German land unit is in Egypt, and the Axis hold it', pu: 5, test: (s) => holds(s, 'axis', 'egypt') && landUnits(s, 'germany', 'egypt') > 0 },
      { text: 'Germany holds Denmark and Norway, and Sweden doesn\'t lean to the Allies or belong to one', pu: 5, test: (s) => all('germany', 'denmark', 'norway')(s) && swedenOpen(s) },
      { text: 'each of Iraq, Persia and Northwest Persia that Germany holds', pu: 2, each: true, test: count('germany', ...OIL) },
    ]),
  ],
  ussr: during('At war in Europe', war('ussr', 'germany', 'italy'), [
    { text: 'the Soviet Union holds Archangel, no Axis warship is in the Norwegian Sea (zone 125), and no other Ally has units on Soviet land', pu: 5,
      test: (s) => holds(s, 'ussr', 'archangel') && !warships(s, 'axis', ['sz125'], surfaceOrSub).length
        && !landIds().some((id) => originalOwner(s, id) === 'ussr' && s.zones[id].units.some((u) => u.owner !== 'ussr' && sideOf(u.owner) === 'allies')) },
    { text: 'each territory the Soviet Union holds that was German, Italian or a neutral leaning to the Axis', pu: 3, each: true, test: wasAxis('ussr', 'germany', 'italy') },
    { text: 'the first time the Soviet Union holds Berlin (once)', pu: 10, once: 'berlin', test: (s) => berlin(s) === 'ussr' },
  ]),
  japan: [
    { text: 'At peace with the United States: Japan hasn\'t attacked French Indo-China, or declared war on the UK or ANZAC unprovoked', pu: 10, test: tradesWithUs },
    ...during('At war with a Western Ally', war('japan', 'usa', 'uk', 'anzac', 'france'), [
      { text: 'the Axis hold Guam, Midway, Wake Island, the Gilbert Islands and the Solomon Islands', pu: 5, test: all('axis', 'guam', 'midway', 'wake', 'gilberts', 'solomon-islands') },
      { text: 'each of Calcutta, Sydney, Honolulu and San Francisco that the Axis hold', pu: 5, each: true, test: count('axis', 'india', 'new-south-wales', 'hawaii', 'western-us') },
      { text: 'the Axis hold Sumatra, Java, Borneo and Celebes', pu: 5, test: all('axis', 'sumatra', 'java', 'british-borneo', 'celebes') },
    ]),
  ],
  usa: during('At war', war('usa', ...AXIS), [
    { text: 'the US holds the Eastern, Central and Western United States', pu: 10, test: all('usa', 'eastern-us', 'central-us', 'western-us') },
    { text: 'the US holds Alaska, the Aleutians, Hawaii, Johnston Island and the Line Islands', pu: 5, test: all('usa', 'alaska', 'aleutians', 'hawaii', 'johnston', 'line-islands') },
    { text: 'the US holds Mexico, Southeast Mexico, Central America and the West Indies', pu: 5, test: all('usa', 'mexico', 'southeast-mexico', 'central-america', 'west-indies') },
    { text: 'the US holds the Philippines', pu: 5, test: all('usa', 'philippines') },
    { text: 'a US land unit is in France (Paris)', pu: 5, test: (s) => landUnits(s, 'usa', 'france') > 0 },
  ]),
  china: [BURMA],
  uk: [
    ...during('At war in Europe', war('uk', 'germany', 'italy'), [
      { text: 'the UK holds all its original land in its Europe economy', pu: 5, economy: 'europe', test: (s) => ownLand(s, 'uk', 'europe') },
    ]),
    ...during('At war with Japan', war('uk', 'japan'), [
      { text: 'the UK holds Kwangtung and Malaya', pu: 5, economy: 'pacific', test: all('uk', 'kwangtung', 'malaya') },
    ]),
  ],
  italy: during('At war', war('italy', 'uk', 'usa', 'ussr', 'france', 'anzac', 'china'), [
    { text: 'no Allied surface warship is in the Mediterranean', pu: 5, test: quietMed },
    { text: 'the Axis hold at least 3 of Gibraltar, Southern France, Greece and Egypt', pu: 5, test: (s) => count('axis', 'gibraltar', 'southern-france', 'greece', 'egypt')(s) >= 3 },
    { text: 'the Axis hold Morocco, Algeria, Tunisia, Libya, Tobruk and Alexandria', pu: 5, test: all('axis', ...NORTH_AFRICA) },
    { text: 'each of Iraq, Persia and Northwest Persia that Italy holds', pu: 2, each: true, test: count('italy', ...OIL) },
  ]),
  anzac: during('At war with Japan', war('anzac', 'japan'), [
    { text: 'ANZAC holds all its original land, and an Ally holds Malaya', pu: 5, test: (s) => ownLand(s, 'anzac') && holds(s, 'allies', 'malaya') },
    { text: 'the Allies hold Dutch New Guinea, New Guinea, New Britain and the Solomon Islands', pu: 5, test: all('allies', 'dutch-new-guinea', 'new-guinea', 'new-britain', 'solomon-islands') },
  ]),
  france: [], // only its troops when Paris is freed (D86, conquest.js)
};

// ---------- Bloodbath ----------
// Left out until what they depend on is built: the French armistice (N14), Italy changing sides (N13), Portugal (N17).
// "Has not taken Thailand" is left out too: Siam is Japanese from the start on our board.

// The round the United States entered the war in; the current round while it is at peace.
const usEntry = (s) => (war('usa', ...AXIS)(s) ? Math.min(s.round, ...(politicsRecord(s).declarations ?? []).filter((d) => d.by === 'usa' || d.on === 'usa').map((d) => d.round)) : Math.max(2, s.round));

const BLOODBATH = {
  germany: [
    STANDARD.germany[0],
    ...during('At war with the Soviet Union', war('germany', 'ussr'), [
      { text: 'each of Leningrad, Stalingrad and Moscow that Germany holds', pu: 5, each: true, test: count('germany', 'leningrad', 'stalingrad', 'moscow') },
    ]),
    ...during('At war with the UK and France', (s) => atWar(s, 'germany', 'uk') && atWar(s, 'germany', 'france'), [
      { text: 'each of Iraq, Persia, Northwest Persia and Caucasus that Germany holds', pu: 2, each: true, test: count('germany', ...OIL, 'caucasus') },
      { text: 'Germany holds London', pu: 5, test: (s) => s.zones[vcZone('London')]?.owner === 'germany' },
      { text: 'a German land unit is in Egypt or Alexandria', pu: 3, test: (s) => landUnits(s, 'germany', 'egypt', 'alexandria') > 0 },
      { text: 'Germany holds Denmark and Norway, and Sweden doesn\'t lean to the Allies or belong to one', pu: 5, test: (s) => all('germany', 'denmark', 'norway')(s) && swedenOpen(s) },
      { text: 'Germany has at least 5 submarines', pu: 5, test: (s) => Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === 'germany' && u.type === 'submarine').length >= 5 },
    ]),
  ],
  ussr: [
    ...during('At war with Germany or Italy', war('ussr', 'germany', 'italy'), [
      { text: 'the Soviet Union holds Siberia, Urals and Ukraine', pu: 3, test: all('ussr', 'siberia', 'urals', 'ukraine') },
      { text: 'the Soviet Union holds at least 3 of Leningrad, Stalingrad, Eastern Poland and the Baltic States', pu: 5, test: (s) => count('ussr', 'leningrad', 'stalingrad', 'eastern-poland', 'baltic-states')(s) >= 3 },
      { text: 'each territory the Soviet Union holds that was German, Italian or a neutral leaning to the Axis', pu: 2, each: true, test: wasAxis('ussr', 'germany', 'italy') },
    ]),
    ...during('At war with Japan', war('ussr', 'japan'), [
      { text: 'the Soviet Union frees Manchuria this turn (once)', pu: 7, once: 'manchuria',
        test: (s) => activePower(s) === 'ussr' && s.turnInfo.conquered.includes('manchuria') && holds(s, 'allies', 'manchuria') },
    ]),
  ],
  japan: [
    ...during('At war with China', war('japan', 'china'), [
      { text: 'Japan holds every Chinese territory', pu: 10, test: (s) => { const china = landIds().filter((id) => zone(id).china); return china.length > 0 && china.every((id) => s.zones[id].owner === 'japan'); } },
    ]),
    { ...STANDARD.japan[0], text: STANDARD.japan[0].text.replace('ANZAC', 'the Commonwealth') },
    ...during('At war with a Western Ally', war('japan', 'usa', 'uk', 'anzac', 'france'), [
      { text: 'each of Guam, Midway, Wake Island, the Gilbert, Solomon and Line Islands, Johnston Island, New Britain and the Aleutians that Japan holds', pu: 3, each: true,
        test: count('japan', 'guam', 'midway', 'wake', 'gilberts', 'solomon-islands', 'line-islands', 'johnston', 'new-britain', 'aleutians') },
      { text: 'each of Calcutta, Sydney, Honolulu and San Francisco that the Axis hold', pu: 5, each: true, test: count('axis', 'india', 'new-south-wales', 'hawaii', 'western-us') },
      { text: 'each of Sumatra, Java, Borneo and Celebes that Japan holds', pu: 3, each: true, test: count('japan', 'sumatra', 'java', 'british-borneo', 'celebes') },
      { text: 'the first time Japan holds Calcutta (once)', pu: 10, once: 'calcutta', test: all('japan', 'india') },
    ]),
  ],
  usa: during('At war', war('usa', ...AXIS), [
    { text: 'the war effort', pu: 10, test: () => true },
    { text: 'each original US territory the US holds', pu: 1, each: true, test: (s) => held(s, 'usa').filter((id) => originalOwner(s, id) === 'usa').length },
    { text: 'each of Iwo Jima, the Caroline and Marshall Islands, Marianas, Formosa, Hainan, Okinawa and Palau that the US holds', pu: 3, each: true,
      test: count('usa', 'iwo-jima', 'carolines', 'marshall-islands', 'marianas', 'formosa', 'hainan', 'okinawa', 'palau') },
    { text: 'at least 2 US land units are in Morocco', pu: 3, test: (s) => landUnits(s, 'usa', 'morocco') >= 2 },
    { text: 'a US land unit is in France or Normandy Bordeaux', pu: 5, test: (s) => landUnits(s, 'usa', 'france', 'western-france') > 0 },
    { text: 'the first income after it enters the war: 15 if that was in round 2, 30 if later, nothing in round 1 (once)', once: 'us-entry',
      pu: (s) => (usEntry(s) >= 3 ? 30 : usEntry(s) === 2 ? 15 : 0), test: () => true },
  ]),
  china: during('At war', war('china', ...AXIS), [BURMA]),
  uk: [
    ...during('At war with Japan', war('uk', 'japan'), [
      { text: 'the UK holds India, West India and Malaya', pu: 5, test: all('uk', 'india', 'west-india', 'malaya') },
    ]),
    ...during('At war with Germany or Italy', war('uk', 'germany', 'italy'), [
      { text: 'each of Iraq, Persia and Northwest Persia that the UK holds', pu: 2, each: true, test: count('uk', ...OIL) },
      { text: 'the UK holds Egypt, Trans-Jordan and Alexandria', pu: 5, test: all('uk', 'egypt', 'trans-jordan', 'alexandria') },
    ]),
  ],
  italy: [
    ...STANDARD.italy,
    ...during('At war', war('italy', 'uk', 'usa', 'ussr', 'france', 'anzac', 'china'), [
      { text: 'each of Kenya, Anglo-Egyptian Sudan, British Somaliland, Gibraltar, Alexandria and Cyprus that Italy holds', pu: 1, each: true,
        test: count('italy', 'kenya', 'sudan', 'somaliland', 'gibraltar', 'alexandria', 'cyprus') },
    ]),
  ],
  anzac: [
    ...during('At war with Japan', war('anzac', 'japan'), [
      { text: 'the Commonwealth has at least 5 surface warships', pu: 3, test: (s) => Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === 'anzac' && isSurfaceWarship(u.type)).length >= 5 },
      { text: 'the Axis hold none of Dutch New Guinea, New Guinea, New Britain, Java, Celebes and the Solomon Islands', pu: 3,
        test: (s) => count('axis', 'dutch-new-guinea', 'new-guinea', 'new-britain', 'java', 'celebes', 'solomon-islands')(s) === 0 },
    ]),
    ...during('At war with Germany or Italy', war('anzac', 'germany', 'italy'), [
      { text: 'each territory the Commonwealth holds that was an Axis power\'s or a neutral leaning to the Axis (up to 3)', pu: 1, each: true, test: (s) => Math.min(3, wasAxis('anzac', ...AXIS)(s)) },
    ]),
  ],
  france: [],
};

/** Each list by the name rulesets use for it (`objectives` in rules.js). */
export const BONUSES = { standard: STANDARD, bloodbath: BLOODBATH };

/**
 * Power p's objectives as they stand: [{ text, pu, met, each, economy, once }]. `pu` is what it pays now, or what it
 * would pay (for one place, when it pays per place). One that is paid only once is gone from the list after that.
 */
export function bonusStatus(s, p) {
  const R = getRules(s);
  if (!R.bonuses) return [];
  return (BONUSES[R.objectives]?.[p] ?? []).filter((b) => !b.once || !(s.objectivesPaid ?? []).includes(b.once)).map((b) => {
    const n = Number(b.test(s)), pu = typeof b.pu === 'function' ? b.pu(s) : b.pu;
    return { text: b.text, pu: b.each ? pu * (n || 1) : pu, met: n > 0, each: !!b.each, economy: b.economy ?? null, once: b.once ?? null };
  });
}
