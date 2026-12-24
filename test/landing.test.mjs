// A whole landing in one drag (2026-12-23: "drag and drop to where ever the rules allow"; "Build it"): load, sail and
// land are still separate orders to the engine, which tries them all before anything is offered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ashore, landings, landing, warFirst } from '../public/js/landing.js';
import { landOffers, landWords, recount, rowsNow, setCount, short, steps, words } from '../public/js/drag.js';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap } from '../public/engine/map.js';
import { newGame, applyAction, addUnit, startTurnInfo } from '../public/engine/index.js';
import { combatFaults } from '../public/engine/combatmove.js';
import { battleIn, lineUp } from '../public/engine/odds.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });

const start = (phase = 'combat', p = 'germany') => {
  const s = newGame({ rules: 'standard', setup: SETUP });
  s.turn = s.order.indexOf(p);
  s.phase = phase;
  s.turnInfo = startTurnInfo(s);
  return s;
};
const only = (s, zid, ...units) => { s.zones[zid].units = []; for (const [type, owner, n = 1] of units) for (let i = 0; i < n; i++) addUnit(s, zid, type, owner); return s.zones[zid].units; };
const group = (s, zid, type, cargo = false) => ({ key: `${cargo ? 'cargo:' : ''}${type}`, type, cargo, why: null, n: 9, units: s.zones[zid].units.filter((u) => u.type === type && !!u.on === cargo && u.owner === s.order[s.turn]) });
/** Norway is British, the North Sea and the Baltic hold only what a test puts there. */
const north = (phase = 'combat', ships = 1) => {
  const s = start(phase);
  if (phase === 'combat') { s.zones.norway.owner = 'uk'; only(s, 'norway', ['infantry', 'uk']); } else only(s, 'norway', ['infantry', 'germany']);
  for (const z of ['sz111', 'sz112', 'sz113', 'sz115', 'sz125', 'sz126']) only(s, z);
  only(s, 'sz114', ['transport', 'germany', ships]);
  only(s, 'germany', ['infantry', 'germany', 5], ['tank', 'germany'], ['fighter', 'germany']);
  return s;
};
const seas = (ways) => ways.map((w) => w.sea);
const run = (s, orders) => orders.reduce((g, o) => applyAction(g, { type: 'move', ...o }), s);

test('infantry on the coast can be landed across the sea: load, sail, land', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry').slice(0, 2);
  const ways = landings(s, 'germany', men).get('norway');
  assert.equal(ways[0].load, 'sz114');
  assert.equal(ways[0].sea, 'sz113', 'the nearest sea first');
  assert.ok(seas(ways).includes('sz112'), 'and the other ways round');
  const { orders, state } = landing(s, men, 'norway', ways[0]);
  assert.deepEqual(orders.map((o) => o.to), ['sz114', 'sz113', 'norway']);
  assert.deepEqual(run(s, orders), state, 'the orders are plain moves, given one after another');
  assert.equal(state.zones.norway.units.filter((u) => u.owner === 'germany').length, 2);
  assert.deepEqual(combatFaults(state, 'germany'), [], 'and the turn can go on from there');
});

test('one way over for each shore is enough to light it', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry');
  const all = landings(s, 'germany', men), quick = landings(s, 'germany', men, null, true);
  assert.deepEqual([...quick.keys()].sort(), [...all.keys()].sort());
  assert.ok([...quick.values()].every((w) => w.length === 1));
});

test('a loaded transport needs only to sail and land', () => {
  const s = north('noncombat'), [ship] = s.zones.sz114.units, man = addUnit(s, 'sz114', 'infantry', 'germany') ?? s.zones.sz114.units.at(-1);
  man.on = ship.id;
  const way = landings(s, 'sz114', [man]).get('norway')[0];
  assert.deepEqual([way.load, way.sea], [null, 'sz113']);
  assert.deepEqual(landing(s, [man], 'norway', way).orders, [{ units: [ship.id], to: 'sz113' }, { units: [man.id], to: 'norway' }]);
});

test('units loaded this turn can be landed on a far shore, though each has a shipmate who must land too', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry'), two = men.slice(0, 2);
  const g = run(s, [{ units: two.map((u) => u.id), to: 'sz114' }]), aboard = g.zones.sz114.units.filter((u) => u.on);
  assert.equal(aboard.length, 2);
  assert.deepEqual([landings(g, 'sz114', aboard).get('norway')?.[0].sea, landings(g, 'sz114', aboard).get('norway')?.[0].warn], ['sz113', '']);
  assert.equal(landings(g, 'sz114', aboard.slice(0, 1)).has('norway'), true, 'one of them first is fine as well: the other can follow');
  const { state } = landing(g, aboard, 'norway', { load: null, sea: 'sz113' });
  assert.deepEqual(combatFaults(state, 'germany'), []);
});

test('a second unit can go after one that is aboard already', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry');
  const g = run(s, [{ units: [men[0].id], to: 'sz114' }]), rest = g.zones.germany.units.filter((u) => u.type === 'infantry');
  assert.equal(landings(g, 'germany', rest).get('norway')?.[0].sea, 'sz113');
});

test('no transport, or none that can still sail there: nowhere to land', () => {
  const s = north();
  only(s, 'sz114');
  assert.equal(landings(s, 'germany', s.zones.germany.units.filter((u) => u.type === 'infantry')).size, 0);
});

test('in combat move only enemy land: what is loaded then must land on it this turn', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry');
  assert.equal(landings(s, 'germany', men).has('denmark'), false);
  const t = north('noncombat');
  assert.equal(landings(t, 'germany', t.zones.germany.units.filter((u) => u.type === 'infantry')).has('denmark'), true);
});

