// The board's neutrals against the real Global 1940 map and rulebook (Europe 1940 2nd Edition, pages 10-11).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDS, SEAS, ADJ, CANALS, SETUP, TAGS } from '../public/engine/board.js';
import { newGame, startTurnInfo, originalOwner, applyAction } from '../public/engine/index.js';
import { useMap, neighbors, zone, landIds } from '../public/engine/map.js';
import { attackNeutral } from '../public/engine/conquest.js';
import { upgradeState } from '../public/engine/upgrade.js';
import { onOldBoard, again } from './helpers.mjs';

const start = (opts = {}) => { useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS }); return newGame({ setup: SETUP, ...opts }); };
const land = (id) => LANDS.find((l) => l.id === id);

// id: [lean, value, standing army]
const NEUTRALS = {
  ireland: ['allies', 0, 0], yugoslavia: ['allies', 2, 5], greece: ['allies', 2, 4], crete: ['allies', 0, 0], brazil: ['allies', 2, 3],
  'northwest-persia': ['allies', 0, 0], persia: ['allies', 2, 2], 'eastern-persia': ['allies', 0, 0],
  finland: ['axis', 2, 4], bulgaria: ['axis', 1, 4], iraq: ['axis', 2, 3],
  sweden: ['strict', 3, 6], switzerland: ['strict', 0, 2], spain: ['strict', 2, 6], portugal: ['strict', 1, 2], turkey: ['strict', 2, 8],
  'saudi-arabia': ['strict', 2, 2], afghanistan: ['strict', 0, 4],
  'rio-de-oro': ['strict', 0, 0], 'portuguese-guinea': ['strict', 0, 0], 'sierra-leone': ['strict', 0, 0], liberia: ['strict', 0, 0],
  angola: ['strict', 1, 2], mozambique: ['strict', 1, 2],
  venezuela: ['strict', 2, 2], colombia: ['strict', 0, 0], ecuador: ['strict', 0, 0], peru: ['strict', 0, 0], bolivia: ['strict', 0, 0],
  paraguay: ['strict', 0, 0], uruguay: ['strict', 0, 0], argentina: ['strict', 2, 4], chile: ['strict', 2, 2],
  olgiy: ['strict', 0, 2], dzavhan: ['strict', 0, 1], ulaanbaatar: ['strict', 0, 1], 'buyant-uhaa': ['strict', 0, 2],
  'tsagaan-olom': ['strict', 0, 0], 'central-mongolia': ['strict', 0, 0],
};
// Dutch land is Allied land with no army and its own status, not a neutral (audit D87).
const DUTCH = { sumatra: 4, java: 4, celebes: 3, 'dutch-new-guinea': 0, 'dutch-guiana': 0 };

test('the neutrals are the real ones: who, which way they lean, what they are worth and their armies', () => {
  const s = start();
  const ours = {};
  for (const id of landIds()) {
    const z = s.zones[id];
    if (z.owner || zone(id).impassable || id in DUTCH) continue;
    assert.ok(z.units.every((u) => u.owner === 'neutral' && u.type === 'infantry'), id);
    ours[id] = [z.neutral, land(id).value, z.units.length];
  }
  assert.deepEqual(ours, Object.fromEntries(Object.keys(ours).map((k) => [k, NEUTRALS[k]])));
  assert.deepEqual(Object.keys(ours).sort(), Object.keys(NEUTRALS).sort());
});

test('Dutch land has no army and its real value', () => {
  const s = start();
  for (const [id, value] of Object.entries(DUTCH)) {
    assert.equal(land(id).value, value, id);
    assert.deepEqual([s.zones[id].owner, s.zones[id].neutral, s.zones[id].units.length], [null, 'dutch', 0], id);
  }
});

test('land that is not neutral in the real game starts with its real owner', () => {
  const s = start();
  const want = { iceland: ['uk', 0], 'british-borneo': ['uk', 4], greenland: ['usa', 0], mexico: ['usa', 2], 'southeast-mexico': ['usa', 1],
    'central-america': ['usa', 1], 'west-indies': ['usa', 1], thailand: ['japan', 1] };
  for (const [id, [owner, value]] of Object.entries(want)) assert.deepEqual([s.zones[id].owner, land(id).value], [owner, value], id);
});

