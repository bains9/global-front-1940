// A battle on the new engine, laid out for the original's battle screen (public/play/battle.mjs): each side's units in
// rows by the number they hit on, each throw's dice beside the units that threw them, and the throws in the order they
// are thrown on screen. test/fixtures/triplea-battles.json holds the events of five real battles, as the Java program
// tells them (test/fixtures/make-triplea-battles.mjs makes it again). The page makes no dice: only the record's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { battleOf, battlesIn, battleLines, throwQueue, hitsOf, verdictOf, lostIn, endOf, spread, battlesOfScenes, previewLines, screenOf, raidView, drownedWords } from '../public/play/battle.mjs';
import { battleRows } from '../public/js/dice.js';

const { events, named } = JSON.parse(readFileSync(new URL('./fixtures/triplea-battles.json', import.meta.url), 'utf8'));
const of = (name) => battleOf(events, named[name]);
/** A line in a few words: "Germans armour@3 3 left, 0 lost, dice 135". */
const brief = (lines) => lines.map((l) => `${l.owner} ${l.type}@${l.v}${l.away ? ' offshore' : ''}${l.dmg ? ' damaged' : ''} ${l.units.length} left, ${l.lost} lost, dice ${l.dice.map((d) => d.r).join('')}`);
const diceOf = (b) => events.filter((e) => e.battle === b.id && e.what === 'dice');

test('the battles of a record are found in the order they began, and one that is not there is null', () => {
  assert.deepEqual(battlesIn(events), [named.normandy, named.france, named.sea110, named.sea111, named.kwangtung]);
  assert.equal(battleOf(events, 'no-such-battle'), null);
  assert.equal(battleOf(undefined, named.normandy), null);
});

test('a land battle: who fights where, and how it ended', () => {
  const b = of('normandy');
  assert.deepEqual([b.at, b.type, b.attacker, b.defender, b.fromTheSea], ['Normandy Bordeaux', 'normal', 'Germans', 'French', false]);
  assert.equal(b.rounds.length, 1);
  assert.equal(b.end, 'Germans win');
  assert.equal(b.retreat, null);
});

test('each side in lines by the number it hits on, round 1\'s dice beside the lines that threw them, the hits first', () => {
  const b = of('normandy'), { att, def } = battleLines(b, 0);
  // Germany threw 1 5 3 for its tanks, 4 3 5 5 on a 2 (two artillery, and the two infantry they lift), 5 1 on a 1
  assert.deepEqual(brief(att), ['Germans armour@3 3 left, 0 lost, dice 135', 'Germans artillery@2 2 left, 0 lost, dice 34', 'Germans infantry@2 2 left, 0 lost, dice 55', 'Germans infantry@1 2 left, 0 lost, dice 15']);
  // France's artillery and infantry both fell, and still threw back: 4 and 3, on a 2
  assert.deepEqual(brief(def), ['French artillery@2 0 left, 1 lost, dice 4', 'French infantry@2 0 left, 1 lost, dice 3']);
  assert.deepEqual(battleRows(att, def).map((r) => [r.v, r.att.length, r.def.length]), [[1, 1, 0], [2, 2, 2], [3, 1, 0]]);
  assert.deepEqual([hitsOf(b, 0, 'att'), hitsOf(b, 0, 'def')], [3, 0]);
});

test('no die is made up and none is left out: every die of every throw lies in one line, on the number it needed', () => {
  for (const name of Object.keys(named)) {
    const b = of(name), thrown = diceOf(b);
    assert.equal(b.rounds.reduce((n, r) => n + r.throws.length, 0), thrown.length, `${name}: every throw is in a round`);
    let seen = 0;
    b.rounds.forEach((round, i) => {
      const { att, def } = battleLines(b, i), keys = new Set();
      for (const [side, lines] of [['att', att], ['def', def]]) for (const l of lines) for (const d of l.dice) {
        assert.ok(!keys.has(d.k), `${name} round ${i + 1}: die ${d.k} lies in two lines`);
        keys.add(d.k);
        const from = round.throws.flatMap((t) => (t.side === side ? t.dice : [])).find((x) => x.k === d.k);
        assert.ok(from, `${name} round ${i + 1}: die ${d.k} is in the ${side} lines and was thrown by that side`);
        assert.equal(d.r, from.r);
        assert.equal(l.v, from.v, `${name} round ${i + 1}: a ${l.type} line on ${l.v} holds a die that needed ${from.v}`);
        assert.equal(d.r <= l.v, from.hit, `${name} round ${i + 1}: the page's hit is the record's`);
      }
      assert.equal(keys.size, round.throws.reduce((n, t) => n + t.dice.length, 0), `${name} round ${i + 1}: all its dice are laid out`);
      seen += keys.size;
    });
    assert.equal(seen, thrown.reduce((n, e) => n + e.rolls.length, 0), name);
    // the faces are the record's, in the record's order
    assert.deepEqual(b.rounds.flatMap((r) => r.throws.flatMap((t) => t.dice.map((d) => d.r))), thrown.flatMap((e) => e.rolls.map((r) => r.value)), name);
  }
});

