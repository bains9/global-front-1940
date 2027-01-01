// The engine house (triplea/house.mjs): one Java program for each game, started when asked for and put away when idle.
// And the game room's way to it (src/engine.js). Stand-in doors take the place of the Java programs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { houseEngine, engineFor } from '../src/engine.js';
import { Refused } from '../src/keeper.js';
import { houseOn } from './fakedoor.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One request with the path exactly as given. */
const raw = (url, method, pathname) => new Promise((resolve, reject) => {
  const u = new URL(url);
  const req = http.request({ host: u.hostname, port: u.port, method, path: pathname }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject);
  req.end();
});

test('a game\'s program is started once, and calls pass through its door', async () => {
  const h = await houseOn();
  try {
    assert.deepEqual((await h.call('GET', '/games/abcdefg/health')).json, { ok: true, up: false, started: false });
    assert.equal((await h.call('POST', '/games/abcdefg/up', {})).status, 200);
    assert.equal((await h.call('POST', '/games/abcdefg/up', {})).status, 200);
    assert.deepEqual(h.started, ['abcdefg'], 'one program');
    assert.deepEqual((await h.call('GET', '/games/abcdefg/health')).json, { ok: true, up: true, started: false });
    assert.equal((await h.call('POST', '/games/abcdefg/door/start', { xml: 'x', seats: { Germans: 'person' } })).status, 200);
    const state = await h.call('GET', '/games/abcdefg/door/state?log=7');
    assert.equal(state.json.question.seat, 'Germans');
    assert.deepEqual(h.doors[0].stateQueries, ['?log=7'], 'the question mark and what follows go along');
    assert.deepEqual((await h.call('GET', '/games/abcdefg/health')).json, { ok: true, up: true, started: true });
    assert.equal((await h.call('POST', '/games/abcdefg/door/answer', { id: 9, answer: {} })).json.taken, 'not_open', 'the door\'s own answer comes back');
  } finally { await h.close(); }
});

test('two games have a program each, and one put away leaves the other', async () => {
  const h = await houseOn();
  try {
    await h.call('POST', '/games/aaaaaaa/up', {});
    await h.call('POST', '/games/bbbbbbb/up', {});
    assert.deepEqual(h.house.programs(), ['aaaaaaa', 'bbbbbbb']);
    assert.equal((await h.call('POST', '/games/aaaaaaa/down', {})).status, 200);
    assert.equal(h.doors[0].put, 'stopped');
    assert.deepEqual(h.house.programs(), ['bbbbbbb']);
    assert.deepEqual((await h.call('GET', '/games/aaaaaaa/health')).json, { ok: true, up: false, started: false });
    const gone = await h.call('GET', '/games/aaaaaaa/door/state?log=0');
    assert.equal(gone.status, 409);
    assert.equal(gone.json.error, 'The engine is not running.');
    assert.equal((await h.call('POST', '/games/aaaaaaa/down', {})).status, 200, 'putting away what is not there is no failure');
  } finally { await h.close(); }
});

test('with a key set, nothing is done without it', async () => {
  const h = await houseOn({ key: 'k'.repeat(40) });
  try {
    for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: `Bearer ${'k'.repeat(39)}` }, { authorization: 'k'.repeat(40) }]) {
      for (const [method, p] of [['POST', '/games/abcdefg/up'], ['GET', '/games/abcdefg/health'], ['GET', '/games/abcdefg/door/state'], ['POST', '/games/abcdefg/down']]) {
        assert.equal((await h.call(method, p, method === 'POST' ? {} : undefined, headers)).status, 401, `${method} ${p} ${JSON.stringify(headers)}`);
      }
    }
    assert.deepEqual(h.started, []);
    assert.equal((await h.call('POST', '/games/abcdefg/up', {}, { authorization: `Bearer ${'k'.repeat(40)}` })).status, 200);
  } finally { await h.close(); }
});

test('a call that names a page\'s site is refused: the house is for servers', async () => {
  const h = await houseOn();
  try {
    assert.equal((await h.call('POST', '/games/abcdefg/up', {}, { origin: 'https://evil.example' })).status, 403);
    assert.deepEqual(h.started, []);
  } finally { await h.close(); }
});

test('only a game\'s seven-letter name, and only the door\'s own calls, reach a program', async () => {
  const h = await houseOn();
  try {
    for (const id of ['abcdefg8', 'ABCDEFG', 'abc', '..%2Fabcdefg', 'abcdef%67', 'abcdef.']) {
      assert.equal(await raw(h.house.url, 'POST', `/games/${id}/up`), 404, id);
    }
    assert.deepEqual(h.started, [], 'nothing was started for any of them');
    await h.call('POST', '/games/abcdefg/up', {});
    for (const p of ['/games/abcdefg/door/other', '/games/abcdefg/door/state/..%2F..%2Fup', '/games/abcdefg/door/', '/games/abcdefg/door//state', '/games/abcdefg/files', '/games', '/']) {
      assert.equal(await raw(h.house.url, 'GET', p), 404, p);
    }
    assert.deepEqual(h.doors[0].stateQueries, [], 'and none of them reached the door');
  } finally { await h.close(); }
});

