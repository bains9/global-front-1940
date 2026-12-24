// The recap: what the engine keeps of each finished turn (public/engine/report.js), and what a player is told of it (public/js/recap.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP } from '../public/engine/board.js';
import { newGame, activePower, RULESETS } from '../public/engine/index.js';
import { botTurn } from '../public/engine/bot.js';
import './page.mjs';
import { recap, recapCard, recapTitle, unitsText } from '../public/js/recap.js';

function dice(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const owners = (s) => Object.fromEntries(Object.entries(s.zones).map(([id, z]) => [id, z.owner ?? null]));
/** power -> kind -> how many it has on the board */
function forces(s) {
  const by = {};
  for (const z of Object.values(s.zones)) for (const u of z.units) ((by[u.owner] ??= {})[u.type] = (by[u.owner][u.type] ?? 0) + 1);
  return by;
}

for (const rules of Object.keys(RULESETS)) {
  test(`every finished turn's record matches what changed on the board: ${rules}`, () => {
    const rng = dice(23);
    let s = newGame({ rules, options: {}, setup: SETUP }), took = 0, lost = 0, fights = 0;
    while (!s.winner && s.round <= 6) {
      const p = activePower(s), round = s.round, was = owners(s), had = forces(s);
      s = botTurn(s, { level: 'hard', rng }).state;
      const t = s.turns.at(-1), where = `round ${round}, ${p}`;
      assert.deepEqual([t.p, t.r], [p, round], where);
      const now = owners(s), changed = Object.keys(now).filter((id) => now[id] !== was[id]).map((id) => ({ zone: id, from: was[id], to: now[id] }));
      const order = (list) => [...list].sort((a, b) => (a.zone < b.zone ? -1 : 1));
      assert.deepEqual(order(t.took), order(changed), `${where}: land`);
      // Only the power whose turn it is adds units by buying, so for the others whatever is gone was lost.
      const have = forces(s);
      for (const q of s.order.filter((x) => x !== p)) for (const [type, n] of Object.entries(had[q] ?? {})) {
        const gone = n - (have[q]?.[type] ?? 0);
        if (gone > 0) assert.equal(t.lost[q]?.[type] ?? 0, gone, `${where}: ${q}'s ${type}`);
      }
      took += t.took.length; fights += t.fights.length; lost += Object.keys(t.lost).length;
      assert.ok(s.turns.length <= s.order.length, 'a round of turns is kept, no more');
    }
    assert.ok(took > 20 && fights > 20 && lost > 20, `the games had something to record: ${took}, ${fights}, ${lost}`);
  });
}

// ---- what a player is told ----
const ORDER = ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'];
const turn = (p, r, x = {}) => ({ p, r, took: [], fights: [], lost: {}, ...x });
/** A game where `next` is about to play round r, with these records kept. */
const game = (next, r, turns) => ({ ...newGame({ rules: 'standard', options: {}, setup: SETUP }), order: ORDER, turn: ORDER.indexOf(next), round: r, turns });
const round = (upTo) => { const i = ORDER.indexOf(upTo); return [...ORDER.slice(i).map((p) => turn(p, 1)), ...ORDER.slice(0, i).map((p) => turn(p, 2))]; };

test('it covers the turns since the player last played', () => {
  const g = game('uk', 2, round('uk'));
  assert.deepEqual(recap(g, ['uk']).turns.map((t) => t.p), ['italy', 'anzac', 'france', 'germany', 'ussr', 'japan', 'usa', 'china']);
  assert.deepEqual(recap(g, ['uk', 'france']).turns.map((t) => t.p), ['germany', 'ussr', 'japan', 'usa', 'china']);
  assert.deepEqual(recap(g, []).turns.map((t) => t.p), round('uk').map((t) => t.p), 'someone watching gets the whole round');
  assert.equal(recap(g, ORDER), null, 'one person playing every seat has seen it all');
  assert.equal(recap({ ...g, turns: undefined }, ['uk']), null, 'a game saved before turns were kept');
  assert.equal(recap(game('germany', 1, []), ['germany']), null, 'the first turn of a game');
});

test('it says when the record starts too late', () => {
  assert.equal(recap(game('uk', 2, round('uk')), ['uk']).partial, false);
  assert.equal(recap(game('uk', 2, round('uk').slice(4)), ['uk']).partial, true, 'saved before turns were kept');
  assert.equal(recap(game('uk', 1, ORDER.slice(0, 5).map((p) => turn(p, 1))), ['uk']).partial, false, 'nobody played before the first round');
});

test('what the player lost and got comes first', () => {
  const turns = round('uk');
  turns.find((t) => t.p === 'germany').took = [{ zone: 'egypt', from: 'uk', to: 'germany' }, { zone: 'normandy-bordeaux', from: 'france', to: 'germany' }];
  turns.find((t) => t.p === 'germany').lost = { uk: { infantry: 2, fighter: 1 }, germany: { tank: 1 } };
  turns.find((t) => t.p === 'italy').lost = { uk: { infantry: 1 } };
  turns.find((t) => t.p === 'usa').took = [{ zone: 'malaya', from: 'japan', to: 'uk' }];
  const { you } = recap(game('uk', 2, turns), ['uk']);
  assert.deepEqual(you, { land: ['egypt'], gained: ['malaya'], units: { infantry: 3, fighter: 1 }, pus: 19 });
});

test('each turn is told as what it took, how its other fights went, and what both sides lost', () => {
  const turns = round('uk');
  Object.assign(turns.find((t) => t.p === 'germany'), {
    took: [{ zone: 'normandy-bordeaux', from: 'france', to: 'germany' }, { zone: 'bulgaria', from: null, to: 'germany' }],
    fights: [{ zone: 'normandy-bordeaux', kind: 'land', result: 'attacker' }, { zone: 'sz111', kind: 'sea', result: 'attacker' }, { zone: 'egypt', kind: 'land', result: 'defender' },
      { zone: 'sz110', kind: 'sea', result: 'retreat' }, { zone: 'united-kingdom', kind: 'raid', result: 'attacker', damage: 7 }],
    war: ['ussr'],
    lost: { germany: { infantry: 2 }, france: { infantry: 3, artillery: 1 }, uk: { battleship: 1 } },
  });
  Object.assign(turns.find((t) => t.p === 'usa'), { took: [{ zone: 'france', from: 'germany', to: 'france' }] });
  Object.assign(turns.find((t) => t.p === 'japan'), { took: [{ zone: 'buyant-uhaa', from: null, to: 'ussr' }] });
  const r = recap(game('uk', 2, turns), ['uk']), of = (p) => r.turns.find((t) => t.p === p);
  assert.deepEqual(of('germany').rows, [
    { label: 'War on', powers: ['ussr'] },
    { label: 'Took', zones: ['normandy-bordeaux', 'bulgaria'] },
    { label: 'Won in', zones: ['sz111'] },
    { label: 'Beaten in', zones: ['egypt'] },
    { label: 'Retreated from', zones: ['sz110'] },
    { label: 'Bombed', zones: ['united-kingdom'], damage: { 'united-kingdom': 7 } },
    { label: 'Lost', units: { infantry: 2 }, pus: 6 },
    { label: 'Destroyed', units: { infantry: 3, artillery: 1, battleship: 1 }, pus: 33 },
  ]);
  assert.deepEqual(of('usa').rows, [{ label: 'Freed', zones: ['france'], to: 'france' }]);
  assert.deepEqual(of('japan').rows, [{ label: 'Joined', zones: ['buyant-uhaa'], to: 'ussr' }]);
  assert.deepEqual(r.quiet, ['italy', 'anzac', 'france', 'ussr', 'china'], 'the rest did nothing worth a line');
  assert.equal(of('ussr').rows.length, 0);
});

test('land that was taken and then lost again is told apart from land still held', () => {
  const turns = round('uk'), set = (p, took) => { turns.find((t) => t.p === p).took = took; };
  // Germany takes three places. The Soviets win Baltic back for good; Egypt goes to Britain's friend and then to Italy.
  set('germany', [{ zone: 'baltic-states', from: 'ussr', to: 'germany' }, { zone: 'egypt', from: 'uk', to: 'germany' }, { zone: 'bulgaria', from: null, to: 'germany' }]);
  set('ussr', [{ zone: 'baltic-states', from: 'germany', to: 'ussr' }]);
  set('usa', [{ zone: 'egypt', from: 'germany', to: 'uk' }, { zone: 'france', from: 'germany', to: 'france' }]);
  const order = [...turns.filter((t) => t.p !== 'italy'), { ...turns.find((t) => t.p === 'italy'), took: [{ zone: 'egypt', from: 'uk', to: 'italy' }] }];
  const r = recap(game('uk', 2, order), ['uk']), of = (p) => r.turns.find((t) => t.p === p).rows;
  assert.deepEqual(of('germany'), [{ label: 'Took', zones: ['baltic-states', 'egypt', 'bulgaria'], gone: ['baltic-states'] }], 'Egypt is the Axis\'s again, by Italy');
  assert.deepEqual(of('ussr'), [{ label: 'Took', zones: ['baltic-states'] }]);
  assert.deepEqual(of('usa'), [{ label: 'Freed', zones: ['egypt'], to: 'uk', gone: ['egypt'] }, { label: 'Freed', zones: ['france'], to: 'france' }]);
  const card = recapCard(r, game('uk', 2, order), { goTo() {}, point() {}, close() {} });
  assert.match(card.text, /Baltic States \(lost again\), Egypt, Bulgaria/);
  assert.equal(card.all.filter((e) => e.classes.has('gone')).length, 2);
});

test('its title fits who is reading it, and when', () => {
  const first = game('uk', 1, ORDER.slice(0, 5).map((p) => turn(p, 1)));
  assert.equal(recapTitle(recap(game('uk', 2, round('uk')), ['uk'])), 'Since your last turn');
  assert.equal(recapTitle(recap(first, ['uk'])), 'The war so far', 'they have not had a turn yet');
  assert.equal(recapTitle(recap(first, [])), 'The war so far');
  assert.equal(recapTitle(recap(game('uk', 2, round('uk')), [])), 'The last round', 'someone watching');
});

test('units are named in the order of the purchase list, more than one of them in the plural', () => {
  const g = newGame({ rules: 'standard', options: {}, setup: SETUP });
  assert.equal(unitsText(g, { submarine: 3, fighter: 1, infantry: 7, artillery: 2, aa: 2 }).replaceAll('\u00a0', ' '), '7 Infantry, 2 Artillery, 2 AA Guns, 1 Fighter, 3 Submarines');
});