test('the same record read twice gives the same battle, die for die', () => {
  for (const name of Object.keys(named)) {
    const a = of(name), b = of(name);
    assert.deepEqual(a, b);
    a.rounds.forEach((_, i) => assert.deepEqual(battleLines(a, i), battleLines(b, i)));
    assert.deepEqual(throwQueue(a), throwQueue(b));
  }
});

test('guns fire at planes before the battle: their dice lie beside the gun, on a 1; the losses fall from the weakest lines first', () => {
  const b = of('france'), { att, def } = battleLines(b, 0);
  assert.deepEqual(b.rounds[0].throws.map((t) => [t.side, t.kind, t.dice.length]), [['def', 'aa', 1], ['att', 'main', 9], ['def', 'main', 11]]);
  const gun = def.find((l) => l.type === 'aaGun');
  assert.deepEqual([gun.v, gun.dice.map((d) => d.r), gun.lost, gun.units.length], [1, [2], 1, 0]);
  // three infantry and a mechanized infantry fell: the two infantry on a 1 before the one an artillery lifts to a 2
  assert.deepEqual(brief(att), ['Germans artillery@2 1 left, 0 lost, dice 1', 'Germans fighter@3 1 left, 0 lost, dice 2', 'Germans infantry@2 0 left, 1 lost, dice 6',
    'Germans infantry@1 0 left, 2 lost, dice 36', 'Germans mech_infantry@1 3 left, 1 lost, dice 3356']);
  assert.equal(b.end, 'French win');
  assert.match(b.retreat, /retreats all units to Western Germany/);
});

test('a sea battle: the submarines\' strike lies beside the submarines, the planes\' dice beside the planes, and a ship that took a hit is shown damaged', () => {
  const b = of('sea110'), first = battleLines(b, 0);
  assert.deepEqual(b.rounds[0].throws.map((t) => [t.side, t.kind, t.dice.map((d) => d.r).join('')]), [['att', 'first', '66'], ['att', 'main', '623'], ['def', 'air', '545'], ['def', 'main', '561']]);
  assert.deepEqual(brief(first.att), ['Germans submarine@2 1 left, 1 lost, dice 66', 'Germans tactical_bomber@3 2 left, 1 lost, dice 236']);
  assert.deepEqual(brief(first.def), ['British battleship@4 damaged 1 left, 0 lost, dice 5', 'British cruiser@3 1 left, 0 lost, dice 6', 'British fighter@4 2 left, 0 lost, dice 45',
    'French cruiser@3 0 left, 1 lost, dice 1', 'French fighter@4 1 left, 0 lost, dice 5']);
  assert.equal(b.rounds.length, 2);
});

test('what fell in round 1 is gone from round 2\'s lines; a ship hit in round 1 is still damaged in round 2, until it sinks', () => {
  const b = of('sea111'), one = battleLines(b, 0), two = battleLines(b, 1);
  assert.deepEqual(brief(one.def), ['British battleship@4 damaged 1 left, 0 lost, dice 5', 'British cruiser@3 1 left, 0 lost, dice 3', 'British destroyer@2 0 left, 1 lost, dice 5']);
  assert.deepEqual(brief(two.def), ['British battleship@4 0 left, 1 lost, dice 2', 'British cruiser@3 0 left, 1 lost, dice 3']);
  assert.deepEqual(brief(one.att), ['Germans battleship@4 damaged 1 left, 0 lost, dice 2', 'Germans fighter@3 2 left, 0 lost, dice 36', 'Germans submarine@2 2 left, 0 lost, dice 46']);
  assert.deepEqual(brief(two.att), ['Germans battleship@4 damaged 1 left, 0 lost, dice 5', 'Germans fighter@3 2 left, 0 lost, dice 33', 'Germans submarine@2 0 left, 2 lost, dice 56']);
});

test('a landing: the ships that fire from the sea are offshore, in round 1 only, and in no line of the land battle', () => {
  const b = of('kwangtung');
  assert.equal(b.fromTheSea, true);
  assert.equal(b.rounds.length, 4);
  assert.deepEqual(brief(battleLines(b, 0).att), ['Japanese infantry@1 2 left, 0 lost, dice 24', 'Japanese battleship@4 offshore 1 left, 0 lost, dice 3', 'Japanese cruiser@3 offshore 1 left, 0 lost, dice 5']);
  assert.deepEqual(brief(battleLines(b, 0).def), ['British infantry@2 1 left, 1 lost, dice 55']);
  assert.deepEqual(brief(battleLines(b, 1).att), ['Japanese infantry@1 1 left, 1 lost, dice 23']);
  assert.deepEqual(b.rounds[0].throws[0].kind, 'bombard');
});

