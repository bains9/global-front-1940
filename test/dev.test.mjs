// The local play-test helper (public/js/dev.js): an outside player's written orders become real moves.
// Found in the ChatGPT play test (2026-12-22): two landings from one sea zone, and the first one took its infantry
// from the transport that also carried the second landing's artillery, so the second landing was refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { game, rngOf, count } from './helpers.mjs';
import { applyAction, activePower, newGame, setWar, startTurnInfo } from '../public/engine/index.js';
import { useMap } from '../public/engine/map.js';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { play, brief } from '../public/js/dev.js';
import { zone } from '../public/engine/map.js';

/** A stand-in for the game screen's handle: the room applies actions through the engine, with the server's undo. */
function seat(s) {
  const undo = [];
  const room = {
    game: s,
    async act(a) {
      if (a.type === 'undo') { if (!undo.length) throw new Error('Nothing to undo.'); room.game = undo.pop(); return; }
      const next = applyAction(room.game, a, { rng: rngOf([]) });
      if (['move', 'seaFight', 'takeBack', 'place', 'buy', 'repair'].includes(a.type)) undo.push(room.game); else undo.length = 0;
      room.game = next;
    },
  };
  return { room, get active() { return activePower(room.game); } };
}

// Found in the same play test: ANZAC's destroyers couldn't reach a Japanese carrier, but its fighters were sent in
// alone and all died. A player whose order is refused re-plans; the helper must not fight half an attack.
test('a refused attack order takes back the combat moves and stops before any battle', async () => {
  const gf = seat(game([['A', 'germany', { infantry: 1, fighter: 1 }], ['E', 'ussr', { infantry: 1 }]], { rules: 'lhtr' }));
  const report = await play(gf, `COMBAT:
A -> E: 1 infantry
A -> E: 1 fighter`);
  assert.ok(report.some((l) => l.startsWith('REFUSED: A -> E: 1 infantry')), report.join('\n'));
  assert.ok(report.some((l) => l.startsWith('STOPPED')), report.join('\n'));
  const s = gf.room.game;
  assert.equal(s.phase, 'combat', 'still in the combat move, so corrected orders can follow');
  assert.equal(count(s, 'A', 'fighter', 'germany'), 1, 'the fighter is back home');
  assert.equal(count(s, 'E', 'infantry', 'ussr'), 1, 'no battle was fought');
});

test('corrected orders sent after a stop carry on from the combat move', async () => {
  const gf = seat(game([['A', 'germany', { infantry: 1, fighter: 1 }], ['B', 'germany', { infantry: 1 }], ['E', 'ussr', {}]], { rules: 'lhtr' }));
  await play(gf, `COMBAT:
A -> E: 1 infantry`);
  const report = await play(gf, `COMBAT:
B -> E: 1 infantry`);
  assert.ok(!report.some((l) => /REFUSED|STOPPED/.test(l)), report.join('\n'));
  assert.equal(gf.room.game.zones.E.owner, 'germany');
});

test('two landings from one sea zone each get their own transport', async () => {
  const gf = seat(game([['A', 'germany', { infantry: 2, artillery: 1 }], ['s1', 'germany', { transport: 2 }]]));
  const report = await play(gf, `COMBAT:
A -> s1: 2 infantry, 1 artillery
s1 -> C: 1 infantry
s1 -> I: 1 infantry, 1 artillery`);
  assert.ok(!report.some((l) => /REFUSED|SHORT/.test(l)), report.join('\n'));
  const s = gf.room.game;
  assert.equal(count(s, 'C', 'infantry', 'germany'), 1);
  assert.equal(count(s, 'I', 'infantry', 'germany') + count(s, 'I', 'artillery', 'germany'), 2);
});

test('D65: a combat order into a friendly neutral is held for non-combat, and the neutral joins', async () => {
  const gf = seat(game([['B', 'germany', { infantry: 1 }], ['A', 'germany', { infantry: 1 }], ['C', 'france', { infantry: 1 }]]));
  gf.room.game.zones.N.neutral = 'axis';
  const report = await play(gf, `COMBAT:
B -> N: 1 infantry`);
  assert.ok(report.some((l) => /^HELD: B -> N: 1 infantry - .*non-combat/.test(l)), report.join('\n'));
  assert.ok(report.includes('ok: B -> N: 1 infantry'), report.join('\n'));
  assert.ok(!report.some((l) => /REFUSED|STOPPED/.test(l)), report.join('\n'));
  assert.equal(gf.room.game.zones.N.owner, 'germany');
});

