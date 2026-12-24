// The server side of a game (src/worker.js, src/room.js), run for real against stand-ins for Cloudflare's storage and
// sockets: what a stranger can make it store, and how much (code review, 2026-12-22).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameRoom, worker, site, created, join, tables, HOST } from './site.mjs';

test('asking about a game that was never created stores nothing', async () => {
  const s = site();
  assert.equal((await s.get('/api/games/abcdefg/info')).status, 404);
  assert.equal((await s.get('/api/games/abcdefg/ws')).status, 404);
  assert.deepEqual(tables(s.rooms.get('abcdefg').ctx), []);
});

test('creating a game makes its tables, and a room that restarts finds its game again', async () => {
  const { entry, id } = await created();
  assert.deepEqual(tables(entry.ctx), ['kv', 'undo']);
  const again = new GameRoom(entry.ctx, {});
  assert.equal(again.meta.name, 'Test war');
  assert.equal(again.meta.id, id);
});

test('a page asking for a sign of life is answered without waking the room', async () => {
  const { entry } = await created();
  assert.deepEqual({ ...entry.ctx.auto }, { request: 'ping', response: 'pong' });
});

test('a game is created once', async () => {
  const { entry } = await created();
  const r = await entry.room.fetch(new Request('https://room/x/init', { method: 'POST', body: JSON.stringify({ id: 'x', name: 'Again' }) }));
  assert.equal(r.status, 409);
  assert.equal(entry.room.meta.name, 'Test war');
});

test('junk sent as a new game\'s options, ruleset or host is not kept', async () => {
  const { entry } = await created({ rules: 'constructor', options: { bonuses: false, junk: 'x'.repeat(2000), scramble: { a: 1 } }, token: { big: 'x' } });
  assert.deepEqual(entry.room.meta.options, { bonuses: false });
  assert.equal(entry.room.meta.rules, 'standard');
  assert.equal(entry.room.meta.host, null, 'the first to say hello becomes the host');
});

test('a new game\'s message has a size limit', async () => {
  const s = site();
  assert.equal((await s.post({ name: 'x', options: { junk: 'x'.repeat(20_000) } })).status, 413);
  assert.equal(s.rooms.size, 0, 'no room was opened for it');
});

test('something that isn\'t a request for a game doesn\'t crash the server', async () => {
  for (const body of ['null', '5', '[]', 'not json', '']) assert.equal((await site().post(body)).status, 200, body);
});

test('the lobby keeps only the options and rulesets the game has', async () => {
  const { entry } = await created();
  const { say, hello } = join(entry);
  await hello();
  await say({ t: 'settings', options: { bonuses: false, junk: 'x'.repeat(1000) } });
  assert.deepEqual(entry.room.meta.options, { bonuses: false });
  await say({ t: 'settings', rules: 'constructor' });
  assert.equal(entry.room.meta.rules, 'standard');
  await say({ t: 'settings', rules: 'lhtr' });
  assert.equal(entry.room.meta.rules, 'lhtr');
  assert.deepEqual(entry.room.meta.options, { bonuses: false }, 'kept, for a host who switches back');
});

test('only the nine powers are seats', async () => {
  const { entry } = await created();
  const { say, hello } = join(entry);
  await hello();
  for (const power of ['constructor', '__proto__', 'neutral', undefined]) for (const t of ['claim', 'release']) assert.equal((await say({ t, power }))[0].t, 'error', `${t} ${power}`);
  assert.deepEqual(entry.room.meta.seats, {});
});

test('a huge or unreadable message is dropped', async () => {
  const { entry } = await created();
  const { say, hello } = join(entry);
  await hello();
  await say({ t: 'chat', text: 'x'.repeat(200_000) });
  assert.deepEqual(entry.room.chat, []);
  for (const m of ['null', '5', '"hello"', '[]', '{', '']) await say(m);
  await say({ t: 'chat', text: 'still here' });
  assert.equal(entry.room.chat.length, 1);
});

