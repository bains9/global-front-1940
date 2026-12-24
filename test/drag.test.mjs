// Dragging units on the map to where they go, then choosing how many (2026-12-23: "drag and drop units to where I am
// attacking...and then choose qty"). What a press takes along, where it can go, how many of each fit, and what it is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragPick, reaches, everywhere, party, offer, recount, setCount, takeAll, refusal, words, edgePush, howTo, facing, cardSpot, covers, short, shared, pointedAt } from '../public/js/drag.js';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { useMap, neighbors } from '../public/engine/map.js';
import { newGame, applyAction, addUnit, startTurnInfo, moveBlock, movesLeft } from '../public/engine/index.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });

/** A game with `p` to move, in combat move unless told otherwise. */
const start = (p = 'germany', { phase = 'combat', rules = 'standard' } = {}) => {
  const s = newGame({ rules, setup: SETUP });
  s.turn = s.order.indexOf(p);
  s.phase = phase;
  s.turnInfo = startTurnInfo(s);
  return s;
};
/** Units by type as the game screen groups them: cargo apart, the ones that can't move with the reason. */
const groupsIn = (s, zid, p = 'germany') => {
  const out = new Map();
  for (const u of s.zones[zid].units.filter((x) => x.owner === p)) {
    const cargo = !!u.on && u.type !== 'fighter' && u.type !== 'tactical', why = moveBlock(s, p, u, zid)?.[0] ?? (!cargo && movesLeft(s, u, zid) <= 0 ? 'no moves left' : null);
    const key = `${cargo ? 'cargo:' : ''}${u.type}${why ? `!${why}` : ''}`;
    if (!out.has(key)) out.set(key, { key, type: u.type, cargo, why, units: [] });
    out.get(key).units.push(u);
  }
  return [...out.values()];
};
const only = (s, zid, ...units) => { s.zones[zid].units = []; for (const [type, owner, n = 1] of units) for (let i = 0; i < n; i++) addUnit(s, zid, type, owner); };
const counts = (rows) => Object.fromEntries(rows.map((r) => [r.key, [r.n, r.max]]));
const pickOf = (groups) => Object.fromEntries(groups.filter((x) => !x.why && !x.cargo).map((x) => [x.key, x.units.length]));
/** Drop the picked groups of `from` on `to`. */
const drop = (s, from, to, pick, p = 'germany') => offer(s, to, party(groupsIn(s, from, p), pick, to));

// ---------- what a press takes along ----------
const grp = (key, type, n, extra = {}) => ({ key, type, cargo: false, why: null, units: Array.from({ length: n }, (_, i) => ({ id: `${key}${i}` })), ...extra });
const poland = () => [grp('infantry', 'infantry', 3), grp('tank', 'tank', 2), grp('aa!moves in non-combat', 'aa', 1, { why: 'moves in non-combat' })];
const none = { zone: null, pick: {} };

test('dragging a transport with no moves left takes the units aboard: they can still land', () => {
  const why = 'no moves left', ship = grp(`transport!${why}`, 'transport', 1, { why });
  const cargo = grp('cargo:infantry', 'infantry', 2, { cargo: true }), done = grp('cargo:tank!landed', 'tank', 1, { cargo: true, why: 'landed' });
  assert.deepEqual(dragPick(none, 'sz112', { type: 'transport' }, [ship, cargo, done]), { zone: 'sz112', pick: { 'cargo:infantry': 2 } });
  assert.deepEqual(dragPick(none, 'sz112', { type: 'transport' }, [ship, done]), { stuck: why, type: 'transport' });
});

test('dragging a piece takes every unit of that type that can move', () => {
  assert.deepEqual(dragPick(none, 'poland', { type: 'infantry' }, poland()), { zone: 'poland', pick: { infantry: 3 } });
});

test('dragging one of several picked types takes the whole pick', () => {
  const sel = { zone: 'poland', pick: { infantry: 2, tank: 1 } };
  assert.deepEqual(dragPick(sel, 'poland', { type: 'tank' }, poland()), sel);
});