test('India is West India and India, with Ceylon apart', () => {
  const s = start();
  assert.deepEqual(['west-india', 'india', 'ceylon'].map((id) => [s.zones[id].owner, land(id).value]), [['uk', 2], ['uk', 3], ['uk', 0]]);
  for (const id of ['northwest-india', 'delhi', 'bombay', 'madras', 'bengal', 'assam']) assert.equal(land(id), undefined, id);
  assert.equal(land('india').vc, 'Calcutta');
  assert.ok(s.zones.india.factory && s.zones.india.airbase && s.zones.india.navalbase);
  assert.ok(neighbors('west-india').includes('india'));
});

test('the Himalayas are impassable, so the only land road from India to China is through Burma', () => {
  start();
  assert.equal(zone('tibet').impassable, true);
  for (const id of ['west-india', 'india']) for (const n of neighbors(id)) assert.ok(!(zone(n).china && !zone(n).impassable), `${id} touches ${n}`);
  assert.ok(neighbors('india').includes('burma'));
  assert.ok(neighbors('burma').includes('yunnan'));
});

test('walking into an empty strict neutral still turns the other strict neutrals', () => {
  const s = start();
  attackNeutral(s, 'rio-de-oro', 'germany');
  assert.equal(s.zones.turkey.neutral, 'allies');
  assert.equal(s.zones.olgiy.neutral, 'allies');
  assert.equal(s.zones.finland.neutral, 'axis');
});

// A game saved on the board as it was before the neutrals were matched: Mongolia, Persia and India in other pieces.
function oldGame() {
  const s = onOldBoard(start());
  delete s.politics; // no political record yet
  const blank = (owner, neutral = null) => ({ owner, orig: owner, neutral, units: [], factory: null, airbase: null, navalbase: null });
  let id = 90000;
  const units = (owner, n, type = 'infantry') => Array.from({ length: n }, () => ({ id: id++, type, owner, spent: 0, dmg: 0 }));
  const put = (zid, owner, us, neutral) => { s.zones[zid] = { ...blank(owner, neutral), units: us }; };
  for (const n of ['west-india', 'india', 'northwest-persia', 'eastern-persia', 'olgiy', 'dzavhan', 'ulaanbaatar', 'buyant-uhaa', 'tsagaan-olom',
    'central-mongolia', 'ecuador', 'bolivia', 'paraguay', 'uruguay', 'portuguese-guinea', 'southeast-mexico']) delete s.zones[n];
  put('northwest-india', 'uk', units('uk', 1)); put('bombay', 'japan', units('japan', 2)); put('delhi', 'uk', units('uk', 3));
  put('madras', 'uk', []); put('assam', 'japan', units('japan', 1));
  put('bengal', 'uk', [...units('uk', 4), ...units('usa', 1, 'fighter')]); s.zones.bengal.factory = { size: 'major', dmg: 2 };
  put('dutch-borneo', null, units('neutral', 2), 'allies'); put('timor', null, units('neutral', 1), 'allies');
  put('azores', null, units('neutral', 1), 'strict'); put('patagonia', null, units('neutral', 1), 'strict'); put('amazonia', null, units('neutral', 2), 'strict');
  put('cuba', null, units('neutral', 2), 'strict'); put('hispaniola', null, units('neutral', 1), 'strict'); put('puerto-rico', 'usa', units('usa', 1));
  put('west-indies', 'uk', units('uk', 1));
  put('persia', 'uk', units('uk', 2)); put('mongolia', null, units('neutral', 2), 'axis');
  s.turnInfo.heldAtStart = ['bengal', 'delhi', 'northwest-india', 'france'];
  s.turnInfo.placedAt = { bengal: 2 };
  s.turnInfo.moves = [{ path: ['delhi', 'bengal', 'burma'] }];
  s.battles = { bombay: { zone: 'bombay', attacker: 'uk', amphib: [] } };
  return s;
}