test('a player isn\'t shown the server\'s own errors', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { entry } = await created();
  const { say, hello } = join(entry);
  await hello();
  entry.room.put = () => { throw new Error('secret detail'); };
  const [m] = await say({ t: 'claim', power: 'germany', rid: 4 });
  assert.equal(m.t, 'error');
  assert.equal(m.rid, 4);
  assert.doesNotMatch(m.msg, /secret/);
});

test('one address can start only so many games a minute', async () => {
  const s = site({ limit: (n) => n <= 2 }), from = { 'cf-connecting-ip': '192.0.2.7' };
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await s.post({ name: 'x', token: HOST }, from)).status);
  assert.deepEqual(codes, [200, 200, 429, 429]);
  assert.equal(s.rooms.size, 2);
  assert.deepEqual([...new Set(s.asked)], ['192.0.2.7']);
});

// ---- computer players ----
const NINE = ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'];
/** Cloudflare waking the room as it asked: the alarm is spent, then the room's own handler runs. */
async function wake(entry) { assert.notEqual(entry.ctx.alarm.at, null, 'the room asked to be woken'); entry.ctx.alarm.at = null; await entry.room.alarm(); }
/** A started game where the host plays `people` and the computer the rest. */
async function withComputers(people, level = 'easy', rules = 'standard') {
  const { entry } = await created({ rules });
  const host = join(entry);
  await host.hello();
  for (const p of NINE) await host.say(people.includes(p) ? { t: 'claim', power: p } : { t: 'bot', power: p, level });
  await host.say({ t: 'start' });
  return { entry, ...host };
}

test('the host gives seats to the computer and takes them back; nobody else does', async () => {
  const { entry } = await created();
  const host = join(entry), guest = join(entry, 'g'.repeat(36));
  await host.hello(); await guest.hello();
  await host.say({ t: 'bot', power: 'japan', level: 'easy' });
  assert.equal(entry.room.meta.seats.japan.bot, 'easy');
  assert.deepEqual(entry.room.publicSeats(HOST).japan, { name: 'Computer (Easy)', mine: false, online: true, bot: 'easy' });
  await host.say({ t: 'bot', power: 'japan', level: 'hard' });
  assert.equal(entry.room.meta.seats.japan.bot, 'hard', 'the level can be changed');
  for (const m of [{ t: 'bot', power: 'italy', level: 'easy' }, { t: 'bot', power: 'japan', level: 'easy' }, { t: 'release', power: 'japan' }, { t: 'claim', power: 'japan' }]) {
    assert.equal((await guest.say(m)).at(-1).t, 'error', JSON.stringify(m));
  }
  assert.equal(entry.room.meta.seats.japan.bot, 'hard');
  await guest.say({ t: 'claim', power: 'italy' });
  assert.match((await host.say({ t: 'bot', power: 'italy', level: 'easy' })).at(-1).msg, /free the seat first/, 'a person\'s seat isn\'t taken from under them');
  await host.say({ t: 'release', power: 'japan' });
  assert.equal(entry.room.meta.seats.japan, undefined);
});

test('only the nine powers and the three levels can be given to the computer', async () => {
  const { entry } = await created();
  const { say, hello } = join(entry);
  await hello();
  for (const power of ['constructor', '__proto__', 'toString', 'atlantis', null, 7]) assert.equal((await say({ t: 'bot', power, level: 'easy' })).at(-1).t, 'error', String(power));
  for (const level of ['constructor', '__proto__', 'impossible', null, undefined, {}]) assert.equal((await say({ t: 'bot', power: 'japan', level })).at(-1).t, 'error', String(level));
  assert.deepEqual(entry.room.meta.seats, {});
});

test('a game always has a person in it, so computers never play on alone', async () => {
  const { entry } = await created();
  const { say, hello } = join(entry);
  await hello();
  for (const power of NINE) await say({ t: 'bot', power, level: 'easy' });
  assert.match((await say({ t: 'start' })).at(-1).msg, /needs a person/);
  assert.equal(entry.room.game, null);
  const g = await withComputers(['france']);
  await g.say({ t: 'release', power: 'france' });
  assert.match((await g.say({ t: 'bot', power: 'france', level: 'easy' })).at(-1).msg, /needs a person/);
});

