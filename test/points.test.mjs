// Bloodbath's points victory (docs/rulesets/bloodbath.md 4.19, N7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap, zone, landIds } from '../public/engine/map.js';
import { applyAction, newGame, victoryStatus, victoryPoints, addUnit } from '../public/engine/index.js';
import { makeRules } from '../public/engine/rules.js';
import { upgradeState } from '../public/engine/upgrade.js';

const bbr = (options = {}) => {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  return newGame({ rules: 'bloodbath', options, setup: SETUP });
};
const give = (s, ids, p) => { for (const id of ids) { s.zones[id].owner = p; s.zones[id].neutral = null; } return s; };
const got = (s) => victoryPoints(s).filter((x) => x.held).map((x) => x.id);
const goal = (s, id) => victoryPoints(s).find((x) => x.id === id);
/** Ends the last turn of round `round`. */
const endRound = (s, round) => {
  s.round = round; s.turn = s.order.length - 1; s.phase = 'place';
  return applyAction(s, { type: 'endPhase', confirm: true });
};

test('there are 32 points: 20 cities without Washington, and 12 objectives; the Axis start with 5', () => {
  const s = bbr(), all = victoryPoints(s);
  assert.equal(all.length, 32);
  assert.equal(all.filter((x) => x.kind === 'city').length, 20);
  assert.ok(all.some((x) => x.name === 'Rio de Janeiro') && all.some((x) => x.name === 'Juneau'));
  assert.ok(!all.some((x) => x.name === 'Washington'));
  assert.deepEqual(got(s).sort(), ['germany', 'japan', 'kiangsu', 'poland', 'southern-italy']);
  const v = victoryStatus(s);
  assert.deepEqual([v.points.held, v.points.target, v.points.total, v.points.rounds], [5, 12, 32, 8]);
});

test('every territory a point needs is on the board', () => {
  const s = bbr();
  for (const x of victoryPoints(s)) for (const id of x.zones ?? []) assert.ok(zone(id), `${x.id}: ${id}`);
  assert.equal(goal(s, 'oil1').zones.length, 10);
  assert.equal(goal(s, 'resources').zones.length, 5);
  assert.equal(goal(s, 'islands').zones.length, 14);
});

test('income points: Japan at 55, Germany and Italy together at 70, territory alone', () => {
  const s = bbr();
  const rich = landIds().filter((id) => zone(id).value && !['germany', 'italy', 'japan'].includes(s.zones[id].owner));
  const earn = (p) => landIds().reduce((n, id) => n + (s.zones[id].owner === p ? zone(id).value ?? 0 : 0), 0);
  assert.deepEqual([goal(s, 'imperial').held, goal(s, 'reich').held], [false, false]);
  while (earn('japan') < 55) give(s, [rich.pop()], 'japan');
  assert.equal(goal(s, 'imperial').held, true);
  while (earn('germany') + earn('italy') < 70) give(s, [rich.pop()], 'italy');
  assert.equal(goal(s, 'reich').held, true);
});

test('oil: a point at 4 of the 10 oil territories and another at 8', () => {
  const s = bbr(), oil = goal(s, 'oil1').zones;
  give(s, oil, 'uk');
  give(s, oil.slice(0, 3), 'germany');
  assert.deepEqual([goal(s, 'oil1').held, goal(s, 'oil1').count], [false, [3, 4]]);
  give(s, oil.slice(0, 4), 'japan');
  assert.deepEqual([goal(s, 'oil1').held, goal(s, 'oil2').held], [true, false]);
  give(s, oil.slice(0, 8), 'italy');
  assert.equal(goal(s, 'oil2').held, true);
});

test('Atlantic Wall: five Axis land units in each of its four territories; planes do not count', () => {
  const s = bbr(), wall = ['norway', 'denmark', 'western-france', 'low-countries'];
  give(s, wall, 'germany');
  for (const id of wall) { s.zones[id].units = []; for (let i = 0; i < 5; i++) addUnit(s, id, 'infantry', i ? 'germany' : 'italy'); }
  assert.equal(goal(s, 'wall').held, true);
  s.zones.norway.units.pop();
  addUnit(s, 'norway', 'fighter', 'germany');
  assert.equal(goal(s, 'wall').held, false);
});

test('Mediterranean: no Allied island there, and three of the four gates', () => {
  const s = bbr();
  give(s, ['egypt', 'greece', 'gibraltar'], 'italy');
  assert.equal(goal(s, 'med').held, false, 'the UK still holds Malta and Cyprus');
  give(s, ['malta', 'cyprus'], 'germany');
  assert.equal(goal(s, 'med').held, true, 'neutral Crete does not stop it');
  give(s, ['greece'], 'uk');
  assert.equal(goal(s, 'med').held, false);
});

test('Pacific Islands: any five that were first American, British or Commonwealth', () => {
  const s = bbr();
  give(s, ['guam', 'wake', 'midway', 'philippines'], 'japan');
  assert.equal(goal(s, 'islands').held, false);
  give(s, ['fiji'], 'japan');
  assert.equal(goal(s, 'islands').held, true);
});

test('the points are counted once, as the last round ends', () => {
  let s = give(bbr(), ['france', 'kwangtung', 'philippines', 'egypt', 'leningrad', 'stalingrad', 'moscow'], 'germany');
  assert.ok(victoryStatus(s).points.held >= 12);
  s = endRound(s, 7);
  assert.equal(s.winner, null);
  s = endRound(s, 8);
  assert.deepEqual([s.winner, s.endRound, s.phase], ['axis', 8, 'over']);
  assert.match(s.log.at(-1).msg, /The Axis win/);
  s = endRound(bbr(), 8);
  assert.equal(s.winner, 'allies');
  assert.match(s.log.at(-1).msg, /The Allies win: .*5 .*12/);
});

test('the host picks 8, 9 or 10 rounds, which sets the points the Axis need', () => {
  assert.deepEqual([8, 9, 10].map((n) => victoryStatus(bbr({ gameRounds: n })).points.target), [12, 13, 14]);
  assert.equal(makeRules('bloodbath', { gameRounds: 25 }).gameRounds, 8, 'anything else is the usual length');
});

test('Berlin or Tokyo held for a full round wins it for the Allies early; two other capitals do not', () => {
  let s = give(bbr(), ['southern-italy'], 'uk');
  assert.equal(victoryStatus(s).alliesReached, false, 'Rome does not count');
  give(s, ['germany'], 'uk');
  s = endRound(s, 3); // the USSR's turn ends: the Allies hold Berlin
  assert.equal(s.winner, null);
  assert.equal(s.victoryClaims.allies.by, 'ussr');
  s = endRound(s, 4);
  assert.equal(s.winner, 'allies');
});

test('Berlin freed in time stops it; Washington held at the end of the last round wins it for the Axis', () => {
  let s = endRound(give(bbr(), ['germany'], 'uk'), 3);
  s = endRound(give(s, ['germany'], 'germany'), 4);
  assert.equal(s.winner, null);
  s = endRound(give(bbr(), ['eastern-us'], 'japan'), 8);
  assert.equal(s.winner, 'axis');
});

test('a saved Bloodbath game from before the points gets a length it has not outlived', () => {
  const old = (round) => { const s = bbr(); s.v = 1; delete s.options.gameRounds; s.round = round; return upgradeState(s).options.gameRounds; };
  assert.deepEqual([old(3), old(8), old(9), old(12)], [8, 8, 9, 10]);
  assert.equal(upgradeState(newGame({ setup: SETUP })).options.gameRounds, undefined);
});