test('the throws in the order they are thrown on screen: a side at a time, the attacker first unless guns open the battle', () => {
  const sides = (name, from) => throwQueue(of(name), from).map((t) => `${t.round + 1}${t.side}${t.dice.length}`);
  assert.deepEqual(sides('normandy'), ['1att9', '1def2']);
  assert.deepEqual(sides('france'), ['1def1', '1att9', '1def11']);
  // the submarines' strike and the main fire are one throw of the attacker's; the planes' and the ships' reply one of the defender's
  assert.deepEqual(sides('sea110'), ['1att5', '1def6', '2att3', '2def5']);
  assert.deepEqual(sides('kwangtung'), ['1att4', '1def2', '2att2', '2def1', '3att1', '3def1', '4att1', '4def1']);
  // from a throw on: what the screen has not shown yet
  assert.deepEqual(sides('sea110', { round: 0, throw: 2 }), ['1def6', '2att3', '2def5']);
  assert.deepEqual(sides('sea110', { round: 1, throw: 0 }), ['2att3', '2def5']);
  assert.deepEqual(sides('sea110', { round: 2, throw: 0 }), []);
  assert.deepEqual(throwQueue(of('sea110')).map((t) => t.to), [{ round: 0, throw: 2 }, { round: 0, throw: 4 }, { round: 1, throw: 2 }, { round: 1, throw: 4 }]);
  // every die in the queue has the name it has in the lines
  const b = of('sea110'), names = new Set(b.rounds.flatMap((_, i) => { const l = battleLines(b, i); return [...l.att, ...l.def].flatMap((x) => x.dice.map((d) => d.k)); }));
  for (const t of throwQueue(b)) for (const d of t.dice) assert.ok(names.has(d.k), d.k);
});

test('a throw of more than 24 dice keeps its true count', () => {
  const rolls = Array.from({ length: 30 }, (_, i) => ({ value: (i % 6) + 1, hitAt: 1, hit: i % 6 === 0 }));
  const many = [
    { n: 0, battle: 'big', what: 'start', at: 'France', type: 'normal', attacker: 'Germans', defender: 'French', fromTheSea: false,
      lines: { attacking: [{ owner: 'Germans', type: 'infantry', hitAt: 1, n: 30 }], defending: [{ owner: 'French', type: 'infantry', hitAt: 2, n: 1 }] } },
    { n: 1, battle: 'big', what: 'steps', steps: [] },
    { n: 2, battle: 'big', what: 'dice', step: 'French select casualties', by: 'Germans', rolls, hits: 5 },
  ];
  const b = battleOf(many, 'big');
  assert.equal(battleLines(b, 0).att[0].dice.length, 30);
  assert.equal(battleLines(b, 0).att[0].dice.filter((d) => d.r <= 1).length, 5);
  assert.equal(throwQueue(b)[0].dice.length, 30);
});

test('before any dice: the lines as the battle began; and a battle shown again after a restart is not begun twice', () => {
  const start = events.find((e) => e.battle === named.normandy && e.what === 'start');
  const b = battleOf([start], named.normandy);
  assert.equal(b.rounds.length, 0);
  assert.deepEqual(brief(battleLines(b, 0).att), ['Germans armour@3 3 left, 0 lost, dice ', 'Germans artillery@2 2 left, 0 lost, dice ', 'Germans infantry@2 2 left, 0 lost, dice ', 'Germans infantry@1 2 left, 0 lost, dice ']);
  assert.deepEqual(throwQueue(b), []);
  // the engine shows a battle again when a game is carried on inside it: the same battle, the lines as they then stand
  const mine = events.filter((e) => e.battle === named.sea111), steps = mine.filter((e) => e.what === 'steps');
  const cut = mine.indexOf(steps[1]);
  const again = { ...mine.find((e) => e.what === 'start'), n: 9000, lines: mine.slice(0, cut).findLast((e) => e.what === 'lines') };
  const resumed = battleOf([...mine.slice(0, cut), again, { ...steps[0], n: 9001 }, ...mine.slice(cut)], named.sea111);
  assert.equal(resumed.rounds.length, 2);
  assert.deepEqual(battleLines(resumed, 1), battleLines(of('sea111'), 1));
});

test('a die no line can take is still shown, in a line of its own', () => {
  const odd = [
    { n: 0, battle: 'odd', what: 'start', at: 'France', type: 'normal', attacker: 'Germans', defender: 'French', fromTheSea: false,
      lines: { attacking: [{ owner: 'Germans', type: 'infantry', hitAt: 1, n: 1 }], defending: [] } },
    { n: 1, battle: 'odd', what: 'dice', step: 'French select casualties', by: 'Germans', rolls: [{ value: 1, hitAt: 1, hit: true }, { value: 4, hitAt: 4, hit: true }], hits: 2 },
  ];
  const { att } = battleLines(battleOf(odd, 'odd'), 0);
  assert.deepEqual(brief(att), ['Germans infantry@1 1 left, 0 lost, dice 1', 'Germans null@4 0 left, 0 lost, dice 4']);
});

// ---------- what the screen says around the lines ----------

test('how a battle ended: won, held, called off, or still on', () => {
  assert.equal(verdictOf(of('normandy')), 'attacker');
  assert.equal(verdictOf(of('sea110')), 'defender');
  assert.equal(verdictOf(of('france')), 'retreat', 'the attacker left: the engine says the defender won, and then that the attacker retreated');
  const mine = events.filter((e) => e.battle === named.sea110);
  assert.equal(verdictOf(battleOf(mine.slice(0, 20), named.sea110)), null, 'not over yet');
  // submarines that dive leave a battle that goes on: that alone calls nothing off
  const dived = [...mine.filter((e) => e.what !== 'end'), { n: 9000, battle: named.sea110, what: 'retreat', by: 'Germans', text: 'Germans submerges subs' }, { n: 9001, battle: named.sea110, what: 'end', text: 'British win' }];
  assert.equal(verdictOf(battleOf(dived, named.sea110)), 'defender');
  assert.equal(verdictOf(battleOf([...mine.filter((e) => e.what !== 'end'), { n: 9000, battle: named.sea110, what: 'end', text: 'Stalemate' }], named.sea110)), 'stalemate');
});

