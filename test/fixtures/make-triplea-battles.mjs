// Makes the fixture test/fixtures/triplea-battles.json again: the battle events of real battles, as the Java
// program's GET /state?events=<n> tells them, from one game with a seed (20261229, research off, every seat a person):
//
//   normandy   Germany's 4 infantry, 2 artillery and 3 tanks on France's infantry and artillery: a land battle
//   france     infantry, artillery, mechanized infantry and a fighter on France, left after one round: guns at the plane, a retreat
//   sea110     submarines and tactical bombers on two navies in one sea zone: a strike before the others fire, a ship that takes a hit
//   sea111     submarines, a battleship and fighters on ships with a destroyer among them
//   kwangtung  Japan's infantry from a troopship, a battleship and a cruiser firing from the sea: a landing
//
// Run it when the events' shape changes:
//
//   TRIPLEA_HOME=<the TripleA copy> JAVA_HOME=<Java 25> node test/fixtures/make-triplea-battles.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineHome, startHost } from '../../triplea/host.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = engineHome();
if (!home) { console.error('Set TRIPLEA_HOME (or TRIPLEA_INSTALL and TRIPLEA_XML) and JAVA_HOME first.'); process.exit(2); }
const PLAYERS = ['Germans', 'Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'UK_Pacific', 'Italians', 'ANZAC', 'French'];
const SEED = 20261229;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-fixtures-'));
const host = await startHost({ ...home, work });
const events = [];
const query = () => `log=999999999&ids=1&events=${events.length}`;

async function rest() {
  const state = await host.rest(300000, query());
  if (state.eventsFrom !== undefined && state.eventsFrom !== events.length) throw new Error(`events from ${state.eventsFrom}, held ${events.length}`);
  events.push(...(state.events ?? []));
  return state;
}
/** The plain answer to a question nobody here cares about. */
function plain(q) {
  if (q.kind === 'purchase') return { buy: {} };
  if (q.kind === 'battle') return { fight: q.battles[0].at, type: q.battles[0].type };
  if (q.kind === 'losses') return { suggested: true };
  if (q.kind === 'retreat') return { stay: true };
  if (q.kind === 'confirm') return { yes: true };
  if (q.kind === 'pickPlace') return { place: q.places[0] };
  if (q.kind === 'pickUnits') return { ids: [] };
  return { done: true };
}
async function answer(state, reply, may = false) {
  const taken = (await host.post('/answer', { id: state.question.id, answer: reply })).taken;
  if (taken !== 'applied') throw new Error(`the answer to ${state.question.kind} was ${taken}`);
  const next = await rest();
  if (next.question?.last?.startsWith('refused')) {
    if (!may) throw new Error(`${JSON.stringify(reply)} -> ${next.question.last}`);
    console.log(`  not made: ${JSON.stringify(reply)} -> ${next.question.last}`);
  }
  return next;
}
/** Answers until `stop(question)` says so; `own(question)` may give an answer of its own. */
async function until(state, stop, own = () => null) {
  let s = state;
  while (!s.over && !stop(s.question)) s = await answer(s, own(s.question) ?? plain(s.question));
  return s;
}
/** A move by the route the engine itself gives for it. `may`: it is no fault if it cannot be made. */
async function move(state, from, to, units, may = false) {
  const got = await host.post('/ask', { id: state.question.id, what: 'reach', from, units });
  const entry = (got.reach ?? []).find((e) => e.to === to);
  if (!entry) {
    if (!may) throw new Error(`${from} cannot reach ${to} with ${JSON.stringify(units)}: ${(got.reach ?? []).map((e) => e.to).join(', ')}`);
    console.log(`  not made: ${from} > ${to} ${JSON.stringify(units)} is out of reach`);
    return state;
  }
  return answer(state, { from, to, units, ...(entry.via?.length ? { via: entry.via } : {}) }, may);
}
const battleAt = (at, from = 0) => events.slice(from).find((e) => e.what === 'start' && e.at === at)?.battle ?? null;

try {
  await host.post('/start', { xml: home.xml, seats: Object.fromEntries(PLAYERS.map((p) => [p, 'person'])), seed: SEED, options: { 'Tech Development': false } });
  let s = await rest();
  s = await until(s, (q) => q.kind === 'move');
  // Germany's attacks
  s = await move(s, 'Holland Belgium', 'Normandy Bordeaux', { infantry: 4, artillery: 2, armour: 3 });
  s = await move(s, 'Western Germany', 'France', { infantry: 3, artillery: 1, mech_infantry: 4 });
  s = await move(s, 'Holland Belgium', 'France', { fighter: 1 });
  for (const from of ['103 Sea Zone', '108 Sea Zone', '117 Sea Zone']) s = await move(s, from, '110 Sea Zone', { submarine: 1 }, true);
  s = await move(s, 'Western Germany', '110 Sea Zone', { tactical_bomber: 3 }, true);
  for (const from of ['118 Sea Zone', '124 Sea Zone']) s = await move(s, from, '111 Sea Zone', { submarine: 1 }, true);
  s = await move(s, '113 Sea Zone', '111 Sea Zone', { battleship: 1 }, true);
  s = await move(s, 'Western Germany', '111 Sea Zone', { fighter: 2 }, true);
  console.log('Germany\'s moves:', s.question.made.map((m) => `${m.from} > ${m.to} ${JSON.stringify(m.units)}`).join('; '));
  s = await answer(s, { done: true });
  // the battles in a set order; France is left after its first round
  const order = ['Normandy Bordeaux', 'France', '110 Sea Zone', '111 Sea Zone'];
  s = await until(s, (q) => q.kind === 'move' || q.seat !== 'Germans', (q) => {
    if (q.kind === 'battle') { const next = order.find((at) => q.battles.some((b) => b.at === at)); return next ? { fight: next } : null; }
    if (q.kind === 'retreat' && q.site === 'France' && !q.submerge) return { to: q.to[0] };
    return null;
  });
  const named = Object.fromEntries([['normandy', 'Normandy Bordeaux'], ['france', 'France'], ['sea110', '110 Sea Zone'], ['sea111', '111 Sea Zone']].map(([k, at]) => [k, battleAt(at)]));
  const germansEnd = events.length;
  // on to Japan, everybody passing
  s = await until(s, (q) => q.seat === 'Japanese' && (q.kind === 'politics' || q.kind === 'move'));
  if (s.question.kind === 'politics') {
    const war = s.question.actions.find((a) => a.changes.some((c) => [c.a, c.b].includes('British') && /war/i.test(c.to)));
    if (!war) throw new Error(`no war on Britain to declare: ${JSON.stringify(s.question.actions)}`);
    s = await answer(s, { action: war.name });
    s = await until(s, (q) => q.kind === 'move');
  }
  s = await move(s, 'Kiangsu', '19 Sea Zone', { infantry: 2 });
  s = await move(s, '19 Sea Zone', '20 Sea Zone', { battleship: 1, transport: 1 });
  s = await move(s, '20 Sea Zone', 'Kwangtung', { infantry: 2 });
  s = await answer(s, { done: true });
  s = await until(s, (q) => q.kind === 'move' || q.seat !== 'Japanese');
  named.kwangtung = battleAt('Kwangtung', germansEnd);

  for (const [name, id] of Object.entries(named)) {
    const mine = events.filter((e) => e.battle === id);
    console.log(`${name}: ${id ? `${mine.length} events (${[...new Set(mine.map((e) => e.what))].join(', ')})` : 'NOT FOUGHT'}`);
  }
  const ids = new Set(Object.values(named));
  fs.writeFileSync(path.join(here, 'triplea-battles.json'), JSON.stringify({ seed: SEED, named, events: events.filter((e) => ids.has(e.battle)) }));
} finally {
  await host.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
