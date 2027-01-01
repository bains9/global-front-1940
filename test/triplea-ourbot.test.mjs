// Our own computer players answering the TripleA engine's questions (triplea/ourbot.mjs): our planner plans a phase on
// a state built from TripleA's board, and each of its orders becomes an answer through the door.
// The fixtures are real replies of the Java program (test/fixtures/make-triplea-units.mjs makes them again).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/engine/board.js';
import * as index from '../public/engine/index.js';
import { botPhase, BOT_LEVELS } from '../public/engine/bot.js';
import { battleOdds } from '../public/engine/odds.js';
import { createOurBot, rngFor } from '../triplea/ourbot.mjs';
import { toRunnable, fromOurUnit } from '../triplea/ourstate.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const names = read('../public/play/names.json');
const fixture = (name) => read(`./fixtures/triplea-units-${name}.json`);
const start = fixture('start'), place = fixture('place');
const engine = { ...index, botPhase, BOT_LEVELS, battleOdds };
const newBot = (level = 'hard') => createOurBot({ engine, names, level });
const FACTORIES = ['factory_major', 'factory_minor', 'factory_upgrade'];
/** What our planner does with a state, asked the way the bot asks it. */
const planned = (state, level = 'hard') => botPhase(toRunnable(state, names, engine).game, { level, rng: rngFor(state) }).actions;
const theirCart = (cart) => Object.fromEntries(Object.entries(cart).map(([type, n]) => [fromOurUnit(type), n]));
const costOf = (q, buy) => Object.entries(buy).reduce((sum, [unit, n]) => sum + n * q.options.find((o) => o.unit === unit).cost, 0);
/** The start fixture, as if it were this player's purchase. */
function purchaseOf(player, pus) {
  const s = structuredClone(start);
  s.step = { ...s.step, player, name: `${player}Purchase` };
  s.question = { ...s.question, seat: player, pus };
  return s;
}
/** The state TripleA would show next: the same question again, with what the answer changed. */
const asked = (state, change) => ({ ...state, answered: state.answered + 1, question: { ...state.question, id: state.question.id + 1, ...change } });

test('with no question there is no answer, and a kind it has none for is left to the caller', () => {
  const bot = newBot();
  assert.equal(bot.answer({ ...start, question: null }), null);
  assert.equal(bot.answer({ ...start, question: { id: 3, kind: 'somethingNew', seat: 'Germans', last: null } }), null);
});

test('Germany buys what our planner buys', () => {
  const answer = newBot().answer(start);
  const cart = planned(start).filter((a) => a.type === 'buy').at(-1).units;
  assert.deepEqual(answer.buy, theirCart(cart));
  const cost = costOf(start.question, answer.buy);
  assert.ok(cost > 0 && cost <= start.question.pus, `cost ${cost} of ${start.question.pus}`);
  assert.equal(answer.repair, undefined);
});

test('the same position gives the same purchase', () => {
  assert.deepEqual(newBot().answer(start), newBot().answer(structuredClone(start)));
});

test('the UK buys a half at a time', () => {
  const europe = purchaseOf('British', 28), pacific = purchaseOf('UK_Pacific', 17);
  const orders = planned(europe).filter((a) => a.type === 'buy');
  const cartOf = (eco) => orders.filter((a) => a.economy === eco).at(-1)?.units ?? {};
  assert.ok(Object.keys(cartOf('europe')).length && Object.keys(cartOf('pacific')).length, 'our planner buys for both halves');
  const inEurope = newBot().answer(europe), inPacific = newBot().answer(pacific);
  assert.deepEqual(inEurope.buy, theirCart(cartOf('europe')));
  assert.deepEqual(inPacific.buy, theirCart(planned(pacific).filter((a) => a.type === 'buy' && a.economy === 'pacific').at(-1).units));
  assert.ok(costOf(europe.question, inEurope.buy) <= 28 && costOf(pacific.question, inPacific.buy) <= 17);
});

test('a damaged factory is repaired when our planner repairs', () => {
  const bombed = structuredClone(start);
  const factory = bombed.board.Germany.list.find((u) => u.type === 'factory_major');
  bombed.board.Germany.damage = { factory_major: 3 };
  bombed.question.damaged = [{ id: factory.id, type: 'factory_major', at: 'Germany', damage: 3, costEach: 1 }];
  const answer = newBot('hard').answer(bombed);
  assert.deepEqual(answer.repair, { [factory.id]: 3 });
  assert.ok(costOf(bombed.question, answer.buy) + 3 <= bombed.question.pus);
  assert.equal(newBot('easy').answer(bombed).repair, undefined, 'Easy does not repair');
});

test('what TripleA does not sell, or the seat cannot pay for, is left out of the cart', () => {
  const dear = structuredClone(start);
  dear.question.options = dear.question.options.filter((o) => o.unit !== 'armour').map((o) => (o.unit === 'infantry' ? { ...o, cost: 9 } : o));
  const answer = newBot().answer(dear);
  assert.equal(answer.buy.armour, undefined);
  assert.ok(costOf(dear.question, answer.buy) <= dear.question.pus);
});