test('the computers play up to a person\'s turn, one wake-up each, and then the room sleeps', async () => {
  const { entry, say } = await withComputers(['usa', 'france']);
  const { room } = entry;
  for (const [i, next] of ['ussr', 'japan', 'usa'].entries()) {
    await wake(entry);
    assert.equal(room.game.order[room.game.turn], next, `after ${i + 1} wake-ups`);
  }
  assert.equal(entry.ctx.alarm.at, null, 'nothing is scheduled while a person is to move');
  assert.equal(room.game.phase, 'purchase');
  assert.equal(room.undoCount(), 0, 'a person can\'t take back a computer\'s turn');
  assert.ok(room.game.log.some((l) => l.p === 'japan'), 'its turn is in the log');
  assert.equal(new GameRoom(entry.ctx, {}).game.turn, room.game.turn, 'and saved');
  const refused = await say({ t: 'act', seq: room.game.seq - 1, action: { type: 'endPhase' } });
  assert.match(refused.at(-1).msg, /Out of date/);
  for (let i = 0; i < 6 && room.game.order[room.game.turn] === 'usa'; i++) await say({ t: 'act', seq: room.game.seq, action: { type: 'endPhase', confirm: true } });
  assert.equal(room.game.order[room.game.turn], 'china');
  assert.notEqual(entry.ctx.alarm.at, null, 'ending a person\'s turn wakes the next computer');
});

test('nobody can give a computer\'s orders for it', async () => {
  const { entry, say } = await withComputers(['france']);
  const m = await say({ t: 'act', seq: entry.room.game.seq, action: { type: 'endPhase' } });
  assert.match(m.at(-1).msg, /It's Germany's turn/);
  assert.equal(entry.room.game.phase, 'purchase');
});

test('a computer that can\'t finish its turn gives up its seat and says so, without the server\'s own words', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { entry } = await withComputers(['france']);
  entry.room.game = { ...entry.room.game, zones: null }; // nothing the computer could play
  await wake(entry);
  assert.equal(entry.room.meta.seats.germany, undefined);
  assert.equal(entry.ctx.alarm.at, null);
  const said = entry.room.chat.at(-1).text;
  assert.match(said, /Germany's turn.*free/);
  assert.doesNotMatch(said, /undefined|null|propert/i);
});

test('a computer\'s turn that got lost is asked for again when somebody opens the game', async () => {
  const { entry } = await withComputers(['france']);
  entry.ctx.alarm.at = null; // Cloudflare gave up on the wake-up
  const again = { ctx: entry.ctx, room: new GameRoom(entry.ctx, {}) };
  await join(again).hello();
  assert.notEqual(entry.ctx.alarm.at, null);
});

// ---- the computer stands in for a player who has gone ----
const ANN = 'a'.repeat(36), AXIS = ['germany', 'japan', 'italy'];
/** A started game: Ann has the Axis, the host the rest. */
async function withAnn() {
  const { entry } = await created();
  const host = join(entry), ann = join(entry, ANN);
  await host.hello(); await ann.hello('Ann');
  for (const p of NINE) await (AXIS.includes(p) ? ann : host).say({ t: 'claim', power: p });
  await host.say({ t: 'start' });
  return { entry, room: entry.room, host, ann };
}
const said = (got) => got.filter((m) => m.t === 'error').map((m) => m.msg).join();

test('the host hands every seat of a player who has gone to the computer, and the game goes on', async () => {
  const { entry, room, host, ann } = await withAnn();
  await ann.leave();
  await host.say({ t: 'standIn', power: 'germany', level: 'normal' });
  for (const p of AXIS) assert.equal(room.meta.seats[p].bot, 'normal', p);
  assert.match(room.chat.at(-1).text, /Germany, Japan and Italy for Ann/);
  await wake(entry);
  assert.equal(room.game.order[room.game.turn], 'ussr');
  assert.equal(new GameRoom(entry.ctx, {}).meta.seats.japan.for.name, 'Ann', 'and saved');
});

