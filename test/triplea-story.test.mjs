// The game's record, read (public/play/story.mjs): the log cut into turns, the "since your last turn" card, and the other
// players' turns as scenes to play back. test/fixtures/triplea-record.json is the real record of two rounds of a game
// on the TripleA engine: its lines, where each step begins, and every move with its route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { turnsOf, recapOf, scenesOf, words, kindOfStep, unitKind, turnsPlayed, watchOf, sayLine, sinceLast, recapCardOf, sinceSeen } from '../public/play/story.mjs';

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

test('a turn is over once the engine has gone on to another power, though that power has written nothing yet', () => {
  // seen on this computer, 31 Dec: the Soviet computer's turn was not shown while the next power, a person, had not yet acted.
  // The record up to the end of Russia's first turn, and nothing of Japan's (its buying is an open question):
  const cut = 164, lines = record.log.slice(0, cut), steps = record.logSteps.filter((s) => s.at < cut);
  const last = (opts) => turnsPlayed(record.moved, steps, lines, 0, 0, { ...oneBritain, ...opts }).at(-1);
  assert.equal(last({}).player, 'Germans', 'by the record alone, Russia\'s turn is not known to be over');
  assert.equal(last({ now: { round: 1, player: 'Russians' } }).player, 'Germans', 'nor while the engine is still at Russia');
  const russia = last({ now: { round: 1, player: 'Japanese' } });
  assert.deepEqual([russia.player, russia.at, russia.end], ['Russians', 131, 164], 'the engine is at Japan: Russia\'s turn is over, and ends where the record does');
  assert.ok(russia.placed.length > 0);
  // the engine at the next round's same power, and at no power at all (between rounds), also mean it is over
  assert.equal(last({ now: { round: 2, player: 'Russians' } }).player, 'Russians');
  assert.equal(last({ now: { round: 1, player: null } }).player, 'Russians');
  // Britain's two players are one turn: the engine at the other half does not end it
  const uk = 340, ukSteps = record.logSteps.filter((s) => s.at < uk);
  assert.notEqual(turnsPlayed(record.moved, ukSteps, record.log.slice(0, uk), 0, 0, { ...oneBritain, now: { round: 1, player: 'UK_Pacific' } }).at(-1).player, 'British');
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

// ---- the log in our own words (the original's feed, js/game.js renderFeed): the engine's record line by line, its
// housekeeping left out, the rest said plainly and marked for colour
const NAMES = { Germans: 'Germany', Russians: 'Soviet Union', Japanese: 'Japan', Americans: 'United States', Chinese: 'China', British: 'United Kingdom', UK_Pacific: 'United Kingdom', Italians: 'Italy', ANZAC: 'ANZAC', French: 'France', Neutral_Allies: 'a pro-Allied neutral' };
const UNITS = { infantry: 'Infantry', armour: 'Tank', artillery: 'Artillery', submarine: 'Submarine', destroyer: 'Destroyer', transport: 'Transport', fighter: 'Fighter', mech_infantry: 'Mechanized Inf.', battleship: 'Battleship', cruiser: 'Cruiser', factory_major: 'Major factory', aaGun: 'AA Gun' };
const say = (line) => sayLine(line, { name: (p) => NAMES[p] ?? p, place: (x) => (/^(\d+) Sea Zone$/.test(x) ? `Sea Zone ${x.split(' ')[0]}` : x), unit: (kind, n) => `${n} ${UNITS[kind] ?? kind}${n > 1 && /[a-rt-xz]$/.test(UNITS[kind] ?? kind) ? 's' : ''}` });

test('the engine\'s housekeeping is left out of the log', () => {
  for (const line of ['Resetting and Giving Bonus Movement to Units', 'Cleaning up during movement phase', 'Recording Battle Statistics', 'Setting uses for triggers used this phase.', 'Game Loaded',
    '  Germans are now being played by: Person', '  ANZAC is now being played by: Fast (AI)', '  Battle casualty summary: Battle score (TUV change) for attacker is -4', 'Adding original owners',
    'Adding shipyard production rules - land/air units', 'Preparing Airbases for Possible Scrambling', 'Pirates removes resources: nothing', 'Units Change Ownership',
    'Trigger Japanese Recruit Kamikaze Pilots alpha: Setting kamikazeZone to true for territoryAttachment attached to 6 Sea Zone', 'triggerFrenchDestroyPUsGermans: Setting destroysPUs to true for playerAttachment attached to French',
    'Trigger Germans Conquer France: Setting switch to true for conditionAttachment_French_1_Liberation_Switch attached to French',
    'Trigger Americans War Production Eastern: has removed 1 factory_minor owned by Americans in Eastern United States',
    '  Japanese succeeds on action: Political Action Japanese To War With Allies: Changing Relationship for Japanese and Americans from Neutrality to War']) assert.equal(say(line), null, line);
});

test('moves, battles and their losses are said in our own words', () => {
  assert.deepEqual(say('3 armour, 2 artilleries and 3 infantry moved from Holland Belgium to France'), { text: '3 Tanks, 2 Artillery and 3 Infantry: Holland Belgium to France', kind: '', sub: false });
  assert.deepEqual(say('1 submarine moved from 103 Sea Zone to 106 Sea Zone'), { text: '1 Submarine: Sea Zone 103 to Sea Zone 106', kind: '', sub: false });
  assert.deepEqual(say('Battle in 106 Sea Zone'), { text: 'Battle for Sea Zone 106', kind: 'bat', sub: false });
  assert.deepEqual(say('Strategic bombing raid in Germany'), { text: 'Bombing raid on Germany', kind: 'bat', sub: false });
  assert.deepEqual(say('  Germans attack with 2 submarines'), { text: 'Germany attacks with 2 Submarines', kind: '', sub: true });
  assert.deepEqual(say('  British defend with 1 battleship and 1 cruiser; French defend with 1 cruiser'), { text: 'United Kingdom defends with 1 Battleship and 1 Cruiser; France defends with 1 Cruiser', kind: '', sub: true });
  assert.deepEqual(say('  Germans roll dice for 2 submarines in 106 Sea Zone, round 2 : 6,5'), { text: 'Germany rolls 6 5', kind: '', sub: true });
  assert.deepEqual(say('  1 submarine owned by the Germans lost in 106 Sea Zone'), { text: 'Germany loses 1 Submarine', kind: 'loss', sub: true });
  assert.deepEqual(say('  3 infantry owned by the Germans and 2 mech_infantrys owned by the Germans lost in France'), { text: 'Germany loses 3 Infantry and 2 Mechanized Inf.', kind: 'loss', sub: true });
  assert.deepEqual(say('  1 cruiser owned by the French, 1 cruiser owned by the British and 1 battleship owned by the British lost in 110 Sea Zone'), { text: 'France loses 1 Cruiser; United Kingdom loses 1 Cruiser and 1 Battleship', kind: 'loss', sub: true });
  assert.deepEqual(say('  1 infantry owned by the Italians retreated to Ethiopia'), { text: 'Italy retreats 1 Infantry to Ethiopia', kind: '', sub: true });
  assert.deepEqual(say('  Units damaged: 1 battleship owned by the British'), { text: 'United Kingdom: 1 Battleship damaged', kind: 'loss', sub: true });
  assert.deepEqual(say('  British win'), { text: 'United Kingdom wins', kind: 'bat', sub: true });
  assert.deepEqual(say('  Germans takes France from French'), { text: 'Germany takes France from France', kind: 'cap', sub: true });
  assert.equal(say('  Germans takes 112 Sea Zone from Neutral'), null, 'a sea with a new holder is no news');
  assert.deepEqual(say('  Germans captures 19PUs while taking French capital'), { text: 'Germany captures 19 PUs with the capital', kind: 'cap', sub: true });
  assert.deepEqual(say('  Germans converts factory_major into different units'), { text: 'The major factory taken there becomes a minor one', kind: '', sub: true });
});

test('buying, placing, income and bonuses are said in our own words', () => {
  assert.deepEqual(say('Japanese buy 1 armour, 1 infantry and 2 transports; Remaining resources: 3 PUs; 6 SuicideAttackTokens; '), { text: 'Japan buys 1 Tank, 1 Infantry and 2 Transports. 3 PUs left.', kind: 'money', sub: false });
  assert.deepEqual(say('ANZAC buy nothing; Remaining resources: 54 PUs; '), { text: 'ANZAC buys nothing. 54 PUs left.', kind: 'money', sub: false });
  assert.deepEqual(say('2 transports placed in 6 Sea Zone'), { text: '2 Transports placed in Sea Zone 6', kind: '', sub: false });
  assert.deepEqual(say('Germans collect 38 PUs; end with 57 PUs'), { text: 'Germany collects 38 PUs: 57 in hand', kind: 'money', sub: false });
  assert.deepEqual(say('Italians collect 15 PUs (2 lost to blockades); end with 17 PUs'), { text: 'Italy collects 15 PUs (2 lost to convoy raids): 17 in hand', kind: 'money', sub: false });
  assert.deepEqual(say('Russians collect 1 PU; end with 1 PU'), { text: 'Soviet Union collects 1 PU: 1 in hand', kind: 'money', sub: false });
  assert.deepEqual(say('Objective Japanese 1 Trade With America: Japanese met a national objective for an additional 10 PUs; end with 42 PUs'), { text: 'Japan, bonus for Trade with America: +10 PUs, 42 in hand', kind: 'money', sub: false });
  assert.deepEqual(say('Trigger UK Pacific 4 No Enemy Submarines: UK_Pacific met a national objective for an additional 3 Optional[PUs]; end with 23 Optional[PUs]'), { text: 'United Kingdom, bonus for No Enemy Submarines: +3 PUs, 23 in hand', kind: 'money', sub: false });
  const ours = (player, n) => (player === 'British' && n === 1 ? 'At war in Europe: the UK holds all its original land in its Europe economy' : player === 'Japanese' && n === 1 ? 'At peace with the United States: no attack' : null);
  const told = (line) => sayLine(line, { name: (p) => NAMES[p] ?? p, place: (x) => x, unit: (kind, n) => `${n} ${kind}`, bonus: ours }).text;
  assert.equal(told('Objective British 1 Original: British met a national objective for an additional 5 PUs; end with 37 PUs'), 'United Kingdom, bonus: the UK holds all its original land in its Europe economy. +5 PUs, 37 in hand', 'in our own words where the game\'s rules are ours');
  assert.equal(told('Objective Japanese 1 Trade With America: Japanese met a national objective for an additional 10 PUs; end with 44 PUs'), 'Japan, bonus: At peace with the United States: no attack. +10 PUs, 44 in hand');
  assert.equal(told('Trigger UK Pacific 4 No Enemy Submarines: UK_Pacific met a national objective for an additional 3 Optional[PUs]; end with 23 Optional[PUs]'), 'United Kingdom, bonus for No Enemy Submarines: +3 PUs, 23 in hand', 'one that is not on our list');
  assert.deepEqual(say('Total Cost from Convoy Blockades: 2'), { text: 'Convoy raids cost 2 PUs', kind: 'loss', sub: false });
  assert.deepEqual(say('  Rolling for Convoy Blockade Damage in 97 Sea Zone. Rolls: 2'), { text: 'Convoy raid in Sea Zone 97: rolls 2', kind: '', sub: true });
  assert.deepEqual(say('Trigger Americans War Production Eastern: Americans has 1 factory_major placed in Eastern United States'), { text: 'United States gets 1 Major factory in Eastern United States', kind: '', sub: false });
  assert.deepEqual(say('Some Units in India change ownership: 1 armour, 1 artillery and 2 infantry'), { text: 'In India, 1 Tank, 1 Artillery and 2 Infantry change hands', kind: '', sub: false });
});

test('a declaration of war is one line, and the game\'s end is said', () => {
  assert.deepEqual(say('Japanese takes Political Action: Political Action Japanese To War With Allies'), { text: 'Japan declares war on the Allies', kind: 'cap', sub: false });
  assert.deepEqual(say('Germans takes Political Action: Political Action Germans To War With Russians'), { text: 'Germany declares war on Russia', kind: 'cap', sub: false });
  assert.deepEqual(say('Players: ANZAC, Americans, British, Chinese, Dutch, French, Russians and UK_Pacific have just won the game, with this victory: Allies Win'), { text: 'The game is won: Allies win', kind: 'cap', sub: false });
});

test('raids, AA fire, kamikaze, scrambles and the rest of a long game are said in our own words', () => {
  // from the record of a thirteen-round game on this computer (5,191 lines)
  assert.deepEqual(say('  Germans roll AA dice in Western Germany : 4'), { text: 'Germany\'s AA guns fire over Western Germany: 4', kind: '', sub: true });
  assert.deepEqual(say('  Americans roll AA dice in Guam : 5,5'), { text: 'United States\'s AA guns fire over Guam: 5 5', kind: '', sub: true });
  assert.deepEqual(say('  1 bomber owned by the British killed by AA in Southern France'), { text: 'United Kingdom loses 1 bomber to AA fire', kind: 'loss', sub: true });
  assert.deepEqual(say('  Bombing raid in United Kingdom rolls: 7,8 and causes: 15 damage to unit: factory_major'), { text: 'Bombs on the Major factory: 7 8, 15 damage', kind: '', sub: true });
  assert.deepEqual(say('  Bombing raid in Western Germany causes 6 damage total.'), { text: 'The raid on Western Germany does 6 damage', kind: 'loss', sub: true });
  assert.deepEqual(say('  Bombing raid in France causes 0 damage total.'), { text: 'The raid on France does no damage', kind: '', sub: true });
  assert.deepEqual(say('Americans repair damage of 6x factory_major; Remaining resources: 99 PUs; '), { text: 'United States repairs 6 damage on the Major factory. 99 PUs left.', kind: 'money', sub: false });
  assert.deepEqual(say('  Kamikaze Suicide Attack attacks 1 destroyer owned by the Americans scoring 0 hits.  Rolls: 4'), { text: 'Kamikaze attack on 1 Destroyer (United States): rolls 4, no hit', kind: 'bat', sub: true });
  assert.deepEqual(say('  Kamikaze Suicide Attack attacks 1 cruiser owned by the Americans scoring 1 hits.  Rolls: 1'), { text: 'Kamikaze attack on 1 Cruiser (United States): rolls 1, 1 hit', kind: 'bat', sub: true });
  assert.deepEqual(say('  British scrambles 1 units out of Scotland to defend against the attack in 111 Sea Zone'), { text: 'United Kingdom scrambles 1 unit from Scotland to defend Sea Zone 111', kind: '', sub: true });
  assert.deepEqual(say('  2 fighters could not land in 111 Sea Zone and were removed'), { text: '2 Fighters could not land at Sea Zone 111 and are lost', kind: 'loss', sub: true });
  assert.deepEqual(say('  1 submarine owned by the Japanese submerged'), { text: 'Japan submerges 1 Submarine', kind: '', sub: true });
  assert.deepEqual(say('  1 fighter owned by the Italians retreated'), { text: 'Italy retreats 1 Fighter', kind: '', sub: true });
  assert.deepEqual(say('Japanese undo move 4.'), { text: 'Japan takes a move back', kind: '', sub: false });
  assert.deepEqual(say('Trigger Russians Allied Americans 5: Changing Relationship for Russians and Americans from Neutrality to Allied'), { text: 'Soviet Union and United States are now allied', kind: 'cap', sub: false });
  assert.deepEqual(say('Trigger Some War: Changing Relationship for Germans and Russians from Neutrality to War'), { text: 'Germany and Soviet Union are now at war', kind: 'cap', sub: false });
  for (const line of ['Americans creates battle in territory 35 Sea Zone', 'Trigger Americans Liberation France Liberated Syria 2 activates a trigger called: Trigger Americans Liberation France Liberated Syria 3']) assert.equal(say(line), null, line);
});

test('several kinds of unit placed at once are all told, in the log and in a turn', () => {
  assert.deepEqual(say('2 fighters and 4 infantry placed in Japan'), { text: '2 Fighters and 4 Infantry placed in Japan', kind: '', sub: false });
  assert.deepEqual(say('  Italians destroys 5PUs while taking French capital'), { text: 'Italy destroys 5 PUs with the capital', kind: 'cap', sub: true });
  assert.equal(say('  Italians destroys 0PUs while taking French capital'), null, 'nothing was destroyed');
  const steps = [{ at: 0, round: 3, player: 'Japanese', step: 'japanesePlace' }, { at: 2, round: 3, player: 'Americans', step: 'americansPurchase' }];
  const [turn] = turnsPlayed([], steps, ['2 fighters and 4 infantry placed in Japan', '1 transport placed in 6 Sea Zone', 'Americans buy nothing; Remaining resources: 1 PUs; '], 0, 0);
  assert.deepEqual(turn.placed, [{ place: 'Japan', kind: 'fighter', n: 2 }, { place: 'Japan', kind: 'infantry', n: 4 }, { place: '6 Sea Zone', kind: 'transport', n: 1 }]);
});

test('air battles, scrambles sent home and land handed over are said in our own words', () => {
  // from the record of a sixteen-round game on the test copy (8,413 lines)
  assert.deepEqual(say('Air Battle in United Kingdom'), { text: 'Air battle over United Kingdom', kind: 'bat', sub: false });
  assert.deepEqual(say('  Germans attacks with 8 units heading to United Kingdom'), { text: 'Germany attacks with 8 units on their way to United Kingdom', kind: '', sub: true });
  assert.deepEqual(say('  Air Battle is over, the remaining bombers go on to their targets'), { text: 'The air battle is over: the bombers go on to their targets', kind: '', sub: true });
  assert.deepEqual(say('  Bombing raid in United Kingdom causes 17 damage total.  Damaged units is as follows: factory_major = 11, airfield = 6'), { text: 'The raid on United Kingdom does 17 damage: Major factory 11, airfield 6', kind: 'loss', sub: true });
  assert.deepEqual(say('  British loiter and taunt; Americans attack with 1 cruiser and 1 destroyer'), { text: 'United States attacks with 1 Cruiser and 1 Destroyer', kind: '', sub: true }, 'an ally that is there and does not fight is not told');
  assert.deepEqual(say('Italians scrambles to create a battle in territory 97 Sea Zone'), { text: 'Italy scrambles to defend Sea Zone 97', kind: '', sub: false });
  assert.deepEqual(say('Moving scrambled unit from 97 Sea Zone  back to originating territory: Southern Italy'), { text: 'The scrambled planes go back to Southern Italy', kind: '', sub: false });
  assert.deepEqual(say('Trigger Axis Conquer All France Tunisia 3: Neutral_Axis captures territory Tunisia'), { text: 'Neutral_Axis takes Tunisia', kind: 'cap', sub: false });
  assert.deepEqual(say('Trigger Japanese Conquer Russians Territory By Mongolia 2: Russians captures territory Olgiy'), { text: 'Soviet Union takes Olgiy', kind: 'cap', sub: false });
  assert.equal(say('  British roll dice for 1 transport in 97 Sea Zone, round 2 : none'), null, 'a unit that throws no die');
  assert.equal(say('Cleaning up after air battles'), null);
});

test('a line of a kind the page does not know is shown as the engine wrote it, never hidden', () => {
  assert.deepEqual(say('  Something nobody has seen yet: 42'), { text: 'Something nobody has seen yet: 42', kind: '', sub: true });
  assert.deepEqual(say('Trigger Chinese Loses Burma Road: Chinese has their production frontier changed to: productionChinese_Burma_Road_Closed'), { text: 'Chinese Loses Burma Road', kind: '', sub: false }, 'a trigger\'s own name says it');
});

test('every line of the real record is either left out or said without the engine\'s own jargon', () => {
  const said = log.map((line) => say(line)), shown = said.filter(Boolean);
  assert.ok(shown.length > 700 && shown.length < log.length, `${shown.length} of ${log.length} lines are shown`);
  for (const x of shown) assert.doesNotMatch(x.text, /Optional\[|owned by the|Remaining resources|roll dice for|attachment|Attachment|^\s|  /, x.text);
  for (const x of shown) assert.ok(['', 'bat', 'cap', 'loss', 'money'].includes(x.kind), x.kind);
});

// ---- the recap card over the map (the original's js/recap.js): each turn since this person's last as rows, and what it cost them
const SIDES = { Germans: 'axis', Japanese: 'axis', Italians: 'axis', Russians: 'allies', Americans: 'allies', Chinese: 'allies', British: 'allies', UK_Pacific: 'allies', ANZAC: 'allies', French: 'allies' };
const sideOfP = (player) => SIDES[player] ?? null;
const ROUND1 = 526; // where Germany's second turn begins: before it, the record is the first round
const round1 = turnsPlayed(record.moved, record.logSteps.filter((x) => x.at < ROUND1), record.log.slice(0, ROUND1), 0, 0, { ...oneBritain, now: { round: 2, player: 'Germans' } });

test('a finished turn also tells how each battle came out, who lost what, what was bought and what was collected', () => {
  const japan = round1.find((t) => t.player === 'Japanese');
  assert.deepEqual(japan.results, [{ place: 'Hunan', result: 'defender' }, { place: 'Yunnan', result: 'attacker' }]);
  assert.deepEqual(japan.losses, { Japanese: { infantry: 6, artillery: 1, fighter: 1 }, Chinese: { infantry: 6 } });
  assert.deepEqual(japan.bought, { armour: 1, infantry: 1, transport: 2 });
  assert.deepEqual([japan.collected, japan.bonus], [29, 10]);
  assert.deepEqual([japan.own, japan.dead], [8, 6], 'the counts are the same losses, added up');
  const italy = round1.find((t) => t.player === 'Italians');
  assert.deepEqual(italy.results, [{ place: '93 Sea Zone', result: 'defender' }, { place: 'Anglo Egyptian Sudan', result: 'retreat' }, { place: 'Southern France', result: 'attacker' }, { place: 'Tunisia', result: 'attacker' }],
    'an attacker that pulled back retreated, whoever the engine then names the winner');
  const uk = round1.find((t) => t.player === 'British');
  assert.deepEqual(uk.bought, { artillery: 2, infantry: 3, transport: 3, armour: 1 }, 'Britain\'s two purses are one turn');
  assert.deepEqual([uk.collected, uk.bonus], [52, 6]);
  assert.deepEqual(uk.losses, { British: { fighter: 1, infantry: 1 }, Italians: { destroyer: 1, transport: 1 }, Germans: { infantry: 1 } });
  const germany = round1.find((t) => t.player === 'Germans');
  assert.deepEqual(germany.losses.Germans, { submarine: 4, infantry: 6, mech_infantry: 4 }, 'kinds are counted in the singular, however the record words them');
  // wars and raids, from lines of their own
  const steps = [{ at: 0, round: 3, player: 'Japanese', step: 'japanesePolitics' }, { at: 3, round: 3, player: 'Japanese', step: 'japaneseBattle' }, { at: 8, round: 3, player: 'Americans', step: 'americansPurchase' }];
  const [turn] = turnsPlayed([], steps, ['Japanese takes Political Action: Political Action Japanese To War With Allies', '  Japanese succeeds on action: Political Action Japanese To War With Allies: Changing Relationship for Japanese and Americans from Neutrality to War',
    '  Japanese succeeds on action: Political Action Japanese To War With Allies: Changing Relationship for Japanese and British from Neutrality to War',
    'Strategic bombing raid in India', '  UK_Pacific roll AA dice in India : 1', '  1 bomber owned by the Japanese killed by AA in India', '  Bombing raid in India causes 5 damage total.  Damaged units is as follows: factory_major = 5',
    '  2 fighters could not land in 37 Sea Zone and were removed', 'Americans buy nothing; Remaining resources: 52 PUs; '], 0, 0);
  assert.deepEqual(turn.wars, ['Allies']);
  assert.deepEqual(turn.raids, [{ place: 'India', damage: 5 }]);
  assert.deepEqual(turn.losses, { Japanese: { bomber: 1, fighter: 2 } }, 'a plane shot down by AA guns, and planes with nowhere to land, are its own losses');
  assert.equal(turn.own, 3);
});

test('the turns since this person last played; for someone only watching, the last round', () => {
  const since = sinceLast(round1, ['Germans']);
  assert.deepEqual(since.turns.map((t) => t.player), ['Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'Italians', 'ANZAC', 'French', 'Pirates']);
  assert.equal(since.opening, false);
  // one who has not played yet is told the war so far
  const fresh = sinceLast(round1.slice(0, 2), ['Japanese']);
  assert.deepEqual([fresh.turns.map((t) => t.player), fresh.opening], [['Germans', 'Russians'], true]);
  // nobody has played since: nothing
  assert.deepEqual(sinceLast(round1.slice(0, 1), ['Germans']).turns, []);
  // a watcher: the last round that has turns
  const all = turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, oneBritain);
  const watching = sinceLast(all, []);
  assert.ok(watching.turns.length > 0 && watching.turns.every((t) => t.round === 2));
  assert.equal(watching.opening, false);
});

test('the recap card: each turn as rows in the original\'s order, land lost again marked, and what it cost this person', () => {
  const card = recapCardOf(sinceLast(round1, ['Germans']).turns, { mine: ['Germans'], side: sideOfP });
  const japan = card.turns.find((t) => t.player === 'Japanese');
  assert.deepEqual(japan.rows, [
    { label: 'Took', places: ['Anhwe', 'Chahar', 'Yunnan'], gone: ['Chahar', 'Yunnan'] },
    { label: 'Beaten in', places: ['Hunan'] },
    { label: 'Lost', units: { infantry: 6, artillery: 1, fighter: 1 } },
    { label: 'Destroyed', units: { infantry: 6 } },
    { label: 'Bought', units: { armour: 1, infantry: 1, transport: 2 } },
    { label: 'Collected', pus: 29, bonus: 10 }]);
  const italy = card.turns.find((t) => t.player === 'Italians');
  assert.deepEqual(italy.rows.slice(0, 3), [
    { label: 'Took', places: ['Alexandria', 'British Somaliland', 'Southern France', 'Tunisia', 'Bulgaria'] },
    { label: 'Beaten in', places: ['93 Sea Zone'] },
    { label: 'Retreated from', places: ['Anglo Egyptian Sudan'] }], 'a battle that ended with the land taken is told by the land');
  const uk = card.turns.find((t) => t.player === 'British');
  assert.deepEqual(uk.rows[0], { label: 'Took', places: ['Holland Belgium', 'Sumatra', 'Suriname', 'Eastern Persia', 'Eire'] }, 'Britain\'s two players take for one power');
  assert.deepEqual(uk.rows[1], { label: 'Won in', places: ['96 Sea Zone'] });
  // this person: land that was theirs and ended with the other side, and their own units lost while they waited
  assert.deepEqual(card.you, { land: ['Holland Belgium'], gained: [], units: { infantry: 1 } });
  // a watcher is told of nobody's losses as their own
  assert.equal(recapCardOf(sinceLast(round1, []).turns, { mine: [], side: sideOfP }).you, null);
  // a war declared, a raid, and land freed for an ally
  const made = recapCardOf([{ round: 3, player: 'Americans', players: ['Americans'], took: [{ place: 'France', by: 'French', from: 'Germans' }], results: [{ place: 'France', result: 'attacker' }], raids: [{ place: 'Germany', damage: 7 }, { place: 'Western Germany', damage: 0 }],
    wars: ['Axis'], losses: {}, bought: {}, collected: 0, bonus: 0 }], { mine: ['Germans'], side: sideOfP });
  assert.deepEqual(made.turns[0].rows, [{ label: 'War on', whom: ['Axis'] }, { label: 'Freed', places: ['France'], to: 'French' }, { label: 'Bombed', places: ['Germany', 'Western Germany'], damage: { Germany: 7, 'Western Germany': 0 } }]);
  assert.deepEqual(made.you, { land: ['France'], gained: [], units: {} });
});

test('land lost and won back while this person waited is neither lost nor gained', () => {
  const t = (player, took) => ({ round: 1, player, players: [player], took, results: [], raids: [], wars: [], losses: {}, bought: {}, collected: 0, bonus: 0 });
  const card = recapCardOf([t('British', [{ place: 'Holland Belgium', by: 'British', from: 'Germans' }]), t('Italians', [{ place: 'Holland Belgium', by: 'Germans', from: 'British' }, { place: 'Egypt', by: 'Italians', from: 'British' }])], { mine: ['Germans'], side: sideOfP });
  assert.deepEqual(card.you, { land: [], gained: [], units: {} }, 'only where a place began and ended counts');
  assert.deepEqual(card.turns[0].rows[0], { label: 'Took', places: ['Holland Belgium'], gone: ['Holland Belgium'] });
  assert.deepEqual(card.turns[1].rows[0], { label: 'Took', places: ['Egypt'] });
  assert.deepEqual(card.turns[1].rows[1], { label: 'Freed', places: ['Holland Belgium'], to: 'Germans' });
  const mine = recapCardOf([t('Italians', [{ place: 'Egypt', by: 'Germans', from: 'British' }])], { mine: ['Germans'], side: sideOfP });
  assert.deepEqual(mine.you.gained, ['Egypt']);
});

test('what this person has not seen yet: the turns after where they last looked, their own steps that run on from there left out', () => {
  const players = (x) => x.turns.map((t) => t.player);
  // they last looked in the middle of their own turn (Germany's, 26-131): the rest of that turn is theirs, what follows is told
  assert.deepEqual(players(sinceSeen(round1, ['Germans'], 100)), ['Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'Italians', 'ANZAC', 'French', 'Pirates']);
  // they last looked during Japan's turn: Japan's is told whole (it is never told in part), and the rest
  assert.deepEqual(players(sinceSeen(round1, ['Germans'], 200)).slice(0, 2), ['Japanese', 'Americans']);
  // a computer played their seat while they were away: that turn is told like anybody else's
  const all = turnsPlayed(record.moved, record.logSteps, record.log, 0, 0, oneBritain);
  const away = sinceSeen(all, ['Germans'], 280); // inside the Americans' first turn (274-299)
  assert.ok(players(away).includes('Germans'), 'Germany\'s second turn, which they did not play');
  assert.equal(players(away)[0], 'Americans');
  assert.equal(away.opening, false);
  // one who has seen nothing is told as from their last turn, or the war so far
  assert.deepEqual(sinceSeen(round1, ['Germans'], 0), sinceLast(round1, ['Germans']));
  assert.equal(sinceSeen(round1.slice(0, 2), ['Japanese'], 0).opening, true);
  // everything seen: nothing
  assert.deepEqual(sinceSeen(round1, ['Germans'], ROUND1).turns, []);
});

// ---- where nobody lands because the sea battle before it was not won (the original's `landingsOff`, js/atrisk.js)
import { landingsFrom } from '../public/play/story.mjs';
test('the landings that set out from a sea are found in the record of this turn\'s attack moves', () => {
  const steps = [{ at: 0, round: 1, player: 'Americans', step: 'americansCombatMove' }, { at: 5, round: 1, player: 'Americans', step: 'americansBattle' }, { at: 20, round: 2, player: 'Americans', step: 'americansPurchase' },
    { at: 21, round: 2, player: 'Americans', step: 'americansCombatMove' }, { at: 30, round: 2, player: 'Americans', step: 'americansBattle' }];
  const isSea = (name) => /Sea Zone/.test(name);
  const moved = [{ at: 1, from: '6 Sea Zone', to: 'Korea' }, { at: 22, from: '26 Sea Zone', to: '6 Sea Zone' }, { at: 23, from: '6 Sea Zone', to: 'Japan' }, { at: 24, from: '6 Sea Zone', to: 'Japan' }, { at: 25, from: '19 Sea Zone', to: 'Shantung' }, { at: 31, from: '6 Sea Zone', to: 'Korea' }];
  assert.deepEqual(landingsFrom(moved, steps, 'Americans', '6 Sea Zone', isSea), ['Japan'], 'this turn\'s, each place once; not the last turn\'s, nor a move after the attack moves');
  assert.deepEqual(landingsFrom(moved, steps, 'Americans', '26 Sea Zone', isSea), [], 'a sailing is no landing');
  assert.deepEqual(landingsFrom(moved, steps, 'Japanese', '6 Sea Zone', isSea), []);
  assert.deepEqual(landingsFrom(undefined, undefined, 'Americans', '6 Sea Zone', isSea), []);
});