test('a purchase TripleA refused is not sent again: the seat buys nothing', () => {
  const bot = newBot();
  const first = bot.answer(start);
  assert.deepEqual(bot.answer(asked(start, { last: 'refused: not enough PUs' })), { buy: {} });
  assert.equal(bot.refused.length, 1);
  assert.deepEqual(bot.refused[0], { round: 1, player: 'Germans', phase: 'purchase', order: first, reason: 'not enough PUs' });
});

test('placing sends each place in turn and then done', () => {
  const bot = newBot();
  let state = structuredClone(place);
  state.question.toPlace = { infantry: 10 };
  const sent = [];
  for (let i = 0; i < 30; i++) {
    const answer = bot.answer(state);
    sent.push(answer);
    if (answer.done) break;
    const left = { ...state.question.toPlace };
    for (const [unit, n] of Object.entries(answer.units)) { left[unit] -= n; if (!left[unit]) delete left[unit]; }
    state = asked(state, { last: `ok: ${JSON.stringify(answer.units)} placed`, toPlace: left });
  }
  assert.deepEqual(sent.at(-1), { done: true });
  const placements = sent.slice(0, -1);
  assert.ok(placements.length >= 1);
  assert.equal(placements.reduce((n, a) => n + a.units.infantry, 0), 10);
  for (const a of placements) {
    assert.deepEqual(Object.keys(a.units), ['infantry']);
    assert.ok(place.board[a.at].list.some((u) => FACTORIES.includes(u.type) && u.owner === 'Germans'), `${a.at} has a German factory`);
  }
  assert.equal(new Set(placements.map((a) => a.at)).size, placements.length, 'one answer for a place and a kind');
  assert.deepEqual(bot.refused, []);
});

test('ships are placed in the sea, by TripleA\'s name for it', () => {
  const bot = newBot();
  const state = structuredClone(place);
  state.question.toPlace = { transport: 1, infantry: 2 };
  const first = bot.answer(state);
  assert.deepEqual(first.units, { transport: 1 }, 'ships before the army');
  assert.match(first.at, /Sea Zone$/);
});

test('a refused placement is not sent again', () => {
  const bot = newBot();
  let state = structuredClone(place);
  state.question.toPlace = { transport: 1, infantry: 4 };
  const first = bot.answer(state);
  state = asked(state, { last: 'refused: Cannot place these units in 112 Sea Zone' });
  const second = bot.answer(state);
  assert.notDeepEqual(second, first);
  assert.deepEqual(Object.keys(second.units), ['infantry']);
  assert.deepEqual(bot.refused, [{ round: 1, player: 'Germans', phase: 'place', order: first, reason: 'Cannot place these units in 112 Sea Zone' }]);
  state = asked(state, { last: 'ok', toPlace: { transport: 1 } });
  assert.deepEqual(bot.answer(state), { done: true });
  assert.equal(bot.refused.length, 1);
});

test('a question from another step drops the plan', () => {
  const bot = newBot();
  const state = structuredClone(place);
  state.question.toPlace = { infantry: 3 };
  const first = bot.answer(state);
  // the next round's place step: the plan is made again, so the first placement is the same one
  const again = { ...structuredClone(state), step: { ...state.step, round: 2 }, answered: state.answered };
  assert.deepEqual(bot.answer(again), first);
});

// ---------- moves on land and in the air ----------
import { answersFor } from '../triplea/ourbot.mjs';
import { engineHome, startHost } from '../triplea/host.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const combat = fixture('combat'), noncombat = fixture('noncombat');
const theirUnits = (state) => Object.values(state.board).flatMap((t) => (t.list ?? []).map((u) => ({ ...u, at: Object.keys(state.board).find((n) => state.board[n] === t) })));
const kindOf = (game, u) => index.getRules(game).units[u.type].kind;
/** Units of ours of one kind standing in a zone, the mover's own. */
const mine = (game, zone, type) => game.zones[zone].units.filter((u) => u.owner === index.activePower(game) && u.type === type);

test('an attack by land becomes a move with its route and its units', () => {
  const plan = newBot().planOf(combat);
  const { game, ours } = toRunnable(combat, names, engine);
  const moves = plan.filter((p) => p.answer.from);
  assert.ok(moves.length >= 3, `${moves.length} moves planned`);
  const stood = new Map(theirUnits(combat).map((u) => [u.id, u.at])), seen = new Set();
  for (const { answer, ours: order } of moves) {
    assert.equal(order.type, 'move');
    assert.ok(combat.board[answer.from] && combat.board[answer.to], `${answer.from} to ${answer.to} are TripleA's names`);
    assert.ok(Array.isArray(answer.via) && answer.via.every((name) => combat.board[name]));
    assert.ok(answer.ids.length >= 1);
    for (const id of answer.ids) {
      assert.ok(stood.has(id), 'a TripleA id of a unit on the board');
      assert.ok(order.units.includes(ours[id]), 'one of the units our planner ordered');
      if (!seen.has(id)) assert.equal(stood.get(id), answer.from, 'it stands where the move begins');
      seen.add(id);
    }
    assert.equal(names[answer.to], order.to);
  }
  // replayed on our engine, the plan's orders move exactly the units the answers name
  let s = game;
  for (const { ours: order } of plan) if (order?.type === 'move') { try { s = index.applyAction(s, order); } catch { /* an order taken back later */ } }
  const moved = Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === 'germany' && u.spent > 0 && !u.on).map((u) => u.id);
  const named = new Set([...seen].map((id) => ours[id]));
  for (const id of moved) assert.ok(named.has(id), `unit ${id} moved in our replay and is named in an answer`);
});

