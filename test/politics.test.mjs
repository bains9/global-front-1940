// Standard ruleset, audit Section D: declaring war and the political situation (docs/rulesets/standard-audit.md).
// Each test is named after its audit item. Most use a small board of their own with the political tags the rules
// need (theatre, Dutch, North America, US mainland, the US patrol zone); a few check the tags on our real board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rngOf, ids, count } from './helpers.mjs';
import {
  applyAction, newGame, startTurnInfo, atWar, setWar, canDeclareWar, maxMove, bonusStatus, getRules,
} from '../public/engine/index.js';
import { capture } from '../public/engine/conquest.js';
import { useMap, zone, neighbors, isSeaZone } from '../public/engine/map.js';
import { LANDS as REAL_LANDS, SEAS as REAL_SEAS, ADJ, CANALS, TAGS } from '../public/engine/board.js';
import { nearUsMainland, politicsRecord } from '../public/engine/politics.js';
import { brief, play } from '../public/js/dev.js';

const act = (s, a, dice) => applyAction(s, a, { rng: rngOf(dice || []) });
// Make it p's turn in this phase (and round), with p's own start-of-turn record.
const asPower = (s, p, phase = 'combat', round = s.round) => {
  s.turn = s.order.indexOf(p); s.phase = phase; s.round = round; s.turnInfo = startTurnInfo(s); return s;
};
const unit = (s, zid, type, owner) => s.zones[zid].units.find((u) => u.type === type && (!owner || u.owner === owner));
const war = (s, ...pairs) => { for (const [a, b] of pairs) setWar(s, a, b); return s; };
const move = (s, zid, type, owner, to, extra = {}) => act(s, { type: 'move', units: ids(s, zid, type, owner), to, ...extra });

// The politics board (theatre tags as on the standard two-map board):
//   Europe:  A(ger,cap) B(ger) C(fr,cap) E(ussr,cap) R(uk) I(uk,cap London) N(strict) U(usa,cap) Q(uk, North America)
//   Pacific: F(ussr) G(uk) J(jpn,cap) K(china) Y(jpn, Chinese) T(fr) Z(anzac,cap) W(usa, mainland) H(Dutch) P(pro-Allied) M(strict)
const L = (id, owner, theatre, x = {}) => ({ id, name: id, owner, value: x.value ?? 2, theatre, ...x });
const PLANDS = [
  L('A', 'germany', 'europe', { capital: 'germany', vc: 'Berlin', factory: 'major', navalbase: true }),
  L('B', 'germany', 'europe'),
  L('C', 'france', 'europe', { capital: 'france', vc: 'Paris' }),
  L('E', 'ussr', 'europe', { capital: 'ussr', vc: 'Moscow' }),
  L('F', 'ussr', 'pacific'),
  L('R', 'uk', 'europe'),
  L('G', 'uk', 'pacific'),
  L('I', 'uk', 'europe', { capital: 'uk', vc: 'London', navalbase: true }),
  L('N', null, 'europe', { neutral: 'strict', garrison: 1 }),
  L('M', null, 'pacific', { neutral: 'strict', garrison: 1 }),
  L('U', 'usa', 'europe', { capital: 'usa', vc: 'Washington', navalbase: true, northAmerica: true, value: 10 }),
  L('Q', 'uk', 'europe', { northAmerica: true }),
  L('W', 'usa', 'pacific', { northAmerica: true, usMainland: true }),
  L('J', 'japan', 'pacific', { capital: 'japan', vc: 'Tokyo' }),
  L('K', 'china', 'pacific', { china: true }),
  L('Y', 'japan', 'pacific', { china: true }),
  L('T', 'france', 'pacific'),
  L('Z', 'anzac', 'pacific', { capital: 'anzac' }),
  L('H', null, 'pacific', { neutral: 'allies', dutch: true }),
  L('P', null, 'pacific', { neutral: 'allies', garrison: 1 }),
];
const PSEAS = [
  { id: 's1', name: 's1', theatre: 'europe' }, { id: 's2', name: 's2', theatre: 'europe' },
  { id: 'sp', name: 'Patrol Sea', theatre: 'europe', usPatrol: true },
  { id: 's3', name: 's3', theatre: 'pacific' }, { id: 's4', name: 's4', theatre: 'pacific' },
  { id: 's5', name: 's5', theatre: 'pacific' }, { id: 's6', name: 's6', theatre: 'pacific' }, { id: 's7', name: 's7', theatre: 'pacific' },
];
const PEDGES = [['A', 'B'], ['A', 'C'], ['B', 'E'], ['E', 'R'], ['E', 'N'], ['B', 'Y'], ['E', 'F'], ['F', 'G'], ['F', 'M'],
  ['G', 'K'], ['K', 'T'], ['K', 'Y'], ['U', 'Q'], ['J', 'H'], ['J', 'P'],
  ['A', 's1'], ['I', 's1'], ['I', 's2'], ['U', 's2'], ['Q', 's2'], ['s1', 's2'], ['s1', 'sp'], ['s2', 'sp'],
  ['J', 's3'], ['H', 's3'], ['s3', 's4'], ['Z', 's4'], ['s4', 's5'], ['W', 's5'], ['s5', 's6'], ['s6', 's7']];
