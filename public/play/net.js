// How the play page reaches its server. There are two: the bridge on one's own computer (triplea/bridge.mjs), which
// serves the page at its own address and knows people by the names they type, and a game's room on the site
// (src/war.js), which knows who is signed in. The page asks the same things of both; this is where they differ.
// It draws nothing and imports nothing, so it is tested without a browser.

const GAME = /^[a-z0-9]{7}$/;
const MOST_ASKS = 16; // asks a room takes in one call (src/war.js)
/** The game an address names (`?g=` and its seven letters), or null: then the page is the bridge's. */
export function gameOf(search) {
  const g = new URLSearchParams(search).get('g');
  return g && GAME.test(g) ? g : null;
}

/**
 * @param loc    the page's address: `{ search }`
 * @param token  () => this browser's own key, sent to a room for whoever is not signed in
 * @returns { mode: 'bridge' | 'room', game, look, answer, ask, asks, back, seat, begin }
 */
export function netFor(loc, { fetcher = (...a) => fetch(...a), token = () => null } = {}) {
  const game = gameOf(loc.search), room = game !== null, base = room ? `/api/games/${game}/t` : '/api';
  async function call(method, path, body) {
    const key = room ? token() : null;
    const headers = { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { 'x-gf-token': key } : {}) };
    let r;
    try { r = await fetcher(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch { throw new Error(room ? 'This page cannot reach the game. Check your connection.' : 'This page cannot reach the program that serves it. Is it still running?'); }
    const json = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(json?.error ?? (json === null ? 'The reply could not be read.' : `Something went wrong (${r.status}).`)), { status: r.status });
    if (json === null) throw Object.assign(new Error('The reply could not be read.'), { status: r.status });
    return json;
  }
  const bridgeOnly = (what) => async () => { throw new Error(`${what} is done in the game's lobby and its room, not here.`); };
  return {
    mode: room ? 'room' : 'bridge', game,
    /** The game as it stands, with the record from line `log` on and the battle events from `events` on. */
    /** `again`: in a room, one of the game's players asks for a rules program that has stopped to be started afresh. */
    /** `quick`: in a room, a game whose program is put away is shown as the room last saw it, at once (`waking`); the look after that, not quick, wakes it. */
    look: (log, events, again = false, quick = false) => call('GET', `${base}/game?log=${log}&events=${events}${room && again ? '&again=1' : ''}${room && quick ? '&quick=1' : ''}`),
    /**
     * `me`: the name this tab plays under at the bridge. A room knows who is calling.
     * `at`: ({ log, events }) where this page has the record. A room then sends the game back with the answer (`view`),
     * and the page need not look again.
     */
    answer: (id, answer, me, at = null) => call('POST', `${base}/answer`, room ? { id, answer, ...(at && { log: at.log, events: at.events }) } : { id, answer, as: me }),
    ask: (body) => call('POST', `${base}/ask`, body),
    /** Several asks about question `id`, answered in order. A room takes them in one call; the bridge, next door, one after another. */
    async asks(id, list) {
      if (!list.length) return [];
      const out = [];
      if (!room) { for (const one of list) out.push(await call('POST', `${base}/ask`, { id, ...one })); return out; }
      for (let i = 0; i < list.length; i += MOST_ASKS) { // a room takes so many in one call
        const some = list.slice(i, i + MOST_ASKS), got = await call('POST', `${base}/ask`, { id, asks: some });
        if (!Array.isArray(got.replies) || got.replies.length !== some.length) throw new Error('The reply could not be read.');
        out.push(...got.replies);
      }
      return out;
    },
    /** `earlier`: into the phase before, as it stood when it was ended, instead of to the start of the phase being played. */
    back: (me, earlier = false) => call('POST', `${base}/back`, { ...(room ? {} : { as: me }), ...(earlier && { earlier: true }) }),
    // the bridge's alone: a seat given by name, a new game, carrying on
    seat: room ? bridgeOnly('Giving a seat') : (player, to) => call('POST', '/api/seat', { player, to }),
    begin: room ? bridgeOnly('Starting a game') : (path, body) => call('POST', path, body),
  };
}

