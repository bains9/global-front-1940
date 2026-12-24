// The automatic defender (2026-12-22): losses balance each unit's defence against its cost,
// weighted by the defenders' chances this round; the same odds decide scrambling and subs diving.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, rngOf, ids, count } from './helpers.mjs';
import { applyAction, autoCasualties } from '../public/engine/index.js';

const act = (s, a, dice) => applyAction(s, a, { rng: rngOf(dice || []) });
const toCombat = (s) => act(s, { type: 'endPhase' }); // germany purchase -> combat
const unit = (s, zid, type) => s.zones[zid].units.find((u) => u.type === type);
const one = [{ kind: 'any', n: 1 }];

// Defenders: a tank (defends 3, costs 6) and a strategic bomber (defends 1, costs 12): 4/6 expected hits.
const tankAndBomber = () => game([['C', 'france', { tank: 1, bomber: 1 }], ['A', 'germany', { infantry: 2, tank: 3 }]]);

test('defenders well ahead lose the cheapest unit: the tank goes before the bomber', () => {
  const s = tankAndBomber();
  const foes = [unit(s, 'A', 'infantry')]; // attacks at 1: 1/6 expected hits, under half of 4/6
  // weight 1: tank 6 + 3 = 9, bomber 12 + 1 = 13
  assert.deepEqual(autoCasualties(s, s.zones.C.units, one, { side: 'def', foes }), [unit(s, 'C', 'tank').id]);
});

test('an even fight weighs defence: the bomber goes before the tank', () => {
  const s = tankAndBomber();
  const foes = [unit(s, 'A', 'infantry'), unit(s, 'A', 'tank')]; // 1 + 3 = 4/6, the same as the defenders
  // weight 3: tank 6 + 9 = 15, bomber 12 + 3 = 15; a tie goes to the weaker defender
  assert.deepEqual(autoCasualties(s, s.zones.C.units, one, { side: 'def', foes }), [unit(s, 'C', 'bomber').id]);
});

test('defenders behind keep their firepower: the bomber goes before the tank', () => {
  const s = tankAndBomber();
  const foes = s.zones.A.units.filter((u) => u.type === 'tank'); // 9/6 expected hits, more than the defenders' 4/6
  // weight 6: tank 6 + 18 = 24, bomber 12 + 6 = 18
  assert.deepEqual(autoCasualties(s, s.zones.C.units, one, { side: 'def', foes }), [unit(s, 'C', 'bomber').id]);
});

test('a carrier counts the planes it carries: a damaged battleship goes before it', () => {
  const s = game([['s2', 'uk', { battleship: 1, carrier: 1, fighter: 1 }], ['s1', 'germany', { submarine: 1 }]]);
  const bb = unit(s, 's2', 'battleship'), cv = unit(s, 's2', 'carrier'), ftr = unit(s, 's2', 'fighter');
  bb.dmg = 1; cv.dmg = 1; // no free hits left
  assert.equal(ftr.on, cv.id, 'the fighter is aboard');
  // Defenders 4 + 2 + 4 = 10/6 against a sub's 2/6: well ahead, weight 1.
  // A sub hit can't take the fighter. Battleship 20 + 4 = 24; carrier 16 + 2 + its fighter's 10 = 28.
  const foes = [unit(s, 's1', 'submarine')];
  assert.deepEqual(autoCasualties(s, s.zones.s2.units, [{ kind: 'noAir', n: 1 }], { side: 'def', foes }), [bb.id]);
});

test('a two-hit ship still takes the free hit first when the defenders are behind', () => {
  const s = game([['s2', 'uk', { battleship: 1, submarine: 1 }], ['s1', 'germany', { battleship: 3 }]]);
  const foes = s.zones.s1.units; // 12/6 against 5/6
  assert.deepEqual(autoCasualties(s, s.zones.s2.units, one, { side: 'def', foes }), [unit(s, 's2', 'battleship').id]);
});

