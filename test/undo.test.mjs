// Going back a phase that was ended too soon (2026-12-24: "if I accidentally click through the combat phase... I cannot
// reverse"): Undo reaches back over the end of a phase until a die is rolled, the defender has answered, or the turn has passed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { created, join } from './site.mjs';

const NINE = ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'];
async function table(rules = 'standard') {
  const { entry } = await created({ rules }), { say, hello } = join(entry), room = entry.room;
  await hello();
  for (const power of NINE) await say({ t: 'claim', power });
  await say({ t: 'start' });
  const act = async (action) => (await say({ t: 'act', seq: room.game.seq, action })).at(-1);
  const ids = (zone, type, n) => room.game.zones[zone].units.filter((u) => u.owner === 'germany' && u.type === type).slice(0, n).map((u) => u.id);
  return { room, act, ids, undo: () => act({ type: 'undo' }), end: () => act({ type: 'endPhase', confirm: true }) };
}

test('a combat move ended by accident, with no attack ordered, is taken back whole', async () => {
  const { room, act, ids, undo, end } = await table();
  await end();
  await act({ type: 'move', units: ids('germany', 'infantry', 1), to: 'sz114' }).then((m) => assert.equal(m.t, 'state', m.msg));
  await undo();
  const before = room.game;
  let m = await end();
  assert.equal(room.game.phase, 'noncombat');
  assert.deepEqual([m.canUndo, m.undoTo], [true, 'combat']);
  m = await undo();
  assert.deepEqual({ ...room.game, seq: 0 }, { ...before, seq: 0 });
  assert.equal(m.undoTo, 'purchase', 'and from there back to the purchases');
});

test('every phase clicked through can be walked back, to the first', async () => {
  const { room, undo, end } = await table(), phases = [];
  for (let i = 0; i < 3; i++) await end();
  assert.equal(room.game.phase, 'place');
  while (room.undoCount()) { await undo(); phases.push(room.game.phase); }
  assert.deepEqual(phases, ['noncombat', 'combat', 'purchase']);
});

test('battles that were set up but not begun can be called off; once a die is rolled they stand', async () => {
  const { room, act, ids, undo, end } = await table();
  await end();
  assert.equal((await act({ type: 'move', units: ids('western-germany', 'infantry', 3), to: 'france' })).t, 'state');
  await end();
  assert.equal(room.game.phase, 'battle');
  await undo();
  assert.equal(room.game.phase, 'combat');
  assert.equal(room.game.turnInfo.moves.length, 1, 'the attack is still ordered');
  await end();
  const m = await act({ type: 'battle', id: 'france', step: 'fire', ids: 'auto' });
  assert.equal(m.t, 'state', m.msg);
  assert.equal(m.canUndo, false);
  assert.match((await undo()).msg, /Nothing to undo/);
});

test('once the defender\'s planes have scrambled, the attack stands', async () => {
  const { room, act, ids, end } = await table();
  await end();
  for (const [zone, type, n] of [['western-germany', 'fighter', 2], ['western-germany', 'tactical', 3]]) await act({ type: 'move', units: ids(zone, type, n), to: 'sz110' });
  for (const id of ['sz103', 'sz108', 'sz117', 'sz118', 'sz124', 'sz113']) if (ids(id, 'submarine', 1).length) await act({ type: 'move', units: ids(id, 'submarine', 2), to: 'sz110' });
  const m = await end(), up = room.game.zones.sz110.units.some((u) => u.scrambled);
  assert.equal(room.game.phase, 'battle');
  assert.equal(m.canUndo, !up);
  assert.ok(up, 'British planes rose to meet it');
});

test('the end of the turn can\'t be taken back', async () => {
  const { room, end } = await table();
  for (let i = 0; i < 4; i++) await end();
  assert.equal(room.game.turn, 1);
  assert.equal(room.undoCount(), 0);
});