test('an order that took two routes is two moves', () => {
  const { game, theirs } = toRunnable(combat, names, engine);
  // look for one: a land unit and a plane sent together from one place to another, each going its own way
  let found = null;
  search: for (const [zone, z] of Object.entries(game.zones)) {
    const tank = mine(game, zone, 'tank')[0] ?? mine(game, zone, 'mech')[0], plane = mine(game, zone, 'fighter')[0] ?? mine(game, zone, 'tactical')[0];
    if (!tank || !plane || !z.units.length) continue;
    for (const to of Object.keys(game.zones)) {
      const order = { type: 'move', units: [tank.id, plane.id], to };
      let after; try { after = index.applyAction(game, order); } catch { continue; }
      if ((after.turnInfo.moves ?? []).length === 2) { found = { order, tank, plane }; break search; }
    }
  }
  assert.ok(found, 'such an order exists on the start board');
  const answers = answersFor({ engine, names }, game, [found.order], theirs);
  assert.equal(answers.length, 2);
  assert.deepEqual(answers.flatMap((a) => a.answer.ids).sort(), [theirs[found.tank.id], theirs[found.plane.id]].sort());
  assert.notDeepEqual(answers[0].answer.via, answers[1].answer.via);
  for (const a of answers) { assert.equal(a.answer.ids.length, 1); assert.equal(names[a.answer.to], found.order.to); }
});

test('units of two kinds on one route are sent apart, ships first and planes last', () => {
  // (in the moves without fighting: our engine keeps a march into friendly land for then)
  const { game, theirs } = toRunnable(noncombat, names, engine);
  const from = names.Germany, to = names.Poland;
  const man = mine(game, from, 'infantry').find((u) => !u.spent), plane = mine(game, from, 'bomber')[0];
  const answers = answersFor({ engine, names }, game, [{ type: 'move', units: [plane.id, man.id], to }], theirs);
  assert.deepEqual(answers.map((a) => a.answer.ids), [[theirs[man.id]], [theirs[plane.id]]]);
  for (const a of answers) assert.deepEqual([a.answer.from, a.answer.to, a.answer.via], ['Germany', 'Poland', []]);
});

test('a bombing raid carries raid', () => {
  const { game, theirs } = toRunnable(combat, names, engine);
  const bomber = mine(game, names.Germany, 'bomber')[0];
  const order = { type: 'move', units: [bomber.id], to: names['United Kingdom'], raid: true };
  index.applyAction(game, order); // our engine takes it
  const [raid] = answersFor({ engine, names }, game, [order], theirs);
  assert.equal(raid.answer.raid, true);
  assert.deepEqual(raid.answer.ids, [theirs[bomber.id]]);
  assert.equal(raid.answer.to, 'United Kingdom');
  const [flight] = answersFor({ engine, names }, game, [{ ...order, raid: undefined }], theirs);
  assert.equal(flight.answer.raid, undefined);
});

test('an order our engine took back is not sent', () => {
  const { game, theirs } = toRunnable(noncombat, names, engine);
  const man = mine(game, names.Germany, 'infantry').find((u) => !u.spent);
  const order = { type: 'move', units: [man.id], to: names.Poland };
  const gone = index.applyAction(game, order);
  // stand-in for our engine's own taking back: the unit is home again after the second order
  const back = { ...engine, applyAction: (s, a) => (a.type === 'takeBack' ? game : index.applyAction(s, a)) };
  assert.equal(answersFor({ engine: back, names }, game, [order, { type: 'takeBack' }], theirs).length, 0);
  assert.equal(answersFor({ engine, names }, game, [order], theirs).length, 1);
  assert.equal(index.findUnit(gone, man.id)[1], names.Poland);
});

test('after the last order the seat says done', () => {
  const bot = newBot();
  const plan = bot.planOf(combat);
  let state = combat;
  const sent = [];
  for (let i = 0; i < 200; i++) {
    const answer = bot.answer(state);
    sent.push(answer);
    if (answer.done) break;
    state = asked(state, { last: 'ok: units moved' });
  }
  assert.deepEqual(sent.at(-1), { done: true });
  assert.deepEqual(sent.slice(0, -1), plan.map((p) => p.answer));
  assert.deepEqual(bot.refused, []);
});

test('a refused order is logged and the next is sent', () => {
  const bot = newBot();
  const plan = bot.planOf(combat);
  const first = bot.answer(combat);
  assert.deepEqual(first, plan[0].answer);
  const second = bot.answer(asked(combat, { last: 'refused: Not all units have enough movement' }));
  assert.deepEqual(second, plan[1].answer);
  assert.deepEqual(bot.refused, [{ round: 1, player: 'Germans', phase: 'combat', order: first, reason: 'Not all units have enough movement' }]);
});

test('the moves without fighting are planned from the board as it stands then', () => {
  const plan = newBot().planOf(noncombat);
  assert.ok(plan.length >= 1);
  const fought = new Set(noncombat.board.Yugoslavia.list.map((u) => u.id));
  for (const { answer } of plan) for (const id of answer.ids) assert.ok(!fought.has(id), 'a unit that fought stays where it is');
});

