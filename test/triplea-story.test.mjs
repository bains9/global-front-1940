// The game's record, read (public/play/story.mjs): the log cut into turns, the "since your last turn" card, and the other
// players' turns as scenes to play back. test/fixtures/triplea-record.json is the real record of two rounds of a game
// on the TripleA engine: its lines, where each step begins, and every move with its route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { turnsOf, recapOf, scenesOf, words, kindOfStep, unitKind, turnsPlayed, watchOf } from '../public/play/story.mjs';

const record = JSON.parse(readFileSync(new URL('./fixtures/triplea-record.json', import.meta.url), 'utf8'));
const { log, logSteps, moved } = record;
const RUSSIA = logSteps.find((s) => s.player === 'Russians').at; // where Russia's first step begins: all of Germany's first turn is before it
const upTo = (n) => ({ lines: log.slice(0, n), steps: logSteps.filter((s) => s.at < n) });
const powerOf = (recap, player) => recap.powers.find((p) => p.player === player);

test('a step\'s kind is read from its name, whatever the power', () => {
  const kinds = { germansPurchase: 'purchase', germansCombatMove: 'combat', britishAirborneCombatMove: 'combat', germansBattle: 'battle', germansNonCombatMove: 'noncombat', germansPlace: 'place',
    britishNoAirCheckPlace: 'place', UK_PacificPlace: 'place', japanesePolitics: 'politics', britishTech: 'research', britishTechActivation: 'research', germansEndTurn: 'end', gameInitDelegate: 'other', somethingNew: 'other', britishBidPlace: 'other' };
  for (const [name, kind] of Object.entries(kinds)) assert.equal(kindOfStep(name), kind, name);
});

test('the record is cut into turns, in order, with every line in exactly one', () => {
  const turns = turnsOf(log, logSteps);
  assert.equal(turns.length, logSteps.length);
  assert.equal(turns.reduce((n, t) => n + t.lines.length, 0), log.length);
  assert.deepEqual(turns.flatMap((t) => t.lines), log);
  const germany = turns.filter((t) => t.round === 1 && t.player === 'Germans');
  assert.deepEqual(germany.map((t) => t.kind), ['purchase', 'combat', 'battle', 'noncombat', 'place', 'end']);
  assert.match(germany[0].lines[0], /^Germans buy 1 armour/);
  assert.ok(germany[2].lines.includes('Battle in France'));
});

test('a part of the record is cut the same way, from where it begins', () => {
  const base = RUSSIA - 20, turns = turnsOf(log.slice(base), logSteps, base);
  assert.deepEqual(turns.flatMap((t) => t.lines), log.slice(base));
  assert.equal(turns[0].player, 'Germans', 'the step that was under way where the part begins');
  assert.deepEqual(turnsOf([], logSteps, log.length), []);
  assert.deepEqual(turnsOf(log.slice(0, 5), [], 0).map((t) => t.lines.length), [5], 'lines with no step named are kept, under no step');
});

test('the card for the person who holds Russia, as its first turn comes: what Germany did', () => {
  const { lines, steps } = upTo(RUSSIA);
  const recap = recapOf(lines, steps, 0, ['Russians']);
  assert.equal(recap.empty, false);
  const germany = powerOf(recap, 'Germans');
  assert.equal(germany.bought, '1 armour, 1 artillery, 1 fighter, 2 infantry and 1 mech_infantry');
  assert.equal(germany.collected, 38);
  assert.equal(germany.objectives, 10);
  assert.deepEqual(germany.took, [{ place: 'France', from: 'French' }, { place: 'Yugoslavia', from: 'Neutral_Allies' }, { place: 'Finland', from: 'Neutral_Axis' }]);
  assert.deepEqual(germany.battles, { won: 3, lost: 1 });
  assert.deepEqual(germany.units.lost, { submarine: 4, infantry: 6, mech_infantry: 4 }, 'counted by kind, whatever the record\'s plural');
  assert.equal(germany.units.killed.infantry, 11, 'six French and five of Yugoslavia\'s');
  // those it took from, and fought, are there with what they lost
  assert.deepEqual(powerOf(recap, 'French').lost, [{ place: 'France', to: 'Germans' }]);
  assert.deepEqual(powerOf(recap, 'British').units.lost, { destroyer: 1, cruiser: 1, battleship: 1, artillery: 1, armour: 1 });
  assert.equal(powerOf(recap, 'Russians'), undefined, 'a power that did nothing and lost nothing is left out');
});