test('dragging a piece of which some are picked keeps to the number picked', () => {
  const sel = { zone: 'poland', pick: { infantry: 2, tank: 0 } };
  assert.deepEqual(dragPick(sel, 'poland', { type: 'infantry' }, poland()), { zone: 'poland', pick: { infantry: 2, tank: 0 } });
});

test('dragging a piece that is not in the pick takes that type instead, here or elsewhere', () => {
  assert.deepEqual(dragPick({ zone: 'poland', pick: { infantry: 2 } }, 'poland', { type: 'tank' }, poland()), { zone: 'poland', pick: { tank: 2 } });
  assert.deepEqual(dragPick({ zone: 'germany', pick: { tank: 2 } }, 'poland', { type: 'tank' }, poland()), { zone: 'poland', pick: { tank: 2 } });
});

test('dragging a whole stack (a disc, zoomed out) takes everything there that can move, or the pick if there is one', () => {
  assert.deepEqual(dragPick(none, 'poland', { type: null }, poland()), { zone: 'poland', pick: { infantry: 3, tank: 2 } });
  const sel = { zone: 'poland', pick: { infantry: 1 } };
  assert.deepEqual(dragPick(sel, 'poland', { type: null }, poland()), sel);
});

test('dragging open ground takes the pick of that territory, and pans the map anywhere else', () => {
  const sel = { zone: 'poland', pick: { infantry: 3 } };
  assert.deepEqual(dragPick(sel, 'poland', null, poland()), sel);
  assert.equal(dragPick(sel, 'germany', null, poland()), null);
  assert.equal(dragPick(none, 'poland', null, poland()), null);
  assert.equal(dragPick({ zone: 'poland', pick: { infantry: 0 } }, 'poland', null, poland()), null);
});

test('a piece that cannot move says why instead of going along', () => {
  assert.deepEqual(dragPick(none, 'poland', { type: 'aa' }, poland()), { stuck: 'moves in non-combat', type: 'aa' });
  assert.deepEqual(dragPick(none, 'poland', { type: null }, [poland()[2]]), { stuck: 'moves in non-combat', type: 'aa' });
});

// ---------- where it can go ----------
// Every place lit for a unit is one the engine lets it go to, and no other: the engine's answer is asked for each unit, and
// for every place on the map, however far (2026-12-23: "drag and drop to where ever the rules allow").
const agrees = (s, p, zones) => {
  for (const from of zones) for (const x of groupsIn(s, from, p).filter((y) => !y.why)) {
    const u = x.units[0], lit = reaches(s, p, from, [u])[0];
    const allowed = Object.keys(s.zones).filter((to) => to !== from && !refusal(s, [u], to));
    assert.deepEqual([...lit].sort(), allowed.sort(), `${u.type} from ${from} in ${s.phase}`);
  }
};
test('the places lit for a unit are the ones the engine allows, in combat move', () => {
  const s = start();
  addUnit(s, 'sz113', 'transport', 'germany');
  addUnit(s, 'low-countries', 'aa', 'germany');
  agrees(s, 'germany', ['low-countries', 'western-germany', 'romania', 'norway', 'sz113', 'sz114', 'sz103']);
});

test('the places lit for a unit are the ones the engine allows, in non-combat move', () => {
  const s = start('germany', { phase: 'noncombat' });
  agrees(s, 'germany', ['western-germany', 'romania', 'norway', 'sz114']); // Romania's infantry may bring Bulgaria in, its planes and AA guns may not
  addUnit(s, 'romania', 'aa', 'germany');
  agrees(s, 'germany', ['romania']);
});

test('land units may not board where enemy warships are, and that place is not lit', () => {
  const s = start();
  addUnit(s, 'sz113', 'transport', 'germany');
  addUnit(s, 'sz113', 'destroyer', 'uk');
  agrees(s, 'germany', ['western-germany', 'denmark', 'sz113']);
});

test('cargo already on a ship that landed elsewhere goes only where that ship did', () => {
  const s = start('germany', { phase: 'noncombat' });
  only(s, 'sz114', ['transport', 'germany'], ['infantry', 'germany', 2]);
  const [ship, ...men] = s.zones.sz114.units;
  for (const u of men) u.on = ship.id;
  const t = applyAction(s, { type: 'move', units: [men[0].id], to: 'poland' });
  agrees(t, 'germany', ['sz114']);
  assert.deepEqual([...reaches(t, 'germany', 'sz114', [t.zones.sz114.units.find((u) => u.type === 'infantry')])[0]], ['poland']);
});