/**
 * The page's line to its game's room: the same socket the lobby uses. It says hello, so the room knows this person is
 * here; every `state` the room sends is a nudge to look at the game again; and what the page says to the room (a seat
 * taken back, the computer let in for someone who has gone) is answered. A line that drops is opened again. Every half
 * minute it asks the room for a sign of life (`ping`, which the room answers without waking); a line that gives none has
 * died without saying so (a laptop that slept), and is opened again. The same asking is how the room knows who is here.
 * @param onPoke    (state message) => …;  @param onStatus  ('open' | 'offline' | 'missing' | 'signin') => …
 */
export function roomSocket({ game, token, name, onPoke = () => {}, onStatus = () => {}, onChat = () => {}, onError = () => {}, loc = location, Socket = WebSocket, later = setTimeout }) {
  const waiting = new Map(); // rid → { resolve, reject }
  let ws = null, rid = 0, tries = 0, closed = false, pinged = 0, heard = 0;
  let version = null, outdated = false; // the site's version as this page first heard it; it has since moved on
  const BEAT = 30_000, PATIENCE = 10_000;
  const drop = (why) => { for (const w of waiting.values()) w.reject(new Error(why)); waiting.clear(); };
  function connect() {
    const mine = new Socket(`${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/api/games/${game}/ws`);
    ws = mine;
    mine.onopen = () => { tries = 0; mine.send(JSON.stringify({ t: 'hello', token, name })); onStatus('open'); later(() => beat(mine), BEAT); };
    mine.onmessage = (e) => {
      heard = pinged; // anything the room sends is a sign of life
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m?.t === 'state') {
        waiting.get(m.rid)?.resolve(m); waiting.delete(m.rid); onPoke(m);
        // the room says which version of the site it runs: a later one than this page was opened on is said once ('outdated')
        if (m.v) { version ??= m.v; if (m.v !== version && !outdated) { outdated = true; onStatus('outdated'); } }
      }
      // (a refusal of something told, not asked, such as a chat message, has nobody waiting for it: it is passed on in the room's words)
      if (m?.t === 'error') { const w = waiting.get(m.rid); if (w) { w.reject(new Error(m.msg)); waiting.delete(m.rid); } else if (m.msg) onError(m.msg); }
      if (m?.t === 'chat') onChat(m); // the whole chat on arriving ({ chat }), then a line at a time ({ line })
    };
    mine.onclose = (e) => lost(mine, e?.code);
  }
  /** The line is gone: closed by either end, or silent for too long. */
  function lost(mine, code) {
    if (ws !== mine) return;
    ws = null;
    drop('The connection to the game was lost. Try again in a moment.');
    if (closed) return;
    if (code === 4004) return onStatus('missing'); // the game was deleted
    if (code === 4001) return onStatus('signin'); // signed out, here or in another tab
    onStatus('offline');
    later(connect, Math.min(15_000, 500 * 2 ** tries++));
  }
  /** Asks for a sign of life, and again every so often while this line is the one in use. */
  function beat(mine) {
    if (closed || ws !== mine || mine.readyState !== 1) return;
    mine.send('ping');
    const asked = ++pinged;
    later(() => { if (ws === mine && heard < asked) { lost(mine); try { mine.close(); } catch { /* already closed */ } } }, PATIENCE);
    later(() => beat(mine), BEAT);
  }
  connect();
  return {
    /** Says something to the room. Settles when the room has done it, or refused it. */
    say(msg) {
      if (!ws || ws.readyState !== 1) return Promise.reject(new Error('Not connected to the game just now. Try again in a moment.'));
      const id = ++rid;
      const done = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
      ws.send(JSON.stringify({ ...msg, rid: id }));
      return done;
    },
    /** Tells the room something that needs no answer. */
    tell(msg) { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); },
    connected: () => ws?.readyState === 1,
    close() { closed = true; const mine = ws; ws = null; drop('The connection to the game was closed.'); try { mine?.close(); } catch { /* already closed */ } },
  };
}
