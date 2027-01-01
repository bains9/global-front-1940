// The game room's own container as its engine (src/engine.js, containerEngine): Cloudflare Containers, one for each game
// that is being played. A stand-in container over a stand-in door takes the place of the real thing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containerEngine, engineFor } from '../src/engine.js';
import { Refused } from '../src/keeper.js';
import { fakeContainer } from './fakedoor.mjs';
import { created, join, HOST, GameRoom } from './site.mjs';
import { ORDER } from '../public/engine/powers.js';

const quick = { sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) };

test('the container is started once, with no way out to the internet, and waited for until its program answers', async () => {
  const c = await fakeContainer({ slow: 3 });
  try {
    const engine = containerEngine({ container: c, ...quick });
    assert.equal(await engine.health(), null, 'nothing is running yet');
    assert.equal(c.starts.length, 0, 'and asking does not start it');
    await engine.up();
    assert.deepEqual(c.starts, [{ enableInternet: false }]);
    assert.deepEqual(await engine.health(), { ok: true, started: false });
    await engine.up();
    assert.equal(c.starts.length, 1, 'a second asking starts no second one');
    assert.deepEqual(c.idle, [600_000], 'it is put away after ten idle minutes, said once');
    assert.ok(c.ports.every((p) => p === 8080));
    assert.ok(c.hosts.every((h) => h === 'localhost:8080'), 'under the name the Java door takes calls by');
  } finally { await c.close(); }
});

test('where the room names the image, it names the size too', async () => {
  const c = await fakeContainer({ images: { engine: 'registry.cloudflare.com/acct/gf-engine@sha256:abc' } });
  try {
    await containerEngine({ container: c, size: 'standard-2', ...quick }).up();
    assert.deepEqual(c.starts, [{ enableInternet: false, image: 'registry.cloudflare.com/acct/gf-engine@sha256:abc', instance: 'standard-2' }]);
  } finally { await c.close(); }
});

test('calls go through the port, and a refusal comes back in the door\'s own words', async () => {
  const c = await fakeContainer();
  try {
    const engine = containerEngine({ container: c, ...quick });
    await assert.rejects(engine.call('GET', '/state?log=0'), (e) => e instanceof Refused && e.status === 409 && e.message === 'The engine is not running.', 'not started: nothing is sent');
    assert.deepEqual(c.hosts, []);
    await engine.up();
    await assert.rejects(engine.call('POST', '/answer', { id: 1, answer: {} }), (e) => e instanceof Refused && e.status === 409 && e.message === 'not started');
    await engine.call('POST', '/start', { xml: 'x', seats: {} });
    assert.deepEqual(await engine.health(), { ok: true, started: true });
    assert.equal((await engine.call('GET', '/state?log=7')).question.id, 1);
    assert.deepEqual(c.door.stateQueries, ['?log=7']);
  } finally { await c.close(); }
});

test('a container that is running while nothing inside it listens is not taken for ready, and is not left running', async () => {
  const c = await fakeContainer({ never: true });
  try {
    const engine = containerEngine({ container: c, startMs: 60, ...quick });
    await assert.rejects(engine.up(), (e) => e instanceof Refused && e.status === 502 && /could not be started/.test(e.message));
    assert.equal(c.starts.length, 1);
    assert.equal(c.destroyed, 1, 'nothing listens in it: it is not kept, to be paid for and waited on again');
    assert.equal(c.running, false);
    assert.equal(await engine.health(), null);
    await assert.rejects(engine.up(), (e) => e instanceof Refused && e.status === 502);
    assert.equal(c.starts.length, 2, 'the next try starts a fresh one');
    assert.equal(c.doubles, 0, 'and never a second beside one that is running');
  } finally { await c.close(); }
});

test('a container that stops while it is waited for is not waited out', async () => {
  const c = await fakeContainer({ never: true });
  c.start = (options) => { c.starts.push(options); c.running = true; setTimeout(() => { c.running = false; }, 20); }; // it fails to start, and Cloudflare says so
  try {
    const t0 = Date.now();
    await assert.rejects(containerEngine({ container: c, startMs: 30_000, ...quick }).up(), (e) => e instanceof Refused && e.status === 502 && /could not be started/.test(e.message));
    assert.ok(Date.now() - t0 < 5000, `not the whole half minute (${Date.now() - t0} ms)`);
    assert.equal(c.destroyed, 0, 'there is nothing left to destroy');
  } finally { await c.close(); }
});