test('the card covers what came after this person\'s own last step, and nothing before', () => {
  const japan = logSteps.find((s) => s.player === 'Japanese' && s.round === 1).at;
  const second = logSteps.find((s) => s.player === 'Russians' && s.round === 2).at;
  const { lines, steps } = upTo(second);
  const recap = recapOf(lines, steps, 0, ['Russians']);
  assert.ok(powerOf(recap, 'Japanese') && powerOf(recap, 'Germans'), 'everyone who played since Russia did');
  assert.deepEqual(powerOf(recap, 'Germans').took.map((t) => t.place).includes('France'), false, 'France fell before Russia\'s last turn: it is not news');
  assert.ok(japan < second);
  // the war Japan declared is told once, not once for each of the powers it changed things with
  assert.ok(log.filter((l) => /Japanese succeeds on action: .*To War With Allies/.test(l)).length > 3, 'the record has a line for each');
  assert.deepEqual(powerOf(recapOf(log, logSteps, 0, ['Nobody']), 'Japanese').wars, ['Allies']);
});

test('with nothing since, the card is empty', () => {
  const { lines, steps } = upTo(RUSSIA);
  const none = recapOf(lines, steps, 0, ['Germans']);
  assert.deepEqual([none.powers, none.empty, none.opening], [[], true, false]);
  assert.deepEqual(recapOf([], [], 0, ['Germans']), { powers: [], empty: true, opening: true, since: 0 });
});

test('a line of a kind never seen is kept in its turn and left out of the card', () => {
  const lines = [...log.slice(0, RUSSIA)], steps = logSteps.filter((s) => s.at < RUSSIA);
  lines[50] = '  Something TripleA has never said before: 7 zeppelins owned by the Martians lost in Atlantis and takes nothing';
  assert.ok(turnsOf(lines, steps).some((t) => t.lines.includes(lines[50])));
  const recap = recapOf(lines, steps, 0, ['Russians']);
  assert.equal(powerOf(recap, 'Martians')?.units.lost.zeppelin, 7, 'a loss is a loss, whoever\'s');
  assert.equal(powerOf(recap, 'Germans').took.length, 3);
});

test('the names of unit kinds are read in the singular', () => {
  for (const [said, kind] of Object.entries({ submarines: 'submarine', mech_infantrys: 'mech_infantry', artilleries: 'artillery', infantry: 'infantry', armour: 'armour', fighters: 'fighter', aaGuns: 'aaGun', factory_minors: 'factory_minor' })) assert.equal(unitKind(said), kind);
});

test('the other players\' steps become scenes, each with its moves in order', () => {
  const scenes = scenesOf(moved, logSteps, log, 0, 0);
  const first = scenes[0];
  assert.deepEqual([first.round, first.player, first.kind], [1, 'Germans', 'combat']);
  assert.equal(first.moves.length, moved.filter((m) => m.round === 1 && m.player === 'Germans' && m.at < logSteps.find((s) => s.step === 'germansBattle').at).length);
  assert.deepEqual(first.moves[0], { from: 'Holland Belgium', to: 'France', via: [], units: { armour: 3, artillery: 2, infantry: 3 } });
  const battle = scenes[1];
  assert.deepEqual([battle.kind, battle.battles], ['battle', ['106 Sea Zone', '110 Sea Zone', 'France', 'Yugoslavia']]);
  assert.deepEqual(battle.took, [{ place: 'France', from: 'French' }, { place: 'Yugoslavia', from: 'Neutral_Allies' }]);
  // a step that moved nothing and fought nothing is no scene; every move is in exactly one scene
  assert.ok(scenes.every((s) => s.moves.length || s.battles.length || s.took.length));
  assert.equal(scenes.reduce((n, s) => n + s.moves.length, 0), moved.length);
  // from a point on
  const later = scenesOf(moved, logSteps, log, 0, RUSSIA);
  assert.equal(later[0].player, 'Russians');
  assert.deepEqual(scenesOf(moved, logSteps, log, 0, log.length), []);
});