// ---------- with the Java program (set TRIPLEA_HOME or TRIPLEA_INSTALL, and JAVA_HOME) ----------
const home = engineHome();
const PLAYERS = ['Germans', 'Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'UK_Pacific', 'Italians', 'ANZAC', 'French'];
/** A new game at the door, every seat a person; runs `play(host, firstState)` and stops the program. */
async function withGame(play) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-ourbot-'));
  const host = await startHost({ ...home, work });
  try {
    await host.post('/start', { xml: home.xml, seats: Object.fromEntries(PLAYERS.map((p) => [p, 'person'])), seed: 20261226, options: { 'Tech Development': false } });
    return await play(host, await host.rest());
  } finally { await host.stop(); fs.rmSync(work, { recursive: true, force: true }); }
}
const send = async (host, state, reply) => {
  const taken = (await host.post('/answer', { id: state.question.id, answer: reply })).taken;
  assert.equal(taken, 'applied');
  return host.rest();
};

test('TripleA accepts Germany\'s first attack moves', { skip: !home && 'the Java program is not set up here' }, async () => {
  await withGame(async (host, first) => {
    const bot = newBot();
    let state = await send(host, first, bot.answer(first));
    assert.match(state.question.last ?? 'ok', /^ok/);
    while (state.question.kind !== 'move') state = await send(host, state, { done: true });
    let orders = 0;
    for (let i = 0; i < 300 && state.question.kind === 'move' && state.question.phase === 'combat'; i++) {
      const answer = bot.answer(state);
      if (!answer.done) orders++;
      state = await send(host, state, answer);
    }
    assert.notEqual(`${state.question.kind} ${state.question.phase ?? ''}`.trim(), 'move combat', 'the phase ended');
    const taken = orders - bot.refused.length;
    console.log(`  Germany's attack moves: ${orders} orders, ${taken} taken, ${bot.refused.length} refused${bot.refused.length ? `: ${[...new Set(bot.refused.map((r) => r.reason))].join(' | ')}` : ''}`);
    assert.ok(orders >= 3);
    assert.ok(taken >= orders * 0.75, `${taken} of ${orders} taken`);
  });
});

// ---------- moves by sea, and carriers ----------
/** A fixture as if it were this player's moves without fighting, with nothing moved yet. */
function quietMovesOf(player) {
  const s = structuredClone(start);
  s.step = { ...s.step, player, name: `${player}NonCombatMove`, phase: 'move' };
  s.question = { id: s.question.id, kind: 'move', seat: player, last: null, phase: 'noncombat', made: [] };
  return s;
}
/** The first value of `candidates` for which `tryIt` does not throw, with what it returned. */
function firstThatWorks(candidates, tryIt) {
  for (const c of candidates) { try { return [c, tryIt(c)]; } catch { /* not this one */ } }
  return [null, null];
}
/** Hand-made orders of ours for Germany: a man boards the troopship in the Baltic, it sails, and he lands. */
function ferry() {
  const state = quietMovesOf('Germans');
  const { game, theirs } = toRunnable(state, names, engine);
  const baltic = names['114 Sea Zone'];
  const man = mine(game, names.Germany, 'infantry')[0], ship = mine(game, baltic, 'transport')[0];
  const load = { type: 'move', units: [man.id], to: baltic };
  const loaded = index.applyAction(game, load);
  const seas = Object.keys(game.zones).filter((z) => index.isSeaZone(z) && z !== baltic), lands = Object.keys(game.zones).filter((z) => !index.isSeaZone(z) && z !== names.Germany);
  let sail, unload;
  for (const sea of seas) {
    let sailed; try { sailed = index.applyAction(loaded, { type: 'move', units: [ship.id, man.id], to: sea }); } catch { continue; }
    const [land] = firstThatWorks(lands, (to) => index.applyAction(sailed, { type: 'move', units: [man.id], to }));
    if (land) { sail = { type: 'move', units: [ship.id, man.id], to: sea }; unload = { type: 'move', units: [man.id], to: land }; break; }
  }
  assert.ok(sail && unload, 'a crossing our engine takes');
  return { state, game, theirs, man, ship, orders: [load, sail, unload] };
}

test('load, sail and unload become three kinds of move', () => {
  const { game, theirs, man, ship, orders } = ferry();
  const [load, sail, unload] = answersFor({ engine, names }, game, orders, theirs).map((a) => a.answer);
  assert.deepEqual(load, { from: 'Germany', to: '114 Sea Zone', via: [], ids: [theirs[man.id]], ship: theirs[ship.id] });
  assert.equal(sail.from, '114 Sea Zone');
  assert.deepEqual(sail.ids, [theirs[ship.id]], 'the ship alone is named: TripleA takes what is aboard along');
  assert.equal(names[sail.to], orders[1].to);
  assert.equal(sail.ship, undefined);
  assert.deepEqual([unload.from, names[unload.to], unload.ids, unload.ship], [sail.to, orders[2].to, [theirs[man.id]], undefined]);
});

test('units that board two ships are sent to each ship apart', () => {
  const state = quietMovesOf('Germans');
  // a second troopship in the Baltic
  const first = state.board['114 Sea Zone'].list.find((u) => u.type === 'transport');
  state.board['114 Sea Zone'].list.push({ ...first, id: 'zz-second-ship' });
  const { game, theirs } = toRunnable(state, names, engine);
  const men = mine(game, names.Germany, 'infantry').slice(0, 3);
  const orders = men.map((u) => ({ type: 'move', units: [u.id], to: names['114 Sea Zone'] }));
  const answers = answersFor({ engine, names }, game, orders, theirs).map((a) => a.answer);
  assert.equal(answers.length, 3);
  const ships = answers.map((a) => a.ship);
  assert.ok(ships.every(Boolean));
  assert.equal(new Set(ships).size, 2, 'two men on one ship, the third on the other, as our engine put them');
});