test('D63, D65: the briefing lists the neutrals nearby: friendly ones to move into, others to attack', () => {
  const s = game([['B', 'germany', { infantry: 1 }]]);
  assert.match(brief(s, 'germany'), /OTHER NEUTRALS.*COMBAT.*\n- N \(Neutralia; neutral-strict; 2 PU\): neutral: 2 infantry/);
  assert.doesNotMatch(brief(s, 'germany'), /FRIENDLY NEUTRALS|opens fire\):(\n- .*)*\n- N /);
  s.zones.N.neutral = 'axis';
  assert.match(brief(s, 'germany'), /FRIENDLY NEUTRALS.*NONCOMBAT.*\n- N \(Neutralia; neutral-axis; 2 PU\)/);
  s.zones.N.units = [];
  assert.match(brief(s, 'germany'), /FRIENDLY NEUTRALS.*\n- N .*: no army/);
  assert.doesNotMatch(brief(game([['B', 'germany', { infantry: 1 }]], { rules: 'lhtr' }), 'germany'), /NEUTRALS/, 'closed there');
});

test('D31: ATTACK and IGNORE lines say what to do about lone submarines and transports', async () => {
  const sea = () => seat(game([['s1', 'germany', { destroyer: 1 }], ['s1', 'uk', { submarine: 1 }], ['s2', 'uk', { transport: 1 }]]));
  assert.match(brief(sea().room.game, 'germany'), /ENEMY SHIPS BESIDE YOURS.*\n- s1 \(Sea 1\): uk: 1 submarine - left alone/);
  let gf = sea();
  let report = await play(gf, 'ATTACK: s1');
  assert.ok(report.some((l) => l.startsWith('battle s1:')), report.join('\n'));
  gf = sea();
  report = await play(gf, `COMBAT:
s1 -> s2: 1 destroyer
IGNORE: s2`);
  assert.ok(!report.some((l) => /REFUSED|STOPPED|battle s/.test(l)), report.join('\n'));
  assert.equal(count(gf.room.game, 's2', 'transport', 'uk'), 1, 'left alone');
});

test('D28, D32: combat orders the rules forbid show as refused, and the moves are taken back', async () => {
  // sails to an empty sea: refused as the phase ends
  let gf = seat(game([['s1', 'germany', { destroyer: 1 }]]));
  let report = await play(gf, `COMBAT:
s1 -> s2: 1 destroyer`);
  assert.ok(report.some((l) => /^REFUSED: end combat move - 1 Destroyer moved to Sea 2 with nothing to attack/.test(l)), report.join('\n'));
  assert.ok(report.some((l) => l.startsWith('STOPPED')), report.join('\n'));
  assert.deepEqual([gf.room.game.phase, count(gf.room.game, 's1', 'destroyer')], ['combat', 1]);
  // a plane that could never land: refused at once
  gf = seat(game([['B', 'germany', { fighter: 1 }], ['s2', 'uk', { destroyer: 1 }]]));
  report = await play(gf, `COMBAT:
B -> s2: 1 fighter`);
  assert.ok(report.some((l) => /^REFUSED: B -> s2: 1 fighter - .*nowhere to land/.test(l)), report.join('\n'));
  assert.ok(report.some((l) => l.startsWith('STOPPED')), report.join('\n'));
});

