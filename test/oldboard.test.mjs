// Games saved on the board as it was before 22 Dec 2026 open on the real one: every territory and fleet lands where it
// stood on the map, even where a name or a sea zone number now means somewhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, applyAction, victoryStatus } from '../public/engine/index.js';
import { income } from '../public/engine/state.js';
import { upgradeState } from '../public/engine/upgrade.js';
import { SAVE_VERSION } from '../public/engine/state.js';
import { useMap, zone, landIds, zoneIds } from '../public/engine/map.js';
import { LANDS, SEAS, ADJ, CANALS, TAGS } from '../public/engine/board.js';
import { UNITS } from '../public/engine/units.js';
import { onOldBoard, again } from './helpers.mjs';

const start = (rules = 'standard') => { useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS }); return onOldBoard(newGame({ rules })); };
const of = (s, zid, owner) => s.zones[zid].units.filter((u) => u.owner === owner).map((u) => u.type).sort();
const unit = (id, type, owner, x = {}) => ({ id, type, owner, spent: 0, dmg: 0, ...x });
const worth = (s) => Object.keys(s.powers).map((p) => [p, s.powers[p].pus + Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === p).reduce((n, u) => n + UNITS[u.type].cost, 0)]);

test('every zone of the new board is there, none of the old one\'s is left, and a second pass changes nothing', () => {
  for (const rules of ['standard', 'lhtr', 'bloodbath', 'blitz']) {
    const s = upgradeState(start(rules));
    assert.deepEqual(Object.keys(s.zones).sort(), zoneIds().slice().sort(), rules);
    const once = structuredClone(s);
    assert.deepEqual(again(s), once, rules);
    for (const id of landIds()) if (zone(id).impassable) assert.deepEqual([s.zones[id].owner, s.zones[id].units.length], [null, 0], id);
  }
});

test('no power loses anything: each unit is still on the board or was paid for', () => {
  const s = start(), before = worth(s);
  assert.deepEqual(worth(upgradeState(s)), before);
});

test('a fresh old game opens with the same sides holding the same parts of the world', () => {
  const s = upgradeState(start());
  const v = victoryStatus(s);
  assert.deepEqual(v.theatres.map((t) => [t.id, t.held]), [['europe', 3], ['pacific', 2]]);
  assert.ok(income(s, 'germany') >= 28 && income(s, 'ussr') >= 35 && income(s, 'japan') >= 24);
});

test('names that moved: old Hopei was Beijing, old Kansu is Suiyuyan, old Yakutia is Sakha', () => {
  const s = start();
  s.zones.yakutia = { ...s.zones.yakutia, owner: 'japan', units: [unit(9001, 'infantry', 'japan')] };
  s.zones.kansu.units = [unit(9002, 'artillery', 'china')];
  s.zones.sinkiang.units = [unit(9003, 'fighter', 'china')];
  const hopei = s.zones.hopei.units.length, shantung = s.zones.shantung.units.length;
  upgradeState(s);
  assert.deepEqual([s.zones.sakha.owner, of(s, 'sakha', 'japan')], ['japan', ['infantry']]);
  assert.equal(s.zones['yakut-ssr'].owner, 'ussr');
  assert.deepEqual(of(s, 'suiyuyan', 'china'), ['artillery']);
  assert.deepEqual(of(s, 'kansu', 'china'), ['fighter']);
  assert.equal(s.zones.shantung.units.length, hopei + shantung);
  assert.equal(s.zones.hopei.owner, 'china'); // the new Hopei is old Honan, inland
});

test('a merged territory goes to whoever held its main piece, and the other side is paid for its units there', () => {
  const s = start();
  s.zones.rome.owner = 'uk'; s.zones.rome.units = [unit(9001, 'tank', 'uk')];
  s.zones['southern-italy'].units = [unit(9002, 'infantry', 'italy'), unit(9003, 'fighter', 'italy')];
  const before = s.powers.italy.pus;
  upgradeState(s);
  assert.deepEqual([s.zones['southern-italy'].owner, s.zones['southern-italy'].orig, of(s, 'southern-italy', 'uk')], ['uk', 'italy', ['tank']]);
  assert.equal(s.zones['southern-italy'].units.length, 1);
  assert.equal(s.powers.italy.pus, before + 13);
  assert.ok(s.zones['southern-italy'].airbase && s.zones['southern-italy'].navalbase && s.zones['southern-italy'].factory);
});

test('units in a piece that joins a neutral go home paid', () => {
  const s = start();
  s.zones.aden.units = [unit(9001, 'infantry', 'uk')];
  const before = s.powers.uk.pus;
  upgradeState(s);
  assert.equal(s.zones['saudi-arabia'].owner, null);
  assert.ok(s.zones['saudi-arabia'].units.every((u) => u.owner === 'neutral'));
  assert.equal(s.powers.uk.pus, before + 3);
});

