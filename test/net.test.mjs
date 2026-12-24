// A game link's connection (public/js/net.js Room), run against stand-ins for the browser's live socket, network
// and storage. A link to a game the server doesn't know says so and stops, instead of retrying on a blank screen
// (2026-12-22); a game that exists, or a server that can't be reached, keeps retrying as before.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const sockets = [];
class FakeSocket {
  constructor(url) { this.url = url; this.readyState = 0; sockets.push(this); }
  send(m) { (this.sent ??= []).push(m); }
  close() {}
  open() { this.readyState = 1; this.onopen?.(); }
  receive(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
}
const saved = new Map();
let info, asked;
globalThis.WebSocket = FakeSocket;
globalThis.location = new URL('https://front.example/g/abcdefg');
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)) };
globalThis.fetch = async (url) => { asked.push(String(url)); return info(); };
let page; // each test has its own, so a room left open by another doesn't hear it
const newPage = () => { page = globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' }); };
const { Room, rememberGame, recentGames } = await import('../public/js/net.js');

const settle = () => new Promise((r) => setImmediate(r));
const gone = () => new Response('No such game', { status: 404 });
const there = () => Response.json({ name: 'Old war', started: false });

beforeEach(() => { newPage(); sockets.length = 0; saved.clear(); asked = []; info = there; });

test('a link to a game the server does not know shows it as missing and stops trying', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  info = gone;
  const room = new Room('abcdefg');
  const heard = [];
  room.on((kind) => heard.push(kind));
  sockets[0].drop();
  await settle();
  assert.equal(room.status, 'missing');
  assert.equal(heard.at(-1), 'status');
  assert.deepEqual(asked, ['/api/games/abcdefg/info']);
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 1, 'no new connection after the server said there is no such game');
});

test('a game that needs a sign-in says so and stops trying', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  info = () => new Response('Sign in with Google to play.', { status: 401 });
  rememberGame('abcdefg', 'Old war');
  const room = new Room('abcdefg'), heard = [];
  room.on((kind) => heard.push(kind));
  sockets[0].drop();
  await settle();
  assert.equal(room.status, 'signin');
  assert.equal(heard.at(-1), 'status');
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 1);
  assert.equal(recentGames().length, 1, 'the game is still there, so it stays on the list');
});

test('a game open while its player signs out elsewhere asks for a sign-in instead of reconnecting for ever', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  sockets[0].open();
  sockets[0].receive({ t: 'state', room: { name: 'Old war' }, game: null });
  sockets[0].drop();
  await settle();
  assert.deepEqual([room.status, asked], ['offline', []], 'a dropped connection is simply made again');
  info = () => new Response('Sign in with Google to play.', { status: 401 });
  t.mock.timers.tick(500);
  sockets[1].drop(); // turned away
  await settle();
  assert.equal(room.status, 'signin');
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 2);
});

test('a missing game is taken off Your games, and the others stay', async () => {
  info = gone;
  rememberGame('zzzzzzz', 'Other war');
  rememberGame('abcdefg', 'Old war');
  new Room('abcdefg');
  sockets[0].drop();
  await settle();
  assert.deepEqual(recentGames().map((g) => g.id), ['zzzzzzz']);
});

test('a game deleted while its page is open says so at once, without trying to connect again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rememberGame('abcdefg', 'Old war');
  const room = new Room('abcdefg'), seen = [];
  room.on(() => seen.push(room.status));
  sockets[0].open();
  sockets[0].receive({ t: 'state', room: { name: 'Old war' }, game: null });
  const move = assert.rejects(room.send({ t: 'claim' }), /deleted/);
  sockets[0].onclose({ code: 4004 });
  await move; await settle();
  assert.deepEqual([room.status, room.deleted, recentGames(), asked], ['missing', true, [], []]);
  assert.ok(!seen.includes('offline'), 'no "Connection lost" on the way');
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 1);
});

test('a game that exists keeps reconnecting when its first connection drops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  sockets[0].drop();
  await settle();
  assert.equal(room.status, 'offline');
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
});

test('when the server cannot be reached at all, it keeps trying', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  info = () => { throw new TypeError('Failed to fetch'); };
  const room = new Room('abcdefg');
  sockets[0].drop();
  await settle();
  assert.equal(room.status, 'offline');
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
});

test('a connection that drops after the game loaded reconnects without asking whether it exists', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  sockets[0].open();
  sockets[0].receive({ t: 'state', room: { name: 'Old war', started: true }, game: { seq: 1 }, canUndo: false });
  sockets[0].drop();
  await settle();
  assert.deepEqual(asked, []);
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  assert.equal(room.status, 'offline');
});

test('leaving the page while the check is out does not reconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  sockets[0].drop();
  room.close();
  await settle();
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 1);
});

test('a page still open when the server moves to a new version knows it is out of date', () => {
  const room = new Room('abcdefg');
  const state = (v) => sockets.at(-1).receive({ t: 'state', v, room: { name: 'Old war', started: true }, game: { seq: 1 }, canUndo: false });
  state('one');
  state('one');
  state(undefined);
  assert.equal(room.outdated, false);
  state('two');
  assert.equal(room.outdated, true);
});

// A socket can die without a word: a phone asleep, a network changed (code review, 2026-12-22). So the page asks for a
// sign of life ("ping"; the server answers "pong") every half minute, and at once when it comes back into view.
const loaded = (s) => { s.open(); s.onmessage({ data: 'pong' }); s.receive({ t: 'state', room: { name: 'Old war', started: true }, game: { seq: 1 }, canUndo: false }); };
const show = (v) => { page.visibilityState = v; page.dispatchEvent(new Event('visibilitychange')); };
const pings = (s) => (s.sent ?? []).filter((m) => m === 'ping').length;

