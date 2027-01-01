// The engine house: one Java program (TripleA's engine with our web host) for each game that is being played, started
// when a game's room asks for it and put away when nobody has called it for a while. A game's save lives in its room,
// never here: a program put away, or a house restarted, loses nothing.
// It is what a game room's ENGINE_URL points at. On this computer the local server reaches it directly; on a server it
// sits behind a tunnel, with a key. Node's own modules only. It listens on 127.0.0.1 and nowhere else.
import crypto from 'node:crypto';
import http from 'node:http';

const GAME = /^\/games\/([a-z0-9]{7})\/(health|up|down)$/;
/** The door's own calls, and no others, are passed through. */
const DOOR = /^\/games\/([a-z0-9]{7})\/door\/(health|start|state|answer|ask|save|stop)$/;
const MOST_BODY = 4_000_000; // characters: a save going back in is a few hundred thousand
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

/**
 * @param start   (id) => a running program for that game: `{ url, stop(), kill() }`
 * @param key     what every call must carry as `Authorization: Bearer <key>`; null where only this computer can call
 * @param most    how many programs may run at once
 * @param idleMs  a program whose door nobody has called for this long is put away
 */
export function createHouse({ start, port = 8798, key = null, most = 3, idleMs = 600_000, log = () => {} }) {
  const games = new Map(); // id → { program, starting, last }
  let server = null, timer = null;
  const house = { url: null, start: open, stop: close, programs: () => [...games.keys()].sort() };

  /** Puts a game's program away. `how`: 'stop' asks it to end, 'kill' does not ask. */
  async function putAway(id, how = 'stop') {
    const g = games.get(id);
    if (!g) return;
    games.delete(id);
    try { const program = g.program ?? await g.starting; await program[how](); } catch (e) { log(`${id}: could not be put away cleanly: ${e?.message ?? e}`); }
  }
  async function bringUp(id) {
    const g = games.get(id);
    if (g) { await g.starting; return; }
    if (games.size >= most) { const e = new Error('Too many games are being played at once on this server. Try again in a few minutes.'); e.status = 409; throw e; }
    const mine = { program: null, last: Date.now(), starting: null };
    mine.starting = start(id).then((program) => { mine.program = program; return program; });
    games.set(id, mine);
    try { await mine.starting; log(`${id}: its program is up`); } catch (e) {
      if (games.get(id) === mine) games.delete(id);
      log(`${id}: its program could not be started: ${e?.message ?? e}`);
      const plain = new Error('The rules program could not be started.'); plain.status = 502; throw plain;
    }
  }
  /** Whether a game's program is there, and whether its game has started. A program that no longer answers is put away. */
  async function health(id) {
    const g = games.get(id);
    if (!g?.program) return { ok: true, up: false, started: false };
    try {
      const r = await fetch(`${g.program.url}/health`, { signal: AbortSignal.timeout(1500) });
      return { ok: true, up: true, started: !!(await r.json()).started };
    } catch { await putAway(id, 'kill'); return { ok: true, up: false, started: false }; }
  }
  /** One of the door's calls, passed to the game's program, and its answer passed back. */
  async function through(id, what, search, method, body) {
    const g = games.get(id);
    if (!g?.program) return { status: 409, text: JSON.stringify({ error: 'The engine is not running.' }) };
    g.last = Date.now();
    let r;
    try {
      r = await fetch(`${g.program.url}/${what}${search}`, { method, headers: method === 'POST' ? { 'content-type': 'application/json' } : {}, body: method === 'POST' ? (body || '{}') : undefined, signal: AbortSignal.timeout(130_000) });
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return { status: 504, text: JSON.stringify({ error: 'The rules program is taking too long.' }) };
      // nobody is there any more: the program has ended. Its game is in its room, and starts a fresh one.
      log(`${id}: its program is gone (${e?.cause?.code ?? e?.name})`);
      await putAway(id, 'kill');
      return { status: 409, text: JSON.stringify({ error: 'The engine is not running.' }) };
    }
    const text = await r.text();
    g.last = Date.now();
    if (what === 'stop') await putAway(id, 'kill'); // it has ended by its own doing
    return { status: r.status, text };
  }

  async function handle(req, res) {
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    try {
      // A page in a browser names its site; a server does not. The house is for servers.
      if (req.headers.origin !== undefined) return send(403, { error: 'Calls from pages are not taken.' });
      if (key !== null) {
        const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
        if (!given || !same(given, key)) return send(401, { error: 'The key is missing or wrong.' });
      }
      const at = req.url.indexOf('?'), pathname = at < 0 ? req.url : req.url.slice(0, at), search = at < 0 ? '' : req.url.slice(at);
      const own = GAME.exec(pathname), door = own ? null : DOOR.exec(pathname);
      if (!own && !door) return send(404, { error: 'Nothing is there.' });
      if (req.method !== 'GET' && req.method !== 'POST') return send(405, { error: 'Only GET and POST.' });
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > MOST_BODY) return send(413, { error: 'That is too long.' }); }
      if (own) {
        const [, id, what] = own;
        if (what === 'health') return send(200, await health(id));
        if (req.method !== 'POST') return send(405, { error: 'That is a POST.' });
        if (what === 'up') await bringUp(id); else await putAway(id);
        return send(200, { ok: true });
      }
      const out = await through(door[1], door[2], search, req.method, body);
      return send(out.status, out.text);
    } catch (e) {
      if (!e?.status) log('a call failed:', e);
      if (!res.headersSent) send(e?.status ?? 500, { error: e?.status ? e.message : 'Something went wrong in the engine house.' }); else res.end();
    }
  }

  async function open() {
    server = http.createServer(handle);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    house.url = `http://127.0.0.1:${server.address().port}`;
    timer = setInterval(() => {
      for (const [id, g] of games) if (g.program && Date.now() - g.last > idleMs) { log(`${id}: nobody has called for a while: its program is put away`); putAway(id); }
    }, Math.max(20, Math.min(idleMs / 3, 30_000)));
    timer.unref();
    return house.url;
  }
  async function close() {
    clearInterval(timer);
    await Promise.all([...games.keys()].map((id) => putAway(id)));
    if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); server = null; }
  }
  return house;
}