test('a game saved on the old board opens on the new one with every territory in place', () => {
  const s = upgradeState(oldGame());
  assert.deepEqual(Object.keys(s.zones).filter((id) => !/^sz\d/.test(id)).sort(), landIds().slice().sort());
  assert.equal(s.zones.india.owner, 'uk');
  assert.equal(s.zones.india.units.filter((u) => u.owner === 'uk').length, 7);
  assert.equal(s.zones.india.units.filter((u) => u.type === 'fighter').length, 1);
  assert.deepEqual(s.zones.india.factory, { size: 'major', dmg: 2 });
  assert.deepEqual([s.zones['west-india'].owner, s.zones['west-india'].units.length], ['uk', 1]);
});

test('merging a saved game pays back units that end up on the wrong side', () => {
  const old = oldGame();
  const before = old.powers.japan.pus;
  const s = upgradeState(old);
  assert.equal(s.powers.japan.pus, before + 9); // three Japanese infantry, 3 PUs each
});

test('new pieces of a split territory follow whoever held it in the saved game', () => {
  const s = upgradeState(oldGame());
  assert.deepEqual(['northwest-persia', 'persia', 'eastern-persia'].map((id) => [s.zones[id].owner, s.zones[id].units.length]), [['uk', 0], ['uk', 2], ['uk', 0]]);
  assert.equal(s.zones.olgiy.neutral, 'strict'); // Mongolia had turned pro-Axis, which it never does unless the Soviets attack it (D66)
  assert.equal(s.zones.olgiy.units.length, 2);
  assert.equal(s.zones['portuguese-guinea'].owner, 'france');
});

test('a neutral army does not follow its land into a power that holds it', () => {
  const s = upgradeState(oldGame());
  assert.equal(s.zones['british-borneo'].owner, 'uk');
  assert.equal(s.zones['british-borneo'].units.filter((u) => u.owner === 'neutral').length, 0);
  assert.equal(s.zones['west-indies'].units.filter((u) => u.owner === 'neutral').length, 0);
});

test('the turn in progress keeps pointing at real territories, and upgrading twice changes nothing', () => {
  const s = upgradeState(oldGame());
  assert.ok(s.turnInfo.heldAtStart.includes('india') && s.turnInfo.heldAtStart.includes('west-india') && s.turnInfo.heldAtStart.includes('france'));
  assert.deepEqual(s.turnInfo.placedAt, { india: 2 });
  assert.deepEqual(s.turnInfo.moves[0].path, ['india', 'burma']);
  assert.deepEqual(s.battles, {}); // the Japanese in Bombay were paid back, so there is no one left to fight
  const once = structuredClone(s);
  assert.deepEqual(again(s), once);
});

test('a saved game clears the Himalayas: the old garrison goes, and a power that was there is paid back', () => {
  const empty = { owner: null, orig: null, neutral: null, units: [], factory: null, airbase: null, navalbase: null };
  const garrison = oldGame();
  garrison.zones.tibet = { ...empty, neutral: 'strict', units: [{ id: 95001, type: 'infantry', owner: 'neutral', spent: 0, dmg: 0 }] };
  assert.deepEqual(upgradeState(garrison).zones.tibet, empty);
  const held = oldGame(), before = held.powers.china.pus;
  held.zones.tibet = { ...empty, owner: 'china', orig: 'china', units: [{ id: 95002, type: 'infantry', owner: 'china', spent: 0, dmg: 0 }] };
  assert.deepEqual(upgradeState(held).zones.tibet, empty);
  assert.equal(held.powers.china.pus, before + 3);
});

// ---------- games saved before the neutral rules of 22 Dec 2026 (audit D64, D66, D87, D95) ----------