test('D47, D49, D50: raids come first, with escorts and a target for each bomber; a refused split falls back to one target', async () => {
  const start = () => {
    const s = game([['A', 'germany', { fighter: 1, bomber: 2, tactical: 1 }], ['B', 'germany', { infantry: 4 }], ['C', 'france', { fighter: 3 }], ['E', 'ussr', {}]]);
    s.zones.C.airbase = { dmg: 0 };
    s.zones.E.units.push({ id: 900, type: 'aa', owner: 'ussr', spent: 0, dmg: 0 }, { id: 901, type: 'infantry', owner: 'ussr', spent: 0, dmg: 0 });
    s.war.push('germany|ussr');
    return seat(s);
  };
  const orders = (split) => `COMBAT:
B -> E: 4 infantry
A -> C: 2 bomber, 1 tactical
A -> C: 1 fighter escort
RAID: C ${split}`;
  let gf = start();
  let report = await play(gf, orders('factory 1 bomber, airbase 1 bomber 1 tactical'));
  assert.ok(!report.some((l) => /REFUSED: raid|SHORT|STOPPED|STUCK on battle raid/.test(l)), report.join('\n'));
  // Every die is a 6: the raiders all get through, 6 + 2 on the factory, and the air base takes the most it can.
  assert.deepEqual([gf.room.game.zones.C.factory.dmg, gf.room.game.zones.C.airbase.dmg], [8, 6]);
  assert.ok(report.findIndex((l) => l.includes('raid C')) < report.findIndex((l) => l.includes('fire in E')), 'the raid first');
  gf = start();
  report = await play(gf, orders('factory 5 bomber'));
  assert.ok(report.some((l) => /^ok: raid C, all at one target/.test(l)), report.join('\n'));
});

test('D51: a RETREAT order from a landing pulls out what came by land, and the landing fights on', async () => {
  const gf = seat(game([['A', 'germany', { infantry: 3 }], ['s1', 'germany', { transport: 1 }], ['C', 'france', { infantry: 2 }]]));
  const report = await play(gf, `COMBAT:
A -> s1: 1 infantry
s1 -> C: 1 infantry
A -> C: 2 infantry
RETREAT: C -> A when 9`);
  assert.ok(report.includes('ok: retreat from C to A'), report.join('\n'));
  assert.ok(!report.some((l) => /STUCK|STOPPED|SHORT/.test(l)), report.join('\n'));
  assert.equal(count(gf.room.game, 'A', 'infantry', 'germany'), 2, report.join('\n'));
  assert.equal(count(gf.room.game, 'C', 'infantry', 'germany'), 1);
});

