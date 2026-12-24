// The game log tells what a power did at the end of its turn (2026-12-22): where its units went in non-combat, and what it placed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, ids, rngOf } from './helpers.mjs';
import { applyAction, startTurnInfo } from '../public/engine/index.js';

const act = (s, a) => applyAction(s, a, { rng: rngOf([]) });
const end = (s) => act(s, { type: 'endPhase', confirm: true });
const said = (s, start) => s.log.filter((l) => l.msg.startsWith(start)).map((l) => l.msg);
const toNonCombat = (s) => end(end(s));

test('the log lists where units went in non-combat, a line for each route, from where they began it', () => {
  let s = toNonCombat(game([['A', 'germany', { infantry: 3, tank: 1, fighter: 1 }], ['B', 'germany', { infantry: 1, fighter: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry').slice(0, 2), to: 'B' });
  s = act(s, { type: 'move', units: ids(s, 'A', 'tank'), to: 'B' });
  const plane = ids(s, 'B', 'fighter');
  s = act(s, { type: 'move', units: plane, to: 'A' });
  assert.deepEqual(said(s, 'Germany\'s non-combat moves'), [], 'nothing until the phase ends: moves can still be undone');
  s = end(s);
  assert.deepEqual(said(s, 'Germany\'s non-combat moves'), ['Germany\'s non-combat moves:\nAlpha to Bravo: 2 Infantry, 1 Tank\nBravo to Alpha: 1 Fighter']);
});

test('a unit that went on, or came back, is logged by where it ended', () => {
  let s = toNonCombat(game([['A', 'germany', { fighter: 2 }], ['B', 'germany', {}]]));
  const [one, two] = ids(s, 'A', 'fighter');
  for (const to of ['B', 'A']) s = act(s, { type: 'move', units: [one], to });
  s = end(s);
  assert.deepEqual(said(s, 'Germany\'s non-combat moves'), [], 'back where it began: nothing to tell');
  assert.ok(two);
});

test('troops carried by sea are logged from land to land, and their transport from sea to sea', () => {
  let s = toNonCombat(game([['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }], ['D', 'germany', {}]]));
  s.zones.D.owner = 'germany';
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 's1' });
  s = act(s, { type: 'move', units: ids(s, 's1', 'transport'), to: 's2' });
  s = act(s, { type: 'move', units: ids(s, 's2', 'infantry'), to: 'D' });
  s = end(s);
  assert.deepEqual(said(s, 'Germany\'s non-combat moves'), ['Germany\'s non-combat moves:\nAlpha to Delta: 1 Infantry\nSea 1 to Sea 2: 1 Transport']);
});

test('the log lists what was placed, a line for each place, as the turn ends', () => {
  let s = game([]);
  s.phase = 'place'; s.powers.germany.unplaced = { infantry: 2, tank: 1, submarine: 1 }; s.turnInfo = startTurnInfo(s);
  for (const [unit, zone] of [['infantry', 'A'], ['submarine', 's1'], ['tank', 'A'], ['infantry', 'A']]) s = act(s, { type: 'place', unit, zone });
  assert.deepEqual(said(s, 'Germany places'), []);
  s = end(s);
  assert.deepEqual(said(s, 'Germany places'), ['Germany places:\nAlpha: 2 Infantry, 1 Tank\nSea 1: 1 Submarine']);
  assert.ok(s.log.findIndex((l) => l.msg.startsWith('Germany places')) < s.log.findIndex((l) => l.msg.startsWith('Germany collects')));
});

test('a game saved in the middle of non-combat before this was logged still ends its phase', () => {
  let s = toNonCombat(game([['A', 'germany', { infantry: 1 }]]));
  delete s.turnInfo.nonCombatFrom;
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 'B' });
  s = end(s);
  assert.equal(s.phase, 'place');
  assert.deepEqual(said(s, 'Germany\'s non-combat moves'), []);
});