test('scrambled fighters join a sea battle they make even', () => {
  let s = toCombat(game([['s1', 'uk', { destroyer: 1 }], ['I', 'uk', { fighter: 2 }], ['s2', 'germany', { cruiser: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's2'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  // 2 + 4 + 4 = 10/6 against a cruiser's 3/6
  assert.equal(count(s, 's1', 'fighter', 'uk'), 2);
  assert.equal(count(s, 'I', 'fighter', 'uk'), 0);
});

test('fighters stay home rather than scramble into a lost sea battle', () => {
  let s = toCombat(game([['s1', 'uk', { destroyer: 1 }], ['I', 'uk', { fighter: 1 }], ['s2', 'germany', { battleship: 2, cruiser: 2 }]]));
  s = act(s, { type: 'move', units: ids(s, 's2'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  // even with the fighter, 2 + 4 = 6/6 against 4 + 4 + 3 + 3 = 14/6
  assert.equal(count(s, 's1', 'fighter', 'uk'), 0);
  assert.equal(count(s, 'I', 'fighter', 'uk'), 1);
});

test('outmatched defending subs dive when no enemy destroyer is there, and survive', () => {
  let s = toCombat(game([['s1', 'uk', { submarine: 1 }], ['s2', 'germany', { cruiser: 2 }]]));
  s = act(s, { type: 'move', units: ids(s, 's2'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [1, 1, 1]); // the cruisers would hit if the sub stayed
  assert.equal(count(s, 's1', 'submarine', 'uk'), 1);
  assert.equal(s.battles.s1.status, 'done');
  assert.equal(s.battles.s1.result, 'attacker');
});

test('defending subs can\'t dive past an enemy destroyer', () => {
  let s = toCombat(game([['s1', 'uk', { submarine: 1 }], ['s2', 'germany', { cruiser: 2, destroyer: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's2'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [1, 6, 6, 6]); // the first attack die hits
  assert.equal(count(s, 's1', 'submarine', 'uk'), 0);
});

test('LHTR: subs submerge only after a round, so outmatched defending subs fight round 1', () => {
  let s = toCombat(game([['s1', 'uk', { submarine: 1 }], ['s2', 'germany', { battleship: 2 }]], { rules: 'lhtr' }));
  s = act(s, { type: 'move', units: ids(s, 's2'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [6, 1, 6]); // the sub's first strike misses; a battleship hits
  assert.equal(count(s, 's1', 'submarine', 'uk'), 0);
});

test('defending subs stay and fire when the defenders are not behind', () => {
  let s = toCombat(game([['s1', 'uk', { submarine: 1, destroyer: 1 }], ['s2', 'germany', { cruiser: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's2'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  // 1 + 2 = 3/6 against 3/6: even, so the sub keeps its surprise strike, which sinks the cruiser
  s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [1]);
  assert.equal(count(s, 's1', 'cruiser', 'germany'), 0);
  assert.equal(count(s, 's1', 'submarine', 'uk'), 1);
});

test('Tournament Rules: a transport counts the land units aboard it, as a carrier counts its planes', () => {
  // Two destroyers attack at 3 each, the submarine defends at 2: well ahead, so weight 1 and a destroyer is worth 12 + 3 = 15.
  const lost = (cargo) => {
    const s = game([['s1', 'germany', { destroyer: 2, transport: 1 }], ['s2', 'uk', { submarine: 1 }]], { rules: 'lhtr' });
    const tt = unit(s, 's1', 'transport'), ships = [...s.zones.s1.units];
    for (const type of cargo) s.zones.s1.units.push({ id: s.nextId++, type, owner: 'germany', spent: 0, dmg: 0, on: tt.id });
    const [id] = autoCasualties(s, ships, one, { side: 'att', foes: s.zones.s2.units });
    return ships.find((u) => u.id === id).type;
  };
  assert.equal(lost([]), 'transport'); // 8
  assert.equal(lost(['tank', 'infantry']), 'destroyer'); // 8 + 5 + 3 = 16
});