test('scenes are made from a part of the record too', () => {
  const base = RUSSIA;
  const part = scenesOf(moved.filter((m) => m.at >= base), logSteps, log.slice(base), base, base);
  assert.deepEqual(part, scenesOf(moved, logSteps, log, 0, RUSSIA));
});

test('the card says it in plain words', () => {
  const { lines, steps } = upTo(RUSSIA);
  const names = { Germans: 'Germany', French: 'France', British: 'the United Kingdom', Neutral_Allies: 'a pro-Allied neutral', Neutral_Axis: 'a pro-Axis neutral' };
  const said = words(recapOf(lines, steps, 0, ['Russians']), { name: (p) => names[p] ?? p, place: (t) => t, unit: (k, n) => `${n} ${k}` });
  const germany = said.find((p) => p.player === 'Germans');
  assert.equal(germany.title, 'Germany');
  assert.ok(germany.lines.includes('Took France from France, Yugoslavia from a pro-Allied neutral and Finland from a pro-Axis neutral.'));
  assert.ok(germany.lines.includes('Won 3 battles and lost 1.'));
  assert.ok(germany.lines.some((l) => /^Lost 4 submarine, 6 infantry and 4 mech_infantry\./.test(l)));
  assert.ok(germany.lines.includes('Bought 1 armour, 1 artillery, 1 fighter, 2 infantry and 1 mech_infantry.'));
  assert.ok(germany.lines.includes('Collected 38 PUs, and 10 more for objectives.'));
  const france = said.find((p) => p.player === 'French');
  assert.ok(france.lines.includes('Lost France to Germany.'));
  assert.deepEqual(words({ powers: [], empty: true }, { name: (p) => p, place: (t) => t, unit: (k, n) => `${n} ${k}` }), []);
});

test('a sea zone "changing hands" is not news: only land taken is told', () => {
  const lines = ['Battle in 97 Sea Zone', '  British takes 97 Sea Zone from Neutral', '  British win', '  ANZAC takes 54 Sea Zone from Japanese', '  British takes Tobruk from Italians'];
  const steps = [{ at: 0, round: 1, player: 'British', step: 'britishBattle' }];
  const recap = recapOf(lines, steps, 0, ['Germans']);
  assert.deepEqual(recap.powers.find((p) => p.player === 'British').took, [{ place: 'Tobruk', from: 'Italians' }]);
  assert.equal(recap.powers.find((p) => p.player === 'Neutral'), undefined);
  assert.equal(recap.powers.find((p) => p.player === 'Japanese'), undefined);
  assert.deepEqual(scenesOf([], steps, lines, 0, 0)[0].took, [{ place: 'Tobruk', from: 'Italians' }]);
});

test('the card knows where its stretch of the record begins, and whether this person has played yet', () => {
  const first = recapOf(log.slice(0, RUSSIA), logSteps.filter((x) => x.at < RUSSIA), 0, ['Russians']);
  assert.deepEqual([first.opening, first.since], [true, 0], 'Russia has not played: the war so far, from the beginning');
  const second = logSteps.find((x) => x.player === 'Russians' && x.round === 2).at;
  const japan = logSteps.find((x) => x.player === 'Japanese' && x.round === 1).at;
  const later = recapOf(log.slice(0, second), logSteps.filter((x) => x.at < second), 0, ['Russians']);
  assert.deepEqual([later.opening, later.since], [false, japan], 'since Russia\'s own last step: from where Japan began');
  // the same from a part of the record
  const base = RUSSIA, part = recapOf(log.slice(base, second), logSteps, base, ['Russians']);
  assert.deepEqual([part.opening, part.since], [false, japan]);
  assert.deepEqual(turnsOf(log, logSteps).map((t) => t.at), logSteps.map((x) => x.at));
});