test('a carrier and its planes are sent apart, the carrier first', () => {
  const state = quietMovesOf('Japanese');
  const { game, theirs } = toRunnable(state, names, engine);
  const home = Object.keys(game.zones).find((z) => index.isSeaZone(z) && mine(game, z, 'carrier').length && game.zones[z].units.some((u) => u.owner === 'japan' && u.on && kindOf(game, u) === 'air'));
  const carrier = mine(game, home, 'carrier')[0], planes = game.zones[home].units.filter((u) => u.on === carrier.id);
  assert.ok(planes.length >= 1);
  const units = [carrier.id, ...planes.map((u) => u.id)];
  const [to] = firstThatWorks(Object.keys(game.zones).filter((z) => index.isSeaZone(z) && z !== home), (sea) => index.applyAction(game, { type: 'move', units, to: sea }));
  assert.ok(to);
  const answers = answersFor({ engine, names }, game, [{ type: 'move', units, to }], theirs).map((a) => a.answer);
  assert.equal(answers.length, 2);
  assert.deepEqual(answers[0].ids, [theirs[carrier.id]]);
  assert.deepEqual([...answers[1].ids].sort(), planes.map((u) => theirs[u.id]).sort());
  for (const a of answers) assert.equal(names[a.to], to);
});

test('orders that follow a refused boarding are dropped', () => {
  const { state, orders } = ferry();
  const bot = createOurBot({ engine: { ...engine, botPhase: () => ({ actions: orders }) }, names, level: 'hard' });
  const load = bot.answer(state);
  assert.ok(load.ship);
  const sail = bot.answer(asked(state, { last: 'refused: Not enough transports' }));
  assert.equal(sail.from, '114 Sea Zone', 'the ship still sails: it was never the one refused');
  assert.deepEqual(bot.answer(asked(state, { last: 'ok: 1 units moved' })), { done: true }, 'the landing of a man who never boarded is not sent');
  assert.deepEqual(bot.refused.map((r) => r.reason), ['Not enough transports', 'follows a refused order']);
  assert.equal(bot.refused[1].order.to, names && bot.refused[1].order.to);
  assert.deepEqual(bot.refused[1].order.ids, load.ids);
});

test('orders that follow a refused sailing are dropped too', () => {
  const { state, orders } = ferry();
  const bot = createOurBot({ engine: { ...engine, botPhase: () => ({ actions: orders }) }, names, level: 'hard' });
  bot.answer(state);
  const sail = bot.answer(asked(state, { last: 'ok: 1 units moved' }));
  assert.deepEqual(bot.answer(asked(state, { last: 'refused: Cannot move through there' })), { done: true }, 'what was aboard a ship that never sailed does not land');
  assert.deepEqual(bot.refused.map((r) => [r.reason, r.order.from]), [['Cannot move through there', sail.from], ['follows a refused order', sail.to]]);
});

test('Italy lands in Tunisia by our planner\'s orders', { skip: !home && 'the Java program is not set up here' }, async () => {
  await withGame(async (host, first) => {
    let state = first;
    const plain = (q) => (q.kind === 'purchase' ? { buy: {} } : q.kind === 'battle' ? { fight: q.battles[0].at, type: q.battles[0].type } : q.kind === 'losses' ? { suggested: true }
      : q.kind === 'retreat' ? { stay: true } : q.kind === 'confirm' ? { yes: true } : q.kind === 'pickPlace' ? { place: q.places[0] } : q.kind === 'pickUnits' ? { ids: [] } : { done: true });
    const italysMoves = (s) => s.question.seat === 'Italians' && s.question.kind === 'move' && s.question.phase === 'combat';
    for (let i = 0; i < 400 && !italysMoves(state); i++) state = await send(host, state, plain(state.question));
    assert.ok(italysMoves(state), 'Italy\'s attack moves were reached');
    // the landing of the acceptance run, as orders of ours: two men board, the troopship and the cruiser sail, the men land
    const { game } = toRunnable(state, names, engine);
    const italy = names['Northern Italy'], sz95 = names['95 Sea Zone'], sz94 = names['94 Sea Zone'];
    const men = [mine(game, italy, 'infantry')[0], mine(game, italy, 'artillery')[0]], ship = mine(game, sz95, 'transport')[0], cruiser = mine(game, sz95, 'cruiser')[0];
    const orders = [
      ...men.map((u) => ({ type: 'move', units: [u.id], to: sz95 })),
      { type: 'move', units: [ship.id, cruiser.id, ...men.map((u) => u.id)], to: sz94 },
      { type: 'move', units: men.map((u) => u.id), to: names.Tunisia },
    ];
    const bot = createOurBot({ engine: { ...engine, botPhase: () => ({ actions: orders }) }, names, level: 'hard' });
    assert.equal(bot.planOf(state).length, 4, 'two boardings, the sailing, the landing');
    for (let i = 0; i < 12 && italysMoves(state); i++) state = await send(host, state, bot.answer(state));
    assert.deepEqual(bot.refused, []);
    for (let i = 0; i < 60 && !(state.question.kind === 'move' && state.question.phase === 'noncombat'); i++) state = await send(host, state, plain(state.question));
    const tunisia = state.board.Tunisia;
    assert.ok(tunisia.owner === 'Italians' || tunisia.units.Italians, `the landing was made and fought: ${JSON.stringify(tunisia.units)}`);
    assert.ok(!state.board['94 Sea Zone'].list.some((u) => u.on), 'nobody is still aboard');
  });
});