test('a power at war with nobody lights nothing in combat move', () => {
  const s = start('usa');
  const planes = s.zones['eastern-us'].units.filter((u) => u.owner === 'usa');
  assert.ok(planes.length);
  assert.equal(everywhere(reaches(s, 'usa', 'eastern-us', planes)).size, 0);
});

test('picked together, planes may go where only their own carrier lets them land, and cargo where its ship sails', () => {
  const s = start('germany', { phase: 'noncombat' });
  only(s, 'sz114', ['carrier', 'germany'], ['fighter', 'germany', 2], ['transport', 'germany'], ['infantry', 'germany']);
  const [carrier, a, b, ship, man] = s.zones.sz114.units;
  a.on = b.on = carrier.id;
  man.on = ship.id;
  const all = [carrier, a, b, ship, man];
  assert.ok(refusal(s, [a], 'sz113'), 'a fighter alone has nothing to land on there');
  assert.equal(refusal(s, all, 'sz113'), null, 'the engine takes them all together');
  const to = shared(s, 'germany', 'sz114', all);
  assert.deepEqual([...to].sort(), Object.keys(s.zones).filter((z) => z !== 'sz114' && !refusal(s, all, z)).sort());
  assert.ok(to.has('sz113'));
  // without the ships it is what each of them can do alone
  assert.deepEqual([...shared(s, 'germany', 'sz114', [a])].sort(), [...reaches(s, 'germany', 'sz114', [a])[0]].sort());
});

test('a whole stack lights every place at least one of its units can reach', () => {
  const s = start(), units = s.zones['low-countries'].units.filter((u) => u.owner === 'germany');
  const lit = everywhere(reaches(s, 'germany', 'low-countries', units));
  assert.ok(lit.has('france'));
  assert.ok(lit.has('sz110'), 'only the fighter can go to the Channel');
});

// ---------- how many ----------
test('dropped on an enemy, every unit that was dragged goes unless told otherwise', () => {
  const s = start(), o = drop(s, 'low-countries', 'france', { infantry: 4 });
  assert.deepEqual(counts(o.rows), { infantry: [4, 4] });
  assert.equal(o.why, null);
});

test('a pick of some of them starts at that number, and may still go up to all', () => {
  const s = start();
  assert.deepEqual(counts(drop(s, 'low-countries', 'france', { infantry: 2 }).rows), { infantry: [2, 4] });
});

test('a mixed stack has a row for each type that can go, and names the ones that stay', () => {
  const s = start(), groups = groupsIn(s, 'low-countries');
  const o = drop(s, 'low-countries', 'sz110', pickOf(groups));
  assert.deepEqual(counts(o.rows), { fighter: [1, 1] });
  assert.deepEqual(o.left.map((x) => x.type).sort(), ['artillery', 'infantry', 'tank']);
});

test('when only some can go, the panel says how many and why', () => {
  const s = start();
  only(s, 'sz114', ['transport', 'germany']);
  only(s, 'poland', ['infantry', 'germany', 3]);
  const { rows } = drop(s, 'poland', 'sz114', { infantry: 3 });
  assert.equal(short(s, 'sz114', rows), 'The transports in Baltic Sea have room for only 2 of 3 infantry.');
  assert.equal(short(s, 'sz114', setCount(s, 'sz114', rows, 'infantry', 1)), 'The transports in Baltic Sea have room for only 2 of 3 infantry.');
  only(s, 'poland', ['infantry', 'germany', 2]);
  assert.equal(short(s, 'sz114', drop(s, 'poland', 'sz114', { infantry: 2 }).rows), '');
});