// ---------- found by the review of part 3: the page's own copy of the record ----------
import { newRecord, takeRecord, takeEvents } from '../public/play/story.mjs';

/** What a look brings for a part of the fixture's record: the lines from `from`, and the steps and moves among them. */
const reply = (from, to = log.length, all = record) => ({ log: all.log.slice(from, to), logNext: to, logSteps: all.logSteps.filter((s) => s.at >= from && s.at < to), moved: all.moved.filter((m) => m.at >= from && m.at < to) });

test('the page\'s copy of the record takes only the part that comes next', () => {
  let rec = takeRecord(newRecord(), 'g1', reply(0, 100), 0);
  assert.equal(rec.lines.length, 100);
  // two looks that both asked from 100: the second brings the same lines again, and is not added
  rec = takeRecord(rec, 'g1', reply(100, 250), 100);
  rec = takeRecord(rec, 'g1', reply(100, 250), 100);
  assert.equal(rec.lines.length, 250);
  assert.deepEqual(rec.lines, log.slice(0, 250));
  assert.deepEqual(rec.steps, logSteps.filter((s) => s.at < 250));
  assert.deepEqual(rec.moved, moved.filter((m) => m.at < 250));
  // a reply for a part further on than what is held is left for the next look
  assert.equal(takeRecord(rec, 'g1', reply(400, 500), 400).lines.length, 250);
  // a look that brings nothing new changes nothing
  assert.equal(takeRecord(rec, 'g1', { log: [], logNext: 250, logSteps: [], moved: [] }, 250).lines.length, 250);
});

test('another game, or an engine started again, empties what the page held', () => {
  let rec = takeRecord(newRecord(), 'g1', reply(0, 300), 0);
  // the look that was out when the other game began asked from 300: nothing of it is kept, and the next asks from 0
  rec = takeRecord(rec, 'g2', { log: [], logNext: 300, logSteps: [], moved: [] }, 300);
  assert.deepEqual([rec.key, rec.lines.length, rec.steps.length, rec.moved.length], ['g2', 0, 0, 0]);
  rec = takeRecord(rec, 'g2', reply(0, 45), 0);
  assert.equal(rec.lines.length, 45);
  // the engine's record is shorter than what is held (a phase was started again): the same
  rec = takeRecord(takeRecord(newRecord(), 'g1', reply(0, 300), 0), 'g1', { log: [], logNext: 120, logSteps: [], moved: [] }, 300);
  assert.equal(rec.lines.length, 0);
});

test('a move taken back is taken out of the moves the page holds', () => {
  const at = logSteps.find((s) => s.step === 'germansCombatMove').at; // Germany's attack moves begin here
  const first = { at: at + 1, round: 1, player: 'Germans', from: 'Germany', to: 'Poland', via: [], units: { infantry: 2 } };
  const second = { at: at + 2, round: 1, player: 'Germans', from: 'Germany', to: 'Slovakia Hungary', via: [], units: { infantry: 1 } };
  const lines = [...log.slice(0, at), 'Combat Move', '2 infantry moved from Germany to Poland', '1 infantry moved from Germany to Slovakia Hungary'];
  const steps = logSteps.filter((s) => s.at <= at);
  let rec = takeRecord(newRecord(), 'g1', { log: lines, logNext: lines.length, logSteps: steps, moved: [first, second] }, 0);
  assert.equal(rec.moved.length, 2);
  // the next look brings the line that tells of the undo; the engine cannot take the move out of a part it was not asked for
  rec = takeRecord(rec, 'g1', { log: ['Germans undo move 1.'], logNext: lines.length + 1, logSteps: [], moved: [] }, lines.length);
  assert.equal(rec.lines.length, at, 'the page drops back to where the step began, to be told that part again');
  assert.deepEqual(rec.moved, []);
  // told again from the step\'s start, as the engine now has it: one move, and the page does not drop back a second time
  const again = [...lines.slice(at), 'Germans undo move 1.'];
  rec = takeRecord(rec, 'g1', { log: again, logNext: at + again.length, logSteps: steps.filter((s) => s.at >= at), moved: [second] }, at);
  assert.equal(rec.lines.length, at + again.length);
  assert.deepEqual(rec.moved, [second]);
});