const ARMY = (n, owner = 'neutral', id = 96000) => Array.from({ length: n }, (_, i) => ({ id: id + i, type: 'infantry', owner, spent: 0, dmg: 0 }));
/** A game as it was saved then: Dutch land leaning to the Allies, Chinese land originally Japanese, no word on the pact. */
function savedGame(rules = 'standard') {
  const s = start({ rules });
  for (const id of landIds()) {
    const z = s.zones[id];
    if (zone(id).dutch) { z.neutral = 'allies'; z.units = id === 'java' ? ARMY(2) : []; }
    if (zone(id).china && z.owner === 'japan') z.orig = 'japan';
  }
  delete s.politics.sovietAttack;
  s.v = 1;
  return s;
}
/** Upgrade, and check that doing it again changes nothing. */
const load = (s) => { const once = upgradeState(s), copy = structuredClone(once); assert.deepEqual(again(once), copy); return copy; };
const turnOf = (s, p, phase) => { s.turn = s.order.indexOf(p); s.phase = phase; s.turnInfo = startTurnInfo(s); return s; };
const rolls = (dice) => () => (dice.length ? dice.shift() - 1 : 5) / 6 + 0.001;
const MONGOLIA = ['olgiy', 'dzavhan', 'tsagaan-olom', 'central-mongolia', 'ulaanbaatar', 'buyant-uhaa'];
const lean = (s) => [...new Set(MONGOLIA.map((id) => s.zones[id].owner ?? s.zones[id].neutral))].join();

test('D87: a saved game\'s Dutch land gets its own status and loses its army; a holder keeps it', () => {
  const old = savedGame();
  Object.assign(old.zones.celebes, { owner: 'usa', orig: 'usa', neutral: null }); // joined the US under the old rule
  const s = load(old);
  assert.deepEqual([s.zones.java.neutral, s.zones.java.units.length, s.zones['dutch-guiana'].neutral], ['dutch', 0, 'dutch']);
  assert.deepEqual([s.zones.celebes.owner, s.zones.celebes.neutral], ['usa', null]);
  const lhtr = load(savedGame('lhtr'));
  assert.deepEqual([lhtr.zones.java.neutral, lhtr.zones.java.units.length], ['dutch', 0], 'in Tournament Rules too');
});

test('D87: a game saved in the middle of a battle for Dutch land goes on: its army is gone, so the attacker takes it', () => {
  const attack = () => {
    const old = turnOf(savedGame(), 'japan', 'battle');
    old.war.push('japan|uk', 'anzac|japan');
    old.zones.java.units.push(...ARMY(2, 'japan', 97000).map((u) => ({ ...u, cm: true })));
    old.battles.java = { zone: 'java', kind: 'land', attacker: 'japan', round: 0, status: 'pending', pending: null, rolls: [], result: null, deps: [] };
    return old;
  };
  let s = applyAction(load(attack()), { type: 'battle', id: 'java', step: 'fire' }, { rng: rolls([6, 6]) });
  assert.deepEqual([s.zones.java.owner, s.battles.java.status], ['japan', 'done']);
  assert.equal(applyAction(s, { type: 'endPhase' }).phase, 'noncombat');
  // After a round of it.
  const old = applyAction(Object.assign(attack(), { v: 1 }), { type: 'battle', id: 'java', step: 'fire' }, { rng: rolls([6, 6, 6, 6]) });
  assert.equal(old.battles.java.status === 'done', false);
  s = applyAction(load(old), { type: 'battle', id: 'java', step: 'fire' }, { rng: rolls([6, 6]) });
  assert.equal(s.zones.java.owner, 'japan');
});

test('D95: a saved game\'s Chinese land is originally Chinese again, whoever holds it now', () => {
  const old = savedGame();
  old.zones.jehol.owner = 'uk'; // the UK took it and kept it under the old rule
  const s = load(old);
  assert.deepEqual([s.zones.jehol.owner, originalOwner(s, 'jehol')], ['uk', 'china']);
  assert.deepEqual([s.zones.manchuria.owner, originalOwner(s, 'manchuria')], ['japan', 'china']);
  assert.equal(originalOwner(load(savedGame('lhtr')), 'manchuria'), 'japan');
});

test('D64: a strict neutral that had beaten off an attack in a saved game leans to the other side', () => {
  const old = savedGame();
  Object.assign(old.zones.turkey, { attacked: 'axis', units: ARMY(3) });
  Object.assign(old.zones.finland, { owner: 'germany', neutral: null, attacked: 'axis' }); // taken since
  const s = load(old);
  assert.deepEqual([s.zones.turkey.neutral, s.zones.turkey.units.length, s.zones.finland.neutral], ['allies', 3, null]);
  assert.ok(landIds().every((id) => !('attacked' in s.zones[id])));
});

