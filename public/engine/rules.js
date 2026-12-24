// Selectable rulesets. A game stores its ruleset id and options; the engine reads every
// unit value and special rule through getRules(state), so a ruleset is data, not code.
import { UNITS, FACILITIES, EXTRA_UNITS } from './units.js';

const base = {
  units: UNITS,
  facilities: FACILITIES,
  bonuses: true,          // national objectives
  objectives: 'standard', // ...which list of them (bonuses.js BONUSES, audit D75-D83)
  scramble: true,         // fighters at an air base defend the next sea zone
  // Victory (audit D05-D08). Standard: the Axis need 8 victory cities in Europe or 6 in the Pacific (the theatre
  // is the `theatre` tag on each city in the board data); the Allies need all three Axis capitals.
  vcTheatres: { europe: 8, pacific: 6 }, // Axis win holding this many cities in either theatre (null: count the whole board)
  axisVcTarget: 13,       // with vcTheatres null: Axis win holding this many victory cities on the whole board
  alliesCapitals: 3,      // Allies win holding this many Axis capitals
  victoryHold: true,      // a target must be held for a full round, to the next turn of the power that reached it (false: checked at the end of each round)
  victoryOwnCapital: { axis: ['germany', 'italy', 'japan'], allies: ['usa', 'uk', 'france', 'ussr'] }, // the winners must also hold one of these powers' capitals (null: not needed)
  usaFreeRound: 4,        // first round the USA may declare war without an Axis act (politics.js, audit D20)
  usaIncomeWarRound: 3,   // ...and in this round it may declare at the end of its turn, before collecting income
  ussrFreeRound: 4,       // first round the Soviet Union may declare on Germany or Italy unprovoked (D21)
  chinaUnits: ['infantry'],
  chinaRoadUnits: ['artillery'], // what China may also buy while the Burma Road is open (audit D89)
  chinaAlso: ['kwangtung', 'burma'], // the only land outside China (the `china` flag) that Chinese units may enter (audit D91)
  chinaAlsoNeedsWar: false,     // ...only once Japan is at war with the UK
  chinaFlyAtSea: false,         // China's planes may fly over the sea zones beside the land it may enter
  chineseOrigin: true,          // land with the `china` flag is originally Chinese, whoever holds it at the start (audit D95)
  minorFactoryMinValue: 2,
  majorFactoryMinValue: 3,
  islandFactories: false,       // factories may be built on islands (audit D72)
  // Switches the classic-style rulesets turn off or change.
  bases: true,                  // air and naval bases exist
  politics: true,               // war must be declared; false = every Axis/Allied pair at war from the start
  neutrals: true,               // neutral territories may be attacked (false = impassable; Dutch land is no neutral, so it stays open)
  transportsDefenseless: true,  // transports don't fight and are taken last
  aaMode: 'limited',            // 'limited': up to 3 shots per gun, one per plane; 'each': one die per plane, however many guns
  sbr: 'damage',                // 'damage': bombing damages factories/bases; 'treasury': the owner loses PUs
  order: null,                  // turn order (null = powers.js ORDER)
  startPus: null,               // { power: PUs } fixed starting treasuries (null = starting income)
  powerNames: null,             // { power: { name, adj, code } } renamed seats
  warLinks: [['uk', 'anzac']],  // war with one member of a group is war with all of them (France stands alone, D15)
  mongoliaPact: true,           // the Soviet-Mongolian Defense Pact (audit D66)
  dutchGuardians: ['uk', 'anzac'], // powers that take control of Dutch land by moving in (audit D87); null = Dutch land is an ordinary neutral
  economies: { uk: { europe: 'united-kingdom', pacific: 'india' } }, // powers with two treasuries, and each one's capital (audit D85); null: everyone has one
  frenchBonus: 12,              // PUs of French units placed in Paris the first time it is freed (audit D86); 0: none
  convoys: 'dice',              // enemy ships in convoy zones cut income (convoy.js, audit D84): 'dice', 'choice' (the raiders may take 1 PU a unit instead), or null
  capturers: ['infantry', 'artillery', 'mech', 'tank'], // unit types that can take territory, by force or by moving in
  captureAA: false,             // AA guns don't take hits in land battles and change hands with the territory
  baseOpMaxDmg: 2,              // an air/naval base works while its damage is at most this
  mechBlitzPairs: true,         // a mech blitzes only paired one to one with a tank (audit D33; false: any tank in the group)
  blitzStopFacilities: true,    // a factory or base in enemy territory stops a blitz (audit D34)
  fleeShipsOnly: false,         // who must fight or leave a sea zone with enemy warships, and may use combat move to get away (audit D28, D30):
                                // false: planes too, and from lone enemy subs and transports as well; true: only ships, and only from warships
  stayedRetreatAnywhere: false, // attacking ships that never moved may retreat to any adjacent zone without enemy ships (false: only along a way they came)
  landingGuardArmed: false,     // the warship a landing past ignored submarines needs must have an attack value (audit D35)
  canalsHeldAtStart: true,      // a canal opens only if its territories were held at the start of the turn too (audit D01)
  battleOrder: true,            // bombing raids, then landings with their sea battles, then the rest (audit D47); false: any order but a landing's own sea battle
  transportPairs: false,        // one transport of each pair defends at 1
  bbCruiser: false,             // a cruiser paired with a battleship defends at 4
  loneTransportOnly: false,     // only a single lone transport is sunk without dice (else any all-transport group)
  raidEscorts: true,            // fighters may escort a bombing raid, and the defender's may meet it in an air battle first (audit D49)
  sbrBonus: 2,                  // added to each strategic bomber's damage die
  unitMap: null,                // replace setup unit types missing from this ruleset, e.g. { mech: 'infantry' }
  facilityMap: null,            // replace setup factory sizes, e.g. { major: 'minor' }
  factoryOutput: 'size',        // 'size': a factory places its size's output; 'value': up to its territory's value
  unplaced: 'refund',           // units bought and not placed by the end of the turn: 'refund' (audit D09), 'lose', or 'keep' for a later turn
  alliesVcTarget: null,         // Allies also win holding this many victory cities (null: capitals only)
  worldDomination: false,       // both sides need every victory city
  victoryPoints: false,         // the Axis need points from cities and objectives when the last round (`gameRounds`) ends (points.js)
  hostOptions: ['bonuses', 'scramble'], // the OPTIONS a host may change in this ruleset (audit D94)
  aaByType: false,              // AA dice are rolled per plane type; a hit only takes a plane of that type
  raidAA: 'facility',           // 'facility': a raided target fires its own AA; 'gun': only an AA gun there fires
  aaToNewOwner: false,          // a captured AA gun goes to the territory's new owner (so a liberated one goes home)
  capturedAAWaits: false,       // a captured AA gun can't move the turn it is taken
  bombarders: null,             // unit types that bombard (null: battleships and cruisers)
  bombardCap: true,             // at most one bombarding ship per unit landed
  bombardFirstStrike: false,    // units hit by bombardment are removed before they fire back
  bbRepair: 'turn',             // 'turn': repaired at the owner's turn start (by a naval base); 'battle': as each battle ends
  subMode: 'surprise',          // 'surprise': a destroyer cancels the sub strike; 'lhtr': subs always fire first, a destroyer lets victims fire back
  airHitsSubs: false,           // planes may hit subs without a destroyer on their side
  submergeAfterRound: false,    // subs submerge only after a round, and the attacker may pick which
  seaHostile: 'warships',       // 'warships': surface warships block a sea zone; 'any': any enemy unit but a submerged sub
  ncSubs: 'enter',              // subs in non-combat: 'enter' hostile zones and pass them, stopping at an enemy destroyer (audit D67);
                                // 'pass': pass hostile zones with no destroyer, but never end in one (LHTR)
  kamikazes: 6,                 // Japan's kamikaze strikes for the game (audit D48)
  kamikazeOn: 'attack',         // drawn by an attack on Japanese units in a marked zone or a landing from one; 'entry': by any ships that sail into one
  kamikazeStopsBombard: true,   // a strike in a zone, hit or miss, stops shore bombardment from it
  kamikazeLocked: false,        // none until the Allies take one of five islands, or Japan's income falls to 36 after reaching 37
  overlandRetreat: true,        // from a landing, what came by land may retreat, and the planes with it (audit D51); false: only the planes, on their own
};