test('battle events are taken once, in order, and begin anew when the engine is started again', () => {
  const ev = (n) => ({ n, battle: 'b', what: 'dice' });
  let held = takeEvents({ events: [], next: 0 }, { events: [ev(0), ev(1)], eventsFrom: 0, eventsNext: 2 }, 0);
  held = takeEvents(held, { events: [ev(2)], eventsFrom: 2, eventsNext: 3 }, 2);
  held = takeEvents(held, { events: [ev(2)], eventsFrom: 2, eventsNext: 3 }, 2); // the same look twice
  assert.deepEqual(held.events.map((e) => e.n), [0, 1, 2]);
  assert.equal(held.next, 3);
  held = takeEvents(held, { events: [], eventsFrom: 0, eventsNext: 0 }, 3); // a fresh engine: its list starts at 0 again
  assert.deepEqual(held, { events: [], next: 0 });
  assert.deepEqual(takeEvents(held, {}, 0), { events: [], next: 0 }, 'a state with no events changes nothing');
});

test('after a seat was played for this person, the card tells that too', () => {
  // Bo played Russia in round 1 and looked last as its turn ended; a computer played Russia's round 2; now it is round 2, later
  const r1 = logSteps.filter((s) => s.player === 'Russians' && s.round === 1), seenAt = r1.at(-1).at; // his last look: as Russia's turn was ending
  const end = logSteps.findLast((s) => s.round === 2).at;
  const recap = recapOf(log.slice(seenAt, end), logSteps, seenAt, ['Russians'], { fromSeen: true });
  assert.equal(recap.since, logSteps.find((s) => s.at > seenAt && s.player !== 'Russians').at, 'from the first step that was not his own');
  assert.ok(recap.powers.some((p) => p.player === 'Japanese'), 'what the others did in round 1');
  assert.ok(recap.powers.some((p) => p.player === 'Russians'), 'and what was done with Russia while he was away');
  assert.equal(recap.opening, false);
  // without that, as before: only what came after the seat\'s last step, whoever played it
  const old = recapOf(log.slice(seenAt, end), logSteps, seenAt, ['Russians']);
  assert.ok(old.since > recap.since);
});

test('a page told that the oldest battle events are gone takes what there is, and does not ask for them for ever', () => {
  const ev = (n) => ({ n, battle: 'b', what: 'dice' });
  // it asked from 0; the game keeps only the newest, from 400 on
  const held = takeEvents({ events: [], next: 0 }, { events: [ev(400), ev(401)], eventsFrom: 400, eventsNext: 402 }, 0);
  assert.deepEqual([held.events.map((e) => e.n), held.next], [[400, 401], 402]);
  // a reply that begins before where the page is, or was asked from elsewhere, is still left alone
  assert.equal(takeEvents(held, { events: [ev(401)], eventsFrom: 401, eventsNext: 402 }, 402), held);
  assert.equal(takeEvents(held, { events: [ev(402)], eventsFrom: 402, eventsNext: 403 }, 300), held);
});

test('a page keeps as many battle events as the game does', () => {
  const many = Array.from({ length: 2000 }, (_, n) => ({ n, battle: 'b', what: 'dice' }));
  assert.equal(takeEvents({ events: [], next: 0 }, { events: many, eventsFrom: 0, eventsNext: 2000 }, 0).events.length, 2000);
});

