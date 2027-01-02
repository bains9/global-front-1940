// Starts the Java program (TripleA's engine with our web host) by itself, with no bridge and no page in front of it:
// for the tools and tests that speak to the door directly. Node's own modules only. The door listens on 127.0.0.1.
//
//   TRIPLEA_INSTALL  the engine's folder (…/web-host/build/install/web-host). Without it: TRIPLEA_HOME's own build.
//   JAVA_HOME        Java 25
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/**
 * Where the engine and the rules files are, from the environment; null when they are not all there. `xml`: TripleA's
 * Balanced; `standard`: our own Standard, null in a TripleA copy from before it was made.
 */
export function engineHome(env = process.env) {
  const home = env.TRIPLEA_HOME, javaHome = env.JAVA_HOME;
  const install = env.TRIPLEA_INSTALL ?? (home ? path.join(home, 'game-app', 'web-host', 'build', 'install', 'web-host') : null);
  const xml = env.TRIPLEA_XML ?? (home ? path.join(home, 'game-app', 'game-core', 'src', 'testFixtures', 'resources', 'ww2_g40_balanced.xml') : null);
  const ours = env.TRIPLEA_STANDARD ?? (home ? path.join(home, 'game-app', 'web-host', 'src', 'main', 'resources', 'rules', 'global_1940_standard.xml') : null);
  if (!javaHome || !install || !xml) return null;
  if (!fs.existsSync(path.join(install, 'lib')) || !fs.existsSync(xml)) return null;
  return { javaHome, install, xml, standard: ours && fs.existsSync(ours) ? ours : null };
}

/**
 * @param work  a folder of its own for the program's files
 * @returns { url, get, post, rest, stop, kill }
 */
export async function startHost({ javaHome, install, work }) {
  const port = await freePort();
  fs.mkdirSync(path.join(work, 'tmp'), { recursive: true });
  const exe = path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  // "--parent stdin": the pipe is held open and never written to, so the program ends by itself when this process does.
  const child = spawn(exe, ['-Xmx1g', `-Djava.io.tmpdir=${path.join(work, 'tmp')}`, '-cp', path.join(install, 'lib', '*'), 'org.globalfront.webhost.WebHostMain', '--work', work, '--port', String(port), '--parent', 'stdin'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  child.stdin.on('error', () => {});
  child.stdout.on('data', (d) => { said = (said + d).slice(-4000); });
  child.stderr.on('data', (d) => { said = (said + d).slice(-4000); });
  const exited = new Promise((r) => { child.once('exit', r); child.once('error', r); });
  const url = `http://127.0.0.1:${port}`;
  async function call(method, p, body, timeout = 120000) {
    const r = await fetch(url + p, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
    const json = await r.json();
    if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(json)}`);
    return json;
  }
  const get = (p) => call('GET', p), post = (p, body = {}) => call('POST', p, body);
  /** Waits until somebody is asked something or the game is over; the state with every unit listed. */
  async function rest(limit = 300000, query = 'log=999999999&ids=1&units=1') {
    for (const t0 = Date.now(); ;) {
      const state = await get(`/state?${query}`);
      if (state.failed) throw new Error(`the game failed: ${state.failed}`);
      if (state.question || state.over) return state;
      if (Date.now() - t0 > limit) throw new Error('the game did not come to rest');
      await sleep(30);
    }
  }
  for (const t0 = Date.now(); ;) {
    if (child.exitCode !== null) throw new Error(`the engine ended at once:\n${said}`);
    try { if ((await call('GET', '/health', undefined, 1500)).ok) break; } catch { /* not up yet */ }
    if (Date.now() - t0 > 90000) { child.kill(); throw new Error(`the engine did not start:\n${said}`); }
    await sleep(100);
  }
  return {
    url, get, post, rest,
    said: () => said,
    async stop() { await post('/stop').catch(() => {}); await Promise.race([exited, sleep(8000)]); if (child.exitCode === null) child.kill(); await exited; },
    async kill() { child.kill(); await exited; },
  };
}