// ---------- wars, and the battle step ----------
const WAR_ON_RUSSIA = { name: 'politicalActionAttachment_Axis_To_War_With_Russians', cost: 0, changes: [{ a: 'Germans', b: 'Russians', to: 'War' }, { a: 'Russians', b: 'British', to: 'Allied' }] };
const WAR_ON_NEUTRALS = { name: 'politicalActionAttachment_Axis_To_War_With_TrueNeutrals', cost: 0, changes: [{ a: 'Germans', b: 'Neutral_True', to: 'War' }, { a: 'Italians', b: 'Neutral_True', to: 'War' }] };
/** The start fixture, as Germany's politics step of a round. */
function politicsOf(round) {
  const s = structuredClone(start);
  s.step = { ...s.step, round, name: 'germansPolitics', phase: 'politics' };
  s.question = { id: 2, kind: 'politics', seat: 'Germans', last: null, actions: [WAR_ON_NEUTRALS, WAR_ON_RUSSIA] };
  return s;
}
/** A fixture in Germany's battle step, with some of its units sent into a place as attackers. */
function battleAt(site, pick, question) {
  const s = structuredClone(combat);
  s.step = { ...s.step, name: 'germansBattle', phase: 'battle' };
  const sent = [];
  for (const [from, type, n] of pick) {
    const list = s.board[from].list, going = list.filter((u) => u.owner === 'Germans' && u.type === type).slice(0, n);
    assert.equal(going.length, n, `${n} German ${type} in ${from}`);
    s.board[from].list = list.filter((u) => !going.includes(u));
    for (const u of going) { u.moved = 1; u.left = type === 'fighter' ? 3 : 0; s.board[site].list.push(u); sent.push(u); }
  }
  s.question = { id: 9, seat: 'Germans', last: null, site, battle: 'b-1', ...question(sent) };
  return s;
}

test('our planner\'s war becomes the political action', () => {
  const bot = newBot();
  const late = politicsOf(3);
  const wars = botPhase({ ...toRunnable(late, names, engine).game, phase: 'combat' }, { level: 'hard', rng: rngFor(late, 'combat') }).actions.filter((a) => a.type === 'declareWar');
  assert.deepEqual(wars.map((a) => a.target), ['ussr'], 'in its third round our Hard Germany goes to war with Russia');
  assert.deepEqual(bot.answer(late), { action: WAR_ON_RUSSIA.name });
  assert.deepEqual(bot.answer(asked(late, { last: `ok: ${WAR_ON_RUSSIA.name}`, actions: [WAR_ON_NEUTRALS] })), { done: true });
});

test('with no war to declare the seat says done', () => {
  assert.deepEqual(newBot().answer(politicsOf(1)), { done: true });
});

test('a war TripleA has no action for is passed over', () => {
  const late = politicsOf(3);
  late.question.actions = [WAR_ON_NEUTRALS];
  assert.deepEqual(newBot().answer(late), { done: true });
});

test('the attacker\'s losses keep the last land unit', () => {
  const state = battleAt('Yugoslavia', [['Greater Southern Germany', 'infantry', 1], ['Western Germany', 'fighter', 1]],
    (sent) => ({ kind: 'losses', hits: 1, dice: '', from: sent.map((u) => ({ id: u.id, type: u.type })), suggested: [sent[0].id], suggestedDamaged: [] }));
  const [man, fighter] = state.question.from;
  assert.deepEqual(newBot().answer(state), { killed: [fighter.id], damaged: [] }, 'the man stays, to take the land');
  // with two men, a man goes before the plane
  const two = battleAt('Yugoslavia', [['Greater Southern Germany', 'infantry', 2], ['Western Germany', 'fighter', 1]],
    (sent) => ({ kind: 'losses', hits: 1, dice: '', from: sent.map((u) => ({ id: u.id, type: u.type })), suggested: [], suggestedDamaged: [] }));
  const lost = newBot().answer(two);
  assert.equal(lost.killed.length, 1);
  assert.equal(two.question.from.find((u) => u.id === lost.killed[0]).type, 'infantry');
  assert.notEqual(man.id, fighter.id);
});

test('a fresh battleship takes a hit without sinking, and two hits sink it', () => {
  const sea = structuredClone(combat);
  sea.step = { ...sea.step, name: 'germansBattle', phase: 'battle' };
  const zone = Object.keys(sea.board).find((n) => sea.board[n].list?.some((u) => u.owner === 'Germans' && u.type === 'battleship'));
  const ship = sea.board[zone].list.find((u) => u.owner === 'Germans' && u.type === 'battleship');
  ship.moved = 1; ship.left = 1;
  const losses = (hits) => ({ ...sea, question: { id: 9, kind: 'losses', seat: 'Germans', last: null, site: zone, battle: 'b-1', hits, dice: '', from: [{ id: ship.id, type: 'battleship' }], suggested: [], suggestedDamaged: [] } });
  assert.deepEqual(newBot().answer(losses(1)), { killed: [], damaged: [ship.id] });
  assert.deepEqual(newBot().answer(losses(2)), { killed: [ship.id], damaged: [ship.id] });
});

