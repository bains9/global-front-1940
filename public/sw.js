// The service worker that makes the game installable and quick to open (2026-12-22).
// The game's own files are kept on this computer and served from there; each time one is used, the server is
// asked in the background whether it changed (a cheap check), and if so the new copy is stored and open pages
// are told a new version is ready. Moves, new games and the live connection always go to the server.
// A page that opens after the server moved to a new version takes everything from the server, once: old files
// can't be mixed with new ones, or with a game that is already on the new version.
// What happens to each request is decided in /js/offline.js.
import { strategy, changed, storeKey } from './js/offline.js';

const CACHE = 'gf-files-v1';
const VERSION = '/api/version'; // also where the version the stored files came with is kept

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const how = strategy(e.request, self.location.origin);
  if (how === 'network') return;
  const key = storeKey(e.request); // every game address is the same start page
  e.respondWith(how === 'fresh' ? fresh(e, key) : how === 'page' ? opened(e, key) : stored(e, key));
});

/** A page opening: drop the stored files if the server has moved on since they were stored, then go on as usual. */
async function opened(e, key) {
  const now = await version();
  if (now && now !== await (await (await caches.open(CACHE)).match(VERSION))?.text()) {
    await caches.delete(CACHE);
    await (await caches.open(CACHE)).put(VERSION, new Response(now));
  }
  return stored(e, key);
}

/** The server's version; null when it's unreachable, slow or doesn't say, and then the stored files will do. */
async function version() {
  try {
    const res = await fetch(VERSION, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

/** The stored copy at once, checked against the server in the background; the server's when nothing is stored. */
async function stored(e, key) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  const check = refresh(cache, key, hit);
  if (hit) { e.waitUntil(check); return hit; }
  return (await check) ?? fetch(e.request);
}

/** Ask the server for its copy (a quick "has it changed?" when the browser has one); store it if it's new. */
async function refresh(cache, key, hit) {
  try {
    const res = await fetch(key, { cache: 'no-cache' });
    if (!res.ok) return res; // errors aren't stored (an unreadable cross-site answer never counts as ok either)
    if (!hit || changed(hit.headers, res.headers)) {
      await cache.put(key, res.clone());
      if (hit) await tellPages();
    }
    return res;
  } catch {
    return null; // offline: the stored copy stands
  }
}

/** On a local test server: the network first, so edits show at once; the stored copy only when it's down. */
async function fresh(e, key) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(e.request);
    if (res.ok) await cache.put(key, res.clone());
    return res;
  } catch {
    return (await cache.match(key)) ?? Response.error();
  }
}

async function tellPages() {
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ t: 'update' });
}
