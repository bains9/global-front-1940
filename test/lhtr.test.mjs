// Tournament rules (LHTR): the first cut (docs/superpowers/specs/2026-12-22-lhtr-first-cut-design.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, rngOf, ids, count } from './helpers.mjs';
import { applyAction, atWar, getRules, factoryOutput, victoryStatus, newGame, placeSpots, retreatOptions, startTurnInfo } from '../public/engine/index.js';
import { useMap } from '../public/engine/map.js';
import { LANDS as REAL_LANDS, SEAS as REAL_SEAS, ADJ, CANALS, SETUP } from '../public/engine/board.js';

const act = (s, a, dice) => applyAction(s, a, { rng: rngOf(dice || []) });
const lhtr = (setup = [], options = {}) => game(setup, { rules: 'lhtr', options });
const std = (setup = [], options = {}) => game(setup, { options });
const toCombat = (s) => act(s, { type: 'endPhase' });
const asPower = (s, p, phase = 'combat') => { s.turn = s.order.indexOf(p); s.phase = phase; return s; };
const realBoard = () => useMap({ lands: REAL_LANDS, seas: REAL_SEAS, adj: ADJ, canals: CANALS });

// ---------- Task 1: ruleset, factories, placement, victory, options ----------

test('LHTR: the setup drops mech, tactical bombers and cruisers, and majors become industrial complexes', () => {
  realBoard();
  const s = newGame({ rules: 'lhtr', setup: SETUP });
  const types = new Set(Object.values(s.zones).flatMap((z) => z.units.map((u) => u.type)));
  for (const t of ['mech', 'tactical', 'cruiser']) assert.ok(!types.has(t), `no ${t} on the board`);
  const sizes = new Set(Object.values(s.zones).filter((z) => z.factory).map((z) => z.factory.size));
  assert.deepEqual([...sizes], ['minor']);
  assert.ok(!Object.values(s.zones).some((z) => z.airbase || z.navalbase), 'no bases');
  assert.ok(atWar(s, 'germany', 'usa') && atWar(s, 'japan', 'ussr') && atWar(s, 'italy', 'china'), 'everyone at war');
  assert.equal(s.order[0], 'germany', 'our turn order');
});

test('LHTR: unit prices and stats', () => {
  const R = getRules(lhtr());
  assert.equal(R.units.tank.cost, 5);
  assert.equal(R.units.bomber.cost, 15);
  assert.equal(R.units.battleship.cost, 24);
  assert.deepEqual([R.units.carrier.att, R.units.carrier.def, R.units.carrier.hits ?? 1], [1, 3, 1]);
  assert.deepEqual([R.units.destroyer.cost, R.units.destroyer.att, R.units.destroyer.def], [12, 3, 3]);
  assert.deepEqual([R.units.submarine.cost, R.units.submarine.def], [8, 2]);
  assert.deepEqual([R.units.transport.cost, R.units.transport.def], [8, 1]);
  assert.ok(!R.units.mech && !R.units.tactical && !R.units.cruiser);
  assert.deepEqual(Object.keys(R.facilities), ['minor']);
  assert.equal(R.facilities.minor.cost, 15);
});

test('LHTR: a factory places up to its territory value; one can be built on land worth 1', () => {
  const s = lhtr();
  assert.equal(factoryOutput(s, 'A'), 5, 'Alpha is worth 5');
  assert.equal(factoryOutput(s, 'I'), 4);
  assert.equal(factoryOutput(std(), 'A'), 10, 'standard major factory');
  const t = asPower(lhtr(), 'france', 'place');
  t.turnInfo.heldAtStart = ['C', 'D'];
  assert.ok(placeSpots(t, 'france', 'minor').has('D'), 'Delta is worth 1');
});

test('LHTR: Standard\'s option checkboxes can\'t switch its off rules back on', () => {
  const s = lhtr([], { bonuses: true, scramble: true });
  assert.equal(getRules(s).bonuses, false);
  assert.equal(getRules(s).scramble, false);
  const t = std([], { bonuses: false });
  assert.equal(getRules(t).bonuses, false, 'standard still honours its options');
  assert.equal(getRules(std([], { bonuses: true })).bonuses, true);
});