test('the computer can\'t be put in a seat whose player is connected', async () => {
  const { room, host, ann } = await withAnn();
  assert.match(said(await host.say({ t: 'standIn', power: 'germany', level: 'easy' })), /Ann is connected/);
  ann.ws.heard = new Date(Date.now() - 60_000);
  assert.match(said(await host.say({ t: 'standIn', power: 'germany', level: 'easy' })), /Ann is connected/, 'heard from a minute ago');
  assert.equal(room.meta.seats.germany.token, ANN);
  assert.equal(room.publicSeats(HOST, room.online()).germany.online, true);
  ann.ws.heard = new Date(Date.now() - 600_000); // the laptop is asleep: its connection was never closed
  assert.equal(room.publicSeats(HOST, room.online()).germany.online, false);
  assert.equal(said(await host.say({ t: 'standIn', power: 'germany', level: 'easy' })), '');
  assert.equal(room.meta.seats.germany.bot, 'easy');
});

test('a player who comes back takes their own seats back, and nobody else can', async () => {
  const { entry, room, host, ann } = await withAnn();
  await ann.leave();
  await host.say({ t: 'standIn', power: 'germany', level: 'easy' });
  const guest = join(entry, 'g'.repeat(36)), back = join(entry, ANN);
  await guest.hello('Gus'); await back.hello('Annie');
  assert.match(said(await guest.say({ t: 'back' })), /No seat is being kept/);
  assert.match(said(await guest.say({ t: 'claim', power: 'japan' })), /taken/);
  assert.equal(room.publicSeats(ANN).japan.yours, true);
  assert.deepEqual(room.publicSeats(HOST).japan, { name: 'Computer (Easy)', mine: false, online: true, bot: 'easy', for: 'Ann', yours: false });
  await back.say({ t: 'back' });
  assert.deepEqual(AXIS.map((p) => room.meta.seats[p]), AXIS.map(() => ({ token: ANN, name: 'Annie' })));
  assert.match(room.chat.at(-1).text, /Annie is back/);
  entry.ctx.alarm.at = null;
  await room.alarm(); // the computer's wake-up was already asked for: it finds Ann's seat and leaves it alone
  assert.equal(room.game.order[room.game.turn], 'germany');
  assert.equal(said(await back.say({ t: 'act', seq: room.game.seq, action: { type: 'buy', units: { infantry: 1 } } })), '');
});