test('D48: the briefing says how many kamikaze strikes are left, to Japan and to its enemies', () => {
  const s = game([['s2', 'uk', { cruiser: 1 }]]);
  zone('s3').kamikaze = true;
  try {
    s.war.push('japan|uk');
    assert.match(brief(s, 'uk'), /JAPAN'S KAMIKAZE STRIKES: 6 left.* in s3/);
    s.kamikazes = 2;
    assert.match(brief(s, 'japan'), /YOUR KAMIKAZE STRIKES: 2 left/);
    assert.doesNotMatch(brief(s, 'germany'), /KAMIKAZE/);
  } finally { delete zone('s3').kamikaze; }
});

// ---------- the UK's two treasuries, on our real board ----------
function ukTurn(phase = 'purchase') {
  useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
  const s = newGame({ setup: SETUP });
  s.turn = s.order.indexOf('uk'); s.phase = phase; s.turnInfo = startTurnInfo(s);
  return s;
}

test('D85: BUY EUROPE and BUY PACIFIC spend each treasury, and PLACE finds the side by itself', async () => {
  const gf = seat(ukTurn());
  const report = await play(gf, `BUY EUROPE: 2 infantry, 1 fighter
BUY PACIFIC: 1 infantry, 1 artillery
PLACE:
united-kingdom: 1 infantry, 1 fighter
PLACE PACIFIC:
india: 1 infantry, 1 artillery
PLACE EUROPE:
south-africa: 1 infantry`);
  assert.ok(!report.some((l) => /REFUSED|STOPPED|SKIPPED/.test(l)), report.join('\n'));
  const s = gf.room.game, uk = s.powers.uk;
  assert.notEqual(gf.active, 'uk');
  assert.deepEqual([uk.unplaced, uk.pacific.unplaced], [{}, {}]);
  assert.ok(s.log.some((l) => /spends 16 PUs in Europe and 7 in the Pacific/.test(l.msg)));
});

test('D85: a UK order that doesn\'t say which treasury pays stops the turn in purchase', async () => {
  const gf = seat(ukTurn());
  const report = await play(gf, 'BUY: 2 infantry');
  assert.match(report.at(-1), /^STOPPED: .*BUY EUROPE:.*BUY PACIFIC:/);
  assert.equal(gf.room.game.phase, 'purchase');
  // Other powers, and a UK with one treasury, write BUY as before.
  const one = seat(game([], { rules: 'lhtr' }));
  one.room.game.turn = one.room.game.order.indexOf('uk'); one.room.game.turnInfo = startTurnInfo(one.room.game);
  assert.ok(!(await play(one, 'BUY: 1 infantry\nLOSSES OK')).some((l) => /REFUSED|STOPPED/.test(l)));
});

test('D84, D85: the briefing gives the UK both treasuries, its factories by side, and what its convoys may lose', () => {
  const s = ukTurn();
  s.zones.sz109.units.push({ id: s.nextId++, type: 'submarine', owner: 'germany', spent: 0, dmg: 0 });
  const text = brief(s, 'uk');
  assert.match(text, /Treasury 28 PUs in Europe and 17 PUs in the Pacific/);
  assert.match(text, /BUY EUROPE:.*BUY PACIFIC:/);
  assert.match(text, /YOUR FACTORIES \(place up to\): Europe: united-kingdom 10, .*; Pacific: india \d+/);
  assert.match(text, /Enemy ships in convoy zones \(sz109\) may take up to 6 PUs/);
});

test('D75: the briefing lists the objectives, met or not', () => {
  const s = ukTurn();
  setWar(s, 'uk', 'japan');
  assert.match(brief(s, 'uk'), /YOUR OBJECTIVES[^\n]*\n- (met|not met), 5 PUs in (Europe|the Pacific): /);
});

test('D90, D91: China\'s briefing says where its units may go and be placed', () => {
  const s = ukTurn();
  s.turn = s.order.indexOf('china'); s.turnInfo = startTurnInfo(s);
  const text = brief(s, 'china');
  assert.match(text, /CHINA HAS NO FACTORIES: .*as many as it likes in any Chinese territory it holds/);
  assert.match(text, /only into Chinese land, Kwangtung and Burma/);
});

// Found in the live game against ChatGPT (2026-12-22): a carrier was ordered off without its fighters, and the helper waved the warning through.
test('planes with nowhere to land stop the turn, unless the orders accept the loss', async () => {
  const start = () => { const s = game([['s1', 'uk', { carrier: 1 }]], { rules: 'lhtr' }), c = s.zones.s1.units[0];
    s.zones.s1.units.push({ id: s.nextId++, type: 'fighter', owner: 'uk', spent: 0, dmg: 0, on: c.id });
    s.turn = s.order.indexOf('uk'); s.phase = 'noncombat'; s.turnInfo = startTurnInfo(s); return seat(s); };
  let gf = start();
  let report = await play(gf, `NONCOMBAT:
s1 -> s3: 1 carrier`);
  assert.match(report.at(-1), /^STOPPED: .*nowhere to land/, report.join('\n'));
  assert.deepEqual([gf.active, gf.room.game.phase], ['uk', 'noncombat']);
  report = await play(gf, 'LOSSES OK');
  assert.notEqual(gf.active, 'uk', report.join('\n'));
});

test('units left to place stop the turn, unless the orders accept the loss', async () => {
  const s = game([], { rules: 'lhtr' });
  s.powers.germany.unplaced = { infantry: 1 }; s.phase = 'place'; s.turnInfo = startTurnInfo(s);
  const gf = seat(s), report = await play(gf, 'PLACE:');
  assert.match(report.at(-1), /^STOPPED: .*still to place/, report.join('\n'));
  assert.equal(gf.active, 'germany');
  await play(gf, 'LOSSES OK');
  assert.notEqual(gf.active, 'germany');
});

// Found in play-through 3 (2026-12-22): ANZAC bought three infantry with room for two, and the third was lost.
test('buying more than the factories can place stops in purchase, before the money is spent', async () => {
  const gf = seat(game([['A', 'germany', { infantry: 1 }]], { rules: 'lhtr' }));
  const pus = gf.room.game.powers.germany.pus = 40;
  const report = await play(gf, 'BUY: 6 infantry');
  assert.ok(report.some((l) => /^STOPPED: .*6 units.*only 5/.test(l)), report.join('\n'));
  assert.equal(gf.room.game.phase, 'purchase');
  assert.equal(gf.room.game.powers.germany.pus, pus);
  const again = await play(gf, 'BUY: 5 infantry\nPLACE:\nA: 5 infantry');
  assert.ok(!again.some((l) => l.startsWith('STOPPED')), again.join('\n'));
});
