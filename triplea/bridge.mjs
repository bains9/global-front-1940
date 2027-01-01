// The bridge: on this computer it stands where the Cloudflare Worker and the GameRoom stand on the server.
// It serves the play page and our site's own files, starts the Java program (TripleA's engine with our web host) and
// passes calls through to it. What it keeps, and how, is the keeper's doing (src/keeper.js), the same code the GameRoom
// runs: here the store is files in a folder and the engine is a Java program on this computer.
// Node's own modules only. It listens on 127.0.0.1 and nowhere else.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { createKeeper, doorCall, Refused } from '../src/keeper.js';

export { SEATS, OTHERS, OURS, plainAnswer } from '../src/keeper.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
// The play page's own files (public/play/ in our site). A folder from before it moved there has play.html as its first page.
const PAGE_FILES = new Set(['index.html', 'play.html', 'play.js', 'play.css', 'net.js', 'translate.mjs', 'logic.mjs', 'story.mjs', 'names.json']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/**
 * @param javaHome, install, xml  where Java is, where the built web host is (…/build/install/web-host), and the rules file
 * @param doorUrl   instead of those three: a door that is already running (the tests' stand-in)
 * @param work      the folder for the kept save, the waiting answer and the Java program's own files
 * @param site      our site's `public` folder; @param pages  the folder with the play page
 * @param ours      (level) => one of our computer players, `{ answer(state), refused }` (triplea/ourbot.mjs); without
 *                  it no seat can be given to one
 */
export function createBridge({ javaHome, install, xml, doorUrl = null, work, site, pages, port = 8796, quiet = false, ours = null }) {
  const log = quiet ? () => {} : (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
  const keptFile = path.join(work, 'kept.json'), pendingFile = path.join(work, 'pending.json'), refusedFile = path.join(work, 'refused.jsonl'), beganFile = path.join(work, 'began.json'), endedFile = path.join(work, 'ended.json');
  const asks = { count: 0, last: 0, slowest: 0 };
  let server = null, listening = port, java = null;
  const bridge = { url: null, start, stop, killJava };

  // ---- files
  /** Writes a file so that it is either wholly the old one or wholly the new one, and on the disk before it counts. */
  const write = (file, value) => {
    const temp = `${file}.${process.pid}.tmp`;
    try {
      const fd = fs.openSync(temp, 'w');
      try { fs.writeSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temp, file);
    } catch (e) { fs.rmSync(temp, { force: true }); throw e; }
  };
  const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const forget = (file) => fs.rmSync(file, { force: true });
  /** What the keeper keeps, as files in the work folder. */
  const named = { kept: keptFile, pending: pendingFile, began: beganFile, ended: endedFile, refused: refusedFile };
  // the battles blow by blow (`battles`, `battles.<n>`) are files of their own beside those
  const fileOf = new Proxy(named, { get: (files, key) => files[key] ?? (/^battles(\.\d+)?$/.test(key) ? path.join(work, `${key}.json`) : undefined) });
  const store = {
    get: (key) => read(fileOf[key]),
    put: (key, value) => write(fileOf[key], value),
    del: (key) => forget(fileOf[key]),
    add: (key, line) => fs.appendFileSync(fileOf[key], `${JSON.stringify(line)}\n`),
    // an old game's save is set aside, not thrown away
    aside: (key) => fs.renameSync(fileOf[key], path.join(work, `${key}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)),
  };

  // ---- the door
  const door = () => doorUrl ?? java?.url ?? null;
  const call = (method, p, body, timeout = 30000) => doorCall(door(), method, p, body, { timeout, log, logName: 'the bridge\'s log' });
  async function health() {
    const base = door();
    if (!base) return null;
    try { const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) }); return r.ok ? await r.json() : null; } catch { return null; }
  }
  // ---- the Java program
  async function startJava() {
    if (doorUrl) { if (!(await health())) throw new Refused(502, 'The engine is not there.'); return; }
    if (java) return;
    const dir = path.join(work, 'java'), at = await freePort();
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    // The temp folder is set here: TripleA writes each save to a temporary file first, and a kill leaves it behind.
    // "--parent stdin": the pipe to its standard input is held open here and never written to, so that the Java
    // program ends by itself if this bridge ends in any way.
    const child = spawn(exe, ['-Xmx1g', `-Djava.io.tmpdir=${path.join(dir, 'tmp')}`, '-cp', path.join(install, 'lib', '*'), 'org.globalfront.webhost.WebHostMain', '--work', dir, '--port', String(at), '--parent', 'stdin'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const mine = { child, url: `http://127.0.0.1:${at}`, said: '', exited: new Promise((r) => { child.once('exit', r); child.once('error', r); }) };
    child.once('error', (e) => { mine.said = `Java could not be started: ${e.message}`; if (java === mine) java = null; });
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => { mine.said = (mine.said + d).slice(-2000); });
    child.stderr.on('data', (d) => { mine.said = (mine.said + d).slice(-2000); });
    child.once('exit', () => { if (java === mine) java = null; });
    java = mine;
    for (const t0 = Date.now(); ;) {
      if (child.exitCode !== null || java !== mine) { log(`the engine stopped as it started: ${mine.said.slice(-600)}`); throw new Refused(502, 'The engine could not be started. The details are in the bridge\'s log.'); }
      if (await health()) break;
      if (Date.now() - t0 > 90000) { child.kill(); throw new Refused(502, 'The engine did not start.'); }
      await sleep(100);
    }
    log(`the engine is up at ${mine.url}`);
  }
  async function stopJava() {
    if (doorUrl) { await call('POST', '/stop', {}).catch(() => {}); return; }
    const mine = java;
    if (!mine) return;
    await call('POST', '/stop', {}, 5000).catch(() => {});
    await Promise.race([mine.exited, sleep(5000)]);
    if (mine.child.exitCode === null) mine.child.kill();
    await mine.exited;
    if (java === mine) java = null;
  }
  async function killJava() { const mine = java; if (mine) { mine.child.kill(); await mine.exited; } }

  const keeper = createKeeper({ store, engine: { call, health, up: startJava, down: stopJava }, xml, ours, log });

  const api = {
    'GET /api/game': async (_, query) => {
      const events = /^\d+$/.test(query.get('events') ?? '') ? Number(query.get('events')) : null;
      return { ...(await keeper.look({ log: Number(query.get('log')) || 0, events })), asks };
    },
    'POST /api/new': (body) => keeper.newGame(body),
    'POST /api/resume': (body) => keeper.carryOn(body),
    'POST /api/answer': ({ id, answer, as }) => keeper.answer({ id, answer, from: as }),
    'POST /api/back': ({ as, earlier }) => keeper.back({ from: as, earlier: earlier === true }),
    'POST /api/seat': (body) => keeper.seat(body),
    'POST /api/go': (body) => keeper.go(body),
    'POST /api/ask': async (body) => {
      const t0 = performance.now();
      try { return await keeper.ask(body); } finally {
        asks.count++; asks.last = Math.round(performance.now() - t0); asks.slowest = Math.max(asks.slowest, asks.last);
        log(`ask ${body?.what} took ${asks.last} ms`);
      }
    },
  };

  // ---- the listener
  /** Only this computer's own page may call: not another site's page, and not a page that has borrowed our address. */
  function guard(req) {
    const own = [`127.0.0.1:${listening}`, `localhost:${listening}`];
    if (!own.includes(String(req.headers.host ?? '').toLowerCase())) throw new Refused(403, 'This address is not known by that name.');
    const origin = req.headers.origin;
    if (origin !== undefined && !own.some((h) => origin === `http://${h}`)) throw new Refused(403, 'Calls from other sites are not taken.');
    // A browser says where a request comes from, even one that carries no Origin (a picture or a script on another site).
    const from = req.headers['sec-fetch-site'];
    if (from !== undefined && from !== 'same-origin' && from !== 'none') throw new Refused(403, 'Calls from other sites are not taken.');
    if (req.method === 'POST' && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Refused(415, 'Send the body as application/json.');
  }
  /** Whether a file, followed through any link or junction, is really inside a folder. */
  const inside = (file, folder) => { try { const real = fs.realpathSync(file), root = fs.realpathSync(folder); return real.startsWith(root + path.sep); } catch { return false; } };
  /** The file a path stands for, or null. Nothing outside the two folders. */
  function fileFor(pathname) {
    let rel; try { rel = decodeURIComponent(pathname); } catch { return null; }
    if (rel.includes('\0')) return null;
    const first = fs.existsSync(path.join(pages, 'index.html')) ? 'index.html' : 'play.html';
    const page = rel === '/' ? first : PAGE_FILES.has(rel.slice(1)) ? rel.slice(1) : null;
    if (page) { const file = path.join(pages, page); return inside(file, pages) ? file : null; }
    const root = path.resolve(site), full = path.resolve(root, `.${rel}`);
    return full.startsWith(root + path.sep) && inside(full, root) ? full : null;
  }
  async function handle(req, res) {
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' }); res.end(body); };
    try {
      guard(req);
      const u = new URL(req.url, 'http://x');
      const route = api[`${req.method} ${u.pathname}`];
      if (route) {
        let body = {};
        if (req.method === 'POST') {
          let raw = '';
          for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) throw new Refused(400, 'That is too long.'); }
          try { body = JSON.parse(raw || '{}'); } catch { throw new Refused(400, 'That is not JSON.'); }
          if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refused(400, 'Send an object.');
        }
        return send(200, TYPES['.json'], JSON.stringify(await route(body, u.searchParams)));
      }
      if (u.pathname.startsWith('/api/')) throw new Refused(404, 'Nothing is there.');
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refused(405, 'Pages are only read.');
      const file = fileFor(u.pathname);
      if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Refused(404, 'Nothing is there.');
      return send(200, TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', req.method === 'HEAD' ? '' : fs.readFileSync(file));
    } catch (e) {
      if (!(e instanceof Refused)) log('a call failed:', e);
      if (!res.headersSent) send(e instanceof Refused ? e.status : 500, TYPES['.json'], JSON.stringify({ error: e instanceof Refused ? e.message : 'Something went wrong in the bridge.' }));
      else res.end();
    }
  }

  async function start() {
    fs.mkdirSync(work, { recursive: true });
    keeper.load();
    server = http.createServer(handle);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    listening = server.address().port;
    bridge.url = `http://127.0.0.1:${listening}`;
    return bridge.url;
  }
  async function stop() {
    if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); server = null; }
    if (!doorUrl) await stopJava(); // a door somebody else started is theirs to stop
  }
  return bridge;
}
