// The translator that turns the TripleA engine's own state into what our board draws (public/play/translate.mjs).
// test/fixtures/triplea-start.json is a real reply from the Java program's GET /state, at the first question of a new game
// of TripleA's "World War II G40 Balanced" (seed 20261225, Germany and Russia as people, the rest doing nothing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/engine/board.js';
import { SETUP } from '../public/engine/board.js';
import { newGame, getRules } from '../public/engine/index.js';
import { addUnit, seatCarriers, setWar, atWar } from '../public/engine/state.js';
import { kamikazesLeft } from '../public/engine/combat.js';
import { seaMarks } from '../public/js/board.js';
import { zoneIds, isSeaZone } from '../public/engine/map.js';
import { toOurs, phaseOf, theirUnit, ourUnit, theirPower, theirZone, ourZone, POWER, UNIT } from '../public/play/translate.mjs';

const names = JSON.parse(readFileSync(new URL('../public/play/names.json', import.meta.url), 'utf8'));
const start = JSON.parse(readFileSync(new URL('./fixtures/triplea-start.json', import.meta.url), 'utf8'));
const engine = { newGame, addUnit, seatCarriers, setWar, isSeaZone };
const counts = (zone) => { const c = {}; for (const u of zone.units) c[`${u.owner} ${u.type}`] = (c[`${u.owner} ${u.type}`] ?? 0) + 1; return c; };

test('the start position translates with nothing unknown', () => {
  const { game, unknown } = toOurs(start, names, engine);
  assert.deepEqual(unknown, []);
  assert.equal(Object.keys(start.board).length, 332);
  assert.ok(game.zones.germany && game.zones.sz112);
});

test('the start position is our own Standard start, zone by zone', () => {
  const { game } = toOurs(start, names, engine);
  const ours = newGame({ rules: 'standard', setup: SETUP });
  const theirs = new Set(Object.values(names));
  const differ = [];
  for (const id of zoneIds()) {
    if (!theirs.has(id)) continue;
    const a = JSON.stringify(Object.entries(counts(game.zones[id])).sort()), b = JSON.stringify(Object.entries(counts(ours.zones[id])).sort());
    if (a !== b) differ.push(`${id}: theirs ${a} ours ${b}`);
  }
  assert.deepEqual(differ, []);
});

test('the zones of ours the rules file does not have are named', () => {
  // TripleA's Balanced file has no Sahara and no Yukon ("Yukon Territory" is commented out of it), so the board never
  // sends them. The name table knows Yukon from TripleA's full 1940 file; the board is what counts.
  const { missing } = toOurs(start, names, engine);
  assert.deepEqual(missing.sort(), ['northwest-territories', 'sahara']);
  assert.equal('Yukon Territory' in start.board, false);
  assert.equal(names['Yukon Territory'], 'northwest-territories');
});

test('owners, factories and bases come across', () => {
  const { game } = toOurs(start, names, engine);
  assert.equal(game.zones.germany.owner, 'germany');
  assert.deepEqual(game.zones.germany.factory, { size: 'major', dmg: 0 });
  assert.equal(game.zones.france.owner, 'france');
  assert.ok(game.zones.france.airbase, 'the airfield in France');
  assert.equal('owner' in game.zones.sz112, false);
  assert.equal(start.board.Himalayas.owner, 'Chinese');
  assert.equal(game.zones.tibet.owner, null, 'the Himalayas cannot be entered: TripleA gives them to China, our map to nobody');
  const ours = newGame({ rules: 'standard', setup: SETUP });
  const theirs = new Set(Object.values(names));
  for (const id of zoneIds()) {
    if (!theirs.has(id) || !('owner' in ours.zones[id])) continue;
    assert.equal(game.zones[id].owner, ours.zones[id].owner, `owner of ${id}`);
    assert.equal(game.zones[id].factory?.size ?? null, ours.zones[id].factory?.size ?? null, `factory in ${id}`);
    assert.equal(!!game.zones[id].airbase, !!ours.zones[id].airbase, `air base in ${id}`);
    assert.equal(!!game.zones[id].navalbase, !!ours.zones[id].navalbase, `naval base in ${id}`);
  }
});

test('what bombing has done to a factory or a base comes across', () => {
  const bombed = structuredClone(start);
  bombed.board['United Kingdom'].damage = { factory_major: 11, airfield: 6 };
  const { game } = toOurs(bombed, names, engine);
  assert.deepEqual(game.zones['united-kingdom'].factory, { size: 'major', dmg: 11 });
  assert.deepEqual(game.zones['united-kingdom'].airbase, { dmg: 6 });
  assert.deepEqual(game.zones['united-kingdom'].navalbase, { dmg: 0 });
  assert.deepEqual(game.zones.germany.factory, { size: 'major', dmg: 0 }, 'a place nobody bombed');
});