test('a connection that has gone quiet is replaced, and what was waiting on it is told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  loaded(sockets[0]);
  t.mock.timers.tick(30_000);
  assert.equal(pings(sockets[0]), 2, 'as it opened, and after half a minute');
  const waiting = room.act({ type: 'endPhase' });
  t.mock.timers.tick(8_000);
  await assert.rejects(waiting, /Connection lost/);
  assert.equal(room.status, 'offline');
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  loaded(sockets[1]);
  sockets[0].drop(); // the old one's close, at last
  assert.equal(room.status, 'online');
  t.mock.timers.tick(5_000);
  assert.equal(sockets.length, 2, 'and it changes nothing');
  room.close();
});

test('a connection that answers is kept', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  loaded(sockets[0]);
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(30_000); sockets[0].onmessage({ data: 'pong' }); }
  assert.equal(sockets.length, 1);
  room.close();
});

test('coming back to the page checks the connection at once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  loaded(sockets[0]);
  show('hidden');
  assert.equal(pings(sockets[0]), 1);
  show('visible');
  assert.equal(pings(sockets[0]), 2);
  t.mock.timers.tick(8_000);
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  room.close();
});

test('coming back to the page while it waits to reconnect does it now', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  loaded(sockets[0]);
  sockets[0].drop();
  show('visible');
  assert.equal(sockets.length, 2);
  t.mock.timers.tick(10_000);
  assert.equal(sockets.length, 2, 'once');
  room.close();
  show('visible');
  assert.equal(sockets.length, 2, 'and not after leaving');
});

test('the host\'s page asks who is here when it hasn\'t heard for a while, and only while it is being looked at', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const state = (isHost) => ({ t: 'state', room: { name: 'Old war', started: true, isHost }, game: { seq: 1 }, canUndo: false });
  const asks = (s) => (s.sent ?? []).filter((m) => m === '{"t":"who"}').length;
  const wait = (s, beats) => { for (let i = 0; i < beats; i++) { t.mock.timers.tick(30_000); s.onmessage({ data: 'pong' }); } };
  const host = new Room('abcdefg');
  loaded(sockets[0]); sockets[0].receive(state(true));
  wait(sockets[0], 5);
  assert.equal(asks(sockets[0]), 0);
  wait(sockets[0], 1);
  assert.equal(asks(sockets[0]), 1, 'after three minutes without news');
  sockets[0].receive(state(true));
  wait(sockets[0], 5);
  assert.equal(asks(sockets[0]), 1);
  show('hidden');
  wait(sockets[0], 20);
  assert.equal(asks(sockets[0]), 1, 'nobody is looking');
  show('visible');
  assert.equal(asks(sockets[0]), 2, 'back in view');
  host.close();
  const guest = new Room('abcdefg');
  loaded(sockets[1]); sockets[1].receive(state(false));
  wait(sockets[1], 20);
  assert.equal(asks(sockets[1]), 0, 'only the host can do anything about it');
  guest.close();
});

test('a server from before the heartbeat, which never answers, is left connected', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = new Room('abcdefg');
  sockets[0].open();
  t.mock.timers.tick(120_000);
  assert.equal(sockets.length, 1);
  room.close();
});

test('a new device learns from the seat what its player is called', (t) => {
  const room = new Room('abcdefg'); t.after(() => room.close());
  const state = (seats) => sockets[0].receive({ t: 'state', room: { name: 'War', started: false, seats }, game: null });
  sockets[0].open();
  state({ uk: { name: 'Bob', mine: false }, usa: null });
  assert.equal(localStorage.getItem('gf.name'), null, 'not from somebody else\'s seat');
  state({ uk: { name: 'Bob', mine: false }, usa: { name: 'Ann', mine: true } });
  assert.equal(localStorage.getItem('gf.name'), 'Ann');
  localStorage.setItem('gf.name', '');
  state({ uk: null, usa: { name: 'Commander', mine: true } });
  assert.equal(localStorage.getItem('gf.name'), '', 'what we call someone who gave no name isn\'t their name');
  localStorage.setItem('gf.name', 'Annie');
  state({ uk: null, usa: { name: 'Ann', mine: true } });
  assert.equal(localStorage.getItem('gf.name'), 'Annie', 'a name given here stays');
});

test('the first touch of the page in one\'s own turn tells the server its player is there, once a turn', () => {
  const room = new Room('abcdefg'), said = () => (sockets[0].sent ?? []).filter((m) => m[0] === '{').map((m) => JSON.parse(m)).filter((m) => m.t === 'seen');
  const state = (round, turn, mine, winner = null) => sockets[0].receive({ t: 'state', room: { name: 'War', seats: { germany: { mine } } }, game: { round, turn, order: ['germany', 'ussr'], winner } });
  const touch = (what = 'pointermove') => page.dispatchEvent(new Event(what));
  touch(); // nothing has loaded yet
  sockets[0].open(); touch();
  state(1, 1, true); touch(); // the Soviets' turn, and they aren't this player's
  state(2, 0, false); touch(); // somebody else's Germany
  assert.deepEqual(said(), []);
  state(2, 0, true); assert.deepEqual(said(), [], 'an open page alone says nothing');
  touch(); touch(); touch('keydown');
  assert.deepEqual(said(), [{ t: 'seen', turn: '2:0' }]);
  state(3, 0, true); touch('pointerdown');
  assert.deepEqual(said().map((m) => m.turn), ['2:0', '3:0']);
  state(4, 0, true, 'axis'); touch(); assert.equal(said().length, 2, 'not once the war is over');
  state(5, 0, true); room.close(); touch(); assert.equal(said().length, 2, 'nor once the page has moved on');
});