test('no more board a transport than it has room for', () => {
  const s = start('germany', { phase: 'noncombat' });
  only(s, 'sz114', ['transport', 'germany']);
  only(s, 'poland', ['infantry', 'germany', 3], ['tank', 'germany', 2]);
  assert.deepEqual(counts(drop(s, 'poland', 'sz114', { infantry: 3 }).rows), { infantry: [2, 2] });
  const both = drop(s, 'poland', 'sz114', { infantry: 3, tank: 2 });
  assert.deepEqual(counts(both.rows), { tank: [1, 1], infantry: [1, 1] });
  // without the tank there is room for a second infantry
  const noTank = setCount(s, 'sz114', both.rows, 'tank', 0);
  assert.deepEqual(counts(noTank), { tank: [0, 1], infantry: [1, 2] });
  const two = setCount(s, 'sz114', noTank, 'infantry', 2);
  assert.deepEqual(counts(two), { tank: [0, 0], infantry: [2, 2] });
});

test('a mechanized infantry that blitzes along stays behind when its tank does', () => {
  const s = start();
  Object.assign(s.zones['low-countries'], { owner: 'france', units: [], factory: null, airbase: null, navalbase: null });
  only(s, 'western-germany', ['tank', 'germany', 2], ['mech', 'germany', 3]);
  const o = drop(s, 'western-germany', 'western-france', { tank: 2, mech: 3 });
  assert.deepEqual(counts(o.rows), { tank: [2, 2], mech: [2, 2] });
  assert.deepEqual(counts(setCount(s, 'western-france', o.rows, 'tank', 1)), { tank: [1, 2], mech: [1, 1] });
});

test('a count is kept between none and the most that can go', () => {
  const s = start(), { rows } = drop(s, 'low-countries', 'france', { infantry: 4 });
  assert.equal(setCount(s, 'france', rows, 'infantry', 9)[0].n, 4);
  assert.equal(setCount(s, 'france', rows, 'infantry', -2)[0].n, 0);
});

test('"All" puts every row back to the most that can go together', () => {
  const s = start(), o = drop(s, 'low-countries', 'france', { infantry: 4, tank: 3 });
  const some = setCount(s, 'france', setCount(s, 'france', o.rows, 'infantry', 1), 'tank', 0);
  assert.deepEqual(counts(takeAll(s, 'france', some)), { infantry: [4, 4], tank: [3, 3] });
});

test('a loaded transport dropped on land beside it lands its cargo; dropped on a sea it sails with it', () => {
  const s = start('germany', { phase: 'noncombat' });
  only(s, 'sz114', ['transport', 'germany'], ['infantry', 'germany', 2]);
  const [ship, ...men] = s.zones.sz114.units;
  for (const u of men) u.on = ship.id;
  assert.deepEqual(counts(drop(s, 'sz114', 'poland', { transport: 1 }).rows), { 'cargo:infantry': [2, 2] });
  assert.deepEqual(counts(drop(s, 'sz114', 'sz113', { transport: 1 }).rows), { transport: [1, 1] });
  assert.deepEqual(counts(drop(s, 'sz114', 'poland', { 'cargo:infantry': 1 }).rows), { 'cargo:infantry': [1, 2] });
});

test('units left with fewer moves do not hold back the others of their type', () => {
  const s = start();
  Object.assign(s.zones['low-countries'], { owner: 'france', units: [], factory: null, airbase: null, navalbase: null });
  only(s, 'western-germany', ['tank', 'germany', 3]);
  s.zones['western-germany'].units[0].spent = 1; // the first of them can go one step only
  const o = drop(s, 'western-germany', 'western-france', { tank: 3 });
  assert.deepEqual(counts(o.rows), { tank: [2, 2] });
  assert.ok(!o.rows[0].units.slice(0, 2).some((u) => u.spent), 'the ones that go are the ones that can');
});

test('the most that can go counts them all, wherever in the row the ones that can\'t are', () => {
  const s = start();
  Object.assign(s.zones['low-countries'], { owner: 'france', units: [], factory: null, airbase: null, navalbase: null });
  only(s, 'western-germany', ['tank', 'germany', 3]);
  s.zones['western-germany'].units[1].spent = 1;
  assert.deepEqual(counts(drop(s, 'western-germany', 'western-france', { tank: 1 }).rows), { tank: [1, 2] });
});