test('our map\'s victory cities are the ones the engine\'s rules file counts, theatre by theatre', async () => {
  // from ww2_g40_balanced.xml, "Victory Conditions": the Axis win with 8 of these in Europe or 6 of these in the Pacific
  const theirs = { europe: ['United Kingdom', 'Russia', 'Germany', 'Poland', 'France', 'Southern Italy', 'Novgorod', 'Volgograd', 'Ontario', 'Egypt', 'Eastern United States'],
    pacific: ['Western United States', 'Hawaiian Islands', 'Philippines', 'New South Wales', 'India', 'Kwangtung', 'Kiangsu', 'Japan'] };
  const { vcCities, vcZone, vcTheatre } = await import('../public/engine/map.js');
  const { getRules } = await import('../public/engine/index.js');
  const { game } = toOurs(start, names, engine);
  assert.deepEqual(getRules(game).vcTheatres, { europe: 8, pacific: 6 }, 'the page counts by our Standard rules, which name the same targets');
  for (const [theatre, list] of Object.entries(theirs)) {
    const ours = vcCities().filter((c) => vcTheatre(c) === theatre).map((c) => theirZone(vcZone(c), names)).sort();
    assert.deepEqual(ours, [...list].sort(), theatre);
  }
});

test('money, the round and whose turn it is come across', () => {
  const { game } = toOurs(start, names, engine);
  assert.equal(game.powers.germany.pus, 30);
  assert.equal(game.powers.uk.pus, 28);
  assert.equal(game.powers.uk.pacific.pus, 17);
  assert.equal(game.powers.usa.pus, 52);
  assert.equal(game.round, 1);
  assert.equal(game.order[game.turn], 'germany');
  assert.equal(game.phase, 'purchase');
});

test('a step is one of our five phases, or none', () => {
  assert.equal(phaseOf({ phase: 'purchase', name: 'germansPurchase' }), 'purchase');
  assert.equal(phaseOf({ phase: 'move', name: 'germansCombatMove' }), 'combat');
  assert.equal(phaseOf({ phase: 'move', name: 'germansNonCombatMove' }), 'noncombat');
  assert.equal(phaseOf({ phase: 'battle', name: 'germansBattle' }), 'battle');
  assert.equal(phaseOf({ phase: 'place', name: 'germansPlace' }), 'place');
  assert.equal(phaseOf({ phase: 'endTurn', name: 'germansEndTurn' }), null);
  assert.equal(phaseOf({ phase: 'tech', name: 'germansTech' }), null);
  assert.equal(phaseOf(null), null);
});

test('a name we do not know is listed, not dropped, and the rest still translates', () => {
  const odd = structuredClone(start);
  odd.board.Atlantis = { sea: false, owner: 'Germans', units: { Germans: { infantry: 2 } } };
  odd.board.Germany.units.Germans.zeppelin = 1;
  odd.board.Germany.units.Martians = { infantry: 1 };
  const { game, unknown } = toOurs(odd, names, engine);
  assert.deepEqual(unknown.sort(), ['piece zeppelin', 'territory Atlantis']);
  assert.equal(game.zones.germany.owner, 'germany');
  assert.equal(game.zones.germany.units.filter((u) => u.owner === 'neutral').length, 1, 'a player we do not seat is drawn as neutral');
  assert.equal(game.zones.germany.units.filter((u) => u.owner === 'germany' && u.type === 'infantry').length, 11);
});

test('a later state does not carry the last one over', () => {
  const later = structuredClone(start);
  later.board.France = { sea: false, owner: 'Germans', units: { Germans: { infantry: 3, armour: 2 } } };
  later.step = { round: 2, name: 'russiansNonCombatMove', title: 'Non Combat Move', phase: 'move', player: 'Russians' };
  later.pus.Germans = 49;
  const { game } = toOurs(later, names, engine);
  assert.equal(game.zones.france.owner, 'germany');
  assert.equal(game.zones.france.factory, null, 'the factory that is no longer there');
  assert.deepEqual(counts(game.zones.france), { 'germany infantry': 3, 'germany tank': 2 });
  assert.equal(game.round, 2);
  assert.equal(game.order[game.turn], 'ussr');
  assert.equal(game.phase, 'noncombat');
  assert.equal(game.powers.germany.pus, 49);
});

