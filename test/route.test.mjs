// A blitz ordered in two steps is one route on the map: from where the tank sat, through the land it blitzed, to where it
// ends (2026-12-22). It used to be two arrows, as if two tanks had moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANDS, SEAS, ADJ, CANALS, TAGS, SETUP } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, applyAction, addUnit } from '../public/engine/index.js';

// Germany's combat move, with the Low Countries French, empty and open, and Normandy defended.
const start = () => {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  const s = applyAction(newGame({ rules: 'standard', setup: SETUP }), { type: 'endPhase' });
  Object.assign(s.zones['low-countries'], { owner: 'france', units: [], factory: null, airbase: null, navalbase: null });
  return s;
};
const tank = (s) => addUnit(s, 'western-germany', 'tank', 'germany');
const go = (s, us, ...tos) => tos.reduce((t, to) => applyAction(t, { type: 'move', units: us.map((u) => u.id), to }), s);
const routes = (s) => s.turnInfo.moves.map((m) => [m.path.join('>'), m.units]);

test('a blitz in one order and in two draws the same route, and takes the land on the way', () => {
  const s = start(), u = tank(s);
  const one = go(s, [u], 'western-france'), two = go(s, [u], 'low-countries', 'western-france');
  assert.deepEqual(routes(one), [['western-germany>low-countries>western-france', { tank: 1 }]]);
  assert.deepEqual(routes(two), routes(one));
  assert.equal(two.zones['low-countries'].owner, 'germany');
});

test('only the tanks that go on leave the first route', () => {
  const s = start(), a = tank(s), b = tank(s);
  const t = go(go(s, [a, b], 'low-countries'), [a], 'western-france');
  assert.deepEqual(routes(t), [['western-germany>low-countries', { tank: 1 }], ['western-germany>low-countries>western-france', { tank: 1 }]]);
});

test('a plane sent on is one route too, and a unit that was already there starts its own', () => {
  const s = start(), plane = addUnit(s, 'germany', 'bomber', 'germany'), other = tank(s);
  const t = go(s, [plane], 'sz112', 'sz110');
  assert.equal(routes(t).length, 1);
  assert.equal(t.turnInfo.moves[0].path[0], 'germany');
  assert.equal(t.turnInfo.moves[0].path.at(-1), 'sz110');
  const both = go(go(s, [tank(s)], 'low-countries'), [other], 'low-countries');
  assert.deepEqual(routes(both).map(([p]) => p), ['western-germany>low-countries', 'western-germany>low-countries']);
});
