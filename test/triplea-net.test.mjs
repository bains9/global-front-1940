// How the play page reaches its server (public/play/net.js): the bridge on this computer, or a game's room on the site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netFor, gameOf, roomSocket } from '../public/play/net.js';

/** A stand-in for fetch that keeps what it was asked and answers from a list. */
function fetcher(replies = []) {
  const asked = [];
  const f = async (path, init = {}) => {
    asked.push({ path, method: init.method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const r = replies.shift() ?? { status: 200, json: { ok: true } };
    if (r.down) throw new TypeError('fetch failed');
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (r.json === undefined) throw new SyntaxError('not json'); return r.json; } };
  };
  return { f, asked };
}

test('a game is named in the address by its seven letters, and by nothing else', () => {
  assert.equal(gameOf('?g=abc2345'), 'abc2345');
  assert.equal(gameOf('?as=Anna&g=abc2345'), 'abc2345');
  assert.equal(gameOf('?g=abc234%35'), 'abc2345', 'however it is written, what is used is the seven plain letters');
  for (const s of ['', '?g=', '?g=ABC2345', '?g=abc23456', '?g=../x', '?g=abc234/5', '?game=abc2345']) assert.equal(gameOf(s), null, s);
});

test('at the bridge the page calls the bridge\'s own addresses, and says who it is by name', async () => {
  const { f, asked } = fetcher(), net = netFor({ search: '?as=Anna' }, { fetcher: f, token: () => 'k'.repeat(36) });
  assert.equal(net.mode, 'bridge');
  assert.equal(net.game, null);
  await net.look(12, 3); await net.answer(5, { done: true }, 'Anna'); await net.ask({ id: 5, what: 'odds' }); await net.back('Anna');
  await net.seat('Germans', 'our-hard'); await net.begin('/api/new', { seats: {} });
  assert.deepEqual(asked.map((a) => `${a.method} ${a.path}`), ['GET /api/game?log=12&events=3', 'POST /api/answer', 'POST /api/ask', 'POST /api/back', 'POST /api/seat', 'POST /api/new']);
  assert.deepEqual(asked[1].body, { id: 5, answer: { done: true }, as: 'Anna' });
  assert.deepEqual(asked[3].body, { as: 'Anna' });
  assert.ok(asked.every((a) => !('x-gf-token' in a.headers)), 'the browser\'s key is the site\'s business, not the bridge\'s');
});

test('going back into the phase before is the same call, told apart by one word', async () => {
  const bridge = fetcher(), room = fetcher();
  await netFor({ search: '?as=Anna' }, { fetcher: bridge.f, token: () => null }).back('Anna', true);
  await netFor({ search: '?g=abc2345' }, { fetcher: room.f, token: () => 'k'.repeat(36) }).back('Anna', true);
  assert.deepEqual([bridge.asked[0].path, bridge.asked[0].body], ['/api/back', { as: 'Anna', earlier: true }]);
  assert.deepEqual([room.asked[0].path, room.asked[0].body], ['/api/games/abc2345/t/back', { earlier: true }]);
});

test('in a game\'s room the page calls that game, with the browser\'s key and no name', async () => {
  const { f, asked } = fetcher(), net = netFor({ search: '?g=abc2345' }, { fetcher: f, token: () => 'k'.repeat(36) });
  assert.equal(net.mode, 'room');
  assert.equal(net.game, 'abc2345');
  await net.look(0, 0); await net.answer(5, { done: true }, 'Anna'); await net.ask({ id: 5, what: 'odds' }); await net.back('Anna');
  assert.deepEqual(asked.map((a) => `${a.method} ${a.path}`), ['GET /api/games/abc2345/t/game?log=0&events=0', 'POST /api/games/abc2345/t/answer', 'POST /api/games/abc2345/t/ask', 'POST /api/games/abc2345/t/back']);
  assert.deepEqual(asked[1].body, { id: 5, answer: { done: true } }, 'who it is from is the server\'s to know, not the page\'s to say');
  assert.deepEqual(asked[3].body, {});
  assert.ok(asked.every((a) => a.headers['x-gf-token'] === 'k'.repeat(36)));
  await assert.rejects(net.seat('Germans', 'our-hard'), /lobby|room/i, 'seats change through the room\'s own way');
  assert.equal(asked.length, 4);
});