test('the way back: our names to theirs', () => {
  assert.equal(theirUnit('tank'), 'armour');
  assert.equal(theirUnit('mech'), 'mech_infantry');
  assert.equal(theirUnit('aa'), 'aaGun');
  assert.equal(theirUnit('tactical'), 'tactical_bomber');
  assert.equal(theirUnit('infantry'), 'infantry');
  assert.equal(theirUnit('zeppelin'), null);
  assert.equal(ourUnit('armour'), 'tank');
  assert.equal(ourUnit('marine'), 'infantry');
  assert.equal(theirPower('germany'), 'Germans');
  assert.equal(theirPower('uk'), 'British');
  assert.equal(theirZone('france', names), 'France');
  assert.equal(theirZone('sz112', names), '112 Sea Zone');
  assert.equal(theirZone('sahara', names), null);
  assert.equal(ourZone('Paulau Island', names), 'palau');
  for (const [name, id] of Object.entries(names)) assert.equal(ourZone(theirZone(id, names), names), id, name);
  for (const [theirs, ours] of Object.entries(UNIT)) if (theirs !== 'marine') assert.equal(theirUnit(ours), theirs);
  assert.equal(new Set(Object.values(POWER)).size, 9);
});

test('Britain\'s place step, which the rules file names apart, is the place phase', () => {
  assert.equal(phaseOf({ phase: 'placeNoAirCheck', name: 'britishNoAirCheckPlace' }), 'place');
  assert.equal(phaseOf({ phase: 'place', name: 'germansPlace' }), 'place');
  assert.equal(phaseOf({ phase: 'placeBid', name: 'britishBidPlace' }), null, 'placing a bid before the game is no phase of a turn');
});

// ---- the map's sea symbols: a convoy zone says whose income enemy ships there threaten, which hangs on who is at war;
// a kamikaze zone says how many strikes Japan has left. Both were drawn from the wars and strikes of a new game.
test('the wars are the engine\'s: the map\'s game is at war with whom the engine says, and nobody else', () => {
  const war = [['Americans', 'Japanese'], ['Germans', 'UK_Pacific'], ['British', 'Germans'], ['Germans', 'Neutral_Allies'], ['Pirates', 'Russians'], ['Dutch', 'Germans']];
  const { game } = toOurs({ ...start, war }, names, engine);
  assert.equal(atWar(game, 'usa', 'japan'), true);
  assert.equal(atWar(game, 'germany', 'uk'), true, 'either of Britain\'s two players is Britain');
  assert.equal(atWar(game, 'germany', 'france'), false, 'a war of a new game that the engine does not have is not kept');
  assert.equal(game.war.length, 2, 'each pair once; neutrals, pirates and the Dutch are none of ours');
  const before = toOurs(start, names, engine).game;
  assert.equal(atWar(before, 'germany', 'france'), true, 'an engine that does not say leaves our own start');
});

test('a convoy symbol says whose income is threatened by the wars of now', () => {
  // a Japanese destroyer off the American west coast, before and after the two go to war
  const zone = Object.keys(names).find((n) => names[n] === 'sz10'), board = { ...start.board, [zone]: { ...start.board[zone], sea: true, units: { Japanese: { destroyer: 1 } } } };
  const raided = (war) => seaMarks(toOurs({ ...start, board, war }, names, engine).game).get('sz10').find((m) => m.kind === 'convoy').raided;
  assert.deepEqual(raided([['Germans', 'British']]), []);
  assert.deepEqual(raided([['Americans', 'Japanese']]), ['usa']);
});

test('a kamikaze symbol counts the strikes the engine says Japan has left', () => {
  const left = (strikes) => kamikazesLeft(toOurs({ ...start, strikes }, names, engine).game);
  assert.equal(left({ Japanese: { left: 4, zones: [], atBattles: true } }), 4);
  assert.equal(left({ Japanese: { left: 0, zones: [], atBattles: true } }), 0);
  assert.equal(left({}), 0, 'a game played without them has none');
  assert.equal(left(undefined), 6, 'an engine that does not say leaves our own start');
});

test('the host\'s switches come with the board, so that our computer players do not count on what is off', () => {
  const rules = (options) => getRules(toOurs({ ...start, options }, names, engine).game);
  assert.deepEqual([rules({ 'National Objectives': false, 'Scramble Rules In Effect': false }).bonuses, rules({ 'Scramble Rules In Effect': false }).scramble], [false, false]);
  assert.deepEqual([rules({ 'Scramble Rules In Effect': true }).bonuses, rules({ 'Scramble Rules In Effect': true }).scramble], [true, true], 'a file that lets nobody switch its objectives plays with them');
  assert.equal(rules(undefined).scramble, true);
});