test('what each side has lost up to a round, by owner and kind', () => {
  const b = of('sea110');
  assert.deepEqual(lostIn(b, 0), { att: { Germans: { tactical_bomber: 1, submarine: 1 } }, def: { French: { cruiser: 1 } } });
  assert.deepEqual(lostIn(b, 1), { att: { Germans: { tactical_bomber: 3, submarine: 2 } }, def: { French: { cruiser: 1 }, British: { fighter: 1 } } });
  assert.deepEqual(lostIn(of('normandy'), 0), { att: {}, def: { French: { artillery: 1, infantry: 1 } } });
});

test('where a battle\'s throws end, to tell what the screen has not shown yet', () => {
  assert.deepEqual(endOf(of('sea110')), { round: 1, throw: 4 });
  assert.deepEqual(endOf(battleOf([events.find((e) => e.battle === named.normandy && e.what === 'start')], named.normandy)), { round: 0, throw: 0 });
  assert.deepEqual(throwQueue(of('sea110'), endOf(of('sea110'))), []);
});

test('losses chosen by kind are spread over that kind\'s lines, the weakest first, and never more than a line holds', () => {
  const lines = [{ type: 'infantry', v: 2, n: 1 }, { type: 'infantry', v: 1, n: 2 }, { type: 'mech_infantry', v: 1, n: 4 }, { type: 'fighter', v: 3, n: 1 }];
  assert.deepEqual(spread(lines, { infantry: 3, mech_infantry: 1 }), [1, 2, 1, 0]);
  assert.deepEqual(spread(lines, { infantry: 1 }), [0, 1, 0, 0]);
  assert.deepEqual(spread(lines, { infantry: 9, bomber: 2 }), [1, 2, 0, 0], 'no more than there are, and nothing for a kind with no line');
  assert.deepEqual(spread(lines, {}), [0, 0, 0, 0]);
});

test('while a round\'s dice are in the air, a ship hit in that round is not yet shown damaged; one hit in an earlier round is', () => {
  const b = of('sea111');
  assert.deepEqual(brief(battleLines(b, 0, { early: true }).def)[0], 'British battleship@4 1 left, 0 lost, dice 5');
  assert.deepEqual(brief(battleLines(b, 0).def)[0], 'British battleship@4 damaged 1 left, 0 lost, dice 5');
  assert.deepEqual(brief(battleLines(b, 1, { early: true }).att)[0], 'Germans battleship@4 damaged 1 left, 0 lost, dice 5', 'hit in round 1, so known in round 2');
});

// ---------- the playback: which kept battle a scene of the record is about ----------

test('the battles a playback scene names are matched to the kept battles: by place and attacker, the newest scene taking the newest', () => {
  const scenes = [{ player: 'Germans', battles: ['Normandy Bordeaux', 'France', '110 Sea Zone', '111 Sea Zone'] }, { player: 'Russians', battles: [] }, { player: 'Japanese', battles: ['Kwangtung'] }];
  assert.deepEqual(battlesOfScenes(scenes, events), [
    [{ place: 'Normandy Bordeaux', id: named.normandy }, { place: 'France', id: named.france }, { place: '110 Sea Zone', id: named.sea110 }, { place: '111 Sea Zone', id: named.sea111 }],
    [], [{ place: 'Kwangtung', id: named.kwangtung }]]);
  // the same place fought over twice: each turn's scene gets its own battle
  const again = events.filter((e) => e.battle === named.france).map((e) => ({ ...e, battle: 'france-2', n: e.n + 5000 }));
  const twice = battlesOfScenes([{ player: 'Germans', battles: ['France'] }, { player: 'Germans', battles: ['France'] }], [...events, ...again]);
  assert.deepEqual(twice, [[{ place: 'France', id: named.france }], [{ place: 'France', id: 'france-2' }]]);
  // a battle the game no longer keeps, somebody else's battle at that place, or no events at all: named, with nothing to watch
  assert.deepEqual(battlesOfScenes([{ player: 'Germans', battles: ['Poland'] }, { player: 'Italians', battles: ['France'] }], events), [[{ place: 'Poland', id: null }], [{ place: 'France', id: null }]]);
  assert.deepEqual(battlesOfScenes([{ player: 'Germans', battles: ['France'] }], undefined), [[{ place: 'France', id: null }]]);
  // older scenes whose battles have gone from what is kept do not take a newer turn's battle
  assert.deepEqual(battlesOfScenes([{ player: 'Germans', battles: ['France'] }, { player: 'Germans', battles: ['France'] }], events), [[{ place: 'France', id: null }], [{ place: 'France', id: named.france }]]);
});

// ---- before an attack: the card over the map (the engine's "facing" ask, and the moves made so far)
const facing = (attacking, defending, more = {}) => ({ id: 7, at: 'France', attacker: 'Germans', defenders: ['French'], lines: { attacking, defending }, ...more });

