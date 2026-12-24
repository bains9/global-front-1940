// Why a unit can't move, said once (code review, 2026-12-22). The move panel kept its own copy of these rules, and it had
// drifted: a gun captured this turn looked free to move, and the order was then refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANDS, SEAS, ADJ, CANALS, TAGS, SETUP } from '../public/engine/board.js';
import { useMap, neighbors, isLandZone } from '../public/engine/map.js';
import { newGame, applyAction, moveBlock, addUnit, activePower } from '../public/engine/index.js';

const start = (rules = 'lhtr', phase = 'noncombat') => {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  const s = newGame({ rules, setup: SETUP });
  s.phase = phase;
  return s;
};
const refusal = (s, u, to) => { try { applyAction(s, { type: 'move', units: [u.id], to }); return null; } catch (e) { return e.message; } };

// [what it is, the unit's kind, what makes it stuck, the phase]
const STUCK = [
  ['fought', 'infantry', { fought: true }, 'combat'],
  ['moved in combat', 'infantry', { cm: true }, 'noncombat'],
  ['carried', 'fighter', { carried: true }, 'combat'],
  ['moves in non-combat', 'aa', {}, 'combat'],
  ['just captured', 'aa', { captured: true }, 'noncombat'],
];
for (const [short, type, marks, phase] of STUCK) {
  test(`${type}: "${short}" in the panel, and the engine refuses it for that reason`, () => {
    const s = start('lhtr', phase), p = activePower(s);
    const u = addUnit(s, 'germany', type, p, marks) ?? s.zones.germany.units.at(-1);
    const why = moveBlock(s, p, u, 'germany');
    assert.equal(why?.[0], short);
    assert.equal(refusal(s, u, neighbors('germany').find(isLandZone)), why[1]);
  });
}

test('a transport that has unloaded, and cargo on an ally\'s transport or one used in combat', () => {
  const s = start(), p = activePower(s), sea = 'sz114';
  const put = (type, owner, marks) => addUnit(s, sea, type, owner, marks) ?? s.zones[sea].units.at(-1);
  const sent = put('transport', p, { unloadTo: 'poland' });
  assert.equal(moveBlock(s, p, sent, sea)[0], 'unloaded');
  const allied = put('transport', 'italy', {}), guest = put('infantry', p, { on: allied.id, loadedFrom: 'germany' });
  assert.equal(moveBlock(s, p, guest, sea)[0], 'lands next turn');
  const used = put('transport', p, { cm: true }), aboard = put('infantry', p, { on: used.id });
  assert.equal(moveBlock(s, p, aboard, sea)[0], 'transport used in combat');
  assert.equal(refusal(s, aboard, 'poland'), moveBlock(s, p, aboard, sea)[1]);
});

test('nothing holds a fresh unit', () => {
  for (const phase of ['combat', 'noncombat']) {
    const s = start('standard', phase), p = activePower(s);
    for (const [zid, z] of Object.entries(s.zones)) for (const u of z.units) if (u.owner === p && !(u.type === 'aa' && phase === 'combat')) assert.equal(moveBlock(s, p, u, zid), null, `${u.type} in ${zid}`);
  }
});