test('a battle going badly is left, for the place offered that holds most of the seat\'s units', () => {
  const retreat = () => ({ kind: 'retreat', submerge: false, to: ['Holland Belgium', 'Western Germany'], text: 'Germans retreat?' });
  const badly = battleAt('France', [['Western Germany', 'infantry', 2]], retreat);
  const count = (name) => badly.board[name].list.filter((u) => u.owner === 'Germans' && !FACTORIES.includes(u.type) && !['airfield', 'harbour'].includes(u.type)).length;
  const fuller = count('Holland Belgium') >= count('Western Germany') ? 'Holland Belgium' : 'Western Germany';
  assert.deepEqual(newBot('hard').answer(badly), { to: fuller });
  assert.deepEqual(newBot('normal').answer(badly), { to: fuller });
  assert.deepEqual(newBot('easy').answer(badly), { stay: true }, 'Easy never retreats');
});

test('a battle going well is fought on', () => {
  const well = battleAt('France', [['Western Germany', 'infantry', 3], ['Western Germany', 'mech_infantry', 4], ['Holland Belgium', 'infantry', 4], ['Holland Belgium', 'armour', 3]],
    () => ({ kind: 'retreat', submerge: false, to: ['Holland Belgium', 'Western Germany'], text: 'Germans retreat?' }));
  // the French have been beaten down to their last man
  const french = well.board.France.list.filter((u) => u.owner !== 'Germans' && !FACTORIES.includes(u.type) && !['airfield', 'harbour'].includes(u.type));
  well.board.France.list = well.board.France.list.filter((u) => !french.slice(1).includes(u));
  assert.deepEqual(newBot('hard').answer(well), { stay: true });
});

test('submarines never dive', () => {
  const s = structuredClone(combat);
  s.step = { ...s.step, name: 'germansBattle', phase: 'battle' };
  s.question = { id: 9, kind: 'retreat', seat: 'Germans', last: null, site: '106 Sea Zone', battle: 'b-1', submerge: true, to: [], text: 'Submerge?' };
  assert.deepEqual(newBot().answer(s), { stay: true });
});

test('ships fire at a landing; where no enemy is, there is nothing to attack', () => {
  const battleStep = (about, at) => { const s = structuredClone(combat); s.step = { ...s.step, name: 'germansBattle', phase: 'battle' }; s.question = { id: 9, kind: 'confirm', seat: 'Germans', last: null, about, at, ...(about === 'bombard' ? { ships: { cruiser: 1 } } : {}) }; return s; };
  assert.deepEqual(newBot().answer(battleStep('bombard', '112 Sea Zone')), { yes: true });
  for (const about of ['attackSubs', 'attackTransports', 'attackUnits']) assert.deepEqual(newBot().answer(battleStep(about, '112 Sea Zone')), { yes: false }, 'no enemy is there on this board');
});

test('the first battle is fought, and after a refusal the next one', () => {
  const s = structuredClone(combat);
  s.step = { ...s.step, name: 'germansBattle', phase: 'battle' };
  s.question = { id: 9, kind: 'battle', seat: 'Germans', last: null, battles: [{ at: 'France', type: 'normal' }, { at: 'Yugoslavia', type: 'normal' }] };
  const bot = newBot();
  assert.deepEqual(bot.answer(s), { fight: 'France', type: 'normal' });
  assert.deepEqual(bot.answer(asked(s, { last: 'refused: Must fight battle in Yugoslavia first' })), { fight: 'Yugoslavia', type: 'normal' });
  assert.deepEqual(bot.answer(asked(s, { last: 'ok: fought at Yugoslavia', battles: [{ at: 'France', type: 'normal' }, { at: 'Normandy Bordeaux', type: 'normal' }] })), { fight: 'France', type: 'normal' });
  assert.equal(bot.refused.length, 1);
});

test('research is passed, and what it has no answer for is left to the caller', () => {
  const ask = (kind) => ({ ...combat, question: { id: 9, kind, seat: 'Germans', last: null } });
  assert.deepEqual(newBot().answer(ask('research')), { done: true });
  assert.equal(newBot().answer(ask('pickPlace')), null);
  assert.equal(newBot().answer(ask('pickUnits')), null);
});

test('a battle answer TripleA refused is not sent again: the caller\'s plain one goes', () => {
  const state = battleAt('Yugoslavia', [['Greater Southern Germany', 'infantry', 2]], (sent) => ({ kind: 'losses', hits: 1, dice: '', from: sent.map((u) => ({ id: u.id, type: u.type })), suggested: [], suggestedDamaged: [] }));
  const bot = newBot();
  assert.ok(bot.answer(state).killed.length === 1);
  assert.equal(bot.answer(asked(state, { last: 'refused: Wrong number of casualties' })), null);
  assert.equal(bot.refused.length, 1);
});