test('only the host can call the computer in, only in a game under way, and only for one of the nine and the three levels', async () => {
  const { entry, room, host, ann } = await withAnn();
  const guest = join(entry, 'g'.repeat(36));
  await guest.hello('Gus');
  await ann.leave();
  assert.match(said(await guest.say({ t: 'standIn', power: 'germany', level: 'easy' })), /Only the host/);
  for (const power of ['constructor', '__proto__', 'atlantis', null, 7]) assert.notEqual(said(await host.say({ t: 'standIn', power, level: 'easy' })), '', String(power));
  for (const level of ['constructor', '__proto__', 'impossible', null, {}]) assert.notEqual(said(await host.say({ t: 'standIn', power: 'germany', level })), '', String(level));
  assert.equal(room.meta.seats.germany.token, ANN);
  const early = (await created()).entry, h = join(early), a = join(early, ANN);
  await h.hello(); await a.hello('Ann');
  await a.say({ t: 'claim', power: 'japan' }); await a.leave();
  assert.match(said(await h.say({ t: 'standIn', power: 'japan', level: 'easy' })), /hasn't started/);
});

test('a player\'s seats aren\'t handed over when that would leave only computers', async () => {
  const { entry } = await withComputers(['france']), { room } = entry;
  const { say, hello } = join(entry, 'n'.repeat(36));
  await hello('New host');
  room.meta.host = 'n'.repeat(36);
  entry.ctx.sockets.splice(0, 1); // the one player has gone
  assert.match(said(await say({ t: 'standIn', power: 'france', level: 'easy' })), /needs a person/);
  assert.equal(room.meta.seats.france.token, HOST);
});

test('changing the level of a computer that stands in keeps the seat for its player', async () => {
  const { room, host, ann } = await withAnn();
  await ann.leave();
  await host.say({ t: 'standIn', power: 'germany', level: 'easy' });
  await host.say({ t: 'bot', power: 'japan', level: 'hard' });
  assert.equal(room.meta.seats.japan.bot, 'hard');
  assert.equal(room.meta.seats.japan.for.name, 'Ann');
});

test('no page is ever sent another player\'s token', async () => {
  const { room, host, ann } = await withAnn();
  await ann.leave();
  const got = await host.say({ t: 'standIn', power: 'germany', level: 'easy' });
  assert.ok(got.some((m) => m.t === 'state'));
  assert.ok(!JSON.stringify(got).includes(ANN));
  assert.ok(!JSON.stringify(room.publicSeats(null)).includes(ANN));
});

test('a page can tell two players of the same name apart', async () => {
  const { room, ann } = await withAnn();
  await ann.say({ t: 'name', name: 'Host' });
  const seats = room.publicSeats(null), of = (p) => seats[p].player;
  assert.deepEqual(NINE.filter((p) => of(p) === of('germany')), AXIS);
  assert.deepEqual(NINE.filter((p) => of(p) === of('ussr')), NINE.filter((p) => !AXIS.includes(p)));
});

test('a page can ask who is here, and only it is answered', async () => {
  const { host, ann } = await withAnn();
  await ann.say({ t: 'chat', text: '' }); // empties what she has been sent
  const got = await host.say({ t: 'who' });
  assert.deepEqual(got.map((m) => m.t), ['state']);
  ann.ws.heard = new Date(Date.now() - 600_000);
  assert.equal((await host.say({ t: 'who' }))[0].room.seats.germany.online, false);
});

test('a whole game starts and takes orders through the room', async () => {
  const { entry } = await created({ rules: 'lhtr' });
  const { say, hello } = join(entry);
  await hello();
  for (const p of ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france']) await say({ t: 'claim', power: p });
  await say({ t: 'start' });
  assert.equal(entry.room.game.phase, 'purchase');
  const refused = await say({ t: 'act', seq: entry.room.game.seq, action: { type: 'buy', units: { constructor: 1 } } });
  assert.match(refused[0].msg, /isn't available/);
  await say({ t: 'act', seq: entry.room.game.seq, action: { type: 'buy', units: { infantry: 2 } } });
  assert.equal(entry.room.game.powers.germany.bought.infantry, 2);
  assert.equal(entry.room.undoCount(), 1);
  await say({ t: 'act', seq: entry.room.game.seq, action: { type: 'undo' } });
  assert.deepEqual(entry.room.game.powers.germany.bought, {});
  assert.equal(new GameRoom(entry.ctx, {}).game.phase, 'purchase', 'and it is all still there after a restart');
});

test('somebody who floods the chat is stopped for a while, and nobody else is', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { entry } = await created(), ann = join(entry), bob = join(entry, 'k'.repeat(36));
  await ann.hello('Ann'); await bob.hello('Bob');
  for (let i = 0; i < 8; i++) await ann.say({ t: 'chat', text: `line ${i}` });
  const [m] = await ann.say({ t: 'chat', text: 'one more' });
  assert.equal(m.t, 'error'); assert.match(m.msg, /wait a few seconds/i);
  assert.equal(entry.room.chat.length, 8);
  await bob.say({ t: 'chat', text: 'hello' }); assert.equal(entry.room.chat.length, 9);
  t.mock.timers.tick(11_000);
  await ann.say({ t: 'chat', text: 'sorry' }); assert.equal(entry.room.chat.at(-1).text, 'sorry');
});