function polBoard() {
  const adj = {};
  for (const z of [...PLANDS, ...PSEAS]) adj[z.id] = [];
  for (const [a, b] of PEDGES) { adj[a].push(b); adj[b].push(a); }
  useMap({ lands: PLANDS, seas: PSEAS, adj, canals: [] });
}
const pgame = (setup = [], opts = {}) => { polBoard(); return newGame({ setup, ...opts }); };
const realBoard = () => useMap({ lands: REAL_LANDS, seas: REAL_SEAS, adj: ADJ, canals: CANALS, tags: TAGS });

// ---------- D12-D15: declaring war ----------

test('D12: war is declared at the start of combat move, before any unit moves', () => {
  const setup = [['A', 'germany', { infantry: 1 }], ['B', 'germany', { infantry: 2 }]];
  let s = asPower(pgame(setup), 'germany');
  assert.equal(canDeclareWar(s, 'germany', 'ussr'), null);
  const t = move(s, 'A', 'infantry', 'germany', 'C'); // an attack on France
  assert.match(canDeclareWar(t, 'germany', 'ussr'), /before any unit moves/);
  assert.throws(() => act(t, { type: 'declareWar', target: 'ussr' }), /before any unit moves/);
  s = act(s, { type: 'declareWar', target: 'ussr' });
  s = move(s, 'B', 'infantry', 'germany', 'E');
  assert.equal(count(s, 'E', 'infantry', 'germany'), 2);
});