export const RULESETS = {
  standard: {
    ...base,
    id: 'standard',
    name: 'Standard 1940',
    blurb: 'The full war from summer 1940: nine powers, bonus objectives, scrambling, neutrals.',
  },
  blitz: {
    ...base,
    id: 'blitz',
    name: 'Short War',
    blurb: 'A faster game: Axis win with 11 victory cities, Allies with any 1 Axis capital. US and USSR free to act from round 3.',
    vcTheatres: null, // its own target: 11 cities anywhere on the board
    axisVcTarget: 11,
    alliesCapitals: 1,
    usaFreeRound: 3,
    ussrFreeRound: 3,
    hostOptions: ['bonuses', 'scramble', 'axisVcTarget'],
  },
};

// Bloodbath (docs/rulesets/bloodbath.md). First cut: the points scorecard, research, blockades,
// railways and scripted politics are still to come, so this plays as BBR combat on the standard victory.
const BBR_UNITS = {
  ...UNITS,
  bomber: { ...UNITS.bomber, att: 2, dice: 2, oneRound: true },
  cavalry: { ...EXTRA_UNITS.cavalry, buyers: ['china'] }, // the USSR fields cavalry from setup only
};
const BBR_FACILITIES = {
  ...FACILITIES,
  minor: { ...FACILITIES.minor, maxDmgBy: { tactical: 0, bomber: 10 } },
  major: { ...FACILITIES.major, maxDmgBy: { tactical: 0, bomber: 20 } },
  airbase: { ...FACILITIES.airbase, maxDmgBy: { tactical: 6, bomber: 10 } },
  navalbase: { ...FACILITIES.navalbase, maxDmgBy: { tactical: 6, bomber: 10 } },
};
RULESETS.bloodbath = {
  ...base,
  id: 'bloodbath',
  name: 'Bloodbath (BBR)',
  preview: true,
  blurb: 'Early version: Bloodbath combat (cavalry, two-dice bombers, paired transports, captured AA, stricter blitz and bases). The Axis need 12 points after 8 rounds. Research and blockades are still to come.',
  units: BBR_UNITS,
  facilities: BBR_FACILITIES,
  order: ['germany', 'japan', 'usa', 'uk', 'china', 'italy', 'anzac', 'france', 'ussr'],
  startPus: { germany: 30, japan: 26, usa: 52, uk: 39, china: 12, italy: 11, anzac: 16, france: 19, ussr: 37 },
  powerNames: { anzac: { name: 'Commonwealth', adj: 'Commonwealth', code: 'CW' } },
  capturers: ['infantry', 'artillery', 'mech', 'tank', 'cavalry'],
  captureAA: true,
  baseOpMaxDmg: 0,
  mechBlitzPairs: true,
  blitzStopFacilities: true,
  landingGuardArmed: true, // bloodbath.md 4.8
  fleeShipsOnly: true,     // bloodbath.md 4.6, 4.12
  canalsHeldAtStart: true,
  transportPairs: true,
  bbCruiser: true,
  loneTransportOnly: true,
  kamikazeOn: 'entry',     // bloodbath.md 4.9
  kamikazeStopsBombard: false,
  kamikazeLocked: true,
  // Points counted at the end of the last round, or a capital held for a full round before that (points.js, bloodbath.md 4.19).
  victoryPoints: true,
  gameRounds: 8,
  vcTheatres: null,
  alliesCapitals: null,
  victoryHold: true,
  victoryOwnCapital: null,
  hostOptions: ['bonuses', 'scramble', 'gameRounds'],
  objectives: 'bloodbath', // its own list (bloodbath.md 4.18)
  convoys: 'choice',       // and no damaged battleships or submerged subs (bloodbath.md 4.17)
  economies: null,         // the UK has one treasury; its cap on the Pacific side is N23, still to come (bloodbath.md 4.15)
  chinaUnits: ['infantry', 'cavalry'],
  chinaAlso: ['kwangtung', 'burma', 'shan-state', 'thailand', 'malaya', 'french-indochina'], // bloodbath.md 4.15
  chinaAlsoNeedsWar: true,
  chinaFlyAtSea: true,
};

