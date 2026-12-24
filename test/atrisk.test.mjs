// Units left aboard a transport, and planes with nowhere to land, are told at once and in plain sight (2026-12-24:
// "add a warning when units are left on the transport"; "Make lost units for landing etc ...very apparent").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './page.mjs';
import { rngOf } from './helpers.mjs';
import { atRisk, drowned, fresh, landingsOff, leftBehind, lostPlanes, riskMarks } from '../public/js/atrisk.js';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, applyAction, addUnit, startTurnInfo } from '../public/engine/index.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });

const start = (phase = 'combat', p = 'germany', rules = 'standard') => {
  const s = newGame({ rules, setup: SETUP });
  s.turn = s.order.indexOf(p);
  s.phase = phase;
  s.turnInfo = startTurnInfo(s);
  return s;
};
const only = (s, zid, ...units) => { s.zones[zid].units = []; for (const [type, owner, n = 1] of units) for (let i = 0; i < n; i++) addUnit(s, zid, type, owner); return s.zones[zid].units; };
const move = (s, ids, to) => applyAction(s, { type: 'move', units: [ids].flat(), to });
const ids = (s, zid, type) => s.zones[zid].units.filter((u) => u.type === type).map((u) => u.id);
const told = (s, p = 'germany') => atRisk(s, p).map((r) => [r.kind, r.level, r.zone, r.units.length]);
/** Norway is British, the seas around it hold only what a test puts there; Germany's transports lie off Germany, two men aboard and off Norway. */
const north = (phase = 'combat', ships = 1) => {
  const s = start(phase);
  if (phase === 'combat') { s.zones.norway.owner = 'uk'; only(s, 'norway', ['infantry', 'uk']); }
  for (const z of ['sz111', 'sz112', 'sz113', 'sz115', 'sz125', 'sz126']) only(s, z);
  only(s, 'sz114', ['transport', 'germany', ships]);
  only(s, 'germany', ['infantry', 'germany', 5], ['tank', 'germany']);
  return s;
};
const loaded = (s, n = 2) => { const g = move(s, ids(s, 'germany', 'infantry').slice(0, n), 'sz114'); return move(g, ids(g, 'sz114', 'transport'), 'sz113'); };
const rows = (s, zid, n) => { const units = s.zones[zid].units.filter((u) => u.type === 'infantry' && u.owner === 'germany'); return [{ key: 'cargo:infantry', type: 'infantry', cargo: true, why: null, units, n, max: units.length }]; };

test('nothing is at risk as a turn begins', () => {
  for (const phase of ['purchase', 'combat', 'battle', 'noncombat', 'place']) assert.deepEqual(told(start(phase)), [], phase);
});

test('units just loaded are a thing to do, no alarm', () => {
  const s = loaded(north());
  assert.deepEqual(told(s), [['aboard', 'todo', 'sz113', 2]]);
  assert.match(atRisk(s, 'germany')[0].text, /2 infantry on the transport in .+ must land on enemy territory this turn/);
  assert.deepEqual(riskMarks(atRisk(s, 'germany')), {}, 'and no mark on the map');
});

test('one landed and one left aboard: that one is told of at once, with where it can go', () => {
  let s = loaded(north());
  s = move(s, ids(s, 'sz113', 'infantry')[0], 'norway');
  const [r, ...more] = atRisk(s, 'germany');
  assert.deepEqual([r.kind, r.level, r.zone, r.units.map((u) => u.id), more], ['aboard', 'lost', 'sz113', ids(s, 'sz113', 'infantry'), []]);
  assert.match(r.text, /1 infantry is still on the transport/);
  assert.match(r.text, /land it in Norway too/i);
  assert.deepEqual(riskMarks([r]), { sz113: { level: 'lost', label: '1 left aboard', types: { infantry: 1 } } });
  s = move(s, ids(s, 'sz113', 'infantry'), 'norway');
  assert.deepEqual(told(s), [], 'and once it lands too, nothing is wrong');
});

test('the same when a sea battle comes first and those who land still wait aboard', () => {
  let s = north();
  only(s, 'sz113', ['destroyer', 'uk']);
  only(s, 'sz112', ['cruiser', 'germany']);
  s = move(loaded(s), ids(s, 'sz112', 'cruiser'), 'sz113');
  s = move(s, ids(s, 'sz113', 'infantry')[0], 'norway');
  assert.deepEqual(told(s), [['aboard', 'lost', 'sz113', 1]]);
});

test('what was aboard since an earlier turn may stay aboard', () => {
  let s = north();
  const [ship] = s.zones.sz114.units;
  for (let i = 0; i < 2; i++) { addUnit(s, 'sz114', 'infantry', 'germany'); s.zones.sz114.units.at(-1).on = ship.id; }
  s = move(s, ship.id, 'sz113');
  assert.deepEqual(told(s), []);
  s = move(s, ids(s, 'sz113', 'infantry')[0], 'norway');
  assert.deepEqual(told(s), []);
});

test('in non-combat units may sail on', () => assert.deepEqual(told(loaded(north('noncombat'))), []));

test('the panel says who would stay behind before the order is given', () => {
  const s = loaded(north());
  assert.match(leftBehind(s, 'germany', 'norway', rows(s, 'sz113', 1)), /^1 infantry stays on the transport/);
  assert.equal(leftBehind(s, 'germany', 'norway', rows(s, 'sz113', 2)), '');
  assert.equal(leftBehind(s, 'germany', 'norway', rows(s, 'sz113', 0)), '', 'nobody chosen yet');
});