test('D13: a transport already in a zone the declaration just made hostile may load there', () => {
  const setup = [['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }], ['s1', 'ussr', { destroyer: 1 }]];
  let s = asPower(pgame(setup), 'germany');
  s = act(s, { type: 'declareWar', target: 'ussr' });
  s = move(s, 'A', 'infantry', 'germany', 's1');
  assert.equal(unit(s, 's1', 'infantry').on, unit(s, 's1', 'transport').id);
  // A zone hostile since an earlier turn is still closed to loading.
  const t = war(asPower(pgame(setup), 'germany'), ['germany', 'ussr']);
  assert.throws(() => move(t, 'A', 'infantry', 'germany', 's1'), /warships/);
  // So is a transport that sailed into the newly hostile zone after the declaration.
  let u = asPower(pgame([['A', 'germany', { infantry: 1 }], ['s2', 'germany', { transport: 1 }], ['s1', 'ussr', { destroyer: 1 }]]), 'germany');
  u = act(u, { type: 'declareWar', target: 'ussr' });
  u = move(u, 's2', 'transport', 'germany', 's1');
  assert.throws(() => move(u, 'A', 'infantry', 'germany', 's1'), /already in/);
});

test('D14: declarations are recorded as provoked or unprovoked', () => {
  let s = act(asPower(pgame(), 'japan'), { type: 'declareWar', target: 'uk' });
  assert.deepEqual(s.politics.declarations.map(({ by, on, provoked }) => [by, on, provoked]), [['japan', 'uk', false]]);
  assert.match(s.log.find((l) => /declares war/.test(l.msg)).msg, /unprovoked/);
  // The US answering that unprovoked declaration is provoked: a political rule lets it declare because of Japan's act.
  s = act(asPower(s, 'usa'), { type: 'declareWar', target: 'germany' });
  assert.equal(s.politics.declarations.at(-1).provoked, true);
  // A French move into China is an act of war against Japan, so Japan's declaration on France answers it.
  let t = asPower(pgame([['T', 'france', { infantry: 1 }]]), 'france', 'noncombat');
  t = move(t, 'T', 'infantry', 'france', 'K');
  assert.deepEqual(t.politics.acts.map(({ by, against }) => [by, against]), [['france', 'japan']]);
  t = act(asPower(t, 'japan'), { type: 'declareWar', target: 'france' });
  assert.equal(t.politics.declarations.at(-1).provoked, true);
});

test('D15: war between Japan and France is separate from the UK and ANZAC', () => {
  let s = act(asPower(pgame(), 'japan'), { type: 'declareWar', target: 'france' });
  assert.ok(atWar(s, 'japan', 'france'));
  assert.ok(!atWar(s, 'japan', 'uk') && !atWar(s, 'japan', 'anzac'));
  s = act(asPower(pgame(), 'japan'), { type: 'declareWar', target: 'anzac' });
  assert.ok(atWar(s, 'japan', 'uk') && atWar(s, 'japan', 'anzac') && !atWar(s, 'japan', 'france'));
  s = act(asPower(pgame(), 'uk'), { type: 'declareWar', target: 'japan' });
  assert.ok(atWar(s, 'anzac', 'japan') && !atWar(s, 'france', 'japan'));
});

// ---------- D16-D19: what a power at peace may do ----------

test('D16: a power at war with no one makes no combat moves and can\'t touch neutrals', () => {
  const s = asPower(pgame([['U', 'usa', { infantry: 1 }], ['E', 'ussr', { infantry: 2 }], ['F', 'ussr', { infantry: 2 }]]), 'usa');
  assert.throws(() => move(s, 'U', 'infantry', 'usa', 'Q'), /at war with no one/);
  // The Soviet Union at war with Japan only is at war in the Pacific: it may attack a Pacific neutral, not a European one.
  const t = war(asPower(s, 'ussr'), ['ussr', 'japan']);
  assert.throws(() => move(t, 'E', 'infantry', 'ussr', 'N'), /neutral.*only a power at war/);
  assert.equal(t.zones.N.neutral, 'strict');
  assert.equal(count(move(t, 'F', 'infantry', 'ussr', 'M'), 'M', 'infantry', 'ussr'), 2);
});

test('D17: same-side powers share territory and carriers only while both are at war', () => {
  const setup = [['I', 'uk', { fighter: 2 }], ['s2', 'usa', { carrier: 1 }], ['R', 'uk', { infantry: 1 }]];
  const s = asPower(pgame(setup), 'uk', 'noncombat');
  assert.throws(() => move(s, 'I', 'fighter', 'uk', 'U'), /share territory only while both are at war/, 'no landing in US land');
  assert.throws(() => move(s, 'I', 'fighter', 'uk', 's2'), /share carriers only while both are at war/, 'no landing on a US carrier');
  assert.throws(() => move(s, 'R', 'infantry', 'uk', 'E'), /Soviet Union/, 'no entering Soviet land');
  // Once the US and the Soviet Union are at war, all three are open.
  const t = war(asPower(pgame(setup), 'uk', 'noncombat'), ['germany', 'usa'], ['germany', 'ussr']);
  assert.equal(count(move(t, 'I', 'fighter', 'uk', 'U'), 'U', 'fighter', 'uk'), 2);
  assert.equal(count(act(t, { type: 'move', units: ids(t, 'I', 'fighter').slice(0, 1), to: 's2' }), 's2', 'fighter', 'uk'), 1);
  assert.equal(count(move(t, 'R', 'infantry', 'uk', 'E'), 'E', 'infantry', 'uk'), 1);
});

test('D18: the neutral United States uses no one else\'s land or naval bases, and no one uses its own', () => {
  const setup = [['U', 'usa', { infantry: 1 }], ['Q', 'uk', { infantry: 1 }], ['s1', 'usa', { destroyer: 1 }], ['s2', 'uk', { destroyer: 1 }]];
  const s = asPower(pgame(setup), 'usa', 'noncombat');
  assert.throws(() => move(s, 'U', 'infantry', 'usa', 'Q'), /share territory/);
  assert.throws(() => move(asPower(s, 'uk', 'noncombat'), 'Q', 'infantry', 'uk', 'U'), /share territory/);
  assert.equal(maxMove(s, unit(s, 's1', 'destroyer', 'usa'), 's1'), 2, 'no move bonus from the British naval base');
  assert.equal(maxMove(s, unit(s, 's2', 'destroyer', 'uk'), 's2'), 3, 'the UK uses its own base in London');
  const t = pgame([['s2', 'uk', { destroyer: 1 }]]);
  t.zones.I.navalbase = null; // only the US base at Union is beside s2
  assert.equal(maxMove(t, unit(t, 's2', 'destroyer'), 's2'), 2, 'no bonus from the neutral US base');
  war(t, ['germany', 'usa']);
  assert.equal(maxMove(t, unit(t, 's2', 'destroyer'), 's2'), 3, 'open once the US is at war');
});

test('D19: while at peace, US ships keep away from Japanese land, and on the Europe side stay by US land', () => {
  const setup = [['s5', 'usa', { destroyer: 1 }], ['s2', 'usa', { destroyer: 1, transport: 1 }]];
  const s = asPower(pgame(setup), 'usa', 'noncombat');
  assert.throws(() => move(s, 's5', 'destroyer', 'usa', 's3'), /next to Japanese-held territory/);
  assert.equal(count(move(s, 's5', 'destroyer', 'usa', 's4'), 's4', 'destroyer', 'usa'), 1, 'other Pacific zones are fine');
  assert.throws(() => move(s, 's2', 'destroyer', 'usa', 's1'), /only next to US territory/);
  assert.equal(count(move(s, 's2', 'destroyer', 'usa', 'sp'), 'sp', 'destroyer', 'usa'), 1, 'warships may patrol');
  assert.throws(() => move(s, 's2', 'transport', 'usa', 'sp'), /only next to US territory/, 'transports may not');
  // At war with Japan, and with Germany: both limits are gone.
  const t = war(asPower(pgame(setup), 'usa', 'noncombat'), ['japan', 'usa'], ['germany', 'usa']);
  assert.equal(count(move(t, 's5', 'destroyer', 'usa', 's3'), 's3', 'destroyer', 'usa'), 1);
  assert.equal(count(move(t, 's2', 'transport', 'usa', 's1'), 's1', 'transport', 'usa'), 1);
});

test('D19: on our board the US patrol zone is zone 102, one out from the East Coast', () => {
  realBoard();
  const patrol = REAL_SEAS.filter((z) => zone(z.id).usPatrol).map((z) => z.id);
  assert.deepEqual(patrol, ['sz102']);
  assert.ok(neighbors('sz102').includes('sz101') && neighbors('sz102').includes('sz103'));
  for (let n = 1; n <= 128; n++) assert.equal(zone(`sz${n}`).theatre, n <= 63 ? 'pacific' : 'europe', `sz${n}`);
});

// ---------- D20-D23: when each power may declare ----------

test('D20: the United States may declare war only after an Axis act, at the end of its turn 3, or from turn 4', () => {
  const s = asPower(pgame(), 'usa');
  assert.match(canDeclareWar(s, 'usa', 'germany'), /United States may declare war only/);
  assert.match(canDeclareWar(asPower(pgame(), 'usa', 'combat', 3), 'usa', 'japan'), /United States may declare war only/);
  assert.equal(canDeclareWar(asPower(pgame(), 'usa', 'combat', 4), 'usa', 'japan'), null);
  // Turn 3: at the start of collecting income (the end of the placement phase), and then it is at war for its income.
  assert.match(canDeclareWar(asPower(pgame(), 'usa', 'place', 2), 'usa', 'germany'), /start of combat move/);
  realBoard(); // its objectives name real places
  let t = asPower(newGame(), 'usa', 'place', 3);
  assert.ok(bonusStatus(t, 'usa').every((b) => !b.met), 'no at-war objectives at peace');
  t = act(t, { type: 'declareWar', target: 'germany' });
  assert.ok(atWar(t, 'usa', 'germany'));
  assert.deepEqual(bonusStatus(t, 'usa').map((b) => b.met), [true, true, true, true, false], 'its at-war objectives count this turn');
  // Triggers: London taken, a North American territory taken, Japan's unprovoked declaration on the UK or ANZAC.
  const london = pgame(); capture(london, 'I', 'germany');
  assert.equal(canDeclareWar(asPower(london, 'usa'), 'usa', 'italy'), null);
  const canada = pgame(); canada.zones.Q.units = []; capture(canada, 'Q', 'japan');
  assert.equal(canDeclareWar(asPower(canada, 'usa'), 'usa', 'germany'), null);
  let pearl = act(asPower(pgame(), 'japan'), { type: 'declareWar', target: 'anzac' });
  assert.equal(canDeclareWar(asPower(pearl, 'usa'), 'usa', 'japan'), null);
  assert.ok(pearl.log.some((l) => /United States may declare war from its next turn/.test(l.msg)));
  // An Axis declaration on the US frees it against every Axis power.
  pearl = act(asPower(pgame(), 'italy'), { type: 'declareWar', target: 'usa' });
  assert.equal(canDeclareWar(asPower(pearl, 'usa'), 'usa', 'japan'), null);
  // Short War keeps its own round: free from round 3.
  assert.equal(canDeclareWar(asPower(pgame([], { rules: 'blitz' }), 'usa', 'combat', 3), 'usa', 'japan'), null);
});

test('D20: a game saved before these rules gets the US and Soviet triggers its board and log already show', () => {
  polBoard();
  const s = newGame();
  delete s.politics;
  s.zones.I.owner = 'germany'; // London fell under the old rules
  s.log.push({ seq: 1, r: 1, p: 'japan', msg: 'Japan declares war on ANZAC.' });
  assert.equal(canDeclareWar(asPower(s, 'usa'), 'usa', 'germany'), null);
  assert.equal(canDeclareWar(asPower(s, 'ussr'), 'ussr', 'germany'), null);
  assert.deepEqual(politicsRecord(s).declarations.map(({ by, on, provoked }) => [by, on, provoked]), [['japan', 'anzac', false]]);
  assert.equal(s.politics, undefined, 'reading an old game changes nothing');
  // Its first declaration writes the record out, keeping what was read.
  const t = act(asPower(s, 'usa'), { type: 'declareWar', target: 'germany' });
  assert.deepEqual(t.politics.declarations.map(({ by, on }) => [by, on]), [['japan', 'anzac'], ['usa', 'germany']]);
  assert.match(t.politics.ussrMay, /captured London/);
});

test('D21: the Soviet Union may declare on Japan at any time, on Germany or Italy from turn 4 or when provoked in Europe', () => {
  let s = asPower(pgame(), 'ussr');
  assert.equal(canDeclareWar(s, 'ussr', 'japan'), null);
  assert.match(canDeclareWar(s, 'ussr', 'germany'), /before round 4/);
  s = act(asPower(s, 'japan'), { type: 'declareWar', target: 'ussr' });
  assert.match(canDeclareWar(asPower(s, 'ussr'), 'ussr', 'germany'), /before round 4/, 'war with Japan doesn\'t free it in Europe');
  const t = act(asPower(pgame(), 'germany'), { type: 'declareWar', target: 'ussr' });
  assert.equal(canDeclareWar(asPower(t, 'ussr'), 'ussr', 'italy'), null);
  const london = pgame(); capture(london, 'I', 'italy');
  assert.equal(canDeclareWar(asPower(london, 'ussr'), 'ussr', 'germany'), null);
  assert.equal(canDeclareWar(asPower(pgame(), 'ussr', 'combat', 4), 'ussr', 'germany'), null);
});

test('D22: a Soviet Union at war on one half of the board is still a neutral power on the other', () => {
  const setup = [['R', 'uk', { infantry: 1 }], ['G', 'uk', { infantry: 1 }], ['E', 'ussr', { infantry: 1 }], ['F', 'ussr', { infantry: 1 }]];
  // At war with Japan only: the Pacific is open, Europe isn't.
  const s = war(asPower(pgame(setup), 'uk', 'noncombat'), ['ussr', 'japan']);
  assert.equal(count(move(s, 'G', 'infantry', 'uk', 'F'), 'F', 'infantry', 'uk'), 1);
  assert.throws(() => move(s, 'R', 'infantry', 'uk', 'E'), /not at war in Europe/);
  const so = asPower(s, 'ussr', 'noncombat');
  assert.equal(count(move(so, 'F', 'infantry', 'ussr', 'G'), 'G', 'infantry', 'ussr'), 1);
  assert.throws(() => move(so, 'E', 'infantry', 'ussr', 'R'), /not at war in Europe/);
  // At war with Germany only: the reverse.
  const t = war(asPower(pgame(setup), 'uk', 'noncombat'), ['ussr', 'germany']);
  assert.equal(count(move(t, 'R', 'infantry', 'uk', 'E'), 'E', 'infantry', 'uk'), 1);
  assert.throws(() => move(t, 'G', 'infantry', 'uk', 'F'), /not at war in the Pacific/);
});

test('D22: on our board Soviet Siberia east of the Urals is on the Pacific half, the rest on the European half', () => {
  realBoard();
  const soviet = REAL_LANDS.filter((l) => l.owner === 'ussr');
  const pacific = soviet.filter((l) => zone(l.id).theatre === 'pacific').map((l) => l.id).sort();
  assert.deepEqual(pacific, ['amur', 'buryatia', 'evenkia', 'sakha', 'siberia', 'soviet-far-east', 'timguska', 'yakut-ssr', 'yenisey']);
  for (const id of ['moscow', 'urals', 'novosibirsk', 'kazakhstan', 'turkmenistan', 'caucasus', 'west-india', 'central-us', 'prairies']) assert.equal(zone(id).theatre, 'europe', id);
  for (const id of ['india', 'western-us', 'alaska', 'british-columbia', 'mexico', 'hawaii']) assert.equal(zone(id).theatre, 'pacific', id);
  // Every land and sea zone has a theatre, and the victory cities keep theirs.
  assert.ok([...REAL_LANDS, ...REAL_SEAS].every((z) => ['europe', 'pacific'].includes(zone(z.id).theatre)));
  assert.ok(REAL_LANDS.filter((l) => l.vc).every((l) => zone(l.id).theatre === l.theatre));
});

test('D23: China may declare war on Germany or Italy only after a European Axis power declares on it or enters Chinese land', () => {
  let s = asPower(pgame([['B', 'germany', { infantry: 1 }]]), 'china');
  assert.match(canDeclareWar(s, 'china', 'germany'), /China may declare war on Germany or Italy only after/);
  s = asPower(s, 'germany', 'noncombat');
  s = move(s, 'B', 'infantry', 'germany', 'Y'); // into Japanese-held Chinese land
  s = asPower(s, 'china');
  assert.equal(canDeclareWar(s, 'china', 'germany'), null);
  assert.equal(canDeclareWar(s, 'china', 'italy'), null, '"one of those powers": either European Axis power opens both');
  s = act(s, { type: 'declareWar', target: 'germany' });
  assert.ok(atWar(s, 'china', 'germany') && !atWar(s, 'china', 'italy'));
});

// ---------- D24-D27: China, the US coast, Dutch and pro-Allied neutrals ----------

test('D24: the UK, ANZAC and the US keep out of China while at peace with Japan; others entering it commit an act of war', () => {
  const s = asPower(pgame([['G', 'uk', { infantry: 1, fighter: 1 }]]), 'uk', 'noncombat');
  assert.throws(() => move(s, 'G', 'infantry', 'uk', 'K'), /may not move units into or through China while at peace with Japan/);
  assert.throws(() => move(s, 'G', 'fighter', 'uk', 'T'), /through China/, 'nor fly over it');
  const t = war(asPower(pgame([['G', 'uk', { infantry: 1 }]]), 'uk', 'noncombat'), ['uk', 'japan'], ['anzac', 'japan']);
  assert.equal(count(move(t, 'G', 'infantry', 'uk', 'K'), 'K', 'infantry', 'uk'), 1);
  let f = asPower(pgame([['T', 'france', { infantry: 1 }]]), 'france', 'noncombat');
  f = move(f, 'T', 'infantry', 'france', 'K');
  assert.equal(count(f, 'K', 'infantry', 'france'), 1, 'France may enter');
  assert.ok(f.log.some((l) => /Japan treats .*act of war/.test(l.msg)));
});

test('D25: Japanese ships keep 2 sea zones away from the US mainland while at peace with the US', () => {
  const setup = [['s3', 'japan', { destroyer: 2 }]];
  const s = asPower(pgame(setup), 'japan', 'noncombat');
  assert.throws(() => move(s, 's3', 'destroyer', 'japan', 's4'), /within 2 sea zones of the US mainland/);
  const t = war(asPower(pgame(setup), 'japan', 'noncombat'), ['japan', 'usa']);
  assert.equal(count(move(t, 's3', 'destroyer', 'japan', 's4'), 's4', 'destroyer', 'japan'), 2);
  polBoard();
  assert.deepEqual([...nearUsMainland()].sort(), ['s4', 's5', 's6']);
});

test('D25: on our board, the zones Japan must keep out of are those within 2 of Western US and Alaska', () => {
  realBoard();
  const ring1 = ['sz1', 'sz2', 'sz10'];
  const near = nearUsMainland();
  const ring2 = new Set(ring1.flatMap((z) => neighbors(z)).filter((z) => isSeaZone(z) && !ring1.includes(z)));
  assert.deepEqual([...near].sort(), [...ring1, ...ring2].sort());
  assert.deepEqual([...near].sort(), ['sz1', 'sz10', 'sz11', 'sz12', 'sz2', 'sz3', 'sz8', 'sz9']);
  assert.ok(!near.has('sz26'), 'Hawaiian waters are further out');
});

test('D26: Japan may attack Dutch territory only when already at war with both the UK and ANZAC', () => {
  const s = asPower(pgame([['J', 'japan', { infantry: 2 }]]), 'japan');
  assert.throws(() => move(s, 'J', 'infantry', 'japan', 'H'), /Dutch territories only once it is at war with both/);
  let t = act(asPower(pgame([['J', 'japan', { infantry: 2 }]]), 'japan'), { type: 'declareWar', target: 'uk' });
  t = move(t, 'J', 'infantry', 'japan', 'H');
  assert.equal(count(t, 'H', 'infantry', 'japan'), 2);
  assert.ok(!atWar(t, 'japan', 'france'), 'and the attack brings no war of its own');
});

test('D27: an Axis attack on a pro-Allied neutral brings no war with the Western Allies', () => {
  let s = asPower(pgame([['J', 'japan', { infantry: 2 }]]), 'japan');
  s = move(s, 'J', 'infantry', 'japan', 'P');
  assert.ok(!atWar(s, 'japan', 'uk') && !atWar(s, 'japan', 'anzac') && !atWar(s, 'japan', 'france'));
  assert.equal(getRules(s).neutralAttackWar, undefined, 'the old knob is gone');
});

// ---------- the local play-test helper (public/js/dev.js) ----------

/** A stand-in for the game screen's handle, as in dev.test.mjs: the room applies actions through the engine. */
function seat(st) {
  const undo = [];
  const room = {
    game: st,
    async act(a) {
      if (a.type === 'undo') { if (!undo.length) throw new Error('Nothing to undo.'); room.game = undo.pop(); return; }
      const next = applyAction(room.game, a, { rng: rngOf([]) });
      if (['move', 'place', 'buy', 'repair'].includes(a.type)) undo.push(room.game); else undo.length = 0;
      room.game = next;
    },
  };
  return { room, get active() { return room.game.order[room.game.turn]; } };
}

test('D20: the play-test briefing says who a power may declare war on, and why not yet', () => {
  const s = asPower(pgame(), 'usa', 'purchase');
  const text = brief(s, 'usa');
  assert.match(text, /At war with: nobody\. At peace with: germany, japan, italy\./);
  assert.match(text, /May declare war on: nobody\. Not yet: germany, japan, italy: The United States may declare war only/);
  assert.match(text, /At war with no one: no combat moves/);
  assert.match(brief(asPower(pgame(), 'usa', 'purchase', 4), 'usa'), /May declare war on: germany, japan, italy\./);
  assert.match(brief(asPower(pgame(), 'ussr', 'noncombat'), 'ussr'), /May declare war on: japan\. Not yet: germany, italy: The Soviet Union can't declare war on Germany or Italy before round 4/);
});

test('D87: the play-test briefing says what Dutch land is to each power', () => {
  const s = pgame([['J', 'japan', { infantry: 1 }], ['s3', 'anzac', { transport: 1 }], ['s3', 'france', { destroyer: 1 }]]);
  assert.match(brief(asPower(s, 'anzac'), 'anzac'), /DUTCH LAND.*NONCOMBAT.*take control.*\r?\n- H \(H; dutch; 2 PU\): empty/);
  assert.match(brief(asPower(s, 'france'), 'france'), /DUTCH LAND.*friendly/);
  assert.match(brief(asPower(s, 'japan'), 'japan'), /DUTCH LAND.*closed until.*UK and ANZAC.*\n- H /);
  war(s, ['japan', 'uk'], ['japan', 'anzac']);
  assert.match(brief(asPower(s, 'japan'), 'japan'), /ENEMY TERRITORY[^]*- H \(H; dutch; 2 PU\): empty/);
  const t = pgame([['s3', 'anzac', { transport: 1 }]], { rules: 'lhtr' });
  assert.match(brief(asPower(t, 'anzac'), 'anzac'), /DUTCH LAND.*take control/, 'where neutrals are closed too');
});

test('D20: a US WAR order in its turn 3 waits for the end of placement, and its income counts the war', async () => {
  realBoard();
  const gf = seat(asPower(newGame({ setup: [['eastern-us', 'usa', { infantry: 1 }]] }), 'usa', 'purchase', 3));
  const report = await play(gf, 'WAR: germany');
  assert.ok(report.some((l) => l.startsWith('HELD: war on germany')), report.join('\n'));
  assert.ok(report.includes('ok: war on germany (before collecting income)'), report.join('\n'));
  const s = gf.room.game;
  assert.ok(atWar(s, 'usa', 'germany') && !atWar(s, 'usa', 'japan'));
  assert.ok(s.log.some((l) => /United States collects \d+ PUs \(incl\. 25 bonus\)/.test(l.msg)), 'its at-war objectives are paid (D78)');
});
