// Three rounds with our computer players and TripleA's at one table, through the bridge, with the Java program killed
// twice on the way (once in a turn of ours, once in one of TripleA's).
//
//   JAVA_HOME=<Java 25> TRIPLEA_HOME=<the TripleA copy> node triplea/rounds.mjs [--work <folder>] [--seed N] [--rounds 3]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openTable, byReason, activity } from './table.mjs';

const args = process.argv.slice(2), arg = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const work = arg('--work') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'gf-rounds-'));
const seed = Number(arg('--seed', 20261226)), rounds = Number(arg('--rounds', 3));
const SEATS = { Germans: 'our-hard', Japanese: 'our-hard', British: 'our-hard', UK_Pacific: 'our-hard', ANZAC: 'our-hard', Italians: 'our-normal', Chinese: 'our-easy', Russians: 'hard', Americans: 'hard', French: 'hard' };
const OURS = Object.keys(SEATS).filter((p) => SEATS[p].startsWith('our-'));

let failed = false;
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) failed = true; };
const table = await openTable({ work });
const t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
try {
  // Round 1, and the Java program killed in the middle of Japan's moves (a turn of ours).
  const first = table.call('POST', '/api/new', { seats: SEATS, seed, options: { 'Tech Development': false }, until: { round: 2 } });
  await table.waitFor((s) => s.step?.player === 'Japanese' && s.step?.phase === 'move', 'Japan\'s moves');
  await table.bridge.killJava();
  check((await first).status !== 200, 'the Java program was killed in the middle of Japan\'s moves: the call that was playing says so');
  let r = await table.call('POST', '/api/resume', { until: { round: 2 } });
  check(r.status === 200 && r.json.state.step.round === 2 && !r.json.state.failed, `carried on from the kept save to the start of round 2 (${secs()} s)`);

  // Round 2, and the Java program killed in the middle of America's turn (one of TripleA's).
  const second = table.call('POST', '/api/go', { until: { round: 3 } });
  await table.waitFor((s) => s.step?.round === 2 && s.step?.player === 'Americans' && !s.question, 'America\'s turn');
  await table.bridge.killJava();
  check((await second).status !== 200, 'the Java program was killed in the middle of America\'s turn');
  r = await table.call('POST', '/api/resume', { until: { round: 3 } });
  check(r.status === 200 && r.json.state.step.round === 3 && !r.json.state.failed, `carried on to the start of round 3 (${secs()} s)`);

  for (let round = 4; round <= rounds + 1; round++) {
    r = await table.call('POST', '/api/go', { until: { round } });
    check(r.status === 200 && r.json.state.step?.round === round && !r.json.state.failed && !r.json.state.over, `played to the start of round ${round} (${secs()} s)`);
  }

  const game = (await table.call('GET', '/api/game?log=0')).json, state = game.state;
  check(state.step.round === rounds + 1 && (!state.question || OURS.includes(state.question.seat)), `it stopped where it was told to, at round ${rounds + 1}, not at a question nobody could answer`);
  const did = activity(state);
  for (const p of OURS) {
    const a = did[p] ?? { purchase: 0, move: 0, place: 0 };
    // TripleA's UK_Pacific only buys and places: Britain moves every British unit
    check(a.purchase > 0 && a.place > 0 && (p === 'UK_Pacific' || a.move > 0), `${p} (${SEATS[p]}) bought, ${p === 'UK_Pacific' ? '' : 'moved '}and placed: ${a.purchase} lines of buying, ${a.move} of moving, ${a.place} of placing`);
  }
  const refused = table.refusals();
  console.log(`\n${game.ours.answers} answers of their own were given for our computer players, and ${game.ours.plain} plain ones in their place; ${refused.length} orders were refused, dropped or had no answer.`);
  for (const g of byReason(refused)) console.log(`  ${String(g.count).padStart(4)}  ${g.reason}   [${Object.entries(g.phases).map(([k, n]) => `${k} ${n}`).join(', ')}]   e.g. ${g.example.player} round ${g.example.round}: ${JSON.stringify(g.example.order).slice(0, 160)}`);
  console.log(`\nPUs now: ${JSON.stringify(state.pus)}`);
} catch (e) {
  failed = true;
  console.log(`FAIL ${e.stack ?? e}`);
} finally {
  await table.close();
}
console.log(`\nwork folder: ${work}`);
console.log(failed ? 'THREE ROUNDS: FAILED' : 'THREE ROUNDS: PASSED');
process.exit(failed ? 1 : 0);
