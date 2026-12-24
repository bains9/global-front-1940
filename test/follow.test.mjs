// Following the computers' turns (2026-12-24: "I think computer just moves faster than I can see"): each is held on the map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './page.mjs';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, activePower } from '../public/engine/index.js';
import { botTurn } from '../public/engine/bot.js';
import { botTurns, scenes, split } from '../public/js/follow.js';
import { sinceLast } from '../public/js/recap.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
let seed = 7;
const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const play = (g) => botTurn(g, { level: 'hard', rng }).state;
const bots = (...people) => Object.fromEntries(['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'].map((p) => [p, people.includes(p) ? { name: 'Ann' } : { bot: 'hard' }]));
const start = newGame({ rules: 'standard', setup: SETUP });

test('a computer\'s finished turn is there to be shown; a person\'s is not, nor what the page opened on', () => {
  const g = play(start);
  assert.deepEqual(botTurns(start, g, bots()).map((x) => [x.turn.p, x.turn.r]), [['germany', 1]]);
  assert.deepEqual(botTurns(start, g, bots('germany')), []);
  assert.deepEqual(botTurns(null, g, bots()), []);
  assert.deepEqual(botTurns(g, structuredClone(g), bots()), [], 'the same game sent again');
});

test('turns that arrive together are shown one by one, in order', () => {
  let g = start; for (let i = 0; i < 4; i++) g = play(g);
  assert.deepEqual(botTurns(start, g, bots('japan')).map((x) => x.turn.p), ['germany', 'ussr', 'usa']);
});

test('across the end of a round, last round\'s turn of the same power isn\'t shown again', () => {
  let g = start; for (let i = 0; i < 9; i++) g = play(g);
  const next = play(g);
  assert.deepEqual(botTurns(g, next, bots()).map((x) => [x.turn.p, x.turn.r]), [['germany', 2]]);
});

test('an attack is shown twice: as it sets out, on the map as it was, and as it ended', () => {
  const g = play(start), [first, then, ...more] = scenes(botTurns(start, g, bots())[0], start.order);
  assert.deepEqual([first.stage, then.stage, more], ['attack', 'after', []]);
  for (const x of [first, then]) {
    assert.equal(activePower(x.state), 'germany', 'the turn is still Germany\'s while it is looked at');
    assert.equal(x.state.round, 1); assert.ok(!x.state.winner);
    assert.ok(x.ms >= 2000 && x.ms <= 9000, `${x.ms} ms`);
    assert.ok(x.look.length && x.look.every((z) => g.zones[z]));
  }
  assert.equal(first.state.zones, start.zones);
  assert.equal(then.state.zones, g.zones);
  assert.ok(first.state.turnInfo.moves.length && first.state.turnInfo.moves.every((m) => m.phase === 'combat'));
  assert.ok(then.state.turnInfo.moves.every((m) => m.phase === 'noncombat'));
  assert.deepEqual(first.fights, [...new Set(g.turns[0].fights.map((f) => f.zone))]);
  assert.match(first.text, /^attacks /); assert.match(then.text, /^(takes|holds|gains) /);
});

test('a turn with no attack is one short look', () => {
  const quiet = { p: 'france', r: 1, took: [], fights: [], lost: {}, moves: [], placed: {} };
  const out = scenes({ turn: quiet, before: start, after: start }, start.order);
  assert.equal(out.length, 1);
  assert.equal(out[0].text, 'attacks nothing');
  assert.ok(out[0].ms < 3000);
});

test('records from before moves were kept can still be shown', () => {
  const old = { p: 'ussr', r: 1, took: [], fights: [{ zone: 'poland', kind: 'land', result: 'defender' }], lost: {} };
  assert.deepEqual(scenes({ turn: old, before: start, after: start }, start.order).map((x) => x.stage), ['attack', 'after']);
});

test('which turns a player has had to wait for', () => {
  let g = start; for (let i = 0; i < 5; i++) g = play(g);
  assert.deepEqual(sinceLast(g, ['ussr']).map((t) => t.p), ['japan', 'usa', 'china']);
});

test('fights too far apart for one view are shown one area after the other', () => {
  const xy = { a: [100, 100], b: [180, 120], c: [600, 300], d: [990, 60], from: [140, 90], far: [350, 900] };
  const scene = (o) => ({ stage: 'attack', turn: { p: 'uk', r: 3, took: [] }, state: {}, fights: ['a', 'c', 'b'], look: ['a', 'c', 'b', 'from', 'far'], text: 'attacks all', ms: 4000, ...o });
  const at = (id) => xy[id];
  const two = split(scene(), at, 300, 400, 1000, (ids) => `attacks ${ids.join('+')}`);
  assert.deepEqual(two.map((s) => [s.fights, s.look, s.text]), [[['a', 'b'], ['a', 'b', 'from'], 'attacks a+b'], [['c'], ['c'], 'attacks c']], 'every fight once, and what lies near it');
  assert.ok(two.every((s) => s.ms >= 2000 && s.turn === two[0].turn && s.state === two[0].state));
  // an area it only walked into says so
  assert.deepEqual(split(scene({ fights: ['a'], look: ['a', 'c'], turn: { p: 'uk', r: 3, took: [{ zone: 'c' }] } }), at, 300, 400, 1000, (ids, fought) => `${fought ? 'attacks' : 'moves into'} ${ids}`).map((s) => s.text), ['attacks a', 'moves into c']);
  // all in one view: nothing changes but that far-off starting places don't make the map smaller
  const one = split(scene({ fights: ['a', 'b'], look: ['a', 'b', 'from', 'far'] }), at, 300, 400, 1000, () => 'other');
  assert.deepEqual(one.map((s) => [s.look, s.text]), [[['a', 'b', 'from'], 'attacks all']]);
  // the map goes round: d lies just west of a
  assert.equal(split(scene({ fights: ['a', 'd'], look: ['a', 'd'] }), at, 300, 400, 1000, String).length, 1);
  // how it ended: the words stay, they tell the whole turn; and a quiet turn has only one view
  assert.deepEqual(split(scene({ stage: 'after' }), at, 300, 400, 1000, String).map((s) => s.text), ['attacks all', 'attacks all']);
  assert.equal(split(scene({ stage: 'after', fights: [], look: ['a', 'c'] }), at, 300, 400, 1000, String).length, 1);
});