test('before an attack: three tanks moved against one infantry face it in rows by the number they hit on; with nothing to tell, null', () => {
  const p = previewLines(facing([{ owner: 'Germans', type: 'armour', hitAt: 3, n: 3 }], [{ owner: 'French', type: 'infantry', hitAt: 2, n: 1 }]));
  assert.deepEqual([p.at, p.attacker, p.defenders], ['France', 'Germans', ['French']]);
  assert.deepEqual(brief(p.att), ['Germans armour@3 3 left, 0 lost, dice ']);
  assert.deepEqual(brief(p.def), ['French infantry@2 1 left, 0 lost, dice ']);
  assert.deepEqual(battleRows(p.att, p.def).map((r) => [r.v, r.att.length, r.def.length]), [[2, 0, 1], [3, 1, 0]]);
  for (const nothing of [null, undefined, {}, { at: 'France' }, facing([], [{ owner: 'French', type: 'infantry', hitAt: 2, n: 1 }]), facing([{ owner: 'Germans', type: 'armour', hitAt: 3, n: 3 }], [])]) assert.equal(previewLines(nothing), null);
});

test('before an attack: the numbers are the engine\'s own, so infantry beside artillery is in the artillery\'s row, and a gun that rolls nothing comes last', () => {
  const p = previewLines(facing(
    [{ owner: 'Germans', type: 'artillery', hitAt: 2, n: 2 }, { owner: 'Germans', type: 'infantry', hitAt: 2, n: 2 }, { owner: 'Germans', type: 'infantry', hitAt: 1, n: 2 }, { owner: 'Germans', type: 'bomber', hitAt: 4, n: 1, rolls: 2 }],
    [{ owner: 'British', type: 'armour', hitAt: 3, n: 1 }, { owner: 'French', type: 'aaGun', hitAt: 0, n: 1 }, { owner: 'French', type: 'infantry', hitAt: 2, n: 6 }], { defenders: ['British', 'French'] }));
  assert.deepEqual(battleRows(p.att, p.def).map((r) => `${r.v}: ${r.att.map((l) => `${l.units.length} ${l.type}`).join('+')} v ${r.def.map((l) => `${l.units.length} ${l.owner} ${l.type}`).join('+')}`),
    ['1: 2 infantry v ', '2: 2 artillery+2 infantry v 6 French infantry', '3:  v 1 British armour', '4: 1 bomber v ', '0:  v 1 French aaGun']);
  assert.deepEqual(p.defenders, ['British', 'French']);
  assert.ok([...p.att, ...p.def].every((l) => l.dice.length === 0 && l.lost === 0 && l.dmg === 0 && l.away === false), 'nothing has been thrown, nobody has fallen');
});

// ---- bombing raids. test/fixtures/triplea-raids.json holds two real records of Germany's two bombers over the United
// Kingdom: `plain`, where nobody rises to meet them, and `met`, where the fighters there do and a gun shoots a bomber down.
const raids = JSON.parse(readFileSync(new URL('./fixtures/triplea-raids.json', import.meta.url), 'utf8'));
const thrown = (b) => throwQueue(b).map((t) => `${t.round + 1}${t.side}${t.dice.length}`);

test('what screen a battle gets: units against units face each other, in the air too; a raid has its own', () => {
  assert.equal(screenOf(of('normandy')), 'face');
  assert.equal(screenOf(of('sea110')), 'face');
  assert.equal(screenOf(battleOf(raids.met.events, raids.met.air)), 'face');
  assert.equal(screenOf(battleOf(raids.met.events, raids.met.raid)), 'raid');
  assert.equal(screenOf(null), null);
});

test('the air battle before a raid: each plane on the number it hits on in the air, each side\'s dice beside its planes', () => {
  const b = battleOf(raids.met.events, raids.met.air);
  assert.equal(b.type, 'raidAir');
  assert.equal(b.at, 'United Kingdom');
  assert.equal(b.rounds.length, 1);
  const l = battleLines(b, 0);
  assert.deepEqual(brief(l.att), ['Germans bomber@1 2 left, 0 lost, dice 55']);
  assert.deepEqual(brief(l.def), ['British fighter@2 2 left, 0 lost, dice 34', 'French fighter@2 1 left, 0 lost, dice 4']);
  assert.deepEqual(thrown(b), ['1att2', '1def3']);
  assert.equal(verdictOf(b), 'air', 'it is over and the bombers fly on: nobody has won anything yet');
});

test('an air battle that leaves no raider flying is the defenders\'', () => {
  // the real record, with both bombers shot down: the engine tells the lines again, the attackers' empty
  const mine = raids.met.events.filter((e) => e.battle === raids.met.air);
  const fallen = [...mine.slice(0, -1), { n: 9000, battle: raids.met.air, what: 'lines', attacking: [], defending: [{ owner: 'British', type: 'fighter', hitAt: 2, n: 2 }, { owner: 'French', type: 'fighter', hitAt: 2, n: 1 }] }, mine.at(-1)];
  assert.equal(verdictOf(battleOf(fallen, raids.met.air)), 'defender');
  assert.equal(verdictOf(battleOf(mine.slice(0, -1), raids.met.air)), null, 'not over yet');
});

