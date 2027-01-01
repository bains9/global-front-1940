// Building a state our own rules engine can run from the TripleA engine's state (triplea/ourstate.mjs), so that our
// computer players can plan on it. The fixtures are real replies of the Java program's GET /state?units=1, taken at four
// moments of Germany's first turn (test/fixtures/make-triplea-units.mjs makes them again).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/engine/board.js';
import * as engine from '../public/engine/index.js';
import { botPhase } from '../public/engine/bot.js';
import { toRunnable, fromOurUnit, toOurUnit } from '../triplea/ourstate.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const names = read('../public/play/names.json');
const fixture = (name) => read(`./fixtures/triplea-units-${name}.json`);
const start = fixture('start'), combat = fixture('combat'), noncombat = fixture('noncombat'), place = fixture('place');
const allUnits = (game) => Object.values(game.zones).flatMap((z) => z.units);
const theirUnits = (state) => Object.values(state.board).flatMap((t) => t.list ?? []);
const FACILITIES = new Set(['factory_major', 'factory_minor', 'factory_upgrade', 'airfield', 'harbour']);
/** A fixed stream of numbers for the planner's own choices. */
const rng = (seed = 7) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

test('the start builds with nothing unknown and every unit mapped, there and back', () => {
  const { game, ours, theirs, unknown, seat } = toRunnable(start, names, engine);
  assert.deepEqual(unknown, []);
  assert.equal(seat, 'Germans');
  const pieces = theirUnits(start).filter((u) => !FACILITIES.has(u.type));
  assert.equal(Object.keys(ours).length, pieces.length);
  assert.equal(Object.keys(theirs).length, pieces.length);
  for (const u of pieces) assert.equal(theirs[ours[u.id]], u.id);
  assert.equal(allUnits(game).length, pieces.length);
  assert.deepEqual(allUnits(game).map((u) => u.id).sort((a, b) => a - b), pieces.map((_, i) => i + 1), 'whole numbers from 1, none twice');
  assert.equal(game.nextId, pieces.length + 1);
});

test('who holds what, the money, the wars and the turn come across', () => {
  const { game } = toRunnable(start, names, engine);
  assert.equal(engine.activePower(game), 'germany');
  assert.equal(game.round, 1);
  assert.equal(game.phase, 'purchase');
  assert.equal(game.seq, start.answered);
  assert.equal(game.powers.germany.pus, 30);
  assert.equal(game.powers.uk.pus, 28);
  assert.equal(game.powers.uk.pacific.pus, 17);
  assert.equal(game.zones.germany.owner, 'germany');
  assert.equal(game.zones.germany.factory.size, 'major');
  assert.equal(game.zones.india.owner, 'uk');
  assert.ok(engine.atWar(game, 'germany', 'uk') && engine.atWar(game, 'germany', 'france') && engine.atWar(game, 'japan', 'china'));
  assert.ok(!engine.atWar(game, 'germany', 'ussr') && !engine.atWar(game, 'japan', 'usa'), 'the wars are TripleA\'s, not our own start');
  assert.equal(game.usMobilized, false);
  // a later board: Germany has attacked Russia, Japan and the USA are at war, and China and Japan (say) are not
  const later = structuredClone(start);
  later.war = [...later.war.filter(([x, y]) => !(x === 'Chinese' && y === 'Japanese')), ['Germans', 'Russians'], ['Americans', 'Japanese']];
  const then = toRunnable(later, names, engine).game;
  assert.ok(engine.atWar(then, 'germany', 'ussr') && engine.atWar(then, 'usa', 'japan') && !engine.atWar(then, 'japan', 'china'));
  assert.equal(then.usMobilized, true);
  assert.deepEqual(game.turnInfo.conquered, []);
  assert.ok(game.turnInfo.heldAtStart.includes('germany') && !game.turnInfo.heldAtStart.includes('france'));
  assert.deepEqual(game.log, []);
});

test('a neutral leans as TripleA\'s three neutral players say', () => {
  const { game } = toRunnable(start, names, engine);
  const leaning = { Neutral_True: 'strict', Neutral_Allies: 'allies', Neutral_Axis: 'axis' };
  let seen = 0;
  for (const [name, t] of Object.entries(start.board)) {
    if (!leaning[t.owner]) continue;
    const zone = game.zones[names[name]];
    assert.equal(zone.owner, null, name);
    assert.equal(zone.neutral, leaning[t.owner], name);
    seen++;
  }
  assert.ok(seen > 10);
  assert.ok(game.zones.sweden.units.length > 0 && game.zones.sweden.units.every((u) => u.owner === 'neutral'));
});

