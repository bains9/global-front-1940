// The battle face-off (2026-12-22): units in rows by the number they hit on, their dice beside them, and the odds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sideLines, battleRows, throwsFrom, percent, likely, takeNote } from '../public/js/dice.js';
import { LANDS, SEAS, ADJ, CANALS, TAGS, SETUP } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, applyAction, addUnit, attackers, defenders } from '../public/engine/index.js';
import { battleIn, battleOdds, lineUp } from '../public/engine/odds.js';

let id = 0;
const units = (n, type, v, more = {}) => Array.from({ length: n }, () => ({ u: { id: ++id, owner: 'germany', type, ...more }, v }));
const roll = (label, ...dice) => ({ round: 1, side: 'att', label, dice: dice.map(([type, v, r, owner = 'germany']) => ({ owner, type, v, r })) });
const brief = (lines) => lines.map((l) => `${l.type}@${l.v} ${l.units.length} left, ${l.lost} lost, dice ${l.dice.map((d) => d.r).join('')}`);

test('before a roll: one line for each kind of unit and number, artillery lifting its infantry', () => {
  const lines = sideLines({ now: [...units(2, 'infantry', 2), ...units(3, 'infantry', 1), ...units(2, 'artillery', 2)] });
  assert.deepEqual(brief(lines), ['infantry@2 2 left, 0 lost, dice ', 'infantry@1 3 left, 0 lost, dice ', 'artillery@2 2 left, 0 lost, dice ']);
});

test('after a roll: every die by the unit that rolled it, the hits first, and the losses told', () => {
  const rolls = [roll('Attack', ['infantry', 2, 5], ['infantry', 2, 1], ['infantry', 1, 4], ['infantry', 1, 6], ['artillery', 2, 3], ['artillery', 2, 2])];
  const lines = sideLines({ now: [...units(2, 'infantry', 2), ...units(2, 'artillery', 2)], rolls, lost: [{ owner: 'germany', type: 'infantry' }, { owner: 'germany', type: 'infantry' }] });
  assert.deepEqual(brief(lines), ['infantry@2 2 left, 0 lost, dice 15', 'artillery@2 2 left, 0 lost, dice 23', 'infantry@1 0 left, 2 lost, dice 46']);
});

test('units stay in the row they rolled in when what is left would hit on another number', () => {
  const lines = sideLines({ now: units(2, 'infantry', 1), rolls: [roll('Attack', ['infantry', 2, 1], ['infantry', 2, 6], ['artillery', 2, 4])], lost: [{ owner: 'germany', type: 'artillery' }] });
  assert.deepEqual(brief(lines), ['infantry@2 2 left, 0 lost, dice 16', 'artillery@2 0 left, 1 lost, dice 4']);
});

test('units that left without being lost are not called lost, and one shot down before it fired is', () => {
  const lines = sideLines({ now: units(1, 'fighter', 3), rolls: [roll('Attack', ['fighter', 3, 2], ['bomber', 4, 5])], lost: [{ owner: 'germany', type: 'fighter' }] });
  assert.deepEqual(brief(lines), ['bomber@4 0 left, 0 lost, dice 5', 'fighter@3 1 left, 1 lost, dice 2']);
});

test('a damaged ship has a line of its own, a bomber with two dice keeps both, and ships firing on the shore are away', () => {
  const now = [...units(1, 'battleship', 4), ...units(1, 'battleship', 4, { dmg: 1 })];
  assert.deepEqual(brief(sideLines({ now, rolls: [roll('Attack', ['battleship', 4, 1], ['battleship', 4, 6])] })), ['battleship@4 1 left, 0 lost, dice 1', 'battleship@4 1 left, 0 lost, dice 6']);
  assert.deepEqual(brief(sideLines({ now: units(1, 'bomber', 2), rolls: [roll('Attack', ['bomber', 2, 6], ['bomber', 2, 1])], perUnit: () => 2 })), ['bomber@2 1 left, 0 lost, dice 16']);
  const [shore] = sideLines({ now: [], rolls: [roll('Shore bombardment', ['cruiser', 3, 5])] });
  assert.equal(shore.away, true);
  assert.equal(shore.lost, 0);
});

test('AA fire sits by the guns, however many shots they had', () => {
  const lines = sideLines({ now: units(1, 'aa', 0), rolls: [{ ...roll('AA fire', ['aa', 1, 3], ['aa', 1, 1], ['aa', 1, 6]), side: 'def' }] });
  assert.deepEqual(brief(lines), ['aa@1 1 left, 0 lost, dice 136']);
});