test('the counts are worked out afresh when the board has changed under the panel', () => {
  const s = start(), { rows } = drop(s, 'low-countries', 'france', { infantry: 4, tank: 3 });
  const t = applyAction(s, { type: 'move', units: rows[0].units.slice(0, 3).map((u) => u.id), to: 'western-france' });
  const now = groupsIn(t, 'low-countries').filter((x) => rows.some((r) => r.key === x.key)).map((x) => ({ ...x, n: Math.min(4, x.units.length) }));
  assert.deepEqual(counts(recount(t, 'france', now)), { infantry: [1, 1], tank: [3, 3] });
});

// ---------- why not ----------
test('a place none of them can go says why, in the engine\'s own words', () => {
  const s = start('germany', { phase: 'noncombat' }), o = drop(s, 'poland', 'sz114', { tank: 1 });
  s.zones.sz114.units = [];
  const full = drop(s, 'poland', 'sz114', { tank: 1 });
  assert.equal(o.why, null);
  assert.equal(full.rows.length, 0);
  assert.match(full.why, /No transport in Baltic Sea/);
});

test('a bombing raid where there is nothing to bomb says so', () => {
  const s = start();
  s.zones['western-france'].factory = s.zones['western-france'].airbase = s.zones['western-france'].navalbase = null;
  const o = offer(s, 'western-france', party(groupsIn(s, 'germany'), { bomber: 2 }, 'western-france'), { raid: true });
  assert.equal(o.rows.length, 0);
  assert.match(o.why, /to bomb/);
});

test('one of two loaded transports dragged ashore lands only the units aboard it', () => {
  const s = start('germany', { phase: 'noncombat' });
  only(s, 'sz114', ['transport', 'germany', 2], ['infantry', 'germany', 2], ['artillery', 'germany']);
  const [a, b, one, two, gun] = s.zones.sz114.units;
  one.on = a.id;
  two.on = gun.on = b.id;
  const lands = (pick) => counts(drop(s, 'sz114', 'poland', pick).rows);
  assert.deepEqual(lands({ transport: 1 }), { 'cargo:infantry': [1, 1] });
  assert.deepEqual(lands({ transport: 2 }), { 'cargo:infantry': [2, 2], 'cargo:artillery': [1, 1] });
  delete one.on; // the first ship is empty: the loaded one is meant
  s.zones.sz114.units = [a, b, two, gun];
  assert.deepEqual(lands({ transport: 1 }), { 'cargo:infantry': [1, 1], 'cargo:artillery': [1, 1] });
});

test('a place that is out of range, or behind enemy ships, can\'t be reached this turn', () => {
  const s = start();
  assert.equal(drop(s, 'low-countries', 'moscow', { infantry: 4 }).why, 'Can\'t reach Russia this turn');
  const t = start('germany', { phase: 'noncombat' });
  only(t, 'sz115', ['destroyer', 'uk']);
  assert.equal(drop(t, 'germany', 'finland', { infantry: 2 }).why, 'Can\'t reach Finland this turn', 'near enough, so not "too far"');
});

test('land of a power it is at peace with says so, and whether war can be declared now', () => {
  const s = start(), o = drop(s, 'romania', 'eastern-poland', { infantry: 2 });
  const beside = neighbors('poland').find((z) => s.zones[z].owner === 'ussr');
  const p = drop(s, 'poland', beside, { infantry: 3 });
  assert.equal(p.peace, 'ussr');
  assert.equal(p.mayDeclare, true);
  assert.match(p.why, /at peace with Soviet Union/i);
  assert.equal(o.rows.length, 0);
  // once a unit has moved it is too late this turn, and the reason is the engine's
  const moved = applyAction(s, { type: 'move', units: s.zones['low-countries'].units.filter((u) => u.type === 'infantry').map((u) => u.id), to: 'france' });
  const late = drop(moved, 'poland', beside, { infantry: 3 });
  assert.equal(late.mayDeclare, false);
  assert.match(late.why, /before any unit moves/);
});