test('the same board gives the same numbers, whatever ids TripleA gave its units', () => {
  const a = toRunnable(start, names, engine);
  const b = toRunnable(structuredClone(start), names, engine);
  assert.deepEqual(a.ours, b.ours);
  assert.deepEqual(a.game, b.game);
  // A new game gives the starting units other ids. Units of one kind standing together are the same to the planner,
  // so the numbers go by where a unit is and what it is, and only then by its id.
  const renamed = structuredClone(start), swap = new Map();
  let n = 0;
  for (const t of Object.values(renamed.board)) for (const u of t.list ?? []) swap.set(u.id, `zz-${String(9999 - n++).padStart(5, '0')}`);
  for (const t of Object.values(renamed.board)) { for (const u of t.list ?? []) { u.id = swap.get(u.id); if (u.on) u.on = swap.get(u.on); } t.list?.reverse(); }
  const c = toRunnable(renamed, names, engine);
  assert.deepEqual(c.game, a.game);
});

test('a unit that moved has spent it and is marked; one that did not is fresh', () => {
  const { game, ours } = toRunnable(noncombat, names, engine);
  assert.equal(game.phase, 'noncombat');
  const moved = noncombat.board.Yugoslavia.list.find((u) => u.type === 'armour');
  const [tank] = engine.findUnit(game, ours[moved.id]);
  assert.equal(tank.type, 'tank');
  assert.equal(tank.cm, true);
  assert.equal(tank.mx - tank.spent, 0, 'it fought: nothing left');
  assert.ok(tank.spent > 0);
  const flew = noncombat.board['Holland Belgium'].list.find((u) => u.type === 'fighter' && u.moved > 0);
  const [fighter] = engine.findUnit(game, ours[flew.id]);
  assert.equal(fighter.cm, true);
  assert.equal(fighter.mx - fighter.spent, flew.left);
  const stayed = noncombat.board.Germany.list.find((u) => u.type === 'infantry' && u.moved === 0);
  const [man] = engine.findUnit(game, ours[stayed.id]);
  assert.equal(man.spent, 0);
  assert.ok(!man.cm && !man.mx);
  // somebody else's units carry no marks of a move
  const other = noncombat.board.France.list.find((u) => u.type === 'infantry');
  const [frenchman] = engine.findUnit(game, ours[other.id]);
  assert.ok(frenchman.owner === 'france' && frenchman.spent === 0 && !frenchman.cm && !frenchman.mx);
});

test('while attack moves are made nothing is marked as having moved in them yet', () => {
  const { game } = toRunnable(combat, names, engine);
  assert.equal(game.phase, 'combat');
  assert.ok(allUnits(game).every((u) => !u.cm));
});

test('units aboard are on their ship, and planes at sea on a carrier there', () => {
  const { game, ours } = toRunnable(noncombat, names, engine);
  const baltic = noncombat.board['114 Sea Zone'].list;
  const ship = baltic.find((u) => u.type === 'transport'), cargo = baltic.filter((u) => u.on);
  assert.equal(cargo.length, 2);
  for (const u of cargo) {
    const [unit, zone] = engine.findUnit(game, ours[u.id]);
    assert.equal(zone, names['114 Sea Zone']);
    assert.equal(unit.on, ours[ship.id]);
  }
  for (const [id, zone] of Object.entries(game.zones)) {
    if (!engine.isSeaZone(id)) continue;
    for (const u of zone.units) {
      if (!['fighter', 'tactical'].includes(u.type)) continue;
      assert.ok(zone.units.some((c) => c.id === u.on && c.type === 'carrier'), `${u.owner} ${u.type} in ${id}`);
    }
  }
});

test('land taken this turn is conquered, and not held at the start', () => {
  const { game } = toRunnable(noncombat, names, engine);
  assert.equal(game.zones.yugoslavia.owner, 'germany');
  assert.equal(game.zones.yugoslavia.neutral, null);
  assert.deepEqual(game.turnInfo.conquered, ['yugoslavia']);
  assert.ok(!game.turnInfo.heldAtStart.includes('yugoslavia') && game.turnInfo.heldAtStart.includes('germany'));
});

test('bombing damage comes across', () => {
  const bombed = structuredClone(start);
  bombed.board.Germany.damage = { factory_major: 3 };
  bombed.board['Western Germany'].damage = { airfield: 2, harbour: 1 };
  const { game } = toRunnable(bombed, names, engine);
  assert.equal(game.zones.germany.factory.dmg, 3);
  assert.equal(game.zones['western-germany'].airbase.dmg, 2);
  assert.equal(game.zones['western-germany'].navalbase.dmg, 1);
  assert.equal(game.zones['western-germany'].factory.dmg, 0);
});

test('a ship that has been hit is damaged', () => {
  const hit = structuredClone(start);
  const ship = theirUnits(hit).find((u) => u.type === 'battleship');
  ship.hits = 1;
  const { game, ours } = toRunnable(hit, names, engine);
  assert.equal(engine.findUnit(game, ours[ship.id])[0].dmg, 1);
});

