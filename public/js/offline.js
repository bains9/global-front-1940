// What the service worker (/sw.js) does with each request. Plain functions, so the tests can check them.
// "Make it installable" (2026-12-22): the game's own files open from this computer; the server is
// asked in the background whether any changed, and moves, new games and the live connection always go to it.

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Opening a game address (not a file's own address, which has an extension) gets the one start page. */
const isPage = (url, mode) => mode === 'navigate' && !/\.[a-z0-9]+$/i.test(url.pathname) && !isPlay(url);
/** The play page of a game on TripleA's engine is a page of its own (/play/, whichever game it is opened for), not the start page. */
function isPlay(url) { return url.pathname === '/play/' || url.pathname === '/play'; }

/** Where a response is stored: every game address under the start page '/', a file under its own address. */
export function storeKey(req) {
  const url = new URL(req.url);
  if (isPlay(url)) return `${url.origin}/play/`;
  return isPage(url, req.mode) ? '/' : req.url;
}

/**
 * How to answer a request ({ url, method, mode }) made by a page at `origin`:
 * 'network' leave it to the browser; 'page' a page opening: the stored page (every game address is the same start
 * page; the play page is one of its own), once the stored files are known to be the server's version;
 * 'stored' the stored copy, checked for changes in the background; 'fresh' the network, falling back to the
 * stored copy (on a local test server, so edits show at once).
 */
export function strategy(req, origin) {
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== origin || url.pathname.startsWith('/api/')) return 'network';
  if (LOCAL.test(url.hostname)) return 'fresh';
  // The play page is opened like any page: the server is asked first whether it has moved on, so that a game's link
  // opened after a new version went up never shows the page stored before it (seen on the test copy, 2026-12-30).
  if (isPage(url, req.mode) || (req.mode === 'navigate' && isPlay(url))) return 'page';
  return 'stored';
}

/** Whether the server's copy of a file (its response headers `now`) differs from the stored one (`old`). */
export function changed(old, now) {
  const tag = (h) => h.get('etag')?.replace(/^W\//, '') || null;
  const a = tag(old), b = tag(now);
  if (a && b) return a !== b;
  return old.get('content-length') !== now.get('content-length') || old.get('last-modified') !== now.get('last-modified');
}