// ---------- what it is called ----------
const said = (s, from, to, pick, opts, p = 'germany') => { const o = drop(s, from, to, pick, p); return words(s, p, from, to, o.rows, opts); };
test('the order is named for what it does', () => {
  const s = start();
  assert.deepEqual(said(s, 'low-countries', 'france', { infantry: 3 }), { kind: 'attack', act: 'Attack France', order: 'Attack France with 3 infantry' });
  assert.equal(said(s, 'low-countries', 'france', { infantry: 3, tank: 1 }).order, 'Attack France with 3 infantry and 1 tank');
  assert.equal(said(s, 'low-countries', 'france', { infantry: 3, tank: 2, artillery: 1 }).order, 'Attack France with 6 units');
  assert.equal(said(s, 'sz103', 'sz106', { submarine: 1 }).order, 'Attack in Gulf of St. Lawrence with 1 submarine');
  assert.equal(said(s, 'western-germany', 'france', { mech: 2 }).order, 'Attack France with 2 mechanized infantry');
});

test('an enemy land with nobody in it is taken, not attacked', () => {
  const s = start();
  s.zones['western-france'].units = [];
  Object.assign(s.zones['western-france'], { factory: null, navalbase: null, airbase: null });
  assert.equal(said(s, 'low-countries', 'western-france', { tank: 2 }).order, 'Take Normandy Bordeaux with 2 tanks');
});

test('the panel says who defends a place', () => {
  const s = start();
  assert.equal(facing(s, 'germany', 'yugoslavia'), 'Against 5 infantry');
  assert.equal(facing(s, 'germany', 'france'), 'Against 6 infantry, 2 artillery, 2 tanks, 1 AA gun, 1 fighter');
  assert.equal(facing(s, 'germany', 'poland'), '', 'our own land');
  s.zones['western-france'].units = [];
  assert.equal(facing(s, 'germany', 'western-france'), 'Nobody defends it');
  assert.equal(facing(s, 'germany', 'sz112'), '', 'an empty sea is just a sea');
  assert.equal(facing(s, 'germany', 'united-kingdom', { raid: true }), '', 'the troops there take no part in a bombing raid');
});

test('attacking a strict neutral comes with a warning', () => {
  const s = start();
  assert.match(facing(s, 'germany', 'switzerland'), /^Against 2 infantry\. The other strict neutrals will then lean to the Allies\.$/);
});

test('a sea with nobody to fight is a plain move, and so is friendly land', () => {
  const s = start();
  assert.deepEqual(said(s, 'sz113', 'sz112', { battleship: 1 }), { kind: 'move', act: 'Move to North Sea', order: 'Move 1 battleship to North Sea' });
  const t = start('germany', { phase: 'noncombat' });
  assert.equal(said(t, 'germany', 'poland', { infantry: 11 }).order, 'Move 11 infantry to Poland');
});

test('going aboard and getting off a ship are called that', () => {
  const s = start('germany', { phase: 'noncombat' });
  only(s, 'sz114', ['transport', 'germany', 2]);
  assert.deepEqual(said(s, 'poland', 'sz114', { infantry: 3 }), { kind: 'move', act: 'Load onto ships in Baltic Sea', order: 'Load 3 infantry onto ships in Baltic Sea' });
  const men = s.zones.poland.units.filter((u) => u.type === 'infantry').slice(0, 2).map((u) => u.id);
  const t = applyAction(s, { type: 'move', units: men, to: 'sz114' });
  assert.equal(said(t, 'sz114', 'poland', {}).order, '', 'nothing dragged, nothing to order');
  for (const u of t.zones.sz114.units) { delete u.loadedFrom; u.spent = 0; }
  assert.equal(said(t, 'sz114', 'poland', { 'cargo:infantry': 2 }).order, 'Land 2 infantry in Poland');
});

test('a bombing raid is called one', () => {
  const s = start(), o = offer(s, 'france', party(groupsIn(s, 'western-germany'), { tactical: 2 }, 'france'), { raid: true });
  s.zones.france.airbase ??= { dmg: 0 };
  assert.equal(words(s, 'germany', 'western-germany', 'france', o.rows.length ? o.rows : drop(s, 'western-germany', 'france', { tactical: 2 }).rows, { raid: true }).order, 'Bomb France with 2 tactical bombers');
});