test('LHTR: units left unplaced are lost, after a warning; Standard refunds them (audit D09)', () => {
  let s = asPower(lhtr(), 'germany', 'place');
  s.powers.germany.unplaced = { infantry: 2 };
  assert.throws(() => act(s, { type: 'endPhase' }), /^Error: UNPLACED:|UNPLACED:/);
  s = act(s, { type: 'endPhase', confirm: true });
  assert.deepEqual(s.powers.germany.unplaced, {});
  assert.ok(s.log.some((l) => /2 Infantry .*lost/.test(l.msg)));
  let t = asPower(std(), 'germany', 'place');
  t.powers.germany.unplaced = { infantry: 2 };
  const pus = t.powers.germany.pus;
  assert.throws(() => act(t, { type: 'endPhase' }), /UNPLACED:.*refunded/);
  t = act(t, { type: 'endPhase', confirm: true });
  assert.deepEqual(t.powers.germany.unplaced, {});
  assert.equal(t.powers.germany.pus, pus + 6 + 7 + 5, 'two infantry refunded, plus income and trade with the Soviet Union (D75)');
});

const endRound = (s) => {
  s.turn = s.order.length - 1; s.phase = 'place';
  return act(s, { type: 'endPhase', confirm: true });
};

test('LHTR: either side wins on victory cities at the end of a round', () => {
  realBoard();
  const vcZones = REAL_LANDS.filter((l) => l.vc).map((l) => l.id);
  assert.equal(vcZones.length, 19);
  const make = () => newGame({ rules: 'lhtr', setup: SETUP });
  let s = make();
  const v = victoryStatus(s);
  assert.deepEqual([v.axisVcs, v.axisVcTarget, v.alliesVcs, v.alliesVcTarget], [5, 13, 14, 17]);
  // Allies take three Axis cities
  const axisHeld = vcZones.filter((id) => ['germany', 'italy', 'japan'].includes(s.zones[id].owner));
  for (const id of axisHeld.slice(0, 3)) s.zones[id].owner = 'uk';
  s = endRound(s);
  assert.equal(s.winner, 'allies');
  // Axis at 13
  s = make();
  const alliedHeld = vcZones.filter((id) => !['germany', 'italy', 'japan'].includes(s.zones[id].owner));
  for (const id of alliedHeld.slice(0, 8)) s.zones[id].owner = 'germany';
  s = endRound(s);
  assert.equal(s.winner, 'axis');
  // World Domination: 13 isn't enough
  s = newGame({ rules: 'lhtr', options: { worldDomination: true }, setup: SETUP });
  assert.equal(victoryStatus(s).axisVcTarget, 19);
  for (const id of alliedHeld.slice(0, 8)) s.zones[id].owner = 'germany';
  s = endRound(s);
  assert.equal(s.winner, null);
  // Standard: capitals still count, cities only for the Axis
  s = newGame({ setup: SETUP });
  assert.equal(victoryStatus(s).alliesVcTarget, null);
});

test('LHTR: a carrier sinks on one hit', () => {
  let s = toCombat(lhtr([['s1', 'germany', { battleship: 1 }], ['s2', 'uk', { carrier: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's1', 'battleship'), to: 's2' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 6]);
  assert.equal(count(s, 's2', 'carrier'), 0);
  assert.equal(s.battles.s2.result, 'attacker');
});

test('LHTR: a friendly neutral is closed too', () => {
  let s = toCombat(lhtr([['B', 'germany', { infantry: 1 }]]));
  s.zones.N.neutral = 'axis';
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'B', 'infantry'), to: 'N' }), /closed in this ruleset/);
  s = act(s, { type: 'endPhase' }); // non-combat, when Standard lets land units in (audit D65)
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'B', 'infantry'), to: 'N' }), /closed in this ruleset/);
  let t = act(toCombat(std([['B', 'germany', { infantry: 1 }]])), { type: 'endPhase' });
  t.zones.N.neutral = 'axis';
  t = act(t, { type: 'move', units: ids(t, 'B', 'infantry'), to: 'N' });
  t = act(t, { type: 'endPhase' });
  assert.equal(t.zones.N.owner, 'germany', 'standard: a friendly neutral joins');
});