test('nor does it nag about anything but a landing', () => {
  const s = north();
  assert.equal(leftBehind(s, 'germany', 'sz114', rows(s, 'germany', 1)), '');
  assert.equal(leftBehind(loaded(north('noncombat')), 'germany', 'norway', rows(loaded(north('noncombat')), 'sz113', 1)), '');
});

/** A German plane over the sea off Norway in non-combat, that has `left` moves. */
const flying = (type, left, zone = 'sz113') => {
  const s = north('noncombat');
  only(s, zone);
  addUnit(s, zone, type, 'germany');
  Object.assign(s.zones[zone].units[0], { cm: true, mx: 4, spent: 4 - left, began: 'germany' });
  return s;
};

test('after the battles every plane in the air is marked until it has landed', () => {
  let s = flying('fighter', 2);
  assert.deepEqual(told(s), [['plane', 'risk', 'sz113', 1]]);
  assert.match(atRisk(s, 'germany')[0].text, /1 fighter .+ still needs somewhere to land/);
  assert.deepEqual(riskMarks(atRisk(s, 'germany')), { sz113: { level: 'risk', label: '1 must land', types: { fighter: 1 } } });
  s = move(s, ids(s, 'sz113', 'fighter'), 'norway');
  assert.deepEqual(told(s), []);
});

test('a plane that can\'t reach any landing is told as lost', () => {
  const s = flying('bomber', 0);
  assert.deepEqual(told(s), [['plane', 'lost', 'sz113', 1]]);
  assert.match(atRisk(s, 'germany')[0].text, /can't reach anywhere to land/);
  assert.equal(riskMarks(atRisk(s, 'germany')).sz113.label, '1 will be lost');
});

test('planes of both sorts in one place are told apart, and the map shows the worse', () => {
  const s = flying('bomber', 0);
  addUnit(s, 'sz113', 'fighter', 'germany');
  Object.assign(s.zones.sz113.units.at(-1), { cm: true, mx: 4, spent: 1, began: 'germany' });
  assert.deepEqual(told(s), [['plane', 'lost', 'sz113', 1], ['plane', 'risk', 'sz113', 1]], 'the worst first');
  assert.deepEqual(riskMarks(atRisk(s, 'germany')).sz113, { level: 'lost', label: '1 will be lost', types: { bomber: 1, fighter: 1 } });
});

test('in combat move a plane too far out for any landing or carrier is told', () => {
  const s = start('combat', 'japan');
  addUnit(s, 'sz10', 'fighter', 'japan');
  Object.assign(s.zones.sz10.units.at(-1), { cm: true, mx: 4, spent: 4, began: 'japan' });
  assert.ok(told(s, 'japan').some(([kind, level, zone]) => kind === 'plane' && level === 'lost' && zone === 'sz10'));
});

test('a plane waiting for a new carrier is told while units are placed', () => {
  const s = start('place');
  only(s, 'sz113', ['fighter', 'germany']);
  assert.deepEqual(told(s), [['deck', 'lost', 'sz113', 1]]);
  assert.match(atRisk(s, 'germany')[0].text, /unless you place a new carrier there/);
});

test('an alarm is given once, when something new goes wrong', () => {
  let s = loaded(north('combat', 1));
  const todo = atRisk(s, 'germany');
  s = move(s, ids(s, 'sz113', 'infantry')[0], 'norway');
  const left = atRisk(s, 'germany');
  assert.deepEqual(fresh(todo, left), left);
  assert.deepEqual(fresh(left, left), []);
  assert.deepEqual(fresh(null, todo), [], 'a thing to do is no alarm');
});

test('planes that came down in the sea are told to everybody, counted by power', () => {
  let s = flying('bomber', 0);
  addUnit(s, 'sz113', 'fighter', 'germany');
  Object.assign(s.zones.sz113.units.at(-1), { cm: true, mx: 4, spent: 4, began: 'germany' });
  const before = s.seq;
  s = applyAction(s, { type: 'endPhase', confirm: true });
  assert.deepEqual(lostPlanes(s, before), ['Germany lost 1 Strategic Bomber and 1 Fighter: nowhere to land.']);
  assert.deepEqual(lostPlanes(s, s.seq), [], 'told once');
});

test('a lost sea battle says who went down with the transports, and which landing is off', () => {
  let s = north();
  only(s, 'sz113', ['battleship', 'uk', 3]);
  only(s, 'sz112', ['destroyer', 'germany']);
  s = move(loaded(s), ids(s, 'sz112', 'destroyer'), 'sz113');
  s = move(s, ids(s, 'sz113', 'infantry'), 'norway');
  s = applyAction(s, { type: 'endPhase' }, { rng: rngOf([]) });
  assert.deepEqual([drowned(s, s.battles.sz113), landingsOff(s, s.battles.sz113)], ['', []], 'nothing while it is still to be fought');
  for (let i = 0; i < 40 && s.battles.sz113.status !== 'done'; i++) s = applyAction(s, { type: 'battle', id: 'sz113', step: 'fire' }, { rng: rngOf([6, 1, 1, 1]) }); // the destroyer misses, the battleships don't
  assert.equal(s.battles.sz113.result, 'defender');
  assert.equal(drowned(s, s.battles.sz113), '2 infantry went down with the transport.');
  assert.deepEqual(landingsOff(s, s.battles.sz113), ['norway']);
});
