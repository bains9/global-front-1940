// What a player's browser sends is not to be trusted (code review, 2026-12-22): names that every JavaScript object
// answers to ("constructor"), fields of the wrong kind, junk. Each is refused with a GameError, which the player sees;
// any other error is a crash. Whatever is accepted must leave the game sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/engine/board.js';
import { SETUP } from '../public/engine/board.js';
import { newGame, applyAction, GameError, activePower, destinations, placeSpots, purse, economies, RULESETS, getRules, cartCost } from '../public/engine/index.js';
import { cleanOptions, hasRuleset } from '../public/engine/rules.js';
import { ORDER } from '../public/engine/powers.js';
import { game, testMap } from './helpers.mjs';

const BUILT_IN = ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__'];
const own = (k, v) => JSON.parse(`{${JSON.stringify(k)}:${JSON.stringify(v)}}`); // as a message is read: "__proto__" is an ordinary key
const act = (s, a) => applyAction(s, a, { rng: () => 0.5 });

// The helpers' small board replaces the real one, so the tests on the real board come first in this file.
const REAL = Object.fromEntries(Object.keys(RULESETS).map((rules) => [rules, newGame({ rules, setup: SETUP })]));

/** A seeded random source, so a failure can be run again. */
function seeded(n) {
  return () => { n = (n + 0x6D2B79F5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

function assertSound(s, what) {
  const seen = new Set(), R = getRules(s);
  JSON.stringify(s, (k, v) => { if (typeof v === 'number') assert.ok(Number.isFinite(v), `${what}: ${k} is ${v}`); return v; });
  for (const p of ORDER) for (const e of economies(s, p)) {
    const m = purse(s, p, e);
    assert.ok(Number.isInteger(m.pus) && m.pus >= 0, `${what}: ${p} has ${m.pus} PUs`);
    for (const t of [...Object.keys(m.bought), ...Object.keys(m.unplaced)]) assert.ok(Object.hasOwn(R.units, t) || Object.hasOwn(R.facilities, t), `${what}: ${p} bought ${t}`);
    assert.ok(cartCost(s, m.bought) <= m.pus, `${what}: ${p} ordered more than it can pay`);
  }
  for (const k of s.war) assert.ok(k.split('|').every((p) => ORDER.includes(p)), `${what}: war ${k}`);
  for (const [zid, z] of Object.entries(s.zones)) for (const u of z.units) {
    assert.ok(!seen.has(u.id), `${what}: unit ${u.id} is in two places`);
    seen.add(u.id);
    assert.ok(Object.hasOwn(R.units, u.type), `${what}: a ${u.type} in ${zid}`);
    assert.ok(u.spent >= 0 && u.dmg >= 0 && u.id < s.nextId, `${what}: unit ${JSON.stringify(u)}`);
    if (u.on) assert.ok(z.units.some((c) => c.id === u.on), `${what}: unit ${u.id} is aboard ${u.on}, which isn't in ${zid}`);
  }
}

const JUNK = [undefined, null, true, 0, -1, 1.5, 1e999, 'x', '', '7', [], [null], [[]], {}, { a: 1 }, ...BUILT_IN, 'length', 'sz1', 'germany', 'neutral', 'units', 'owner'];
const FIELDS = ['units', 'to', 'target', 'zone', 'facility', 'unit', 'economy', 'amount', 'id', 'step', 'ids', 'from', 'air', 'raid', 'manual', 'attack', 'confirm', 'targets', 'type'];
const TYPES = ['buy', 'repair', 'declareWar', 'move', 'seaFight', 'takeBack', 'battle', 'place', 'endPhase'];

/** One action a real player might send in this position. */
function plausible(s, r) {
  const p = activePower(s), R = getRules(s), pick = (xs) => xs[Math.floor(r() * xs.length)];
  const mineIn = Object.entries(s.zones).filter(([, z]) => z.units.some((u) => u.owner === p));
  switch (s.phase) {
    case 'purchase': if (r() < 0.6) { const e = pick(economies(s, p)); return { type: 'buy', units: { [pick(Object.keys(R.units))]: 1 + Math.floor(r() * 3), [pick(Object.keys(R.facilities))]: r() < 0.1 ? 1 : 0 }, ...(e ? { economy: e } : {}) }; } break;
    case 'combat': case 'noncombat': if (mineIn.length && r() < 0.9) {
      const [zid, z] = pick(mineIn), us = z.units.filter((u) => u.owner === p), u = pick(us), to = pick([...destinations(s, p, u, zid, s.phase).keys()]);
      if (to) return { type: 'move', units: us.filter((x) => x.type === u.type && r() < 0.7).map((x) => x.id).concat(u.id), to };
    } break;
    case 'battle': {
      const open = Object.entries(s.battles).filter(([, b]) => b.status !== 'done');
      if (open.length) { const [id, b] = pick(open); return b.pending ? { type: 'battle', id, step: 'casualties', ids: 'auto' } : { type: 'battle', id, step: r() < 0.9 ? 'fire' : 'submerge' }; }
      break;
    }
    case 'place': {
      const e = pick(economies(s, p)), t = pick(Object.keys(purse(s, p, e).unplaced)), z = t && pick([...placeSpots(s, p, t, e).keys()]);
      if (z) return { type: 'place', unit: t, zone: z, ...(e ? { economy: e } : {}) };
      break;
    }
  }
  return { type: 'endPhase', confirm: true };
}

for (const rules of Object.keys(REAL)) {
  test(`random and malformed actions never crash or corrupt a game: ${rules}`, () => {
    const r = seeded(1940), pick = (xs) => xs[Math.floor(r() * xs.length)];
    let s = REAL[rules], taken = 0, next = null;
    for (let i = 0; i < 2500 && !s.winner; i++) {
      let a = next ?? plausible(s, r);
      next = null;
      const roll = r();
      if (roll < 0.35) a = { ...a, [pick(FIELDS)]: pick(JUNK) };                                   // one field wrong
      else if (roll < 0.5) a = Object.fromEntries([['type', pick(TYPES)], ...FIELDS.slice(0, -1).filter(() => r() < 0.4).map((f) => [f, pick(JUNK)])]); // all junk
      else if (roll < 0.55) a = { type: 'buy', units: own(pick(BUILT_IN), 1 + Math.floor(r() * 3)) };
      const what = `${rules} step ${i} ${JSON.stringify(a)}`;
      try { s = applyAction(s, a, { rng: r }); taken++; } catch (e) {
        if (!(e instanceof GameError)) { e.message = `${what}: ${e.message}`; throw e; }
        next = e.message.startsWith('TAKEBACK:') ? { type: 'takeBack' } : null; // what the page offers then
        continue;
      }
      assertSound(s, what);
    }
    assert.ok(taken > 400, `only ${taken} actions were accepted: the test isn't playing the game`);
    assert.ok(s.round > 2, `the game only reached round ${s.round}`);
  });
}

test('only the ruleset\'s own units and facilities can be bought', () => {
  for (const t of BUILT_IN) assert.throws(() => act(REAL.standard, { type: 'buy', units: own(t, 2) }), (e) => e instanceof GameError && /isn't available/.test(e.message), t);
});

test('war can be declared only on a power', () => {
  const s = act(REAL.standard, { type: 'endPhase' });
  for (const t of [...BUILT_IN, 'neutral', undefined]) assert.throws(() => act(s, { type: 'declareWar', target: t }), (e) => e instanceof GameError && /enemy power/.test(e.message), String(t));
});

test('an action that isn\'t one is refused', () => {
  for (const a of [null, undefined, 'buy', 5, [], {}]) assert.throws(() => act(REAL.standard, a), GameError, JSON.stringify(a));
});

test('a ruleset is one of the game\'s own', () => {
  for (const id of [...BUILT_IN, ['lhtr'], undefined]) assert.equal(hasRuleset(id), false, String(id));
  assert.equal(hasRuleset('lhtr'), true);
  assert.equal(getRules(newGame({ rules: 'constructor', setup: SETUP })).id, 'standard', 'an unknown one plays Standard, as before');
});

test('a host\'s options are kept only when the game has them, each as its own kind of value', () => {
  assert.deepEqual(cleanOptions({ bonuses: false, scramble: true, gameRounds: 9, axisVcTarget: 12 }), { bonuses: false, scramble: true, gameRounds: 9, axisVcTarget: 12 });
  assert.deepEqual(cleanOptions({ junk: 'x'.repeat(100), bonuses: { a: 1 }, scramble: 'yes', gameRounds: '__proto__', axisVcTarget: 'many', worldDomination: null }), {});
  assert.deepEqual(cleanOptions({ gameRounds: '10', axisVcTarget: 99, alliesVcTarget: -4 }), { gameRounds: 10, axisVcTarget: 19, alliesVcTarget: 8 });
  for (const bad of [null, undefined, 'x', 5, [], [1, 2]]) assert.deepEqual(cleanOptions(bad), {});
  assert.deepEqual(cleanOptions(own('__proto__', { bonuses: false })), {});
});

test('a small game still plays: the test board accepts ordinary orders', () => {
  testMap();
  const s = game([['A', 'germany', { infantry: 1 }]]);
  assert.equal(act(s, { type: 'buy', units: { infantry: 2 } }).powers.germany.bought.infantry, 2);
});
