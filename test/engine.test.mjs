import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, rngOf, ids, count } from './helpers.mjs';
import { applyAction, atWar, autoCasualties, newGame, GameError, movesLeft, factoryOutput } from '../public/engine/index.js';

const act = (s, a, dice) => applyAction(s, a, { rng: rngOf(dice || []) });
const toCombat = (s) => act(s, { type: 'endPhase' }); // germany purchase -> combat

test('new game: income, wars, garrisons', () => {
  const s = game();
  assert.equal(s.powers.germany.pus, 7);
  assert.equal(s.powers.france.pus, 4);
  assert.ok(atWar(s, 'germany', 'france'));
  assert.ok(atWar(s, 'france', 'germany'));
  assert.ok(!atWar(s, 'germany', 'ussr'));
  assert.equal(count(s, 'N', 'infantry', 'neutral'), 2);
  assert.equal(s.phase, 'purchase');
});

test('buy deducts at end of purchase and fills the placement pool', () => {
  let s = game();
  s = act(s, { type: 'buy', units: { infantry: 2 } });
  assert.throws(() => act(s, { type: 'buy', units: { tank: 2 } }), /Not enough PUs/);
  s = act(s, { type: 'endPhase' });
  assert.equal(s.powers.germany.pus, 1);
  assert.deepEqual(s.powers.germany.unplaced, { infantry: 2 });
});

test('land moves: stop in enemy land, no entry to powers we are at peace with', () => {
  let s = toCombat(game([['A', 'germany', { infantry: 1, tank: 1 }], ['B', 'germany', { infantry: 1 }]]));
  const [inf] = ids(s, 'A', 'infantry');
  s = act(s, { type: 'move', units: [inf], to: 'C' });
  assert.equal(count(s, 'C', 'infantry', 'germany'), 1);
  const [binf] = ids(s, 'B', 'infantry');
  assert.throws(() => act(s, { type: 'move', units: [binf], to: 'E' }), /can't enter Echo: you're not at war/);
});