// Tournament rules (docs/rulesets/lhtr.md). First cut: units, factories, AA, bombing, bombardment, subs and
// sea rules, city victory. Fly-over AA, research and national advantages are still to come.
const { mech, tactical, cruiser, ...LHTR_KEEP } = UNITS;
const LHTR_UNITS = {
  ...LHTR_KEEP,
  tank: { ...UNITS.tank, cost: 5 },
  bomber: { ...UNITS.bomber, name: 'Bomber', cost: 15 },
  battleship: { ...UNITS.battleship, cost: 24 },
  carrier: { ...UNITS.carrier, att: 1, def: 3, hits: 1 },
  destroyer: { ...UNITS.destroyer, cost: 12, att: 3, def: 3 },
  submarine: { ...UNITS.submarine, cost: 8, def: 2 },
  transport: { ...UNITS.transport, cost: 8, def: 1 },
};
void mech; void tactical; void cruiser;
RULESETS.lhtr = {
  ...base,
  id: 'lhtr',
  name: 'Tournament Rules (LHTR)',
  preview: true,
  blurb: 'Early version: Revised-style units and combat on our map. Everyone is at war from the start, neutrals are closed, factories build up to their territory\'s value, bombing costs PUs, subs strike first. Research and national advantages are still to come.',
  units: LHTR_UNITS,
  facilities: { minor: { name: 'Industrial Complex', cost: 15, output: 0, maxDmg: 0 } },
  facilityMap: { major: 'minor' },
  factoryOutput: 'value',
  unplaced: 'lose',
  unitMap: { mech: 'infantry', tactical: 'fighter', cruiser: 'destroyer' },
  bonuses: false,
  scramble: false,
  bases: false,
  politics: false,
  neutrals: false,
  mongoliaPact: false,
  chineseOrigin: false,    // a territory's original owner is its printed owner (lhtr.md, "Terms used here")
  economies: null,         // one treasury and one capital, London (lhtr.md, "The UK's money": left open)
  convoys: null,           // its economic war is the bombing raid alone
  transportsDefenseless: false,
  aaMode: 'each',
  sbr: 'treasury',
  sbrBonus: 0,
  raidEscorts: false,      // lhtr.md 4.7: only bombers and AA guns take part
  capturers: ['infantry', 'artillery', 'tank'],
  captureAA: true,
  blitzStopFacilities: true,
  fleeShipsOnly: true,     // lhtr.md 4.5, 4.8
  stayedRetreatAnywhere: true, // lhtr.md 4.5, sea retreat
  canalsHeldAtStart: true,
  minorFactoryMinValue: 1,
  islandFactories: true,   // lhtr.md 4.9: the only limits are its value, holding it since the turn began, and one per territory
  vcTheatres: null,        // victory cities only, counted on the whole board at the end of a round (lhtr.md 4.11)
  alliesCapitals: null,
  alliesVcTarget: 17,
  victoryHold: false,
  victoryOwnCapital: null,
  hostOptions: ['worldDomination', 'axisVcTarget', 'alliesVcTarget'],
  aaByType: true,
  raidAA: 'gun',
  aaToNewOwner: true,
  capturedAAWaits: true,
  bombarders: ['battleship'],
  bombardCap: false,
  bombardFirstStrike: true,
  bbRepair: 'battle',
  subMode: 'lhtr',
  airHitsSubs: true,
  submergeAfterRound: true,
  seaHostile: 'any',
  ncSubs: 'pass',
  battleOrder: false,      // lhtr.md 4.2
  kamikazes: 0,            // not in LHTR: Japan's planes get their own advantage there (lhtr.md 4.13)
  overlandRetreat: false,  // lhtr.md 4.6
};

