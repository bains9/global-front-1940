// Computer players against each other, with checks after every phase. From the project folder:
//   node tools/bot-games.mjs [rules] [axisLevel] [alliesLevel] [games] [maxRounds] [-v] [-c]
//   e.g. node tools/bot-games.mjs standard hard normal 3 12 -v     (-c compares predicted battle odds with results)
import { SETUP } from '../public/engine/board.js';
import { newGame, activePower, getRules, victoryStatus, GameError, income } from '../public/engine/index.js';
import { botPhase, battleOdds } from '../public/engine/bot.js';
import { sideOf, ORDER } from '../public/engine/powers.js';
import { landIds } from '../public/engine/map.js';

const args = process.argv.slice(2), verbose = args.includes('-v');
const [rules = 'standard', axis = 'normal', allies = 'normal', games = '1', maxRounds = '20'] = args.filter((a) => !a.startsWith('-'));

function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function check(s, where) {
  const ids = new Set(), R = getRules(s);
  for (const [zid, z] of Object.entries(s.zones)) for (const u of z.units) {
    if (ids.has(u.id)) throw new Error(`${where}: duplicate unit id ${u.id}`);
    ids.add(u.id);
    if (!R.units[u.type]) throw new Error(`${where}: unknown unit type ${u.type} in ${zid}`);
    if (u.on && !z.units.some((c) => c.id === u.on)) throw new Error(`${where}: unit ${u.id} (${u.type}) in ${zid} is aboard a missing ship ${u.on}`);
    if (!Number.isFinite(u.spent ?? 0)) throw new Error(`${where}: bad spent on ${u.id}`);
  }
  for (const p of ORDER) {
    const m = s.powers[p];
    for (const x of [m, m.europe, m.pacific].filter(Boolean)) {
      if (!Number.isFinite(x.pus) || x.pus < 0) throw new Error(`${where}: ${p} has ${x.pus} PUs`);
    }
  }
}

const calib = {}; let pending = null;
const stats = { axis: 0, allies: 0, none: 0, ms: {}, n: {}, maxMs: 0, actions: 0, turns: 0, turnMs: 0, maxTurnMs: 0, rounds: 0 };
for (let g = 0; g < +games; g++) {
  const rng = mulberry(1000 + g * 7919);
  let s = newGame({ rules, options: {}, setup: SETUP });
  let turnStart = performance.now(), turnKey = `${s.round}:${s.turn}`;
  let guard = 0;
  while (!s.winner && s.round <= +maxRounds) {
    if (guard++ > 20000) throw new Error('game does not progress');
    const p = activePower(s), level = sideOf(p) === 'axis' ? axis : allies, phase = s.phase;
    const t0 = performance.now();
    let r;
    try { r = botPhase(s, { level, rng, strict: true }); } catch (e) {
      console.error(`FAIL game ${g} round ${s.round} ${p} ${phase} (${level}): ${e.stack}`);
      process.exit(1);
    }
    const ms = performance.now() - t0;
    stats.ms[phase] = (stats.ms[phase] || 0) + ms; stats.n[phase] = (stats.n[phase] || 0) + 1; stats.maxMs = Math.max(stats.maxMs, ms);
    stats.actions += r.actions.length;
    if (r.state === s || (r.state.phase === phase && r.state.turn === s.turn && r.state.round === s.round && !r.state.winner)) throw new Error(`no progress: ${p} ${phase}`);
    s = r.state;
    if (phase === 'combat' && s.phase === 'battle') pending = Object.entries(s.battles).filter(([, b]) => b.kind !== 'raid' && b.status !== 'done').map(([id, b]) => ({ id, kind: b.kind, o: battleOdds(s, id, 150) }));
    if (phase === 'battle' && pending) {
      for (const x of pending) {
        const b = s.battles[x.id]; if (!b || !x.o) continue;
        const k = `${level} ${x.kind} ${Math.min(9, Math.floor(x.o.win * 10))}`;
        const won = b.result === 'attacker' && (b.kind === 'sea' || sideOf(s.zones[b.zone].owner) === sideOf(p));
        calib[k] ??= { n: 0, won: 0, retreat: 0 }; calib[k].n++; if (won) calib[k].won++; if (b.result === 'retreat') calib[k].retreat++;
      }
      pending = null;
    }
    check(s, `game ${g} round ${s.round} after ${p} ${phase}`);
    const key = `${s.round}:${s.turn}`;
    if (key !== turnKey) {
      const tm = performance.now() - turnStart;
      stats.turns++; stats.turnMs += tm; stats.maxTurnMs = Math.max(stats.maxTurnMs, tm);
      turnStart = performance.now(); turnKey = key;
      if (verbose && s.turn === 0) {
        const inc = ORDER.map((q) => `${q.slice(0, 3)} ${income(s, q)}`).join(' ');
        const v = victoryStatus(s);
        console.log(`  end of round ${s.round - 1}: ${inc} | axis VCs ${v.theatres ? v.theatres.map((t) => `${t.id} ${t.held}/${t.target}`).join(' ') : v.axisVcs} | capitals taken ${v.capitalsTaken}`);
      }
    }
  }
  stats[s.winner ?? 'none']++;
  stats.rounds += s.round;
  const units = (side) => Object.values(s.zones).flatMap((z) => z.units).filter((u) => sideOf(u.owner) === side).length;
  const land = (side) => landIds().filter((id) => sideOf(s.zones[id].owner) === side).reduce((n, id) => n + 1, 0);
  console.log(`game ${g}: ${s.winner ? `${s.winner} win in round ${s.endRound ?? s.round}` : `no winner by round ${maxRounds}`} | axis ${land('axis')} lands ${units('axis')} units | allies ${land('allies')} lands ${units('allies')} units | income axis ${ORDER.filter((q) => sideOf(q) === 'axis').reduce((n, q) => n + income(s, q), 0)} allies ${ORDER.filter((q) => sideOf(q) === 'allies').reduce((n, q) => n + income(s, q), 0)} | state ${JSON.stringify(s).length} bytes`);
  if (verbose) for (const l of s.log.slice(-6)) console.log('   ', l.msg.split('\n')[0]);
}
const avg = (k) => (stats.ms[k] / stats.n[k]).toFixed(1);
console.log(`${rules}: axis=${axis} allies=${allies} | axis ${stats.axis} allies ${stats.allies} none ${stats.none} | avg rounds ${(stats.rounds / +games).toFixed(1)}`);
console.log(`ms per phase: ${Object.keys(stats.ms).map((k) => `${k} ${avg(k)}`).join(', ')} | slowest phase ${stats.maxMs.toFixed(0)} ms | per turn avg ${(stats.turnMs / stats.turns).toFixed(0)} ms, max ${stats.maxTurnMs.toFixed(0)} ms | ${(stats.actions / stats.turns).toFixed(1)} actions per turn`);
if (args.includes('-c')) for (const k of Object.keys(calib).sort()) console.log(`  predicted ${k}0%+: ${calib[k].n} battles, won ${(100 * calib[k].won / calib[k].n).toFixed(0)}%, retreated ${calib[k].retreat}`);
