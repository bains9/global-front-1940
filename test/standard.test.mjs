// Standard ruleset: fixes from the rules audit (docs/rulesets/standard-audit.md). Each test is named after its item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, rngOf, ids, count, LANDS, SEAS, again } from './helpers.mjs';
import {
  applyAction, newGame, victoryStatus, startTurnInfo, originalOwner, placeSpots, destinations, joining, landRelation, setWar, bonusStatus, incomeFor,
  maxMove, retreatOptions, attackers, defenders, factoryOutput, battleBlock, kamikazesLeft, landingDistances, income, economies, economyOf, capitalHeld, canLand, crashCheck,
} from '../public/engine/index.js';
import { capture, joinPower, attackNeutral } from '../public/engine/conquest.js';
import { upgradeState } from '../public/engine/upgrade.js';
import { RULESETS, getRules, houseRules, makeRules } from '../public/engine/rules.js';
import { useMap, zone, capitalZone, isIsland, neighbors } from '../public/engine/map.js';
import { landingInReach } from '../public/engine/move.js';
import { LANDS as REAL_LANDS, SEAS as REAL_SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';

const act = (s, a, dice) => applyAction(s, a, { rng: rngOf(dice || []) });
// Make it p's turn in this phase, with p's own start-of-turn record.
const asPower = (s, p, phase = 'combat') => { s.turn = s.order.indexOf(p); s.phase = phase; s.turnInfo = startTurnInfo(s); return s; };
const unit = (s, zid, type, owner) => s.zones[zid].units.find((u) => u.type === type && (!owner || u.owner === owner));

// The helpers' test board plus extra land, canals or edges.
function board({ lands = [], edges = [], canals = [] } = {}) {
  const all = [...LANDS, ...lands];
  const EDGES = [['A', 'B'], ['A', 'C'], ['B', 'E'], ['C', 'D'], ['D', 'N'], ['B', 'N'],
    ['A', 's1'], ['C', 's1'], ['I', 's1'], ['I', 's2'], ['D', 's2'], ['s1', 's2'], ['s2', 's3'], ['J', 's3'], ...edges];
  const adj = {};
  for (const z of [...all, ...SEAS]) adj[z.id] = [];
  for (const [a, b] of EDGES) { adj[a].push(b); adj[b].push(a); }
  useMap({ lands: all, seas: SEAS, adj, canals });
}

// ---------- A. Canals, straits and impassable land ----------

const CANAL = { id: 'k', name: 'Test Canal', seas: ['s1', 's2'], control: ['D'] };

test('D01: a ship can\'t use a canal in the turn its side takes it, only from the next turn', () => {
  board({ canals: [CANAL] });
  let s = newGame({ setup: [['A', 'germany', { tank: 1 }], ['s1', 'germany', { destroyer: 1 }]] });
  s.zones.C.factory = null; // a factory would stop the blitz (D34)
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'move', units: ids(s, 'A', 'tank'), to: 'D' }); // blitz through empty Charlie into empty Delta
  s = act(s, { type: 'endPhase' }); // no battles: straight to non-combat
  assert.equal(s.zones.D.owner, 'germany');
  assert.throws(() => act(s, { type: 'move', units: ids(s, 's1', 'destroyer'), to: 's2' }), /Test Canal.*taken this turn.*next turn/);
  // Germany's next turn: held since the start of it, so the canal is open.
  let t = asPower(s, 'germany', 'noncombat');
  t = act(t, { type: 'move', units: ids(t, 's1', 'destroyer'), to: 's2' });
  assert.equal(count(t, 's2', 'destroyer', 'germany'), 1);
});

test('D02: submarines pass the Strait of Gibraltar whoever holds it; other ships don\'t', () => {
  board({ canals: [{ ...CANAL, name: 'Test Strait', subsPass: true }] });
  const s = asPower(newGame({ setup: [['s1', 'germany', { submarine: 1, destroyer: 1 }]] }), 'germany', 'noncombat');
  const t = act(s, { type: 'move', units: ids(s, 's1', 'submarine'), to: 's2' });
  assert.equal(count(t, 's2', 'submarine', 'germany'), 1, 'French-held strait, German sub');
  assert.throws(() => act(s, { type: 'move', units: ids(s, 's1', 'destroyer'), to: 's2' }), /Test Strait/);
  board({ canals: [CANAL] });
  const u = asPower(newGame({ setup: [['s1', 'germany', { submarine: 1 }]] }), 'germany', 'noncombat');
  assert.throws(() => act(u, { type: 'move', units: ids(u, 's1', 'submarine'), to: 's2' }), /Test Canal/, 'only a strait marked for subs');
  // On our board: a German sub slips through British-held Gibraltar; the other canals and straits aren't marked.
  useMap({ lands: REAL_LANDS, seas: REAL_SEAS, adj: ADJ, canals: CANALS });
  assert.deepEqual(CANALS.filter((c) => c.subsPass).map((c) => c.id), ['gibraltar']);
  const [cadiz, alboran] = ['Gulf of Cadiz', 'Alboran Sea'].map((n) => REAL_SEAS.find((z) => z.name === n).id);
  const g = asPower(newGame({ setup: [[cadiz, 'germany', { submarine: 1, destroyer: 1 }]] }), 'germany', 'noncombat');
  assert.equal(g.zones.gibraltar.owner, 'uk');
  assert.equal(count(act(g, { type: 'move', units: ids(g, cadiz, 'submarine'), to: alboran }), alboran, 'submarine'), 1);
  assert.throws(() => act(g, { type: 'move', units: ids(g, cadiz, 'destroyer'), to: alboran }), /Strait of Gibraltar/);
});

test('D03: a canal held by a power you are not at war with asks its permission, which is refused to the other side', () => {
  board({ canals: [CANAL] });
  const setup = [['s1', 'japan', { destroyer: 1 }], ['s1', 'uk', { destroyer: 1 }]];
  const s = asPower(newGame({ setup }), 'japan', 'noncombat');
  assert.throws(() => act(s, { type: 'move', units: ids(s, 's1', 'destroyer', 'japan'), to: 's2' }), /France.*refuses/);
  const t = asPower(newGame({ setup }), 'uk', 'noncombat');
  assert.equal(count(act(t, { type: 'move', units: ids(t, 's1', 'destroyer', 'uk'), to: 's2' }), 's2', 'destroyer', 'uk'), 1, 'France lets its own side through');
});

test('D04: an impassable territory can\'t be entered by any unit', () => {
  board({ lands: [{ id: 'P', name: 'Peaks', owner: null, value: 0, impassable: true }], edges: [['A', 'P'], ['P', 'E']] });
  let s = newGame({ setup: [['A', 'germany', { infantry: 1, fighter: 1 }]] });
  assert.equal(s.zones.P.neutral, null, 'not a neutral to attack');
  s = act(s, { type: 'endPhase' });
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 'P' }), /can't/);
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'A', 'fighter'), to: 'P' }), /can't/);
});

// ---------- B. How the war is won (on our real board) ----------

const realBoard = () => useMap({ lands: REAL_LANDS, seas: REAL_SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
const CITY = Object.fromEntries(REAL_LANDS.filter((l) => l.vc).map((l) => [l.vc, l.id]));
const give = (s, cities, p) => { for (const c of cities) s.zones[CITY[c]].owner = p; return s; };
const passTurn = (s) => { s.phase = 'place'; return act(s, { type: 'endPhase', confirm: true }); };
const passTurns = (s, n) => { for (let i = 0; i < n; i++) s = passTurn(s); return s; };

test('D05: victory cities are counted per theatre: 11 in Europe, 8 in the Pacific', () => {
  realBoard();
  const s = newGame({ setup: SETUP });
  const v = victoryStatus(s);
  assert.deepEqual(v.theatres.map((t) => [t.id, t.held, t.total, t.target]), [['europe', 3, 11, 8], ['pacific', 2, 8, 6]]);
  const pacific = REAL_LANDS.filter((l) => l.vc && l.theatre === 'pacific').map((l) => l.vc).sort();
  assert.deepEqual(pacific, ['Calcutta', 'Hong Kong', 'Honolulu', 'Manila', 'San Francisco', 'Shanghai', 'Sydney', 'Tokyo']);
  assert.ok(REAL_LANDS.filter((l) => l.vc).every((l) => l.theatre === 'europe' || l.theatre === 'pacific'));
});

test('D05: the Axis win with 8 cities in Europe, or 6 in the Pacific; 12 spread over both is not enough', () => {
  realBoard();
  // 7 in Europe and 5 in the Pacific: no theatre reached.
  let s = give(newGame({ setup: SETUP }), ['Paris', 'London', 'Leningrad', 'Moscow', 'Manila', 'Hong Kong', 'Calcutta'], 'germany');
  s = passTurns(s, 10);
  assert.equal(s.winner, null);
  // 8 in Europe (Berlin, Warsaw, Rome + 5).
  s = give(newGame({ setup: SETUP }), ['Paris', 'London', 'Leningrad', 'Moscow', 'Stalingrad'], 'germany');
  s = passTurns(s, 10);
  assert.equal(s.winner, 'axis');
  // 6 in the Pacific (Tokyo, Shanghai + 4).
  s = asPower(newGame({ setup: SETUP }), 'japan', 'purchase');
  s = give(s, ['Manila', 'Hong Kong', 'Calcutta', 'Sydney'], 'japan');
  s = passTurns(s, 10);
  assert.equal(s.winner, 'axis');
});

test('D06: the Allies need all three Axis capitals', () => {
  realBoard();
  let s = asPower(give(newGame({ setup: SETUP }), ['Berlin', 'Rome'], 'uk'), 'uk', 'purchase');
  s = passTurns(s, 10);
  assert.equal(s.winner, null, 'two capitals are not enough');
  s = asPower(give(newGame({ setup: SETUP }), ['Berlin', 'Rome', 'Tokyo'], 'uk'), 'uk', 'purchase');
  s = passTurns(s, 10);
  assert.equal(s.winner, 'allies');
});

test('D07: the target must be held for a full round, to the next turn of the power that reached it', () => {
  realBoard();
  const take = () => give(newGame({ setup: SETUP }), ['Paris', 'London', 'Leningrad', 'Moscow', 'Stalingrad'], 'germany');
  let s = passTurn(take()); // Germany reaches 8 in Europe
  assert.deepEqual(s.victoryClaims, { axis: { by: 'germany', round: 1 } });
  assert.match(s.log.at(-1).msg, /The Axis hold 8 victory cities in Europe: they win .* at the end of Germany's next turn/);
  s = passTurns(s, 8); // the rest of round 1: the old check would have ended the game here
  assert.equal(s.winner, null);
  assert.equal(s.round, 2);
  s = passTurn(s); // the end of Germany's next turn
  assert.equal(s.winner, 'axis');
  assert.equal(s.endRound, 2);
  // Every enemy gets a turn to answer: the Soviet Union retakes Moscow and the claim is gone.
  s = passTurn(take());
  s = give(s, ['Moscow'], 'ussr');
  s = passTurns(s, 9);
  assert.equal(s.winner, null);
  assert.deepEqual(s.victoryClaims, {});
  // A capital taken by France, the last power in the round, is still answered by every Axis power.
  s = asPower(give(newGame({ setup: SETUP }), ['Berlin', 'Rome', 'Tokyo'], 'uk'), 'france', 'purchase');
  s = passTurn(s);
  assert.equal(s.winner, null, 'no win at the end of the round France took it');
  s = passTurns(s, 8);
  assert.equal(s.winner, null);
  s = passTurn(s);
  assert.equal(s.winner, 'allies');
});

test('D08: the winning side must also hold one of its own capitals', () => {
  realBoard();
  let s = give(newGame({ setup: SETUP }), ['Paris', 'London', 'Leningrad', 'Moscow', 'Stalingrad', 'Cairo', 'Washington', 'Ottawa'], 'germany');
  s = give(s, ['Berlin', 'Rome'], 'uk');
  s = give(s, ['Tokyo'], 'usa');
  // The Axis hold 9 European cities but none of Berlin, Rome, Tokyo; the Allies hold all three Axis capitals
  // but none of Washington, London, Paris, Moscow. Both have held their targets for a full round.
  s = passTurns(s, 10);
  assert.equal(s.winner, null);
  assert.deepEqual(Object.keys(s.victoryClaims).sort(), ['allies', 'axis']);
  // Italy retakes Rome during the round: at its end (Germany's turn) the Axis hold a capital too, and win.
  s = asPower(s, 'italy', 'purchase');
  s = give(s, ['Rome'], 'italy');
  s = passTurns(s, 3); // Italy, ANZAC, France
  assert.equal(s.winner, null);
  s = passTurn(s); // Germany
  assert.equal(s.winner, 'axis', 'with Rome back by the end of the round, the Axis win');
});

test('D05-D08: Short War keeps its own targets; Bloodbath counts points', () => {
  realBoard();
  const blitz = victoryStatus(newGame({ rules: 'blitz', setup: SETUP }));
  assert.deepEqual([blitz.theatres, blitz.axisVcTarget, blitz.alliesCapitals], [null, 11, 1]);
  const bbr = victoryStatus(newGame({ rules: 'bloodbath', setup: SETUP }));
  assert.deepEqual([bbr.theatres, bbr.points.target, bbr.points.rounds], [null, 12, 8]); // test/points.test.mjs has the rest
});

// ---------- C. Purchase and repair ----------

test('D09: units bought but not placed are refunded at the end of the turn', () => {
  let s = game();
  s.powers.germany.pus = 100;
  s = act(s, { type: 'buy', units: { infantry: 12 } }); // 36 PUs; Alpha's major factory places 10
  while (s.phase !== 'place') s = act(s, { type: 'endPhase' });
  for (let i = 0; i < 10; i++) s = act(s, { type: 'place', unit: 'infantry', zone: 'A' });
  assert.throws(() => act(s, { type: 'place', unit: 'infantry', zone: 'A' }), /full.*refunded/);
  assert.throws(() => act(s, { type: 'endPhase' }), /UNPLACED:2 units .*refunded \(6 PUs\)/);
  s = act(s, { type: 'endPhase', confirm: true });
  assert.deepEqual(s.powers.germany.unplaced, {});
  assert.equal(s.powers.germany.pus, 100 - 36 + 6 + 7 + 5, 'refund plus income and trade with the Soviet Union (D75)');
  assert.ok(s.log.some((l) => /2 Infantry .*refunded/.test(l.msg)));
});

test('D10: a power without its capital skips repair and placement too', () => {
  let s = game([['s1', 'germany', { battleship: 1 }]]);
  s.zones.A.owner = 'france'; // Berlin is taken
  s.zones.B.factory = { size: 'minor', dmg: 2 };
  s.powers.germany.pus = 20;
  s.powers.germany.unplaced = { infantry: 1 }; // left from a game saved under the old rules
  assert.throws(() => act(s, { type: 'repair', zone: 'B', facility: 'factory' }), /capital/);
  s = act(s, { type: 'buy', units: {} }); // buying nothing is fine, so the phase can end
  s = act(s, { type: 'endPhase' });
  s.phase = 'place';
  assert.throws(() => act(s, { type: 'place', unit: 'infantry', zone: 'B' }), /capital/);
  // No free ship repairs at the start of its turn either.
  let t = game([['s2', 'germany', { battleship: 1 }]]);
  t.zones.A.owner = 'france';
  t.zones.D.owner = 'germany'; t.zones.D.navalbase = { dmg: 0 };
  unit(t, 's2', 'battleship').dmg = 1;
  t = act(asPower(t, 'france', 'place'), { type: 'endPhase', confirm: true });
  assert.equal(t.order[t.turn], 'germany');
  assert.equal(unit(t, 's2', 'battleship').dmg, 1);
  t.zones.A.owner = 'germany';
  t = act(asPower(t, 'france', 'place'), { type: 'endPhase', confirm: true });
  assert.equal(unit(t, 's2', 'battleship').dmg, 0, 'with its capital back, the base repairs it');
});

test('D11: a naval base repaired in the purchase phase repairs ships that same phase', () => {
  let s = game([['s1', 'germany', { battleship: 1 }]]);
  s.zones.A.navalbase.dmg = 3; // out of action
  unit(s, 's1', 'battleship').dmg = 1;
  s = act(asPower(s, 'france', 'place'), { type: 'endPhase', confirm: true });
  assert.equal(unit(s, 's1', 'battleship').dmg, 1, 'the base was out of action at the start of the turn');
  s.powers.germany.pus = 10;
  s = act(s, { type: 'repair', zone: 'A', facility: 'navalbase', amount: 3 });
  assert.equal(unit(s, 's1', 'battleship').dmg, 0);
});

// ---------- H. Capture and liberation ----------

test('D60: a captured major factory becomes minor at once, sheds damage over 6, and stays minor when liberated', () => {
  const s = game();
  s.zones.C.factory.dmg = 9;
  capture(s, 'C', 'germany');
  assert.deepEqual(s.zones.C.factory, { size: 'minor', dmg: 6 });
  capture(s, 'C', 'uk'); // liberated for France
  assert.equal(s.zones.C.owner, 'france');
  assert.equal(s.zones.C.factory.size, 'minor');
  const t = game();
  t.zones.B.factory = { size: 'major', dmg: 0 };
  t.zones.B.owner = 'italy';
  capture(t, 'B', 'germany'); // taken back by its own side: not a capture from the enemy
  assert.equal(t.zones.B.factory.size, 'major');
});

test('D61: a factory on Chinese soil is removed when China or a liberating ally retakes the territory', () => {
  const chinese = [{ id: 'K', name: 'Kiang', owner: 'china', value: 2, china: true }, { id: 'M', name: 'Mukd', owner: 'japan', value: 2, china: true }];
  board({ lands: chinese, edges: [['K', 'J'], ['M', 'J']] });
  let s = newGame();
  s.zones.K.owner = 'japan'; s.zones.K.factory = { size: 'minor', dmg: 0 };
  capture(s, 'K', 'china');
  assert.equal(s.zones.K.factory, null);
  s.zones.K.owner = 'japan'; s.zones.K.factory = { size: 'minor', dmg: 0 };
  capture(s, 'K', 'uk'); // liberated for China
  assert.equal(s.zones.K.owner, 'china');
  assert.equal(s.zones.K.factory, null);
  s.zones.M.factory = { size: 'minor', dmg: 0 };
  capture(s, 'M', 'uk'); // Chinese land Japan held at the start is liberated for China as well (D95)
  assert.equal(s.zones.M.owner, 'china');
  assert.equal(s.zones.M.factory, null);
});

test('D62: a former neutral has no original owner: it is only ever captured, never liberated', () => {
  let s = game();
  s.zones.N.units = [];
  capture(s, 'N', 'france');
  assert.equal(originalOwner(s, 'N'), null);
  capture(s, 'N', 'germany');
  capture(s, 'N', 'uk');
  assert.equal(s.zones.N.owner, 'uk', 'not handed back to France');
  // A pro-side neutral that joins has no original owner either.
  s = game();
  s.zones.N.neutral = 'allies';
  joinPower(s, 'N', 'france');
  assert.equal(s.zones.N.owner, 'france');
  assert.equal(originalOwner(s, 'N'), null);
  // Games saved under the old rules recorded the first taker: that is ignored.
  s = game();
  s.zones.N.units = []; s.zones.N.owner = 'germany'; s.zones.N.orig = 'france'; s.zones.N.neutral = null;
  capture(s, 'N', 'uk');
  assert.equal(s.zones.N.owner, 'uk');
  // And so it can't count as original land for a major factory (Neutralia made worth 3 for this).
  const v = LANDS.find((l) => l.id === 'N');
  v.value = 3;
  try {
    s = asPower(game(), 'france', 'place');
    s.zones.N.owner = 'france'; s.zones.N.orig = 'france'; s.zones.N.neutral = null; s.zones.N.units = [];
    s.turnInfo.heldAtStart.push('N');
    assert.ok(!placeSpots(s, 'france', 'major').has('N'));
  } finally { v.value = 2; }
});

// ---------- I. Neutral territories ----------

const toPhase = (s, phase) => { while (s.phase !== phase) s = act(s, { type: 'endPhase', confirm: true }); return s; };
const go = (s, zid, type, owner, to, extra = {}) => act(s, { type: 'move', units: ids(s, zid, type, owner), to, ...extra });

test('D63: planes may attack a neutral that has an army, alone or with land units', () => {
  // With an infantry: the fighter fights, the infantry takes the land.
  let s = toPhase(game([['B', 'germany', { infantry: 1, fighter: 1 }]]), 'combat');
  s = act(s, { type: 'move', units: ids(s, 'B'), to: 'N' });
  assert.equal(count(s, 'N', 'fighter', 'germany'), 1);
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'N', step: 'fire' }, [1, 1, 6, 6]);
  assert.equal(s.zones.N.owner, 'germany');
  assert.throws(() => act(toPhase(s, 'noncombat'), { type: 'endPhase' }), /CRASH/, 'it can\'t land in land taken this turn');
  s = go(toPhase(s, 'noncombat'), 'N', 'fighter', 'germany', 'B');
  assert.equal(count(s, 'B', 'fighter', 'germany'), 1);
  // Alone: the attack counts (the other strict neutrals turn), but planes can't take the land.
  board({ lands: [{ id: 'S', name: 'Strictia', owner: null, neutral: 'strict', garrison: 1, value: 1 }], edges: [['J', 'S']] });
  s = toPhase(newGame({ setup: [['A', 'germany', { fighter: 2 }]] }), 'combat');
  s = go(s, 'A', 'fighter', 'germany', 'N');
  assert.equal(s.zones.S.neutral, 'allies');
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'N', step: 'fire' }, [1, 1, 6, 6]);
  assert.equal(s.zones.N.owner, null);
  assert.equal(count(s, 'N', 'infantry', 'neutral'), 0);
});