test('a raid nobody rises against has no air battle to watch: it is over without a die', () => {
  const b = battleOf(raids.plain.events, raids.plain.air);
  assert.equal(b.rounds.length, 0);
  assert.equal(b.end, 'Air Battle over');
  assert.deepEqual(thrown(b), []);
});

test('a bombing raid is one round: the guns\' fire, then the bombs of the bombers that got through', () => {
  const b = battleOf(raids.met.events, raids.met.raid);
  assert.equal(b.type, 'raid');
  assert.equal(b.rounds.length, 1);
  // a bomb's die: the face that was thrown, and what the rules add to it (the engine tells the two together, as 6)
  assert.deepEqual(b.rounds[0].throws.map((t) => `${t.side} ${t.kind} ${t.dice.map((d) => d.r).join('')} hits ${t.hits}`), ['def aa 13 hits 1', 'att bombs 4 hits 0']);
  assert.deepEqual(b.rounds[0].throws[1].dice.map((d) => `${d.by} +${d.plus}`), ['bomber +2']);
  assert.deepEqual(thrown(b), ['1def2', '1att1'], 'the guns first, in white; then the bombs, in the attacker\'s red');
  assert.deepEqual(lostIn(b, 0), { att: { Germans: { bomber: 1 } }, def: {} });
  assert.deepEqual(b.targets.map((t) => `${t.owner} ${t.type} ${t.damage}/${t.most}`), ['British airfield 0/6', 'British harbour 0/6', 'British factory_major 0/20']);
  assert.deepEqual(b.damage.map((t) => `${t.owner} ${t.type} +${t.by} = ${t.now}/${t.most}`), ['British factory_major +6 = 6/20']);
  assert.deepEqual(endOf(b), { round: 0, throw: 2 });
});

test('what a raid\'s screen says: the planes that came and those shot down, the guns\' dice, the bombs by the kind of plane, the damage to each thing', () => {
  assert.deepEqual(raidView(battleOf(raids.met.events, raids.met.raid)), {
    planes: [{ owner: 'Germans', type: 'bomber', n: 2, lost: 1 }],
    guns: { by: 'British', at: 1, hits: 1, dice: [{ k: '0:0:0', r: 1, hit: true }, { k: '0:0:1', r: 3, hit: false }] },
    bombs: [{ type: 'bomber', plus: 2, dice: [{ k: '0:1:0', r: 4, ignored: false }] }],
    hit: [{ owner: 'British', type: 'factory_major', by: 6, now: 6, most: 20 }],
    // everything there that can be bombed, with what this raid did to it
    there: [{ owner: 'British', type: 'airfield', by: 0, now: 0, most: 6 }, { owner: 'British', type: 'harbour', by: 0, now: 0, most: 6 }, { owner: 'British', type: 'factory_major', by: 6, now: 6, most: 20 }],
    total: 6, left: 1, over: true,
  });
  const plain = raidView(battleOf(raids.plain.events, raids.plain.raid));
  assert.deepEqual(plain.planes, [{ owner: 'Germans', type: 'bomber', n: 2, lost: 0 }]);
  assert.deepEqual(plain.guns.dice.map((d) => `${d.r}${d.hit ? '!' : ''}`), ['5', '5']);
  assert.deepEqual(plain.bombs, [{ type: 'bomber', plus: 2, dice: [{ k: '0:1:0', r: 4, ignored: false }, { k: '0:1:1', r: 3, ignored: false }] }]);
  assert.deepEqual([plain.total, plain.left, plain.over], [11, 2, true]);
});

