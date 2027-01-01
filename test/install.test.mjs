// Installing the game as an app (2026-12-22: "make it installable"): a web app manifest with icons, and a
// service worker that keeps the game's files on the computer so it opens without waiting on the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { strategy, changed, storeKey } from '../public/js/offline.js';

const pub = (p) => new URL(`../public${p}`, import.meta.url);
const manifest = JSON.parse(readFileSync(pub('/manifest.webmanifest'), 'utf8'));
/** A PNG's width and height, from its IHDR chunk. */
const pngSize = (p) => { const b = readFileSync(pub(p)); assert.equal(b.toString('latin1', 1, 4), 'PNG', `${p} is a PNG`); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('the manifest names the game and opens its home screen in a window of its own', () => {
  assert.equal(manifest.name, 'Global Front 1940');
  assert.equal(manifest.short_name, 'Global Front');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
});

test('the manifest icons exist at the sizes it gives, including a 192, a 512 and a maskable one', () => {
  for (const icon of manifest.icons.filter((i) => i.type === 'image/png')) {
    const [w, hgt] = pngSize(icon.src);
    assert.equal(`${w}x${hgt}`, icon.sizes, icon.src);
  }
  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512'));
});

test('the page links the manifest and an icon for phones', () => {
  const html = readFileSync(pub('/index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  const touch = html.match(/<link rel="apple-touch-icon" href="([^"]+)">/);
  assert.ok(touch && existsSync(pub(touch[1])), 'apple-touch-icon file exists');
  assert.deepEqual(pngSize(touch[1]), [180, 180]);
});

const site = 'https://front.example';
const ask = (path, { method = 'GET', mode = 'cors', origin = site } = {}) => strategy({ url: `${origin}${path}`, method, mode }, site);

test('game moves, game creation and the live connection always go to the server', () => {
  assert.equal(ask('/api/games', { method: 'POST' }), 'network');
  assert.equal(ask('/api/games/abc2345/ws'), 'network');
  assert.equal(ask('/api/games/abc2345/info'), 'network');
});

test('other sites and anything but a plain fetch go to the network', () => {
  assert.equal(ask('/fonts/x.woff2', { origin: 'https://elsewhere.example' }), 'network');
  assert.equal(ask('/app.css', { method: 'HEAD' }), 'network');
});

test('opening any page of the game uses the stored start page', () => {
  assert.equal(ask('/', { mode: 'navigate' }), 'page');
  assert.equal(ask('/g/abc2345', { mode: 'navigate' }), 'page');
});

test('opening a file\'s own address shows that file, not the start page', () => {
  assert.equal(ask('/art/terrain.webp', { mode: 'navigate' }), 'stored');
});

test('every game address is stored as the one start page; files under their own address', () => {
  assert.equal(storeKey({ url: `${site}/g/abc2345`, mode: 'navigate' }), '/');
  assert.equal(storeKey({ url: `${site}/`, mode: 'navigate' }), '/');
  assert.equal(storeKey({ url: `${site}/app.css`, mode: 'cors' }), `${site}/app.css`);
  assert.equal(storeKey({ url: `${site}/art/terrain.webp`, mode: 'navigate' }), `${site}/art/terrain.webp`);
});

test('the game\'s own files come from the computer first', () => {
  for (const p of ['/app.css', '/js/game.js', '/engine/combat.js', '/data/geometry.json', '/art/terrain.webp']) assert.equal(ask(p), 'stored', p);
});

test('on a local test server files come from the network first, so edits show at once', () => {
  assert.equal(strategy({ url: 'http://localhost:8787/js/game.js', method: 'GET', mode: 'cors' }, 'http://localhost:8787'), 'fresh');
  assert.equal(strategy({ url: 'http://127.0.0.1:8787/', method: 'GET', mode: 'navigate' }, 'http://127.0.0.1:8787'), 'fresh');
  assert.equal(strategy({ url: 'http://localhost:8787/api/games', method: 'POST', mode: 'cors' }, 'http://localhost:8787'), 'network');
});

const headers = (o) => new Headers(o);

test('a file counts as changed when the server\'s tag for it differs', () => {
  assert.equal(changed(headers({ etag: '"a"' }), headers({ etag: '"a"' })), false);
  assert.equal(changed(headers({ etag: '"a"' }), headers({ etag: '"b"' })), true);
  assert.equal(changed(headers({ etag: 'W/"a"' }), headers({ etag: '"a"' })), false, 'a weak tag matches its strong form');
});

test('without tags, a file counts as changed when its size or date differs', () => {
  const at = (len, mod) => headers({ 'content-length': len, 'last-modified': mod });
  assert.equal(changed(at('10', 'Mon, 21 Dec 2026 10:00:00 GMT'), at('10', 'Mon, 21 Dec 2026 10:00:00 GMT')), false);
  assert.equal(changed(at('10', 'Mon, 21 Dec 2026 10:00:00 GMT'), at('11', 'Mon, 21 Dec 2026 10:00:00 GMT')), true);
  assert.equal(changed(at('10', 'Mon, 21 Dec 2026 10:00:00 GMT'), at('10', 'Tue, 22 Dec 2026 10:00:00 GMT')), true);
});

test('the play page of a TripleA game is a page of its own, never answered with the start page', () => {
  assert.equal(ask('/play/?g=abc2345', { mode: 'navigate' }), 'page', 'a page opening: the server is asked first whether it has moved on');
  assert.equal(storeKey({ url: `${site}/play/?g=abc2345`, mode: 'navigate' }), `${site}/play/`, 'one stored copy, whichever game it is opened for');
  assert.equal(storeKey({ url: `${site}/play/`, mode: 'navigate' }), `${site}/play/`);
  assert.equal(ask('/play/play.js'), 'stored');
  assert.equal(ask('/g/abc2345', { mode: 'navigate' }), 'page', 'a game address is still the start page');
  assert.equal(storeKey({ url: `${site}/players`, mode: 'navigate' }), '/', 'and only /play/ itself is set apart');
});