test('a container that cannot be started at all is a plain refusal', async () => {
  const c = await fakeContainer();
  c.start = () => { throw new Error('no capacity in this region'); };
  try {
    await assert.rejects(containerEngine({ container: c, ...quick }).up(), (e) => e instanceof Refused && e.status === 502 && /could not be started/.test(e.message) && !/capacity/.test(e.message));
  } finally { await c.close(); }
});

test('putting it away stops the program and destroys the container; what is not running is left alone', async () => {
  const c = await fakeContainer();
  try {
    const engine = containerEngine({ container: c, ...quick });
    await engine.down();
    assert.equal(c.destroyed, 0);
    await engine.up();
    await engine.call('POST', '/start', { xml: 'x', seats: {} });
    await engine.down();
    assert.equal(c.doors[0].stops, 1, 'the program was asked to stop');
    assert.equal(c.destroyed, 1);
    assert.equal(c.running, false);
    assert.equal(await engine.health(), null);
    await engine.up();
    assert.equal(c.starts.length, 2, 'and can be started afresh');
    assert.deepEqual(c.idle, [600_000, 600_000], 'with its idle time said again');
  } finally { await c.close(); }
});

test('an engine made over a container that is already running says the idle time again when asked to keep it', async () => {
  const c = await fakeContainer(), idle = await fakeContainer();
  try {
    await containerEngine({ container: c, ...quick }).up(); // the room's first life
    const again = containerEngine({ container: c, ...quick }); // its next: Cloudflare forgets the idle time when a room leaves memory
    await again.keep();
    assert.deepEqual(c.idle, [600_000, 600_000]);
    await again.health(); await again.up();
    assert.deepEqual(c.idle, [600_000, 600_000], 'once is enough for that life');
    await containerEngine({ container: idle, ...quick }).keep();
    assert.deepEqual(idle.idle, [], 'nothing is said of a container that is not running');
    c.setInactivityTimeout = async () => { throw new Error('not now'); };
    await containerEngine({ container: c, ...quick }).keep(); // a room must come to life whatever Cloudflare answers
    c.setInactivityTimeout = () => new Promise(() => {}); // or does not answer at all: the room holds everything back while it waits
    await Promise.race([containerEngine({ container: c, ...quick }).keep(), new Promise((_, no) => setTimeout(() => no(new Error('the room would never come to life')), 400))]);
  } finally { await c.close(); await idle.close(); }
});

test('told when the program was last used, a room that comes back says the time that is left, not a fresh ten minutes', async () => {
  const c = await fakeContainer();
  const T = 1_800_000_000_000, at = { now: () => T };
  try {
    await containerEngine({ container: c, ...quick, ...at }).up();
    const again = containerEngine({ container: c, ...quick, ...at }); // woken for a turn email, four minutes after the last move
    await again.keep(T - 4 * 60_000);
    assert.equal(c.idle.at(-1), 6 * 60_000, 'the six minutes the container is still owed');
    await again.health();
    assert.equal(c.idle.at(-1), 600_000, 'and the game using its program is ten minutes again');
    assert.equal(c.idle.length, 3);
    await containerEngine({ container: c, ...quick, ...at }).keep(T - 25 * 60_000);
    assert.equal(c.idle.at(-1), 30_000, 'long overdue: half a minute, for the page that woke the room to ask for its game');
    await containerEngine({ container: c, ...quick, ...at }).keep(T + 5000);
    assert.equal(c.idle.at(-1), 600_000, 'never more than the ten minutes');
  } finally { await c.close(); }
});

test('which engine a room gets: the house where one is named, its own container where the server says so, else none', async () => {
  const c = await fakeContainer();
  try {
    const ctx = { container: c };
    assert.equal(engineFor({}, 'abcdefg', ctx), null);
    assert.equal(engineFor({ ENGINE: 'container' }, 'abcdefg', {}), null, 'a room with no container has no engine');
    assert.equal(engineFor({ ENGINE: 'container' }, 'abcdefg'), null);
    assert.equal(engineFor({ ENGINE: 'container' }, '../../x', ctx), null);
    const own = engineFor({ ENGINE: 'container' }, 'abcdefg', ctx);
    await own.up();
    assert.equal(c.starts.length, 1, 'the room\'s own container');
    const house = engineFor({ ENGINE: 'container', ENGINE_URL: 'http://127.0.0.1:1' }, 'abcdefg', ctx);
    assert.equal(await house.health(), null);
    await assert.rejects(house.up(), (e) => e instanceof Refused);
    assert.equal(c.starts.length, 1, 'where a house is named it is the house, and the container is left alone');
  } finally { await c.close(); }
});

