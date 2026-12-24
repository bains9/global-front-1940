// Two things ChatGPT ran into when it tried the live game (docs/review-2026-12-23.md): a refusal for merely picking another
// of its own armies, and a map that moved to a battle that was in view already.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './page.mjs';
import { choosesArmy } from '../public/js/picks.js';
import { inView } from '../public/js/board.js';

const group = (type, more = {}) => ({ key: type, type, cargo: false, why: null, units: [{}], ...more });

test('a click on another of one\'s own armies chooses it, and is no failed order', () => {
  const tanks = [group('tank')];
  assert.equal(choosesArmy(tanks, { owner: 'germany', type: 'tank' }, 'germany'), true, 'its piece');
  assert.equal(choosesArmy(tanks, null, 'germany'), true, 'the open ground there');
  assert.equal(choosesArmy(tanks, { owner: 'italy', type: 'infantry' }, 'germany'), true, 'an ally\'s piece beside it');
  assert.equal(choosesArmy([group('tank', { why: 'It has moved.' })], { owner: 'germany', type: 'tank' }, 'germany'), true, 'even one that can\'t move: the side panel says why');
});

test('a click that was meant as an order still says why the units stay', () => {
  assert.equal(choosesArmy([], null, 'germany'), false, 'nobody of one\'s own there');
  assert.equal(choosesArmy([group('tank', { why: 'It has moved.' })], null, 'germany'), false, 'nobody who could go');
  assert.equal(choosesArmy([group('infantry', { cargo: true })], null, 'germany'), false, 'only cargo');
  assert.equal(choosesArmy([], { owner: 'uk', type: 'infantry' }, 'germany'), false, 'an enemy\'s piece');
});

test('a place counts as in view when it stands clear of the map\'s edges', () => {
  const map = { width: 800, height: 600 };
  for (const at of [{ x: 400, y: 300 }, { x: 100, y: 80 }, { x: 700, y: 520 }]) assert.equal(inView(at, map), true, JSON.stringify(at));
  for (const at of [{ x: 20, y: 300 }, { x: 790, y: 300 }, { x: 400, y: 10 }, { x: 400, y: 590 }, { x: -50, y: 900 }, null]) assert.equal(inView(at, map), false, JSON.stringify(at));
});