/** A raid on two things, in the engine's shape: as on the test copy on 31 December. */
function raidOnTwo({ withDamage = true } = {}) {
  const id = 'raid-on-two', at = (n, what, more) => ({ n, battle: id, what, ...more });
  const bombs = [{ value: 6, hit: false, by: 'bomber', plus: 2 }, { value: 5, hit: false, by: 'bomber', plus: 2 }, { value: 4, hit: false, by: 'tactical_bomber' }, { value: 2, hit: false, by: 'tactical_bomber' }];
  const there = [{ owner: 'British', type: 'airfield', hitAt: 0, n: 3 }, { owner: 'British', type: 'factory_major', hitAt: 0, n: 2 }];
  const planes = (tactical) => [{ owner: 'Germans', type: 'bomber', hitAt: 4, n: 2 }, { owner: 'Germans', type: 'tactical_bomber', hitAt: 4, n: 1 }, { owner: 'Germans', type: 'tactical_bomber', hitAt: 3, n: tactical - 1 }];
  return { id, events: [
    at(0, 'start', { at: 'United Kingdom', type: 'raid', attacker: 'Germans', defender: 'British', fromTheSea: false, attacking: { Germans: { bomber: 2, tactical_bomber: 3 } }, defending: { British: { airfield: 3, factory_major: 2 } },
      ...(withDamage ? { targets: [{ id: 'a', type: 'airfield', owner: 'British', damage: 0, most: 6 }, { id: 'f', type: 'factory_major', owner: 'British', damage: 0, most: 20 }] } : {}),
      lines: { attacking: planes(3), defending: there } }),
    at(1, 'steps', { steps: ['AA fire', ' select AA casualties', ' notify AA casualties', 'Strategic bombing raid'] }),
    at(2, 'dice', { step: ' select AA casualties', by: 'British', rolls: [{ value: 2, hitAt: 1, hit: false }, { value: 6, hitAt: 1, hit: false }, { value: 1, hitAt: 1, hit: true }], hits: 1 }),
    at(3, 'losses', { step: ' notify AA casualties', of: 'Germans', killed: [{ id: 't1', type: 'tactical_bomber', owner: 'Germans' }], damaged: [] }),
    at(4, 'lines', { attacking: planes(2), defending: there }),
    at(5, 'dice', { step: ' select AA casualties', by: 'British', rolls: [{ value: 6, hitAt: 1, hit: false }, { value: 2, hitAt: 1, hit: false }], hits: 0 }),
    at(6, 'losses', { step: ' notify AA casualties', of: 'Germans', killed: [], damaged: [] }),
    at(7, 'bombing', { rolls: withDamage ? bombs : bombs.map(({ by, plus, ...d }) => d), cost: 11 }),
    at(8, 'bombing', { rolls: withDamage ? bombs : bombs.map(({ by, plus, ...d }) => d), cost: 6 }),
    at(9, 'step', { step: 'Strategic bombing raid' }),
    at(10, 'end', { text: 'Raid causes 17 damage total. To units: factory_major = 11, airfield = 6',
      ...(withDamage ? { damage: [{ id: 'a', type: 'airfield', owner: 'British', by: 6, now: 6, most: 6 }, { id: 'f', type: 'factory_major', owner: 'British', by: 11, now: 11, most: 20 }] } : {}) }),
  ] };
}

test('the bombs are thrown once, however many things they hit: the engine tells the same dice for each', () => {
  const { id, events: ev } = raidOnTwo(), b = battleOf(ev, id);
  assert.deepEqual(b.rounds[0].throws.map((t) => `${t.side} ${t.kind} ${t.dice.map((d) => d.r).join('')}`), ['def aa 261', 'def aa 62', 'att bombs 4342']);
  assert.deepEqual(thrown(b), ['1def5', '1att4'], 'the guns of every target fire as one throw');
  const v = raidView(b);
  // planes of a kind are one line here, whatever they would hit on in a fight
  assert.deepEqual(v.planes, [{ owner: 'Germans', type: 'bomber', n: 2, lost: 0 }, { owner: 'Germans', type: 'tactical_bomber', n: 3, lost: 1 }]);
  assert.deepEqual(v.guns.dice.map((d) => `${d.r}${d.hit ? '!' : ''}`), ['2', '6', '1!', '6', '2']);
  assert.equal(v.guns.hits, 1);
  assert.deepEqual(v.bombs.map((g) => `${g.type} ${g.dice.map((d) => d.r).join('')} +${g.plus}`), ['bomber 43 +2', 'tactical_bomber 42 +0']);
  // every die thrown on screen is a face a die has
  for (const t of throwQueue(b)) for (const d of t.dice) assert.ok(d.r >= 1 && d.r <= 6, `${d.k}: ${d.r}`);
  assert.deepEqual(v.hit.map((t) => `${t.type} +${t.by} = ${t.now}/${t.most}`), ['airfield +6 = 6/6', 'factory_major +11 = 11/20']);
  assert.deepEqual(v.there.map((t) => `${t.type} +${t.by} = ${t.now}/${t.most}`), ['airfield +6 = 6/6', 'factory_major +11 = 11/20']);
  assert.deepEqual([v.total, v.left, v.over], [17, 4, true]);
  // while it is on: no damage is told before the end, and what stands there is as it stood
  const on = raidView(battleOf(ev.slice(0, 7), id));
  assert.deepEqual([on.bombs.length, on.hit.length, on.total, on.left, on.over], [0, 0, 0, 4, false]);
  assert.deepEqual(on.there.map((t) => `${t.type} +${t.by} = ${t.now}/${t.most}`), ['airfield +0 = 0/6', 'factory_major +0 = 0/20']);
  // a thing that was damaged before the raid keeps that damage in what it bears now
  const again = ev.map((e) => (e.what === 'start' ? { ...e, targets: e.targets.map((t) => (t.id === 'f' ? { ...t, damage: 4 } : t)) } : e.what === 'end' ? { ...e, damage: e.damage.map((t) => (t.id === 'f' ? { ...t, now: 15 } : t)) } : e));
  assert.deepEqual(raidView(battleOf(again.slice(0, 7), id)).there.map((t) => `${t.type} +${t.by} = ${t.now}/${t.most}`), ['airfield +0 = 0/6', 'factory_major +0 = 4/20']);
  assert.deepEqual(raidView(battleOf(again, id)).there.map((t) => `${t.type} +${t.by} = ${t.now}/${t.most}`), ['airfield +6 = 6/6', 'factory_major +11 = 15/20']);
});