test('rows run from the hardest shot to the easiest, with what doesn\'t roll last', () => {
  const rows = battleRows(sideLines({ now: [...units(1, 'transport', 0), ...units(1, 'tank', 3), ...units(1, 'infantry', 1)] }), sideLines({ now: units(1, 'infantry', 2) }));
  assert.deepEqual(rows.map((r) => [r.v, r.att.length, r.def.length]), [[1, 1, 0], [2, 0, 1], [3, 1, 0], [0, 1, 0]]);
});

test('the dice are thrown in turn: the attacker\'s, then the defender\'s, this round\'s only', () => {
  const d = [{ type: 'infantry', v: 1, r: 3 }], r = (round, side) => ({ round, side, label: 'x', dice: d });
  const rolls = [r(1, 'att'), r(1, 'def'), r(2, 'att'), r(2, 'att'), r(2, 'def')];
  assert.deepEqual(throwsFrom(rolls, 2).map((t) => [t.side, t.dice.map((x) => x.k).join()]), [['att', '2:0,3:0'], ['def', '4:0']]);
  assert.deepEqual(throwsFrom(rolls, 5), []);
});

test('a chance is never called certain', () => {
  assert.deepEqual([1, 0.996, 0.92, 0.5, 0.3, 0].map(percent), ['over 99%', 'over 99%', '92%', '50%', '30%', 'under 1%']);
  assert.deepEqual([1, 0.8, 0.6, 0.5, 0.3, 0.1, 0].map(likely), ['Near certain', 'Likely', 'Favoured', 'Even', 'Risky', 'Long shot', 'Next to none']);
});

// ---------- the odds ----------
const planned = (def = []) => {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  let s = applyAction(newGame({ rules: 'standard', setup: SETUP }), { type: 'endPhase' });
  for (const t of ['tank', 'tank', 'infantry']) addUnit(s, 'western-germany', t, 'germany');
  s.zones.france.units = [];
  for (const t of def) addUnit(s, 'france', t, 'france');
  for (const u of s.zones['western-germany'].units.filter((x) => x.owner === 'germany' && ['tank', 'infantry'].includes(x.type)).slice(0, 5)) s = applyAction(s, { type: 'move', units: [u.id], to: 'france' });
  return s;
};
const seeded = (n = 1) => () => (n = (n * 48271) % 2147483647) / 2147483647;

test('a planned battle can be looked at and played out without touching the game', () => {
  const s = planned(['infantry', 'artillery']), before = JSON.stringify(s);
  const { s: t, b } = battleIn(s, 'france'), l = lineUp(t, b);
  assert.deepEqual([l.att.length, l.def.map((x) => x.v)], [5, [2, 2]]);
  const o = battleOdds(s, 'france', { rng: seeded(), runs: 100, ms: 60000 });
  assert.equal(o.runs, 100);
  assert.ok(o.win > 0.8 && o.take > 0.8, JSON.stringify(o));
  assert.ok(o.attLoss > 0 && o.defLoss > 5 && o.defLoss <= 7, JSON.stringify(o));
  assert.equal(JSON.stringify(s), before);
});

test('no battle, no odds; and more defenders make them worse', () => {
  const s = planned(['infantry']);
  assert.equal(battleOdds(s, 'low-countries', { rng: seeded() }), null);
  assert.equal(battleOdds(s, 'japan', { rng: seeded() }), null);
  const strong = battleOdds(planned(Array(12).fill('infantry')), 'france', { rng: seeded(), runs: 60, ms: 60000 });
  assert.ok(strong.win < 0.2, JSON.stringify(strong));
});

test('after a round, the odds are of what is left, and leave out what was already lost', () => {
  let s = applyAction(planned(Array(9).fill('infantry')), { type: 'endPhase' });
  s = applyAction(s, { type: 'battle', id: 'france', step: 'fire' }, { rng: seeded(7) });
  const b = s.battles.france;
  if (b.status === 'done') return;
  const left = (list) => list(s, b).reduce((n, u) => n + { infantry: 3, tank: 6 }[u.type], 0);
  const o = battleOdds(s, 'france', { rng: seeded(3), runs: 50, ms: 60000 });
  assert.ok(o.attLoss <= left(attackers) && o.defLoss <= left(defenders), JSON.stringify(o));
  assert.ok(b.lost.every((x) => x.round === 1));
  assert.ok(b.rolls.at(-1).dice.every((d) => d.owner));
});

test('a battle says when taking the land is less likely than winning it', () => {
  assert.equal(takeNote({ win: 0.98, take: 0.72 }, true), '72% to take it');
  assert.equal(takeNote({ win: 0.98, take: 0.97 }, true), null);
  assert.equal(takeNote({ win: 0.6, take: null }, true), "planes can't take it");
  assert.equal(takeNote({ win: 0.6, take: null }, false), null, 'a sea battle takes nothing');
  assert.equal(takeNote(undefined, true), null, 'still being worked out');
});
