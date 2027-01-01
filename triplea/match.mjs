// Our computer players against TripleA's own, a whole side each, to a win or a number of rounds.
//
//   JAVA_HOME=<Java 25> TRIPLEA_HOME=<the TripleA copy> node triplea/match.mjs --ours axis|allies [--rounds 15] [--seed N]
//        [--level hard] [--theirs hard] [--work <folder>]
//
// It prints, at the start of each round, who holds how many victory cities and what each side's land produces, and at
// the end the orders TripleA refused, by reason. The same is written to <work>/match.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vcCities, vcZone, vcTheatre } from '../public/engine/map.js';
import { openTable, byReason, AXIS, ALLIES, names } from './table.mjs';
import { POWER, theirZone } from '../public/play/translate.mjs';

const args = process.argv.slice(2), arg = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const side = arg('--ours'), rounds = Number(arg('--rounds', 15)), seed = Number(arg('--seed', 20261226)), level = arg('--level', 'hard'), theirs = arg('--theirs', 'hard');
if (!['axis', 'allies'].includes(side) || !['easy', 'normal', 'hard'].includes(level) || !['hard', 'fast', 'easy'].includes(theirs) || !(rounds >= 1)) {
  console.error('node triplea/match.mjs --ours axis|allies [--rounds 15] [--seed N] [--level easy|normal|hard] [--theirs hard|fast|easy] [--work folder]');
  process.exit(2);
}
const work = arg('--work') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'gf-match-'));
const mine = side === 'axis' ? AXIS : ALLIES;
const seats = Object.fromEntries([...AXIS, ...ALLIES].map((p) => [p, mine.includes(p) ? `our-${level}` : theirs]));
const AXIS_POWERS = new Set(AXIS.map((p) => POWER[p]));

/** Where a game stands: the victory cities each side holds (and where), and what each side's land produces. */
function standing(state) {
  const out = { round: state.step?.round ?? null, cities: { axis: 0, allies: 0, axisEurope: 0, axisPacific: 0 }, income: { axis: 0, allies: 0 }, held: {} };
  for (const city of vcCities()) {
    const owner = POWER[state.board?.[theirZone(vcZone(city), names)]?.owner] ?? null;
    if (!owner) continue;
    const axis = AXIS_POWERS.has(owner);
    out.cities[axis ? 'axis' : 'allies']++;
    if (axis) out.cities[vcTheatre(city) === 'pacific' ? 'axisPacific' : 'axisEurope']++;
    if (axis !== ['Berlin', 'Rome', 'Tokyo', 'Warsaw', 'Shanghai'].includes(city)) (out.held[axis ? 'axis' : 'allies'] ??= []).push(city); // cities that have changed sides
  }
  for (const [p, n] of Object.entries(state.income ?? {})) { if (AXIS.includes(p)) out.income.axis += n; else if (ALLIES.includes(p)) out.income.allies += n; }
  return out;
}
const line = (st, secs) => `round ${String(st.round).padStart(2)}: victory cities Axis ${st.cities.axis} (Europe ${st.cities.axisEurope}, Pacific ${st.cities.axisPacific}), Allies ${st.cities.allies}; land produces Axis ${st.income.axis}, Allies ${st.income.allies}`
  + `${st.held.axis ? `; the Axis has taken ${st.held.axis.join(', ')}` : ''}${st.held.allies ? `; the Allies have taken ${st.held.allies.join(', ')}` : ''}   [${secs} s]`;

const table = await openTable({ work });
const t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
const report = { ours: side, level, theirs, seed, rounds, standings: [], ended: null, winners: [], seconds: 0, answers: 0, plain: 0, refused: [] };
let failed = null;
console.log(`Our ${level} plays the ${side === 'axis' ? 'Axis' : 'Allies'}; TripleA's ${theirs} plays the ${side === 'axis' ? 'Allies' : 'Axis'}. Seed ${seed}, to a win or ${rounds} rounds.`);
try {
  let r = await table.call('POST', '/api/new', { seats, seed, options: { 'Tech Development': false }, until: { round: 2 } });
  for (let round = 2; ; round++) {
    if (r.status !== 200) throw new Error(`the bridge said ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
    const state = r.json.state;
    if (state.failed) throw new Error(`the game failed: ${state.failed}`);
    const st = standing(state);
    report.standings.push(st);
    console.log(line(st, secs()));
    if (state.over) { report.ended = 'won'; report.winners = state.winners ?? []; break; }
    if ((state.step?.round ?? 0) > rounds) { report.ended = 'rounds'; break; }
    if ((state.step?.round ?? 0) < round) throw new Error(`the game stopped in round ${state.step?.round} at a ${state.question?.kind} question for ${state.question?.seat}: ${state.question?.last}`);
    r = await table.call('POST', '/api/go', { until: { round: round + 1 } });
  }
} catch (e) {
  failed = e;
  console.log(`FAILED: ${e.stack ?? e}`);
} finally {
  const game = await table.call('GET', '/api/game?log=999999999').catch(() => null);
  report.answers = game?.json?.ours?.answers ?? 0;
  report.plain = game?.json?.ours?.plain ?? 0;
  report.refused = byReason(table.refusals()).map(({ reason, count, phases, example }) => ({ reason, count, phases, example }));
  report.seconds = secs();
  report.failed = failed ? String(failed.message ?? failed) : null;
  await table.close();
}
console.log(report.ended === 'won' ? `\nThe game was won by ${report.winners.join(', ') || 'nobody named'} in round ${report.standings.at(-1)?.round}.` : report.ended === 'rounds' ? `\n${rounds} rounds were played without a win.` : '\nThe game did not end as it should.');
const refusedCount = report.refused.reduce((n, g) => n + g.count, 0);
console.log(`${report.answers} answers of their own were given for our computer players in ${report.seconds} s, and ${report.plain} plain ones in their place; ${refusedCount} orders were refused, dropped or had no answer${report.answers ? ` (${(100 * refusedCount / report.answers).toFixed(1)}%)` : ''}.`);
for (const g of report.refused) console.log(`  ${String(g.count).padStart(4)}  ${g.reason}   [${Object.entries(g.phases).map(([k, n]) => `${k} ${n}`).join(', ')}]`);
fs.writeFileSync(path.join(work, 'match.json'), JSON.stringify(report, null, 1));
console.log(`\nwork folder: ${work}`);
process.exit(failed ? 1 : 0);
