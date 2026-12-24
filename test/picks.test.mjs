// Picking units to move by their pieces on the map (2026-12-22): a click picks one unit type's
// movable units in a territory, a shift-click picks one more, a click on open ground picks them all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickAll, pickPiece, pickedByType, whyNot, sortReach } from '../public/js/picks.js';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, startTurnInfo } from '../public/engine/index.js';

// Groups as the game screen builds them for one territory: movable units by type, and those that can't move with a reason.
const grp = (key, type, n, extra = {}) => ({ key, type, cargo: false, why: null, units: Array.from({ length: n }, (_, i) => ({ id: `${key}${i}` })), ...extra });
const poland = () => [grp('infantry', 'infantry', 3), grp('tank', 'tank', 2), grp('infantry!fought', 'infantry', 1, { why: 'fought' }), grp('artillery', 'artillery', 1)];

test('clicking a piece picks every unit of that type that can move, and nothing else', () => {
  assert.deepEqual(pickPiece({ zone: null, pick: {} }, 'poland', 'infantry', poland()), { zone: 'poland', pick: { infantry: 3 } });
});

test('clicking a piece replaces what was picked, here or in another territory', () => {
  const all = { zone: 'poland', pick: { infantry: 3, tank: 2, artillery: 1 } };
  assert.deepEqual(pickPiece(all, 'poland', 'tank', poland()), { zone: 'poland', pick: { tank: 2 } });
  const elsewhere = { zone: 'germany', pick: { infantry: 4 } };
  assert.deepEqual(pickPiece(elsewhere, 'poland', 'tank', poland()), { zone: 'poland', pick: { tank: 2 } });
});

test('a piece with no units that can move picks nothing but still selects the territory', () => {
  const groups = [grp('infantry!fought', 'infantry', 2, { why: 'fought' })];
  assert.deepEqual(pickPiece({ zone: null, pick: {} }, 'poland', 'infantry', groups), { zone: 'poland', pick: {} });
});

test('shift-click picks one more of that type and keeps the other picks here', () => {
  let sel = pickPiece({ zone: null, pick: {} }, 'poland', 'tank', poland());
  sel = pickPiece(sel, 'poland', 'infantry', poland(), { add: true });
  assert.deepEqual(sel, { zone: 'poland', pick: { tank: 2, infantry: 1 } });
  sel = pickPiece(sel, 'poland', 'infantry', poland(), { add: true });
  assert.deepEqual(sel, { zone: 'poland', pick: { tank: 2, infantry: 2 } });
});

test('shift-click stops at the number that can move', () => {
  let sel = { zone: 'poland', pick: { infantry: 3 } };
  sel = pickPiece(sel, 'poland', 'infantry', poland(), { add: true });
  assert.deepEqual(sel, { zone: 'poland', pick: { infantry: 3 } });
});

test('shift-click in another territory starts a new pick there', () => {
  const sel = pickPiece({ zone: 'germany', pick: { infantry: 4 } }, 'poland', 'tank', poland(), { add: true });
  assert.deepEqual(sel, { zone: 'poland', pick: { tank: 1 } });
});

test('a piece of land units aboard a transport picks the cargo', () => {
  const sea = [grp('cargo:infantry', 'infantry', 2, { cargo: true }), grp('transport', 'transport', 1)];
  assert.deepEqual(pickPiece({ zone: null, pick: {} }, 'sz110', 'infantry', sea), { zone: 'sz110', pick: { 'cargo:infantry': 2 } });
});

test('clicking open ground picks every unit that can move, except cargo', () => {
  const groups = [...poland(), grp('cargo:tank', 'tank', 1, { cargo: true })];
  assert.deepEqual(pickAll(groups), { infantry: 3, tank: 2, artillery: 1 });
});

test('a pick larger than what is left there (after an undo) counts only what is there', () => {
  assert.deepEqual(pickedByType({ tank: 3 }, [grp('tank', 'tank', 1)]), { tank: 1 });
});

test('the map shows picks summed by unit type', () => {
  const groups = [grp('cargo:infantry', 'infantry', 2, { cargo: true }), grp('infantry', 'infantry', 3), grp('tank', 'tank', 2)];
  assert.deepEqual(pickedByType({ 'cargo:infantry': 1, infantry: 2, tank: 0 }, groups), { infantry: 3 });
});

test('a click on a place the picked units cannot go says why; a place out of range, or one they can reach, says nothing', () => {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  const s = newGame({ setup: SETUP });
  s.phase = 'noncombat';
  s.turn = s.order.indexOf('japan');
  s.turnInfo = startTurnInfo(s);
  const men = s.zones.kiangsu.units.filter((u) => u.owner === 'japan' && u.type === 'infantry').slice(0, 1).map((u) => u.id);
  assert.ok(men.length, 'infantry in Kiangsu');
  s.zones.sz19.units = s.zones.sz19.units.filter((u) => u.type !== 'transport');
  assert.match(whyNot(s, men, 'kiangsu', 'sz19'), /transport/i);
  assert.equal(whyNot(s, men, 'kiangsu', 'india'), null, 'too far to have been meant as a move');
  assert.equal(whyNot(s, men, 'kiangsu', 'kiangsi'), null);
  assert.equal(whyNot(s, [], 'kiangsu', 'sz19'), null);
});

test('places in reach are listed by name, the ones to attack apart from the ones to move to', () => {
  const s = newGame({ setup: SETUP, rules: 'lhtr' }); // everyone at war from the start
  s.phase = 'combat';
  const reach = new Set(['poland', 'eastern-poland', 'baltic-states', 'hungary', 'sz114']);
  s.zones.sz114.units = [];
  assert.deepEqual(sortReach(s, 'germany', reach), { foes: ['baltic-states', 'eastern-poland'], rest: ['sz114', 'poland', 'hungary'] });
  s.zones.sz114.units = [{ id: 'x1', type: 'destroyer', owner: 'uk' }];
  assert.ok(sortReach(s, 'germany', reach).foes.includes('sz114'), 'a sea zone with an enemy ship is an attack');
  s.zones.poland.units.push({ id: 'x2', type: 'infantry', owner: 'italy' });
  assert.ok(sortReach(s, 'germany', reach).rest.includes('poland'), 'an ally there is no enemy');
});

test('outside combat move every place in reach is one to move to', () => {
  const s = newGame({ setup: SETUP, rules: 'lhtr' });
  s.phase = 'noncombat';
  assert.deepEqual(sortReach(s, 'germany', new Set(['eastern-poland'])), { foes: [], rest: ['eastern-poland'] });
});

test('units aboard a ship have no moves of their own, yet a click on the shore beside them says why they can\'t land', () => {
  const s = newGame({ setup: SETUP });
  s.phase = 'combat';
  s.turn = s.order.indexOf('germany');
  s.turnInfo = startTurnInfo(s);
  const ship = s.zones.sz114.units.find((u) => u.type === 'transport');
  s.zones.sz114.units.push({ id: 90001, type: 'infantry', owner: 'germany', on: ship.id, spent: 1, mx: 1, dmg: 0 });
  assert.match(whyNot(s, [90001], 'sz114', 'poland'), /non-combat/);
  assert.equal(whyNot(s, [90001], 'sz114', 'norway'), null, 'not beside this sea');
});