// ---- the turns that are over, as a watcher is shown them (the original's js/follow.js: a computer's turn held on the map)
const oneBritain = { key: (player) => (player === 'UK_Pacific' ? 'British' : player) };

test('a finished turn is told from the record: what set out to attack, where it fought, what came of it, what was placed', () => {
  const turns = turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, oneBritain);
  assert.deepEqual(turns.slice(0, 3).map((t) => `${t.round}:${t.player}:${t.at}-${t.end}`), ['1:Germans:26-131', '1:Russians:131-164', '1:Japanese:164-274']);
  const japan = turns[2];
  assert.deepEqual(japan.players, ['Japanese']);
  assert.deepEqual(japan.sent, record.moved.filter((m) => m.at >= 165 && m.at < 193).map(({ from, to, via, units }) => ({ from, to, via, units })), 'the moves of its attack step');
  assert.deepEqual(japan.sent[0], { from: 'Jehol', to: 'Anhwe', via: [], units: { infantry: 1 } });
  assert.equal(japan.later.length, record.moved.filter((m) => m.at >= 236 && m.at < 269).length, 'the moves after the fighting');
  assert.ok(japan.sent.length > 0 && japan.later.length > 0);
  assert.deepEqual(japan.fights, ['Hunan', 'Yunnan']);
  assert.deepEqual(japan.took, [{ place: 'Anhwe', by: 'Japanese', from: 'Chinese' }, { place: 'Chahar', by: 'Japanese', from: 'Chinese' }, { place: 'Yunnan', by: 'Japanese', from: 'Chinese' }]);
  assert.deepEqual([japan.own, japan.dead], [8, 6], 'units it lost, and units of others it destroyed');
  assert.deepEqual(japan.placed, [{ place: '6 Sea Zone', kind: 'transport', n: 2 }, { place: 'Japan', kind: 'armour', n: 1 }, { place: 'Japan', kind: 'infantry', n: 1 }]);
  // a power that attacked nothing
  const russia = turns[1];
  assert.deepEqual([russia.sent.length, russia.fights, russia.took, russia.dead, russia.own], [0, [], [], 0, 0]);
  assert.equal(russia.placed.reduce((n, x) => n + x.n, 0) > 0, true);
});

test('Britain\'s two players, whose steps are told in among each other, are one turn', () => {
  const turns = turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, oneBritain);
  const uk = turns.find((t) => t.round === 1 && t.player === 'British');
  assert.deepEqual([uk.at, uk.end, uk.players], [337, 421, ['British', 'UK_Pacific']]);
  assert.deepEqual(uk.fights, ['96 Sea Zone', 'Holland Belgium']);
  assert.deepEqual(uk.took.map((t) => `${t.by}:${t.place}`), ['British:Holland Belgium', 'UK_Pacific:Sumatra', 'British:Suriname', 'British:Eastern Persia', 'British:Eire']);
  assert.deepEqual([uk.own, uk.dead], [2, 3]);
  assert.equal(uk.placed.length, 6);
  assert.equal(turns.filter((t) => t.round === 1 && (t.player === 'UK_Pacific')).length, 0, 'no turn of its own for the Pacific half');
  // told apart, they are two players as the engine has them (and the first one's turn ends where the other's step comes in)
  assert.ok(turnsPlayed(record.moved, record.logSteps, record.log, 0, 0).some((t) => t.player === 'UK_Pacific'));
});