test('D63: planes never fly over a neutral, never enter a friendly one, and leave one with no army alone', () => {
  let s = toPhase(game([['B', 'germany', { fighter: 1, infantry: 1 }]]), 'combat');
  const [f] = s.zones.B.units.filter((u) => u.type === 'fighter');
  assert.deepEqual(destinations(s, 'germany', f, 'B', 'combat').get('D'), ['B', 'A', 'C', 'D'], 'round Neutralia, not across it');
  const nc = toPhase(s, 'noncombat');
  assert.throws(() => go(nc, 'B', 'fighter', 'germany', 'N'), /only to attack it, in combat move/);
  s.zones.N.neutral = 'axis';
  assert.throws(() => go(s, 'B', 'fighter', 'germany', 'N'), /friendly neutral/);
  s.zones.N.neutral = 'strict'; s.zones.N.units = [];
  assert.throws(() => go(s, 'B', 'fighter', 'germany', 'N'), /no army/);
  assert.equal(go(s, 'B', 'infantry', 'germany', 'N').zones.N.units.length, 1, 'land units may still walk in');
});

test('D63: only a bomber sent to raid makes a raid: one that flies on to a neutral attacks its army, and land units never raid', () => {
  // Found by playing random games: such a "raid" on a neutral had nothing to bomb, so the battle phase could never end.
  let s = toPhase(game([['B', 'germany', { bomber: 1, infantry: 1 }]]), 'combat');
  s = go(s, 'B', 'bomber', 'germany', 'C', { raid: true });
  s = act(s, { type: 'move', units: ids(s, 'C', 'bomber', 'germany'), to: 'N' });
  s = go(s, 'B', 'infantry', 'germany', 'N', { raid: true });
  s = act(s, { type: 'endPhase' });
  assert.deepEqual(Object.keys(s.battles), ['N']);
  assert.equal(s.zones.N.units.filter((u) => u.owner === 'germany' && !u.raid).length, 2);
});

test('D64: a neutral that beats off an attack is friendly to the other side, which takes it with what is left of its army', () => {
  let s = toPhase(game([['B', 'germany', { infantry: 1 }], ['D', 'france', { infantry: 1 }], ['A', 'germany', { infantry: 1 }]]), 'combat');
  s = go(s, 'B', 'infantry', 'germany', 'N');
  assert.equal(s.zones.N.neutral, 'allies', 'attacked, it joins the other side at once');
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'N', step: 'fire' }, [1, 1, 6]); // one of its two infantry falls, and so does the German
  assert.deepEqual([s.zones.N.owner, s.zones.N.neutral, count(s, 'N', 'infantry', 'neutral')], [null, 'allies', 1]);
  // France may now move in with no fight, and the survivor joins it. Germany would have to attack again.
  let t = asPower(structuredClone(s), 'france', 'combat');
  assert.throws(() => go(t, 'D', 'infantry', 'france', 'N'), /friendly neutral/);
  t = go(toPhase(t, 'noncombat'), 'D', 'infantry', 'france', 'N');
  t = act(t, { type: 'endPhase' });
  assert.deepEqual([t.zones.N.owner, count(t, 'N', 'infantry', 'france')], ['france', 2]);
  t = asPower(structuredClone(s), 'germany', 'noncombat');
  assert.throws(() => go(t, 'A', 'infantry', 'germany', 'N'), /attacked/);
});

