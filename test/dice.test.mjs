// Dice: where the engine gets them, and the battle screen's, by kind of unit (public/js/dice.js; code review, 2026-12-22): a 3 hit in one place and
// missed in another, with nothing to say why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANDS, SEAS, ADJ, CANALS, TAGS, SETUP } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, applyAction } from '../public/engine/index.js';
const { diceGroups, hitsOn } = await import('../public/js/dice.js');

const d = (type, v, r) => ({ type, v, r });

test('dice are grouped by kind of unit, the best shots first, each in the order rolled', () => {
  const groups = diceGroups([d('infantry', 1, 4), d('tank', 3, 2), d('infantry', 1, 1), d('fighter', 3, 6), d('tank', 3, 5)]);
  assert.deepEqual(groups.map((g) => [g.type, g.v, g.dice.map((x) => x.r)]), [['tank', 3, [2, 5]], ['fighter', 3, [6]], ['infantry', 1, [4, 1]]]);
});

test('units of one kind that need different numbers are apart: infantry with artillery beside it, and without', () => {
  assert.deepEqual(diceGroups([d('infantry', 2, 2), d('infantry', 1, 2)]).map((g) => [g.type, g.v]), [['infantry', 2], ['infantry', 1]]);
});

test('no die is lost', () => {
  const dice = Array.from({ length: 40 }, (_, i) => d(['infantry', 'tank', 'aa'][i % 3], 1 + (i % 4), 1 + (i % 6)));
  assert.equal(diceGroups(dice).reduce((n, g) => n + g.dice.length, 0), 40);
});

test('what hits is said as the numbers on the die', () => {
  assert.equal(hitsOn(1), 'hits on 1');
  assert.equal(hitsOn(3), 'hits on 1–3');
});

test('a roll with no dice passed in is refused, not made up, and dice never stay on the game', () => {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  let s = newGame({ rules: 'standard', setup: SETUP });
  s = applyAction(s, { type: 'endPhase' });
  const from = 'western-germany';
  const units = s.zones[from].units.filter((u) => u.owner === 'germany' && u.type === 'infantry').map((u) => u.id);
  s = applyAction(s, { type: 'move', units, to: 'france' });
  s = applyAction(s, { type: 'endPhase', confirm: true });
  assert.throws(() => applyAction(s, { type: 'battle', id: 'france', step: 'fire' }), /given none/);
  const next = applyAction(s, { type: 'battle', id: 'france', step: 'fire' }, { rng: () => 0.5 });
  assert.deepEqual(next, structuredClone(next));
  assert.equal('_rng' in next, false);
});
