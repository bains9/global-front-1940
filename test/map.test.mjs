// The board against the real Global 1940 map: every land border, sea-zone link, coast, value and marker
// (tools/borders.mjs and tools/seas.mjs hold what was read off the map; the map build checks the same lists).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BORDERS } from '../tools/borders.mjs';
import { SEA_LINKS, COASTS } from '../tools/seas.mjs';
import { LANDS, SEAS, ADJ, CANALS, TAGS } from '../public/engine/board.js';
import { useMap, zone, zoneName, neighbors, canalOn } from '../public/engine/map.js';
import { newGame, RULESETS } from '../public/engine/index.js';
import { canalBlock } from '../public/engine/move.js';
import { income } from '../public/engine/state.js';

const board = () => useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
const isSea = (id) => /^sz\d+$/.test(id);
const key = (a, b) => [a, b].sort().join(' - ');
const pairs = (list) => [...new Set(list.map(([a, b]) => key(a, b)))].sort();
const links = (want) => pairs(Object.entries(ADJ).flatMap(([a, ns]) => ns.filter((b) => want(a, b)).map((b) => [a, b])));

test('the board has the real map\'s 206 territories and 128 sea zones, and nothing else', () => {
  assert.equal(LANDS.length, 206);
  assert.deepEqual(SEAS.map((s) => s.id), Array.from({ length: 128 }, (_, i) => `sz${i + 1}`));
  assert.deepEqual(Object.keys(ADJ).sort(), [...LANDS, ...SEAS].map((z) => z.id).sort());
});

test('territories border the ones they border on the real map', () => {
  board(); // the deserts, mountains and marshes no one may enter are left out: borders with them mean nothing
  assert.deepEqual(links((a, b) => !isSea(a) && !isSea(b) && !zone(a).impassable && !zone(b).impassable), pairs(BORDERS));
});

test('sea zones touch the ones they touch on the real map', () => {
  assert.deepEqual(links((a, b) => isSea(a) && isSea(b)), pairs(SEA_LINKS));
});

test('every sea zone serves the coasts it serves on the real map', () => {
  board();
  assert.deepEqual(links((a, b) => isSea(a) !== isSea(b) && !zone(a).impassable && !zone(b).impassable),
    pairs(Object.entries(COASTS).flatMap(([s, ls]) => ls.map((l) => [s, l]))));
});

test('Alberta has Canada\'s Arctic coast, Yukon has none, and Colombia only the Pacific one, as on the real map (audit D97, D98)', () => {
  const coast = (id) => ADJ[id].filter(isSea).sort();
  assert.deepEqual(coast('prairies'), ['sz120', 'sz121']);
  assert.deepEqual(coast('northwest-territories'), []);
  assert.deepEqual(coast('colombia'), ['sz64']);
  assert.deepEqual(coast('venezuela'), ['sz89']);
});

test('territory values add up to each power\'s real starting income', () => {
  board();
  const s = newGame({ rules: 'standard' });
  assert.deepEqual(Object.fromEntries(Object.keys(s.powers).map((p) => [p, income(s, p)])),
    { germany: 30, ussr: 37, japan: 26, usa: 52, china: 12, uk: 45, italy: 10, anzac: 10, france: 19 });
});

test('straits and canals sit between the real sea zones', () => {
  board();
  const at = (a, b) => canalOn(`sz${a}`, `sz${b}`)?.id;
  assert.deepEqual([at(98, 81), at(64, 89), at(99, 100), at(112, 113), at(91, 92)], ['suez', 'panama', 'turkish-straits', 'danish-straits', 'gibraltar']);
  for (const c of CANALS) assert.ok(neighbors(c.seas[0]).includes(c.seas[1]), c.id);
});

// The territory at a point of the drawn map.
const drawn = JSON.parse(readFileSync(new URL('../public/data/geometry.json', import.meta.url), 'utf8'));
function landAt([x, y]) {
  return LANDS.find(({ id }) => {
    let inside = false;
    for (const ring of drawn.zones[id].path.split('M').filter(Boolean)) {
      const pts = ring.replace('Z', '').split('L').map((q) => q.trim().split(/[ ,]+/).map(Number));
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  })?.id;
}

test('the Suez Canal is the border between Egypt and Trans-Jordan', () => {
  const { line } = drawn.canals.find((c) => c.id === 'suez');
  for (const [x, y] of line.slice(1, -1)) { // the ends lie in the sea
    assert.equal(landAt([x - 1, y]), 'egypt', 'the west bank');
    assert.equal(landAt([x + 1, y]), 'trans-jordan', 'the east bank');
  }
  assert.equal(landAt([2249, 935]), 'trans-jordan', 'the Sinai');
});

for (const rules of Object.keys(RULESETS)) {
  test(`ships pass the Suez Canal only with both Egypt and Trans-Jordan: ${rules}`, () => {
    board();
    const s = newGame({ rules });
    const ship = { id: 'x', type: 'cruiser', owner: 'italy', spent: 0, dmg: 0 };
    const passes = (egypt, jordan) => {
      s.zones.egypt.owner = egypt; s.zones['trans-jordan'].owner = jordan;
      s.turnInfo.canalOwners = { egypt, 'trans-jordan': jordan }; // held since the turn began
      return [canalBlock(s, 'italy', ship, 'sz98', 'sz81'), canalBlock(s, 'italy', ship, 'sz81', 'sz98')].every((why) => why === null);
    };
    assert.equal(passes('italy', 'italy'), true, 'both');
    assert.equal(passes('italy', 'germany'), true, 'both, one of them an ally\'s');
    assert.equal(passes('italy', 'uk'), false, 'Egypt alone');
    assert.equal(passes('uk', 'italy'), false, 'Trans-Jordan alone');
    assert.equal(passes('uk', 'uk'), false, 'neither');
  });
}

test('convoy and kamikaze zones are the ones marked on the real map', () => {
  const marked = (k) => SEAS.filter((s) => s[k]).map((s) => +s.id.slice(2));
  assert.deepEqual(marked('convoy'), [1, 6, 10, 19, 20, 26, 35, 36, 37, 39, 41, 42, 43, 44, 54, 62, 63, 70, 71, 72, 80, 82, 85, 89, 93, 97, 98, 99, 101, 105, 106, 109, 119, 125]);
  assert.deepEqual(marked('kamikaze'), [6, 17, 19, 20, 22, 35]);
});

test('the Caspian is landlocked: no ship reaches it from another sea', () => {
  assert.deepEqual(ADJ.sz128.filter(isSea), []);
});

test('a sea zone without a name of its own goes by its number', () => {
  board();
  assert.equal(zoneName('sz12'), 'Sea Zone 12');
  assert.equal(zoneName('sz6'), 'Sea of Japan');
});