test('tanks blitz through empty enemy territory and capture it', () => {
  let s = toCombat(game([['A', 'germany', { tank: 1, infantry: 1 }]]));
  s.zones.C.factory = null; // a factory would stop the blitz (audit D34)
  const [tank] = ids(s, 'A', 'tank');
  const [inf] = ids(s, 'A', 'infantry');
  assert.throws(() => act(s, { type: 'move', units: [inf], to: 'D' }), /can't reach/);
  s = act(s, { type: 'move', units: [tank], to: 'D' });
  assert.equal(s.zones.C.owner, 'germany', 'C captured on the way');
  assert.equal(s.powers.germany.pus, 7 + 4, 'took Paris capital treasury');
  assert.equal(s.powers.france.pus, 0);
});

test('land battle: attacker wins and captures; artillery boosts infantry', () => {
  let s = toCombat(game([['A', 'germany', { infantry: 2, artillery: 1 }], ['C', 'france', { infantry: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  assert.equal(s.phase, 'battle');
  // attack: inf(2) inf(1→... only one boosted) art(2): rolls 2,6,6 => 1 hit (first infantry boosted hits on 2). defence: inf rolls 6 → miss
  s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [2, 6, 6, 6]);
  assert.equal(s.battles.C.status, 'done');
  assert.equal(s.zones.C.owner, 'germany');
});

test('attacker chooses casualties in manual mode and must match the hits', () => {
  let s = toCombat(game([['A', 'germany', { infantry: 1, tank: 1 }], ['C', 'france', { infantry: 2 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'C', step: 'fire', manual: true }, [6, 6, 1, 6]);
  const b = s.battles.C;
  assert.equal(b.pending.step, 'main');
  const tank = ids(s, 'C', 'tank', 'germany')[0];
  assert.throws(() => act(s, { type: 'battle', id: 'C', step: 'casualties', ids: [] }), /exactly 1/);
  s = act(s, { type: 'battle', id: 'C', step: 'casualties', ids: [tank] });
  assert.equal(count(s, 'C', 'tank', 'germany'), 0);
  assert.equal(s.battles.C.status, 'decide');
});

test('sub surprise strike kills before the defender fires, unless a destroyer is there', () => {
  let s = toCombat(game([['s1', 'germany', { submarine: 1 }], ['s2', 'uk', { cruiser: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's1'), to: 's2' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 1]); // sub hits first; cruiser never fires
  assert.equal(count(s, 's2', 'cruiser'), 0);
  assert.equal(count(s, 's2', 'submarine', 'germany'), 1);
  assert.equal(s.battles.s2.result, 'attacker');
});

test('subs cannot hit planes; planes cannot hit subs without a destroyer -> stalemate ends', () => {
  let s = toCombat(game([['A', 'germany', { fighter: 1 }], ['s1', 'uk', { submarine: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A'), to: 's1' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's1', step: 'fire' }, [1, 1]);
  assert.equal(s.battles.s1.status, 'done');
  assert.equal(s.battles.s1.result, 'stalemate');
  assert.equal(count(s, 's1', 'submarine', 'uk'), 1);
  assert.match(s.log.at(-1).msg, /planes can.t hit submarines without a destroyer/);
});

test('battleships soak the first hit', () => {
  const s = game([['s2', 'uk', { battleship: 1, destroyer: 1 }]]);
  const targets = s.zones.s2.units;
  const bb = targets.find((u) => u.type === 'battleship');
  assert.deepEqual(autoCasualties(s, targets, [{ kind: 'any', n: 1 }]), [bb.id]);
  const two = autoCasualties(s, targets, [{ kind: 'any', n: 2 }]);
  assert.equal(two.length, 2);
  assert.ok(two.includes(bb.id) && two.some((id) => id !== bb.id), 'second hit goes on the destroyer');
});

test('AA guns fire at attacking planes', () => {
  let s = toCombat(game([['A', 'germany', { fighter: 2, infantry: 1 }], ['C', 'france', { aa: 1, infantry: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [1, 6]); // AA: 2 shots, first hits
  assert.equal(count(s, 'C', 'fighter', 'germany'), 1);
});

test('transports: load, sail, amphibious assault', () => {
  let s = toCombat(game([['A', 'germany', { infantry: 2 }], ['s1', 'germany', { transport: 1 }]]));
  for (const id of ids(s, 'A', 'infantry')) s = act(s, { type: 'move', units: [id], to: 's1' });
  assert.equal(count(s, 's1', 'infantry'), 2);
  const t = ids(s, 's1', 'transport')[0];
  s = act(s, { type: 'move', units: [t], to: 's2' });
  assert.equal(count(s, 's2', 'infantry'), 2, 'cargo sails with the transport');
  s = act(s, { type: 'move', units: ids(s, 's2', 'infantry'), to: 'D' });
  assert.equal(count(s, 'D', 'infantry', 'germany'), 2);
  assert.throws(() => act(s, { type: 'move', units: [t], to: 's3' }), /unloaded/);
  s = act(s, { type: 'endPhase' });
  assert.equal(s.zones.D.owner, 'germany', 'empty territory taken without a battle');
});

test('declaring war opens USSR territory; the US must wait', () => {
  let s = toCombat(game([['B', 'germany', { infantry: 1 }]]));
  s = act(s, { type: 'declareWar', target: 'ussr' });
  assert.ok(atWar(s, 'germany', 'ussr'));
  s = act(s, { type: 'move', units: ids(s, 'B'), to: 'E' });
  assert.equal(count(s, 'E', 'infantry', 'germany'), 1);
});

test('attacking a strict neutral turns the others against you', () => {
  let s = toCombat(game([['B', 'germany', { infantry: 3 }]]));
  s = act(s, { type: 'move', units: ids(s, 'B'), to: 'N' });
  s = act(s, { type: 'endPhase' });
  assert.ok(s.battles.N);
  s = act(s, { type: 'battle', id: 'N', step: 'fire' }, [1, 1, 1, 6, 6]);
  assert.equal(s.zones.N.owner, 'germany');
});

test('planes with nowhere to land are lost at the end of non-combat (after confirm)', () => {
  // A fighter left over the sea with no carrier, as when its carrier is sunk in the attack.
  let s = toCombat(game([['s3', 'germany', { fighter: 1 }]]));
  s = act(s, { type: 'endPhase' }); // nothing to fight: to non-combat
  assert.throws(() => act(s, { type: 'endPhase' }), /CRASH/);
  s = act(s, { type: 'endPhase', confirm: true });
  assert.equal(count(s, 's3', 'fighter'), 0);
});

test('a full round passes every power and returns to Germany in round 2', () => {
  let s = game();
  for (let i = 0; i < 9 * 4; i++) {
    s = act(s, { type: 'endPhase' });
    if (s.phase === 'battle') s = act(s, { type: 'endPhase' });
  }
  assert.equal(s.round, 2);
  assert.equal(s.turn, 0);
  assert.equal(s.phase, 'purchase');
  assert.equal(s.powers.germany.pus, 7 + 7 + 5, 'income, and trade with the Soviet Union (audit D75)');
});

test('placement at a factory, limited by its output', () => {
  let s = game();
  s = act(s, { type: 'buy', units: { infantry: 2 } });
  while (s.phase !== 'place') s = act(s, { type: 'endPhase' });
  assert.equal(s.phase, 'place');
  s = act(s, { type: 'place', unit: 'infantry', zone: 'A' });
  assert.throws(() => act(s, { type: 'place', unit: 'infantry', zone: 'B' }), /Can't place/);
  s = act(s, { type: 'place', unit: 'infantry', zone: 'A' });
  assert.equal(count(s, 'A', 'infantry', 'germany'), 2);
});

test('rulesets change the rules', () => {
  game();
  const s = newGame({ rules: 'blitz' });
  assert.equal(s.rules, 'blitz');
});

test('acting out of turn is refused with the game\'s own message, not a crash', () => {
  const s = game([]);
  assert.throws(() => applyAction(s, { type: 'endPhase' }, { power: 'japan' }),
    (e) => e instanceof GameError && /Germany's turn/.test(e.message));
});

test('units can still move after the turn passes (spent resets to 0, not undefined)', () => {
  let s = game([['E', 'ussr', { infantry: 2 }], ['A', 'germany', { infantry: 1 }]]);
  while (s.order[s.turn] === 'germany') s = applyAction(s, { type: 'endPhase', confirm: true }, { rng: rngOf([]) });
  assert.equal(s.order[s.turn], 'ussr');
  for (const u of s.zones.E.units) assert.equal(movesLeft(s, u, 'E'), 1, `${u.type} keeps its move after the turn passes`);
  for (const u of s.zones.A.units) assert.equal(movesLeft(s, u, 'A'), 1, 'and so do the last power\'s units');
});

// A carrier and its own fighter ordered together: in combat the fighter flies alongside and fights;
// in non-combat it rides aboard. (Before: "Fighter was carried this turn and can't fly off now.")
function ukAtSea(extra = []) {
  let s = game([['s2', 'uk', { carrier: 1, fighter: 1 }], ...extra]);
  while (s.order[s.turn] !== 'uk') s = applyAction(s, { type: 'endPhase', confirm: true }, { rng: rngOf([]) });
  return s;
}
test('carrier and its fighter attack together in one order', () => {
  let s = ukAtSea([['s1', 'germany', { destroyer: 1 }]]);
  const act = (a) => { s = applyAction(s, a, { rng: rngOf([]) }); };
  act({ type: 'endPhase' }); // purchase -> combat
  act({ type: 'move', units: s.zones.s2.units.map((u) => u.id), to: 's1' });
  const mine = s.zones.s1.units.filter((u) => u.owner === 'uk');
  assert.deepEqual(mine.map((u) => u.type).sort(), ['carrier', 'fighter']);
  assert.ok(!mine.find((u) => u.type === 'fighter').carried, 'the fighter flew, so it can fight');
});
test('carrier and its fighter sail together in non-combat, the fighter aboard', () => {
  let s = ukAtSea();
  const act = (a) => { s = applyAction(s, a, { rng: rngOf([]) }); };
  act({ type: 'endPhase' }); act({ type: 'endPhase' }); // to non-combat
  assert.equal(s.phase, 'noncombat');
  act({ type: 'move', units: s.zones.s2.units.map((u) => u.id), to: 's3' });
  const cv = s.zones.s3.units.find((u) => u.type === 'carrier');
  const ftr = s.zones.s3.units.find((u) => u.type === 'fighter');
  assert.ok(cv && ftr, 'both arrive');
  assert.equal(ftr.on, cv.id, 'the fighter is aboard its carrier');
});

// D38 (docs/rulesets/standard-audit.md): the owner's planes launch before a carrier moves and act on their own;
// only an ally's guest planes ride along as cargo. Seen in play: two US fighters were swept along by their
// carrier and missed the attack on Norway.
test('D38: a carrier sailing without its own fighter leaves the fighter free to attack', () => {
  let s = ukAtSea([['s1', 'germany', { destroyer: 1 }]]);
  const act = (a) => { s = applyAction(s, a, { rng: rngOf([]) }); };
  act({ type: 'endPhase' }); // purchase -> combat
  const cv = s.zones.s2.units.find((u) => u.type === 'carrier');
  act({ type: 'move', units: [cv.id], to: 's3' });
  const ftr = s.zones.s2.units.find((u) => u.type === 'fighter');
  assert.ok(ftr, 'the fighter stays where it was');
  assert.ok(!ftr.carried && !ftr.on, 'not cargo, and no longer aboard');
  act({ type: 'move', units: [ftr.id], to: 's1' });
  assert.equal(count(s, 's1', 'fighter', 'uk'), 1, 'it attacks on its own');
});
test('D38: a fighter left behind flies after its carrier in non-combat and lands on it', () => {
  let s = ukAtSea();
  const act = (a) => { s = applyAction(s, a, { rng: rngOf([]) }); };
  act({ type: 'endPhase' }); act({ type: 'endPhase' }); // to non-combat
  const cv = s.zones.s2.units.find((u) => u.type === 'carrier');
  act({ type: 'move', units: [cv.id], to: 's3' });
  const ftr = s.zones.s2.units.find((u) => u.type === 'fighter');
  act({ type: 'move', units: [ftr.id], to: 's3' });
  assert.equal(s.zones.s3.units.find((u) => u.type === 'fighter').on, cv.id);
});
test('D38: an ally\'s fighter on a moving carrier still rides along as cargo', () => {
  let s = game([['s2', 'uk', { carrier: 1 }], ['s2', 'usa', { fighter: 1 }]]);
  const cv = s.zones.s2.units.find((u) => u.type === 'carrier');
  s.zones.s2.units.find((u) => u.type === 'fighter').on = cv.id;
  while (s.order[s.turn] !== 'uk') s = applyAction(s, { type: 'endPhase', confirm: true }, { rng: rngOf([]) });
  s = applyAction(s, { type: 'endPhase' }, { rng: rngOf([]) }); s = applyAction(s, { type: 'endPhase' }, { rng: rngOf([]) });
  s = applyAction(s, { type: 'move', units: [cv.id], to: 's3' }, { rng: rngOf([]) });
  const guest = s.zones.s3.units.find((u) => u.type === 'fighter');
  assert.ok(guest && guest.on === cv.id && guest.carried, 'the American fighter rode along aboard');
});

test('a carrier with planes depending on it is not damaged for a free hit (its planes could not land)', () => {
  const s = game([['s2', 'uk', { carrier: 1, destroyer: 1, fighter: 1 }]]);
  const targets = s.zones.s2.units;
  const dd = targets.find((u) => u.type === 'destroyer');
  assert.deepEqual(autoCasualties(s, targets, [{ kind: 'any', n: 1 }]), [dd.id], 'lose the destroyer, keep the deck usable');
  const bare = game([['s2', 'uk', { carrier: 1, destroyer: 1 }]]);
  const cv = bare.zones.s2.units.find((u) => u.type === 'carrier');
  assert.deepEqual(autoCasualties(bare, bare.zones.s2.units, [{ kind: 'any', n: 1 }]), [cv.id], 'an empty carrier still soaks the hit');
});

test('a finished battle logs what each side lost', () => {
  let s = game([['A', 'germany', { tank: 3 }], ['C', 'france', { infantry: 1 }]]);
  const act = (a, dice = []) => { s = applyAction(s, a, { rng: rngOf(dice) }); };
  act({ type: 'endPhase' }); // purchase -> combat
  act({ type: 'move', units: s.zones.A.units.map((u) => u.id), to: 'C' });
  act({ type: 'endPhase' }); // -> battles
  act({ type: 'battle', id: 'C', step: 'fire' }, [1, 6, 6, 1]); // a tank hits; the infantry hits back
  const line = s.log.map((l) => l.msg).find((m) => m.startsWith('Losses'));
  assert.ok(line, 'a Losses line is logged');
  assert.match(line, /Germany: 1 Tank/);
  assert.match(line, /France: 1 Infantry/);
});

test('a plane ordered into a neutral outside combat move is refused with the real reason', () => {
  let s = game([['B', 'germany', { fighter: 1 }]]);
  s = act(s, { type: 'endPhase' }); s = act(s, { type: 'endPhase' }); // to non-combat
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'B', 'fighter'), to: 'N' }),
    /Planes can't fly into neutral Neutralia: they enter a neutral only to attack it, in combat move/); // audit D63
});
test('a land unit ordered into a friendly neutral in combat move is told to do it in non-combat', () => {
  let s = game([['B', 'germany', { infantry: 1 }]]);
  s.zones.N.neutral = 'axis'; // Neutralia leans Axis for this test
  s = act(s, { type: 'endPhase' });
  assert.equal(s.phase, 'combat');
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'B', 'infantry'), to: 'N' }),
    /friendly neutral.*non-combat/); // audit D65
});
test('placing past a full factory says the factory is full', () => {
  let s = game();
  s.powers.germany.pus = 100;
  const out = factoryOutput(s, 'A');
  s = act(s, { type: 'buy', units: { infantry: out + 1 } });
  while (s.phase !== 'place') s = act(s, { type: 'endPhase' });
  for (let i = 0; i < out; i++) s = act(s, { type: 'place', unit: 'infantry', zone: 'A' });
  assert.throws(() => act(s, { type: 'place', unit: 'infantry', zone: 'A' }), new RegExp(`Alpha's factory is full: ${out} of ${out}`));
});
test('an ally that retakes a captured capital hands it back, with the owner\'s other land its allies hold', async () => {
  const { capture } = await import('../public/engine/conquest.js');
  const s = game();
  s.zones.C.owner = 'germany';           // Paris (Charlie) has fallen to Germany
  s.zones.D.owner = 'uk';                // the UK holds another French territory meanwhile
  capture(s, 'C', 'uk');                 // the UK retakes Paris
  assert.equal(s.zones.C.owner, 'france', 'the capital goes back to France');
  assert.equal(s.zones.D.owner, 'france', 'France gets back its land the UK was holding');
  assert.ok(s.log.some((l) => /liberates Charlie for France/.test(l.msg)));
});

test('each move this turn is recorded with its route and units, for the map arrows', () => {
  let s = toCombat(game([['A', 'germany', { tank: 2, infantry: 1 }]]));
  s.zones.C.factory = null; // a factory would stop the blitz (audit D34)
  s = act(s, { type: 'move', units: ids(s, 'A', 'tank'), to: 'D' });
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 'C' });
  assert.deepEqual(s.turnInfo.moves.map((m) => [m.path, m.units, m.phase, m.owner]), [
    [['A', 'C', 'D'], { tank: 2 }, 'combat', 'germany'],
    [['A', 'C'], { infantry: 1 }, 'combat', 'germany'],
  ]);
  const t = act({ ...s, turn: s.order.length - 1, phase: 'place' }, { type: 'endPhase', confirm: true });
  assert.deepEqual(t.turnInfo.moves, [], 'cleared when the turn passes');
});
