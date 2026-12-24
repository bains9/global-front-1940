// What the board writes on land no power holds, and where the canals run (2026-12-22).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SETUP } from '../public/engine/board.js';
import { newGame, landStatus, canalHolder } from '../public/engine/index.js';
import { REGIONS, isCapital, seaSub, seaMarks, markText } from '../public/js/board.js';

const geo = JSON.parse(fs.readFileSync(new URL('../public/data/geometry.json', import.meta.url), 'utf8'));

test('land no unit can enter is marked impassable in every ruleset', () => {
  for (const ruleset of ['standard', 'lhtr', 'bloodbath']) {
    const s = newGame({ setup: SETUP, rules: ruleset });
    for (const id of ['sahara', 'tibet', 'pripet-marshes']) assert.equal(landStatus(s, id), 'impassable', `${ruleset} ${id}`);
  }
});

test('a neutral is marked with the side it leans to, until a power takes it', () => {
  const s = newGame({ setup: SETUP });
  assert.deepEqual(['yugoslavia', 'brazil', 'bulgaria', 'iraq', 'sweden', 'java', 'france'].map((id) => landStatus(s, id)),
    ['allies', 'allies', 'axis', 'axis', 'strict', 'dutch', null]);
  s.zones.bulgaria.owner = 'germany';
  s.zones.sweden.neutral = 'allies'; // Germany attacked another strict neutral
  assert.deepEqual(['bulgaria', 'sweden'].map((id) => landStatus(s, id)), [null, 'allies']);
});

test('Tournament Rules close every neutral, so all of them are marked impassable; Dutch land is no neutral', () => {
  const s = newGame({ setup: SETUP, rules: 'lhtr' });
  for (const id of ['yugoslavia', 'bulgaria', 'sweden', 'turkey', 'persia']) assert.equal(landStatus(s, id), 'impassable', id);
  for (const id of ['java', 'sumatra', 'celebes', 'dutch-new-guinea', 'dutch-guiana']) assert.equal(landStatus(s, id), 'dutch', id);
});

test('a canal is held by the side that holds all the land beside it', () => {
  const s = newGame({ setup: SETUP });
  assert.equal(canalHolder(s, 'panama'), 'allies');
  assert.equal(canalHolder(s, 'suez'), 'allies');
  s.zones.egypt.owner = 'italy';
  assert.equal(canalHolder(s, 'suez'), null);
  s.zones['trans-jordan'].owner = 'germany';
  assert.equal(canalHolder(s, 'suez'), 'axis');
});

test('the map has a line for both canals, from sea to sea', () => {
  assert.deepEqual(geo.canals.map((c) => c.id), ['suez', 'panama']);
  for (const c of geo.canals) {
    const [[x0, y0], [x1, y1]] = [c.line[0], c.line.at(-1)];
    assert.ok(Math.hypot(x1 - x0, y1 - y0) > 4, `${c.id} is too short to see`);
  }
});

test('every place a region button frames is on the map', () => {
  for (const [name, ids] of Object.entries(REGIONS)) for (const id of ids) assert.ok(geo.zones[id]?.anchor, `${name}: ${id}`);
});

test('Calcutta is marked as a capital only where the UK keeps two treasuries', () => {
  const std = newGame({ setup: SETUP }), lhtr = newGame({ setup: SETUP, rules: 'lhtr' });
  assert.deepEqual(['india', 'united-kingdom', 'hawaii'].map((id) => isCapital(std, id)), [true, true, false]);
  assert.deepEqual(['india', 'united-kingdom'].map((id) => isCapital(lhtr, id)), [false, true]);
});

const count = (marks, kind) => [...marks.values()].flat().filter((m) => m.kind === kind).length;

test('every convoy zone and kamikaze zone has its symbol, where the ruleset uses them', () => {
  for (const rules of ['standard', 'blitz', 'bloodbath']) {
    const marks = seaMarks(newGame({ setup: SETUP, rules }));
    assert.deepEqual([count(marks, 'convoy'), count(marks, 'kamikaze')], [34, 6], rules);
    assert.deepEqual(marks.get('sz19').map((m) => m.kind), ['kamikaze', 'convoy'], 'both, in the order the real map prints them');
    assert.deepEqual(marks.get('sz17').map((m) => m.kind), ['kamikaze']);
    assert.equal(marks.get('sz18'), undefined);
  }
  assert.equal(seaMarks(newGame({ setup: SETUP, rules: 'lhtr' })).size, 0, 'Tournament Rules have neither');
  assert.equal(seaMarks(null).size, 0, 'no game yet');
});

test('a kamikaze symbol counts the strikes Japan has left', () => {
  const s = newGame({ setup: SETUP }), mark = () => seaMarks(s).get('sz17')[0];
  assert.deepEqual(mark(), { kind: 'kamikaze', left: 6, locked: false });
  s.kamikazes = 2;
  assert.equal(mark().left, 2);
  s.kamikazes = 0;
  assert.deepEqual(mark(), { kind: 'kamikaze', left: 0, locked: false }, 'used up, not locked');
  const b = newGame({ setup: SETUP, rules: 'bloodbath' });
  assert.deepEqual(seaMarks(b).get('sz17')[0], { kind: 'kamikaze', left: 0, locked: true });
  b.kamikazeOpen = true;
  assert.deepEqual(seaMarks(b).get('sz17')[0], { kind: 'kamikaze', left: 6, locked: false });
});

test('a convoy symbol names the powers whose income enemy ships there threaten', () => {
  const s = newGame({ setup: SETUP }), raided = (id) => seaMarks(s).get(id).find((m) => m.kind === 'convoy').raided;
  for (const z of Object.values(s.zones)) z.units = z.units.filter((u) => u.type === 'infantry'); // no ships anywhere
  assert.ok([...seaMarks(s).values()].flat().every((m) => !m.raided?.length));
  s.zones.sz109.units.push({ id: 'x1', type: 'submarine', owner: 'germany', spent: 0, dmg: 0 });
  assert.deepEqual(raided('sz109'), ['uk']);
  assert.deepEqual(raided('sz106'), [], 'only where the ships are');
  s.zones.sz109.units.push({ id: 'x2', type: 'destroyer', owner: 'uk', spent: 0, dmg: 0 });
  assert.deepEqual(raided('sz109'), ['uk'], 'its own ships are no threat');
  s.zones.sz6.units.push({ id: 'x3', type: 'cruiser', owner: 'usa', spent: 0, dmg: 0 });
  assert.deepEqual(raided('sz6'), [], 'the USA and Japan are at peace');
});

test('a sea zone\'s second line is its number', () => {
  assert.equal(seaSub('sz109'), 'SZ 109');
});

test('each symbol says in words what it shows', () => {
  const adj = (p) => ({ uk: 'British', anzac: 'ANZAC' })[p];
  assert.deepEqual([
    { kind: 'kamikaze', left: 6, locked: false }, { kind: 'kamikaze', left: 1, locked: false }, { kind: 'kamikaze', left: 0, locked: false }, { kind: 'kamikaze', left: 0, locked: true },
    { kind: 'convoy', raided: [] }, { kind: 'convoy', raided: ['uk'] }, { kind: 'convoy', raided: ['uk', 'anzac'] },
  ].map((m) => markText(m, adj)), [
    'Kamikaze zone: 6 strikes left', 'Kamikaze zone: 1 strike left', 'Kamikaze zone: no strikes left', 'Kamikaze zone: not open yet',
    'Convoy zone', 'Convoy zone: enemy ships threaten British income', 'Convoy zone: enemy ships threaten British and ANZAC income',
  ]);
});