test('fleets stay in the same water under its new number, cargo and carrier planes with them', () => {
  const s = start();
  for (let i = 1; i <= 115; i++) s.zones[`sz${i}`].units = [];
  s.zones.sz60.units = [unit(9001, 'transport', 'uk'), unit(9002, 'infantry', 'uk', { on: 9001 })]; // Eastern Mediterranean
  s.zones.sz94.units = [unit(9003, 'carrier', 'japan'), unit(9004, 'fighter', 'japan', { on: 9003 })]; // Sea of Japan
  s.zones.sz12.units = [unit(9005, 'destroyer', 'usa')]; // off California
  s.zones.sz55.units = [unit(9006, 'cruiser', 'germany')]; // Baltic
  upgradeState(s);
  assert.deepEqual(s.zones.sz98.units.map((u) => [u.id, u.on ?? null]), [[9001, null], [9002, 9001]]);
  assert.deepEqual(s.zones.sz6.units.map((u) => [u.id, u.on ?? null]), [[9003, null], [9004, 9003]]);
  assert.deepEqual(of(s, 'sz10', 'usa'), ['destroyer']);
  assert.deepEqual(of(s, 'sz114', 'germany'), ['cruiser']);
  assert.deepEqual(s.zones.sz12.units, []); // the new zone 12 is open Pacific
});

test('two old seas that are one sea now never put enemies side by side: the weaker side is paid', () => {
  const s = start();
  s.zones.sz94.units = [unit(9001, 'battleship', 'japan')]; // Sea of Japan
  s.zones.sz97.units = [unit(9002, 'submarine', 'usa')]; // east of Honshu, now zone 6 too
  const before = s.powers.usa.pus;
  upgradeState(s);
  assert.deepEqual(s.zones.sz6.units.map((u) => u.owner), ['japan']);
  assert.equal(s.powers.usa.pus, before + 6);
});

test('the turn in progress points at the new places', () => {
  const s = start();
  s.phase = 'battle';
  s.turnInfo.heldAtStart = ['bohemia', 'hungary', 'kansu', 'germany'];
  s.turnInfo.placedAt = { rome: 1, 'southern-italy': 2 };
  s.turnInfo.moves = [{ path: ['sz55', 'sz51', 'sz47'] }];
  s.zones.kansu.units = [unit(9001, 'infantry', 'china', { pend: 'hopei' })];
  s.battles = {
    sz51: { id: 'sz51', zone: 'sz51', kind: 'sea', attacker: 'germany', deps: [] },
    'raid:tonkin': { id: 'raid:tonkin', zone: 'tonkin', kind: 'raid', attacker: 'japan', deps: ['sz51'] },
  };
  upgradeState(s);
  assert.deepEqual(s.turnInfo.heldAtStart, ['hungary', 'suiyuyan', 'germany']);
  assert.deepEqual(s.turnInfo.placedAt, { 'southern-italy': 3 });
  assert.deepEqual(s.turnInfo.moves, [{ path: ['sz114', 'sz112', 'sz110'] }]);
  assert.equal(s.zones.suiyuyan.units[0].pend, 'shantung');
  assert.deepEqual(Object.keys(s.battles), ['sz112', 'raid:french-indochina']);
  assert.deepEqual(s.battles['raid:french-indochina'], { id: 'raid:french-indochina', zone: 'french-indochina', kind: 'raid', attacker: 'japan', deps: ['sz112'] });
});

test('an old game plays on', () => {
  for (const rules of ['standard', 'lhtr', 'bloodbath', 'blitz']) {
    let s = upgradeState(start(rules));
    for (let i = 0; i < 40; i++) s = applyAction(s, { type: 'endPhase' }).state ?? s;
    assert.ok(s, rules);
  }
});

test('a save says how old it is, and only an older one is brought up to date', () => {
  const now = newGame({ rules: 'bloodbath', options: {} }), rounds = now.options.gameRounds;
  assert.equal(now.v, SAVE_VERSION); assert.ok(rounds);
  const old = (v) => { const s = structuredClone(now); s.v = v; delete s.options.gameRounds; return s; }; // as games were before they had a length
  for (const v of [undefined, 1]) { const s = upgradeState(old(v)); assert.ok(s.options.gameRounds, `v ${v}`); assert.equal(s.v, SAVE_VERSION); }
  assert.deepEqual(upgradeState(old(SAVE_VERSION)), old(SAVE_VERSION), 'one of today\'s isn\'t touched, whatever is in it');
  assert.deepEqual(upgradeState(old(99)), old(99), 'nor one from a newer server');
});