test('D64: an attack that only waits offshore for a sea battle still turns the other strict neutrals', () => {
  board({ lands: [{ id: 'S', name: 'Strictia', owner: null, neutral: 'strict', garrison: 1, value: 1 }], edges: [['S', 's2']] });
  let s = toPhase(newGame({ setup: [['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }], ['s2', 'uk', { destroyer: 1 }]] }), 'combat');
  s = go(s, 'A', 'infantry', 'germany', 's1');
  s = go(s, 's1', 'transport', 'germany', 's2');
  s = go(s, 's2', 'infantry', 'germany', 'S');
  assert.equal(s.zones.S.neutral, 'allies');
  assert.equal(s.zones.N.neutral, 'allies');
});

test('D65: a friendly neutral is joined in non-combat, when the phase ends, and its army waits a turn', () => {
  const start = () => { const s = game([['B', 'germany', { infantry: 1, fighter: 1, aa: 1 }], ['A', 'germany', { tank: 1 }]]); s.zones.N.neutral = 'axis'; return s; };
  let s = toPhase(start(), 'combat');
  assert.throws(() => go(s, 'B', 'infantry', 'germany', 'N'), /friendly neutral.*during non-combat/);
  s = go(toPhase(s, 'noncombat'), 'B', 'infantry', 'germany', 'N');
  s = go(s, 'A', 'tank', 'germany', 'N'); // two spaces, the second one the neutral
  assert.deepEqual([s.zones.N.owner, s.zones.N.neutral, count(s, 'N', 'infantry', 'neutral')], [null, 'axis', 2], 'still neutral during the phase');
  assert.deepEqual(joining(s, 'germany'), ['N']);
  assert.throws(() => go(s, 'B', 'fighter', 'germany', 'N'), /can't fly into/, 'no landing there this turn');
  assert.throws(() => act(s, { type: 'move', units: [s.zones.N.units.find((u) => u.owner === 'neutral').id], to: 'B' }), /your own units/);
  s = act(s, { type: 'endPhase' });
  assert.deepEqual([s.zones.N.owner, s.zones.N.neutral, count(s, 'N', 'infantry', 'germany')], ['germany', null, 3]);
  assert.match(s.log.at(-1).msg, /Neutralia joins Germany, with its army: 2 Infantry/);
  assert.ok(!placeSpots(s, 'germany', 'airbase').has('N'), 'not held since the start of the turn');
  // Next turn the whole army moves.
  s = asPower(s, 'germany', 'noncombat');
  for (const z of Object.values(s.zones)) for (const u of z.units) { delete u.mx; u.spent = 0; }
  assert.equal(count(go(s, 'N', 'infantry', 'germany', 'B'), 'B', 'infantry', 'germany'), 3);
});

test('D65: land units move into a friendly neutral, not through it, and an AA gun doesn\'t bring it in alone', () => {
  board({ lands: [{ id: 'O', name: 'Oscar', owner: 'germany', value: 1 }], edges: [['N', 'O']] });
  let s = newGame({ setup: [['B', 'germany', { tank: 1, infantry: 1, aa: 1 }]] });
  s.zones.N.neutral = 'axis';
  s = toPhase(s, 'noncombat');
  assert.throws(() => go(s, 'B', 'tank', 'germany', 'O'), /can't reach/);
  const t = go(s, 'B', 'tank', 'germany', 'N');
  assert.throws(() => go(t, 'N', 'tank', 'germany', 'O'), /can't reach/, 'it stops there');
  assert.throws(() => go(s, 'B', 'aa', 'germany', 'N'), /can't bring Neutralia in/);
  assert.equal(count(go(t, 'B', 'aa', 'germany', 'N'), 'N', 'aa', 'germany'), 1, 'beside a tank it may');
  assert.equal(act(s, { type: 'move', units: [...ids(s, 'B', 'aa'), ...ids(s, 'B', 'infantry')], to: 'N' }).zones.N.units.length, 4);
});

test('D65: a friendly neutral is joined from a transport in non-combat too', () => {
  board({ lands: [{ id: 'S', name: 'Shoreland', owner: null, neutral: 'axis', garrison: 1, value: 1 }], edges: [['S', 's2']] });
  const s = newGame({ setup: [['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }]] });
  let c = go(toPhase(s, 'combat'), 'A', 'infantry', 'germany', 's1');
  c = go(c, 's1', 'transport', 'germany', 's2');
  assert.throws(() => go(c, 's2', 'infantry', 'germany', 'S'), /friendly neutral.*during non-combat/);
  let n = go(toPhase(s, 'noncombat'), 'A', 'infantry', 'germany', 's1');
  n = go(n, 's1', 'transport', 'germany', 's2');
  n = go(n, 's2', 'infantry', 'germany', 'S');
  assert.equal(n.zones.S.owner, null);
  n = act(n, { type: 'endPhase' });
  assert.deepEqual([n.zones.S.owner, count(n, 'S', 'infantry', 'germany')], ['germany', 2]);
});

test('D96: unloading is a land unit\'s whole move, even one already aboard when the turn began', () => {
  for (const rules of ['standard', 'lhtr']) {
    board({ lands: [{ id: 'S', name: 'Shoreland', owner: 'germany', value: 1 }, { id: 'T', name: 'Tarn', owner: 'germany', value: 1 }], edges: [['S', 's2'], ['S', 'T']] });
    const s = asPower(newGame({ rules, setup: [['s2', 'germany', { transport: 1, tank: 1 }]] }), 'germany', 'noncombat');
    unit(s, 's2', 'tank').on = unit(s, 's2', 'transport').id;
    const n = go(s, 's2', 'tank', 'germany', 'S');
    assert.deepEqual([...destinations(n, 'germany', unit(n, 'S', 'tank'), 'S', 'noncombat').keys()], [], rules);
    assert.throws(() => go(n, 'S', 'tank', 'germany', 'T'), /can't reach|no moves|already moved/i, rules);
  }
});

// ---------- O. Dutch territories ----------

// Zealand (ANZAC) - Hollandia - Xanadu - Jade (Japan): the middle two are Dutch.
function dutchGame(setup = [], opts = {}) {
  const dutch = { owner: null, neutral: 'allies', dutch: true, value: 4 };
  board({
    lands: [{ id: 'Z', name: 'Zealand', owner: 'anzac', value: 1, capital: 'anzac' }, { id: 'H', name: 'Hollandia', ...dutch }, { id: 'X', name: 'Xanadu', ...dutch }],
    edges: [['Z', 'H'], ['H', 'X'], ['X', 'J']],
  });
  return newGame({ setup, ...opts });
}

test('D87: Dutch land is friendly Allied land: Allied units move in and through it, and planes land there', () => {
  const s = asPower(dutchGame([['Z', 'anzac', { tank: 1, fighter: 1, aa: 1 }], ['Z', 'france', { infantry: 1, fighter: 1 }], ['Z', 'usa', { infantry: 1, fighter: 1 }]]), 'anzac', 'noncombat');
  let t = go(s, 'Z', 'tank', 'anzac', 'X'); // through Hollandia
  t = go(t, 'Z', 'fighter', 'anzac', 'X');
  t = go(t, 'Z', 'aa', 'anzac', 'H');
  assert.equal(t.zones.X.owner, null, 'not until the phase ends');
  t = act(t, { type: 'endPhase' });
  assert.equal(count(t, 'X', 'fighter', 'anzac'), 1, 'the plane may land: it was friendly from the start');
  assert.equal(t.zones.X.owner, 'anzac');
  assert.match(t.log.at(-1).msg, /ANZAC takes control of Xanadu/);
  assert.equal(t.zones.H.owner, null, 'an AA gun doesn\'t take control');
  // Any other Ally at war may use it, but only the UK and ANZAC take control.
  t = asPower(structuredClone(s), 'france', 'noncombat');
  t = act(go(go(t, 'Z', 'infantry', 'france', 'H'), 'Z', 'fighter', 'france', 'H'), { type: 'endPhase' });
  assert.deepEqual([t.zones.H.owner, count(t, 'H', undefined, 'france')], [null, 2]);
  // A power at peace shares no territory (D17).
  t = asPower(structuredClone(s), 'usa', 'noncombat');
  assert.throws(() => go(t, 'Z', 'infantry', 'usa', 'H'), /Hollandia is Dutch.*only while.*at war/);
  assert.throws(() => go(t, 'Z', 'fighter', 'usa', 'H'), /Hollandia is Dutch/);
});

test('D87: to the Axis, Dutch land is enemy land: tanks blitz it, planes cross it, and an Ally that retakes it keeps it', () => {
  let s = asPower(dutchGame([['J', 'japan', { tank: 1, bomber: 1 }], ['Z', 'uk', { infantry: 1 }], ['Z', 'france', { infantry: 1 }]]), 'japan');
  assert.throws(() => go(s, 'J', 'tank', 'japan', 'X'), /Dutch territories only once/, 'closed until Japan is at war with the UK and ANZAC');
  s = act(s, { type: 'declareWar', target: 'uk' });
  assert.equal(count(go(s, 'J', 'bomber', 'japan', 'Z'), 'Z', 'bomber', 'japan'), 1);
  s = go(s, 'J', 'tank', 'japan', 'H');
  assert.equal(s.zones.X.owner, 'japan');
  s = act(s, { type: 'endPhase' });
  assert.equal(s.phase, 'noncombat', 'no army, so no battle');
  assert.equal(s.zones.H.owner, 'japan');
  assert.throws(() => go(asPower(structuredClone(s), 'uk', 'noncombat'), 'Z', 'infantry', 'uk', 'H'), /can't reach/, 'once Japan has it, it must be fought for');
  capture(s, 'H', 'france');
  assert.equal(s.zones.H.owner, 'france');
});

test('D87: planes whose carrier is sunk may come down on Dutch land', () => {
  const dutch = { id: 'H', name: 'Hollandia', owner: null, neutral: 'allies', dutch: true, value: 4 };
  board({ lands: [dutch], edges: [['H', 's3']] });
  let s = newGame({ setup: [['s2', 'japan', { submarine: 3 }], ['s3', 'uk', { carrier: 1, fighter: 1 }]] });
  s = act(asPower(s, 'japan'), { type: 'declareWar', target: 'uk' });
  s = act(go(s, 's2', 'submarine', 'japan', 's3'), { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's3', step: 'fire' }, [1, 1, 1, 6, 6, 6]);
  assert.equal(count(s, 's3', 'carrier', 'uk'), 0);
  assert.equal(count(s, 'H', 'fighter', 'uk'), 1);
});

test('D87: on our board the five Dutch territories have their own status, outside the neutral rules, in every ruleset', () => {
  realBoard();
  const dutch = ['sumatra', 'java', 'celebes', 'dutch-new-guinea', 'dutch-guiana'];
  for (const rules of ['standard', 'blitz', 'bloodbath', 'lhtr']) {
    const s = newGame({ setup: SETUP, rules });
    if (rules !== 'lhtr') attackNeutral(s, 'turkey', 'uk'); // every strict neutral turns to the Axis
    for (const id of dutch) assert.deepEqual([s.zones[id].owner, s.zones[id].neutral, s.zones[id].units.length], [null, 'dutch', 0], `${rules} ${id}`);
    assert.equal(landRelation(s, 'uk', 'java'), 'friendly', rules);
  }
});

// Tournament Rules never mention Dutch land, so the standard rule holds there (23 Dec 2026: "Open them").
test('D87: Tournament Rules open Dutch land as Standard does, and keep neutrals closed', () => {
  const forces = [['Z', 'uk', { infantry: 1, fighter: 1 }], ['Z', 'usa', { infantry: 1 }], ['J', 'japan', { tank: 1, infantry: 1 }], ['B', 'germany', { infantry: 1 }]];
  let s = asPower(dutchGame(forces, { rules: 'lhtr' }), 'uk', 'noncombat');
  s = act(go(go(s, 'Z', 'infantry', 'uk', 'H'), 'Z', 'fighter', 'uk', 'X'), { type: 'endPhase' });
  assert.deepEqual([s.zones.H.owner, s.zones.X.owner, count(s, 'X', 'fighter', 'uk')], ['uk', null, 1], 'the infantry takes control, the plane only lands');
  s = asPower(dutchGame(forces, { rules: 'lhtr' }), 'usa', 'noncombat'); // at war from round 1
  assert.deepEqual([act(go(s, 'Z', 'infantry', 'usa', 'H'), { type: 'endPhase' })].map((t) => [t.zones.H.owner, count(t, 'H', 'infantry', 'usa')]), [[null, 1]], 'only the UK and ANZAC take control');
  s = asPower(dutchGame(forces, { rules: 'lhtr' }), 'japan'); // so is Japan
  s = act(go(s, 'J', 'tank', 'japan', 'H'), { type: 'endPhase' });
  assert.deepEqual([s.zones.X.owner, s.zones.H.owner], ['japan', 'japan']);
  capture(s, 'H', 'usa');
  assert.equal(s.zones.H.owner, 'usa', 'an Ally that retakes it keeps it');
  s = asPower(dutchGame(forces, { rules: 'lhtr' }), 'germany');
  assert.throws(() => go(s, 'B', 'infantry', 'germany', 'N'), /closed in this ruleset/);
});

// ---------- P. China ----------

const ROAD = ['india', 'burma', 'yunnan', 'szechwan'];

test('D79: China earns 6 a turn while the Allies hold the whole Burma Road', () => {
  realBoard();
  for (const rules of ['standard', 'blitz', 'bloodbath']) {
    const s = newGame({ rules, setup: SETUP });
    const road = () => bonusStatus(s, 'china').map((b) => [b.pu, b.met]);
    assert.deepEqual(road(), [[6, true]], rules);
    for (const id of ROAD) {
      const was = s.zones[id].owner;
      s.zones[id].owner = 'japan';
      assert.deepEqual(road(), [[6, false]], `${rules}: cut at ${id}`);
      s.zones[id].owner = 'usa'; // any Ally will do
      assert.deepEqual(road(), [[6, true]], `${rules}: ${id} held by another Ally`);
      s.zones[id].owner = was;
    }
  }
});

test('D88: China has no capital: losing Szechwan costs it no money and does not stop its turn', () => {
  realBoard();
  const s = asPower(newGame({ setup: SETUP }), 'japan');
  assert.equal(capitalZone('china'), undefined);
  assert.ok(!REAL_LANDS.find((l) => l.id === 'szechwan').vc, 'nor is there a victory city there');
  const [china, japan] = [s.powers.china.pus, s.powers.japan.pus];
  capture(s, 'szechwan', 'japan');
  assert.deepEqual([s.powers.china.pus, s.powers.japan.pus], [china, japan]);
  const t = act(asPower(s, 'china', 'purchase'), { type: 'buy', units: { infantry: 2 } });
  assert.deepEqual(t.powers.china.bought, { infantry: 2 });
  assert.equal(incomeFor(t, 'china').blocked, false);
});

test('D89: China buys infantry, and artillery only while the Burma Road is open', () => {
  realBoard();
  for (const rules of ['standard', 'blitz', 'lhtr', 'bloodbath']) {
    const s = asPower(newGame({ rules, setup: SETUP }), 'china', 'purchase');
    const buy = (units) => act(s, { type: 'buy', units });
    assert.deepEqual(buy({ infantry: 1, artillery: 1 }).powers.china.bought, { infantry: 1, artillery: 1 }, rules);
    assert.throws(() => buy({ tank: 1 }), /China can only buy/, rules);
    s.zones.burma.owner = 'japan';
    assert.throws(() => buy({ artillery: 1 }), /artillery only while the Burma Road is open/, rules);
    assert.deepEqual(buy({ infantry: 1 }).powers.china.bought, { infantry: 1 }, rules);
  }
});

test('D95: Chinese land that Japan holds at the start is still originally Chinese, except in Tournament Rules', () => {
  realBoard();
  const held = REAL_LANDS.filter((l) => l.china && l.owner === 'japan').map((l) => l.id);
  assert.deepEqual([...held].sort(), ['jehol', 'kiangsi', 'kiangsu', 'kwangsi', 'manchuria', 'shantung']);
  let s = newGame({ setup: SETUP });
  assert.ok(held.every((id) => s.zones[id].owner === 'japan' && originalOwner(s, id) === 'china'));
  assert.equal(originalOwner(s, 'korea'), 'japan');
  assert.equal(originalOwner(s, 'hainan'), 'japan', 'its emblem on the real map is Japan\'s');
  assert.equal(originalOwner(s, 'kwangtung'), 'uk', 'British, with no Chinese emblem');
  capture(s, 'manchuria', 'ussr'); // an ally frees it for China
  assert.equal(s.zones.manchuria.owner, 'china');
  assert.match(s.log.at(-1).msg, /Soviet Union liberates Manchuria for China/);
  capture(s, 'manchuria', 'japan');
  assert.equal(s.zones.manchuria.owner, 'japan');
  // LHTR says a territory's original owner is its printed owner.
  s = newGame({ rules: 'lhtr', setup: SETUP });
  assert.equal(originalOwner(s, 'manchuria'), 'japan');
  capture(s, 'manchuria', 'ussr');
  assert.equal(s.zones.manchuria.owner, 'ussr');
});

test('D95: Japan can\'t build or upgrade to a major factory on Chinese land', () => {
  board({ lands: [{ id: 'M', name: 'Mukd', owner: 'japan', value: 3, china: true }], edges: [['M', 'J']] });
  const s = asPower(newGame(), 'japan', 'place');
  assert.ok(!placeSpots(s, 'japan', 'major').has('M'));
  assert.ok(placeSpots(s, 'japan', 'minor').has('M'));
  s.zones.M.factory = { size: 'minor', dmg: 0 };
  assert.ok(!placeSpots(s, 'japan', 'upgrade').has('M'));
});

// Bor (Soviet) and Mand (Japanese) both touch Olga, Mongolian land beside Dzav; Kore (Korea) touches Bor but not Mongolia.
function mongolGame(setup = [], opts = {}) {
  const mongol = { owner: null, neutral: 'strict', value: 0, mongolia: true };
  board({
    lands: [{ id: 'O', name: 'Olga', ...mongol, garrison: 2 }, { id: 'V', name: 'Dzav', ...mongol }, { id: 'R', name: 'Bor', owner: 'ussr', value: 1 },
      { id: 'M', name: 'Mand', owner: 'japan', value: 1 }, { id: 'K', name: 'Kore', owner: 'japan', value: 1, korea: true }],
    edges: [['O', 'V'], ['O', 'R'], ['O', 'M'], ['R', 'M'], ['R', 'K'], ['K', 'J'], ['M', 'E']],
  });
  const s = newGame({ setup, ...opts });
  if (s.rules !== 'lhtr') setWar(s, 'japan', 'ussr');
  return s;
}
const mongolia = (s) => ['O', 'V'].map((id) => s.zones[id].owner ?? s.zones[id].neutral);

test('D66: Mongolia never turns pro-Axis, unless the Soviet Union attacks it', () => {
  let s = toPhase(asPower(mongolGame([['B', 'uk', { infantry: 1 }], ['R', 'uk', { infantry: 1 }], ['R', 'ussr', { infantry: 1 }], ['M', 'japan', { infantry: 1 }]]), 'uk'), 'combat');
  let t = go(s, 'B', 'infantry', 'uk', 'N');
  assert.equal(t.zones.N.neutral, 'axis');
  assert.deepEqual(mongolia(t), ['strict', 'strict'], 'an Allied attack elsewhere');
  assert.match(t.log.at(-1).msg, /lean to the Axis, except Mongolia/);
  t = go(s, 'R', 'infantry', 'uk', 'O');
  assert.deepEqual([...mongolia(t), t.zones.N.neutral], ['strict', 'strict', 'axis'], 'a British attack on Mongolia itself');
  t = go(asPower(structuredClone(s), 'ussr'), 'R', 'infantry', 'ussr', 'O');
  assert.deepEqual([...mongolia(t), t.zones.N.neutral], ['axis', 'axis', 'axis']);
  // In every other way it is a strict neutral: a Japanese attack turns them all, Mongolia too, to the Allies.
  t = go(asPower(structuredClone(s), 'japan'), 'M', 'infantry', 'japan', 'O');
  assert.deepEqual([...mongolia(t), t.zones.N.neutral], ['allies', 'allies', 'allies']);
});

test('D66: when Japan attacks Soviet land beside Mongolia, Mongolia joins the Soviet Union as Japan\'s combat ends', () => {
  const setup = [['M', 'japan', { infantry: 1, bomber: 1 }], ['R', 'ussr', { infantry: 1 }]];
  let s = asPower(mongolGame(setup), 'japan');
  s = act(go(s, 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'R', step: 'fire' }, [6, 1]); // the attack fails: it still counts
  assert.deepEqual(mongolia(s), ['strict', 'strict'], 'not before the combat phase ends');
  s = act(s, { type: 'endPhase' });
  assert.deepEqual(mongolia(s), ['ussr', 'ussr']);
  assert.equal(count(s, 'O', 'infantry', 'ussr'), 2, 'its army becomes Soviet');
  assert.match(s.log.at(-1).msg, /Bor.*Mongolia joins the Soviet Union, with its army: 2 Infantry/);
  // No defenders, so no battle: the combat phase ends with combat move.
  s = asPower(mongolGame([['M', 'japan', { infantry: 1 }]]), 'japan');
  s = act(go(s, 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' });
  assert.deepEqual([s.phase, s.zones.R.owner, ...mongolia(s)], ['noncombat', 'japan', 'ussr', 'ussr']);
  // A tank that blitzes through Soviet land attacks it as well.
  s = asPower(mongolGame([['M', 'japan', { tank: 1 }]]), 'japan');
  s = act(go(s, 'M', 'tank', 'japan', 'K'), { type: 'endPhase' }); // through Bor
  assert.deepEqual(mongolia(s), ['ussr', 'ussr']);
  // Mongolia that beat off Japan is friendly to the Allies by then, and goes too. Japan's attack on it alone does nothing.
  s = asPower(mongolGame([...setup, ['M', 'japan', { artillery: 1 }]]), 'japan');
  const alone = act(act(go(s, 'M', 'artillery', 'japan', 'O'), { type: 'endPhase' }), { type: 'battle', id: 'O', step: 'fire' }, [6, 1, 1]);
  assert.deepEqual(mongolia(act(alone, { type: 'endPhase' })), ['allies', 'allies']);
  s = act(go(go(s, 'M', 'artillery', 'japan', 'O'), 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'O', step: 'fire' }, [1, 1, 6]);
  s = act(s, { type: 'battle', id: 'R', step: 'fire' }, [6, 1]);
  s = act(s, { type: 'endPhase' });
  assert.deepEqual([...mongolia(s), count(s, 'O', 'infantry', 'ussr')], ['ussr', 'ussr', 1]);
});

test('D66: Soviet land away from Mongolia doesn\'t call the pact, nor does a pro-Axis Mongolia join, nor any in LHTR', () => {
  let s = asPower(mongolGame([['M', 'japan', { infantry: 1 }]]), 'japan');
  assert.deepEqual(mongolia(act(go(s, 'M', 'infantry', 'japan', 'E'), { type: 'endPhase' })), ['strict', 'strict']);
  for (const id of ['O', 'V']) s.zones[id].neutral = 'axis'; // after a Soviet attack on it
  assert.deepEqual(mongolia(act(go(s, 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' })), ['axis', 'axis']);
  s = asPower(mongolGame([['M', 'japan', { infantry: 1 }]], { rules: 'lhtr' }), 'japan');
  assert.deepEqual(mongolia(act(go(s, 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' })), ['strict', 'strict']);
});

test('D66: Mongolia stays out if the Soviet Union first attacked Korea or Japanese land beside it while it was strict', () => {
  for (const target of ['K', 'M']) {
    const start = asPower(mongolGame([['R', 'ussr', { infantry: 1 }], ['J', 'japan', { infantry: 1 }], ['M', 'japan', { infantry: 1 }], ['K', 'japan', { infantry: 1 }]]), 'ussr');
    const attack = (s) => act(act(go(s, 'R', 'infantry', 'ussr', target), { type: 'endPhase' }), { type: 'battle', id: target, step: 'fire' }, [6, 1]);
    let s = attack(start);
    assert.ok(s.log.some((l) => /Mongolia will stay neutral/.test(l.msg)), target);
    s = act(go(asPower(s, 'japan'), 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' });
    assert.deepEqual(mongolia(s), ['strict', 'strict'], target);
    // Not if Mongolia had already left strict neutrality: then the pact holds.
    s = structuredClone(start);
    for (const id of ['O', 'V']) s.zones[id].neutral = 'allies';
    s = act(go(asPower(attack(s), 'japan'), 'M', 'infantry', 'japan', 'R'), { type: 'endPhase' });
    assert.deepEqual(mongolia(s), ['ussr', 'ussr'], target);
  }
});

test('D66: the six Mongolian territories and Korea are marked on our board', () => {
  realBoard();
  const tagged = (k) => REAL_LANDS.filter((l) => zone(l.id)[k]).map((l) => l.id).sort();
  assert.deepEqual(tagged('mongolia'), ['buyant-uhaa', 'central-mongolia', 'dzavhan', 'olgiy', 'tsagaan-olom', 'ulaanbaatar']);
  assert.deepEqual(tagged('korea'), ['korea']);
});

// ---------- J. Non-combat move ----------

test('D67: in non-combat a sub moves through and into hostile zones, and stops on meeting a destroyer', () => {
  const s = asPower(game([['s1', 'germany', { submarine: 1 }], ['s2', 'uk', { battleship: 1 }]]), 'germany', 'noncombat');
  assert.equal(count(act(s, { type: 'move', units: ids(s, 's1', 'submarine'), to: 's2' }), 's2', 'submarine'), 1, 'ends among enemy ships');
  assert.equal(count(act(s, { type: 'move', units: ids(s, 's1', 'submarine'), to: 's3' }), 's3', 'submarine'), 1, 'passes them');
  const t = asPower(game([['s1', 'germany', { submarine: 1 }], ['s2', 'uk', { destroyer: 1 }]]), 'germany', 'noncombat');
  assert.equal(count(act(t, { type: 'move', units: ids(t, 's1', 'submarine'), to: 's2' }), 's2', 'submarine'), 1, 'may stop by a destroyer');
  assert.throws(() => act(t, { type: 'move', units: ids(t, 's1', 'submarine'), to: 's3' }), /can't reach/, 'but not pass it');
  const u = asPower(game([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { battleship: 1 }]]), 'germany', 'noncombat');
  assert.throws(() => act(u, { type: 'move', units: ids(u, 's1', 'destroyer'), to: 's2' }), /can't reach/, 'other ships still can\'t');
});

test('D68: a transport that moved, loaded or unloaded in combat can\'t load or unload in non-combat', () => {
  // Moved in combat (away from an enemy sub: a combat move needs a reason, D28), then asked to load.
  let s = game([['A', 'germany', { infantry: 1 }], ['s2', 'germany', { transport: 1 }], ['s2', 'uk', { submarine: 1 }]]);
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'move', units: ids(s, 's2', 'transport'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  assert.equal(s.phase, 'noncombat');
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 's1' }), /combat/);
  // Cargo aboard since an earlier turn can't come off it either.
  let t = game([['s2', 'germany', { transport: 1, infantry: 1 }], ['s2', 'uk', { submarine: 1 }]]);
  unit(t, 's2', 'infantry').on = unit(t, 's2', 'transport').id;
  t = act(t, { type: 'endPhase' });
  t = act(t, { type: 'move', units: ids(t, 's2', 'transport'), to: 's1' });
  t = act(t, { type: 'endPhase' });
  assert.throws(() => act(t, { type: 'move', units: ids(t, 's1', 'infantry'), to: 'A' }), /combat/);
  // Loaded and landed in combat move: no more loading in non-combat.
  let u = game([['A', 'germany', { infantry: 2 }], ['s1', 'germany', { transport: 1 }]]);
  u = act(u, { type: 'endPhase' });
  u = act(u, { type: 'move', units: ids(u, 'A', 'infantry').slice(0, 1), to: 's1' });
  u = act(u, { type: 'move', units: ids(u, 's1', 'infantry'), to: 'C' });
  u = act(u, { type: 'endPhase' });
  assert.throws(() => act(u, { type: 'move', units: ids(u, 'A', 'infantry'), to: 's1' }), /combat/);
  // A transport that sat out combat still loads in non-combat.
  let w = game([['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }]]);
  w = act(w, { type: 'endPhase' });
  w = act(w, { type: 'endPhase' });
  w = act(w, { type: 'move', units: ids(w, 'A', 'infantry'), to: 's1' });
  assert.equal(unit(w, 's1', 'infantry').on, unit(w, 's1', 'transport').id);
});

// ---------- E. Combat move ----------

test('D33: one mech blitzes with each tank, starting where the tank does', () => {
  board({ lands: [{ id: 'V', name: 'Void', owner: 'france', value: 1 }], edges: [['A', 'V'], ['B', 'V'], ['V', 'D']] });
  const s = toPhase(newGame({ setup: [['A', 'germany', { mech: 2, tank: 1 }], ['B', 'germany', { mech: 1 }]] }), 'combat');
  const [m1, m2] = ids(s, 'A', 'mech'), [tank] = ids(s, 'A', 'tank'), [far] = ids(s, 'B', 'mech');
  assert.throws(() => act(s, { type: 'move', units: [m1, m2, tank], to: 'D' }), /Mechanized Inf. can't reach/, 'two mechs, one tank');
  assert.throws(() => act(s, { type: 'move', units: [far, tank], to: 'D' }), /Mechanized Inf. can't reach/, 'the tank sets out from somewhere else');
  let t = act(s, { type: 'move', units: [m1, tank], to: 'D' });
  assert.equal(count(t, 'D', 'mech', 'germany'), 1);
  assert.equal(t.zones.V.owner, 'germany');
  // A mech on its own stops in the first enemy territory; it can't go on by a second order either.
  t = act(s, { type: 'move', units: [m1], to: 'V' });
  assert.throws(() => act(t, { type: 'move', units: [m1], to: 'D' }), /must stop in Void/);
});

test('D34: a factory, air base or naval base stops a blitz', () => {
  const s = toPhase(game([['A', 'germany', { tank: 1 }]]), 'combat');
  assert.throws(() => go(s, 'A', 'tank', 'germany', 'D'), /can't reach/, 'Charlie has a factory');
  const t = go(s, 'A', 'tank', 'germany', 'C');
  assert.throws(() => go(t, 'C', 'tank', 'germany', 'D'), /must stop in Charlie/, 'nor in two orders');
  for (const base of ['airbase', 'navalbase']) {
    const u = structuredClone(s);
    Object.assign(u.zones.C, { factory: null, [base]: { dmg: 0 } });
    assert.throws(() => go(u, 'A', 'tank', 'germany', 'D'), /can't reach/, base);
  }
  s.zones.C.factory = null;
  assert.equal(count(go(s, 'A', 'tank', 'germany', 'D'), 'D', 'tank', 'germany'), 1, 'empty land is blitzed');
  // The same blitz in two orders takes the land it leaves.
  const two = go(go(s, 'A', 'tank', 'germany', 'C'), 'C', 'tank', 'germany', 'D');
  assert.equal(two.zones.C.owner, 'germany');
});

test('D41: a captured base gives no extra movement until the capturer\'s next turn', () => {
  // Charlie, with a naval base, is empty: Germany walks in while its destroyer waits offshore.
  const s = toPhase(game([['A', 'germany', { infantry: 1 }], ['s1', 'germany', { destroyer: 1 }]]), 'combat');
  s.zones.A.navalbase = null; s.zones.C.navalbase = { dmg: 0 };
  const dd = unit(s, 's1', 'destroyer');
  let t = act(go(s, 'A', 'infantry', 'germany', 'C'), { type: 'endPhase' });
  assert.equal(t.zones.C.owner, 'germany');
  assert.equal(maxMove(t, dd, 's1'), 2, 'taken this turn: no bonus yet');
  t = toPhase(t, 'place'); t = act(t, { type: 'endPhase', confirm: true });
  assert.equal(maxMove(t, unit(t, 's1', 'destroyer'), 's1'), 3, 'from the next turn on, for its allies too');
});

const endCombat = (s) => act(s, { type: 'endPhase' });
const FRENCH = { owner: 'france', value: 1 };
// A German landing on Delta from Sea 2, loaded from Alpha; `more` sails or flies there too.
function landing(extra = [], opts = {}) {
  let s = toPhase(game([['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }], ...extra], opts), 'combat');
  s = go(s, 'A', 'infantry', 'germany', 's1');
  s = go(s, 's1', 'transport', 'germany', 's2');
  return s;
}
const ashore = (s) => go(s, 's2', 'infantry', 'germany', 'D');

test('D28: a combat move can\'t end in friendly land, except after a blitz', () => {
  board({ lands: [{ id: 'V', name: 'Void', ...FRENCH }], edges: [['A', 'V'], ['B', 'V']] });
  const s = toPhase(newGame({ setup: [['A', 'germany', { tank: 1, infantry: 1, fighter: 1 }]] }), 'combat');
  assert.throws(() => go(s, 'A', 'infantry', 'germany', 'B'), /can't end its combat move in Bravo.*non-combat/);
  assert.throws(() => go(s, 'A', 'fighter', 'germany', 'B'), /can't end its combat move in Bravo.*non-combat/);
  assert.ok(!destinations(s, 'germany', unit(s, 'A', 'infantry'), 'A', 'combat').has('B'), 'the map doesn\'t offer it');
  const t = go(s, 'A', 'tank', 'germany', 'B');
  assert.deepEqual([t.zones.V.owner, count(t, 'B', 'tank', 'germany')], ['germany', 1], 'it went by way of Void');
  assert.equal(count(go(toPhase(s, 'noncombat'), 'A', 'infantry', 'germany', 'B'), 'B', 'infantry', 'germany'), 1);
});

test('D28: tanks that blitz together may drive on one by one, though the first to leave takes the land', () => {
  board({ lands: [{ id: 'V', name: 'Void', ...FRENCH }], edges: [['A', 'V'], ['B', 'V']] });
  const s = toPhase(newGame({ setup: [['A', 'germany', { tank: 2 }]] }), 'combat');
  const tanks = ids(s, 'A', 'tank'), move = (g, units, to) => act(g, { type: 'move', units, to });
  const inVoid = move(s, tanks, 'V');
  const both = move(inVoid, tanks, 'B');
  assert.deepEqual([both.zones.V.owner, count(both, 'B', 'tank', 'germany')], ['germany', 2], 'in one order');
  const first = move(inVoid, tanks.slice(0, 1), 'B');
  assert.equal(first.zones.V.owner, 'germany');
  assert.ok(destinations(first, 'germany', unit(first, 'V', 'tank'), 'V', 'combat').has('B'), 'the map offers it to the second');
  assert.equal(count(move(first, tanks.slice(1), 'B'), 'B', 'tank', 'germany'), 2, 'in two orders');
  // Straight through behind another tank: that land was hostile when this one set out as well.
  const behind = move(move(s, tanks.slice(0, 1), 'B'), tanks.slice(1), 'B');
  assert.equal(count(behind, 'B', 'tank', 'germany'), 2, 'one behind the other');
});

test('D28: ships and planes that end combat move in a quiet sea zone need a reason; without one their move is taken back', () => {
  let s = toPhase(game([['s1', 'germany', { destroyer: 1 }], ['A', 'germany', { fighter: 1 }]]), 'combat');
  s = go(go(s, 's1', 'destroyer', 'germany', 's2'), 'A', 'fighter', 'germany', 's1');
  assert.throws(() => endCombat(s), /TAKEBACK:.*Destroyer.*Sea 2/);
  s = act(s, { type: 'takeBack' });
  assert.deepEqual([s.phase, count(s, 's1', 'destroyer'), count(s, 'A', 'fighter')], ['combat', 1, 1], 'back where they started');
  assert.deepEqual(s.turnInfo.moves, [], 'and so are the arrows on the map');
  s = go(endCombat(s), 's1', 'destroyer', 'germany', 's2');
  assert.equal(count(s, 's2', 'destroyer'), 1, 'free to move in non-combat');
  assert.throws(() => act(toPhase(game(), 'combat'), { type: 'takeBack' }), /Nothing/);
});

test('D28: leaving a sea zone with enemy units in it is a combat move of its own', () => {
  let s = toPhase(game([['s1', 'germany', { destroyer: 1, carrier: 1, fighter: 1 }], ['s1', 'uk', { submarine: 1 }]]), 'combat');
  s = go(go(s, 's1', 'destroyer', 'germany', 's2'), 's1', 'fighter', 'germany', 'A');
  s = go(s, 's1', 'carrier', 'germany', 's2');
  s = endCombat(s);
  assert.equal(s.phase, 'noncombat');
  assert.throws(() => go(s, 's2', 'destroyer', 'germany', 's3'), /can't move again/);
});

test('D28: ships may support a landing; planes only where the defenders could scramble', () => {
  const s = ashore(go(go(landing([['s1', 'germany', { destroyer: 1 }], ['A', 'germany', { fighter: 1 }]]), 's1', 'destroyer', 'germany', 's2'), 'A', 'fighter', 'germany', 's2'));
  assert.throws(() => endCombat(s), /TAKEBACK:.*Fighter.*Sea 2/, 'no planes at Isle\'s air base');
  const t = ashore(go(go(landing([['s1', 'germany', { destroyer: 1 }], ['A', 'germany', { fighter: 1 }], ['I', 'uk', { fighter: 1 }]]), 's1', 'destroyer', 'germany', 's2'), 'A', 'fighter', 'germany', 's2'));
  assert.notEqual(endCombat(t).phase, 'combat');
});

test('D29: carriers and transports attack only alongside a unit with an attack value', () => {
  const s = toPhase(game([['s1', 'germany', { carrier: 1, transport: 1, destroyer: 1 }], ['s2', 'uk', { cruiser: 1 }]]), 'combat');
  const t = go(go(s, 's1', 'carrier', 'germany', 's2'), 's1', 'transport', 'germany', 's2');
  assert.throws(() => endCombat(t), /TAKEBACK:.*Sea 2.*attack/);
  assert.equal(count(act(t, { type: 'takeBack' }), 's1', undefined, 'germany'), 3);
  assert.ok(endCombat(go(t, 's1', 'destroyer', 'germany', 's2')).battles.s2);
});

test('D30: ships that start the turn among enemy warships fight there or leave', () => {
  const s = toPhase(game([['s1', 'germany', { destroyer: 1, transport: 1 }], ['s1', 'uk', { cruiser: 1 }]]), 'combat');
  let t = endCombat(s);
  assert.equal(t.phase, 'battle', 'staying is attacking');
  t = act(t, { type: 'battle', id: 's1', step: 'fire' }, [1, 6]);
  assert.equal(t.battles.s1.result, 'attacker');
  t = endCombat(t);
  assert.throws(() => go(t, 's1', 'destroyer', 'germany', 's2'), /already fought/);
  // Sailing away is a combat move, with no fight.
  t = go(s, 's1', undefined, 'germany', 's2');
  assert.equal(endCombat(t).phase, 'noncombat');
  // Out to set up a retreat route, and back in.
  t = go(go(s, 's1', 'destroyer', 'germany', 's2'), 's2', 'destroyer', 'germany', 's1');
  assert.deepEqual(retreatOptions(endCombat(t), endCombat(t).battles.s1), ['s2']);
  // Ships that can't attack must go, unless there is nowhere to go.
  const lone = toPhase(game([['s1', 'germany', { transport: 1 }], ['s1', 'uk', { cruiser: 1 }]]), 'combat');
  assert.throws(() => endCombat(lone), /1 Transport must move out of Sea 1/);
  assert.equal(endCombat(go(lone, 's1', 'transport', 'germany', 's2')).phase, 'noncombat');
  const shut = toPhase(game([['s1', 'germany', { transport: 1 }], ['s1', 'uk', { cruiser: 1 }], ['s2', 'uk', { cruiser: 1 }]]), 'combat');
  assert.equal(endCombat(shut).phase, 'noncombat');
});

test('D31: enemy subs and transports with no warship are attacked or ignored, all of them', () => {
  const s = toPhase(game([['s1', 'germany', { destroyer: 1 }], ['s1', 'uk', { submarine: 1, transport: 1 }]]), 'combat');
  assert.equal(endCombat(s).phase, 'noncombat', 'ships already beside them leave them alone unless told to attack');
  const t = endCombat(act(s, { type: 'seaFight', zone: 's1', attack: true }));
  assert.equal(t.phase, 'battle');
  assert.equal(defenders(t, t.battles.s1).length, 2);
  // A warship sent in comes to attack, unless told to ignore them; then it needs another reason to be there.
  const u = go(toPhase(game([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { submarine: 1 }]]), 'combat'), 's1', 'destroyer', 'germany', 's2');
  assert.ok(endCombat(u).battles.s2);
  assert.throws(() => endCombat(act(u, { type: 'seaFight', zone: 's2', attack: false })), /TAKEBACK:.*Destroyer.*Sea 2/);
  assert.throws(() => act(u, { type: 'seaFight', zone: 's1', attack: true }), /nothing there/i);
  const w = toPhase(game([['s1', 'germany', { destroyer: 1 }], ['s1', 'uk', { cruiser: 1 }]]), 'combat');
  assert.throws(() => act(w, { type: 'seaFight', zone: 's1', attack: false }), /warships/, 'warships can\'t be ignored');
});

test('D31: ignoring the subs beside a landing keeps the bombardment; attacking them loses it', () => {
  const s = ashore(go(landing([['s1', 'germany', { cruiser: 1 }], ['s2', 'uk', { submarine: 1 }], ['D', 'france', { infantry: 1 }]]), 's1', 'cruiser', 'germany', 's2'));
  let t = endCombat(s);
  assert.deepEqual(Object.keys(t.battles), ['D'], 'a landing leaves them alone by itself');
  t = act(t, { type: 'battle', id: 'D', step: 'fire' }, [1, 6, 6]);
  assert.ok(t.battles.D.rolls.some((r) => /bombardment/i.test(r.label)));
  let u = endCombat(act(s, { type: 'seaFight', zone: 's2', attack: true }));
  assert.deepEqual(Object.keys(u.battles).sort(), ['D', 's2']);
  assert.throws(() => act(u, { type: 'battle', id: 'D', step: 'fire' }), /sea battle/, 'the landing waits for it');
  u = act(u, { type: 'battle', id: 's2', step: 'fire' }, [1, 6, 6]);
  u = act(u, { type: 'battle', id: 'D', step: 'fire' }, [6, 6]);
  assert.ok(!u.battles.D.rolls.some((r) => /bombardment/i.test(r.label)));
});

test('D35: no landing past ignored submarines without a warship of your own', () => {
  const s = ashore(landing([['s1', 'germany', { destroyer: 1, carrier: 1 }], ['s2', 'uk', { submarine: 1 }]]));
  assert.throws(() => endCombat(s), /TAKEBACK:.*submarines.*Sea 2.*warship/);
  const back = act(s, { type: 'takeBack' });
  assert.deepEqual([count(back, 'A', 'infantry'), count(back, 's1', 'transport'), count(back, 'D')], [1, 1, 0], 'the landing goes home');
  assert.equal(endCombat(go(s, 's1', 'destroyer', 'germany', 's2')).zones.D.owner, 'germany');
  assert.equal(endCombat(go(s, 's1', 'carrier', 'germany', 's2')).zones.D.owner, 'germany', 'any warship will do');
  const b = ashore(landing([['s1', 'germany', { carrier: 1 }], ['s2', 'uk', { submarine: 1 }]], { rules: 'bloodbath' }));
  assert.throws(() => endCombat(go(b, 's1', 'carrier', 'germany', 's2')), /attack value/, 'Bloodbath: one that can attack');
});

test('D36: land units loaded in combat move must land that turn', () => {
  const s = landing();
  assert.throws(() => endCombat(s), /TAKEBACK:.*Infantry.*Sea 2.*land/);
  const t = act(s, { type: 'takeBack' });
  assert.deepEqual([count(t, 'A', 'infantry'), count(t, 's1', 'transport')], [1, 1]);
  assert.equal(unit(t, 'A', 'infantry').on, undefined);
  assert.equal(endCombat(ashore(s)).zones.D.owner, 'germany');
  // Cargo aboard since an earlier turn may stay aboard: here the transport slips away from a submarine.
  let u = game([['s1', 'germany', { transport: 1, infantry: 1 }], ['s1', 'uk', { submarine: 1 }]]);
  unit(u, 's1', 'infantry').on = unit(u, 's1', 'transport').id;
  u = endCombat(go(toPhase(u, 'combat'), 's1', 'transport', 'germany', 's2'));
  assert.equal(count(u, 's2', 'infantry', 'germany'), 1);
});

// ---------- F. Scramble ----------

test('D42: planes scramble against a landing from an empty sea zone, and stop it if they live', () => {
  const s = ashore(go(landing([['s1', 'germany', { cruiser: 1 }], ['I', 'uk', { fighter: 2 }]]), 's1', 'cruiser', 'germany', 's2'));
  let t = endCombat(s); // two fighters at 4 against a cruiser at 3
  assert.equal(count(t, 's2', 'fighter', 'uk'), 2);
  assert.deepEqual([count(t, 'D', 'infantry', 'germany'), count(t, 's2', 'infantry', 'germany')], [0, 1], 'the landing waits aboard');
  assert.throws(() => act(t, { type: 'battle', id: 'D', step: 'fire' }), /sea battle/);
  const lost = act(act(t, { type: 'battle', id: 's2', step: 'fire' }, [6, 6, 6]), { type: 'battle', id: 's2', step: 'retreat', to: 's1' });
  assert.equal(count(act(lost, { type: 'battle', id: 'D', step: 'fire' }), 'I', 'fighter', 'uk'), 2, 'home again once every battle is over');
  assert.equal(act(lost, { type: 'battle', id: 'D', step: 'fire' }).zones.D.owner, 'france');
  t = act(t, { type: 'battle', id: 's2', step: 'fire' }, [1, 6, 6]);
  t = act(t, { type: 'battle', id: 's2', step: 'fire' }, [1, 6]); // both shot down
  t = act(t, { type: 'battle', id: 'D', step: 'fire' });
  assert.equal(t.zones.D.owner, 'germany');
  assert.ok(!t.battles.D.rolls.some((r) => /bombardment/i.test(r.label)), 'the cruiser fought at sea, so it can\'t bombard');
});

test('D42: planes stay home when the fleet covering a landing outguns them, or when the host turned scrambling off', () => {
  const fleet = (opts) => endCombat(ashore(go(landing([['s1', 'germany', { battleship: 2 }], ['I', 'uk', { fighter: 1 }]], opts), 's1', 'battleship', 'germany', 's2')));
  assert.equal(count(fleet(), 'I', 'fighter', 'uk'), 1);
  assert.equal(fleet().zones.D.owner, 'germany');
  const off = endCombat(ashore(landing([['I', 'uk', { fighter: 1 }]], { options: { scramble: false } })));
  assert.equal(off.zones.D.owner, 'germany');
  assert.equal(count(endCombat(ashore(landing([['I', 'uk', { fighter: 1 }]]))), 's2', 'fighter', 'uk'), 1, 'they do meet a lone transport');
});

test('D44: a base sends at most three planes in all, to the battle where they help most', () => {
  // Sea 1: a destroyer against a cruiser. Sea 2: a battleship against a destroyer, which it is winning already.
  let s = toPhase(game([['s1', 'uk', { destroyer: 1 }], ['s2', 'uk', { battleship: 1 }], ['I', 'uk', { tactical: 2, fighter: 3 }], ['A', 'germany', { bomber: 2 }], ['s3', 'germany', { destroyer: 1 }]]), 'combat');
  s = go(go(s, 's3', 'destroyer', 'germany', 's2'), 'A', 'bomber', 'germany', 's1');
  s = endCombat(s);
  assert.deepEqual([count(s, 's1', 'fighter', 'uk'), count(s, 's1', 'tactical', 'uk')], [3, 0], 'the three best defenders');
  assert.equal(count(s, 's2', undefined, 'uk'), 1);
  assert.equal(count(s, 'I', 'tactical', 'uk'), 2);
});

test('D45: planes may scramble from a territory under attack; an ally\'s only when it is at war with the attacker', () => {
  // A bomber attacks Isle while a destroyer attacks the British one in Sea 1.
  const at = (home) => {
    const s = toPhase(game([['s1', 'uk', { destroyer: 1 }], ['I', 'uk', { infantry: 6 }], ['I', home, { fighter: 1 }], ['A', 'germany', { bomber: 1 }], ['s2', 'germany', { destroyer: 1 }]]), 'combat');
    return endCombat(go(go(s, 's2', 'destroyer', 'germany', 's1'), 'A', 'bomber', 'germany', 'I'));
  };
  const s = at('uk');
  assert.equal(count(s, 's1', 'fighter', 'uk'), 1);
  assert.ok(!defenders(s, s.battles.I).some((u) => u.type === 'fighter'), 'it sits out the battle at home');
  assert.equal(count(at('france'), 's1', 'fighter', 'france'), 1, 'France is at war with Germany');
  assert.equal(count(at('usa'), 's1', 'fighter', 'usa'), 0, 'the United States isn\'t');
  // With nothing else at home, it defends its own territory instead.
  const alone = toPhase(game([['s1', 'uk', { destroyer: 1 }], ['I', 'uk', { fighter: 1 }], ['A', 'germany', { bomber: 1 }], ['s2', 'germany', { destroyer: 1 }]]), 'combat');
  assert.equal(count(endCombat(go(go(alone, 's2', 'destroyer', 'germany', 's1'), 'A', 'bomber', 'germany', 'I')), 'I', 'fighter', 'uk'), 1);
});

test('D46: scrambled planes whose home has fallen land one space away, or are lost', () => {
  // The fighter joins the cruiser in Sea 2 while two battleships cover a landing on Isle from Sea 1.
  const fall = (extra = [], change = () => {}) => {
    let s = toPhase(game([['A', 'germany', { infantry: 2 }], ['s1', 'germany', { transport: 1, battleship: 2 }], ['s3', 'germany', { destroyer: 1 }],
      ['s2', 'uk', { cruiser: 1 }], ['I', 'uk', { infantry: 5, fighter: 1 }], ...extra]), 'combat');
    change(s);
    s = go(go(s, 's3', 'destroyer', 'germany', 's2'), 'A', 'infantry', 'germany', 's1');
    s = endCombat(go(s, 's1', 'infantry', 'germany', 'I'));
    assert.equal(count(s, 's2', 'fighter', 'uk'), 1);
    s = act(s, { type: 'battle', id: 'I', step: 'fire' }, [1, 1, 1, 1, 6, 6, 6, 6, 6]);
    s = act(s, { type: 'battle', id: 'I', step: 'fire' }, [1, 6, 6]);
    assert.equal(s.zones.I.owner, 'germany');
    assert.equal(count(s, 's2', 'fighter', 'uk'), 1, 'it waits until all combat is over');
    return act(s, { type: 'battle', id: 's2', step: 'fire' }, [6, 1, 6]); // the destroyer goes down
  };
  assert.equal(count(fall(), 'D', 'fighter', 'uk'), 1, 'to French Delta');
  const taken = (s) => { s.zones.D.owner = 'germany'; };
  const lost = fall([], taken);
  assert.equal(Object.values(lost.zones).flatMap((z) => z.units).filter((u) => u.type === 'fighter').length, 0);
  assert.match(lost.log.at(-1).msg, /Fighter.*nowhere to land/);
  const deck = fall([['s3', 'uk', { carrier: 1 }]], taken);
  assert.equal(unit(deck, 's3', 'fighter').on, unit(deck, 's3', 'carrier').id, 'or a carrier in the next zone');
});

test('D59: a defending plane left without its deck lands at the best defended place within one space', () => {
  const land = (setup) => {
    let s = toPhase(game([['s3', 'germany', { submarine: 3 }], ['s2', 'uk', { carrier: 1, fighter: 1 }], ...setup]), 'combat');
    s = endCombat(go(s, 's3', 'submarine', 'germany', 's2'));
    s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 1, 1]);
    assert.equal(count(s, 's2', 'carrier'), 0);
    return Object.keys(s.zones).filter((z) => count(s, z, 'fighter', 'uk'));
  };
  assert.deepEqual(land([['I', 'uk', { infantry: 1 }], ['D', 'france', { infantry: 3 }]]), ['D'], 'an ally\'s stronger territory');
  assert.deepEqual(land([['I', 'uk', { infantry: 4 }], ['D', 'france', { infantry: 3 }]]), ['I']);
  assert.deepEqual(land([['I', 'uk', { infantry: 1 }], ['s1', 'uk', { carrier: 1, battleship: 1 }]]), ['s1'], 'a carrier in the next zone, with its escort');
  // Nothing to choose between them: land before a carrier in the next zone.
  assert.deepEqual(land([['I', 'uk', { infantry: 1 }], ['s1', 'uk', { carrier: 1 }]]), ['I']);
});

// ---------- E and G. Planes on carriers ----------

// Power p's fighter is aboard owner's carrier in `zone`.
const aboard = (s, zone, p, owner) => { const f = unit(s, zone, 'fighter', p); f.on = unit(s, zone, 'carrier', owner).id; return s; };

test('D39: an ally\'s guest planes are cargo on an attacking carrier, and go down with it', () => {
  for (const from of ['s1', 's2']) { // sailing in, or attacking where it already was
    let s = aboard(game([[from, 'uk', { carrier: 1, destroyer: 1 }], [from, 'france', { fighter: 1 }], ['s2', 'germany', { cruiser: 2 }]]), from, 'france', 'uk');
    s = asPower(s, 'uk');
    if (from === 's1') s = go(go(s, 's1', 'carrier', 'uk', 's2'), 's1', 'destroyer', 'uk', 's2');
    s = endCombat(s);
    s = act(s, { type: 'battle', id: 's2', step: 'fire', manual: true }, [6, 1, 1]);
    const cv = unit(s, 's2', 'carrier').id;
    s = act(s, { type: 'battle', id: 's2', step: 'casualties', ids: [cv, cv] });
    assert.equal(Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === 'france').length, 0, from);
    assert.match(s.battles.s2.lost.map((x) => `${x.owner} ${x.type}`).join(), /france fighter/);
  }
});

test('D40: nothing takes off from a damaged carrier until it is repaired', () => {
  const s = aboard(game([['s2', 'uk', { carrier: 1 }], ['s2', 'france', { fighter: 1 }], ['s1', 'germany', { destroyer: 1 }]]), 's2', 'france', 'uk');
  unit(s, 's2', 'carrier').dmg = 1;
  for (const phase of ['combat', 'noncombat']) {
    assert.throws(() => go(asPower(structuredClone(s), 'france', phase), 's2', 'fighter', 'france', phase === 'combat' ? 's1' : 'D'), /can't take off.*damaged/);
  }
  assert.doesNotThrow(() => act(asPower(structuredClone(s), 'france', 'noncombat'), { type: 'endPhase' }), 'it isn\'t lost: it stays aboard');
  // Its own planes stay aboard too when the damaged carrier sails.
  const own = asPower(aboard(game([['s2', 'uk', { carrier: 1, fighter: 1 }]]), 's2', 'uk', 'uk'), 'uk', 'noncombat');
  unit(own, 's2', 'carrier').dmg = 1;
  const t = go(own, 's2', 'carrier', 'uk', 's3');
  assert.equal(unit(t, 's3', 'fighter').on, unit(t, 's3', 'carrier').id);
});

test('D40: planes aboard a carrier that was already damaged can\'t defend it, and are lost with it', () => {
  let s = toPhase(game([['s2', 'uk', { carrier: 1, fighter: 1 }], ['s1', 'germany', { destroyer: 1 }]]), 'combat');
  unit(s, 's2', 'carrier').dmg = 1;
  s = endCombat(go(s, 's1', 'destroyer', 'germany', 's2'));
  assert.deepEqual(defenders(s, s.battles.s2).map((u) => u.type), ['carrier']);
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 6]);
  assert.equal(s.battles.s2.result, 'attacker');
  assert.equal(Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.type === 'fighter').length, 0);
});

test('D40: planes of a carrier damaged in battle must land elsewhere', () => {
  let s = toPhase(game([['s2', 'uk', { carrier: 1, fighter: 1 }], ['s1', 'germany', { submarine: 1 }]]), 'combat');
  s = endCombat(go(s, 's1', 'submarine', 'germany', 's2'));
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 6, 6]);
  assert.equal(unit(s, 's2', 'carrier').dmg, 1);
  s = act(s, { type: 'battle', id: 's2', step: 'submerge' });
  assert.equal(count(s, 's2', 'fighter'), 0);
  assert.equal(count(s, 'I', 'fighter', 'uk') + count(s, 'D', 'fighter', 'uk'), 1, 'one space, to friendly land');
  // The attacker's own planes land in non-combat, but not back on the damaged deck.
  let t = asPower(game([['s1', 'uk', { carrier: 1, fighter: 1, destroyer: 1 }], ['s2', 'germany', { destroyer: 1 }]]), 'uk');
  t = endCombat(go(t, 's1', undefined, 'uk', 's2'));
  t = act(t, { type: 'battle', id: 's2', step: 'fire', manual: true }, [1, 6, 1]);
  t = act(t, { type: 'battle', id: 's2', step: 'casualties', ids: [unit(t, 's2', 'carrier', 'uk').id] });
  t = endCombat(t);
  assert.throws(() => act(t, { type: 'endPhase' }), /CRASH/);
  assert.equal(count(act(go(t, 's2', 'fighter', 'uk', 'I'), { type: 'endPhase' }), 'I', 'fighter', 'uk'), 1);
});

// ---------- G. Conduct combat ----------

const fire = (s, id, dice, extra = {}) => act(s, { type: 'battle', id, step: 'fire', ...extra }, dice);
// A landing on Delta from Sea 2 against a destroyer there, a raid on Charlie, a land attack on Echo and a sea battle in Sea 3.
const threeKinds = (rules = 'standard') => {
  let s = landing([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { destroyer: 1 }], ['D', 'france', { infantry: 1 }], ['A', 'germany', { bomber: 1 }],
    ['B', 'germany', { infantry: 1 }], ['E', 'ussr', { infantry: 1 }]], { rules });
  s.war = [...new Set([...s.war, 'germany|ussr'])];
  s = ashore(go(s, 's1', 'destroyer', 'germany', 's2'));
  return endCombat(go(go(s, 'A', 'bomber', 'germany', 'C', { raid: true }), 'B', 'infantry', 'germany', 'E'));
};
const blocked = (s) => Object.entries(s.battles).filter(([, b]) => battleBlock(s, b)).map(([id]) => id).sort();

test('D47: bombing raids come first, then landings with their sea battles, then the rest', () => {
  let s = threeKinds();
  assert.deepEqual(Object.keys(s.battles).sort(), ['D', 'E', 'raid:C', 's2']);
  assert.deepEqual(blocked(s), ['D', 'E', 's2']);
  assert.throws(() => fire(s, 's2'), /bombing raid.*Charlie.*first/i);
  assert.throws(() => fire(s, 'E'), /bombing raid.*first/i);
  s = act(s, { type: 'battle', id: 'raid:C', step: 'fire' }, [6, 1]);
  assert.deepEqual(blocked(s), ['D', 'E']);
  assert.throws(() => fire(s, 'E'), /landing.*Delta.*first/i);
  assert.throws(() => fire(s, 'D'), /sea battle/);
  s = fire(fire(s, 's2', [1, 6]), 'D', [1, 6]);
  assert.equal(s.zones.D.owner, 'germany');
  s = fire(s, 'E', [1, 6]);
  assert.equal(endCombat(s).phase, 'noncombat');
});

test('D47: one battle is fought to its end before the next begins', () => {
  let s = toPhase(game([['B', 'germany', { infantry: 2 }], ['A', 'germany', { infantry: 2 }], ['E', 'ussr', { infantry: 2 }], ['C', 'france', { infantry: 2 }]]), 'combat');
  s.war.push('germany|ussr');
  s = endCombat(go(go(s, 'B', 'infantry', 'germany', 'E'), 'A', 'infantry', 'germany', 'C'));
  s = fire(s, 'E', [6, 6, 6, 6]);
  assert.throws(() => fire(s, 'C'), /Finish the battle in Echo first/);
  s = act(s, { type: 'battle', id: 'E', step: 'retreat', to: 'B' });
  assert.ok(fire(s, 'C', [6, 6, 6, 6]).battles.C.round);
  // A game saved with two battles under way can finish both.
  s.battles.C.round = 1; s.battles.C.status = 'decide'; s.battles.E.status = 'decide'; s.battles.E.round = 1;
  assert.deepEqual(blocked(s), []);
});

test('D47: Tournament Rules leave the order to the attacker, except a landing\'s own sea battle', () => {
  assert.deepEqual(blocked(threeKinds('lhtr')), ['D']);
  assert.deepEqual(blocked(threeKinds('bloodbath')), ['D', 'E', 's2']);
});

test('D47: a raid is flown before the same turn\'s attack takes the territory, and is called off if nothing is left to bomb', () => {
  const both = (rules) => endCombat(go(go(toPhase(game([['A', 'germany', { bomber: 1, infantry: 1 }]], { rules }), 'combat'), 'A', 'bomber', 'germany', 'C', { raid: true }), 'A', 'infantry', 'germany', 'C'));
  let s = both('standard');
  assert.equal(s.zones.C.owner, 'france', 'not taken yet');
  assert.throws(() => fire(s, 'C'), /bombing raid/i);
  s = act(s, { type: 'battle', id: 'raid:C', step: 'fire' }, [6, 2]);
  assert.equal(s.zones.C.factory.dmg, 4);
  s = fire(s, 'C');
  assert.deepEqual([s.zones.C.owner, s.zones.C.factory.dmg], ['germany', 4]);
  // Tournament Rules: taken first, there is nothing to bomb any more.
  let t = fire(both('lhtr'), 'C');
  assert.equal(t.zones.C.owner, 'germany');
  t = act(t, { type: 'battle', id: 'raid:C', step: 'fire' });
  assert.equal(t.battles['raid:C'].status, 'done');
  assert.equal(count(t, 'C', 'bomber', 'germany'), 1);
});

test('D58: AA guns alone don\'t fight: they fire at planes once, then the territory is taken', () => {
  const at = (from, rules, dice) => {
    let s = toPhase(game([['A', 'germany', from], ['D', 'france', { infantry: 1 }], ['C', 'france', { aa: 2 }]], { rules }), 'combat');
    s = endCombat(go(s, 'A', undefined, 'germany', 'C'));
    return s.battles.C ? fire(s, 'C', dice) : s;
  };
  for (const rules of ['standard', 'bloodbath', 'lhtr']) {
    const s = at({ infantry: 1 }, rules);
    assert.deepEqual([s.phase, s.zones.C.owner], ['noncombat', 'germany'], `${rules}: no battle without planes`);
    assert.equal(count(s, 'C', 'aa'), rules === 'standard' ? 0 : 2, rules);
    const t = at({ infantry: 1, fighter: 1 }, rules, [1]);
    assert.equal(t.battles.C.rolls.length, 1, `${rules}: only the AA fire`);
    assert.deepEqual([t.zones.C.owner, count(t, 'C', 'fighter'), count(t, 'C', 'infantry', 'germany'), t.battles.C.result], ['germany', 0, 1, 'attacker'], rules);
  }
  // Planes on their own destroy the guns but can't take the land.
  const u = at({ fighter: 1 }, 'standard', [6]);
  assert.deepEqual([u.zones.C.owner, count(u, 'C', 'aa'), count(u, 'C', 'fighter'), u.battles.C.status], ['france', 0, 1, 'done']);
});

// Sea 3, beside Jade (Japan's capital), has the kamikaze symbol. Britain is at war with Japan and sails from Sea 2.
const KAMIKAZE_SEAS = SEAS.map((z) => (z.id === 's3' ? { ...z, kamikaze: true } : z));
const pacific = (setup, { rules = 'standard', lands = [], edges = [] } = {}) => {
  board({ lands, edges });
  const all = [...LANDS, ...lands], adj = Object.fromEntries([...all, ...SEAS].map((z) => [z.id, [...neighbors(z.id)]]));
  useMap({ lands: all, seas: KAMIKAZE_SEAS, adj, canals: [] });
  const s = newGame({ setup, rules });
  s.war = [...new Set([...s.war, 'japan|uk'])];
  if (rules === 'bloodbath') s.kamikazeOpen = true;
  return asPower(s, 'uk');
};
const sail = (s, dice) => act(go(s, 's2', undefined, 'uk', 's3'), { type: 'endPhase' }, dice);
const suicide = (s) => Object.values(s.battles).flatMap((b) => b.rolls).filter((r) => /Kamikaze/.test(r.label)).flatMap((r) => r.dice.map((d) => d.r));

test('D48: Japan has 6 kamikaze strikes, spent before combat on warships attacking its units in a marked zone', () => {
  const fleet = [['s2', 'uk', { cruiser: 1, destroyer: 2, submarine: 1, transport: 1, battleship: 1 }], ['s3', 'japan', { destroyer: 1 }]];
  let s = pacific(fleet);
  assert.equal(kamikazesLeft(s), 6);
  s = sail(s, [2, 3, 1]);
  // At most half of what is left; the ships one hit sinks, dearest first; hits on a 2; never the submarine or the transport.
  assert.deepEqual(suicide(s), [2, 3, 1]);
  assert.equal(kamikazesLeft(s), 3);
  assert.deepEqual([count(s, 's3', 'cruiser'), count(s, 's3', 'destroyer', 'uk'), count(s, 's3', 'battleship'), count(s, 's3', 'submarine'), count(s, 's3', 'transport')], [0, 1, 1, 1, 1]);
  assert.ok(s.log.some((l) => /Kamikaze strikes in Sea 3: 2 of 3 hit.*Cruiser.*Destroyer.*3 strikes left/.test(l.msg)), s.log.map((l) => l.msg).join('\n'));
  assert.deepEqual(attackers(s, s.battles.s3).map((u) => u.type).sort(), ['battleship', 'destroyer', 'submarine', 'transport'], 'the rest fight');
  // The supply runs down over the game: 6, 3, 1, 0.
  for (const left of [1, 0, 0]) {
    const t = pacific([['s2', 'uk', { cruiser: 4 }], ['s3', 'japan', { destroyer: 1 }]]);
    t.kamikazes = kamikazesLeft(s);
    s = sail(t, [6, 6, 6]);
    assert.equal(kamikazesLeft(s), left);
  }
});

test('D48: no strikes in other zones, at powers at peace with Japan, or without an attack on Japan\'s units or a landing', () => {
  const none = (s) => assert.deepEqual([suicide(s), kamikazesLeft(s)], [[], 6]);
  let s = pacific([['s1', 'uk', { cruiser: 1 }], ['s2', 'japan', { destroyer: 1 }]]);
  none(endCombat(go(s, 's1', 'cruiser', 'uk', 's2')));
  s = pacific([['s2', 'uk', { cruiser: 1 }], ['s3', 'germany', { destroyer: 1 }]]);
  none(sail(s));
  s = pacific([['s2', 'france', { cruiser: 1 }], ['s3', 'germany', { destroyer: 1 }], ['s3', 'japan', { destroyer: 1 }]]);
  s = asPower(s, 'france');
  none(endCombat(go(s, 's2', 'cruiser', 'france', 's3')));
  // Defenders who already expect twice the attackers' hits don't need them.
  none(sail(pacific([['s2', 'uk', { destroyer: 1 }], ['s3', 'japan', { battleship: 2, destroyer: 1 }]])));
});

test('D48: a landing in a marked zone draws strikes, and any strike there stops its bombardment, hit or miss', () => {
  const invade = (rules, dice, more = {}) => {
    let s = pacific([['I', 'uk', { infantry: 1 }], ['s2', 'uk', { transport: 1, battleship: 1, ...more }], ['J', 'japan', { infantry: 3 }]], { rules });
    s = go(go(s, 'I', 'infantry', 'uk', 's2'), 's2', undefined, 'uk', 's3');
    return act(go(s, 's3', 'infantry', 'uk', 'J'), { type: 'endPhase' }, dice);
  };
  // Japan itself is being invaded: every strike may be used, two to a ship.
  let s = invade('standard', [6, 1]);
  assert.deepEqual([suicide(s), kamikazesLeft(s), unit(s, 's3', 'battleship').dmg], [[6, 1], 4, 1]);
  s = fire(s, 'J', [6, 6, 6, 6]);
  assert.ok(!s.battles.J.rolls.some((r) => /bombardment/i.test(r.label)));
  s = invade('standard', [1, 2, 6, 1], { cruiser: 1 }); // each once, then each again
  assert.deepEqual([count(s, 's3', 'battleship'), count(s, 's3', 'cruiser')], [0, 0]);
  // Bloodbath: strikes don't stop the bombardment.
  s = fire(invade('bloodbath', [6, 6]), 'J', [1, 6, 6, 6, 6]);
  assert.ok(s.battles.J.rolls.some((r) => /bombardment/i.test(r.label)));
  // Tournament Rules have none.
  s = invade('lhtr', []);
  assert.deepEqual([suicide(s), kamikazesLeft(s)], [[], 0]);
});

test('D48: a landing elsewhere draws one strike at the ships that would bombard, even at an undamaged battleship', () => {
  const isle = { id: 'K', name: 'Keep', owner: 'japan', value: 1 };
  let s = pacific([['I', 'uk', { infantry: 1 }], ['s2', 'uk', { transport: 1, battleship: 1 }], ['K', 'japan', { infantry: 1 }]], { lands: [isle], edges: [['K', 's3']] });
  s = go(go(s, 'I', 'infantry', 'uk', 's2'), 's2', undefined, 'uk', 's3');
  s = act(go(s, 's3', 'infantry', 'uk', 'K'), { type: 'endPhase' }, [1]);
  assert.deepEqual([suicide(s), kamikazesLeft(s), unit(s, 's3', 'battleship').dmg], [[1], 5, 1]);
});

test('D48: an attack whose ships are all sunk is over; a carrier takes down only the planes that were its cargo', () => {
  let s = sail(pacific([['s2', 'uk', { destroyer: 1 }], ['s3', 'japan', { destroyer: 1 }]]), [1]);
  assert.deepEqual([s.phase, s.battles.s3.status, s.battles.s3.result], ['battle', 'done', 'defender']);
  assert.equal(endCombat(s).phase, 'noncombat');
  // An ally's planes on a carrier sunk this way are lost with it; its own planes are in the air.
  s = pacific([['s2', 'uk', { carrier: 1, fighter: 1 }], ['s2', 'anzac', { fighter: 1 }], ['s3', 'japan', { cruiser: 1 }]]);
  for (const u of s.zones.s2.units.filter((x) => x.type === 'fighter')) u.on = unit(s, 's2', 'carrier').id;
  s = go(go(s, 's2', 'carrier', 'uk', 's3'), 's2', 'fighter', 'uk', 's3');
  s.zones.s3.units.find((u) => u.type === 'carrier').dmg = 1;
  s = act(s, { type: 'endPhase' }, [1]);
  assert.deepEqual([count(s, 's3', 'carrier'), count(s, 's3', 'fighter', 'uk'), count(s, 's3', 'fighter', 'anzac')], [0, 1, 0]);
});

test('D48: in Bloodbath kamikazes wait until the Allies take one of five islands or Japan\'s income falls from 37', () => {
  realBoard();
  const fresh = () => { const s = newGame({ setup: SETUP, rules: 'bloodbath' }); setWar(s, 'usa', 'japan'); return s; };
  let s = fresh();
  assert.equal(kamikazesLeft(s), 0, 'locked at the start');
  capture(asPower(s, 'japan'), 'guam', 'japan');
  assert.equal(kamikazesLeft(s), 0);
  capture(asPower(s, 'usa'), 'guam', 'usa');
  assert.equal(kamikazesLeft(s), 6, 'retaken');
  s = fresh();
  const own = (n) => { for (const id of ['western-us', 'central-us']) s.zones[id].owner = n.includes(id) ? 'japan' : 'usa'; s = passTurn(asPower(s, 'japan')); };
  own(['western-us', 'central-us']);
  assert.equal(kamikazesLeft(s), 0, 'rich, but not fallen');
  own([]);
  assert.equal(kamikazesLeft(s), 6);
  // Standard has them from the start, in games saved before the rule too.
  assert.equal(kamikazesLeft(newGame({ setup: SETUP })), 6);
  assert.deepEqual(REAL_SEAS.filter((z) => z.kamikaze).map((z) => z.id), ['sz6', 'sz17', 'sz19', 'sz20', 'sz22', 'sz35']);
});

test('D48: in Bloodbath Japan may strike at ships that only sail into a marked zone', () => {
  let s = pacific([['s2', 'uk', { cruiser: 1 }], ['s3', 'germany', { destroyer: 1 }]], { rules: 'bloodbath' });
  s = sail(s, [1]);
  assert.deepEqual([suicide(s), count(s, 's3', 'cruiser')], [[1], 0]);
});

// A raid on Charlie (its factory; `bases` adds an air and a naval base) by these German units from Alpha.
const raid = (planes, { rules = 'standard', defence = {}, bases = false, by = planes } = {}) => {
  let s = toPhase(game([['A', 'germany', planes], ['C', 'france', defence]], { rules }), 'combat');
  if (bases) Object.assign(s.zones.C, { airbase: { dmg: 0 }, navalbase: { dmg: 0 } });
  for (const type of Object.keys(by)) s = go(s, 'A', type, 'germany', 'C', { raid: true });
  return endCombat(s);
};
const bomb = (s, dice, extra = {}) => act(s, { type: 'battle', id: 'raid:C', step: 'fire', ...extra }, dice);
const labels = (b) => b.rolls.map((r) => `${r.side} ${r.label}: ${r.dice.map((d) => d.r).join(' ')}`);

test('D49: fighters may escort a raid, but only alongside bombers, and fight nowhere else', () => {
  assert.throws(() => raid({ fighter: 1 }), /TAKEBACK:.*Fighter.*Charlie.*no bombers/);
  const s = endCombat(bomb(raid({ fighter: 1, bomber: 1 }), [6, 3]));
  assert.equal(s.zones.C.factory.dmg, 5, 'the escort drops no bombs and is not shot at');
  assert.equal(count(go(s, 'C', 'fighter', 'germany', 'A'), 'A', 'fighter'), 1, 'and flies home in non-combat');
  // Sent to Charlie on a raid, it takes no part in the land battle there.
  let t = toPhase(game([['A', 'germany', { fighter: 1, bomber: 1, infantry: 1 }], ['C', 'france', { infantry: 1 }]]), 'combat');
  t = endCombat(go(go(go(t, 'A', 'fighter', 'germany', 'C', { raid: true }), 'A', 'bomber', 'germany', 'C', { raid: true }), 'A', 'infantry', 'germany', 'C'));
  assert.deepEqual(attackers(t, t.battles.C).map((u) => u.type), ['infantry']);
  // Tournament Rules: only bombers fly raids.
  assert.throws(() => raid({ fighter: 1, bomber: 1 }, { rules: 'lhtr' }), /Only bombers/);
});

test('D49: interceptors meet the raid in one round of air battle, everyone at 1, before the bombs fall', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath']) {
    let s = raid({ fighter: 1, bomber: 1 }, { rules, defence: { fighter: 3 } });
    assert.equal(s.zones.C.units.filter((u) => u.intercept).length, 3, `${rules}: they rise`);
    s = bomb(s, [1, 2, 1, 2, 2]); // the Germans hit once, the French once
    assert.deepEqual(labels(s.battles['raid:C']), ['att Air battle: 1 2', 'def Air battle: 1 2 2']);
    assert.ok(s.battles['raid:C'].rolls.every((r) => r.dice.every((d) => d.v === 1)));
    assert.deepEqual([count(s, 'C', 'fighter', 'france'), count(s, 'C', 'fighter', 'germany'), count(s, 'C', 'bomber')], [2, 0, 1], 'the escort is lost before the bomber');
    assert.equal(s.battles['raid:C'].status, 'decide');
    s = bomb(s, [6, 2]);
    assert.deepEqual([s.battles['raid:C'].status, s.zones.C.factory.dmg], ['done', 4]);
    assert.ok(!Object.values(s.zones).some((z) => z.units.some((u) => u.intercept)), 'they are home again');
  }
  // All the bombers shot down: no bombs. The attacker may choose its own losses.
  const s = bomb(raid({ bomber: 1 }, { defence: { fighter: 1 } }), [6, 1]);
  assert.deepEqual([s.battles['raid:C'].result, s.zones.C.factory.dmg], ['defender', 0]);
  let t = bomb(raid({ fighter: 1, bomber: 2 }, { defence: { fighter: 3 } }), [6, 6, 6, 1, 6, 6], { manual: true });
  assert.equal(t.battles['raid:C'].pending.step, 'air');
  t = act(t, { type: 'battle', id: 'raid:C', step: 'casualties', ids: [unit(t, 'C', 'bomber').id] });
  assert.deepEqual([count(t, 'C', 'bomber'), count(t, 'C', 'fighter', 'germany'), t.battles['raid:C'].status], [1, 1, 'decide']);
});

test('D49: the automatic defender sends its fighters up only when it is worth it, and never tactical bombers', () => {
  const up = (planes, defence, more = (s) => s) => {
    let s = toPhase(game([['A', 'germany', planes], ['C', 'france', defence], ['B', 'germany', { tank: 6 }]]), 'combat');
    for (const type of Object.keys(planes)) s = go(s, 'A', type, 'germany', 'C', { raid: true });
    s = more(s);
    return endCombat(s).zones.C.units.filter((u) => u.intercept).length;
  };
  assert.equal(up({ bomber: 1 }, { fighter: 1 }), 1, 'one bomber: worth more than the risk');
  assert.equal(up({ fighter: 4, bomber: 1 }, { fighter: 1 }), 0, 'too many escorts');
  assert.equal(up({ bomber: 1 }, { tactical: 2 }), 0);
  // Charlie attacked by land as well: they go up only if it stays twice as strong without them.
  const attack = (s) => {
    s.zones.A.units.push(...s.zones.B.units.splice(0)); // the tanks
    return go(s, 'A', 'tank', 'germany', 'C');
  };
  assert.equal(up({ bomber: 1 }, { fighter: 2, infantry: 2 }, attack), 0, 'needed at home');
  assert.equal(up({ bomber: 1 }, { fighter: 2, infantry: 20 }, attack), 2);
});

test('D49: interceptors take no part in a land battle there, and if the territory falls they land one space away', () => {
  let s = toPhase(game([['A', 'germany', { bomber: 1, infantry: 1 }], ['C', 'france', { fighter: 2, infantry: 2 }]]), 'combat');
  s = endCombat(go(go(s, 'A', 'bomber', 'germany', 'C', { raid: true }), 'A', 'infantry', 'germany', 'C'));
  assert.deepEqual(defenders(s, s.battles.C).map((u) => u.type), ['infantry', 'infantry']);
  s = bomb(bomb(s, [6, 6, 6]), [6, 1]);
  assert.ok(s.zones.C.units.some((u) => u.intercept), 'out of the fight until all combat is over');
  s.zones.C.units = s.zones.C.units.filter((u) => !(u.owner === 'france' && u.type === 'infantry'));
  s = fire(s, 'C');
  assert.equal(s.zones.C.owner, 'germany');
  assert.equal(count(s, 'D', 'fighter', 'france'), 2, 'to Delta');
  assert.ok(s.zones.D.units.every((u) => !u.intercept));
});

test('D50: raiders may be split among the targets in one territory, each firing at its own bombers', () => {
  const planes = { bomber: 2, tactical: 1 };
  let s = bomb(raid(planes, { bases: true }), [6, 5, 6, 1, 6, 3], { targets: { factory: { bomber: 1 }, airbase: { bomber: 1 }, navalbase: { tactical: 1 } } });
  assert.deepEqual([s.zones.C.factory.dmg, s.zones.C.airbase.dmg, s.zones.C.navalbase.dmg], [7, 3, 3], 'd6+2, d6+2, d6');
  assert.deepEqual(s.battles['raid:C'].rolls.map((r) => r.dice.length), [1, 1, 1, 1, 1, 1]);
  const split = (targets) => bomb(raid(planes, { bases: true }), [], { targets });
  assert.throws(() => split({ factory: { bomber: 1 } }), /every bomber a target/i);
  assert.throws(() => split({ factory: { bomber: 2, tactical: 1 } }), /Tactical bombers can't bomb a factory/);
  assert.throws(() => split({ factory: { bomber: 3 }, airbase: { tactical: 1 } }), /only have 2/);
  // One target for all: a tactical bomber that can't bomb it takes a base.
  s = bomb(raid(planes, { bases: true }), [6, 6, 1, 1, 6, 4], { target: 'factory' });
  assert.deepEqual([s.zones.C.factory.dmg, s.zones.C.airbase.dmg], [6, 4]);
  // The attacker loses a bomber of its choice: of a mixed group the cheaper one, unless it chooses.
  s = bomb(raid(planes, { bases: true }), [6, 1, 6, 2, 2], { target: 'airbase' });
  assert.deepEqual([count(s, 'C', 'bomber'), count(s, 'C', 'tactical')], [2, 0]);
  let t = bomb(raid(planes, { bases: true }), [6, 1, 6], { target: 'airbase', manual: true });
  assert.equal(t.battles['raid:C'].pending.step, 'flak');
  t = act(t, { type: 'battle', id: 'raid:C', step: 'casualties', ids: [unit(t, 'C', 'bomber').id] }, [1, 1]);
  assert.deepEqual([count(t, 'C', 'bomber'), count(t, 'C', 'tactical'), t.battles['raid:C'].status, t.zones.C.airbase.dmg], [1, 1, 'done', 4]);
});

test('D50: a tactical bomber sent to raid a factory is told what it can bomb', () => {
  assert.throws(() => raid({ tactical: 1 }), /Tactical bombers can bomb only air bases and naval bases, and Charlie has neither/);
  const s = toPhase(game([['A', 'germany', { bomber: 1 }]]), 'combat');
  assert.throws(() => go(s, 'A', 'bomber', 'germany', 'D', { raid: true }), /Delta has no factory, air base or naval base/);
});

// A landing on Delta with an infantry by sea, one more by land from Charlie and a fighter.
const mixedLanding = (rules = 'standard', extra = {}) => {
  let s = landing([['A', 'germany', { fighter: 1 }], ['D', 'france', { infantry: 4 }], ...(extra.land === false ? [] : [['C', 'germany', { infantry: 1 }]])], { rules });
  s.zones.C.owner = 'germany';
  s = go(ashore(s), 'A', 'fighter', 'germany', 'D');
  if (extra.land !== false) s = go(s, 'C', 'infantry', 'germany', 'D');
  return fire(endCombat(s), 'D', [6, 6, 6, 6, 6, 6, 6]);
};

test('D51: units that came by land and planes may leave a landing together; what came by sea fights on', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath']) {
    let s = mixedLanding(rules);
    assert.deepEqual(retreatOptions(s, s.battles.D), ['C'], rules);
    assert.throws(() => act(s, { type: 'battle', id: 'D', step: 'retreat', air: true }), /together/, 'not the planes alone');
    s = act(s, { type: 'battle', id: 'D', step: 'retreat', to: 'C' });
    assert.deepEqual([count(s, 'C', 'infantry', 'germany'), count(s, 'D', 'infantry', 'germany'), count(s, 'D', 'fighter')], [1, 1, 1]);
    assert.deepEqual(attackers(s, s.battles.D).map((u) => u.type), ['infantry'], 'the plane is out of the fight');
    assert.equal(s.battles.D.status, 'decide');
    assert.deepEqual(retreatOptions(s, s.battles.D), [], 'the rest came by sea');
    s = fire(s, 'D', [6, 1]);
    assert.equal(s.battles.D.result, 'defender');
    // With nothing that came by land, the planes may go on their own.
    s = act(mixedLanding(rules, { land: false }), { type: 'battle', id: 'D', step: 'retreat', air: true });
    assert.equal(attackers(s, s.battles.D).length, 1);
  }
});

test('D51: in Tournament Rules no land unit leaves a landing, but the planes may', () => {
  let s = mixedLanding('lhtr');
  assert.deepEqual(retreatOptions(s, s.battles.D), []);
  s = act(s, { type: 'battle', id: 'D', step: 'retreat', air: true });
  assert.deepEqual(attackers(s, s.battles.D).map((u) => u.type), ['infantry', 'infantry']);
});

test('D52: a landing waits for the sea zone to be clear of all but transports and submerged submarines', () => {
  // France lands from a British transport. The submarine sinks its destroyer, and the fighter left can't touch the submarine.
  let s = game([['s1', 'uk', { transport: 1 }], ['s1', 'france', { infantry: 1, destroyer: 1 }], ['C', 'france', { fighter: 1 }], ['s1', 'germany', { submarine: 1 }]]);
  unit(s, 's1', 'infantry').on = unit(s, 's1', 'transport').id;
  s = go(go(asPower(s, 'france'), 's1', 'infantry', 'france', 'A'), 'C', 'fighter', 'france', 's1');
  s = endCombat(act(s, { type: 'seaFight', zone: 's1', attack: true }));
  assert.deepEqual(Object.keys(s.battles).sort(), ['A', 's1']);
  s = fire(s, 's1', [6, 6, 1]);
  assert.deepEqual([s.battles.s1.result, count(s, 's1', 'submarine'), count(s, 's1', 'fighter')], ['stalemate', 1, 1]);
  assert.deepEqual([count(s, 's1', 'infantry', 'france'), count(s, 'A', 'infantry', 'france')], [1, 0], 'no landing past it');
});

test('D55: transports are sunk when the units left can\'t hit each other', () => {
  // The submarine sinks the destroyer; the fighter left can't hit it, nor it the fighter.
  const planes = (rules) => {
    const s = toPhase(game([['A', 'germany', { fighter: 1 }], ['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { submarine: 1, transport: 2 }]], { rules }), 'combat');
    return fire(endCombat(go(go(s, 's1', 'destroyer', 'germany', 's2'), 'A', 'fighter', 'germany', 's2')), 's2', [6, 6, 1, 6]);
  };
  const s = planes('standard');
  assert.deepEqual([count(s, 's2', 'transport'), count(s, 's2', 'submarine'), s.battles.s2.result], [0, 1, 'stalemate']);
  const b = planes('bloodbath');
  assert.equal(count(b, 's2', 'transport'), 2, 'Bloodbath sinks only a single transport on its own without dice');
});

test('D56: attacking transports left alone may retreat, and are lost only when they can\'t', () => {
  // The cruiser is sunk beside its transport.
  const alone = (rules, stayed = false) => {
    const s = toPhase(game([[stayed ? 's2' : 's1', 'germany', { cruiser: 1, transport: 1 }], ['s2', 'uk', { cruiser: 2 }]], { rules }), 'combat');
    return fire(endCombat(stayed ? s : go(s, 's1', undefined, 'germany', 's2')), 's2', [6, 1, 6]);
  };
  for (const rules of ['standard', 'bloodbath']) {
    let s = alone(rules);
    assert.equal(s.battles.s2.status, 'decide', rules);
    assert.deepEqual(retreatOptions(s, s.battles.s2), ['s1']);
    assert.equal(count(act(s, { type: 'battle', id: 's2', step: 'retreat', to: 's1' }), 's1', 'transport'), 1);
    s = fire(s, 's2', [6, 1]);
    assert.equal(s.battles.s2.result, 'defender', `${rules}: staying on is a round under fire`);
    s = alone(rules, true);
    assert.deepEqual([s.battles.s2.result, count(s, 's2', 'transport')], ['defender', 0], `${rules}: nowhere to go`);
  }
});

test('D56: with only transports left on both sides, the attacker\'s stay or retreat', () => {
  const s = fire(endCombat(go(toPhase(game([['s1', 'germany', { destroyer: 1, transport: 1 }], ['s2', 'uk', { destroyer: 1, transport: 1 }]]), 'combat'), 's1', undefined, 'germany', 's2')), 's2', [1, 1]);
  assert.equal(s.battles.s2.status, 'decide');
  assert.equal(count(act(s, { type: 'battle', id: 's2', step: 'retreat', to: 's1' }), 's1', 'transport'), 1);
  const t = fire(s, 's2');
  assert.deepEqual([t.battles.s2.status, t.battles.s2.result, count(t, 's2', 'transport')], ['done', 'stalemate', 2]);
});

test('D57: ships retreat only to a sea zone that was friendly when the turn began', () => {
  const back = (there, rules, later = () => {}) => {
    const s = asPower(game([['s1', 'germany', { destroyer: 2 }], ['s1', 'uk', there], ['s2', 'uk', { cruiser: 1 }]], { rules }), 'germany');
    let t = go(s, 's1', 'destroyer', 'germany', 's2');
    later(t);
    t = fire(endCombat(t), 's2', [6, 6, 6]);
    return retreatOptions(t, t.battles.s2);
  };
  assert.deepEqual(back({ submarine: 1 }, 'standard'), ['s1'], 'submarines don\'t make a zone hostile');
  assert.deepEqual(back({ transport: 1 }, 'bloodbath'), ['s1'], 'nor do transports');
  assert.deepEqual(back({ transport: 1 }, 'lhtr'), [], 'in Tournament Rules any enemy unit does');
  assert.deepEqual(back({ destroyer: 1 }, 'standard'), [], 'a warship is still there');
  const cleared = (s) => { s.zones.s1.units = s.zones.s1.units.filter((u) => u.owner !== 'uk'); };
  assert.deepEqual(back({ destroyer: 1 }, 'standard', cleared), [], 'cleared this turn: too late');
  const old = (s) => { cleared(s); delete s.turnInfo.hostileSeas; };
  assert.deepEqual(back({ destroyer: 1 }, 'standard', old), ['s1'], 'a turn begun before the rule has no record of it');
});

// ---------- K. Mobilize new units ----------

// Germany at the end of its turn on the test board, with these bought and waiting to be placed.
const placing = (unplaced, opts = {}, change = () => {}) => {
  const s = asPower(game([], opts), 'germany', 'place');
  s.powers.germany.unplaced = unplaced;
  change(s);
  return s;
};
const put = (s, unit, zone) => act(s, { type: 'place', unit, zone });

test('D70: a factory placed this turn takes no units until the next', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath', 'lhtr']) {
    let s = put(placing({ minor: 1, infantry: 1 }, { rules }), 'minor', 'B');
    assert.equal(s.zones.B.factory.size, 'minor', rules);
    assert.ok(!placeSpots(s, 'germany', 'infantry').has('B'), `${rules}: not offered`);
    assert.throws(() => put(s, 'infantry', 'B'), /Can't place/, rules);
    assert.equal(factoryOutput(s, 'B'), 0);
    s = asPower(put(s, 'infantry', 'A'), 'germany', 'place');
    assert.ok(factoryOutput(s, 'B') > 0, `${rules}: it works from the next turn`);
  }
});

test('D71: a factory upgraded this turn still places only what it did as a minor one, and must be undamaged', () => {
  const small = (s) => { s.zones.A.factory = { size: 'minor', dmg: 0 }; };
  let s = put(placing({ upgrade: 1, infantry: 4 }, {}, small), 'upgrade', 'A');
  assert.equal(s.zones.A.factory.size, 'major');
  for (let i = 0; i < 3; i++) s = put(s, 'infantry', 'A');
  assert.throws(() => put(s, 'infantry', 'A'), /factory is full: 3 of 3/);
  // Units placed before the upgrade count too.
  s = put(placing({ upgrade: 1, infantry: 4 }, {}, small), 'infantry', 'A');
  s = put(put(put(s, 'upgrade', 'A'), 'infantry', 'A'), 'infantry', 'A');
  assert.throws(() => put(s, 'infantry', 'A'), /full/);
  assert.equal(factoryOutput(asPower(s, 'germany', 'place'), 'A'), 10, 'a full major factory from the next turn');
  const hit = placing({ upgrade: 1 }, {}, (g) => { g.zones.A.factory = { size: 'minor', dmg: 1 }; });
  assert.throws(() => put(hit, 'upgrade', 'A'), /Can't place/, 'repair it first');
});

test('D72: no factories on islands, except in Tournament Rules', () => {
  const isle = (rules) => {
    const s = asPower(game([], { rules }), 'uk', 'place');
    s.zones.I.factory = null;
    return ['minor', 'major'].filter((t) => getRules(s).facilities[t] && placeSpots(s, 'uk', t).has('I'));
  };
  assert.deepEqual([isle('standard'), isle('blitz'), isle('bloodbath'), isle('lhtr')], [[], [], [], ['minor']]);
  // One that stands there already may be upgraded.
  const s = asPower(game(), 'uk', 'place');
  assert.ok(placeSpots(s, 'uk', 'upgrade').has('I'));
  realBoard();
  const islands = REAL_LANDS.filter((l) => isIsland(l.id)).map((l) => l.id);
  assert.equal(islands.length, 38);
  for (const id of ['japan', 'philippines', 'hawaii', 'ceylon']) assert.ok(islands.includes(id), id);
  for (const id of ['united-kingdom', 'scotland', 'new-guinea', 'dutch-new-guinea', 'egypt']) assert.ok(!islands.includes(id), id);
});

test('D73: a factory, an air base and a naval base may go up in one territory in one turn, but only one of each', () => {
  let s = placing({ minor: 1, airbase: 2, navalbase: 1 }, {}, (g) => { Object.assign(g.zones.C, { owner: 'germany', factory: null }); g.turnInfo.heldAtStart.push('C'); });
  s = put(put(put(s, 'airbase', 'C'), 'navalbase', 'C'), 'minor', 'C');
  assert.ok(s.zones.C.airbase && s.zones.C.navalbase && s.zones.C.factory);
  assert.throws(() => put(s, 'airbase', 'C'), /Can't place/);
});

const US_FACTORIES = ['eastern-us', 'central-us', 'western-us'];
const usSizes = (s) => US_FACTORIES.map((id) => s.zones[id].factory.size);

test('D74: the US factories start minor and become major, free, the moment the US is at war', () => {
  realBoard();
  for (const rules of ['standard', 'blitz', 'bloodbath']) {
    const s = asPower(newGame({ setup: SETUP, rules }), 'usa', 'combat');
    assert.deepEqual(usSizes(s), ['minor', 'minor', 'minor'], rules);
    s.round = 4;
    const t = act(s, { type: 'declareWar', target: 'japan' });
    assert.deepEqual(usSizes(t), ['major', 'major', 'major'], rules);
    assert.equal(factoryOutput(t, 'central-us'), 10, `${rules}: at once`);
    // Attacked first: the same, in the other power's turn.
    const u = act(asPower(newGame({ setup: SETUP, rules }), 'japan', 'combat'), { type: 'declareWar', target: 'usa' });
    assert.deepEqual(usSizes(u), ['major', 'major', 'major'], rules);
  }
  // A factory lost before then stays what its new owner has, and one upgraded this turn isn't held back.
  let s = asPower(newGame({ setup: SETUP }), 'usa', 'place');
  s.round = 3;
  s.zones['western-us'].owner = 'japan';
  s.powers.usa.unplaced = { upgrade: 1 };
  s = put(s, 'upgrade', 'central-us');
  assert.equal(factoryOutput(s, 'central-us'), 3);
  s = act(s, { type: 'declareWar', target: 'germany' });
  assert.deepEqual(usSizes(s), ['major', 'major', 'minor']);
  assert.equal(factoryOutput(s, 'central-us'), 10);
  // Tournament Rules have one size of factory and everyone at war.
  const l = newGame({ setup: SETUP, rules: 'lhtr' });
  assert.equal(factoryOutput(l, 'eastern-us'), 20);
});

test('D74: a saved game\'s US factories end up right, and stay right however often it is loaded', () => {
  realBoard();
  const saved = (at) => { // a game from before the rule: all three major, and no record of it
    const s = newGame({ setup: SETUP });
    s.v = 1; delete s.usMobilized;
    for (const id of US_FACTORIES) s.zones[id].factory.size = 'major';
    if (at) setWar(s, 'usa', 'japan');
    return s;
  };
  let s = upgradeState(saved(false));
  assert.deepEqual(usSizes(s), ['minor', 'minor', 'minor'], 'still at peace');
  s.zones['central-us'].factory.size = 'major'; // bought since
  assert.deepEqual(usSizes(again(s)), ['minor', 'major', 'minor'], 'an upgrade it paid for stays');
  s = act(Object.assign(asPower(s, 'usa', 'combat'), { round: 4 }), { type: 'declareWar', target: 'japan' });
  assert.deepEqual(usSizes(s), ['major', 'major', 'major']);
  const war = upgradeState(saved(true));
  assert.deepEqual(usSizes(war), ['major', 'major', 'major'], 'already at war');
  assert.deepEqual(again(war), war);
});

// ---------- E. Air attacks need a landing ----------

// Bravo has no air base: a fighter from there reaches a ship in Sea 2 with one move left, and no friendly land is that near.
const strike = (extra = [], change = () => {}) => {
  const s = toPhase(game([['B', 'germany', { fighter: 1 }], ['s2', 'uk', { destroyer: 1 }], ...extra]), 'combat');
  change(s);
  return go(s, 'B', 'fighter', 'germany', 's2', { force: true });
};

test('D32: planes can\'t attack where they could never land again', () => {
  assert.throws(() => strike(), /nowhere to land/, 'even when told to go anyway');
  // A carrier that is near enough, or could sail there in non-combat, will do; a damaged or full one won't.
  assert.ok(strike([['s1', 'germany', { carrier: 1 }]]));
  assert.throws(() => strike([['s1', 'germany', { carrier: 1 }]], (s) => { unit(s, 's1', 'carrier').dmg = 1; }), /nowhere to land/);
  const guests = (s) => { for (const u of s.zones.s1.units.filter((x) => x.owner === 'italy')) u.on = unit(s, 's1', 'carrier').id; };
  assert.throws(() => strike([['s1', 'germany', { carrier: 1 }], ['s1', 'italy', { fighter: 2 }]], guests), /nowhere to land/, 'an ally\'s planes can\'t make room');
  // An ally's carrier counts where it is.
  assert.ok(strike([['s1', 'italy', { carrier: 1 }]]));
  board({ lands: [], edges: [], canals: [CANAL] }); // Delta, French, shuts the way from Sea 1 to Sea 2
  const far = toPhase(newGame({ setup: [['s1', 'germany', { carrier: 1 }], ['s3', 'uk', { destroyer: 1 }], ['A', 'germany', { fighter: 1 }]] }), 'combat');
  far.zones.J.owner = 'uk'; far.zones.A.airbase = null;
  assert.throws(() => go(far, 'A', 'fighter', 'germany', 's3'), /nowhere to land/, 'the carrier can\'t come through the canal');
});

test('D32: the map knows in one look how far every zone is from a landing, the same as asking for each', () => {
  realBoard();
  for (const [rules, p] of [['standard', 'germany'], ['standard', 'japan'], ['bloodbath', 'uk'], ['lhtr', 'usa']]) {
    const s = asPower(newGame({ setup: SETUP, rules }), p);
    for (const type of ['fighter', 'bomber']) {
      const u = Object.values(s.zones).flatMap((z) => z.units).find((x) => x.owner === p && x.type === type) ?? { owner: p, type };
      const far = landingDistances(s, p, u);
      for (const zid in s.zones) for (const left of [0, 1, 2, 4]) assert.equal(far.get(zid) <= left, landingInReach(s, p, u, zid, left), `${rules} ${p} ${type} ${zid} ${left}`);
    }
  }
});

test('D32: landings are checked again when combat move ends, as a carrier may have sailed off meanwhile', () => {
  // The carrier goes to fight in Sea X, too far for the fighter, and a ship that fights can't move in non-combat.
  const seas = [...SEAS, { id: 'sx', name: 'Sea X' }, { id: 'sy', name: 'Sea Y' }];
  const adj = { A: ['B', 's1'], B: ['A'], s1: ['A', 's2', 'sy'], s2: ['s1', 's3'], s3: ['s2'], sy: ['s1', 'sx'], sx: ['sy'] };
  useMap({ lands: LANDS.filter((l) => adj[l.id]), seas, adj, canals: [] });
  let s = newGame({ setup: [['B', 'germany', { fighter: 1 }], ['s2', 'uk', { destroyer: 1 }], ['s1', 'germany', { carrier: 1, destroyer: 1 }], ['sx', 'uk', { destroyer: 1 }]] });
  s = go(toPhase(s, 'combat'), 'B', 'fighter', 'germany', 's2');
  assert.ok(endCombat(s).battles.s2);
  s = go(go(s, 's1', 'carrier', 'germany', 'sx'), 's1', 'destroyer', 'germany', 'sx');
  assert.throws(() => endCombat(s), /TAKEBACK:.*Fighter in Sea 2.*nowhere to land/);
  s = act(s, { type: 'takeBack' });
  assert.deepEqual([count(s, 'B', 'fighter'), count(s, 'sx', 'carrier')], [1, 1]);
});

test('D32, D69: planes may count on a carrier bought this turn, wait for it, and are lost if it isn\'t placed there', () => {
  let s = game([['B', 'germany', { fighter: 1 }], ['s2', 'uk', { destroyer: 1 }]]);
  s.powers.germany.pus = 20;
  s = act(act(s, { type: 'buy', units: { carrier: 1 } }), { type: 'endPhase' });
  s = endCombat(go(s, 'B', 'fighter', 'germany', 's2')); // Alpha's factory can put a carrier in Sea 1
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 6]);
  s = endCombat(s);
  assert.throws(() => act(s, { type: 'endPhase' }), /CRASH/, 'Sea 2 isn\'t beside the factory');
  s = act(go(s, 's2', 'fighter', 'germany', 's1'), { type: 'endPhase' });
  assert.deepEqual([s.phase, count(s, 's1', 'fighter')], ['place', 1]);
  const t = act(s, { type: 'place', unit: 'carrier', zone: 's1' });
  assert.equal(unit(t, 's1', 'fighter').on, unit(t, 's1', 'carrier').id);
  assert.equal(count(act(t, { type: 'endPhase' }), 's1', 'fighter'), 1);
  assert.throws(() => act(s, { type: 'endPhase' }), /UNPLACED:.*plane.*lost/);
  assert.equal(count(act(s, { type: 'endPhase', confirm: true }), 's1', 'fighter'), 0);
  // One carrier takes two planes, so a third has nowhere to wait.
  const w = game([['A', 'germany', { fighter: 3 }]]);
  w.powers.germany.unplaced = { carrier: 1 };
  w.phase = 'noncombat';
  assert.throws(() => go(w, 'A', 'fighter', 'germany', 's1'), /can't land in Sea 1/);
});

test('D37: land units ride an ally\'s transport: aboard on your turn, over the sea on its turn, ashore on your next', () => {
  // France boards a British transport at Delta; Britain sails it; France lands on Alpha.
  let s = asPower(game([['D', 'france', { infantry: 2 }], ['s2', 'uk', { transport: 1, destroyer: 1 }]]), 'france', 'noncombat');
  assert.throws(() => go(asPower(structuredClone(s), 'france'), 'D', 'infantry', 'france', 's2'), /non-combat/, 'not in combat move');
  s = go(s, 'D', 'infantry', 'france', 's2');
  assert.ok(s.zones.s2.units.filter((u) => u.type === 'infantry').every((u) => u.on === unit(s, 's2', 'transport').id));
  assert.throws(() => go(s, 's2', 'infantry', 'france', 'D'), /next turn/, 'not off again the same turn');
  s = act(act(s, { type: 'endPhase' }), { type: 'endPhase', confirm: true });
  s = go(asPower(s, 'uk', 'noncombat'), 's2', 'transport', 'uk', 's1');
  assert.equal(count(s, 's1', 'infantry', 'france'), 2);
  s = act(act(s, { type: 'endPhase' }), { type: 'endPhase', confirm: true });
  const t = go(asPower(s, 'france'), 's1', 'infantry', 'france', 'A');
  assert.equal(endCombat(t).zones.A.owner, 'france');
  // In non-combat they may come ashore in friendly land.
  assert.equal(count(go(asPower(structuredClone(s), 'france', 'noncombat'), 's1', 'infantry', 'france', 'C'), 'C', 'infantry', 'france'), 2);
});

test('D37: a landing from an ally\'s transport needs your own ships against warships, and planes that scramble stop it', () => {
  const from = (extra) => {
    const s = game([['s1', 'uk', { transport: 1, battleship: 1 }], ['s1', 'france', { infantry: 1 }], ...extra]);
    unit(s, 's1', 'infantry').on = unit(s, 's1', 'transport').id;
    return go(asPower(s, 'france'), 's1', 'infantry', 'france', 'A');
  };
  assert.throws(() => endCombat(from([['s1', 'germany', { destroyer: 1 }]])), /TAKEBACK:.*landing from Sea 1/, 'the British battleship doesn\'t fight for France');
  const won = endCombat(from([['s1', 'germany', { destroyer: 1 }], ['s1', 'france', { cruiser: 1 }]]));
  assert.deepEqual(attackers(won, won.battles.s1).map((u) => `${u.owner} ${u.type}`), ['france cruiser']);
  assert.throws(() => endCombat(from([['s1', 'germany', { submarine: 1 }]])), /warship/, 'nor guard the landing past a sub (D35)');
  let s = endCombat(from([['A', 'germany', { fighter: 1 }]]));
  assert.equal(count(s, 's1', 'fighter', 'germany'), 1);
  s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [6]);
  s = act(s, { type: 'battle', id: 'A', step: 'fire' });
  assert.deepEqual([s.zones.A.owner, count(s, 's1', 'infantry', 'france'), count(s, 's1', 'transport', 'uk')], ['germany', 1, 1]);
});

test('D37: powers at peace share no transports, and Chinese units never board one', () => {
  const s = asPower(game([['I', 'usa', { infantry: 1 }], ['D', 'china', { infantry: 1 }], ['s2', 'uk', { transport: 1 }]]), 'usa', 'noncombat');
  assert.throws(() => go(s, 'I', 'infantry', 'usa', 's2'), /at war/);
  assert.throws(() => go(asPower(structuredClone(s), 'china', 'noncombat'), 'D', 'infantry', 'china', 's2'), /Chinese/);
  // A power's own transport comes first.
  const t = asPower(game([['D', 'france', { infantry: 1 }], ['s2', 'uk', { transport: 1 }], ['s2', 'france', { transport: 1 }]]), 'france', 'noncombat');
  const u = go(t, 'D', 'infantry', 'france', 's2');
  assert.equal(unit(u, 's2', 'infantry').on, unit(u, 's2', 'transport', 'france').id);
});

test('D28, D30: in Bloodbath and Tournament Rules only ships have to fight or leave, and only from warships', () => {
  for (const rules of ['bloodbath', 'lhtr']) {
    const s = asPower(game([['s1', 'germany', { carrier: 1, fighter: 1 }], ['s1', 'uk', { destroyer: 1 }]], { rules }), 'germany');
    assert.throws(() => go(s, 's1', 'fighter', 'germany', 'A'), /can't end its combat move in Alpha/, rules);
    const t = endCombat(go(s, 's1', 'carrier', 'germany', 's2'));
    assert.equal(t.phase, 'noncombat', `${rules}: the fighter waits`);
    assert.equal(count(go(t, 's1', 'fighter', 'germany', 'A'), 'A', 'fighter'), 1);
  }
  const s = asPower(game([['s1', 'germany', { destroyer: 1 }], ['s1', 'uk', { submarine: 1 }]], { rules: 'bloodbath' }), 'germany');
  assert.throws(() => endCombat(go(s, 's1', 'destroyer', 'germany', 's2')), /TAKEBACK/, 'a lone sub isn\'t a hostile zone');
  // Standard: the fighter left among the warships fights them.
  const std = endCombat(go(asPower(game([['s1', 'germany', { carrier: 1, fighter: 1 }], ['s1', 'uk', { destroyer: 1 }]]), 'germany'), 's1', 'carrier', 'germany', 's2'));
  assert.deepEqual(attackers(std, std.battles.s1).map((u) => u.type), ['fighter']);
});

test('D30: ships that fought where they lay have no way back, but in Tournament Rules may retreat to any open zone beside them', () => {
  const fight = (rules) => {
    let s = endCombat(asPower(game([['s1', 'germany', { battleship: 1 }], ['s1', 'uk', { battleship: 1 }]], { rules }), 'germany'));
    s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [6, 6]);
    return retreatOptions(s, s.battles.s1);
  };
  assert.deepEqual([fight('standard'), fight('bloodbath'), fight('lhtr')], [[], [], ['s2']]);
});

test('D45, D92: China\'s planes never scramble', () => {
  const at = (rules) => {
    const s = asPower(game([['s1', 'uk', { destroyer: 1 }], ['I', 'china', { fighter: 1 }], ['s2', 'japan', { destroyer: 1 }]], { rules }), 'japan');
    s.war.push('japan|uk');
    return count(endCombat(go(s, 's2', 'destroyer', 'japan', 's1')), 's1', 'fighter', 'china');
  };
  assert.deepEqual([at('standard'), at('bloodbath')], [0, 0]);
});

// ---------- M. The United Kingdom's two economies (on our real board) ----------

const LONDON = 'united-kingdom', CALCUTTA = 'india';
const ukTurn = (phase = 'purchase', setup = [], opts = {}) => { realBoard(); return asPower(newGame({ setup, ...opts }), 'uk', phase); };
const both = (s) => [s.powers.uk.pus, s.powers.uk.pacific.pus];

test('D85: the UK starts with two treasuries, 28 in Europe and 17 in the Pacific', () => {
  for (const rules of ['standard', 'blitz']) {
    const s = ukTurn('purchase', SETUP, { rules });
    assert.deepEqual(both(s), [28, 17], rules);
    assert.deepEqual([income(s, 'uk'), income(s, 'uk', 'europe'), income(s, 'uk', 'pacific')], [45, 28, 17], rules);
    assert.deepEqual(economies(s, 'uk'), ['europe', 'pacific'], rules);
    assert.deepEqual(economies(s, 'usa'), [null], rules);
    const inc = incomeFor(s, 'uk');
    assert.deepEqual(inc.parts.map((x) => [x.economy, x.base]), [['europe', 28], ['pacific', 17]], rules);
    assert.equal(inc.base, 45, rules);
  }
  const s = ukTurn();
  assert.deepEqual(['west-india', 'british-columbia', 'northwest-territories', 'ontario', 'egypt', 'malaya', 'japan', 'western-us'].map((z) => economyOf(s, 'uk', z)),
    ['pacific', 'europe', 'europe', 'europe', 'europe', 'pacific', 'pacific', 'europe']);
  // Bloodbath and Tournament Rules keep one treasury.
  for (const rules of ['bloodbath', 'lhtr']) assert.deepEqual([economies(ukTurn('purchase', SETUP, { rules }), 'uk'), ukTurn('purchase', [], { rules }).powers.uk.pacific], [[null], undefined], rules);
});

test('D85: each economy buys with its own money, repairs its own bases, and places at its own factories', () => {
  let s = ukTurn('purchase', [['sz39', 'uk', { carrier: 1 }]]);
  s = act(s, { type: 'buy', economy: 'europe', units: { infantry: 4 } });
  s = act(s, { type: 'buy', economy: 'pacific', units: { infantry: 1, fighter: 1 } });
  assert.deepEqual([s.powers.uk.bought, s.powers.uk.pacific.bought], [{ infantry: 4 }, { infantry: 1, fighter: 1 }]);
  assert.throws(() => act(s, { type: 'buy', economy: 'pacific', units: { infantry: 6 } }), /Not enough PUs/, '18 PUs is more than the Pacific has');
  assert.throws(() => act(s, { type: 'buy', economy: 'moon', units: { infantry: 1 } }), /Europe or the Pacific/);
  s.zones.india.factory.dmg = 5; s.zones[LONDON].factory.dmg = 2;
  assert.throws(() => act(s, { type: 'repair', zone: CALCUTTA, facility: 'factory' }), /Not enough PUs/, '4 are left in the Pacific');
  s = act(s, { type: 'repair', zone: CALCUTTA, facility: 'factory', amount: 3 });
  s = act(s, { type: 'repair', zone: LONDON, facility: 'factory' });
  assert.deepEqual(both(s), [26, 14]);
  s = act(s, { type: 'endPhase' });
  assert.deepEqual(both(s), [14, 1]);
  assert.ok(s.log.some((l) => /spends 12 PUs in Europe and 13 in the Pacific/.test(l.msg)), s.log.at(-1).msg);
  s = toPhase(s, 'place');
  assert.deepEqual([...placeSpots(s, 'uk', 'infantry', 'europe').keys()].sort(), ['quebec', 'south-africa', LONDON].sort());
  assert.deepEqual([...placeSpots(s, 'uk', 'infantry', 'pacific').keys()], [CALCUTTA]);
  assert.throws(() => act(s, { type: 'place', unit: 'fighter', zone: LONDON }), /Pacific/, 'the only fighter was bought by the Pacific economy');
  assert.throws(() => act(s, { type: 'place', unit: 'infantry', zone: LONDON, economy: 'pacific' }), /Can't place/);
  s = act(s, { type: 'place', unit: 'fighter', zone: 'sz39', economy: 'pacific' });
  s = act(s, { type: 'place', unit: 'infantry', zone: CALCUTTA }); // the side follows from the place
  for (let i = 0; i < 3; i++) s = act(s, { type: 'place', unit: 'infantry', zone: 'quebec' });
  assert.deepEqual([s.powers.uk.unplaced, s.powers.uk.pacific.unplaced], [{ infantry: 1 }, {}]);
  assert.throws(() => act(s, { type: 'place', unit: 'infantry', zone: CALCUTTA }), /Europe/);
});

test('D85: a facility goes up only in the land of the economy that paid for it', () => {
  const s = ukTurn('place');
  s.powers.uk.unplaced = { minor: 1 }; s.powers.uk.pacific.unplaced = { minor: 1 };
  const eu = [...placeSpots(s, 'uk', 'minor', 'europe').keys()], pac = [...placeSpots(s, 'uk', 'minor', 'pacific').keys()];
  assert.ok(eu.includes('egypt') && eu.includes('ontario') && !eu.includes('malaya') && !eu.includes('west-india'));
  assert.deepEqual(pac.sort(), ['kwangtung', 'malaya', 'west-india']); // not Borneo: no new factory on an island (D72)
});

test('D85: what an economy can\'t place is refunded to it, and each collects its own income', () => {
  let s = ukTurn('place', SETUP);
  s.powers.uk.pus = 1; s.powers.uk.pacific.pus = 2;
  s.powers.uk.unplaced = { infantry: 1 }; s.powers.uk.pacific.unplaced = { tank: 2 };
  assert.throws(() => act(s, { type: 'endPhase' }), /UNPLACED:3 units .*refunded \(15 PUs\)/);
  s = passTurn(s);
  assert.deepEqual([s.powers.uk.unplaced, s.powers.uk.pacific.unplaced], [{}, {}]);
  assert.equal(both(s)[1], 2 + 12 + 17);
  assert.ok(both(s)[0] >= 1 + 3 + 28, 'and its objective, if it pays');
});

test('D85: a fallen regional capital gives up only its own economy\'s money, and that economy stops', () => {
  let s = ukTurn('purchase', [['sz37', 'uk', { battleship: 1 }], ['sz110', 'uk', { battleship: 1 }]]);
  const yen = s.powers.japan.pus;
  capture(s, CALCUTTA, 'japan');
  assert.deepEqual([...both(s), s.powers.japan.pus], [28, 0, yen + 17]);
  assert.deepEqual([capitalHeld(s, 'uk', 'europe'), capitalHeld(s, 'uk', 'pacific'), capitalHeld(s, 'uk')], [true, false, true]);
  assert.throws(() => act(s, { type: 'buy', economy: 'pacific', units: { infantry: 1 } }), /Calcutta/);
  s.zones['west-india'].airbase = { dmg: 1 }; s.powers.uk.pacific.pus = 5;
  assert.throws(() => act(s, { type: 'repair', zone: 'west-india', facility: 'airbase' }), /Calcutta/);
  s = act(s, { type: 'buy', economy: 'europe', units: { infantry: 1 } });
  s.powers.uk.bought = {};
  const inc = incomeFor(s, 'uk');
  assert.deepEqual([inc.blocked, inc.parts.map((x) => [x.economy, x.base, x.blocked])], [false, [['europe', 28, false], ['pacific', 0, true]]]);
  // Its ships are repaired only at bases in the free half.
  s.zones.malaya.navalbase = { dmg: 0 }; s.zones[LONDON].navalbase = { dmg: 0 };
  unit(s, 'sz37', 'battleship').dmg = 1; unit(s, 'sz110', 'battleship').dmg = 1;
  let t = act(asPower(structuredClone(s), s.order[s.order.indexOf('uk') - 1], 'place'), { type: 'endPhase', confirm: true });
  assert.equal(t.order[t.turn], 'uk');
  assert.deepEqual([unit(t, 'sz37', 'battleship').dmg, unit(t, 'sz110', 'battleship').dmg], [1, 0]);
  // London falls instead: the Pacific economy carries on.
  t = ukTurn('purchase');
  capture(t, LONDON, 'germany');
  assert.deepEqual(both(t), [0, 17]);
  t = act(t, { type: 'buy', economy: 'pacific', units: { infantry: 5 } });
  assert.throws(() => act(t, { type: 'buy', economy: 'europe', units: { infantry: 1 } }), /London/);
  t = toPhase(act(t, { type: 'endPhase' }), 'place');
  for (let i = 0; i < 5; i++) t = act(t, { type: 'place', unit: 'infantry', zone: CALCUTTA });
  t = passTurn(t);
  assert.equal(both(t)[0], 0);
  assert.ok(both(t)[1] >= 2 + 17);
});

test('D85: while a regional capital is lost, an ally keeps the UK land of that half it frees; it goes back when the capital is freed', () => {
  const s = ukTurn();
  capture(s, CALCUTTA, 'japan'); capture(s, 'burma', 'japan'); capture(s, 'egypt', 'italy');
  capture(s, 'burma', 'china'); capture(s, 'egypt', 'usa');
  assert.deepEqual([s.zones.burma.owner, s.zones.egypt.owner], ['china', 'uk']);
  s.zones.egypt.owner = 'usa'; // held by an ally for some other reason
  capture(s, CALCUTTA, 'anzac');
  assert.deepEqual([s.zones[CALCUTTA].owner, s.zones.burma.owner, s.zones.egypt.owner], ['uk', 'uk', 'usa'], 'only its own half comes back');
  // The UK itself frees Calcutta: the same.
  capture(s, CALCUTTA, 'japan'); s.zones.malaya.owner = 'anzac';
  capture(s, CALCUTTA, 'uk');
  assert.equal(s.zones.malaya.owner, 'uk');
});

test('D85: money from Berlin and Rome goes to London, from Tokyo to Calcutta, even while that capital is lost', () => {
  const s = ukTurn();
  const [g, j] = [s.powers.germany.pus, s.powers.japan.pus];
  capture(s, 'germany', 'uk');
  assert.deepEqual(both(s), [28 + g, 17]);
  s.zones[CALCUTTA].owner = 'japan';
  capture(s, 'japan', 'uk');
  assert.deepEqual(both(s), [28 + g, 17 + j]);
});

test('D85: a carrier one economy bought is no deck for a plane beside the other\'s factory', () => {
  const s = ukTurn('noncombat', [['sz109', 'uk', { fighter: 1 }], ['sz39', 'uk', { fighter: 1 }]]);
  s.powers.uk.pacific.unplaced = { carrier: 1 };
  const [north, east] = [unit(s, 'sz109', 'fighter'), unit(s, 'sz39', 'fighter')];
  assert.deepEqual([canLand(s, 'uk', north, 'sz109'), crashCheck(s, 'uk', false).map((x) => x.zone)], [false, ['sz109']]);
  s.zones.sz39.units = [];
  assert.equal(canLand(s, 'uk', east, 'sz39'), true);
});

test('D85: a game saved with one British treasury is split by each half\'s income, once', () => {
  const old = (phase, change = () => {}) => {
    const s = ukTurn(phase, SETUP); s.v = 1;
    s.powers.uk = { pus: 50, bought: {}, unplaced: {} };
    change(s);
    return upgradeState(s);
  };
  let s = old('purchase', (x) => { x.powers.uk.bought = { infantry: 9 }; });
  assert.deepEqual(both(s), [31, 19]); // 50 x 17 / 45, rounded
  assert.deepEqual([s.powers.uk.bought, s.powers.uk.pacific.bought], [{}, {}], 'an unfinished order is made again, side by side');
  const once = structuredClone(s);
  assert.deepEqual(again(s), once);
  assert.deepEqual(both(old('purchase', (x) => { x.zones[CALCUTTA].owner = 'japan'; })), [50, 0]);
  assert.deepEqual(both(old('purchase', (x) => { x.zones[LONDON].owner = 'germany'; })), [0, 50]);
  // Units already paid for go on either side this turn, and then the exception is over.
  s = old('place', (x) => { x.powers.uk.unplaced = { infantry: 3 }; });
  s = act(s, { type: 'place', unit: 'infantry', zone: CALCUTTA });
  s = act(s, { type: 'place', unit: 'infantry', zone: LONDON });
  s = passTurn(s);
  assert.equal(s.powers.uk.anySide, undefined);
  // One treasury stays one where the ruleset has one.
  const b = ukTurn('purchase', SETUP, { rules: 'bloodbath' }); b.v = 1;
  assert.equal(upgradeState(b).powers.uk.pacific, undefined);
});

// ---------- L. National objectives (on our real board) ----------

// A game on the real board with its setup, and power p's objectives: [[PUs, met], ...] in the order they are listed.
const fresh = (rules = 'standard', setup = SETUP) => { realBoard(); return newGame({ rules, setup }); };
const goals = (s, p) => bonusStatus(s, p).map((b) => [b.pu, b.met]);
const met = (s, p) => bonusStatus(s, p).filter((b) => b.met).map((b) => b.pu);
const hold = (s, p, ...zones) => { for (const z of zones) { s.zones[z].owner = p; s.zones[z].neutral = null; } return s; };
const addTo = (s, zid, type, owner) => { const u = { id: s.nextId++, type, owner, spent: 0, dmg: 0 }; s.zones[zid].units.push(u); return u; };

test('D75: Germany\'s objectives', () => {
  const s = fresh();
  // Peace with the Soviet Union, and Scandinavia while Sweden stays neutral.
  assert.deepEqual(goals(s, 'germany'), [[5, true], [5, false], [5, false], [5, false], [5, true], [2, false]]);
  setWar(s, 'germany', 'ussr');
  assert.deepEqual(met(s, 'germany'), [5], 'only Scandinavia now');
  hold(s, 'germany', 'leningrad', 'stalingrad'); hold(s, 'italy', 'moscow');
  assert.deepEqual(goals(s, 'germany')[1], [10, true], '5 for each city Germany itself holds');
  hold(s, 'italy', 'caucasus');
  assert.deepEqual(goals(s, 'germany')[2], [5, true], 'any Axis power will do');
  hold(s, 'italy', 'egypt'); s.zones.egypt.units = [];
  addTo(s, 'egypt', 'infantry', 'italy'); addTo(s, 'egypt', 'fighter', 'germany');
  assert.deepEqual(goals(s, 'germany')[3], [5, false], 'a German land unit must be there');
  addTo(s, 'egypt', 'tank', 'germany');
  assert.deepEqual(goals(s, 'germany')[3], [5, true]);
  hold(s, 'germany', 'iraq', 'persia', 'northwest-persia');
  assert.deepEqual(goals(s, 'germany')[5], [6, true]);
  s.zones.sweden.neutral = 'allies';
  assert.deepEqual(goals(s, 'germany')[4], [5, false]);
  hold(s, 'germany', 'sweden');
  assert.deepEqual(goals(s, 'germany')[4], [5, true]);
  hold(s, 'uk', 'sweden');
  assert.deepEqual(goals(s, 'germany')[4], [5, false]);
});

test('D76: Soviet objectives, only while it is at war in Europe', () => {
  const s = fresh();
  setWar(s, 'ussr', 'japan');
  assert.deepEqual(goals(s, 'ussr'), [[5, false], [3, false], [10, false]], 'war with Japan alone doesn\'t count');
  setWar(s, 'ussr', 'germany');
  s.zones.sz125.units = [];
  assert.deepEqual(met(s, 'ussr'), [5]);
  addTo(s, 'sz125', 'transport', 'germany');
  assert.deepEqual(met(s, 'ussr'), [5], 'a transport is no warship');
  const sub = addTo(s, 'sz125', 'submarine', 'germany');
  assert.deepEqual(met(s, 'ussr'), [], 'a submarine is');
  s.zones.sz125.units = s.zones.sz125.units.filter((u) => u !== sub);
  addTo(s, 'siberia', 'fighter', 'usa');
  assert.deepEqual(met(s, 'ussr'), [], 'no Allied guests on Soviet land');
  hold(s, 'ussr', 'norway', 'finland', 'bulgaria', 'southern-italy', 'sweden');
  assert.deepEqual(goals(s, 'ussr')[1], [12, true], 'Sweden was a strict neutral');
  hold(s, 'ussr', 'germany');
  assert.deepEqual([goals(s, 'ussr')[1], goals(s, 'ussr')[2]], [[15, true], [10, true]]);
  // Berlin pays once.
  let t = passTurn(asPower(s, 'ussr', 'place'));
  assert.ok(t.log.some((l) => /Soviet Union collects \d+ PUs \(incl\. 25 bonus\)/.test(l.msg)), t.log.at(-1).msg);
  assert.deepEqual(met(t, 'ussr'), [15]);
  t = passTurn(asPower(t, 'ussr', 'place'));
  assert.ok(/Soviet Union collects \d+ PUs \(incl\. 15 bonus\)/.test(t.log.filter((l) => l.p === 'ussr').at(-1).msg));
});

test('D77: Japan\'s objectives: its trade with the United States, then the war with the Western Allies', () => {
  let s = fresh();
  assert.deepEqual(goals(s, 'japan'), [[10, true], [5, false], [5, false], [5, false]]);
  // An unprovoked declaration on the UK or ANZAC ends the trade; a provoked one doesn't.
  const declared = (provoked) => { const t = structuredClone(s); t.politics.declarations.push({ by: 'japan', on: 'anzac', round: 1, provoked }); return met(t, 'japan'); };
  assert.deepEqual([declared(false), declared(true)], [[], [10]]);
  // So does attacking French Indo-China, won or lost.
  const t = asPower(fresh('standard', [['kwangsi', 'japan', { infantry: 1 }], ['french-indochina', 'france', { infantry: 3 }]]), 'japan');
  setWar(t, 'japan', 'france');
  const attacked = endCombat(go(t, 'kwangsi', 'infantry', 'japan', 'french-indochina'));
  assert.deepEqual([met(t, 'japan'), met(attacked, 'japan')], [[10], []]);
  s = setWar(s, 'japan', 'uk') ?? s;
  hold(s, 'japan', 'guam', 'midway', 'wake', 'gilberts');
  assert.deepEqual(met(s, 'japan'), [10], 'still at peace with the US, and the Solomons are missing');
  hold(s, 'germany', 'solomon-islands');
  hold(s, 'japan', 'india', 'hawaii', 'sumatra', 'java', 'british-borneo', 'celebes');
  assert.deepEqual(goals(s, 'japan'), [[10, true], [5, true], [10, true], [5, true]]);
  setWar(s, 'japan', 'usa');
  assert.deepEqual(met(s, 'japan'), [5, 10, 5]);
});

test('D78: United States objectives, only at war', () => {
  const s = fresh();
  assert.deepEqual(goals(s, 'usa'), [[10, false], [5, false], [5, false], [5, false], [5, false]]);
  setWar(s, 'usa', 'germany');
  assert.deepEqual(met(s, 'usa'), [10, 5, 5, 5]);
  addTo(s, 'france', 'infantry', 'usa');
  assert.deepEqual(met(s, 'usa'), [10, 5, 5, 5, 5]);
  hold(s, 'japan', 'western-us', 'aleutians', 'west-indies', 'philippines');
  assert.deepEqual(met(s, 'usa'), [5]);
});

test('D80: each of the UK\'s economies has its own objective', () => {
  let s = fresh();
  assert.deepEqual(bonusStatus(s, 'uk').map((b) => [b.economy, b.pu, b.met]), [['europe', 5, true], ['pacific', 5, false]]);
  setWar(s, 'japan', 'uk');
  assert.deepEqual(met(s, 'uk'), [5, 5]);
  assert.deepEqual(incomeFor(s, 'uk').parts.map((x) => [x.economy, x.bonus]), [['europe', 5], ['pacific', 5]]);
  hold(s, 'japan', 'burma');
  assert.deepEqual(met(s, 'uk'), [5, 5], 'Burma is in neither');
  hold(s, 'italy', 'gibraltar');
  assert.deepEqual(met(s, 'uk'), [5]);
  hold(s, 'japan', 'malaya');
  assert.deepEqual(met(s, 'uk'), []);
  s = passTurn(asPower(fresh(), 'uk', 'place'));
  assert.deepEqual(both(s), [28 + 28 + 5, 17 + 17]);
});

test('D81: Italy\'s objectives', () => {
  const s = fresh('standard', []);
  assert.deepEqual(goals(s, 'italy'), [[5, true], [5, false], [5, false], [2, false]]);
  addTo(s, 'sz95', 'submarine', 'uk');
  assert.deepEqual(met(s, 'italy'), [5], 'a submarine isn\'t a surface warship');
  addTo(s, 'sz92', 'destroyer', 'france');
  assert.deepEqual(met(s, 'italy'), []);
  hold(s, 'germany', 'southern-france', 'egypt'); hold(s, 'italy', 'greece');
  assert.deepEqual(goals(s, 'italy')[1], [5, true]);
  hold(s, 'germany', 'morocco', 'algeria', 'tunisia'); // Italy has Libya and Tobruk
  assert.deepEqual(goals(s, 'italy')[2], [5, false]);
  hold(s, 'italy', 'alexandria');
  assert.deepEqual(goals(s, 'italy')[2], [5, true]);
  hold(s, 'italy', 'iraq'); hold(s, 'germany', 'persia');
  assert.deepEqual(goals(s, 'italy')[3], [2, true]);
});

test('D82, D83: ANZAC\'s objectives need war with Japan; France has none', () => {
  const s = fresh();
  assert.deepEqual(goals(s, 'anzac'), [[5, false], [5, false]]);
  setWar(s, 'japan', 'anzac');
  assert.deepEqual(met(s, 'anzac'), [5]);
  hold(s, 'usa', 'dutch-new-guinea');
  assert.deepEqual(met(s, 'anzac'), [5, 5], 'any Ally may hold the outer islands, but not the Dutch');
  hold(s, 'japan', 'malaya');
  assert.deepEqual(met(s, 'anzac'), [5]);
  assert.deepEqual(goals(s, 'france'), []);
  hold(s, 'germany', 'french-indochina');
  assert.deepEqual(incomeFor(s, 'france').bonus, 0);
});

test('D75-D83: every objective says what it is, in every ruleset that has them', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath']) {
    const s = fresh(rules);
    for (const p of s.order) for (const b of bonusStatus(s, p)) {
      assert.ok(b.text.length > 10 && b.pu > 0 && typeof b.met === 'boolean', `${rules} ${p}: ${b.text}`);
      assert.ok(!/undefined|sz\d/.test(b.text), b.text);
    }
  }
  assert.deepEqual(bonusStatus(fresh('lhtr'), 'germany'), []);
  assert.deepEqual(goals(fresh('blitz'), 'usa'), goals(fresh(), 'usa'), 'Short War plays the standard ones');
});

test('D77: a game saved before attacks on French Indo-China were recorded reads them from its board and log', () => {
  const s = fresh(); s.v = 1;
  assert.deepEqual(met(upgradeState(structuredClone(s)), 'japan'), [10]);
  const held = structuredClone(s); held.zones['french-indochina'].owner = 'japan';
  assert.deepEqual(met(upgradeState(held), 'japan'), []);
  const beaten = structuredClone(s);
  beaten.log.push({ seq: 1, r: 1, p: 'japan', msg: 'Battle for French Indo-China: the defenders hold.' });
  assert.deepEqual(met(upgradeState(beaten), 'japan'), []);
});

// ---------- L. Convoy disruption (on our real board) ----------

// Power p collects its income with these ships about; the dice come in the order the zones are numbered. What it got, less its money before.
const collect = (p, setup, dice, change = () => {}, opts = {}) => {
  realBoard();
  const s = asPower(newGame({ setup, ...opts }), p, 'place');
  change(s);
  const t = act(s, { type: 'endPhase', confirm: true }, dice);
  return { s, t, got: t.powers[p].pus - s.powers[p].pus, log: t.log.filter((l) => l.p === p).map((l) => l.msg) };
};

test('D84: enemy warships in a convoy zone cut the income: one die each, two for a submarine, and only 1 to 3 count', () => {
  const { got, t, log } = collect('uk', [['sz109', 'germany', { submarine: 2, destroyer: 1, transport: 1 }]], [1, 3, 5, 6, 2]);
  assert.equal(got, 28 + 5 - 6);
  assert.equal(t.powers.uk.pacific.pus, 17 + 17, 'the Pacific economy loses nothing');
  assert.ok(log.some((l) => /^Convoy raid in Irish Sea by Germany: 2 Submarine, 1 Destroyer roll 1, 3, 5, 6, 2: United Kingdom loses 6 PUs\.$/.test(l)), log.join('\n'));
  assert.ok(log.some((l) => /collects 27 PUs in Europe \(incl\. 5 bonus, less 6 lost to convoy raids\)/.test(l)), log.join('\n'));
  // The same loss in the Pacific falls on Calcutta's economy.
  const east = collect('uk', [['sz39', 'japan', { cruiser: 2, battleship: 1 }]], [3, 3, 1], (s) => setWar(s, 'japan', 'uk'));
  assert.deepEqual([east.got, east.t.powers.uk.pacific.pus], [28 + 5, 17 + 17 + 5 - 3], 'and never more than India is worth');
});

test('D84: carriers don\'t raid, the planes on them roll two dice each', () => {
  const { got } = collect('usa', [['sz10', 'japan', { carrier: 1, fighter: 1, tactical: 1 }]], [3, 2, 1, 4], (s) => setWar(s, 'japan', 'usa'));
  assert.equal(got, 52 + 25 - 6);
});

test('D84: a zone takes no more than the land beside it is worth, and no territory more than its own worth in all', () => {
  const threes = Array(40).fill(3), raid = (setup) => 28 + 5 - collect('uk', setup, threes).got;
  assert.equal(raid([['sz119', 'germany', { submarine: 5 }]]), 2, 'Scotland alone');
  assert.equal(raid([['sz109', 'germany', { submarine: 5 }]]), 8, 'Scotland and the United Kingdom');
  assert.equal(raid([['sz109', 'germany', { submarine: 5 }], ['sz119', 'germany', { submarine: 5 }]]), 8, 'Scotland is hit only once');
  assert.equal(raid([['sz109', 'germany', { submarine: 1 }], ['sz119', 'germany', { submarine: 1 }]]), 8, '6 and 2: the United Kingdom takes the 6');
});

test('D84: only convoy zones, only enemies at war, never China, and nothing while the capital is lost', () => {
  const lost = (p, setup, change, opts) => { const { s, got } = collect(p, setup, Array(20).fill(3), change, opts); return incomeFor(s, p).parts[0].total - got; };
  assert.equal(lost('uk', [['sz110', 'germany', { submarine: 3 }]]), 0, 'no convoy symbol there');
  assert.equal(lost('usa', [['sz101', 'germany', { submarine: 3 }]]), 0, 'at peace');
  assert.equal(lost('uk', [['sz109', 'germany', { transport: 3, carrier: 1 }]]), 0, 'nothing that raids');
  assert.equal(lost('china', [['sz20', 'japan', { submarine: 3 }]], (s) => hold(s, 'china', 'kiangsi', 'kwangtung')), 0);
  assert.equal(lost('uk', [['sz109', 'germany', { submarine: 3 }]], () => {}, { rules: 'lhtr' }), 0, 'Tournament Rules have no convoys');
  const fallen = collect('france', [['sz93', 'italy', { submarine: 3 }]], [3, 3], (s) => hold(s, 'germany', 'france'));
  assert.equal(fallen.got, 0);
  assert.ok(!fallen.log.some((l) => /Convoy/.test(l)));
});

test('D84: the panel can say what is at risk before the income is collected', () => {
  const { s } = collect('uk', [['sz109', 'germany', { submarine: 1, destroyer: 1 }], ['sz119', 'germany', { submarine: 2 }]], []);
  const { convoys } = incomeFor(s, 'uk');
  assert.equal(convoys.most, 8);
  assert.deepEqual(convoys.raids.map((r) => [r.zone, r.cap, r.ships.length]), [['sz109', 8, 2], ['sz119', 2, 2]]);
  assert.equal(incomeFor(s, 'germany').convoys.most, 0);
});

// ---------- N. France ----------

test('D86: the first time Paris is freed, 12 PUs of French infantry are placed there at once, once a game', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath', 'lhtr']) {
    const s = game([], { rules });
    capture(s, 'C', 'germany');
    assert.equal(count(s, 'C', 'infantry', 'france'), 0, rules);
    capture(s, 'C', 'uk');
    assert.deepEqual([s.zones.C.owner, count(s, 'C', 'infantry', 'france')], ['france', 4], rules);
    assert.ok(s.log.some((l) => /France.*4 Infantry/.test(l.msg)), rules);
    capture(s, 'C', 'germany');
    capture(s, 'C', 'uk');
    assert.equal(count(s, 'C', 'infantry', 'france'), 0, `${rules}: only the first time`);
  }
});

test('D86: it comes with a battle won there too, and in France\'s own turn the new units wait for the next', () => {
  let s = game([['D', 'france', { tank: 2 }], ['C', 'germany', { infantry: 1 }]]);
  s.zones.C.owner = 'germany';
  s = endCombat(go(asPower(s, 'france'), 'D', 'tank', 'france', 'C'));
  while (s.battles.C.status !== 'done') s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [1, 1, 6]);
  assert.deepEqual([s.zones.C.owner, count(s, 'C', 'infantry', 'france')], ['france', 4]);
  s = toPhase(s, 'noncombat');
  assert.throws(() => go(s, 'C', 'infantry', 'france', 'D'), /can't reach/);
  s = asPower(passTurn(s), 'france', 'noncombat');
  assert.equal(count(go(s, 'C', 'infantry', 'france', 'D'), 'D', 'infantry'), 4);
});

// ---------- P. China's units (on our real board) ----------

const chinaTurn = (phase, setup, opts = {}) => { realBoard(); return asPower(newGame({ setup, ...opts }), 'china', phase); };

test('D90: China places its units on any Chinese land it holds, taken this turn or not, as many as it likes', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath', 'lhtr']) {
    let s = chinaTurn('place', [], { rules });
    s.powers.china.unplaced = { infantry: 5 };
    s.zones.kiangsu.owner = 'china'; s.zones.kwangtung.owner = 'china'; // taken this turn: not in heldAtStart
    const spots = [...placeSpots(s, 'china', 'infantry').keys()];
    assert.ok(spots.includes('kiangsu') && !spots.includes('kwangtung') && !spots.includes('kiangsi'), rules);
    for (let i = 0; i < 5; i++) s = act(s, { type: 'place', unit: 'infantry', zone: 'kiangsu' });
    assert.equal(count(s, 'kiangsu', 'infantry', 'china'), 5, rules);
  }
});

test('D91: Chinese units go only into Chinese land, Kwangtung and Burma', () => {
  for (const rules of ['standard', 'lhtr']) {
    const s = chinaTurn('noncombat', [['yunnan', 'china', { infantry: 1, fighter: 1 }], ['kwangsi', 'china', { infantry: 1 }]], { rules });
    s.zones.kwangsi.owner = 'china';
    assert.equal(count(go(s, 'yunnan', 'infantry', 'china', 'burma'), 'burma', 'infantry', 'china'), 1, rules);
    assert.equal(count(go(s, 'kwangsi', 'infantry', 'china', 'kwangtung'), 'kwangtung', 'infantry', 'china'), 1, rules);
    for (const zid of ['shan-state', 'french-indochina']) assert.throws(() => go(s, 'yunnan', 'infantry', 'china', zid), /Chinese units may go only into Chinese land, Kwangtung and Burma/, `${rules} ${zid}`);
    assert.throws(() => go(s, 'yunnan', 'fighter', 'china', 'india'), /Chinese units may go only/, rules);
    assert.equal(count(go(s, 'yunnan', 'fighter', 'china', 'burma'), 'burma', 'fighter', 'china'), 1, rules);
  }
  // Not even to attack and fly back, and never over the sea.
  const s = chinaTurn('combat', [['yunnan', 'china', { infantry: 2, fighter: 1 }], ['french-indochina', 'japan', { infantry: 1 }], ['sz36', 'japan', { transport: 1 }], ['kwangsi', 'japan', { infantry: 1 }]]);
  s.zones['french-indochina'].owner = 'japan';
  for (const zid of ['french-indochina', 'sz36']) assert.throws(() => go(s, 'yunnan', 'fighter', 'china', zid), /Chinese units may go only/, zid);
  assert.equal(count(go(s, 'yunnan', 'fighter', 'china', 'kwangsi'), 'kwangsi', 'fighter', 'china'), 1);
});

test('D91: a German or Italian move into Burma or Kwangtung, which Chinese units may enter, opens war with China too (D23)', () => {
  let s = fresh('standard', [['shan-state', 'italy', { infantry: 1 }]]);
  for (const zid of ['shan-state', 'burma']) s.zones[zid].owner = 'italy';
  s = asPower(s, 'italy', 'noncombat');
  assert.ok(!s.politics.acts.length);
  s = go(s, 'shan-state', 'infantry', 'italy', 'burma');
  assert.deepEqual(s.politics.acts.map((a) => [a.by, a.against]), [['italy', 'china']]);
});

test('D91: China keeps Kwangtung or Burma only if it frees them while Calcutta is lost', () => {
  const s = fresh('standard', []);
  capture(s, 'kwangtung', 'japan'); capture(s, 'burma', 'japan');
  capture(s, 'burma', 'china');
  assert.equal(s.zones.burma.owner, 'uk');
  capture(s, CALCUTTA, 'japan');
  capture(s, 'kwangtung', 'china');
  assert.equal(s.zones.kwangtung.owner, 'china');
});

test('D91: units an older game left outside China come home, and go nowhere else', () => {
  const s = chinaTurn('noncombat', [['french-indochina', 'china', { infantry: 1 }], ['thailand', 'china', { fighter: 1 }]]);
  s.zones['french-indochina'].owner = 'china'; s.zones.thailand.owner = 'china';
  assert.throws(() => go(s, 'french-indochina', 'infantry', 'china', 'shan-state'), /Chinese units may go only/);
  assert.equal(count(go(s, 'french-indochina', 'infantry', 'china', 'yunnan'), 'yunnan', 'infantry', 'china'), 1);
  assert.equal(count(go(s, 'thailand', 'fighter', 'china', 'yunnan'), 'yunnan', 'fighter', 'china'), 1, 'over French Indo-China, which it may cross only on the way home');
  assert.equal(toPhase(s, 'place').zones.thailand.units.length, 1, 'or they stay where they are');
});

test('D92: China repairs no bases', () => {
  const s = chinaTurn('purchase', []);
  s.zones.yunnan.airbase = { dmg: 2 };
  assert.throws(() => act(s, { type: 'repair', zone: 'yunnan', facility: 'airbase' }), /China can't repair/);
  // It still flies one further from a working one (D92), and scrambles from none (D45).
  const t = chinaTurn('noncombat', [['yunnan', 'china', { fighter: 1 }]]);
  t.zones.yunnan.airbase = { dmg: 0 };
  assert.equal(maxMove(t, unit(t, 'yunnan', 'fighter'), 'yunnan'), 5);
});

// ---------- S. What the host may change ----------

test('D94: Standard has no victory target to set, and switching off objectives or scrambling is a house rule', () => {
  assert.deepEqual(RULESETS.standard.hostOptions, ['bonuses', 'scramble']);
  assert.ok(RULESETS.blitz.hostOptions.includes('axisVcTarget'), 'Short War counts cities on the whole board, so there it still means something');
  assert.equal(makeRules('blitz', { axisVcTarget: 14 }).axisVcTarget, 14);
  assert.deepEqual(houseRules('standard', {}), []);
  assert.deepEqual(houseRules('standard', { bonuses: true, scramble: true, axisVcTarget: 9 }), []);
  assert.deepEqual(houseRules('standard', { bonuses: false, scramble: false }), ['no national objectives', 'no scrambling']);
  assert.deepEqual(houseRules('lhtr', { bonuses: false }), [], 'Tournament Rules have neither');
  assert.deepEqual(houseRules('lhtr', { worldDomination: true }), [], 'its own rulebook offers that one');
});

test('D94: a game already set up with those options keeps them', () => {
  const s = upgradeState(structuredClone({ ...game([]), options: { bonuses: false, scramble: false, axisVcTarget: 9 } }));
  assert.deepEqual(s.options, { bonuses: false, scramble: false, axisVcTarget: 9 });
  assert.deepEqual([getRules(s).bonuses, getRules(s).scramble], [false, false]);
});