test('the house runs so many programs and no more', async () => {
  const h = await houseOn({ most: 2 });
  try {
    await h.call('POST', '/games/aaaaaaa/up', {});
    await h.call('POST', '/games/bbbbbbb/up', {});
    const full = await h.call('POST', '/games/ccccccc/up', {});
    assert.equal(full.status, 409);
    assert.match(full.json.error, /Too many games/);
    assert.deepEqual(h.started, ['aaaaaaa', 'bbbbbbb']);
    await h.call('POST', '/games/aaaaaaa/down', {});
    assert.equal((await h.call('POST', '/games/ccccccc/up', {})).status, 200);
  } finally { await h.close(); }
});

test('a program nobody has called for a while is put away, and one in use is not', async () => {
  const h = await houseOn({ idleMs: 150 });
  try {
    await h.call('POST', '/games/aaaaaaa/up', {});
    await h.call('POST', '/games/bbbbbbb/up', {});
    for (let i = 0; i < 6; i++) { await sleep(60); await h.call('GET', '/games/bbbbbbb/door/health'); }
    assert.deepEqual(h.house.programs(), ['bbbbbbb']);
    assert.equal(h.doors[0].put, 'stopped');
  } finally { await h.close(); }
});

test('a program that has died is noticed, and its game can be started afresh', async () => {
  const h = await houseOn();
  try {
    await h.call('POST', '/games/abcdefg/up', {});
    await h.doors[0].close(); // the Java program is gone
    const gone = await h.call('GET', '/games/abcdefg/door/state?log=0');
    assert.equal(gone.status, 409);
    assert.deepEqual(h.house.programs(), []);
    assert.equal((await h.call('POST', '/games/abcdefg/up', {})).status, 200);
    assert.equal(h.started.length, 2);
  } finally { await h.close(); }
});

test('stopping the house puts every program away', async () => {
  const h = await houseOn();
  await h.call('POST', '/games/aaaaaaa/up', {});
  await h.call('POST', '/games/bbbbbbb/up', {});
  await h.close();
  assert.deepEqual(h.doors.map((d) => d.put), ['stopped', 'stopped']);
});

test('the room\'s engine: up, calls, health and down, through the house', async () => {
  const h = await houseOn({ key: 'secret-key' });
  try {
    const engine = houseEngine({ url: `${h.house.url}/`, key: 'secret-key', id: 'abcdefg' });
    assert.equal(await engine.health(), null, 'no program yet');
    await engine.up();
    assert.deepEqual(await engine.health(), { ok: true, started: false });
    await assert.rejects(engine.call('POST', '/answer', { id: 1, answer: {} }), (e) => e instanceof Refused && e.status === 409 && e.message === 'not started', 'the door\'s own refusal, in its words');
    await engine.call('POST', '/start', { xml: 'x', seats: {} });
    assert.deepEqual(await engine.health(), { ok: true, started: true });
    assert.equal((await engine.call('GET', '/state?log=0')).question.id, 1);
    await engine.down();
    assert.equal(await engine.health(), null);
    await assert.rejects(engine.call('GET', '/state?log=0'), (e) => e instanceof Refused && e.status === 409);
    const other = houseEngine({ url: h.house.url, key: 'not-the-key', id: 'abcdefg' });
    assert.equal(await other.health(), null);
    await assert.rejects(other.up(), (e) => e instanceof Refused);
    assert.deepEqual(h.started, ['abcdefg'], 'the wrong key started nothing');
  } finally { await h.close(); }
});

test('a house that is not there is a plain refusal, not a crash', async () => {
  const h = await houseOn();
  const url = h.house.url;
  await h.close();
  const engine = houseEngine({ url, key: null, id: 'abcdefg' });
  assert.equal(await engine.health(), null);
  await assert.rejects(engine.up(), (e) => e instanceof Refused && e.status === 502);
  await engine.down(); // nothing to stop: no failure
});

test('a full house says so in its own words', async () => {
  const h = await houseOn({ most: 1 });
  try {
    await houseEngine({ url: h.house.url, id: 'aaaaaaa' }).up();
    await assert.rejects(houseEngine({ url: h.house.url, id: 'bbbbbbb' }).up(), (e) => e instanceof Refused && e.status === 409 && /Too many games/.test(e.message));
  } finally { await h.close(); }
});

test('the engine is only there where the server is told of one', () => {
  assert.equal(engineFor({}, 'abcdefg'), null);
  assert.equal(engineFor({ ENGINE_URL: '' }, 'abcdefg'), null);
  const engine = engineFor({ ENGINE_URL: 'http://127.0.0.1:1', ENGINE_KEY: 'k' }, 'abcdefg');
  assert.deepEqual(Object.keys(engine).sort(), ['call', 'down', 'health', 'up']);
  assert.equal(engineFor({ ENGINE_URL: 'http://127.0.0.1:1' }, '../../x'), null, 'never for a name that is not a game\'s');
});