test('what goes wrong is said in the server\'s words, or plainly when there are none', async () => {
  const { f } = fetcher([{ status: 403, json: { error: 'That is for whoever plays Germany.' } }, { status: 500 }, { down: true }, { status: 200 }]);
  const net = netFor({ search: '?g=abc2345' }, { fetcher: f });
  await assert.rejects(net.answer(1, {}), (e) => e.status === 403 && e.message === 'That is for whoever plays Germany.');
  await assert.rejects(net.look(0, 0), (e) => e.status === 500 && /could not be read|went wrong/.test(e.message));
  await assert.rejects(net.look(0, 0), (e) => /cannot reach/.test(e.message));
  await assert.rejects(net.look(0, 0), (e) => /could not be read/.test(e.message), 'a page of the site in place of an answer is no answer');
});

/** A stand-in for the browser's WebSocket, and for time. */
function sockets() {
  const made = [], timers = [];
  class Socket {
    constructor(url) { this.url = url; this.sent = []; this.readyState = 0; made.push(this); }
    send(m) { this.sent.push(m === 'ping' ? m : JSON.parse(m)); }
    hear(text) { this.onmessage?.({ data: text }); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen?.(); }
    get(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
    drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
  }
  return { made, timers, Socket, later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } };
}
const open = (s, more = {}) => roomSocket({ game: 'abc2345', token: 'k'.repeat(36), name: 'Anna', loc: { protocol: 'https:', host: 'front.example' }, Socket: s.Socket, later: s.later, ...more });

test('the page\'s line to its room says hello, and every word of the room\'s is a nudge to look', async () => {
  const s = sockets(), pokes = [], status = [];
  const line = open(s, { onPoke: (m) => pokes.push(m.war?.asked ?? null), onStatus: (x) => status.push(x) });
  assert.equal(s.made[0].url, 'wss://front.example/api/games/abc2345/ws');
  s.made[0].open();
  assert.deepEqual(s.made[0].sent, [{ t: 'hello', token: 'k'.repeat(36), name: 'Anna' }]);
  s.made[0].get({ t: 'state', room: { seats: {} }, war: { asked: 'Germans' }, rid: null });
  s.made[0].get({ t: 'chat', chat: [] });
  s.made[0].get({ t: 'state', room: { seats: {} }, war: { asked: 'Russians' }, rid: null });
  assert.deepEqual(pokes, ['Germans', 'Russians'], 'a state is a nudge; chat is not');
  assert.deepEqual(status, ['open']);
  line.close();
});

test('chat comes down the line apart from the game, and a refusal nobody waits for is passed on', () => {
  const s = sockets(), pokes = [], chats = [], errors = [];
  const line = open(s, { onPoke: () => pokes.push(1), onChat: (m) => chats.push(m), onError: (text) => errors.push(text) });
  s.made[0].open();
  s.made[0].get({ t: 'chat', chat: [{ at: 1, name: 'Anna', power: 'germany', text: 'hello' }] });
  s.made[0].get({ t: 'chat', line: { at: 2, name: 'Ben', power: null, text: 'hi' } });
  assert.deepEqual(chats, [{ t: 'chat', chat: [{ at: 1, name: 'Anna', power: 'germany', text: 'hello' }] }, { t: 'chat', line: { at: 2, name: 'Ben', power: null, text: 'hi' } }]);
  assert.deepEqual(pokes, [], 'chat is no reason to look at the game again');
  // a chat message is told, not asked: the room's refusal of one has nobody waiting for it
  line.tell({ t: 'chat', text: 'x' });
  assert.deepEqual(s.made[0].sent.at(-1), { t: 'chat', text: 'x' });
  s.made[0].get({ t: 'error', msg: 'That\'s a lot of messages: wait a few seconds.' });
  assert.deepEqual(errors, ['That\'s a lot of messages: wait a few seconds.']);
  line.close();
});

test('the line says once when the site has moved to a newer version than this page was opened on', () => {
  const s = sockets(), status = [];
  const line = open(s, { onStatus: (x) => status.push(x) });
  s.made[0].open();
  s.made[0].get({ t: 'state', v: 'aaa', room: {}, rid: null });
  s.made[0].get({ t: 'state', v: 'aaa', room: {}, rid: null });
  s.made[0].get({ t: 'state', room: {}, rid: null }); // a room that tells no version says nothing about it
  assert.deepEqual(status, ['open'], 'the same version, or none, is no news');
  // a new version goes up: the room starts again, the line is dropped and opened again, and the room's word has the new one
  s.made[0].drop();
  s.timers.at(-1).fn();
  s.made[1].open();
  s.made[1].get({ t: 'state', v: 'bbb', room: {}, rid: null });
  s.made[1].get({ t: 'state', v: 'ccc', room: {}, rid: null });
  assert.deepEqual(status, ['open', 'offline', 'open', 'outdated'], 'said once, however many versions later');
  line.close();
});