test('D64: a landing on a strict neutral that waits on a sea battle in a saved game counts as the attack it is', () => {
  const old = turnOf(savedGame(), 'germany', 'battle');
  const sea = neighbors('sweden').find((n) => /^sz/.test(n));
  old.zones[sea].units.push({ id: 98000, type: 'transport', owner: 'germany', spent: 2, dmg: 0, unloadTo: 'sweden' },
    { id: 98001, type: 'infantry', owner: 'germany', spent: 1, dmg: 0, on: 98000, pend: 'sweden', cm: true });
  const s = load(old);
  assert.deepEqual([s.zones.sweden.neutral, s.zones.turkey.neutral], ['allies', 'allies']);
});

test('D66: a saved game\'s Mongolia goes back to strict neutrality unless the Soviet Union had attacked it', () => {
  const turned = (msgs, attacked) => {
    const old = savedGame();
    for (const id of MONGOLIA) old.zones[id].neutral = 'axis';
    if (attacked) old.zones.olgiy.attacked = attacked;
    old.log = msgs.map((msg, i) => ({ seq: i, r: 1, p: 'ussr', msg }));
    return old;
  };
  assert.equal(lean(load(turned(['United Kingdom invades neutral Turkey; the other neutrals now lean to the Axis.']))), 'strict');
  assert.equal(lean(load(turned(['Soviet Union invades neutral Olgiy; the other neutrals now lean to the Axis.'], 'allies'))), 'axis');
  assert.equal(lean(load(turned(['United Kingdom invades neutral Olgiy; the other neutrals now lean to the Axis.'], 'allies'))), 'strict');
  assert.equal(lean(load(turned([], 'allies'))), 'axis', 'attacked by an Ally the log no longer names: taken to be the Soviet Union, its only Allied neighbour with an army there');
  const allied = savedGame();
  for (const id of MONGOLIA) allied.zones[id].neutral = 'allies';
  assert.equal(lean(load(allied)), 'allies');
});

test('D66: a saved game remembers from its log that the Soviet Union broke the pact first', () => {
  const pact = (...msgs) => { const old = savedGame(); old.log = msgs.map((msg, i) => ({ seq: i, r: 1, p: 'ussr', msg })); return load(old).politics.sovietAttack; };
  assert.equal(pact(), null);
  assert.equal(pact('Soviet Union takes Korea.'), 'korea');
  assert.equal(pact('Battle for Manchuria: the defenders hold.'), 'manchuria');
  assert.equal(pact('Soviet Union takes Finland.'), null);
  assert.equal(pact('Japan invades neutral Olgiy; the other neutrals now lean to the Allies.', 'Soviet Union takes Korea.'), null, 'Mongolia was no longer strict');
});

test('D66: a game saved during Japan\'s attack on Soviet land beside Mongolia still brings Mongolia in when the combat ends', () => {
  const old = turnOf(savedGame(), 'japan', 'battle');
  old.war.push('japan|ussr');
  old.zones.amur.units = [...ARMY(1, 'ussr', 97100), ...ARMY(1, 'japan', 97000).map((u) => ({ ...u, cm: true }))];
  old.battles.amur = { zone: 'amur', kind: 'land', attacker: 'japan', round: 0, status: 'pending', pending: null, rolls: [], result: null, deps: [] };
  let s = applyAction(load(old), { type: 'battle', id: 'amur', step: 'fire' }, { rng: rolls([6, 1]) });
  s = applyAction(s, { type: 'endPhase' });
  assert.equal(lean(s), 'ussr');
  // The same when the land has already fallen, to a blitz or an earlier battle.
  const fallen = turnOf(savedGame(), 'japan', 'combat');
  Object.assign(fallen.zones.amur, { owner: 'japan', units: [] });
  fallen.turnInfo.conquered = ['amur'];
  assert.equal(lean(applyAction(load(fallen), { type: 'endPhase' })), 'ussr');
});