// ---------- found by the three-round run ----------
test('Britain places what it bought: its place step has a name of its own in the rules file', () => {
  const state = structuredClone(place);
  state.step = { ...state.step, player: 'British', name: 'britishNoAirCheckPlace', phase: 'placeNoAirCheck' };
  state.question = { ...state.question, seat: 'British', toPlace: { infantry: 2, artillery: 1 } };
  const bot = newBot();
  const first = bot.answer(state);
  assert.ok(first.at && first.units, `a placement, not ${JSON.stringify(first)}`);
  assert.ok(state.board[first.at].list.some((u) => FACTORIES.includes(u.type) && u.owner === 'British'), `${first.at} has a British factory`);
  const { game } = toRunnable(state, names, engine);
  assert.equal(game.phase, 'place');
  assert.deepEqual(game.powers.uk.unplaced, { infantry: 2, artillery: 1 });
});

test('the phase planned is the one the question is about, whatever the step is called', () => {
  const odd = (kind, more = {}) => { const s = structuredClone(start); s.step = { ...s.step, name: 'somethingNew', phase: 'somethingNew' }; s.question = { ...s.question, kind, ...more }; return toRunnable(s, names, engine).game.phase; };
  assert.equal(odd('purchase'), 'purchase');
  assert.equal(odd('place', { toPlace: {} }), 'place');
  assert.equal(odd('move', { phase: 'combat' }), 'combat');
  assert.equal(odd('move', { phase: 'noncombat' }), 'noncombat');
});

// ---------- found by the review of 26 December ----------
/** Germany's battle step, with a lone British troopship in two sea zones: one Germany sent a battleship to, one where a German submarine already was. */
function loneTransports() {
  const s = structuredClone(combat);
  s.step = { ...s.step, name: 'germansBattle', phase: 'battle' };
  const transport = Object.values(s.board).flatMap((t) => t.list ?? []).find((u) => u.owner === 'British' && u.type === 'transport');
  const from = Object.keys(s.board).find((n) => s.board[n].list?.some((u) => u.owner === 'Germans' && u.type === 'battleship'));
  const ship = s.board[from].list.find((u) => u.owner === 'Germans' && u.type === 'battleship');
  const sub = Object.keys(s.board).find((n) => s.board[n].sea && s.board[n].list?.length && s.board[n].list.every((u) => u.owner === 'Germans' && u.type === 'submarine'));
  const empty = Object.keys(s.board).find((n) => s.board[n].sea && !(s.board[n].list ?? []).length && n !== from);
  s.board[from].list = s.board[from].list.filter((u) => u !== ship);
  s.board[empty].list = [{ ...transport, id: 'lone-transport-1' }, { ...ship, moved: 2, left: 0 }];
  s.board[sub].list.push({ ...transport, id: 'lone-transport-2' });
  const ask = (at, about = 'attackTransports') => ({ ...s, question: { id: 20, kind: 'confirm', seat: 'Germans', last: null, about, at } });
  return { sent: empty, stood: sub, ask };
}

test('ships sent at a lone troopship or submarine attack it; ships that were there already leave it alone', () => {
  const { sent, stood, ask } = loneTransports();
  // our own engine says so from the board alone, with nothing remembered: it holds after a restart too
  assert.deepEqual(newBot().answer(ask(sent)), { yes: true }, 'a battleship was sent there: it attacks');
  assert.deepEqual(newBot().answer(ask(sent, 'attackSubs')), { yes: true });
  assert.deepEqual(newBot().answer(ask(stood)), { yes: false }, 'the submarine was there already: it lets the troopship be');
  assert.deepEqual(newBot().answer(ask('1 Sea Zone')), { yes: false }, 'nothing of the seat\'s is there');
});

test('a sea fight the plan chose for ships already there is still fought', () => {
  const { stood, ask } = loneTransports();
  const bot = createOurBot({ engine: { ...engine, botPhase: () => ({ actions: [{ type: 'seaFight', zone: names[stood], attack: true }] }) }, names, level: 'hard' });
  assert.deepEqual(bot.answer(combat), { done: true });
  assert.deepEqual(bot.answer(ask(stood)), { yes: true });
  const next = ask(stood);
  assert.deepEqual(bot.answer({ ...next, step: { ...next.step, round: 2 } }), { yes: false }, 'another turn: what the plan chose is forgotten');
});

test('the odds for a retreat are worked out over a fixed number of fights, never against the clock', () => {
  const seen = [];
  const bot = createOurBot({ engine: { ...engine, battleOdds: (game, zone, options) => { seen.push(options); return battleOdds(game, zone, options); } }, names, level: 'hard' });
  const badly = battleAt('France', [['Western Germany', 'infantry', 2]], () => ({ kind: 'retreat', submerge: false, to: ['Holland Belgium', 'Western Germany'], text: 'Germans retreat?' }));
  bot.answer(badly);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].runs, 40);
  assert.equal(seen[0].ms, Infinity, 'no time limit: the same battle gets the same number of fights every time');
});

test('looking at a plan changes nothing in the bot', () => {
  const { stood, ask } = loneTransports();
  const bot = createOurBot({ engine: { ...engine, botPhase: () => ({ actions: [{ type: 'seaFight', zone: names[stood], attack: true }] }) }, names, level: 'hard' });
  bot.planOf(combat);
  assert.deepEqual(bot.answer(ask(stood)), { yes: false }, 'only a plan that was played is remembered');
});
