// The real starting setup on our map: strength by front, factories, Kwangtung with Hong Kong inside it,
// and games saved before Hong Kong joined Kwangtung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newGame, applyAction, victoryStatus } from '../public/engine/index.js';
import { income } from '../public/engine/state.js';
import { upgradeState } from '../public/engine/upgrade.js';
import { useMap, vcZone, neighbors } from '../public/engine/map.js';
import { LANDS, SEAS, ADJ, CANALS, SETUP } from '../public/engine/board.js';
import { onOldBoard, again } from './helpers.mjs';

const board = () => useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS });
const count = (s, power, zones, type) => zones.flatMap((z) => s.zones[z].units).filter((u) => u.owner === power && (!type || u.type === type)).length;

test('the setup checker passes: every power has the real unit totals', () => {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../tools/check-setup.mjs', import.meta.url))], { encoding: 'utf8' });
  assert.match(out, /setup OK/);
});

test('Kwangtung starts British, worth 3, with Hong Kong as its city and a naval base', () => {
  board();
  const s = newGame({ setup: SETUP });
  assert.equal(vcZone('Hong Kong'), 'kwangtung');
  assert.equal(s.zones['hong-kong'], undefined);
  assert.equal(s.zones.kwangtung.owner, 'uk');
  assert.ok(s.zones.kwangtung.navalbase);
  assert.equal(count(s, 'uk', ['kwangtung'], 'infantry'), 2);
  assert.equal(LANDS.find((l) => l.id === 'kwangtung').value, 3);
  assert.equal(s.zones.kwangsi.owner, 'japan');
  assert.ok(neighbors('kwangsi').includes('kwangtung'), 'Japan can attack Kwangtung from Kwangsi');
});

test('the fronts start at the real strength', () => {
  board();
  const s = newGame({ setup: SETUP });
  for (const id of ['amur', 'sakha', 'buryatia']) assert.equal(count(s, 'ussr', [id], 'infantry'), 6, id);
  assert.equal(count(s, 'germany', ['germany'], 'infantry'), 11);
  assert.equal(count(s, 'japan', ['manchuria'], 'infantry'), 6);
  assert.deepEqual(['cruiser', 'battleship'].map((t) => count(s, 'uk', ['sz110'], t)), [1, 1]);
  assert.deepEqual(['carrier', 'battleship', 'destroyer', 'cruiser', 'transport', 'submarine'].map((t) => count(s, 'japan', ['sz6'], t)), [2, 1, 2, 1, 1, 1]);
  assert.equal(count(s, 'france', ['france'], 'infantry'), 6);
  assert.equal(count(s, 'uk', ['france'], 'tank'), 1);
  assert.equal(count(s, 'france', ['united-kingdom'], 'infantry'), 2);
  assert.equal(count(s, 'anzac', ['egypt'], 'infantry'), 2);
});

test('factories stand where the real ones do', () => {
  board();
  const s = newGame({ setup: SETUP });
  const size = (z) => s.zones[z].factory?.size ?? null;
  for (const z of ['western-france', 'southern-france', 'leningrad', 'ukraine', 'stalingrad', 'quebec', 'southern-italy', 'south-africa', 'new-south-wales']) assert.equal(size(z), 'minor', z);
  for (const z of ['france', 'germany', 'western-germany', 'northern-italy', 'moscow', 'united-kingdom', 'india', 'japan']) assert.equal(size(z), 'major', z);
  for (const z of ['urals', 'manchuria', 'ontario', 'korea']) assert.equal(size(z), null, z);
});

test('air and naval bases stand where the real ones do', () => {
  board();
  const s = newGame({ setup: SETUP });
  const having = (kind) => Object.keys(s.zones).filter((z) => s.zones[z][kind]).sort();
  assert.deepEqual(having('airbase'), [
    'united-kingdom', 'scotland', 'iceland', 'france', 'western-germany', 'southern-italy', 'leningrad', 'moscow', 'eastern-us', // Europe
    'western-us', 'hawaii', 'midway', 'wake', 'guam', 'philippines', 'japan', 'carolines', 'india', 'queensland', 'new-zealand', // Pacific
  ].sort());
  assert.deepEqual(having('navalbase'), [
    'united-kingdom', 'maritimes', 'gibraltar', 'egypt', 'south-africa', 'western-france', 'southern-france', 'western-germany',
    'southern-italy', 'leningrad', 'eastern-us', // Europe
    'western-us', 'hawaii', 'philippines', 'japan', 'carolines', 'india', 'malaya', 'kwangtung', 'new-south-wales', 'queensland', 'new-zealand', // Pacific
  ].sort());
});

// A game as it was saved before the merge: Kwangtung and Hong Kong apart.
function oldGame({ kwangtung, hongKong }) {
  board();
  const s = onOldBoard(newGame({ setup: [] }));
  let id = s.nextId;
  const units = (list) => list.map(([owner, type]) => ({ id: id++, type, owner, spent: 0, dmg: 0 }));
  s.zones.kwangtung = { owner: kwangtung.owner, orig: 'japan', neutral: null, units: units(kwangtung.units), factory: null, airbase: null, navalbase: null };
  s.zones['hong-kong'] = { owner: hongKong.owner, orig: 'uk', neutral: null, units: units(hongKong.units), factory: null, airbase: null, navalbase: { dmg: 1 } };
  s.nextId = id;
  s.turnInfo.heldAtStart = ['hong-kong', 'kwangtung', 'germany'];
  return s;
}

test('a saved game folds Hong Kong into Kwangtung when one side holds both', () => {
  const s = upgradeState(oldGame({ kwangtung: { owner: 'china', units: [['china', 'infantry'], ['uk', 'tank']] }, hongKong: { owner: 'uk', units: [['uk', 'tank']] } }));
  assert.equal(s.zones['hong-kong'], undefined);
  assert.equal(s.zones.kwangtung.owner, 'uk');
  assert.equal(s.zones.kwangtung.orig, 'uk');
  assert.deepEqual(s.zones.kwangtung.units.map((u) => u.type).sort(), ['infantry', 'tank', 'tank']);
  assert.deepEqual(s.zones.kwangtung.navalbase, { dmg: 1 });
  assert.deepEqual(s.turnInfo.heldAtStart, ['kwangtung', 'germany']);
  victoryStatus(s);
  assert.deepEqual(again(s), s, 'a second pass changes nothing');
});

test('a saved game split between the sides goes to Hong Kong\'s holder, and the other side is paid for its units', () => {
  const old = oldGame({ kwangtung: { owner: 'japan', units: [['japan', 'infantry'], ['japan', 'fighter']] }, hongKong: { owner: 'uk', units: [['uk', 'infantry']] } });
  const before = old.powers.japan.pus;
  const s = upgradeState(old);
  assert.equal(s.zones.kwangtung.owner, 'uk');
  assert.deepEqual(s.zones.kwangtung.units.map((u) => u.owner), ['uk']);
  assert.equal(s.powers.japan.pus, before + 3 + 10);
});

test('every ruleset opens on the new setup and Germany can play its first phase', () => {
  board();
  for (const rules of ['standard', 'lhtr', 'bloodbath', 'blitz']) {
    const s = newGame({ rules, setup: SETUP });
    assert.ok(income(s, 'germany') > 0, rules);
    assert.doesNotThrow(() => applyAction(s, { type: 'endPhase' }), rules);
  }
});