test('something said to the room is answered: done, or refused in the room\'s words', async () => {
  const s = sockets(), line = open(s);
  s.made[0].open();
  const done = line.say({ t: 'back' }), refused = line.say({ t: 'standIn', power: 'ussr', level: 'hard' });
  const [, a, b] = s.made[0].sent;
  assert.equal(a.t, 'back'); assert.equal(b.t, 'standIn'); assert.notEqual(a.rid, b.rid);
  s.made[0].get({ t: 'error', msg: 'Bob is connected.', rid: b.rid });
  s.made[0].get({ t: 'state', room: {}, rid: a.rid });
  await done;
  await assert.rejects(refused, /Bob is connected/);
  line.close();
  await assert.rejects(line.say({ t: 'back' }), /not connected/i);
});

test('a line that drops is opened again, a little later each time; a game that is gone is not called again', async () => {
  const s = sockets(), status = [];
  const calls = () => s.timers.filter((x) => x.ms < 10_000); // the timers for opening it again (the others ask for a sign of life)
  open(s, { onStatus: (x) => status.push(x) });
  s.made[0].open();
  s.made[0].drop();
  assert.equal(calls().length, 1);
  calls()[0].fn();
  assert.equal(s.made.length, 2);
  s.made[1].drop(); // never opened
  assert.ok(calls()[1].ms > calls()[0].ms, 'longer the second time');
  calls()[1].fn();
  s.made[2].open();
  assert.deepEqual(s.made[2].sent[0].t, 'hello');
  s.made[2].drop(4004);
  assert.equal(calls().length, 2, 'deleted: no more calls');
  assert.deepEqual(status, ['open', 'offline', 'offline', 'open', 'missing']);
  const t = sockets(), seen = [];
  open(t, { onStatus: (x) => seen.push(x) });
  t.made[0].open(); t.made[0].drop(4001);
  assert.deepEqual(seen, ['open', 'signin']);
  assert.equal(t.timers.filter((x) => x.ms < 10_000).length, 0, 'signed out: the page has to sign in first');
});

test('what was being said when the line dropped is not left waiting for ever', async () => {
  const s = sockets(), line = open(s);
  s.made[0].open();
  const said = line.say({ t: 'back' });
  s.made[0].drop();
  await assert.rejects(said, /connection/i);
});

test('the line asks for a sign of life every so often; one that falls silent is opened again', async () => {
  const s = sockets(), status = [];
  open(s, { onStatus: (x) => status.push(x) });
  s.made[0].open();
  assert.equal(s.timers.length, 1, 'the first sign of life is asked for later');
  assert.ok(s.timers[0].ms >= 10_000);
  s.timers[0].fn();
  assert.equal(s.made[0].sent.at(-1), 'ping', 'the same word the room answers without waking');
  const patience = s.timers.find((t, i) => i > 0 && t.ms <= 15_000);
  assert.ok(patience, 'and an answer is waited for, a while');
  s.made[0].hear('pong');
  patience.fn();
  assert.deepEqual(status, ['open'], 'answered in time: nothing happens');
  assert.equal(s.made.length, 1);
  // the next time round nothing comes back: a laptop that slept, a line that died without saying so
  const beat = s.timers.findLast((t) => t.ms >= 10_000);
  beat.fn();
  assert.equal(s.made[0].sent.filter((m) => m === 'ping').length, 2);
  s.timers.findLast((t) => t.ms <= 15_000).fn();
  assert.deepEqual(status, ['open', 'offline']);
  s.timers.at(-1).fn(); // and it is opened again
  assert.equal(s.made.length, 2);
});

test('a player\'s "try again" is asked of the room, and never of the bridge', async () => {
  const { f, asked } = fetcher(), room = netFor({ search: '?g=abc2345' }, { fetcher: f }), bridge = netFor({ search: '' }, { fetcher: f });
  await room.look(3, 1, true); await room.look(3, 1); await bridge.look(3, 1, true);
  assert.deepEqual(asked.map((a) => a.path), ['/api/games/abc2345/t/game?log=3&events=1&again=1', '/api/games/abc2345/t/game?log=3&events=1', '/api/game?log=3&events=1']);
});