// ---------- the map moves along near its edge ----------
test('held near the edge of the map, the map moves that way; the nearer, the faster', () => {
  assert.deepEqual(edgePush(500, 300, 1000, 600), [0, 0]);
  const [x, y] = edgePush(995, 300, 1000, 600);
  assert.ok(x < 0 && y === 0, 'at the right edge the map slides left');
  assert.ok(edgePush(5, 300, 1000, 600)[0] > 0);
  assert.ok(edgePush(500, 2, 1000, 600)[1] > 0);
  assert.ok(Math.abs(edgePush(1040, 300, 1000, 600)[0]) >= Math.abs(edgePush(980, 300, 1000, 600)[0]));
  assert.deepEqual(edgePush(4000, 300, 1000, 600), edgePush(1040, 300, 1000, 600), 'far outside is no faster than just outside');
});

// ---------- the first step, in the side panel ----------
test('the combat move panel says how to attack in a few words', () => {
  const t = howTo(start());
  assert.match(t.text, /Drag a unit onto an enemy/);
  assert.match(t.text, /how many/);
  assert.match(t.text, /Done: to battle/);
  assert.ok(t.text.length < 170, `${t.text.length} characters`);
  assert.equal(t.peace, false);
});

test('a power at peace with everybody is told to declare war first, or that it can\'t yet', () => {
  const may = howTo(start('ussr'));
  assert.equal(may.peace, true);
  assert.match(may.text, /Soviet Union is at peace with everybody/);
  assert.match(may.text, /declare war/i);
  const not = howTo(start('usa'));
  assert.equal(not.peace, true);
  assert.match(not.text, /can't declare war yet/);
});

test('a drop goes to the first place under the pointer that is allowed: a neighbour\'s units may cover part of it', () => {
  const can = (...ok) => (z) => ok.includes(z);
  assert.equal(pointedAt(['albania', 'greece'], can('greece')), 'greece', 'Albania\'s units stand over Greece');
  assert.equal(pointedAt(['sz110', 'united-kingdom'], can('sz110', 'united-kingdom')), 'sz110', 'ships pointed at are what is meant');
  assert.equal(pointedAt(['moscow', 'tambov'], can()), 'moscow', 'with neither allowed, the refusal is about the one on top');
  assert.equal(pointedAt([], can('greece')), null);
});

test('how many pieces a card lies on, those half under its edge too', () => {
  const at = (...p) => p.map(([x, y]) => ({ x, y }));
  assert.equal(covers([100, 100], 300, 200, at([200, 200], [390, 290])), 2);
  assert.equal(covers([100, 100], 300, 200, at([90, 150], [410, 150])), 2, 'its middle is beside the card, but part of it is under it');
  assert.equal(covers([100, 100], 300, 200, at([50, 150], [200, 340], [450, 90])), 0);
  assert.equal(covers([100, 100], 300, 200, []), 0);
});

test('the battle card keeps off the battle, its route and the units still to be dragged', () => {
  const box = { w: 1000, h: 700, cw: 360, ch: 400 };
  const hides = ([x, y], p) => p.x > x && p.x < x + box.cw && p.y > y && p.y < y + box.ch;
  const at = { x: 150, y: 350 };
  // nothing in the way: right beside the battle
  const near = cardSpot({ ...box, at });
  assert.ok(near[0] > at.x && near[0] < at.x + 60 && !hides(near, at));
  // the player's own units are there: it moves over to where there are none
  const units = [{ x: 300, y: 300 }, { x: 400, y: 200 }, { x: 420, y: 450 }];
  const far = cardSpot({ ...box, at, units });
  assert.ok(!hides(far, at) && units.every((u) => !hides(far, u)));
  // no room for everything: the battle itself still shows, and the card is still wholly on the map
  const all = Array.from({ length: 100 }, (_, i) => ({ x: (i % 10) * 100 + 50, y: Math.floor(i / 10) * 70 + 35 }));
  const tight = cardSpot({ ...box, at, units: all });
  assert.ok(!hides(tight, at) && tight[0] >= 0 && tight[1] >= 0 && tight[0] + box.cw <= box.w && tight[1] + box.ch <= box.h);
});