// Options a host may change when creating a game (on top of the chosen ruleset, which lists the ones it allows).
export const OPTIONS = {
  // `off`: what to call a game with this core rule switched off (a house rule, audit D94)
  bonuses: { label: 'National objectives', type: 'bool', default: true, off: 'no national objectives' },
  scramble: { label: 'Fighters scramble from air bases', type: 'bool', default: true, off: 'no scrambling' },
  axisVcTarget: { label: 'Victory cities the Axis need', type: 'int', min: 8, max: 19 },
  alliesVcTarget: { label: 'Victory cities the Allies need', type: 'int', min: 8, max: 19 },
  gameRounds: { label: 'Rounds to play', type: 'choice', default: 8, choices: { 8: '8 rounds: the Axis need 12 points', 9: '9 rounds: the Axis need 13 points', 10: '10 rounds: the Axis need 14 points' } },
  worldDomination: { label: 'World Domination: either side needs every victory city', type: 'bool', default: false },
};

/** Is this the id of a ruleset? Ids and options come from a player's browser, so only the game's own names count. */
export const hasRuleset = (id) => typeof id === 'string' && Object.hasOwn(RULESETS, id);
const ruleset = (id) => (hasRuleset(id) ? RULESETS[id] : RULESETS.standard);

/** A host's options as the game keeps them: only the ones it has (OPTIONS), each as its own kind of value. The rest is dropped. */
export function cleanOptions(options) {
  const out = {};
  if (typeof options !== 'object' || options === null) return out;
  for (const [k, spec] of Object.entries(OPTIONS)) {
    if (!Object.hasOwn(options, k)) continue;
    const v = options[k], number = (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(+v);
    if (spec.type === 'bool' && typeof v === 'boolean') out[k] = v;
    if (spec.type === 'choice' && number && Object.hasOwn(spec.choices, String(+v))) out[k] = +v;
    if (spec.type === 'int' && number) out[k] = Math.max(spec.min, Math.min(spec.max, Math.round(+v)));
  }
  return out;
}

export function makeRules(id = 'standard', options = {}) {
  const r = ruleset(id);
  const out = { ...r };
  for (const [k, spec] of Object.entries(OPTIONS)) {
    if (options[k] === undefined || !r.hostOptions.includes(k)) continue;
    if (spec.type === 'bool') out[k] = !!options[k];
    if (spec.type === 'choice') out[k] = Object.hasOwn(spec.choices, options[k]) ? +options[k] : r[k];
    if (spec.type === 'int') out[k] = Math.max(spec.min, Math.min(spec.max, Math.round(+options[k] || r[k])));
  }
  return out;
}

export const HOUSE_NOTE = 'These are part of the standard rules: a game with one switched off is played with a house rule.';
/** The core rules of its ruleset a host has switched off, in words. */
export const houseRules = (id = 'standard', options = {}) =>
  ruleset(id).hostOptions.filter((k) => OPTIONS[k].off && (options?.[k] ?? true) === false).map((k) => OPTIONS[k].off);

const cache = new WeakMap();
export function getRules(state) {
  let r = cache.get(state);
  if (!r) { r = makeRules(state.rules, state.options); cache.set(state, r); }
  return r;
}

export const stat = (state, type) => getRules(state).units[type];