// ---- speed: fewer calls from the page (27 December)
test('in a room a look can ask to be quick; the bridge is never asked that', async () => {
  const { f, asked } = fetcher(), room = netFor({ search: '?g=abc2345' }, { fetcher: f }), bridge = netFor({ search: '' }, { fetcher: f });
  await room.look(3, 1, false, true); await room.look(3, 1, true, true); await room.look(3, 1, false, false); await bridge.look(3, 1, false, true);
  assert.deepEqual(asked.map((a) => a.path), ['/api/games/abc2345/t/game?log=3&events=1&quick=1', '/api/games/abc2345/t/game?log=3&events=1&again=1&quick=1', '/api/games/abc2345/t/game?log=3&events=1', '/api/game?log=3&events=1']);
});

test('in a room an answer says where the page has the record, so that the game can come back with it', async () => {
  const { f, asked } = fetcher(), room = netFor({ search: '?g=abc2345' }, { fetcher: f }), bridge = netFor({ search: '' }, { fetcher: f });
  await room.answer(5, { done: true }, 'Anna', { log: 40, events: 7 });
  await room.answer(6, { done: true }, 'Anna');
  await bridge.answer(5, { done: true }, 'Anna', { log: 40, events: 7 });
  assert.deepEqual(asked.map((a) => a.body), [{ id: 5, answer: { done: true }, log: 40, events: 7 }, { id: 6, answer: { done: true } }, { id: 5, answer: { done: true }, as: 'Anna' }]);
});

test('several asks about one question: one call to a room, one after another to the bridge, the replies in order either way', async () => {
  const list = [{ what: 'reach', from: 'Germany', units: { infantry: 2 } }, { what: 'reach', from: 'Germany', units: { armour: 1 } }];
  const one = fetcher([{ status: 200, json: { id: 5, replies: [{ id: 5, reach: ['a'] }, { id: 5, reach: ['b'] }] } }]);
  const room = netFor({ search: '?g=abc2345' }, { fetcher: one.f });
  assert.deepEqual(await room.asks(5, list), [{ id: 5, reach: ['a'] }, { id: 5, reach: ['b'] }]);
  assert.deepEqual(one.asked.map((a) => [a.path, a.body]), [['/api/games/abc2345/t/ask', { id: 5, asks: list }]]);
  const two = fetcher([{ status: 200, json: { id: 5, reach: ['a'] } }, { status: 200, json: { id: 5, reach: ['b'] } }]);
  const bridge = netFor({ search: '' }, { fetcher: two.f });
  assert.deepEqual(await bridge.asks(5, list), [{ id: 5, reach: ['a'] }, { id: 5, reach: ['b'] }]);
  assert.deepEqual(two.asked.map((a) => [a.path, a.body]), [['/api/ask', { id: 5, ...list[0] }], ['/api/ask', { id: 5, ...list[1] }]]);
  // a refusal is the server's own, with its status, as for a single ask
  const no = fetcher([{ status: 409, json: { error: 'that question is not open now' } }]);
  await assert.rejects(netFor({ search: '?g=abc2345' }, { fetcher: no.f }).asks(5, list), (e) => e.status === 409 && /not open/.test(e.message));
  // a room that answers with something else (an older server) is not taken for an answer
  const odd = fetcher([{ status: 200, json: { id: 5, reach: [] } }]);
  await assert.rejects(netFor({ search: '?g=abc2345' }, { fetcher: odd.f }).asks(5, list), /could not be read/);
  assert.deepEqual(await room.asks(5, []), [], 'nothing to ask, nothing sent');
  assert.equal(one.asked.length, 1);
  // more than a room takes in one call go in as many calls as it takes
  const many = Array.from({ length: 20 }, (_, i) => ({ what: 'reach', n: i }));
  const big = fetcher([{ status: 200, json: { id: 5, replies: many.slice(0, 16).map((a) => ({ n: a.n })) } }, { status: 200, json: { id: 5, replies: many.slice(16).map((a) => ({ n: a.n })) } }]);
  assert.deepEqual(await netFor({ search: '?g=abc2345' }, { fetcher: big.f }).asks(5, many), many.map((a) => ({ n: a.n })));
  assert.deepEqual(big.asked.map((a) => a.body.asks.length), [16, 4]);
});