// ---- in a room
const BOB = 'k'.repeat(36);
async function table(c, body = { engine: 'triplea' }) {
  const s = await created(body, { vars: { ENGINE: 'container', ENGINE_XML: '/opt/gf/rules/ww2_g40_balanced.xml' }, room: (ctx) => { ctx.container = c; } });
  const ann = join(s.entry), bob = join(s.entry, BOB);
  await ann.hello('Ann'); await bob.hello('Bob');
  for (const p of ORDER) await (p === 'germany' ? ann.say({ t: 'claim', power: p }) : p === 'ussr' ? bob.say({ t: 'claim', power: p }) : ann.say({ t: 'bot', power: p, level: s.entry.room.meta.engine ? 't-fast' : 'easy' }));
  const json = async (who, what, body2) => {
    const r = what === 'game' ? await s.get(`/api/games/${s.id}/t/game?log=0`, { 'x-gf-token': who }) : await s.send(`/api/games/${s.id}/t/${what}`, body2 ?? {}, { 'x-gf-token': who });
    return { status: r.status, json: await r.json() };
  };
  return { ...s, ann, bob, room: s.entry.room, json };
}

test('a TripleA game\'s room starts its own container when the war starts, and plays through it', async () => {
  const c = await fakeContainer({ slow: 2 });
  const quiet = console.log; console.log = () => {};
  try {
    const t = await table(c);
    assert.equal(t.room.meta.engine, 'triplea');
    assert.equal((await (await t.get('/api/me')).json()).triplea, true);
    assert.equal(c.starts.length, 0, 'not in the lobby');
    const got = await t.ann.say({ t: 'start' });
    assert.equal(got.find((m) => m.t === 'error')?.msg ?? null, null);
    assert.equal(c.starts.length, 1);
    assert.equal(c.starts[0].enableInternet, false);
    assert.equal(c.door.startBodies[0].xml, '/opt/gf/rules/ww2_g40_balanced.xml');
    assert.equal(c.door.startBodies[0].seats.Germans, 'person');
    assert.equal((await t.json(HOST, 'answer', { id: 1, answer: { buy: {} } })).json.taken, 'applied');
    assert.equal(t.room.get('t:kept').answered, 1);
  } finally { console.log = quiet; await c.close(); }
});

test('a container Cloudflare has put away under a waiting game is started again from the room\'s save, and the answer applied once', async () => {
  const c = await fakeContainer();
  const quiet = console.log; console.log = () => {};
  try {
    const t = await table(c);
    await t.ann.say({ t: 'start' });
    await t.json(HOST, 'answer', { id: 1, answer: { buy: {} } });
    const save = t.room.get('t:kept').save;
    await c.destroy(); // idle for ten minutes, or the room was put to sleep: Cloudflare stops it
    assert.equal(c.running, false);
    const r = await t.json(HOST, 'answer', { id: 2, answer: { done: true } });
    assert.equal(r.json.taken, 'applied');
    assert.equal(c.starts.length, 2);
    assert.equal(c.door.startBodies[0].save, save, 'from the room\'s own save');
    assert.deepEqual(c.door.answers, [{ id: 2, answer: { done: true } }]);
    assert.equal(t.room.get('t:kept').answered, 2);
  } finally { console.log = quiet; await c.close(); }
});

test('a room that comes back to life for a page alone keeps the container its waiting game runs in', async () => {
  const c = await fakeContainer();
  const quiet = console.log; console.log = () => {};
  try {
    const t = await table(c);
    await t.ann.say({ t: 'start' });
    const said = c.idle.length, asked = c.hosts.length;
    // The room leaves memory while Germany thinks. A page's socket brings it back: nothing is asked of the program, and
    // Cloudflare would stop a container whose room has not said how long to keep it.
    new GameRoom(t.entry.ctx, t.env);
    await Promise.all(t.entry.ctx.blocked);
    assert.equal(c.idle.length, said + 1);
    assert.ok(c.idle.at(-1) > 590_000 && c.idle.at(-1) <= 600_000, `the war has just started, so nearly all of the ten minutes is left: ${c.idle.at(-1)}`);
    assert.equal(c.hosts.length, asked, 'without a call to the program');
    // Four minutes on, the room is woken for the turn email: the container is owed six minutes, not ten more.
    t.room.put('t:used', Date.now() - 4 * 60_000);
    new GameRoom(t.entry.ctx, t.env);
    await Promise.all(t.entry.ctx.blocked);
    assert.ok(Math.abs(c.idle.at(-1) - 6 * 60_000) < 5000, `six minutes left: ${c.idle.at(-1)}`);
    assert.equal(c.hosts.length, asked);
  } finally { console.log = quiet; await c.close(); }
});

