// A table of computer players for the tools here (rounds.mjs, match.mjs): a bridge of its own in this process, on its
// own folder and a free port, with our computer players set up. Nothing listens anywhere but 127.0.0.1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../public/engine/board.js';
import * as index from '../public/engine/index.js';
import { botPhase, BOT_LEVELS } from '../public/engine/bot.js';
import { battleOdds } from '../public/engine/odds.js';
import { createBridge } from './bridge.mjs';
import { engineHome } from './host.mjs';
import { createOurBot } from './ourbot.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const names = JSON.parse(fs.readFileSync(path.join(here, '..', 'public', 'play', 'names.json'), 'utf8'));
export const engine = { ...index, botPhase, BOT_LEVELS, battleOdds };
export const AXIS = ['Germans', 'Japanese', 'Italians'];
export const ALLIES = ['Russians', 'Americans', 'Chinese', 'British', 'UK_Pacific', 'ANZAC', 'French'];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param work  a folder for this table's game (the kept save, the list of refused orders, the Java program's files)
 * @returns { call(method, path, body), look(), waitFor(test, what), refusals(), bridge, close() }
 */
export async function openTable({ work, quiet = true }) {
  const home = engineHome();
  if (!home) throw new Error('Set JAVA_HOME (Java 25) and TRIPLEA_HOME (the TripleA copy, with the engine built), or TRIPLEA_INSTALL and TRIPLEA_XML.');
  fs.mkdirSync(work, { recursive: true });
  const bridge = createBridge({ ...home, work, site: path.join(here, '..', 'public'), pages: here, port: 0, quiet, ours: (level) => createOurBot({ engine, names, level }) });
  const url = await bridge.start();
  /** One call to the bridge: { status, json }. A game can take minutes to come to rest, so there is no time limit. */
  async function call(method, p, body) {
    const r = await fetch(url + p, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  }
  /** Where the game stands now, without its log; null while the Java program is not running. */
  const look = async () => (await call('GET', '/api/game?log=999999999')).json.state;
  /** Looks until the game is where `test` says, and returns that state. */
  async function waitFor(test, what, limit = 900000) {
    for (const t0 = Date.now(); ;) {
      const s = await look().catch(() => null);
      if (s?.failed) throw new Error(`the game failed while waiting for ${what}: ${s.failed}`);
      if (s && test(s)) return s;
      if (Date.now() - t0 > limit) throw new Error(`waited too long for ${what}`);
      await sleep(120);
    }
  }
  /** Every order TripleA refused or the adapter dropped, as written down by the bridge. */
  const refusals = () => (fs.existsSync(path.join(work, 'refused.jsonl')) ? fs.readFileSync(path.join(work, 'refused.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { call, look, waitFor, refusals, bridge, close: () => bridge.stop() };
}

/** Refusals counted by what TripleA said, the most frequent first: [{ reason, count, phases, example }]. Numbers in a reason are not told apart. */
export function byReason(refused) {
  const groups = new Map();
  for (const r of refused) {
    const reason = String(r.reason).replace(/\d+/g, '#');
    const g = groups.get(reason) ?? { reason, count: 0, phases: {}, example: r };
    g.count++; g.phases[r.phase] = (g.phases[r.phase] ?? 0) + 1;
    groups.set(reason, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/** How many lines of the game's record each player wrote in each kind of step: { player: { purchase, move, place } }. */
export function activity(state) {
  const out = {}, steps = state.logSteps ?? [];
  steps.forEach((step, i) => {
    const kind = /Purchase$/.test(step.step) ? 'purchase' : /Move$/.test(step.step) ? 'move' : /Place$/.test(step.step) ? 'place' : null;
    if (!kind) return;
    const lines = (steps[i + 1]?.at ?? state.logNext ?? step.at) - step.at;
    out[step.player] ??= { purchase: 0, move: 0, place: 0 };
    out[step.player][kind] += Math.max(0, lines);
  });
  return out;
}
