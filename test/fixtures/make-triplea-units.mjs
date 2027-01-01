// Makes the fixtures test/fixtures/triplea-units-*.json again: real replies of the Java program's
// GET /state?units=1, taken at four moments of Germany's first turn in a new game (seed 20261226, research off,
// every seat a person). Run it when the state's shape changes:
//
//   TRIPLEA_HOME=<the TripleA copy> JAVA_HOME=<Java 25> node test/fixtures/make-triplea-units.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineHome, startHost } from '../../triplea/host.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = engineHome();
if (!home) { console.error('Set TRIPLEA_HOME (or TRIPLEA_INSTALL and TRIPLEA_XML) and JAVA_HOME first.'); process.exit(2); }
const PLAYERS = ['Germans', 'Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'UK_Pacific', 'Italians', 'ANZAC', 'French'];
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-fixtures-'));
const host = await startHost({ ...home, work });
const QUERY = 'log=999999999&units=1';
const keep = (name, state) => { fs.writeFileSync(path.join(here, `triplea-units-${name}.json`), JSON.stringify(state)); console.log(`kept ${name}: ${state.step.name}, question ${state.question.kind}`); };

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
async function answer(state, reply) {
  const taken = (await host.post('/answer', { id: state.question.id, answer: reply })).taken;
  if (taken !== 'applied') throw new Error(`the answer to ${state.question.kind} was ${taken}`);
  const next = await host.rest(300000, QUERY);
  if (next.question?.last?.startsWith('refused')) throw new Error(`${JSON.stringify(reply)} -> ${next.question.last}`);
  return next;
}

try {
  await host.post('/start', { xml: home.xml, seats: Object.fromEntries(PLAYERS.map((p) => [p, 'person'])), seed: 20261226, options: { 'Tech Development': false } });
  let s = await host.rest(300000, QUERY);
  keep('start', s);
  s = await answer(s, { buy: { infantry: 4, artillery: 1, armour: 2 } });
  while (s.question.kind !== 'move') s = await answer(s, plain(s.question));
  keep('combat', s);
  // a boarding, a march with planes over it inside Germany's own land, and an attack
  s = await answer(s, { from: 'Germany', to: '114 Sea Zone', units: { infantry: 1, artillery: 1 } });
  s = await answer(s, { from: 'Western Germany', to: 'Holland Belgium', units: { infantry: -1, artillery: -1, armour: -1, mech_infantry: -1 } });
  s = await answer(s, { from: 'Western Germany', to: 'Holland Belgium', units: { fighter: 1, tactical_bomber: 1 } });
  // seventeen units against Yugoslavia's five infantry: it is taken, so the later fixtures have land conquered this turn
  for (const from of ['Greater Southern Germany', 'Slovakia Hungary', 'Romania']) s = await answer(s, { from, to: 'Yugoslavia', units: { infantry: -1, artillery: -1, armour: -1, mech_infantry: -1 } });
  s = await answer(s, { done: true });
  while (!(s.question.kind === 'move' && s.question.phase === 'noncombat')) {
    if (s.question.seat !== 'Germans') throw new Error(`${s.question.seat} was asked`);
    s = await answer(s, plain(s.question));
  }
  keep('noncombat', s);
  s = await answer(s, { done: true });
  if (s.question.kind !== 'place') throw new Error(`expected the place question, got ${s.question.kind}`);
  keep('place', s);
} finally {
  await host.stop();
  fs.rmSync(work, { recursive: true, force: true });
}