// ---------- Task 2: AA, raids, captured AA, bombardment, battleship repair ----------

test('LHTR: AA rolls for fighters and bombers apart, and a bomber die can only kill a bomber', () => {
  let s = toCombat(lhtr([['A', 'germany', { fighter: 1, bomber: 1, infantry: 1 }], ['C', 'france', { aa: 1, infantry: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [6, 1]);
  const aa = s.battles.C.rolls.filter((r) => r.label.startsWith('AA fire'));
  assert.deepEqual(aa.map((r) => [r.label, r.dice.length]), [['AA fire at fighters', 1], ['AA fire at bombers', 1]]);
  assert.equal(count(s, 'C', 'bomber', 'germany'), 0, 'the bomber die hit');
  assert.equal(count(s, 'C', 'fighter', 'germany'), 1, 'the fighter die missed');
});

const raidOn = (make, extra = []) => {
  let s = toCombat(make([['A', 'germany', { bomber: 1 }], ...extra]));
  s.powers.uk.pus = 30;
  s = act(s, { type: 'move', units: ids(s, 'A', 'bomber'), to: 'I', raid: true });
  return act(s, { type: 'endPhase' });
};

test('LHTR: a raid draws AA fire only from an AA gun; each bomber rolls one plain die of PUs', () => {
  let s = raidOn(lhtr);
  s = act(s, { type: 'battle', id: 'raid:I', step: 'fire', target: 'factory' }, [3]);
  assert.ok(!s.battles['raid:I'].rolls.some((r) => r.label === 'Anti-aircraft'), 'no gun, no AA');
  assert.equal(s.powers.uk.pus, 27, 'a 3 costs the UK 3 PUs, no +2');
  let t = raidOn(lhtr, [['I', 'uk', { aa: 1 }]]);
  t = act(t, { type: 'battle', id: 'raid:I', step: 'fire', target: 'factory' }, [1]);
  assert.equal(count(t, 'I', 'bomber', 'germany'), 0, 'the gun shot it down');
  assert.equal(t.powers.uk.pus, 30);
  let u = raidOn(std);
  u = act(u, { type: 'battle', id: 'raid:I', step: 'fire', target: 'factory' }, [6, 3]);
  assert.equal(u.battles['raid:I'].rolls[0].label, 'Anti-aircraft', 'standard factories have their own AA');
});

test('LHTR: a liberated AA gun goes to the liberated owner', () => {
  let s = asPower(lhtr([['C', 'germany', { aa: 1 }], ['D', 'uk', { infantry: 1 }]]), 'uk');
  s.zones.C.owner = 'germany';
  s = act(s, { type: 'move', units: ids(s, 'D', 'infantry'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  assert.equal(s.zones.C.owner, 'france');
  assert.equal(count(s, 'C', 'aa', 'france'), 1);
});

test('LHTR: a captured AA gun can\'t move the turn it is taken', () => {
  let s = toCombat(lhtr([['A', 'germany', { infantry: 1 }], ['C', 'france', { aa: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  assert.equal(count(s, 'C', 'aa', 'germany'), 1);
  assert.throws(() => act(s, { type: 'move', units: ids(s, 'C', 'aa'), to: 'A' }), /captured this turn/);
});

const landing = (make) => {
  let s = toCombat(make([['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1, battleship: 2 }], ['C', 'france', { infantry: 2 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 's1' });
  s = act(s, { type: 'move', units: ids(s, 's1', 'infantry'), to: 'C' });
  return act(s, { type: 'endPhase' });
};

test('LHTR: every battleship bombards, and what it hits never fires back', () => {
  let s = landing(lhtr);
  s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [1, 1, 6]);
  const r1 = s.battles.C.rolls.filter((r) => r.round === 1);
  assert.equal(r1.find((r) => r.label === 'Shore bombardment').dice.length, 2);
  assert.ok(!r1.some((r) => r.label === 'Defence'), 'the bombarded infantry are gone before they fire');
  assert.equal(s.zones.C.owner, 'germany');
  let t = landing(std);
  t = act(t, { type: 'battle', id: 'C', step: 'fire' }, [1, 6, 6, 6]);
  assert.equal(t.battles.C.rolls.find((r) => r.label === 'Shore bombardment').dice.length, 1, 'standard: one ship per landed unit');
  assert.ok(t.battles.C.rolls.some((r) => r.label === 'Defence' && r.round === 1), 'standard: bombarded units fire back');
});

const bbDuel = (make) => {
  let s = toCombat(make([['s1', 'germany', { battleship: 1 }], ['s2', 'uk', { destroyer: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's1', 'battleship'), to: 's2' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [6, 1]);
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [1, 6]);
  assert.equal(s.battles.s2.result, 'attacker');
  return s.zones.s2.units.find((u) => u.type === 'battleship');
};

test('LHTR: a battleship is repaired as soon as its battle ends', () => {
  assert.ok(!bbDuel(lhtr).dmg, 'repaired');
  assert.equal(bbDuel(std).dmg, 1, 'standard: repaired later, at a naval base');
});

// ---------- Task 3: submarines and sea hostility ----------

const seaFight = (make, att, def, dice) => {
  let s = toCombat(make([['s1', 'germany', att], ['s2', 'uk', def]]));
  s = act(s, { type: 'move', units: ids(s, 's1'), to: 's2' });
  s = act(s, { type: 'endPhase' });
  return dice ? act(s, { type: 'battle', id: 's2', step: 'fire' }, dice) : s;
};

test('LHTR: subs strike first even against a destroyer, whose side then fires back', () => {
  const s = seaFight(lhtr, { submarine: 1 }, { destroyer: 1 }, [1, 1]);
  const r1 = s.battles.s2.rolls.filter((r) => r.round === 1);
  assert.equal(r1[0].label, 'Submarine first strike');
  assert.ok(r1.some((r) => r.label === 'Defence'), 'the destroyer, already hit, still fires');
  assert.equal(count(s, 's2', 'destroyer'), 0);
  assert.equal(count(s, 's2', 'submarine'), 0);
  const t = seaFight(std, { submarine: 1 }, { destroyer: 1 }, [6, 6]);
  assert.ok(!t.battles.s2.rolls.some((r) => /Submarine/.test(r.label)), 'standard: a destroyer cancels the first strike');
});

test('LHTR: without a destroyer, a sub\'s victims are gone before they fire', () => {
  const s = seaFight(lhtr, { submarine: 1 }, { carrier: 1 }, [1]);
  assert.ok(!s.battles.s2.rolls.some((r) => r.label === 'Defence'));
  assert.equal(s.battles.s2.result, 'attacker');
});

test('LHTR: planes hit subs without a destroyer', () => {
  const fight = (make) => {
    let s = toCombat(make([['A', 'germany', { fighter: 1 }], ['s1', 'uk', { submarine: 1 }]]));
    s = act(s, { type: 'move', units: ids(s, 'A', 'fighter'), to: 's1' });
    s = act(s, { type: 'endPhase' });
    return act(s, { type: 'battle', id: 's1', step: 'fire' }, [1, 6]);
  };
  assert.equal(fight(lhtr).battles.s1.result, 'attacker');
  assert.equal(fight(std).battles.s1.result, 'stalemate');
});

test('LHTR: subs submerge only after a round, and the attacker picks which', () => {
  let s = seaFight(lhtr, { submarine: 2 }, { battleship: 1 });
  assert.throws(() => act(s, { type: 'battle', id: 's2', step: 'submerge' }), /after a round/);
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [6, 6, 6]);
  const [sub1, sub2] = ids(s, 's2', 'submarine', 'germany');
  s = act(s, { type: 'battle', id: 's2', step: 'submerge', ids: [sub1] });
  const units = s.zones.s2.units;
  assert.ok(units.find((u) => u.id === sub1).submerged);
  assert.ok(!units.find((u) => u.id === sub2).submerged);
  assert.equal(s.battles.s2.status, 'decide', 'the other sub fights on');
});

test('LHTR: a lone enemy transport stops ships and bars loading', () => {
  let s = toCombat(lhtr([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { transport: 1 }]]));
  assert.throws(() => act(s, { type: 'move', units: ids(s, 's1', 'destroyer'), to: 's3' }), /can't reach/);
  let t = toCombat(std([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { transport: 1 }]]));
  t = act(t, { type: 'move', units: ids(t, 's1', 'destroyer'), to: 's3' });
  assert.equal(count(t, 's3', 'destroyer'), 1, 'standard: a transport doesn\'t block');
  const u = asPower(lhtr([['A', 'germany', { infantry: 1 }], ['s1', 'germany', { transport: 1 }], ['s1', 'uk', { transport: 1 }]]), 'germany', 'noncombat');
  assert.throws(() => act(u, { type: 'move', units: ids(u, 'A', 'infantry'), to: 's1' }), /Enemy ships/);
});

test('LHTR: in non-combat a sub slips past enemy ships, but not a destroyer, and can\'t stop among them', () => {
  const s = asPower(lhtr([['s1', 'germany', { submarine: 1 }], ['s2', 'uk', { transport: 1 }]]), 'germany', 'noncombat');
  const moved = act(s, { type: 'move', units: ids(s, 's1', 'submarine'), to: 's3' });
  assert.equal(count(moved, 's3', 'submarine'), 1);
  assert.throws(() => act(s, { type: 'move', units: ids(s, 's1', 'submarine'), to: 's2' }), /can't reach/);
  const t = asPower(lhtr([['s1', 'germany', { submarine: 1 }], ['s2', 'uk', { destroyer: 1 }]]), 'germany', 'noncombat');
  assert.throws(() => act(t, { type: 'move', units: ids(t, 's1', 'submarine'), to: 's3' }), /can't reach/);
});

const amphWithPlane = (make) => {
  let s = toCombat(make([['A', 'germany', { infantry: 1, fighter: 1 }], ['s1', 'germany', { transport: 1 }], ['C', 'france', { infantry: 3 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 's1' });
  s = act(s, { type: 'move', units: ids(s, 's1', 'infantry'), to: 'C' });
  s = act(s, { type: 'move', units: ids(s, 'A', 'fighter'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  return act(s, { type: 'battle', id: 'C', step: 'fire' }, [6, 6, 6, 6, 6]);
};

test('LHTR: planes can pull out of an amphibious land battle while the landing fights on', () => {
  let s = amphWithPlane(lhtr);
  s = act(s, { type: 'battle', id: 'C', step: 'retreat', air: true });
  assert.ok(s.zones.C.units.find((u) => u.type === 'fighter').retreated);
  assert.equal(s.battles.C.status, 'decide');
});

test('LHTR: ships that fought where they lay can retreat to any sea beside them, but not through a closed canal', () => {
  realBoard();
  const s = asPower(newGame({ rules: 'lhtr', setup: SETUP }), 'italy', 'battle');
  for (const id of Object.keys(s.zones).filter((z) => z.startsWith('sz'))) s.zones[id].units = [];
  s.zones.sz98.units = [{ id: 901, type: 'destroyer', owner: 'italy', spent: 0, dmg: 0 }, { id: 902, type: 'destroyer', owner: 'uk', spent: 0, dmg: 0 }];
  const options = () => { s.turnInfo = startTurnInfo(s); return retreatOptions(s, { id: 'b1', kind: 'sea', zone: 'sz98', attacker: 'italy', status: 'decide' }); };
  assert.ok(options().includes('sz96'), 'open water beside them');
  assert.ok(!options().includes('sz81'), 'the UK holds Suez');
  s.zones.egypt.owner = s.zones['trans-jordan'].owner = 'italy';
  assert.ok(options().includes('sz81'), 'Italy holds Suez');
});
