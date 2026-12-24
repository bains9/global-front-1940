// Bought units: where they can go, how many at once, and where they went (2026-12-24: "placing units is a bit of a thing
// too... I don't know where any of my bought units went").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './page.mjs';
import { rngOf } from './helpers.mjs';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, applyAction, startTurnInfo } from '../public/engine/index.js';
import { newMarks, placedNow, putOrder, putRows, putWords, waiting, whyNotThere } from '../public/js/placing.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });

const placing = (units, p = 'germany', eco = null) => {
  const s = newGame({ rules: 'standard', setup: SETUP });
  s.turn = s.order.indexOf(p); s.phase = 'place'; s.turnInfo = startTurnInfo(s);
  s.turnInfo.heldAtStart = Object.keys(s.zones).filter((z) => s.zones[z].owner === p);
  (eco ? s.powers[p][eco] ?? s.powers[p] : s.powers[p]).unplaced = { ...units };
  return s;
};
const count = (s, z, type) => s.zones[z].units.filter((u) => u.owner === 'germany' && u.type === type).length;
const short = (rows) => rows.map((r) => [r.type, r.n, r.max, r.have]);

test('one order places several units, and all of them or none', () => {
  const s = placing({ infantry: 6, tank: 3 }), had = count(s, 'germany', 'infantry');
  const now = applyAction(s, { type: 'place', zone: 'germany', units: { infantry: 5, tank: 3 } });
  assert.equal(count(now, 'germany', 'infantry'), had + 5);
  assert.deepEqual(now.powers.germany.unplaced, { infantry: 1 });
  assert.equal(now.turnInfo.placedAt.germany, 8);
  assert.throws(() => applyAction(s, { type: 'place', zone: 'germany', units: { infantry: 6, tank: 4 } }), /none of those/);
  assert.equal(count(s, 'germany', 'infantry'), had, 'and the game it was asked of is untouched');
  assert.throws(() => applyAction(placing({ infantry: 12 }), { type: 'place', zone: 'germany', units: { infantry: 12 } }), /factory is full/);
});

test('nonsense numbers and kinds are refused', () => {
  const s = placing({ infantry: 6 });
  for (const units of [{}, null, 5, { infantry: 0 }, { infantry: -1 }, { infantry: 1.5 }, { infantry: '2' }, { constructor: 1 }]) assert.throws(() => applyAction(s, { type: 'place', zone: 'germany', units }), JSON.stringify(units));
  assert.throws(() => applyAction(s, { type: 'place', zone: 'germany', units: { infantry: 1e12 } }), /none of those|full/);
});

test('a new carrier goes to sea before the planes bought for it', () => {
  const s = placing({ fighter: 2, carrier: 1 });
  const now = applyAction(s, { type: 'place', zone: 'sz114', units: { fighter: 2, carrier: 1 } });
  assert.equal(now.zones.sz114.units.filter((u) => u.type === 'fighter' && u.on).length, 2);
});

test('the panel offers every kind that can go there, the wanted ones filled in as far as the factory reaches', () => {
  const s = placing({ infantry: 8, tank: 5, submarine: 2 });
  assert.deepEqual(waiting(s, 'germany').map((x) => [x.type, x.n]), [['infantry', 8], ['tank', 5], ['submarine', 2]]);
  assert.deepEqual(short(putRows(s, 'germany', null, 'germany', { infantry: 8 })), [['infantry', 8, 8, 8], ['tank', 0, 2, 5]]);
  assert.deepEqual(short(putRows(s, 'germany', null, 'germany', { infantry: 8, tank: 5 })), [['infantry', 8, 8, 8], ['tank', 2, 2, 5]]);
  assert.deepEqual(short(putRows(s, 'germany', null, 'sz114', { submarine: 9 })), [['submarine', 2, 2, 2]]);
  assert.deepEqual(putRows(s, 'germany', null, 'poland', { infantry: 1 }), []);
  assert.match(whyNotThere(s, 'germany', null, 'infantry', 'poland'), /Can't place that in Poland/);
});

test('the order and its words', () => {
  const s = placing({ infantry: 8, tank: 5 }), rows = putRows(s, 'germany', null, 'germany', { infantry: 3, tank: 1 });
  assert.deepEqual(putOrder('germany', null, rows), { type: 'place', zone: 'germany', units: { infantry: 3, tank: 1 } });
  assert.equal(putWords(s, 'germany', rows), 'Place 3 infantry and 1 tank in Germany');
  assert.equal(putWords(s, 'germany', rows.map((r) => ({ ...r, n: 0 }))), '');
  assert.deepEqual(putOrder('india', 'pacific', [{ type: 'infantry', n: 1 }]).economy, 'pacific');
});

test('what was placed this turn is told place by place, and marked on the map', () => {
  let s = placing({ infantry: 6, tank: 2, submarine: 1, airbase: 1 });
  assert.deepEqual(placedNow(s), {});
  s = applyAction(s, { type: 'place', zone: 'germany', units: { infantry: 6, tank: 1 } });
  s = applyAction(s, { type: 'place', zone: 'sz114', units: { submarine: 1 } });
  s = applyAction(s, { type: 'place', zone: 'poland', unit: 'airbase' });
  assert.deepEqual(placedNow(s), { germany: { infantry: 6, tank: 1 }, sz114: { submarine: 1 }, poland: { airbase: 1 } });
  const m = newMarks(s, placedNow(s), 'germany');
  assert.deepEqual(m.germany, { level: 'new', label: '+7 new', types: { infantry: 6, tank: 1 }, owner: 'germany' });
  assert.equal(m.poland.label, 'New air base');
});

test('a finished turn keeps its moves and what it placed, for the page to show', () => {
  let s = placing({ infantry: 2 });
  s.turnInfo.moves = [{ owner: 'germany', phase: 'combat', path: ['germany', 'poland'], units: { infantry: 1 } }];
  s = applyAction(s, { type: 'place', zone: 'germany', units: { infantry: 2 } });
  s = applyAction(s, { type: 'endPhase' }, { rng: rngOf([]) });
  const t = s.turns.at(-1);
  assert.deepEqual(t.moves, [{ phase: 'combat', path: ['germany', 'poland'], units: { infantry: 1 } }]);
  assert.deepEqual(t.placed, { germany: { infantry: 2 } });
});
