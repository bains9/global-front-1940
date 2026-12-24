// Bloodbath (BBR) ruleset: the first cut (docs/rulesets/bloodbath.md, N1-N3, N9, N27-N29, N33, N41, N42, N54, N55).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, rngOf, ids, count, LANDS, SEAS } from './helpers.mjs';
import { applyAction, atWar, setWar, activePower, powerName, maxMove, newGame, bonusStatus } from '../public/engine/index.js';
import { useMap } from '../public/engine/map.js';
import { LANDS as REAL_LANDS, SEAS as REAL_SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { upgradeState } from '../public/engine/upgrade.js';

const act = (s, a, dice) => applyAction(s, a, { rng: rngOf(dice || []) });
const bbr = (setup = []) => game(setup, { rules: 'bloodbath' });
const std = (setup = []) => game(setup);
const toCombat = (s) => act(s, { type: 'endPhase' });
const endTurn = (s) => {
  const t = s.turn;
  while (s.turn === t) s = act(s, { type: 'endPhase', confirm: true });
  return s;
};
const asPower = (s, p, phase = 'combat') => { s.turn = s.order.indexOf(p); s.phase = phase; return s; };

test('BBR: its own turn order, starting treasuries and the Commonwealth name', () => {
  let s = bbr();
  assert.deepEqual(s.order, ['germany', 'japan', 'usa', 'uk', 'china', 'italy', 'anzac', 'france', 'ussr']);
  assert.equal(activePower(s), 'germany');
  s = endTurn(s);
  assert.equal(activePower(s), 'japan');
  assert.equal(s.powers.usa.pus, 52);
  assert.equal(s.powers.ussr.pus, 37);
  assert.equal(powerName('anzac', s), 'Commonwealth');
  assert.equal(powerName('anzac', std()), 'ANZAC');
  assert.equal(activePower(endTurn(std())), 'ussr', 'standard order unchanged');
});

test('BBR: war on the UK brings in the Commonwealth but not France', () => {
  let s = asPower(bbr(), 'japan');
  s = act(s, { type: 'declareWar', target: 'uk' });
  assert.ok(atWar(s, 'japan', 'uk'));
  assert.ok(atWar(s, 'japan', 'anzac'));
  assert.ok(!atWar(s, 'japan', 'france'));
  let t = asPower(std(), 'japan');
  t = act(t, { type: 'declareWar', target: 'uk' });
  assert.ok(atWar(t, 'japan', 'anzac') && !atWar(t, 'japan', 'france'), 'standard links the UK and ANZAC only, as BBR does (audit D15)');
});

test('BBR: cavalry blitzes; factories stop a blitz', () => {
  let s = toCombat(bbr([['A', 'germany', { cavalry: 1, tank: 1 }]]));
  const [tank] = ids(s, 'A', 'tank');
  assert.throws(() => act(s, { type: 'move', units: [tank], to: 'D' }), /can't reach/, 'Paris has a factory: the blitz stops there');
  s.zones.C.factory = null;
  const [cav] = ids(s, 'A', 'cavalry');
  s = act(s, { type: 'move', units: [cav], to: 'D' });
  assert.equal(s.zones.C.owner, 'germany');
  assert.equal(count(s, 'D', 'cavalry', 'germany'), 1);
});

test('BBR: mech blitzes only paired one to one with a tank', () => {
  let s = toCombat(bbr([['A', 'germany', { mech: 2, tank: 1 }]]));
  s.zones.C.factory = null;
  const [m1, m2] = ids(s, 'A', 'mech');
  const [tank] = ids(s, 'A', 'tank');
  // mechs listed first so they move before the tank has turned the route friendly
  assert.throws(() => act(s, { type: 'move', units: [m1, m2, tank], to: 'D' }), /can't reach/);
  s = act(s, { type: 'move', units: [m1, tank], to: 'D' });
  assert.equal(count(s, 'D', 'mech', 'germany'), 1);
  const t = toCombat(std([['A', 'germany', { mech: 2, tank: 1 }]]));
  t.zones.C.factory = null;
  assert.throws(() => act(t, { type: 'move', units: [...ids(t, 'A', 'mech'), ...ids(t, 'A', 'tank')], to: 'D' }), /can't reach/, 'the standard rule too (audit D33)');
});

test('BBR: a base works only with no damage', () => {
  const s = bbr([['A', 'germany', { fighter: 1 }]]);
  const t = std([['A', 'germany', { fighter: 1 }]]);
  s.zones.A.airbase.dmg = 1; t.zones.A.airbase.dmg = 1;
  assert.equal(maxMove(s, s.zones.A.units[0], 'A'), 4);
  assert.equal(maxMove(t, t.zones.A.units[0], 'A'), 5);
});

test('BBR: a lone AA gun is captured, not destroyed', () => {
  let s = toCombat(bbr([['A', 'germany', { infantry: 1 }], ['C', 'france', { aa: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A', 'infantry'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  assert.equal(s.phase, 'noncombat', 'no battle (audit D58)');
  assert.equal(s.zones.C.owner, 'germany');
  assert.equal(count(s, 'C', 'aa', 'germany'), 1);
});

test('BBR: strategic bombers roll two dice at 2 and fight one round only', () => {
  let s = toCombat(bbr([['A', 'germany', { bomber: 1, infantry: 1 }], ['C', 'france', { infantry: 3 }]]));
  s = act(s, { type: 'move', units: ids(s, 'A'), to: 'C' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [6, 6, 6, 6, 6, 6]);
  const att = s.battles.C.rolls.find((r) => r.side === 'att' && r.round === 1);
  assert.deepEqual(att.dice.filter((d) => d.type === 'bomber').map((d) => d.v), [2, 2]);
  assert.equal(s.battles.C.status, 'decide');
  const bomber = s.zones.C.units.find((u) => u.type === 'bomber');
  assert.ok(bomber.retreated, 'the bomber leaves the battle after round 1');
  s = act(s, { type: 'battle', id: 'C', step: 'fire' }, [6, 6, 6, 6]);
  const r2 = s.battles.C.rolls.find((r) => r.side === 'att' && r.round === 2);
  assert.equal(r2.dice.length, 1);
});

test('BBR: paired transports defend; a battleship lifts a cruiser to 4', () => {
  let s = toCombat(bbr([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { transport: 2, battleship: 1, cruiser: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's1', 'destroyer'), to: 's2' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [6, 6, 6, 6, 6]);
  const def = s.battles.s2.rolls.find((r) => r.side === 'def');
  assert.deepEqual(def.dice.map((d) => `${d.type}:${d.v}`).sort(), ['battleship:4', 'cruiser:4', 'transport:1']);
});

test('BBR: only a single lone transport is sunk without dice', () => {
  let s = toCombat(bbr([['s1', 'germany', { destroyer: 1 }], ['s2', 'uk', { transport: 1 }]]));
  s = act(s, { type: 'move', units: ids(s, 's1', 'destroyer'), to: 's2' });
  s = act(s, { type: 'endPhase' });
  s = act(s, { type: 'battle', id: 's2', step: 'fire' }, [6, 6]);
  assert.equal(s.battles.s2.result, 'attacker');
  assert.equal(count(s, 's2', 'transport'), 0);
});

test('BBR: bombing damage caps follow the bomber type', () => {
  const run = (make) => {
    let s = toCombat(make([['A', 'germany', { bomber: 1 }]]));
    s = act(s, { type: 'move', units: ids(s, 'A', 'bomber'), to: 'I', raid: true });
    s = act(s, { type: 'endPhase' });
    s = act(s, { type: 'battle', id: 'raid:I', step: 'fire', target: 'factory' }, [6, 6]);
    return s.zones.I.factory.dmg;
  };
  assert.equal(run(std), 6, 'standard minor factory cap');
  assert.equal(run(bbr), 8, 'BBR: d6+2 under the strategic-bomber cap of 10');
});

test('BBR: a canal must be held since the start of the turn', () => {
  const setupMap = () => {
    const adj = {};
    const EDGES = [['A', 'B'], ['A', 'C'], ['B', 'E'], ['C', 'D'], ['D', 'N'], ['B', 'N'],
      ['A', 's1'], ['C', 's1'], ['I', 's1'], ['I', 's2'], ['D', 's2'], ['s1', 's2'], ['s2', 's3'], ['J', 's3']];
    for (const z of [...LANDS, ...SEAS]) adj[z.id] = [];
    for (const [a, b] of EDGES) { adj[a].push(b); adj[b].push(a); }
    useMap({ lands: LANDS, seas: SEAS, adj, canals: [{ id: 'k', name: 'Test Canal', seas: ['s1', 's2'], control: ['D'] }] });
  };
  const play = (rules) => {
    setupMap();
    let s = newGame({ rules, setup: [['A', 'germany', { tank: 1 }], ['s1', 'germany', { destroyer: 1 }]] });
    s.zones.C.factory = null;
    s = act(s, { type: 'endPhase' });
    s = act(s, { type: 'move', units: ids(s, 'A', 'tank'), to: 'D' }); // blitz through C into empty D
    s = act(s, { type: 'endPhase' }); // empty D is taken; no battles, so straight to non-combat
    assert.equal(s.zones.D.owner, 'germany');
    return act(s, { type: 'move', units: ids(s, 's1', 'destroyer'), to: 's2' });
  };
  assert.throws(() => play('bloodbath'), /taken this turn/);
  assert.throws(() => play('standard'), /taken this turn/, 'the standard rule too, since audit D01');
});

// ---------- national objectives (bloodbath.md 4.18, N49) ----------

const real = (setup = SETUP) => { useMap({ lands: REAL_LANDS, seas: REAL_SEAS, adj: ADJ, canals: CANALS, tags: TAGS }); return newGame({ rules: 'bloodbath', setup }); };
const paid = (s, p) => bonusStatus(s, p).filter((b) => b.met).map((b) => b.pu);
const hold = (s, p, ...zones) => { for (const z of zones) { s.zones[z].owner = p; s.zones[z].neutral = null; } return s; };
const placed = (s, p) => { s.turn = s.order.indexOf(p); s.phase = 'place'; return s; };

test('BBR: its own objectives, not Standard\'s (N49)', () => {
  const s = real();
  assert.deepEqual(paid(s, 'germany').sort(), [5, 5, 5], 'peace with the USSR, Scandinavia, five submarines');
  assert.deepEqual(paid(s, 'japan'), [10]);
  assert.deepEqual(paid(s, 'usa'), []);
  assert.deepEqual(paid(s, 'uk'), [5], 'Egypt, Trans-Jordan and Alexandria');
  assert.deepEqual(paid(s, 'china'), [6]);
  assert.deepEqual(bonusStatus(s, 'france'), []);
  hold(s, 'germany', 'united-kingdom', 'iraq', 'caucasus');
  assert.deepEqual(paid(s, 'germany').sort(), [4, 5, 5, 5, 5]);
  setWar(s, 'japan', 'anzac'); setWar(s, 'japan', 'uk');
  assert.deepEqual(paid(s, 'anzac'), [3], 'no Axis power on the outer islands; it has too few warships for the other');
  assert.deepEqual(paid(hold(s, 'japan', 'guam', 'wake', 'java'), 'japan'), [10, 6, 3], 'still at peace with the US');
  setWar(s, 'ussr', 'germany');
  assert.deepEqual(paid(s, 'ussr'), [3, 5]);
  assert.deepEqual(paid(hold(s, 'ussr', 'finland', 'norway'), 'ussr'), [3, 5, 4]);
});

test('BBR: the one-time objectives are paid once: Calcutta, Manchuria and the US entering the war', () => {
  const end = (s) => act(s, { type: 'endPhase', confirm: true });
  const told = (s, name) => s.log.filter((l) => l.msg.startsWith(`${name} collects`)).at(-1).msg;
  let s = real([]);
  setWar(s, 'japan', 'uk'); hold(s, 'japan', 'india');
  s = end(placed(s, 'japan'));
  assert.match(told(s, 'Japan'), /incl\. 25 bonus/); // trade 10, Calcutta 5 and 10 once
  assert.match(told(end(placed(s, 'japan')), 'Japan'), /incl\. 15 bonus/);
  // The US goes to war in round 2: 15 at its first income after it, then no more.
  const war = (round) => { const t = real([]); t.round = round; setWar(t, 'usa', 'japan'); t.politics.declarations.push({ by: 'japan', on: 'usa', round, provoked: false }); return t; };
  const usual = 10 + 17; // the war effort, and 1 for each original US territory
  for (const [round, once] of [[1, 0], [2, 15], [3, 30], [5, 30]]) {
    let t = end(placed(war(round), 'usa'));
    assert.match(told(t, 'United States'), new RegExp(`incl\\. ${usual + once} bonus`), `round ${round}`);
    t = end(placed(t, 'usa'));
    assert.match(told(t, 'United States'), new RegExp(`incl\\. ${usual} bonus`), `round ${round}, next turn`);
  }
  // It isn't lost when a game is loaded between the declaration and that income, nor paid in a game that is past it.
  const t = war(2); t.v = 1; t.round = 3;
  assert.match(told(end(placed(upgradeState(t), 'usa')), 'United States'), new RegExp(`incl\\. ${usual + 15} bonus`));
  const old = war(2); old.v = 1; old.round = 3; delete old.objectivesPaid;
  assert.match(told(end(placed(upgradeState(old), 'usa')), 'United States'), new RegExp(`incl\\. ${usual} bonus`));
  const m = real([]); setWar(m, 'ussr', 'japan'); placed(m, 'ussr').turnInfo.conquered = ['manchuria']; hold(m, 'china', 'manchuria');
  assert.match(told(end(m), 'Soviet Union'), /incl\. 7 bonus/);
});

test('BBR: damaged battleships and submerged subs raid no convoys, and the raiders pick dice or 1 PU a unit (4.17)', () => {
  const lose = (setup, dice, change = () => {}) => {
    const s = placed(real(setup), 'uk');
    change(s.zones.sz119.units.concat(s.zones.sz109.units), s);
    const t = act(s, { type: 'endPhase', confirm: true }, dice);
    return { loss: 45 + 5 - (t.powers.uk.pus - s.powers.uk.pus), log: t.log.map((l) => l.msg).join('\n') };
  };
  // Scotland is worth 2: two warships take that for certain, better than what two dice would average under the cap.
  const sure = lose([['sz119', 'germany', { destroyer: 2 }]], [6, 6]);
  assert.equal(sure.loss, 2);
  assert.match(sure.log, /2 Destroyer: United Kingdom loses 2 PUs/);
  // Off London two submarines roll four dice: more to be had than 1 apiece.
  assert.equal(lose([['sz109', 'germany', { submarine: 2 }]], [3, 3, 1, 6]).loss, 7);
  assert.equal(lose([['sz109', 'germany', { submarine: 1, battleship: 1 }]], [3, 3], (us) => {
    us.find((u) => u.type === 'submarine').submerged = true; us.find((u) => u.type === 'battleship').dmg = 1;
  }).loss, 0);
});

test('BBR: once Japan is at war with the UK, Chinese units may go into six places outside China, and the fighter out to sea beside them (4.15)', () => {
  const s = real([['yunnan', 'china', { infantry: 1, fighter: 1 }], ['sz36', 'japan', { transport: 1 }]]);
  s.turn = s.order.indexOf('china'); s.phase = 'combat';
  hold(s, 'japan', 'french-indochina', 'shan-state');
  const go = (g, type, to) => act(g, { type: 'move', units: ids(g, 'yunnan', type, 'china'), to });
  for (const to of ['burma', 'french-indochina', 'shan-state']) assert.throws(() => go(s, 'infantry', to), /Chinese units may go only into Chinese land until Japan is at war with the UK/, to);
  assert.equal(count(go(s, 'fighter', 'sz36'), 'sz36', 'fighter'), 1, 'the sea off Kwangsi and Hainan');
  setWar(s, 'japan', 'uk');
  assert.equal(go(s, 'infantry', 'french-indochina').zones['french-indochina'].units.length, 1);
  assert.equal(count(go(s, 'infantry', 'shan-state'), 'shan-state', 'infantry'), 1);
  assert.throws(() => go(s, 'fighter', 'india'), /Kwangtung, Burma, Shan State, Siam, Malaya and French Indo-China/);
});