test('only turns that are over are told, and only from where the watcher stands', () => {
  const all = turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, oneBritain);
  // the record ends in the Pirates' turn of round 2: nothing says yet that it is over
  assert.deepEqual([all.at(-1).round, all.at(-1).player], [2, 'French']);
  assert.deepEqual([turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, { ...oneBritain, over: true }).at(-1).player], ['Pirates'], 'a game that has ended has no turn still being played');
  // a turn that began before the watcher came is not told in part
  assert.deepEqual(turnsPlayed(record.moved, record.logSteps, record.log, 0, 165, oneBritain)[0].player, 'Americans', 'Japan\'s began at 164');
  assert.deepEqual(turnsPlayed(record.moved, record.logSteps, record.log, 0, 164, oneBritain)[0].player, 'Japanese');
  assert.deepEqual(turnsPlayed(record.moved, record.logSteps, record.log, 0, record.log.length, oneBritain), []);
  // with only the later part of the record in hand
  const part = turnsPlayed(record.moved, record.logSteps, record.log.slice(274), 274, 274, oneBritain);
  assert.deepEqual([part[0].player, part[0].at, part[0].end], ['Americans', 274, 299]);
  assert.deepEqual(turnsPlayed([], [], [], 0, 0), []);
});

test('a watcher is shown two things of a turn: the attack as it sets out, then how it ended', () => {
  const turns = turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, oneBritain);
  const place = (name) => name;
  const [attack, after] = watchOf(turns[2], { place });
  assert.equal(attack.stage, 'attack');
  assert.equal(attack.text, 'attacks Hunan and Yunnan');
  assert.deepEqual(attack.fights, ['Hunan', 'Yunnan']);
  assert.deepEqual(attack.goals, ['Hunan', 'Yunnan', 'Anhwe', 'Chahar']);
  // in view: where it fights and what it takes, and where those units set out from
  for (const name of ['Hunan', 'Yunnan', 'Anhwe', 'Chahar', 'Jehol', 'Kiangsi', 'Kwangsi', 'Kiangsu']) assert.ok(attack.look.includes(name), name);
  assert.deepEqual(attack.moves, turns[2].sent);
  assert.equal(attack.ms, 2600 + 500 * 4);
  assert.equal(after.stage, 'after');
  assert.equal(after.text, 'takes Anhwe, Chahar and Yunnan, destroys 6 units, loses 8, places 4 new units');
  assert.deepEqual(after.moves, turns[2].later);
  assert.deepEqual(after.placed, turns[2].placed);
  for (const name of ['Hunan', 'Yunnan', 'Anhwe', 'Chahar', '6 Sea Zone', 'Japan']) assert.ok(after.look.includes(name), name);
  assert.equal(after.ms, 2400 + 900 * 4);
  // a turn with no attack is one thing: what it moved and placed
  const quiet = watchOf(turns[1], { place });
  assert.deepEqual(quiet.map((s) => s.stage), ['after']);
  assert.match(quiet[0].text, /^attacks nothing, places \d+ new units$/);
  assert.equal(quiet[0].ms, 2400);
  assert.ok(quiet[0].look.length > 0);
  // land taken for an ally, and a single unit
  const freed = watchOf({ ...turns[1], sent: [{ from: 'A', to: 'B', via: [], units: { infantry: 1 } }], fights: ['B'], took: [{ place: 'B', by: 'French', from: 'Germans' }], dead: 1, own: 0, placed: [{ place: 'C', kind: 'infantry', n: 1 }] }, { place });
  assert.equal(freed[0].text, 'attacks B');
  assert.equal(freed[1].text, 'gains B for its side, destroys 1 unit, places 1 new unit');
  // many places are not all named
  const wide = watchOf({ ...turns[1], fights: ['A', 'B', 'C', 'D', 'E'], took: [], sent: [], dead: 0, own: 3, placed: [] }, { place });
  assert.equal(wide[0].text, 'attacks A, B, C and 2 more places');
  assert.equal(wide[1].text, 'holds no new land, loses 3');
  // land walked into without a fight
  assert.equal(watchOf({ ...turns[1], fights: [], took: [{ place: 'B', by: 'Russians', from: 'Germans' }], sent: [], placed: [] }, { place })[0].text, 'moves into B');
  // a turn in which nothing moved, fought or was placed is not shown at all
  assert.deepEqual(watchOf({ ...turns[1], sent: [], later: [], fights: [], took: [], dead: 0, own: 0, placed: [] }, { place }), []);
});