test('a sea with enemy warships comes last, with the engine\'s word on what it needs', () => {
  const s = north();
  only(s, 'sz113', ['destroyer', 'uk']);
  const men = s.zones.germany.units.filter((u) => u.type === 'infantry');
  const ways = landings(s, 'germany', men).get('norway');
  assert.equal(ways.at(-1).sea, 'sz113');
  assert.equal(ways.at(-1).fight, true);
  assert.match(ways.at(-1).warn, /Kattegat/);
  addUnit(s, 'sz113', 'cruiser', 'germany'); // a warship of one's own already there to fight
  const again = landings(s, 'germany', men).get('norway').find((w) => w.sea === 'sz113');
  assert.equal(again.fight, true);
  assert.equal(again.warn, '');
});

test('the planned battle counts the units that wait at sea to land', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry').slice(0, 2);
  only(s, 'sz113', ['destroyer', 'uk'], ['cruiser', 'germany']);
  const way = landings(s, 'germany', men).get('norway').find((w) => w.sea === 'sz113'), x = battleIn(landing(s, men, 'norway', way).state, 'norway');
  assert.equal(lineUp(x.s, x.b).att.length, 0);
  assert.deepEqual(lineUp(ashore(x.s, 'norway'), x.b).att.map((a) => [a.u.type, a.v]), [['infantry', 1], ['infantry', 1]]);
  assert.equal(lineUp(x.s, x.b).att.length, 0, 'on a copy');
});

test('as many as the transports hold, tank and infantry together', () => {
  const s = north(), [o] = landOffers(s, 'germany', 'norway', [group(s, 'germany', 'infantry'), group(s, 'germany', 'tank'), group(s, 'germany', 'fighter')].map((r) => ({ ...r, n: r.units.length })));
  assert.deepEqual(o.rows.map((r) => [r.type, r.n]), [['infantry', 1], ['tank', 1]]);
  assert.deepEqual(o.left.map((r) => r.type), ['fighter'], 'planes don\'t go by ship');
  const two = setCount(s, 'norway', setCount(s, 'norway', o.rows, 'tank', 0, o.way), 'infantry', 2, o.way);
  assert.deepEqual(two.map((r) => [r.type, r.n, r.max]), [['infantry', 2, 2], ['tank', 0, 0]]);
});

test('two transports carry twice as many, and more units beat a shorter way', () => {
  const s = north('combat', 2), [o] = landOffers(s, 'germany', 'norway', [{ ...group(s, 'germany', 'infantry'), n: 5 }]);
  assert.deepEqual(o.rows.map((r) => [r.n, r.max]), [[4, 4]]);
  assert.equal(short(s, 'norway', o.rows, o.way), 'The transports in Baltic Sea have room for only 4 of 5 infantry.');
  assert.equal(recount(s, 'norway', o.rows, o.way)[0].max, 4);
});

test('the steps are told before anything is ordered', () => {
  const s = north(), [o] = landOffers(s, 'germany', 'norway', [{ ...group(s, 'germany', 'infantry'), n: 5 }]);
  assert.deepEqual(steps(s, 'norway', o.rows, o.way), { list: ['Load onto 1 transport in Baltic Sea', 'Sail to Kattegat', 'Land in Norway'], along: '' });
  const w = words(s, 'germany', 'germany', 'norway', o.rows, { way: o.way });
  assert.deepEqual(w, { kind: 'attack', act: 'Attack Norway by sea', order: 'Attack Norway with 2 infantry' });
  assert.deepEqual(landWords(s, 'germany', 'norway'), { kind: 'attack', act: 'Attack Norway by sea' });
  const t = north('noncombat');
  assert.deepEqual(landWords(t, 'germany', 'norway'), { kind: 'move', act: 'Land in Norway by sea' });
});

test('units already aboard a ship that sails are named', () => {
  const s = north('noncombat'), [ship] = s.zones.sz114.units;
  addUnit(s, 'sz114', 'tank', 'germany');
  s.zones.sz114.units.at(-1).on = ship.id;
  const [o] = landOffers(s, 'germany', 'norway', [{ ...group(s, 'germany', 'infantry'), n: 5 }]);
  assert.deepEqual(o.rows.map((r) => [r.n, r.max]), [[1, 1]]);
  assert.equal(steps(s, 'norway', o.rows, o.way).along, '1 tank already aboard sails along.');
});

test('a shore of a power at peace: war has to be declared first, and then it can be done', () => {
  const s = north(), men = s.zones.germany.units.filter((u) => u.type === 'infantry');
  s.zones.norway.owner = 'ussr';
  only(s, 'norway', ['infantry', 'ussr']);
  assert.equal(landings(s, 'germany', men).has('norway'), false);
  assert.equal(warFirst(s, 'germany', 'norway', men), 'ussr');
  assert.equal(warFirst(s, 'germany', 'japan', men), null);
});

test('the panel goes on counting only the units that were dropped', () => {
  const units = [{ id: 'a' }, { id: 'b' }, { id: 'c' }], groups = [{ key: 'cargo:infantry', units }, { key: 'tank', units: [{ id: 'd' }] }];
  assert.deepEqual(rowsNow(groups, ['cargo:infantry'], new Set(['b', 'c']), { 'cargo:infantry': 3 }).map((r) => [r.key, r.n, r.units.map((u) => u.id)]), [['cargo:infantry', 2, ['b', 'c']]]);
});