// 29 December, the overnight game on Cloudflare: Germany's turn was played for three minutes after the start, the room
// came back to life as the page closed, and the container was put away ten minutes after the START, not after the turn.
test('a room that comes back to life after a turn was played owes the container ten minutes from the last answer, not from the start', async () => {
  const c = await fakeContainer();
  const quiet = console.log, real = Date.now; console.log = () => {};
  let later = 0; Date.now = () => real() + later;
  try {
    const t = await table(c);
    await t.ann.say({ t: 'start' });
    later += 100_000; // Germany thinks, then buys
    assert.equal((await t.json(HOST, 'answer', { id: 1, answer: { buy: {} } })).json.taken, 'applied');
    later += 75_000; // and a minute on ends the phase
    assert.equal((await t.json(HOST, 'answer', { id: 2, answer: { done: true } })).json.taken, 'applied');
    assert.ok(Date.now() - t.room.get('t:used') < 31_000, `the room knows the program was used just now: ${Math.round((Date.now() - t.room.get('t:used')) / 1000)} s ago`);
    later += 12_000; // the page closes, and its socket brings the room back to life
    new GameRoom(t.entry.ctx, t.env);
    await Promise.all(t.entry.ctx.blocked);
    assert.ok(c.idle.at(-1) > 550_000, `nearly all of the ten minutes is left: ${c.idle.at(-1)}`);
  } finally { console.log = quiet; Date.now = real; await c.close(); }
});

test('a room with an ordinary game says nothing to the container it never uses, however often it comes to life', async () => {
  const c = await fakeContainer();
  try {
    const t = await table(c, {});
    c.running = true; // even one left running by mistake
    new GameRoom(t.entry.ctx, t.env);
    await Promise.all(t.entry.ctx.blocked);
    assert.deepEqual(c.idle, []);
  } finally { await c.close(); }
});

test('an ordinary game never starts a container, though its room has one', async () => {
  const c = await fakeContainer();
  try {
    const t = await table(c, {});
    assert.equal(t.room.meta.engine, undefined);
    await t.ann.say({ t: 'start' });
    assert.equal(t.room.meta.started, true);
    await t.ann.say({ t: 'act', seq: t.room.game.seq, action: { type: 'endPhase', confirm: true } });
    for (let i = 0; i < 3 && t.entry.ctx.alarm.at !== null; i++) { t.entry.ctx.alarm.at = null; await t.room.alarm(); }
    assert.equal((await t.get(`/api/games/${t.id}/t/game`)).status, 409);
    assert.equal(c.starts.length, 0);
    assert.deepEqual(c.hosts, [], 'nothing was ever sent its way');
  } finally { await c.close(); }
});

// ---- 27 December: looks and asks no longer ask "are you there" first, so the idle time is said when the game uses its program at all
test('a room back in memory says the whole ten minutes as soon as its game uses the program: a look or an ask is enough', async () => {
  for (const [what, body] of [['game'], ['ask', { id: 1, what: 'reach' }]]) {
    const c = await fakeContainer();
    const quiet = console.log; console.log = () => {};
    try {
      const t = await table(c);
      await t.ann.say({ t: 'start' });
      // Four minutes on the room has left memory and is woken by a page: six minutes are left, and that is what it says.
      t.room.put('t:used', Date.now() - 4 * 60_000);
      const again = new GameRoom(t.entry.ctx, t.env);
      await Promise.all(t.entry.ctx.blocked);
      assert.ok(Math.abs(c.idle.at(-1) - 6 * 60_000) < 5000, `six minutes left: ${c.idle.at(-1)}`);
      const said = c.idle.length, n = c.door.calls.length;
      const r = await again.fetch(new Request(`https://room/${t.id}/t/${what}${what === 'game' ? '?log=0' : ''}`, { method: body ? 'POST' : 'GET', headers: { 'x-gf-token': HOST }, body: body ? JSON.stringify(body) : undefined }));
      assert.equal(r.status, 200, what);
      assert.ok(c.door.calls.length > n, 'the program was used');
      assert.equal(c.idle.at(-1), 600_000, `${what}: the game has used its program, so it is kept ten minutes from here`);
      assert.equal(c.idle.length, said + 1, 'said once');
      await again.fetch(new Request(`https://room/${t.id}/t/game?log=0`, { headers: { 'x-gf-token': HOST } }));
      assert.equal(c.idle.length, said + 1, 'and not again at every call');
    } finally { console.log = quiet; await c.close(); }
  }
});