test('a raid told by an engine that names no targets: the dice in one group, and the damage as the record counts it', () => {
  const { id, events: ev } = raidOnTwo({ withDamage: false }), b = battleOf(ev, id), v = raidView(b);
  assert.equal(b.targets, null);
  // such an engine tells only the damage a die counted for: the dice are shown as it tells them
  assert.deepEqual(v.bombs.map((g) => `${g.type} ${g.dice.map((d) => d.r).join('')} +${g.plus}`), ['null 6542 +0']);
  assert.deepEqual(v.hit, []);
  assert.deepEqual(v.there, []);
  assert.equal(v.total, 17, 'the costs the record tells, one for each thing hit');
});

test('every bomber shot down: no bombs fall', () => {
  const { id, events: ev } = raidOnTwo();
  const all = [...ev.slice(0, 5), { n: 5, battle: id, what: 'dice', step: ' select AA casualties', by: 'British', rolls: [{ value: 1, hitAt: 1, hit: true }, { value: 1, hitAt: 1, hit: true }], hits: 2 },
    { n: 6, battle: id, what: 'losses', step: ' notify AA casualties', of: 'Germans', killed: [{ id: 'b1', type: 'bomber', owner: 'Germans' }, { id: 'b2', type: 'bomber', owner: 'Germans' }, { id: 't2', type: 'tactical_bomber', owner: 'Germans' }, { id: 't3', type: 'tactical_bomber', owner: 'Germans' }], damaged: [] },
    { n: 7, battle: id, what: 'end', text: 'Bombing raid does no damage', damage: [] }];
  const v = raidView(battleOf(all, id));
  assert.deepEqual([v.bombs.length, v.total, v.left, v.over], [0, 0, 0, true]);
});

// ---- what goes down with a ship (the original's `drowned`, js/atrisk.js): told apart from the units that fought
test('units that go down with their ship are told in words, and stand in no line of the battle', () => {
  const unit = (kind, n) => `${n} ${{ infantry: 'Infantry', armour: 'Tank', fighter: 'Fighter' }[kind]}${n > 1 && kind !== 'infantry' ? 's' : ''}`;
  const ship = (id, owner = 'Japanese') => ({ id, type: 'transport', owner }), man = (id, type = 'infantry', owner = 'Japanese') => ({ id, type, owner });
  const at = (events) => battleOf([{ n: 1, battle: 'x', what: 'start', at: '6 Sea Zone', type: 'normal', attacker: 'Americans', defender: 'Japanese', lines: { attacking: [], defending: [] } }, ...events.map((e, i) => ({ n: i + 2, battle: 'x', ...e }))], 'x');
  const lost = (killed, cargo) => ({ what: 'losses', killed, damaged: [], ...(cargo && { cargo }) });
  assert.deepEqual(drownedWords(at([lost([ship('s1')], [man('a'), man('b', 'armour')])]), unit), ['1 Infantry and 1 Tank went down with the transport.']);
  assert.deepEqual(drownedWords(at([lost([ship('s1')], [man('a')]), lost([ship('s2')], [man('b'), man('c')])]), unit), ['3 Infantry went down with the transports.'], 'over all its rounds');
  assert.deepEqual(drownedWords(at([lost([{ id: 'c', type: 'carrier', owner: 'Japanese' }], [man('f', 'fighter')])]), unit), ['1 Fighter went down with the ship.'], 'an ally\'s plane on a carrier');
  assert.deepEqual(drownedWords(at([lost([ship('s1')])]), unit), []);
  assert.deepEqual(lostIn(at([lost([ship('s1')], [man('a')])]), 0).def, { Japanese: { transport: 1 } }, 'the losses are the ships; the cargo is told beside them');
});

test('transports caught with no warship are lost though no die says so: the engine tells them only as dead', () => {
  const start = { n: 1, battle: 'x', what: 'start', at: '106 Sea Zone', type: 'normal', attacker: 'Germans', defender: 'British', lines: { attacking: [{ owner: 'Germans', type: 'submarine', n: 2, v: 2 }], defending: [{ owner: 'British', type: 'transport', n: 1, v: 0 }] } };
  const ship = { id: 's1', type: 'transport', owner: 'British' }, man = (id) => ({ id, type: 'infantry', owner: 'British' });
  const b = battleOf([start, { n: 2, battle: 'x', what: 'dead', of: 'British', units: [ship], cargo: [man('a'), man('b')] }, { n: 3, battle: 'x', what: 'end', text: 'Germans win' }], 'x');
  assert.deepEqual(lostIn(b, 0), { att: {}, def: { British: { transport: 1 } } });
  assert.deepEqual(drownedWords(b, (kind, n) => `${n} ${kind}`), ['2 infantry went down with the transport.']);
  // told as killed first and as dead after, a ship and its cargo are lost once
  const twice = battleOf([start, { n: 2, battle: 'x', what: 'losses', killed: [ship], damaged: [], cargo: [man('a')] }, { n: 3, battle: 'x', what: 'dead', of: 'British', units: [ship], cargo: [man('a')] }], 'x');
  assert.deepEqual(lostIn(twice, 0).def, { British: { transport: 1 } });
  assert.deepEqual(drownedWords(twice, (kind, n) => `${n} ${kind}`), ['1 infantry went down with the transport.']);
  assert.equal(battleOf([start, { n: 2, battle: 'x', what: 'dead', of: 'British', units: [] }], 'x').rounds.length, 0, 'nobody dead is no round');
});
