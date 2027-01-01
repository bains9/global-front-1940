// The service worker (/sw.js), run against stand-ins for the browser's file store, network and open pages:
// stored files open at once, the server is asked in the background whether they changed, a change is stored
// and open pages are told, and moves and the live connection are left alone.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const site = 'https://front.example';
const listeners = {};
const page = { got: [], postMessage(m) { this.got.push(m); } };
let store, server, asked;

globalThis.self = {
  location: new URL(site),
  addEventListener: (t, fn) => { listeners[t] = fn; },
  skipWaiting: () => {},
  clients: { claim: async () => {}, matchAll: async () => [page] },
};
class FakeCache {
  constructor() { this.m = new Map(); }
  async match(k) { return this.m.get(String(k))?.clone(); }
  async put(k, r) { this.m.set(String(k), r); }
}
globalThis.caches = {
  open: async (n) => { if (!store.has(n)) store.set(n, new FakeCache()); return store.get(n); },
  keys: async () => [...store.keys()],
  delete: async (n) => store.delete(n),
};
globalThis.fetch = async (key, init) => { asked.push([String(key?.url ?? key), init?.cache]); return server(String(key?.url ?? key)); };
await import('../public/sw.js');

const file = (body, etag, status = 200) => new Response(body, { status, headers: etag ? { etag } : {} });
beforeEach(() => { store = new Map(); asked = []; page.got = []; server = () => file('server', '"s"'); });

/** Fire a fetch event; resolves with what the worker answered (null if it left it to the browser) once its background work is done. */
async function request(path, { method = 'GET', mode = 'cors' } = {}) {
  const waits = [];
  let answer = null;
  listeners.fetch({ request: { url: `${site}${path}`, method, mode }, respondWith: (p) => { answer = p; }, waitUntil: (p) => waits.push(p) });
  const res = answer && await answer;
  await Promise.all(waits);
  return res;
}
const keep = async (key, res) => (await caches.open('gf-files-v1')).put(key, res);
const kept = async (key) => (await caches.open('gf-files-v1')).match(key);

test('a stored file opens from the computer while the server is asked whether it changed', async () => {
  await keep(`${site}/app.css`, file('stored', '"a"'));
  server = () => file('stored', '"a"');
  const res = await request('/app.css');
  assert.equal(await res.text(), 'stored');
  assert.deepEqual(asked, [[`${site}/app.css`, 'no-cache']]);
  assert.deepEqual(page.got, [], 'nothing new, so no notice');
});

test('a changed file is stored for next time, and open pages are told a new version is ready', async () => {
  await keep(`${site}/js/game.js`, file('old', '"a"'));
  server = () => file('new', '"b"');
  const res = await request('/js/game.js');
  assert.equal(await res.text(), 'old', 'this page keeps the copy it started with');
  assert.equal(await (await kept(`${site}/js/game.js`)).text(), 'new');
  assert.deepEqual(page.got, [{ t: 'update' }]);
});

test('a file not stored yet comes from the server and is kept, without a notice', async () => {
  const res = await request('/art/terrain.webp');
  assert.equal(await res.text(), 'server');
  assert.equal(await (await kept(`${site}/art/terrain.webp`)).text(), 'server');
  assert.deepEqual(page.got, []);
});

test('offline, the stored copy still opens', async () => {
  await keep(`${site}/app.css`, file('stored', '"a"'));
  server = () => { throw new TypeError('offline'); };
  assert.equal(await (await request('/app.css')).text(), 'stored');
});

test('every game address opens the stored start page', async () => {
  await keep('/', file('start page', '"p"'));
  server = () => file('start page', '"p"');
  assert.equal(await (await request('/g/abc2345', { mode: 'navigate' })).text(), 'start page');
  assert.deepEqual(asked, [['/api/version', 'no-store'], ['/', 'no-cache']]);
});

/** A server on version `v`: it names its version, and every file says which version it is from. */
const onVersion = (v) => (key) => (key === '/api/version' ? new Response(v) : file(`file ${v}`, `"${v}"`));

test('a page opened after the server moved to a new version gets all its files from the server, not the stored ones', async () => {
  // Seen live on 2026-12-22: old code met a game already moved to the new board, and the page stayed blank.
  server = onVersion('one');
  await request('/g/abc2345', { mode: 'navigate' });
  await request('/js/game.js');
  server = onVersion('two');
  assert.equal(await (await request('/g/abc2345', { mode: 'navigate' })).text(), 'file two');
  assert.equal(await (await request('/js/game.js')).text(), 'file two');
  assert.deepEqual(page.got, [], 'the page is already the new version, so no notice');
});

test('the play page opened after the server moved to a new version gets its files from the server too, and stays a page of its own', async () => {
  // Seen on the test copy on 2026-12-30: a game's link opened after a deploy showed the old page, without the battle screen.
  server = onVersion('one');
  await request('/', { mode: 'navigate' });
  await request('/play/?g=abc2345', { mode: 'navigate' });
  await request('/play/play.js');
  server = (key) => (key === '/api/version' ? new Response('two') : file(`${key.endsWith('/play/') ? 'play page' : 'file'} two`, '"two"'));
  assert.equal(await (await request('/play/?g=abc2345', { mode: 'navigate' })).text(), 'play page two');
  assert.equal(await (await request('/play/play.js')).text(), 'file two');
  assert.deepEqual(page.got, [], 'the page is already the new version, so no notice');
  assert.equal(await (await request('/g/abc2345', { mode: 'navigate' })).text(), 'file two', 'the start page is kept apart from it');
});

test('while the server stays on the same version, pages keep opening from the stored files', async () => {
  server = onVersion('one');
  await request('/g/abc2345', { mode: 'navigate' });
  await request('/js/game.js');
  server = (key) => (key === '/api/version' ? new Response('one') : file('server', '"one"'));
  assert.equal(await (await request('/', { mode: 'navigate' })).text(), 'file one');
  assert.equal(await (await request('/js/game.js')).text(), 'file one');
});

test('when the server does not name its version, the stored files still open', async () => {
  server = onVersion('one');
  await request('/', { mode: 'navigate' });
  for (const down of [() => { throw new TypeError('offline'); }, () => file('broken', null, 500)]) {
    server = down;
    assert.equal(await (await request('/', { mode: 'navigate' })).text(), 'file one');
  }
});

test('a server error is passed on but never stored', async () => {
  server = () => file('broken', null, 500);
  assert.equal((await request('/js/main.js')).status, 500);
  assert.equal(await kept(`${site}/js/main.js`), undefined);
});

test('moves, new games and the live connection are left to the browser', async () => {
  assert.equal(await request('/api/games', { method: 'POST' }), null);
  assert.equal(await request('/api/games/abc2345/ws'), null);
  assert.deepEqual(asked, []);
});

test('a new worker clears stores left by older ones', async () => {
  await caches.open('gf-files-v0');
  await caches.open('gf-files-v1');
  const waits = [];
  listeners.activate({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.deepEqual(await caches.keys(), ['gf-files-v1']);
});