test('both British players are our UK', () => {
  for (const player of ['British', 'UK_Pacific']) {
    const theirs = structuredClone(start);
    theirs.step = { ...theirs.step, player, name: player === 'British' ? 'britishCombatMove' : 'UK_PacificPurchase', phase: player === 'British' ? 'move' : 'purchase' };
    const { game, seat, ours } = toRunnable(theirs, names, engine);
    assert.equal(engine.activePower(game), 'uk');
    assert.equal(seat, player);
    for (const where of ['India', 'United Kingdom']) {
      const man = theirs.board[where].list.find((u) => u.type === 'infantry' && u.owner === 'British');
      assert.ok(man, `British infantry in ${where}`);
      const [unit] = engine.findUnit(game, ours[man.id]);
      assert.equal(unit.owner, 'uk');
      assert.equal(engine.movesLeft(game, unit, names[where]), 1);
    }
    assert.ok(game.turnInfo.heldAtStart.includes('india') && game.turnInfo.heldAtStart.includes('united-kingdom'));
    // TripleA's UK_Pacific owns land, factories and bases, and no unit that moves: British moves them all
    assert.deepEqual(theirUnits(theirs).filter((u) => u.owner === 'UK_Pacific' && !FACILITIES.has(u.type)), []);
  }
});

test('what is waiting to be placed is the seat\'s own, in our names', () => {
  const { game } = toRunnable(place, names, engine);
  assert.equal(game.phase, 'place');
  assert.deepEqual(game.powers.germany.unplaced, { tank: 2, artillery: 1, infantry: 4 });
  assert.deepEqual(game.powers.germany.bought, {});
  const pacific = structuredClone(place);
  pacific.step = { ...pacific.step, player: 'UK_Pacific', name: 'UK_PacificPlace' };
  pacific.question = { ...pacific.question, seat: 'UK_Pacific', toPlace: { infantry: 2, factory_minor: 1 } };
  const uk = toRunnable(pacific, names, engine).game;
  assert.deepEqual(uk.powers.uk.pacific.unplaced, { infantry: 2, minor: 1 });
  assert.deepEqual(uk.powers.uk.unplaced, {});
  // what was placed before the question (after a restart in the middle of placing) counts against the factory
  const begun = structuredClone(place);
  begun.question.made = [{ n: 1, at: 'Germany', units: { infantry: 2, artillery: 1 }, canUndo: true }, { n: 2, at: '112 Sea Zone', units: { transport: 1 }, canUndo: true }];
  assert.deepEqual(toRunnable(begun, names, engine).game.turnInfo.placedAt, { germany: 3 });
});

test('our planner plans on it', () => {
  const { game } = toRunnable(combat, names, engine);
  const before = structuredClone(game);
  const { state, actions } = botPhase(game, { level: 'hard', rng: rng(), strict: true });
  assert.deepEqual(game, before, 'the state handed over is not changed');
  assert.ok(actions.filter((a) => a.type === 'move').length >= 1, `orders: ${actions.map((a) => a.type).join(' ')}`);
  assert.notEqual(state.phase, 'combat');
  // and every phase of a turn can be planned from its own fixture
  for (const [name, theirs] of [['start', start], ['noncombat', noncombat], ['place', place]]) {
    const built = toRunnable(theirs, names, engine).game;
    const went = botPhase(built, { level: 'hard', rng: rng(), strict: true });
    assert.ok(went.state.phase !== built.phase || went.state.turn !== built.turn, `${name}: the phase ended`);
  }
});

test('a kind of unit we do not know is listed and left out; a marine is infantry', () => {
  const odd = structuredClone(start);
  const germany = odd.board.Germany.list;
  const man = germany.find((u) => u.type === 'infantry'), other = germany.filter((u) => u.type === 'infantry')[1];
  man.type = 'marine';
  other.type = 'zeppelin';
  odd.board.Atlantis = { sea: false, owner: 'Germans', units: {}, list: [] };
  const { game, ours, unknown } = toRunnable(odd, names, engine);
  assert.deepEqual(unknown, ['territory Atlantis', 'piece zeppelin']);
  assert.equal(engine.findUnit(game, ours[man.id])[0].type, 'infantry');
  assert.equal(ours[other.id], undefined);
  assert.equal(allUnits(game).length, theirUnits(start).filter((u) => !FACILITIES.has(u.type)).length - 1);
});

test('our names for what is bought become TripleA\'s, and back', () => {
  const pairs = { infantry: 'infantry', tank: 'armour', mech: 'mech_infantry', aa: 'aaGun', tactical: 'tactical_bomber', transport: 'transport', minor: 'factory_minor', major: 'factory_major', upgrade: 'factory_upgrade', airbase: 'airfield', navalbase: 'harbour' };
  for (const [ours, theirs] of Object.entries(pairs)) { assert.equal(fromOurUnit(ours), theirs); assert.equal(toOurUnit(theirs), ours); }
  assert.equal(fromOurUnit('cavalry'), null);
  assert.equal(toOurUnit('marine'), 'infantry');
  assert.equal(toOurUnit('zeppelin'), null);
});
