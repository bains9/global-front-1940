// The play page's small decisions (public/play/logic.mjs): what a stack holds, and the answers the page sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rulesOf, stackOf, moveAnswer, lossesStart, lossesAnswer, lossesOk, reachKey, refusal, total, ordersFor, staysPicked, diceWords, unitWords, linesOf, startCounts, pickOf, goingTo, lineWords, plannedAt, landedAt, arrowsOf, battleChoices, pickedOurs, clickCounts, startPicks, putRows, putWant, putAll, putSet, putWords, putAnswer, putNote, spotsFor, putsAtOnce, placedMarks, kindsToPlace, optionStats, roomNote, boughtWaiting, placeView, turnOf, turnStrip, bonusName, ourBonus, clickMeans, incomeOf, collectWords, battlesOfTurn, resultOf, menuOf, seatNews, handOverAsk, beforeWords, undoKey, standingRisks, freshRisks, connectionWords, takeChat, chatLines, chatUnseen, chatLabel, atPeace, moveHelp, politicsHead, strikeWords } from '../public/play/logic.mjs';

const start = JSON.parse(readFileSync(new URL('./fixtures/triplea-start.json', import.meta.url), 'utf8'));

test('a stack is the seat\'s own units there, without factories and bases, in a fixed order', () => {
  assert.deepEqual(stackOf(start.board, 'Germany', 'Germans'), [
    { type: 'infantry', ours: 'infantry', count: 11 }, { type: 'artillery', ours: 'artillery', count: 3 }, { type: 'aaGun', ours: 'aa', count: 3 },
    { type: 'tactical_bomber', ours: 'tactical', count: 1 }, { type: 'bomber', ours: 'bomber', count: 2 },
  ]);
  assert.deepEqual(stackOf(start.board, 'France', 'Germans'), [], 'nothing of Germany\'s in France');
  assert.deepEqual(stackOf(start.board, 'France', 'British').map((u) => u.type), ['artillery', 'armour']);
  assert.deepEqual(stackOf(start.board, 'Atlantis', 'Germans'), []);
  assert.deepEqual(stackOf({ X: { units: { Germans: { zeppelin: 2 } } } }, 'X', 'Germans'), [{ type: 'zeppelin', ours: null, count: 2 }], 'a piece we have no picture for is still listed');
});

test('a move answer names the place, the way and the units picked', () => {
  const entry = { to: 'Poland', via: ['Germany'], battle: false, takes: [] };
  assert.deepEqual(moveAnswer('Western Germany', entry, { units: { armour: 2 } }), { from: 'Western Germany', to: 'Poland', via: ['Germany'], units: { armour: 2 } });
  assert.deepEqual(moveAnswer('Holland Belgium', { to: 'France', via: [] }, { units: { infantry: 3 } }), { from: 'Holland Belgium', to: 'France', units: { infantry: 3 } });
  assert.deepEqual(moveAnswer('114 Sea Zone', { to: '113 Sea Zone', via: [] }, { units: { cruiser: 1 }, ids: ['t1'] }), { from: '114 Sea Zone', to: '113 Sea Zone', units: { cruiser: 1 }, ids: ['t1'] });
  assert.equal(moveAnswer('Germany', entry, null), null, 'nothing picked is nothing to send');
});

// The Baltic with a cruiser, an empty transport, and a transport (t1) carrying an infantry and a tank.
const baltic = {
  '114 Sea Zone': {
    sea: true, owner: null,
    units: { Germans: { cruiser: 1, transport: 2, infantry: 1, armour: 1 }, Russians: { submarine: 1 } },
    aboard: [{ ship: 't1', type: 'transport', owner: 'Germans', holds: [{ id: 'a1', type: 'armour', owner: 'Germans' }, { id: 'i1', type: 'infantry', owner: 'Germans' }] }],
  },
};
const lines = () => linesOf(baltic, '114 Sea Zone', 'Germans');

test('on land, and at sea with nothing aboard, a seat\'s lines are its kinds', () => {
  assert.deepEqual(linesOf(start.board, 'Germany', 'Germans').map((l) => [l.key, l.type, l.count]),
    [['infantry', 'infantry', 11], ['artillery', 'artillery', 3], ['aaGun', 'aaGun', 3], ['tactical_bomber', 'tactical_bomber', 1], ['bomber', 'bomber', 2]]);
  assert.deepEqual(linesOf(start.board, '114 Sea Zone', 'Germans').map((l) => [l.key, l.count, l.ids]), [['cruiser', 1, undefined], ['transport', 1, undefined]]);
  assert.deepEqual(linesOf(start.board, 'France', 'Germans'), []);
  assert.deepEqual(startCounts(linesOf(start.board, 'Germany', 'Germans')), { infantry: 11, artillery: 3, aaGun: 3, tactical_bomber: 1, bomber: 2 }, 'a selection starts with everything picked');
});

test('a ship that carries something is a line of its own, and so are the units aboard it', () => {
  assert.deepEqual(lines(), [
    { key: 'cruiser', type: 'cruiser', ours: 'cruiser', count: 1 },
    { key: 'transport', type: 'transport', ours: 'transport', count: 1 }, // the empty one; the loaded one is below
    { key: 'ship:t1', type: 'transport', ours: 'transport', count: 1, ids: ['t1'], ship: 1, holds: { infantry: 1, armour: 1 } },
    { key: 'aboard:t1:infantry', type: 'infantry', ours: 'infantry', count: 1, ids: ['i1'], on: 1, carrier: 'transport' },
    { key: 'aboard:t1:armour', type: 'armour', ours: 'tank', count: 1, ids: ['a1'], on: 1, carrier: 'transport' },
  ]);
  assert.deepEqual(startCounts(lines()), { cruiser: 1, transport: 1, 'ship:t1': 1, 'aboard:t1:infantry': 0, 'aboard:t1:armour': 0 },
    'the ships start picked; the units aboard do not (they go with their ship unless picked to land)');
});

test('units aboard an ally\'s ship can be picked to land; an ally\'s units aboard one\'s own ship cannot', () => {
  const shared = { X: { sea: true, units: { Germans: { transport: 1, infantry: 1 }, Italians: { transport: 1, infantry: 2 } }, aboard: [
    { ship: 'g', type: 'transport', owner: 'Germans', holds: [{ id: 'it1', type: 'infantry', owner: 'Italians' }, { id: 'it2', type: 'infantry', owner: 'Italians' }] },
    { ship: 'i', type: 'transport', owner: 'Italians', holds: [{ id: 'ge1', type: 'infantry', owner: 'Germans' }] },
  ] } };
  assert.deepEqual(linesOf(shared, 'X', 'Germans').map((l) => [l.key, l.count, l.ids, l.holds ?? null]),
    [['ship:g', 1, ['g'], { infantry: 2 }], ['aboard:i:infantry', 1, ['ge1'], null]]);
  assert.deepEqual(linesOf(shared, 'X', 'Germans').map((l) => l.ship ?? l.on), [1, 2], 'the ships are numbered as the zone lists them');
});

test('what is picked is named by count for loose units and by id for ships with cargo and units aboard', () => {
  assert.deepEqual(pickOf(lines(), startCounts(lines())), { units: { cruiser: 1, transport: 1 }, ids: ['t1'] });
  assert.deepEqual(pickOf(lines(), { cruiser: 1 }), { units: { cruiser: 1 } });
  assert.deepEqual(pickOf(lines(), { 'ship:t1': 1 }), { ids: ['t1'] });
  assert.deepEqual(pickOf(lines(), { 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1 }), { ids: ['i1', 'a1'] });
  assert.deepEqual(pickOf(lines(), { cruiser: 5 }), { units: { cruiser: 1 } }, 'never more than there are');
  assert.equal(pickOf(lines(), { cruiser: 0 }), null);
  assert.equal(pickOf(lines(), {}), null);
});

test('boarding sends only as many as the engine says fit', () => {
  const land = linesOf(start.board, 'Germany', 'Germans'), counts = { infantry: 11, artillery: 3 };
  const board = (fits) => ({ to: '114 Sea Zone', via: [], battle: false, takes: [], load: true, fits });
  const together = { group: board({ artillery: 1, infantry: 1 }), parts: { infantry: board({ infantry: 2 }), artillery: board({ artillery: 1 }) } };
  assert.deepEqual(goingTo(together, land, counts), { infantry: 1, artillery: 1 });
  assert.deepEqual(ordersFor(together, 'Germany', land, counts), [{ from: 'Germany', to: '114 Sea Zone', units: { infantry: 1, artillery: 1 } }]);
  const onlyInfantry = { group: null, parts: { infantry: board({ infantry: 2 }) } };
  assert.deepEqual(goingTo(onlyInfantry, land, { infantry: 11, aaGun: 3 }), { infantry: 2 });
  assert.deepEqual(ordersFor(onlyInfantry, 'Germany', land, { infantry: 11, aaGun: 3 }), [{ from: 'Germany', to: '114 Sea Zone', units: { infantry: 2 } }]);
  assert.deepEqual(ordersFor(onlyInfantry, 'Germany', land, { infantry: 1 }), [{ from: 'Germany', to: '114 Sea Zone', units: { infantry: 1 } }], 'fewer than fit is what was picked');
});

test('with no answer for the whole selection, one line boards: separate "fits" are never added up', () => {
  const land = linesOf(start.board, 'Germany', 'Germans');
  const board = (fits) => ({ to: '114 Sea Zone', via: [], battle: false, takes: [], load: true, fits });
  const fly = { to: '114 Sea Zone', via: [], battle: false, takes: [] };
  // each line's "fits" was worked out as if the ship were empty: two infantry fit, or one artillery, not both
  const spot = { group: null, parts: { infantry: board({ infantry: 2 }), artillery: board({ artillery: 1 }), bomber: fly } };
  const counts = { infantry: 11, artillery: 3, bomber: 2 };
  assert.deepEqual(goingTo(spot, land, counts), { infantry: 2 }, 'the first line boards; the rest stay, and no plane flies there under "Board ships"');
  assert.deepEqual(ordersFor(spot, 'Germany', land, counts), [{ from: 'Germany', to: '114 Sea Zone', units: { infantry: 2 } }]);
  assert.deepEqual(goingTo(spot, land, { artillery: 3, bomber: 2 }), { artillery: 1 }, 'the first line that is picked');
});

test('ships sail by their own lines, and units aboard land by theirs', () => {
  const sea = { to: '113 Sea Zone', via: [], battle: false, takes: [] }, shore = { to: 'Norway', via: [], battle: false, takes: [], unload: true };
  const fleet = { group: sea, parts: {} }, counts = startCounts(lines());
  assert.deepEqual(ordersFor(fleet, '114 Sea Zone', lines(), counts), [{ from: '114 Sea Zone', to: '113 Sea Zone', units: { cruiser: 1, transport: 1 }, ids: ['t1'] }]);
  const apart = { group: null, parts: { cruiser: sea, 'ship:t1': sea } };
  assert.deepEqual(ordersFor(apart, '114 Sea Zone', lines(), counts), [
    { from: '114 Sea Zone', to: '113 Sea Zone', units: { cruiser: 1 } }, { from: '114 Sea Zone', to: '113 Sea Zone', ids: ['t1'] },
  ]);
  const landing = { group: null, parts: { 'aboard:t1:infantry': shore, 'aboard:t1:armour': shore } }, men = { ...counts, 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1 };
  assert.deepEqual(goingTo(landing, lines(), men), { 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1 }, 'the ships picked do not go ashore');
  assert.deepEqual(ordersFor(landing, '114 Sea Zone', lines(), men), [
    { from: '114 Sea Zone', to: 'Norway', ids: ['i1'] }, { from: '114 Sea Zone', to: 'Norway', ids: ['a1'] },
  ]);
});

test('lines in words', () => {
  const name = (type) => ({ infantry: 'Infantry', armour: 'Tank', transport: 'Transport', cruiser: 'Cruiser' })[type] ?? type;
  assert.equal(lineWords(lines(), { cruiser: 1, transport: 1, 'ship:t1': 1 }, name), '1 Cruiser, 1 Transport, Transport 1 with 1 Infantry, 1 Tank aboard');
  assert.equal(lineWords(lines(), { 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1 }, name), '1 Infantry off Transport 1, 1 Tank off Transport 1');
  assert.equal(lineWords(lines(), {}, name), 'nothing');
  assert.equal(lineWords(lines(), { cruiser: 1, 'ship:t1': 1 }, name, true), '1 Cruiser, Transport 1', 'a ship that stays is named without what it carries: those units may be the ones going');
});

const question = {
  id: 5, kind: 'losses', hits: 2,
  from: [{ id: 'a', type: 'infantry' }, { id: 'b', type: 'infantry' }, { id: 'c', type: 'infantry' }, { id: 'd', type: 'armour' }, { id: 'e', type: 'fighter' }],
  suggested: ['b', 'c'], suggestedDamaged: [],
};

test('choosing losses starts from the engine\'s suggestion', () => {
  assert.deepEqual(lossesStart(question), { infantry: 2, armour: 0, fighter: 0 });
  assert.equal(lossesOk(lossesStart(question), question), true);
  assert.equal(lossesOk({ infantry: 1, armour: 0, fighter: 0 }, question), false);
  assert.equal(lossesOk({ infantry: 2, armour: 1, fighter: 0 }, question), false);
});

test('a losses answer names units of the kinds picked, the suggested ones first', () => {
  assert.deepEqual(lossesAnswer(question, { infantry: 2, armour: 0, fighter: 0 }), { killed: ['b', 'c'] });
  assert.deepEqual(lossesAnswer(question, { infantry: 1, armour: 1, fighter: 0 }), { killed: ['b', 'd'] });
  assert.deepEqual(lossesAnswer(question, { infantry: 3, armour: 0, fighter: 0 }), { killed: ['b', 'c', 'a'] });
  assert.deepEqual(lossesAnswer(question, { infantry: 0, armour: 1, fighter: 1 }), { killed: ['d', 'e'] });
});

test('a reply to an ask is only used for the question and the selection it was asked for', () => {
  const key = reachKey(7, 'Germany', { infantry: 3, artillery: 0 });
  assert.equal(key, reachKey(7, 'Germany', { artillery: 0, infantry: 3 }), 'the order of kinds does not matter');
  assert.equal(key, reachKey(7, 'Germany', { infantry: 3 }), 'nor do kinds picked as none');
  assert.notEqual(key, reachKey(8, 'Germany', { infantry: 3 }));
  assert.notEqual(key, reachKey(7, 'Germany', { infantry: 2 }));
  assert.notEqual(key, reachKey(7, 'Poland', { infantry: 3 }));
});

test('what the engine said of the last answer, in plain words', () => {
  assert.equal(refusal({ last: 'refused: Not enough resources' }), 'Not enough resources');
  assert.equal(refusal({ last: 'ok: 3 units moved' }), null);
  assert.equal(refusal({ last: null }), null);
  assert.equal(refusal(null), null);
  assert.equal(total({ infantry: 2, armour: 1 }), 3);
  assert.equal(total({}), 0);
});

const kinds = (...types) => types.map((type) => ({ key: type, type, ours: type, count: 9 }));

test('a move goes as one group where the group can, and line by line where it cannot', () => {
  const blitz = { to: 'Poland', via: ['Germany'], battle: false, takes: [] };
  const together = { group: blitz, parts: { armour: blitz } };
  assert.deepEqual(ordersFor(together, 'Western Germany', kinds('infantry', 'mech_infantry', 'armour'), { armour: 2, mech_infantry: 2, infantry: 0 }),
    [{ from: 'Western Germany', to: 'Poland', via: ['Germany'], units: { mech_infantry: 2, armour: 2 } }], 'tanks and mechanized infantry in one order, so that they can blitz together');
  const apart = { group: null, parts: { infantry: { to: 'France', via: [] }, fighter: { to: 'France', via: ['110 Sea Zone'] } } };
  assert.deepEqual(ordersFor(apart, 'Holland Belgium', kinds('infantry', 'aaGun', 'fighter'), { infantry: 4, fighter: 1, aaGun: 3 }), [
    { from: 'Holland Belgium', to: 'France', units: { infantry: 4 } },
    { from: 'Holland Belgium', to: 'France', via: ['110 Sea Zone'], units: { fighter: 1 } },
  ], 'each kind by its own way; the AA guns, which cannot get there, stay');
  assert.deepEqual(ordersFor(apart, 'Holland Belgium', kinds('infantry', 'fighter'), { infantry: 0, fighter: 0 }), []);
});

test('what was picked stays picked only after a refusal', () => {
  assert.equal(staysPicked({ id: 5, kind: 'move', last: 'refused: Invalid route' }), true);
  assert.equal(staysPicked({ id: 5, kind: 'move', last: 'ok: 3 units moved' }), false);
  assert.equal(staysPicked({ id: 5, kind: 'move', last: null }), false);
  assert.equal(staysPicked(null), false);
});

test('the dice thrown at you, as faces and hits', () => {
  const raw = 'DiceRoll dice: [Die roll: 5 rolled at: 4 type: MISS, Die roll: 0 rolled at: 3 type: HIT, Die roll: 3 rolled at: 2 type: MISS, Die roll: 1 rolled at: 2 type: HIT] hits: 2 expectedHits: 1.8333333333333333';
  assert.deepEqual(diceWords(raw), { rolls: [{ face: 6, hit: false }, { face: 1, hit: true }, { face: 4, hit: false }, { face: 2, hit: true }], hits: 2 });
  assert.equal(diceWords('null'), null);
  assert.equal(diceWords(''), null);
  assert.equal(diceWords(undefined), null);
});

test('units in words', () => {
  const name = (type) => ({ infantry: 'Infantry', armour: 'Tank' })[type] ?? type;
  assert.equal(unitWords({ infantry: 3, armour: 1, artillery: 0 }, name), '3 Infantry, 1 Tank');
  assert.equal(unitWords({}, name), 'nothing');
});

// ---------- part 3: the table, every question, taking back, warnings, a battle's rounds ----------
import { SEAT_ROWS, SEAT_KINDS, tableBody, defaultRows, whoHolds, holderWords, researchAnswer, politicsWords, battleAnswer, retreatChoices, confirmWords, pickPlaceAnswer, pickUnitsAnswer,
  plainAnswer, lossesChoice, lossesAnswerOf, lossesFit, purchaseAnswer, purchaseCost, raidChoices, shipChoices, madeWords, warningsFor, roundsOf } from '../public/play/logic.mjs';
import { plainAnswer as bridgePlain } from '../triplea/bridge.mjs';

const pieceName = (type) => ({ infantry: 'Infantry', armour: 'Tank', artillery: 'Artillery', fighter: 'Fighter', battleship: 'Battleship', destroyer: 'Destroyer', transport: 'Troopship', bomber: 'Bomber', factory_major: 'Major factory' }[type] ?? type);
const powerName = (player) => ({ Germans: 'Germany', Russians: 'the Soviet Union', British: 'the United Kingdom', UK_Pacific: 'the United Kingdom', Americans: 'the United States', Neutral_True: 'the strict neutrals' }[player] ?? player);

test('the table has a row for each of the nine powers, the UK\'s two players in one', () => {
  assert.deepEqual(SEAT_ROWS.map((r) => r.power), ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france']);
  assert.deepEqual(SEAT_ROWS.find((r) => r.power === 'uk').players, ['British', 'UK_Pacific']);
  assert.deepEqual(SEAT_ROWS.flatMap((r) => r.players).length, 10);
  assert.deepEqual(SEAT_KINDS.map((k) => k.kind), ['me', 'other', 'our-hard', 'our-normal', 'our-easy', 'hard', 'fast', 'easy', 'none']);
});

test('the table becomes the call that starts a game', () => {
  const rows = defaultRows().map((r) => (r.power === 'ussr' ? { ...r, kind: 'other', name: ' Bo ' } : r.power === 'uk' ? { ...r, kind: 'our-hard' } : r.power === 'france' ? { ...r, kind: 'none' } : r));
  const body = tableBody(rows, 'Anna', false);
  assert.deepEqual(body.seats, { Germans: 'person', Russians: 'person', Japanese: 'hard', Americans: 'hard', Chinese: 'hard', British: 'our-hard', UK_Pacific: 'our-hard', Italians: 'hard', ANZAC: 'hard', French: 'none' });
  assert.deepEqual(body.people, { Germans: 'Anna', Russians: 'Bo' });
  assert.deepEqual(body.options, { 'Tech Development': false });
  assert.deepEqual(tableBody(defaultRows(), 'Anna', true).options, { 'Tech Development': true });
  // another person with no name given is still somebody else
  assert.equal(tableBody([{ power: 'germany', kind: 'other', name: '  ' }], 'Anna', false).people.Germans, 'Player 2');
});

test('who holds a seat, and whether it is this tab\'s', () => {
  const info = { seats: { Germans: 'person', Russians: 'person', Japanese: 'our-hard', Americans: 'hard', Chinese: 'person', French: 'none' }, people: { Germans: 'Anna', Russians: 'Bo' } };
  assert.deepEqual(whoHolds(info, 'Germans', 'Anna'), { kind: 'person', name: 'Anna', mine: true, canChange: true });
  assert.deepEqual(whoHolds(info, 'Russians', 'Anna'), { kind: 'person', name: 'Bo', mine: false, canChange: true });
  assert.deepEqual(whoHolds(info, 'Chinese', 'Anna'), { kind: 'person', name: null, mine: true, canChange: true }, 'a person\'s seat with no name is anybody\'s at the table');
  assert.deepEqual(whoHolds(info, 'Japanese', 'Anna'), { kind: 'our-hard', name: null, mine: false, canChange: true });
  assert.deepEqual(whoHolds(info, 'Americans', 'Anna'), { kind: 'hard', name: null, mine: false, canChange: false });
  assert.deepEqual(whoHolds({}, 'Germans', 'Anna'), { kind: 'person', name: null, mine: true, canChange: true }, 'an older game says nothing of seats: the question is for whoever is there');
  assert.deepEqual(['person', 'our-hard', 'our-normal', 'our-easy', 'hard', 'fast', 'easy', 'none'].map((k) => holderWords(k, k === 'person' ? 'Bo' : null)),
    ['Bo', 'Our Hard computer', 'Our Normal computer', 'Our Easy computer', 'TripleA\'s Hard computer', 'TripleA\'s Fast computer', 'TripleA\'s Easy computer', 'Nobody']);
  assert.equal(holderWords('person', null), 'A person');
});

test('the plain answer is the bridge\'s own, kind for kind', () => {
  const asked = [{ kind: 'purchase' }, { kind: 'battle', battles: [{ at: 'France', type: 'normal' }] }, { kind: 'losses' }, { kind: 'retreat' }, { kind: 'confirm' }, { kind: 'pickPlace', places: ['Germany'] }, { kind: 'pickPlace' },
    { kind: 'pickUnits' }, { kind: 'research' }, { kind: 'politics' }, { kind: 'move' }, { kind: 'place' }, { kind: 'somethingNew' }, {}, null];
  for (const q of asked) assert.deepEqual(plainAnswer(q), bridgePlain(q), JSON.stringify(q));
});

test('research, politics and choosing a battle', () => {
  assert.deepEqual(researchAnswer('Land Production', 2), { roll: { chart: 'Land Production', buy: 2 } });
  assert.deepEqual(researchAnswer(null, 0), { done: true });
  const war = { name: 'politicalActionAttachment_Axis_To_War_With_Russians', cost: 0, changes: [{ a: 'Germans', b: 'Russians', to: 'War' }, { a: 'Russians', b: 'British', to: 'Allied' }, { a: 'Russians', b: 'Neutral_True', to: 'Friendly_Neutral' }] };
  assert.equal(politicsWords(war, 'Germans', powerName), 'Go to war with the Soviet Union');
  const neutrals = { name: 'x', cost: 3, changes: [{ a: 'Germans', b: 'Neutral_True', to: 'War' }, { a: 'Italians', b: 'Neutral_True', to: 'War' }] };
  assert.equal(politicsWords(neutrals, 'Germans', powerName), 'Go to war with the strict neutrals (3 PUs)');
  assert.equal(politicsWords({ name: 'politicalActionAttachment_Something_Else', cost: 0, changes: [{ a: 'Germans', b: 'Russians', to: 'Allied' }] }, 'Germans', powerName), 'Something Else');
  assert.deepEqual(battleAnswer({ at: 'France', type: 'normal' }), { fight: 'France', type: 'normal' });
});

test('the choices in a retreat question, in plain words', () => {
  const q = { kind: 'retreat', site: 'Yugoslavia', submerge: false, to: ['Greater Southern Germany', 'Romania'], text: 'Germans retreat?' };
  assert.deepEqual(retreatChoices(q, (t) => t), [{ label: 'Fight on', answer: { stay: true }, main: true }, { label: 'Retreat to Greater Southern Germany', answer: { to: 'Greater Southern Germany' } }, { label: 'Retreat to Romania', answer: { to: 'Romania' } }]);
  assert.deepEqual(retreatChoices({ kind: 'retreat', submerge: true, to: [] }, (t) => t), [{ label: 'Fight on', answer: { stay: true }, main: true }, { label: 'Dive', answer: { submerge: true } }]);
  assert.deepEqual(retreatChoices({ kind: 'retreat' }, (t) => t), [{ label: 'Fight on', answer: { stay: true }, main: true }], 'a question with fields missing still has an answer');
});

test('a yes or no question is put in plain words', () => {
  const place = (t) => t;
  assert.equal(confirmWords({ about: 'bombard', at: '94 Sea Zone', ships: { cruiser: 1, battleship: 2 } }, place, pieceName), 'Fire at the shore from 94 Sea Zone with 1 cruiser, 2 Battleship before the landing?');
  assert.equal(confirmWords({ about: 'attackSubs', at: '110 Sea Zone' }, place, pieceName), 'Attack the submarines in 110 Sea Zone? If not, your ships leave them alone.');
  assert.equal(confirmWords({ about: 'attackTransports', at: '110 Sea Zone' }, place, pieceName), 'Attack the troopships in 110 Sea Zone? If not, your ships leave them alone.');
  assert.equal(confirmWords({ about: 'attackUnits', at: '110 Sea Zone' }, place, pieceName), 'Attack the enemy units in 110 Sea Zone? If not, your ships leave them alone.');
  assert.equal(confirmWords({ about: 'somethingNew', at: 'Germany' }, place, pieceName), 'somethingNew, in Germany: yes or no?');
  assert.equal(confirmWords({}, place, pieceName), 'Yes or no?');
});

test('picking a place and picking units', () => {
  assert.deepEqual(pickPlaceAnswer('Germany'), { place: 'Germany' });
  assert.deepEqual(pickPlaceAnswer(null), { place: null });
  assert.deepEqual(pickUnitsAnswer({ from: [{ id: 'a', type: 'fighter' }, { id: 'b', type: 'fighter' }, { id: 'c', type: 'bomber' }] }, { fighter: 1, bomber: 1 }), { ids: ['a', 'c'] });
  assert.deepEqual(pickUnitsAnswer({ from: [] }, {}), { ids: [] });
  assert.deepEqual(pickUnitsAnswer({}, { fighter: 2 }), { ids: [] });
});

test('losses where a ship can take a hit and stay afloat are chosen by hand', () => {
  const q = { kind: 'losses', hits: 2, from: [{ id: 'bb1', type: 'battleship' }, { id: 'bb2', type: 'battleship' }, { id: 'dd1', type: 'destroyer' }], suggested: [], suggestedDamaged: ['bb1', 'bb2'] };
  const choice = lossesChoice(q);
  assert.deepEqual(choice.kinds, { battleship: 2, destroyer: 1 });
  assert.deepEqual(choice.tough, ['bb1', 'bb2'], 'the ships that can take a hit and stay afloat, as the engine says');
  // two fresh battleships each take a hit: nothing sinks
  assert.deepEqual(lossesAnswerOf(q, { killed: {}, hit: ['bb1', 'bb2'] }), { killed: [], damaged: ['bb1', 'bb2'] });
  assert.equal(lossesFit(q, { killed: {}, hit: ['bb1', 'bb2'] }), true);
  // one battleship takes a hit, the destroyer sinks
  assert.deepEqual(lossesAnswerOf(q, { killed: { destroyer: 1 }, hit: ['bb1'] }), { killed: ['dd1'], damaged: ['bb1'] });
  // a fresh battleship sunk outright takes both hits, and is named in both lists; the one hit by hand is not the one sunk
  assert.deepEqual(lossesAnswerOf(q, { killed: { battleship: 1 }, hit: [] }), { killed: ['bb1'], damaged: ['bb1'] });
  assert.equal(lossesFit(q, { killed: { battleship: 1 }, hit: [] }), true, 'two hits');
  assert.deepEqual(lossesAnswerOf({ ...q, hits: 3 }, { killed: { battleship: 1 }, hit: ['bb1'] }), { killed: ['bb2'], damaged: ['bb1', 'bb2'] });
  assert.equal(lossesFit({ ...q, hits: 3 }, { killed: { battleship: 1 }, hit: ['bb1'] }), true);
  assert.equal(lossesFit(q, { killed: { destroyer: 1 }, hit: [] }), false, 'one hit short');
  assert.equal(lossesFit(q, { killed: { destroyer: 2 }, hit: [] }), false, 'more than there are');
  // with no such ship it is as before: by kind
  const plain = { kind: 'losses', hits: 1, from: [{ id: 'i1', type: 'infantry' }, { id: 't1', type: 'armour' }], suggested: ['i1'], suggestedDamaged: [] };
  assert.deepEqual(lossesChoice(plain).tough, []);
  assert.deepEqual(lossesAnswerOf(plain, { killed: { armour: 1 }, hit: [] }), { killed: ['t1'] });
  assert.deepEqual(lossesChoice({ kind: 'losses' }), { kinds: {}, tough: [] });
});

test('buying, with repairs', () => {
  const q = { kind: 'purchase', pus: 30, options: [{ unit: 'infantry', cost: 3 }, { unit: 'armour', cost: 6 }], damaged: [{ id: 'f1', type: 'factory_major', at: 'Germany', damage: 5, costEach: 1 }] };
  assert.equal(purchaseCost(q, { infantry: 2, armour: 1 }, { f1: 3 }), 15);
  assert.deepEqual(purchaseAnswer({ infantry: 2, armour: 0 }, { f1: 3, f2: 0 }), { buy: { infantry: 2 }, repair: { f1: 3 } });
  assert.deepEqual(purchaseAnswer({}, {}), { buy: {} });
  assert.equal(purchaseCost({ options: [] }, { zeppelin: 2 }, { f9: 2 }), 0, 'what is not on offer costs nothing here: the engine judges it');
});

test('what a move can bomb, and which ship units board', () => {
  const entry = { to: 'United Kingdom', raid: [{ id: 'f1', type: 'factory_major' }, { id: 'a1', type: 'airfield' }], ships: [{ id: 's1', type: 'transport', room: 11, fits: 2 }, { id: 's2', type: 'transport', room: 6, fits: 1 }] };
  assert.deepEqual(raidChoices(entry, pieceName), [{ label: 'Major factory', raid: 'f1' }, { label: 'airfield', raid: 'a1' }]);
  assert.deepEqual(raidChoices({ to: 'France' }, pieceName), []);
  assert.deepEqual(shipChoices(entry, pieceName), [{ label: 'Troopship 1 (room for 2)', ship: 's1' }, { label: 'Troopship 2 (room for 1)', ship: 's2' }]);
  assert.deepEqual(shipChoices({ ships: [{ id: 's1', type: 'transport', room: 11, fits: 2 }] }, pieceName), [], 'with one ship there is nothing to choose');
  assert.deepEqual(moveAnswer('Germany', { to: 'United Kingdom', via: ['112 Sea Zone'] }, { ids: ['b1'] }, { raid: 'f1' }), { from: 'Germany', to: 'United Kingdom', via: ['112 Sea Zone'], ids: ['b1'], raid: 'f1' });
  assert.deepEqual(moveAnswer('Germany', { to: '114 Sea Zone' }, { units: { infantry: 2 } }, { ship: 's2' }), { from: 'Germany', to: '114 Sea Zone', units: { infantry: 2 }, ship: 's2' });
  assert.deepEqual(moveAnswer('Germany', { to: 'Poland' }, { units: { infantry: 2 } }), { from: 'Germany', to: 'Poland', units: { infantry: 2 } });
});

test('the moves and placements made, in words, with which can be taken back', () => {
  const made = [{ n: 1, from: 'Germany', to: 'Poland', via: [], units: { infantry: 2, armour: 1 }, canUndo: true }, { n: 2, from: 'Poland', to: 'Eastern Poland', via: [], units: { armour: 1 }, canUndo: false }];
  assert.deepEqual(madeWords(made, pieceName, (t) => t), [{ n: 1, text: '2 Infantry, 1 Tank: Germany to Poland', canUndo: true }, { n: 2, text: '1 Tank: Poland to Eastern Poland', canUndo: false }]);
  assert.deepEqual(madeWords([{ n: 1, at: 'Germany', units: { infantry: 3 }, canUndo: true }], pieceName, (t) => t), [{ n: 1, text: '3 Infantry placed in Germany', canUndo: true }]);
  assert.deepEqual(madeWords(undefined, pieceName, (t) => t), []);
});

test('what would be lost if the phase ended now', () => {
  const board = { '110 Sea Zone': { sea: true, aboard: [{ ship: 's1', type: 'transport', owner: 'Germans', holds: [{ id: 'i1', type: 'infantry', owner: 'Germans' }, { id: 'i2', type: 'infantry', owner: 'Germans' }] }] },
    '111 Sea Zone': { sea: true, aboard: [{ ship: 's9', type: 'transport', owner: 'British', holds: [{ id: 'i9', type: 'infantry', owner: 'British' }] }] } };
  const risks = { cannotLand: ['110 Sea Zone', 'France'], cannotFight: ['112 Sea Zone'] };
  const place = (t) => t;
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'combat', seat: 'Germans' }, risks, board, place, pieceName), [
    { kind: 'fight', places: ['112 Sea Zone'], text: 'Units in 112 Sea Zone cannot fight there.' }]);
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['110 Sea Zone', 'France'], cannotFight: [] }, {}, place, pieceName), [
    { kind: 'land', places: ['110 Sea Zone', 'France'], text: 'Planes in 110 Sea Zone and France have nowhere to land as things stand, and would be lost.' }]);
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: [], cannotFight: [] }, board, place, pieceName), [
    { kind: 'aboard', places: ['110 Sea Zone'], text: '2 Infantry are still aboard ships in 110 Sea Zone. They stay aboard this turn.' }]);
  assert.deepEqual(warningsFor({ kind: 'place', seat: 'Germans', toPlace: { infantry: 2, armour: 1 } }, {}, board, place, pieceName), [
    { kind: 'unplaced', places: [], text: '2 Infantry, 1 Tank are not placed yet. They stay in hand for a later turn.' }]);
  assert.deepEqual(warningsFor({ kind: 'place', seat: 'Germans', toPlace: {} }, null, board, place, pieceName), []);
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'combat', seat: 'Germans' }, null, {}, place, pieceName), [], 'with no word from the engine there is nothing to warn of');
  // planes that wait at sea for a carrier that was bought are not lost as the moves end: they are spoken of apart, and not as a loss
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['110 Sea Zone', 'France'], waiting: ['110 Sea Zone'], cannotFight: [] }, {}, place, pieceName), [
    { kind: 'land', places: ['France'], text: 'Planes in France have nowhere to land as things stand, and would be lost.' },
    { kind: 'wait', places: ['110 Sea Zone'], text: 'Planes in 110 Sea Zone wait for a new carrier: place one there this turn, or they are lost.' }]);
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['110 Sea Zone'], waiting: ['110 Sea Zone'] }, {}, place, pieceName).map((w) => w.kind), ['wait']);
});

test('a battle\'s rounds, from the engine\'s events', () => {
  const events = [
    { n: 0, battle: 'b1', what: 'start', at: 'France', attacker: 'Germans', defender: 'French' },
    { n: 1, battle: 'b1', what: 'dice', step: 'Germans attack', by: 'Germans', rolls: [{ value: 1, hitAt: 1, hit: true }, { value: 4, hitAt: 3, hit: false }], hits: 1 },
    { n: 2, battle: 'b2', what: 'dice', step: 'Japanese attack', by: 'Japanese', rolls: [{ value: 2, hitAt: 3, hit: true }], hits: 1 },
    { n: 3, battle: 'b1', what: 'losses', step: 'French lose', of: 'French', killed: [{ id: 'x', type: 'infantry', owner: 'French' }], damaged: [] },
    { n: 4, battle: 'b1', what: 'dice', step: 'French defend', by: 'French', rolls: [{ value: 2, hitAt: 2, hit: true }], hits: 1 },
    { n: 5, battle: 'b1', what: 'losses', step: 'Germans lose', of: 'Germans', killed: [{ id: 'y', type: 'infantry', owner: 'Germans' }, { id: 'z', type: 'infantry', owner: 'Germans' }], damaged: [{ id: 'w', type: 'battleship', owner: 'Germans' }] },
  ];
  assert.deepEqual(roundsOf(events, 'b1'), [
    { by: 'Germans', step: 'Germans attack', rolls: [{ face: 1, hit: true }, { face: 4, hit: false }], hits: 1, lost: { of: 'French', killed: { infantry: 1 }, damaged: {} } },
    { by: 'French', step: 'French defend', rolls: [{ face: 2, hit: true }], hits: 1, lost: { of: 'Germans', killed: { infantry: 2 }, damaged: { battleship: 1 } } }]);
  assert.deepEqual(roundsOf(events, 'b9'), []);
  assert.deepEqual(roundsOf(undefined, 'b1'), []);
});

// ---------- found by the review of part 3 ----------
import { raidOrders } from '../public/play/logic.mjs';

test('planes are warned of only when the moves without fighting end, and units that cannot fight only when the attack moves do', () => {
  const risks = { cannotLand: ['France'], cannotFight: ['112 Sea Zone'] }, place = (t) => t;
  // while attack moves are made, a plane over enemy land "cannot land" where it is: that is no warning, it lands a phase later
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'combat', seat: 'Germans' }, risks, {}, place, pieceName).map((w) => w.kind), ['fight']);
  assert.deepEqual(warningsFor({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, risks, {}, place, pieceName).map((w) => w.kind), ['land']);
  assert.deepEqual(warningsFor({ kind: 'place', seat: 'Germans', toPlace: {} }, risks, {}, place, pieceName).map((w) => w.kind), ['land'], 'a new plane with nowhere to stay');
});

test('a bombing raid is ordered for the bombers alone', () => {
  const raid = [{ id: 'f9', type: 'factory_major' }];
  const spot = { group: { to: 'United Kingdom', via: ['112 Sea Zone'], battle: true, takes: [] },
    parts: { infantry: { to: 'United Kingdom', via: [], battle: true, takes: [] }, bomber: { to: 'United Kingdom', via: ['112 Sea Zone'], battle: true, takes: [], raid } } };
  const lines = [{ key: 'infantry', type: 'infantry', count: 11 }, { key: 'bomber', type: 'bomber', count: 2 }];
  const counts = { infantry: 11, bomber: 2 };
  assert.deepEqual(raidOrders(spot, 'Germany', lines, counts, 'f9'), [{ from: 'Germany', to: 'United Kingdom', via: ['112 Sea Zone'], units: { bomber: 2 }, raid: 'f9' }]);
  assert.deepEqual(raidOrders({ group: null, parts: { infantry: spot.parts.infantry } }, 'Germany', lines, counts, 'f9'), [], 'nothing there can bomb');
  assert.deepEqual(raidOrders(spot, 'Germany', lines, { infantry: 11, bomber: 0 }, 'f9'), []);
});

test('a war with a power of two players is said once', () => {
  const action = { name: 'x', cost: 0, changes: [{ a: 'Japanese', b: 'Americans', to: 'War' }, { a: 'Japanese', b: 'British', to: 'War' }, { a: 'Japanese', b: 'UK_Pacific', to: 'War' }] };
  assert.equal(politicsWords(action, 'Japanese', powerName), 'Go to war with the United States and the United Kingdom');
});

// ---- in a game's room (stage 4): who sits where is the room's to say
import { roomSeats } from '../public/play/logic.mjs';

test('in a game\'s room, what each seat is and whose it is come from what the room shows', () => {
  const room = { seats: {
    germany: { name: 'Anna', mine: true, online: true, player: 0 }, ussr: { name: 'Bo', mine: false, online: false, player: 1 },
    japan: { name: 'Computer (Hard)', bot: 'hard', mine: false, online: true, for: 'Bo', yours: false }, usa: { name: 'Computer (TripleA Fast)', bot: 't-fast', mine: false, online: true },
    china: null, uk: { name: 'Anna', mine: true, online: true, player: 0 }, italy: { name: 'Computer (Easy)', bot: 'easy' }, anzac: { name: 'Computer (TripleA Hard)', bot: 't-hard' }, france: { name: 'Computer (TripleA Easy)', bot: 't-easy' },
  } };
  const { seats, mine } = roomSeats(room);
  assert.deepEqual(seats, { Germans: 'person', Russians: 'person', Japanese: 'our-hard', Americans: 'fast', Chinese: 'person', British: 'person', UK_Pacific: 'person', Italians: 'our-easy', ANZAC: 'hard', French: 'easy' });
  assert.deepEqual(mine, ['Germans', 'British', 'UK_Pacific'], 'the UK\'s two players are one seat');
  assert.deepEqual(roomSeats(null).mine, []);
  assert.equal(roomSeats(undefined).seats.Germans, 'person');
});

// ---- units dragged over the map (27 December)
import { dragCounts, dropWords } from '../public/play/logic.mjs';

test('what a drag takes along: what is picked there, the kind of the piece pressed, or the whole stack; open ground moves the map', () => {
  const lines = [
    { key: 'infantry', type: 'infantry', ours: 'infantry', count: 11 }, { key: 'armour', type: 'armour', ours: 'tank', count: 2 },
    { key: 'transport', type: 'transport', ours: 'transport', count: 1 },
    { key: 'ship:t1', type: 'transport', ours: 'transport', count: 1, ids: ['t1'], ship: 1, holds: { infantry: 2 } },
    { key: 'aboard:t1:infantry', type: 'infantry', ours: 'infantry', count: 2, ids: ['a', 'b'], on: 1, carrier: 'transport' },
    { key: 'aboard:t1:artillery', type: 'artillery', ours: 'artillery', count: 1, ids: ['c'], on: 1, carrier: 'transport' },
  ];
  const none = { infantry: 0, armour: 0, transport: 0, 'ship:t1': 0, 'aboard:t1:infantry': 0, 'aboard:t1:artillery': 0 };
  assert.equal(dragCounts(lines, null, null), null, 'open ground with nothing picked: the map moves');
  assert.equal(dragCounts(lines, { infantry: 0 }, null), null);
  assert.deepEqual(dragCounts(lines, { infantry: 3 }, null), { ...none, infantry: 3 }, 'open ground takes along what is picked there');
  assert.deepEqual(dragCounts(lines, { infantry: 99 }, null), { ...none, infantry: 11 }, 'never more than is there');
  assert.deepEqual(dragCounts(lines, null, { type: 'tank' }), { ...none, armour: 2 }, 'a piece pressed: all of its kind');
  assert.deepEqual(dragCounts(lines, null, { type: 'infantry' }), { ...none, infantry: 11 }, 'those ashore, not the ones aboard a ship');
  assert.deepEqual(dragCounts(lines, null, { type: 'transport' }), { ...none, transport: 1, 'ship:t1': 1 }, 'ships of a kind, loaded or not');
  assert.deepEqual(dragCounts(lines, null, { type: 'artillery' }), { ...none, 'aboard:t1:artillery': 1 }, 'a kind that is only aboard: those, to land them');
  assert.deepEqual(dragCounts(lines, null, { type: null }), startCounts(lines), 'a stack drawn as one disc: all of it, as a click picks it');
  assert.deepEqual(dragCounts(lines, { infantry: 3, armour: 1 }, { type: 'tank' }), { ...none, infantry: 3, armour: 1 }, 'a piece of a kind that is picked: the whole pick comes');
  assert.deepEqual(dragCounts(lines, { infantry: 3 }, { type: 'tank' }), { ...none, armour: 2 }, 'a piece of a kind that is not: that kind instead');
  assert.deepEqual(dragCounts(lines, { infantry: 3 }, { type: 'fighter' }), { ...none, infantry: 3 }, 'a piece that is none of these lines is open ground');
  assert.equal(dragCounts(lines, null, { type: 'fighter' }), null);
  assert.equal(dragCounts([], null, { type: null }), null, 'nothing there to take');
});

test('what dropping units on a place would do, in the words the order card uses', () => {
  const spot = (more = {}) => ({ group: null, parts: {}, battle: false, takes: [], load: false, unload: false, ...more });
  assert.deepEqual(dropWords(spot(), 'Poland', true), { kind: 'move', text: 'Move to Poland' });
  assert.deepEqual(dropWords(spot({ battle: true }), 'France', true), { kind: 'attack', text: 'Attack France' });
  assert.deepEqual(dropWords(spot({ battle: true, unload: true }), 'Norway', true), { kind: 'attack', text: 'Attack Norway from the sea' });
  assert.deepEqual(dropWords(spot({ takes: ['Vichy'] }), 'Vichy', true), { kind: 'attack', text: 'Take Vichy' });
  assert.deepEqual(dropWords(spot({ takes: ['Vichy'], unload: true }), 'Vichy', true), { kind: 'attack', text: 'Land in Vichy and take it' });
  assert.deepEqual(dropWords(spot({ load: true }), 'Baltic Sea', true), { kind: 'move', text: 'Board ships in Baltic Sea' });
  assert.deepEqual(dropWords(spot({ unload: true }), 'Denmark', false), { kind: 'move', text: 'Land in Denmark' });
  // nothing is an attack once the attack moves are over: a plane may stop over a sea the enemy holds
  assert.deepEqual(dropWords(spot({ battle: true }), 'Sea Zone 110', false), { kind: 'move', text: 'Move to Sea Zone 110' });
});

// ---- when the page looks again by the clock (from the review of 27 December)
import { lookAgainIn } from '../public/play/logic.mjs';

test('the page looks again by the clock only when it has to, and never in a hurry at a game it cannot reach', () => {
  const at = (more) => lookAgainIn({ inRoom: true, connected: true, running: true, behind: false, trouble: null, waiting: false, asked: true, ...more });
  assert.equal(at({}), null, 'in a room with its line up, the room says when to look');
  assert.equal(at({ behind: true }), 50, 'a record that is behind is brought up to date at once');
  assert.equal(at({ connected: false }), 5000, 'with the line down, every five seconds');
  assert.equal(at({ trouble: 'look' }), 5000, 'a look that failed is tried again, not hammered');
  assert.equal(at({ trouble: 'look', behind: true }), 5000, 'even with the record behind');
  // a rested game shown as a picture has no record yet: a wake-up that fails must not be tried twenty times a second
  assert.equal(at({ running: false, trouble: 'look', behind: true }), 5000);
  assert.equal(at({ running: false, behind: true }), null, 'nor is a picture "behind": it has no record to catch up');
  const bridge = (more) => lookAgainIn({ inRoom: false, connected: false, running: true, behind: false, trouble: null, waiting: false, asked: true, ...more });
  assert.equal(bridge({ waiting: true }), 700, 'at the bridge: often while others play');
  assert.equal(bridge({}), 4000, 'now and then at one\'s own question');
  assert.equal(bridge({ running: false }), 3000);
  assert.equal(bridge({ trouble: 'look' }), 3000);
  assert.equal(bridge({ trouble: 'act' }), 3000);
  assert.equal(bridge({ behind: true }), 50);
});

// ---- a page left open must not keep the game's program awake (from the review of 29 December)
test('an answer that was refused stays on the screen, and is no reason to look by the clock', () => {
  const at = (more) => lookAgainIn({ inRoom: true, connected: true, running: true, behind: false, trouble: 'act', waiting: true, asked: false, ...more });
  assert.equal(at({}), null, 'the look after it showed the game: the room says when to look next');
  assert.equal(at({ behind: true }), 50, 'a record that is behind is still brought up to date');
  assert.equal(at({ connected: false }), 5000, 'and a line that is down is still looked past');
});

test('a look that keeps failing is tried later and later, and after a quarter of an hour not at all', () => {
  const at = (more) => lookAgainIn({ inRoom: true, connected: true, running: false, behind: false, trouble: 'look', waiting: false, asked: false, ...more });
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((misses) => at({ misses })), [5000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000]);
  assert.equal(at({ misses: 9 }), null, 'then the page waits to be asked: every try wakes the game\'s program, which is paid for');
  assert.equal(at({ misses: 9, connected: false }), null, 'with the line down too');
  assert.equal(at({ misses: 30, running: true, behind: true }), null);
});

import { onlyNew } from '../public/play/logic.mjs';

test('the board is drawn again only for a game it has not just drawn: picking units or changing a count draws no unit anew', () => {
  const drew = [], draw = onlyNew((game) => drew.push(game));
  const first = { zones: {} }, second = { zones: {} };
  draw(first); draw(first); draw(first);
  assert.deepEqual(drew, [first], 'the same game, asked for three times, is drawn once');
  draw(second); draw(second);
  assert.deepEqual(drew, [first, second], 'a new game is drawn, once');
  draw(first);
  assert.deepEqual(drew, [first, second, first], 'and the one before it again, when it comes back');
});

test('a board that could not be drawn is tried again at the next call, not taken as drawn', () => {
  let fail = true;
  const drew = [], draw = onlyNew((game) => { if (fail) throw new Error('the map is not ready'); drew.push(game); });
  const game = { zones: {} };
  assert.throws(() => draw(game), /not ready/);
  fail = false;
  draw(game); draw(game);
  assert.deepEqual(drew, [game]);
});

test('before an attack: a card can be opened for each place the moves made so far went to where units of the other side stand, the newest move\'s first, each once', () => {
  const made = [
    { n: 0, from: 'Holland Belgium', to: 'France', units: { armour: 3 } },
    { n: 1, from: 'Western Germany', to: 'Holland Belgium', units: { infantry: 2 } },
    { n: 2, from: 'Germany', to: 'Poland', units: { infantry: 1 } },
    { n: 3, from: 'Western Germany', to: 'France', units: { infantry: 3 } },
    { n: 4, from: '112 Sea Zone', to: '110 Sea Zone', units: { submarine: 1 } },
    { n: 5, from: 'Western Germany', to: 'Normandy Bordeaux', units: { armour: 1 } },
    { n: 6, at: 'Germany', units: { infantry: 1 } }, // something placed is no move
  ];
  const board = {
    France: { units: { Germans: { armour: 3, infantry: 3 }, French: { infantry: 1, factory_major: 1 } } },
    'Holland Belgium': { units: { Germans: { infantry: 2, airfield: 1 } } },
    Poland: { units: { Germans: { infantry: 1 }, Russians: { infantry: 0 }, Italians: { infantry: 2 } } }, // no Russian left there, and Italy is a friend
    '110 Sea Zone': { units: { Germans: { submarine: 1 }, British: { cruiser: 1 } } },
    'Normandy Bordeaux': { units: { Germans: { armour: 1 }, French: { harbour: 1, factory_minor: 1 } } }, // nobody to fight: it is walked into
    'Southern France': { units: { French: { infantry: 2 } } },
  };
  const friend = (other) => other === 'Italians';
  assert.deepEqual(plannedAt(made, board, 'Germans', friend), ['110 Sea Zone', 'France']);
  assert.deepEqual(plannedAt(made, board, 'Germans'), ['110 Sea Zone', 'France', 'Poland'], 'with nobody known to be a friend, every other player\'s units count');
  assert.deepEqual(plannedAt([], board, 'Germans'), []);
  assert.deepEqual(plannedAt(undefined, board, 'Germans'), []);
  assert.deepEqual(plannedAt(made, {}, 'Germans'), [], 'a place the board does not show is left out');
});

test('before an attack: a place is a landing when one of the moves into it came from the sea', () => {
  const isSea = (name) => / Sea Zone$/.test(name);
  const made = [
    { n: 0, from: 'Kiangsi', to: 'Kwangsi', units: { infantry: 2 } },
    { n: 1, from: '36 Sea Zone', to: 'Kwangsi', units: { infantry: 1, artillery: 1 } },
    { n: 2, from: '6 Sea Zone', to: '19 Sea Zone', units: { transport: 1 } },
    { n: 3, from: 'Kiangsi', to: 'Hunan', units: { infantry: 1 } },
    { n: 4, at: 'Japan', units: { infantry: 1 } },
  ];
  assert.equal(landedAt(made, 'Kwangsi', isSea), true);
  assert.equal(landedAt(made, 'Hunan', isSea), false);
  assert.equal(landedAt(made, '19 Sea Zone', isSea), false, 'a sea battle is no landing');
  assert.equal(landedAt(undefined, 'Kwangsi', isSea), false);
});

test('moves as the map draws them: each move a route through our zones in its phase\'s colour, units by our kinds; a placement, or a route the map cannot show, is left out', () => {
  const zone = (name) => ({ Kiangsi: 'kiangsi', Hunan: 'hunan', Kiangsu: 'kiangsu', Anhwe: 'anhwe', '19 Sea Zone': 'sz19' })[name] ?? null;
  const unit = (type) => ({ infantry: 'infantry', artillery: 'artillery', fighter: 'fighter', tactical_bomber: 'tactical' })[type] ?? null;
  const made = [
    { n: 0, from: 'Kiangsi', to: 'Hunan', via: [], units: { artillery: 1, infantry: 3 }, canUndo: true },
    { n: 1, from: 'Kiangsu', to: 'Hunan', via: ['Anhwe'], units: { fighter: 1, tactical_bomber: 1 } },
    { n: 2, from: 'Kiangsu', to: 'Narnia', units: { infantry: 1 } },            // the map has no such place: one end only
    { n: 3, at: 'Kiangsu', units: { infantry: 1 } },                          // placed, not moved
    { n: 4, from: '19 Sea Zone', to: 'Kiangsu', units: { marine: 1 } },       // a kind the page has no piece for is drawn as infantry
  ];
  assert.deepEqual(arrowsOf(made, { owner: 'japan', phase: 'combat', zone, unit }), [
    { owner: 'japan', phase: 'combat', path: ['kiangsi', 'hunan'], units: { artillery: 1, infantry: 3 } },
    { owner: 'japan', phase: 'combat', path: ['kiangsu', 'anhwe', 'hunan'], units: { fighter: 1, tactical: 1 } },
    { owner: 'japan', phase: 'combat', path: ['sz19', 'kiangsu'], units: { infantry: 1 } },
  ]);
  assert.deepEqual(arrowsOf(undefined, { owner: 'japan', phase: 'noncombat', zone, unit }), []);
  assert.equal(arrowsOf(made, { owner: 'japan', phase: 'noncombat', zone, unit })[0].phase, 'noncombat');
});

test('choosing a battle: each battle offered with its kind, and for a plain battle the engine\'s odds as a percent and a word once they are known', () => {
  const q = { kind: 'battle', battles: [{ at: 'France', type: 'normal' }, { at: 'Germany', type: 'raid' }, { at: '110 Sea Zone', type: 'normal' }, { at: 'Normandy Bordeaux', type: 'normal' }, { at: 'Germany', type: 'raidAir' }] };
  const asked = [];
  const word = (at) => { asked.push(at); return { France: { odds: { win: 0.6 } }, '110 Sea Zone': { odds: undefined }, 'Normandy Bordeaux': { odds: null } }[at]; };
  const isSea = (name) => / Sea Zone$/.test(name);
  assert.deepEqual(battleChoices(q, { word, place: (n) => n.toUpperCase(), isSea }), [
    { at: 'France', type: 'normal', name: 'FRANCE', kind: 'Land battle', odds: '60% · Favoured', card: true },
    { at: 'Germany', type: 'raid', name: 'GERMANY', kind: 'Bombing raid', odds: null, card: false },
    { at: '110 Sea Zone', type: 'normal', name: '110 SEA ZONE', kind: 'Sea battle', odds: 'working out the odds…', card: true },
    { at: 'Normandy Bordeaux', type: 'normal', name: 'NORMANDY BORDEAUX', kind: 'Land battle', odds: null, card: true },
    { at: 'Germany', type: 'raidAir', name: 'GERMANY', kind: 'Air battle before a raid', odds: null, card: false },
  ]);
  assert.deepEqual(asked, ['France', '110 Sea Zone', 'Normandy Bordeaux'], 'only a plain battle is weighed');
  assert.deepEqual(battleChoices({ kind: 'battle' }, { word, place: String, isSea }), []);
});

test('what is picked in a stack, by our kinds, for the map to outline: never more than a line holds, a ship and what it carries each by its own kind', () => {
  const board = { '6 Sea Zone': { units: { Japanese: { infantry: 3, artillery: 1, transport: 1, destroyer: 2, marine: 1 } },
    aboard: [{ ship: 't1', type: 'transport', owner: 'Japanese', holds: [{ id: 'i1', type: 'infantry', owner: 'Japanese' }, { id: 'a1', type: 'artillery', owner: 'Japanese' }] }] } };
  const lines = linesOf(board, '6 Sea Zone', 'Japanese');
  assert.deepEqual(pickedOurs(lines, { infantry: 9, destroyer: 1, 'ship:t1': 1, 'aboard:t1:artillery': 1, marine: 1 }), { infantry: 3, destroyer: 1, transport: 1, artillery: 1 }, 'two infantry are loose (one is aboard), and the marine is drawn as infantry on the map, so it counts with them');
  assert.deepEqual(pickedOurs(lines, {}), {});
  assert.deepEqual(pickedOurs(lines, undefined), {});
  assert.deepEqual(pickedOurs([], { infantry: 1 }), {});
});

test('a click on one of your own pieces picks every unit of that kind there in place of what was picked; a shift-click adds one more of the kind', () => {
  const board = { Manchuria: { units: { Japanese: { infantry: 6, artillery: 1, fighter: 2 } } },
    '6 Sea Zone': { units: { Japanese: { infantry: 1, transport: 1, destroyer: 2 } }, aboard: [{ ship: 't1', type: 'transport', owner: 'Japanese', holds: [{ id: 'i1', type: 'infantry', owner: 'Japanese' }] }] } };
  const land = linesOf(board, 'Manchuria', 'Japanese'), sea = linesOf(board, '6 Sea Zone', 'Japanese');
  assert.deepEqual(clickCounts(land, { infantry: 6, artillery: 1, fighter: 2 }, { type: 'fighter' }), { infantry: 0, artillery: 0, fighter: 2 });
  assert.deepEqual(clickCounts(land, null, { type: 'infantry' }), { infantry: 6, artillery: 0, fighter: 0 });
  // shift-click: one more of that kind, the rest of the pick kept; never more than there are
  assert.deepEqual(clickCounts(land, { infantry: 0, artillery: 0, fighter: 2 }, { type: 'infantry' }, true), { infantry: 1, artillery: 0, fighter: 2 });
  assert.deepEqual(clickCounts(land, { infantry: 6, artillery: 0, fighter: 2 }, { type: 'infantry' }, true), { infantry: 6, artillery: 0, fighter: 2 });
  assert.deepEqual(clickCounts(land, null, { type: 'artillery' }, true), { infantry: 0, artillery: 1, fighter: 0 });
  // a stack drawn as one disc has no kind: the click takes what a click on the place takes
  assert.deepEqual(clickCounts(land, null, { type: null }), startCounts(land));
  // the troops aboard come only when none of their kind is loose there
  assert.deepEqual(clickCounts(sea, null, { type: 'infantry' }), { destroyer: 0, 'ship:t1': 0, 'aboard:t1:infantry': 1 });
  assert.deepEqual(clickCounts(sea, null, { type: 'destroyer' }), { destroyer: 2, 'ship:t1': 0, 'aboard:t1:infantry': 0 });
  // none of that kind there, or no piece: nothing to say
  assert.equal(clickCounts(land, null, { type: 'tank' }), null);
  assert.equal(clickCounts(land, null, null), null);
});

import { dropView, standingAgainst } from '../public/play/logic.mjs';

const dropName = (t) => ({ infantry: 'Infantry', armour: 'Tank', aaGun: 'AA Gun', artillery: 'Artillery', bomber: 'Strategic Bomber', fighter: 'Fighter', transport: 'Transport' })[t];
const dropWord = (t, n) => ({ infantry: 'infantry', armour: n === 1 ? 'tank' : 'tanks', aaGun: n === 1 ? 'AA gun' : 'AA guns', artillery: 'artillery', bomber: n === 1 ? 'bomber' : 'bombers', fighter: n === 1 ? 'fighter' : 'fighters', transport: n === 1 ? 'transport' : 'transports' })[t];
const dropStack = [{ key: 'infantry', type: 'infantry', ours: 'infantry', count: 4 }, { key: 'armour', type: 'armour', ours: 'tank', count: 3 }, { key: 'aaGun', type: 'aaGun', ours: 'aa', count: 1 }];
const dropTo = (to, more = {}) => ({ to, via: [], battle: false, takes: [], ...more });

test('the box where units are dropped: what the move is called, who defends, a row for each line that goes with how many and how many at most, the order on its button, and who stays', () => {
  const spot = { group: null, parts: { infantry: dropTo('France', { battle: true }), armour: dropTo('France', { battle: true }) }, battle: true, takes: [], load: false, unload: false };
  const view = dropView({ spot, there: 'France', attack: true, lines: dropStack, counts: { infantry: 3, armour: 3, aaGun: 1 }, keys: ['infantry', 'armour'], name: dropName, word: dropWord, defenders: { infantry: 5, artillery: 1 } });
  assert.deepEqual(view, { kind: 'attack', title: 'Attack France', against: 'Against 5 infantry, 1 artillery', order: 'Attack France with 3 infantry and 3 tanks',
    rows: [{ key: 'infantry', type: 'infantry', name: 'Infantry', n: 3, max: 4 }, { key: 'armour', type: 'armour', name: 'Tank', n: 3, max: 3 }], note: 'Staying: 1 AA Gun.', steps: null, ways: null, joins: '', warn: '' });
  // nothing left in it: no order to give
  const none = dropView({ spot, there: 'France', attack: true, lines: dropStack, counts: { infantry: 0, armour: 0 }, keys: ['infantry', 'armour'], name: dropName, word: dropWord, defenders: { infantry: 5 } });
  assert.equal(none.order, '');
  assert.deepEqual(none.rows.map((r) => r.n), [0, 0]);
  assert.equal(none.note, '');
});

test('the box where units are dropped says each kind of move in its own words: a taking, a plain move, boarding with the room there is, a landing, a raid', () => {
  const lines = dropStack, ask = (spot, more = {}) => dropView({ spot, there: 'Normandy', attack: true, lines, counts: { infantry: 3, armour: 1 }, keys: ['infantry', 'armour'], name: dropName, word: dropWord, defenders: {}, ...more });
  const both = (more) => ({ group: null, parts: { infantry: dropTo('Normandy', more), armour: dropTo('Normandy', more) }, battle: false, takes: [], load: false, unload: false });
  // enemy land with nobody on it
  const take = ask({ ...both({ takes: ['Normandy'] }), takes: ['Normandy'] });
  assert.deepEqual([take.kind, take.title, take.against, take.order], ['attack', 'Take Normandy', 'Nobody defends it', 'Take Normandy with 3 infantry and 1 tank']);
  // a move without fighting names no defender
  const move = ask(both(), { attack: false });
  assert.deepEqual([move.kind, move.title, move.against, move.order], ['move', 'Move to Normandy', '', 'Move 3 infantry and 1 tank to Normandy']);
  // more than two kinds are only counted
  const three = dropView({ spot: { ...both(), parts: { ...both().parts, aaGun: dropTo('Normandy') } }, there: 'Normandy', attack: false, lines, counts: { infantry: 3, armour: 1, aaGun: 1 }, keys: ['infantry', 'armour', 'aaGun'], name: dropName, word: dropWord });
  assert.equal(three.order, 'Move 5 units to Normandy');
  // boarding: no more than the ships there take
  const fits = { fits: { infantry: 2 }, load: true };
  const board = dropView({ spot: { group: null, parts: { infantry: dropTo('112 Sea Zone', fits) }, battle: false, takes: [], load: true, unload: false }, there: 'Sea Zone 112', attack: false, lines, counts: { infantry: 3 }, keys: ['infantry'], name: dropName, word: dropWord });
  assert.deepEqual([board.kind, board.title, board.order], ['move', 'Board ships in Sea Zone 112', 'Board 2 infantry onto ships in Sea Zone 112']);
  assert.deepEqual(board.rows, [{ key: 'infantry', type: 'infantry', name: 'Infantry', n: 2, max: 2 }]);
  assert.equal(board.note, 'Staying: 1 Infantry (the ships there have no more room, or these cannot board).');
  // units aboard a ship, landing: in an attack from the sea, and without a fight
  const aboard = [{ key: 'ship:t1', type: 'transport', ours: 'transport', count: 1, ids: ['t1'], ship: 1, holds: { infantry: 2 } }, { key: 'aboard:t1:infantry', type: 'infantry', ours: 'infantry', count: 2, ids: ['i1', 'i2'], on: 1, carrier: 'transport' }];
  const shore = (more) => ({ group: null, parts: { 'aboard:t1:infantry': dropTo('Normandy', { unload: true, ...more }) }, battle: !!more.battle, takes: [], load: false, unload: true });
  const land = dropView({ spot: shore({ battle: true }), there: 'Normandy', attack: true, lines: aboard, counts: { 'ship:t1': 0, 'aboard:t1:infantry': 2 }, keys: ['aboard:t1:infantry'], name: dropName, word: dropWord, defenders: { infantry: 1 } });
  assert.deepEqual([land.kind, land.title, land.against, land.order], ['attack', 'Attack Normandy from the sea', 'Against 1 infantry', 'Attack Normandy from the sea with 2 infantry']);
  assert.deepEqual(land.rows, [{ key: 'aboard:t1:infantry', type: 'infantry', name: 'Infantry aboard Transport 1', n: 2, max: 2 }]);
  const ashore = dropView({ spot: shore({}), there: 'Normandy', attack: false, lines: aboard, counts: { 'ship:t1': 0, 'aboard:t1:infantry': 1 }, keys: ['aboard:t1:infantry'], name: dropName, word: dropWord });
  assert.deepEqual([ashore.kind, ashore.title, ashore.order], ['move', 'Land in Normandy', 'Land 1 infantry in Normandy']);
  // a bombing raid is the bombers' alone, and the troops there take no part in it
  const planes = [{ key: 'bomber', type: 'bomber', ours: 'bomber', count: 2 }, { key: 'fighter', type: 'fighter', ours: 'fighter', count: 1 }];
  const over = { group: null, parts: { bomber: dropTo('Normandy', { battle: true, raid: [{ id: 'f1', type: 'factory_minor' }] }), fighter: dropTo('Normandy', { battle: true }) }, battle: true, takes: [], load: false, unload: false };
  const raid = dropView({ spot: over, there: 'Normandy', attack: true, lines: planes, counts: { bomber: 2, fighter: 1 }, keys: ['bomber', 'fighter'], name: dropName, word: dropWord, defenders: { infantry: 1 }, raid: true });
  assert.deepEqual([raid.kind, raid.title, raid.against, raid.order, raid.note], ['attack', 'Bomb Normandy', '', 'Bomb Normandy with 2 bombers', 'Staying: 1 Fighter.']);
});

test('who stands against a mover in a place: the fighting units of every power not on the mover\'s side, by kind; factories and bases are not counted', () => {
  const board = { France: { units: { French: { infantry: 4, artillery: 1, factory_major: 1, airfield: 1 }, British: { infantry: 1, fighter: 1 }, Germans: { armour: 2 }, Italians: { infantry: 3 } } }, Poland: { units: { Germans: { infantry: 2 } } } };
  const axis = (seat) => ['Germans', 'Italians', 'Japanese'].includes(seat);
  assert.deepEqual(standingAgainst(board, 'France', 'Germans', axis), { infantry: 5, artillery: 1, fighter: 1 });
  assert.deepEqual(standingAgainst(board, 'Poland', 'Germans', axis), {});
  assert.deepEqual(standingAgainst(board, 'Nowhere', 'Germans', axis), {});
});

import { raidsAt } from '../public/play/logic.mjs';

test('before an attack: a place where the engine holds only a bombing raid is no battle to open a card for, and the raids are told by themselves', () => {
  const board = { 'United Kingdom': { units: { British: { infantry: 2 }, Germans: { bomber: 2 } } }, France: { units: { French: { infantry: 1 }, Germans: { armour: 1, bomber: 1 } } } };
  const made = [{ n: 0, from: 'Germany', to: 'United Kingdom', units: { bomber: 2 } }, { n: 1, from: 'Germany', to: 'France', units: { armour: 1 } }, { n: 2, from: 'Germany', to: 'France', units: { bomber: 1 } }];
  // without the engine's word (an engine that does not say) every place the moves went to with the other side there counts, as before
  assert.deepEqual(plannedAt(made, board, 'Germans'), ['France', 'United Kingdom']);
  // the engine's word: a raid shows as 'raid', or as the air battle before it, 'raidAir'
  const planned = [{ at: 'France', type: 'normal' }, { at: 'France', type: 'raidAir' }, { at: 'United Kingdom', type: 'raidAir' }];
  assert.deepEqual(plannedAt(made, board, 'Germans', () => false, planned), ['France']);
  assert.deepEqual(raidsAt(planned), ['France', 'United Kingdom']);
  assert.deepEqual(raidsAt([{ at: 'United Kingdom', type: 'raid' }, { at: 'United Kingdom', type: 'raidAir' }]), ['United Kingdom']);
  assert.deepEqual(raidsAt(undefined), []);
  // a place the engine does not list at all still counts: only a place it lists as a raid alone is left out
  assert.deepEqual(plannedAt(made, board, 'Germans', () => false, []), ['France', 'United Kingdom']);
});

// ---------------------------------------------------------------- a landing across the sea, in one go
import { landingLines, landingWays } from '../public/play/logic.mjs';

// Italy's units in Northern Italy, and a landing as the engine offers one: where they board, where they land from, who fits.
const shoreStack = [{ key: 'infantry', type: 'infantry', ours: 'infantry', count: 2 }, { key: 'artillery', type: 'artillery', ours: 'artillery', count: 2 }, { key: 'bomber', type: 'bomber', ours: 'bomber', count: 1 }];
const over = (to, sea, more = {}) => ({ to, load: '95 Sea Zone', sea, via: [], steps: sea === '95 Sea Zone' ? 0 : 1, fight: false, battle: true, takes: [], fits: { artillery: 1, infantry: 1 }, ships: ['s1'], ...more });
const shoreOf = (ways, more = {}) => ({ group: null, parts: {}, battle: true, takes: [], load: false, unload: true, landing: ways, ...more });

test('the lines a landing across the sea takes: loose land units on a shore and units aboard at sea, never ships or planes', () => {
  assert.deepEqual(landingLines(shoreStack).map((l) => l.key), ['infantry', 'artillery']);
  assert.deepEqual(landingLines(lines()).map((l) => l.key), ['aboard:t1:infantry', 'aboard:t1:armour']);
  assert.deepEqual(landingLines([]), []);
});

test('the engine\'s landings are kept by shore, one way for each sea to land from, the best first: no sea battle on the way, then the most aboard, then the shortest sail', () => {
  const ways = landingWays([
    over('Tunisia', '94 Sea Zone', { load: '97 Sea Zone', steps: 2, via: ['95 Sea Zone'] }),
    over('Tunisia', '94 Sea Zone'),
    over('Algeria', '94 Sea Zone', { fight: true }),
    over('Algeria', '92 Sea Zone', { steps: 2, via: ['94 Sea Zone'] }),
    over('Malta', '96 Sea Zone', { fits: { infantry: 1 } }),
    over('Malta', '96 Sea Zone', { load: '97 Sea Zone' }),
  ]);
  assert.deepEqual([...ways.keys()], ['Tunisia', 'Algeria', 'Malta']);
  assert.deepEqual(ways.get('Tunisia').map((w) => [w.load, w.sea, w.steps]), [['95 Sea Zone', '94 Sea Zone', 1]], 'one way for a sea: the shorter sail');
  assert.deepEqual(ways.get('Algeria').map((w) => w.sea), ['92 Sea Zone', '94 Sea Zone'], 'the way with no sea battle comes first, though it is longer');
  assert.deepEqual(ways.get('Malta').map((w) => w.load), ['97 Sea Zone'], 'the way that takes more of them');
  assert.equal(landingWays(undefined).size, 0);
});

test('a landing takes as many as fit aboard by the way chosen, and one order makes all of it', () => {
  const far = over('Tunisia', '92 Sea Zone', { load: '97 Sea Zone', steps: 2, via: ['95 Sea Zone', '94 Sea Zone'], fits: { infantry: 2 } });
  const spot = shoreOf([over('Tunisia', '94 Sea Zone'), far]), counts = { infantry: 2, artillery: 1, bomber: 1 };
  assert.deepEqual(goingTo(spot, shoreStack, counts), { infantry: 1, artillery: 1 }, 'the best way: one of each fits, and the bomber is no part of it');
  assert.deepEqual(ordersFor(spot, 'Northern Italy', shoreStack, counts),
    [{ from: 'Northern Italy', to: 'Tunisia', units: { infantry: 1, artillery: 1 }, landing: { load: '95 Sea Zone', sea: '94 Sea Zone' } }]);
  // the other sea, when the person chooses it
  assert.deepEqual(goingTo(spot, shoreStack, counts, far), { infantry: 2 });
  assert.deepEqual(ordersFor(spot, 'Northern Italy', shoreStack, counts, far),
    [{ from: 'Northern Italy', to: 'Tunisia', units: { infantry: 2 }, landing: { load: '97 Sea Zone', sea: '92 Sea Zone', via: ['95 Sea Zone', '94 Sea Zone'] } }]);
  // aboard already: named by id, and nobody boards
  const norway = shoreOf([{ to: 'Norway', sea: '113 Sea Zone', via: [], steps: 1, fight: false, battle: false, takes: [], ships: ['t1'] }], { battle: false });
  const aboard = { 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1, cruiser: 1 };
  assert.deepEqual(goingTo(norway, lines(), aboard), { 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1 });
  assert.deepEqual(ordersFor(norway, '114 Sea Zone', lines(), aboard), [{ from: '114 Sea Zone', to: 'Norway', ids: ['i1', 'a1'], landing: { sea: '113 Sea Zone' } }]);
  assert.deepEqual(ordersFor(spot, 'Northern Italy', shoreStack, { bomber: 1 }), [], 'nobody to land is no order');
  // a place that can be walked to as well is walked to: the plain move is the one made
  const both = { ...spot, parts: { infantry: dropTo('Tunisia', { battle: true }) } };
  assert.deepEqual(ordersFor(both, 'Northern Italy', shoreStack, { infantry: 2 }), [{ from: 'Northern Italy', to: 'Tunisia', units: { infantry: 2 } }]);
});

test('the box for a landing: its orders in words, the seas to land from when there is a choice, and the sea battle that comes first', () => {
  const place = (name) => name.replace(/^(\d+) Sea Zone$/, 'Sea Zone $1');
  const fought = over('Tunisia', '92 Sea Zone', { steps: 2, via: ['94 Sea Zone'], fight: true });
  const spot = shoreOf([over('Tunisia', '94 Sea Zone'), fought]);
  const ask = (more = {}) => dropView({ spot, there: 'Tunisia', attack: true, lines: shoreStack, counts: { infantry: 2, artillery: 1, bomber: 1 }, keys: ['infantry', 'artillery'], name: dropName, word: dropWord, defenders: { infantry: 1 }, place, ...more });
  const view = ask();
  assert.deepEqual([view.kind, view.title, view.against, view.order], ['attack', 'Attack Tunisia from the sea', 'Against 1 infantry', 'Attack Tunisia from the sea with 1 infantry and 1 artillery']);
  assert.deepEqual(view.rows.map((r) => [r.key, r.n, r.max]), [['infantry', 1, 1], ['artillery', 1, 1]], 'no more than fit aboard');
  assert.deepEqual(view.steps, ['Load onto 1 transport in Sea Zone 95', 'Sail to Sea Zone 94', 'Land in Tunisia']);
  assert.deepEqual(view.ways, { on: '94 Sea Zone', list: [{ key: '94 Sea Zone', name: 'Sea Zone 94' }, { key: '92 Sea Zone', name: 'Sea Zone 92' }] });
  assert.equal(view.warn, '');
  assert.equal(view.note, 'Staying: 1 Infantry, 1 Strategic Bomber (the ships have no more room, or these cannot make a landing).');
  // the other sea chosen: a sea battle comes first there
  const other = ask({ way: fought });
  assert.deepEqual(other.steps, ['Load onto 1 transport in Sea Zone 95', 'Sail to Sea Zone 92', 'Land in Tunisia']);
  assert.equal(other.ways.on, '92 Sea Zone');
  assert.equal(other.warn, 'The sea battle in Sea Zone 92 comes first: they land only if you win it.');
  // one way only: no choice to show; boarding and landing from the same sea: nobody sails
  const near = dropView({ spot: shoreOf([over('Sardinia', '95 Sea Zone', { battle: false })], { battle: false }), there: 'Sardinia', attack: false, lines: shoreStack, counts: { infantry: 1 }, keys: ['infantry'], name: dropName, word: dropWord, place });
  assert.deepEqual([near.kind, near.title, near.order, near.ways], ['move', 'Land in Sardinia', 'Land 1 infantry in Sardinia', null]);
  assert.deepEqual(near.steps, ['Load onto 1 transport in Sea Zone 95', 'Land in Sardinia']);
  // aboard already: the ships are named in the sailing
  const norway = shoreOf([{ to: 'Norway', sea: '113 Sea Zone', via: [], steps: 1, fight: false, battle: false, takes: ['Norway'], ships: ['t1'] }], { battle: false, takes: ['Norway'] });
  const from = dropView({ spot: norway, there: 'Norway', attack: true, lines: lines(), counts: { 'aboard:t1:infantry': 1, 'aboard:t1:armour': 1 }, keys: ['aboard:t1:infantry', 'aboard:t1:armour'], name: dropName, word: dropWord, defenders: {}, place });
  assert.deepEqual([from.title, from.order], ['Land in Norway and take it', 'Land in Norway and take it with 1 infantry and 1 tank']);
  assert.deepEqual(from.steps, ['Sail 1 transport to Sea Zone 113', 'Land in Norway']);
  // a plain move has neither steps nor ways
  const plain = dropView({ spot: { group: null, parts: { infantry: dropTo('France') }, battle: false, takes: [], load: false, unload: false }, there: 'France', attack: false, lines: shoreStack, counts: { infantry: 1 }, keys: ['infantry'], name: dropName, word: dropWord });
  assert.deepEqual([plain.steps, plain.ways, plain.warn], [null, null, '']);
});

test('the legs of a landing are told as one move, to be taken back together, the newest first', () => {
  const isSea = (name) => / Sea Zone$/.test(name), place = (n) => n;
  const made = [
    { n: 0, from: 'Southern Italy', to: 'Northern Italy', units: { infantry: 1 }, canUndo: true },
    { n: 1, from: 'Northern Italy', to: '95 Sea Zone', units: { infantry: 1, artillery: 1 }, canUndo: false },
    { n: 2, from: '95 Sea Zone', to: '94 Sea Zone', units: { transport: 1, infantry: 1, artillery: 1 }, canUndo: false },
    { n: 3, from: '94 Sea Zone', to: 'Tunisia', units: { infantry: 1, artillery: 1 }, canUndo: true },
    { n: 4, from: 'Northern Italy', to: '95 Sea Zone', units: { infantry: 1 }, canUndo: false },
    { n: 5, from: '95 Sea Zone', to: 'Sardinia', units: { infantry: 1 }, canUndo: true },
    { n: 6, from: '97 Sea Zone', to: '96 Sea Zone', units: { transport: 1, infantry: 2 }, canUndo: false },
    { n: 7, from: '96 Sea Zone', to: 'Malta', units: { infantry: 2 }, canUndo: true },
    { n: 8, from: 'Northern Italy', to: '97 Sea Zone', units: { artillery: 1 }, canUndo: true },
  ];
  assert.deepEqual(madeWords(made, dropName, place, isSea), [
    { n: 0, text: '1 Infantry: Southern Italy to Northern Italy', canUndo: true },
    { n: 3, text: '1 Infantry, 1 Artillery: Northern Italy to Tunisia by sea, landed from 94 Sea Zone', canUndo: true, legs: [3, 2, 1] },
    { n: 5, text: '1 Infantry: Northern Italy to Sardinia by sea, landed from 95 Sea Zone', canUndo: true, legs: [5, 4] },
    { n: 7, text: '2 Infantry: 97 Sea Zone to Malta by sea, landed from 96 Sea Zone', canUndo: true, legs: [7, 6] },
    { n: 8, text: '1 Artillery: Northern Italy to 97 Sea Zone', canUndo: true },
  ]);
  // no landing's legs: others came ashore than went aboard; the ship that sailed went elsewhere; the legs are not one after the other
  const apart = [
    { n: 0, from: 'Northern Italy', to: '95 Sea Zone', units: { infantry: 2 }, canUndo: false },
    { n: 1, from: '95 Sea Zone', to: 'Sardinia', units: { infantry: 1 }, canUndo: true },
    { n: 2, from: '97 Sea Zone', to: '96 Sea Zone', units: { transport: 1, infantry: 1 }, canUndo: true },
    { n: 3, from: '94 Sea Zone', to: 'Tunisia', units: { infantry: 1 }, canUndo: true },
  ];
  assert.deepEqual(madeWords(apart, dropName, place, isSea).map((m) => [m.n, m.legs]), [[0, undefined], [1, undefined], [2, undefined], [3, undefined]]);
  // a page that does not say what is sea puts nothing together
  assert.equal(madeWords(made, dropName, place).length, 9);
});

test('planes picked with troops fly to the shore by their own move while the troops cross the sea: the landing is ordered first', () => {
  const spot = shoreOf([over('Tunisia', '94 Sea Zone')], { parts: { bomber: dropTo('Tunisia', { battle: true, via: ['95 Sea Zone'] }) } });
  const counts = { infantry: 1, artillery: 1, bomber: 1 };
  assert.deepEqual(goingTo(spot, shoreStack, counts), { infantry: 1, artillery: 1, bomber: 1 });
  assert.deepEqual(ordersFor(spot, 'Northern Italy', shoreStack, counts), [
    { from: 'Northern Italy', to: 'Tunisia', units: { infantry: 1, artillery: 1 }, landing: { load: '95 Sea Zone', sea: '94 Sea Zone' } },
    { from: 'Northern Italy', to: 'Tunisia', via: ['95 Sea Zone'], units: { bomber: 1 } },
  ]);
  const view = dropView({ spot, there: 'Tunisia', attack: true, lines: shoreStack, counts, keys: ['infantry', 'artillery', 'bomber'], name: dropName, word: dropWord, defenders: { infantry: 1 } });
  assert.equal(view.order, 'Attack Tunisia from the sea with 3 units');
  assert.deepEqual(view.rows.map((r) => [r.key, r.max]), [['infantry', 1], ['artillery', 1], ['bomber', 1]]);
  assert.equal(view.steps.length, 3, 'the landing\'s orders are still told');
  assert.equal(view.note, '');
  // planes alone: no landing in it
  const planes = dropView({ spot, there: 'Tunisia', attack: true, lines: shoreStack, counts: { bomber: 1 }, keys: ['bomber'], name: dropName, word: dropWord, defenders: { infantry: 1 } });
  assert.deepEqual([planes.steps, planes.ways], [null, null]);
  assert.deepEqual(ordersFor(spot, 'Northern Italy', shoreStack, { bomber: 1 }), [{ from: 'Northern Italy', to: 'Tunisia', via: ['95 Sea Zone'], units: { bomber: 1 } }]);
});

// ---------------------------------------------------------------- mechanized infantry blitz beside tanks
import { blitzPair } from '../public/play/logic.mjs';

const blitzStack = [{ key: 'infantry', type: 'infantry', ours: 'infantry', count: 3 }, { key: 'mech_infantry', type: 'mech_infantry', ours: 'mech', count: 2 }, { key: 'armour', type: 'armour', ours: 'tank', count: 2 }];
const blitzName = (t) => ({ infantry: 'Infantry', mech_infantry: 'Mechanized Inf.', armour: 'Tank' })[t];
const blitzWord = (t, n) => ({ infantry: 'infantry', mech_infantry: 'mechanized infantry', armour: n === 1 ? 'tank' : 'tanks' })[t];

test('tanks and mechanized infantry picked among others are asked about as a pair as well, one mechanized infantry beside each tank', () => {
  assert.deepEqual(blitzPair(blitzStack, { infantry: 3, mech_infantry: 2, armour: 1 }), { lines: [blitzStack[1], blitzStack[2]], counts: { mech_infantry: 1, armour: 1 } });
  assert.deepEqual(blitzPair(blitzStack, { infantry: 1, mech_infantry: 1, armour: 2 }).counts, { mech_infantry: 1, armour: 2 });
  // picked alone, with a tank for each: the whole selection is the pair, and is asked about as it is
  assert.equal(blitzPair(blitzStack, { infantry: 0, mech_infantry: 2, armour: 2 }), null);
  // picked alone, more of them than tanks: the pair is asked about with as many as have a tank
  assert.deepEqual(blitzPair(blitzStack, { mech_infantry: 2, armour: 1 }).counts, { mech_infantry: 1, armour: 1 });
  assert.equal(blitzPair(blitzStack, { infantry: 3, mech_infantry: 2, armour: 0 }), null, 'no tank picked');
  assert.equal(blitzPair(blitzStack, { infantry: 3, armour: 2 }), null, 'no mechanized infantry picked');
});

test('where only the pair gets through, mechanized infantry go with the tanks in one order, no more of them than tanks', () => {
  const through = dropTo('Ukraine', { via: ['Bessarabia'], takes: ['Bessarabia', 'Ukraine'] });
  const spot = { group: null, parts: { armour: through }, pair: through, battle: false, takes: ['Bessarabia', 'Ukraine'], load: false, unload: false };
  const counts = { infantry: 3, mech_infantry: 2, armour: 1 };
  assert.deepEqual(goingTo(spot, blitzStack, counts), { mech_infantry: 1, armour: 1 });
  assert.deepEqual(ordersFor(spot, 'Romania', blitzStack, counts), [{ from: 'Romania', to: 'Ukraine', via: ['Bessarabia'], units: { mech_infantry: 1, armour: 1 } }]);
  // two tanks take two
  assert.deepEqual(goingTo(spot, blitzStack, { ...counts, armour: 2 }), { mech_infantry: 2, armour: 2 });
  // no tank going: they do not get through
  assert.deepEqual(goingTo(spot, blitzStack, { ...counts, armour: 0 }), {});
  assert.deepEqual(ordersFor(spot, 'Romania', blitzStack, { ...counts, armour: 0 }), []);
  // tanks alone go by their own move
  assert.deepEqual(ordersFor(spot, 'Romania', blitzStack, { armour: 2 }), [{ from: 'Romania', to: 'Ukraine', via: ['Bessarabia'], units: { armour: 2 } }]);
  // the box: no more mechanized infantry than tanks, and who stays
  const view = dropView({ spot, there: 'Ukraine', attack: true, lines: blitzStack, counts, keys: ['mech_infantry', 'armour'], name: blitzName, word: blitzWord, defenders: {} });
  assert.deepEqual(view.rows.map((r) => [r.key, r.n, r.max]), [['mech_infantry', 1, 1], ['armour', 1, 2]]);
  assert.equal(view.order, 'Take Ukraine with 1 mechanized infantry and 1 tank');
  assert.equal(view.note, 'Staying: 3 Infantry, 1 Mechanized Inf.', 'one full stop, though the name ends in one');
  // where they can get there by themselves, each kind goes by its own move, as before
  const plain = { group: null, parts: { mech_infantry: dropTo('Bulgaria'), armour: dropTo('Bulgaria') }, pair: dropTo('Bulgaria'), battle: false, takes: [], load: false, unload: false };
  assert.deepEqual(goingTo(plain, blitzStack, counts), { mech_infantry: 2, armour: 1 });
  assert.equal(ordersFor(plain, 'Romania', blitzStack, counts).length, 2);
});

// ---------------------------------------------------------------- war and peace
import { atWar, peaceList, alsoWords, peaceWith } from '../public/play/logic.mjs';

const warSide = (p) => ({ Germans: 'axis', Italians: 'axis', Japanese: 'axis', Russians: 'allies', Americans: 'allies', Chinese: 'allies', British: 'allies', UK_Pacific: 'allies', ANZAC: 'allies', French: 'allies' })[p] ?? null;
const warName = (p) => ({ Germans: 'Germany', Italians: 'Italy', Japanese: 'Japan', Russians: 'Soviet Union', Americans: 'United States', Chinese: 'China', British: 'United Kingdom', UK_Pacific: 'United Kingdom', ANZAC: 'ANZAC', French: 'France', Neutral_True: 'the strict neutrals', Mongolians: 'Mongolia' })[p] ?? p;
const warPlayers = ['Germans', 'Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'UK_Pacific', 'Italians', 'ANZAC', 'French'];
const warNow = [['British', 'Germans'], ['French', 'Germans'], ['Germans', 'UK_Pacific'], ['ANZAC', 'Germans']];

test('who is at war is read off the engine\'s pairs, whichever way round they are named', () => {
  assert.equal(atWar(warNow, 'Germans', 'British'), true);
  assert.equal(atWar(warNow, 'UK_Pacific', 'Germans'), true);
  assert.equal(atWar(warNow, 'Germans', 'Russians'), false);
  assert.equal(atWar(undefined, 'Germans', 'British'), false);
});

test('war and peace: each power of the other side the seat is at peace with, with the action that goes to war with it or none; the other actions by themselves', () => {
  const onRussia = { name: 'politicalActionAttachment_Germans_DOW_Russians', cost: 0, changes: [{ a: 'Germans', b: 'Russians', to: 'War' }, { a: 'Italians', b: 'Russians', to: 'War' }] };
  const onNeutrals = { name: 'politicalActionAttachment_Germans_DOW_Neutrals', cost: 0, changes: [{ a: 'Germans', b: 'Neutral_True', to: 'War' }, { a: 'Germans', b: 'Mongolians', to: 'War' }] };
  const list = peaceList({ seat: 'Germans', actions: [onRussia, onNeutrals] }, warNow, warPlayers, warSide, warName);
  assert.deepEqual(list.peace, [{ name: 'Soviet Union', action: onRussia }, { name: 'United States', action: null }, { name: 'China', action: null }]);
  assert.deepEqual(list.others, [onNeutrals]);
  // a power of two players is one line, at peace while either is; at war with everybody, nobody is listed
  const pacific = peaceList({ seat: 'Japanese', actions: [] }, [['Chinese', 'Japanese'], ['British', 'Japanese']], warPlayers, warSide, warName);
  assert.deepEqual(pacific.peace.map((r) => r.name), ['Soviet Union', 'United States', 'United Kingdom', 'ANZAC', 'France']);
  const all = warPlayers.filter((p) => warSide(p) === 'allies').map((p) => [p, 'Germans']);
  assert.deepEqual(peaceList({ seat: 'Germans', actions: [onNeutrals] }, all, warPlayers, warSide, warName), { peace: [], others: [onNeutrals] });
  // who else is drawn in, for the question before it is done
  assert.deepEqual(alsoWords(onRussia, 'Germans', warName), ['Italy will be at war with Soviet Union too.']);
  assert.deepEqual(alsoWords(onNeutrals, 'Germans', warName), []);
});

test('a place of a power the seat is at peace with: units do not go there, and the page can say why', () => {
  const board = { 'Baltic States': { owner: 'Russians' }, France: { owner: 'French' }, Germany: { owner: 'Germans' }, 'Northern Italy': { owner: 'Italians' }, Sweden: { owner: 'Neutral_True' }, '114 Sea Zone': { owner: null } };
  const at = (place) => peaceWith(board, place, 'Germans', warNow, warSide);
  assert.equal(at('Baltic States'), 'Russians');
  assert.equal(at('France'), null, 'at war');
  assert.equal(at('Germany'), null, 'its own');
  assert.equal(at('Northern Italy'), null, 'a friend\'s');
  assert.equal(at('Sweden'), null, 'a neutral is no power: the engine\'s own word stands');
  assert.equal(at('114 Sea Zone'), null);
  assert.equal(at('Atlantis'), null);
});

test('who else an action sets at war is said in one line where they all go to war with the same', () => {
  const neutrals = { name: 'x', changes: [{ a: 'Germans', b: 'Neutral_True', to: 'War' }, { a: 'Italians', b: 'Neutral_True', to: 'War' }, { a: 'Japanese', b: 'Neutral_True', to: 'War' }, { a: 'Neutral_True', b: 'British', to: 'Friendly_Neutral' },
    { a: 'Germans', b: 'Mongolians', to: 'War' }, { a: 'Italians', b: 'Mongolians', to: 'War' }, { a: 'Japanese', b: 'Mongolians', to: 'War' }] };
  assert.deepEqual(alsoWords(neutrals, 'Japanese', warName), ['Germany and Italy will be at war with the strict neutrals and Mongolia too.']);
  // each by itself where they differ
  const mixed = { name: 'y', changes: [{ a: 'Germans', b: 'Russians', to: 'War' }, { a: 'Italians', b: 'Russians', to: 'War' }, { a: 'Italians', b: 'Chinese', to: 'War' }] };
  assert.deepEqual(alsoWords(mixed, 'Japanese', warName), ['Germany will be at war with Soviet Union too.', 'Italy will be at war with Soviet Union and China too.']);
  assert.deepEqual(alsoWords(undefined, 'Japanese', warName), []);
});

// ---------------------------------------------------------------- escorts for a bombing raid
import { escortOnly } from '../public/play/logic.mjs';

const raidStack = [{ key: 'infantry', type: 'infantry', ours: 'infantry', count: 4 }, { key: 'fighter', type: 'fighter', ours: 'fighter', count: 3 }, { key: 'bomber', type: 'bomber', ours: 'bomber', count: 2 }];
const overUk = (more) => dropTo('United Kingdom', { battle: true, ...more });
const ukSpot = () => ({ group: null, parts: { fighter: overUk({ escort: true }), bomber: overUk({ raid: [{ id: 'f1', type: 'factory_major' }, { id: 'a1', type: 'airfield' }] }) }, battle: true, takes: [], load: false, unload: false });

test('fighters fly with a bombing raid as its escort where the engine says they may: after the bombers, and naming no target', () => {
  const spot = ukSpot();
  assert.deepEqual(raidOrders(spot, 'Western Germany', raidStack, { infantry: 4, fighter: 2, bomber: 2 }, 'f1'), [
    { from: 'Western Germany', to: 'United Kingdom', units: { bomber: 2 }, raid: 'f1' },
    { from: 'Western Germany', to: 'United Kingdom', units: { fighter: 2 }, raid: true },
  ]);
  // fighters alone: the escort for a raid another move sends
  assert.deepEqual(raidOrders(spot, 'Western Germany', raidStack, { fighter: 3 }, true), [{ from: 'Western Germany', to: 'United Kingdom', units: { fighter: 3 }, raid: true }]);
  // bombers alone, as before
  assert.deepEqual(raidOrders(spot, 'Western Germany', raidStack, { bomber: 1 }, 'a1'), [{ from: 'Western Germany', to: 'United Kingdom', units: { bomber: 1 }, raid: 'a1' }]);
  // where fighters may not escort (no planes there to meet a raid), they stay out of it
  const quiet = { ...spot, parts: { ...spot.parts, fighter: overUk() } };
  assert.equal(raidOrders(quiet, 'Western Germany', raidStack, { fighter: 2, bomber: 2 }, 'f1').length, 1);
});

test('an escort alone is offered where some of what is picked may escort and nothing picked can bomb', () => {
  const spot = ukSpot();
  assert.equal(escortOnly(spot, raidStack, { fighter: 2 }), true);
  assert.equal(escortOnly(spot, raidStack, { fighter: 2, infantry: 1 }), true, 'the infantry stays behind');
  assert.equal(escortOnly(spot, raidStack, { fighter: 2, bomber: 1 }), false, 'with bombers it is their raid');
  assert.equal(escortOnly(spot, raidStack, { infantry: 2 }), false);
  assert.equal(escortOnly({ ...spot, parts: { fighter: overUk() } }, raidStack, { fighter: 2 }), false);
});

test('the box for a raid with escorts, and for an escort alone, says who bombs and who escorts', () => {
  const spot = ukSpot(), name = (t) => ({ infantry: 'Infantry', fighter: 'Fighter', bomber: 'Strategic Bomber' })[t];
  const word = (t, n) => ({ infantry: 'infantry', fighter: n === 1 ? 'fighter' : 'fighters', bomber: n === 1 ? 'strategic bomber' : 'strategic bombers' })[t];
  const both = dropView({ spot, there: 'United Kingdom', attack: true, lines: raidStack, counts: { infantry: 4, fighter: 2, bomber: 2 }, keys: ['fighter', 'bomber'], name, word, defenders: { infantry: 5 }, raid: true });
  assert.deepEqual([both.kind, both.title, both.against, both.order], ['attack', 'Bomb United Kingdom', '', 'Bomb United Kingdom with 2 strategic bombers, 2 fighters as escorts']);
  assert.deepEqual(both.rows.map((r) => [r.key, r.n]), [['fighter', 2], ['bomber', 2]]);
  assert.equal(both.note, 'Staying: 4 Infantry.');
  const one = dropView({ spot, there: 'United Kingdom', attack: true, lines: raidStack, counts: { fighter: 1, bomber: 1 }, keys: ['fighter', 'bomber'], name, word, raid: true });
  assert.equal(one.order, 'Bomb United Kingdom with 1 strategic bomber, 1 fighter as escort');
  const alone = dropView({ spot, there: 'United Kingdom', attack: true, lines: raidStack, counts: { fighter: 3 }, keys: ['fighter'], name, word, defenders: { infantry: 5 }, raid: true });
  assert.deepEqual([alone.kind, alone.title, alone.against, alone.order], ['attack', 'Escort the raid on United Kingdom', '', 'Escort the raid on United Kingdom with 3 fighters']);
  // no raid: they attack, as before
  const fight = dropView({ spot, there: 'United Kingdom', attack: true, lines: raidStack, counts: { fighter: 3 }, keys: ['fighter'], name, word, defenders: { infantry: 5 } });
  assert.deepEqual([fight.title, fight.order], ['Attack United Kingdom', 'Attack United Kingdom with 3 fighters']);
});

test('what a question\'s own panel starts from is known from the question alone, the moment it comes', () => {
  // found on the test copy, 31 Dec: a placing question that came while the page was still catching up with the record
  // had no picks to draw its panel from; the panel failed, and the page offered "Give the plain answer" in its place
  const place = { id: 7, kind: 'place', seat: 'Germans', toPlace: { infantry: 6, bomber: 3 }, made: [] };
  // a placing begins with a kind picked: the first still to place, in the page's order of kinds
  assert.deepEqual(startPicks(place), { placing: { type: 'infantry' } });
  assert.deepEqual(startPicks({ ...place, toPlace: { bomber: 3, infantry: 0 } }), { placing: { type: 'bomber' } });
  assert.deepEqual(startPicks({ ...place, toPlace: {} }), { placing: { type: null } });
  // losses: the engine's own suggestion, by kind; a ship it would only damage is named as taking the hit
  const losses = { id: 8, kind: 'losses', seat: 'Germans', hits: 2, from: [{ id: 'a', type: 'infantry' }, { id: 'b', type: 'infantry' }, { id: 'c', type: 'armour' }], suggested: ['a', 'b'] };
  assert.deepEqual(startPicks(losses), { losing: { killed: { infantry: 2, armour: 0 }, hit: [] } });
  const atSea = { id: 9, kind: 'losses', seat: 'Germans', hits: 1, from: [{ id: 's', type: 'battleship' }, { id: 't', type: 'destroyer' }], suggested: [], suggestedDamaged: ['s'] };
  assert.deepEqual(startPicks(atSea), { losing: { killed: {}, hit: ['s'] } });
  // nothing to start from for the others, and none for no question
  assert.deepEqual(startPicks({ id: 10, kind: 'move', phase: 'combat', made: [] }), {});
  assert.deepEqual(startPicks(null), {});
});

// ---- placing: the original's box at the place (js/placing.js), on this engine's answers. A spot is a place the engine
// offers for everything still to place: the kinds of it the place takes, how many of each, and its room for them together.
const berlin = { at: 'Germany', max: 10, kinds: { infantry: 10, fighter: 3, bomber: 3 } };
const balticSea = { at: '113 Sea Zone', max: 3, kinds: { submarine: 2, transport: 1 } };
const rowsIn = (rows) => rows.map((r) => `${r.type} ${r.n} of ${r.max} (${r.have})`);
const placeWord = (type, n) => ({ infantry: 'infantry', fighter: n === 1 ? 'fighter' : 'fighters', bomber: n === 1 ? 'strategic bomber' : 'strategic bombers', submarine: n === 1 ? 'submarine' : 'submarines' })[type] ?? type;

test('placing: the box lists the kinds the place takes; the kind put there gets all there is room for, the others none', () => {
  // found on the test copy, 31 Dec: with more picked than Germany had room for, the page chose which went (infantry
  // and fighters; no bomber). Now the kind put on the place goes, and the person adds the rest.
  assert.deepEqual(rowsIn(putRows(berlin, putWant('bomber'))), ['infantry 0 of 7 (10)', 'fighter 0 of 3 (3)', 'bomber 3 of 3 (3)']);
  assert.deepEqual(rowsIn(putRows(berlin, putWant('infantry'))), ['infantry 10 of 10 (10)', 'fighter 0 of 0 (3)', 'bomber 0 of 0 (3)']);
  assert.deepEqual(rowsIn(putRows(balticSea, putWant('submarine'))), ['submarine 2 of 2 (2)', 'transport 0 of 1 (1)']);
  assert.deepEqual(putRows(null, putWant('infantry')), []);
});

test('placing: a row set by hand stays within the room left beside the others, and takes nothing from them', () => {
  let want = putSet(putRows(berlin, putWant('bomber')), 'fighter', 3);
  assert.deepEqual(rowsIn(putRows(berlin, want)), ['infantry 0 of 4 (10)', 'fighter 3 of 3 (3)', 'bomber 3 of 3 (3)']);
  want = putSet(putRows(berlin, want), 'infantry', 9); // nine asked for, room for four
  assert.deepEqual(rowsIn(putRows(berlin, want)), ['infantry 4 of 4 (10)', 'fighter 3 of 3 (3)', 'bomber 3 of 3 (3)']);
  want = putSet(putRows(berlin, want), 'bomber', 1);
  assert.deepEqual(rowsIn(putRows(berlin, want)), ['infantry 4 of 6 (10)', 'fighter 3 of 3 (3)', 'bomber 1 of 3 (3)']);
  want = putSet(putRows(berlin, want), 'fighter', -2);
  assert.deepEqual(rowsIn(putRows(berlin, want)), ['infantry 4 of 9 (10)', 'fighter 0 of 3 (3)', 'bomber 1 of 3 (3)']);
  // a box with one row never goes below one: there would be nothing to order
  const one = { at: 'Germany', max: 6, kinds: { infantry: 6 } };
  assert.deepEqual(rowsIn(putRows(one, putSet(putRows(one, putWant('infantry')), 'infantry', 0))), ['infantry 1 of 6 (6)']);
});

test('placing: "All" takes everything there is room for, the first kinds first', () => {
  assert.deepEqual(rowsIn(putRows(berlin, putAll(berlin))), ['infantry 10 of 10 (10)', 'fighter 0 of 0 (3)', 'bomber 0 of 0 (3)']);
  assert.deepEqual(rowsIn(putRows(balticSea, putAll(balticSea))), ['submarine 2 of 2 (2)', 'transport 1 of 1 (1)']);
});

test('placing: the words on the button, and the order they send', () => {
  const two = putRows(berlin, { bomber: 3, fighter: 3 }), three = putRows(berlin, { bomber: 3, fighter: 3, infantry: 4 });
  assert.equal(putWords(two, 'Germany', placeWord), 'Place 3 fighters and 3 strategic bombers in Germany');
  assert.equal(putWords(three, 'Germany', placeWord), 'Place 10 units in Germany');
  assert.equal(putWords(putRows(berlin, { bomber: 1 }), 'Germany', placeWord), 'Place 1 strategic bomber in Germany');
  assert.equal(putWords(putRows(berlin, {}), 'Germany', placeWord), '', 'nothing chosen: no order to give');
  assert.deepEqual(putAnswer(berlin, three), { at: 'Germany', units: { infantry: 4, fighter: 3, bomber: 3 } });
  assert.deepEqual(putAnswer(berlin, two), { at: 'Germany', units: { fighter: 3, bomber: 3 } });
  assert.equal(putAnswer(berlin, putRows(berlin, {})), null);
});

test('placing: the note says what the place can take when not everything that could go there fits', () => {
  assert.equal(putNote(berlin, 'Germany'), 'Germany can take 10 this turn.');
  assert.equal(putNote({ at: 'Germany', max: 1, kinds: { infantry: 4 } }, 'Germany'), 'Germany can take 1 this turn.');
  assert.equal(putNote({ at: 'Japan', max: 8, kinds: { infantry: 6, fighter: 2 } }, 'Japan'), '');
});

test('placing: where a kind can go', () => {
  const places = [berlin, balticSea, { at: 'Western Germany', max: 6, kinds: { infantry: 6 } }];
  assert.deepEqual(spotsFor(places, 'infantry').map((x) => x.at), ['Germany', 'Western Germany']);
  assert.deepEqual(spotsFor(places, 'submarine').map((x) => x.at), ['113 Sea Zone']);
  assert.deepEqual(spotsFor(places, 'battleship'), []);
  assert.deepEqual(spotsFor(null, 'infantry'), []);
  // the kinds still to place, in the page's order of kinds; one with none left is not listed
  assert.deepEqual(kindsToPlace({ bomber: 3, infantry: 6, fighter: 0, factory_minor: 1 }), ['infantry', 'bomber', 'factory_minor']);
  assert.deepEqual(kindsToPlace({}), []);
});

test('placing: one unit with nothing to choose just goes, as on the original', () => {
  assert.equal(putsAtOnce(putRows({ at: 'Germany', max: 1, kinds: { factory_minor: 1 } }, putWant('factory_minor'))), true);
  assert.equal(putsAtOnce(putRows(berlin, putWant('bomber'))), false, 'other kinds could go with it');
  assert.equal(putsAtOnce(putRows({ at: 'Germany', max: 5, kinds: { infantry: 2 } }, putWant('infantry'))), false, 'how many is a choice');
});

test('placing: what has been placed this turn is marked on the map: "+N new" under the stack, by our kinds', () => {
  const made = [{ n: 0, at: 'Germany', units: { bomber: 3, fighter: 3, infantry: 4 }, canUndo: true }, { n: 1, at: 'Western Germany', units: { infantry: 6 }, canUndo: true },
    { n: 2, at: 'Germany', units: { infantry: 1 }, canUndo: true }, { n: 3, at: 'Romania', units: { factory_minor: 1 }, canUndo: true }];
  const zone = (name) => ({ Germany: 'germany', 'Western Germany': 'western-germany', Romania: 'romania' })[name] ?? null;
  const marks = placedMarks(made, { zone, unit: (type) => ({ bomber: 'bomber', fighter: 'fighter', infantry: 'infantry' })[type] ?? null, name: (type) => (type === 'factory_minor' ? 'Minor factory' : type), owner: 'germany' });
  assert.deepEqual(marks, {
    germany: { level: 'new', label: '+11 new', types: { bomber: 3, fighter: 3, infantry: 5 }, owner: 'germany' },
    'western-germany': { level: 'new', label: '+6 new', types: { infantry: 6 }, owner: 'germany' },
    romania: { level: 'new', label: 'New minor factory', types: {}, owner: 'germany' },
  });
  assert.deepEqual(placedMarks([], { zone, unit: () => null, name: (t) => t, owner: 'germany' }), {});
  assert.deepEqual(placedMarks([{ n: 0, at: 'Narnia', units: { infantry: 1 } }], { zone, unit: () => 'infantry', name: (t) => t, owner: 'germany' }), {}, 'a place the map does not have is left out');
});

// ---- buying: the original's panel (js/game.js, purchasePanel and capacityNote) on the engine's own numbers
const shop = { id: 3, kind: 'purchase', seat: 'Germans', pus: 300, room: 10, inHand: {}, options: [
  { unit: 'infantry', cost: 3, attack: 1, defence: 2, move: 1 }, { unit: 'bomber', cost: 12, attack: 4, defence: 1, move: 6 }, { unit: 'battleship', cost: 20, attack: 4, defence: 4, move: 2, hits: 2 },
  { unit: 'factory_minor', cost: 12, build: true }, { unit: 'factory_upgrade', cost: 20, build: true }] };

test('buying: a unit on offer says what it costs and does, in the original\'s few words', () => {
  assert.equal(optionStats(shop.options[0]), '3 PUs · A1 D2 M1');
  assert.equal(optionStats(shop.options[2]), '20 PUs · A4 D4 M2 · 2 hits');
  assert.equal(optionStats(shop.options[3]), '12 PUs', 'a thing that is built has no numbers');
  assert.equal(optionStats({ unit: 'infantry', cost: 3 }), '3 PUs', 'an engine that tells no numbers: the cost alone');
});

test('buying: how many units the factories can place this turn, and a warning when more is bought', () => {
  // found on the test copy, 31 Dec: 16 units bought for a factory with room for 10, and nothing said so
  assert.deepEqual(roomNote(shop, {}), { over: false, text: 'Your factories can place 10 units this turn.' });
  assert.deepEqual(roomNote(shop, { infantry: 10 }), { over: false, text: 'Your factories can place 10 units this turn.' });
  assert.deepEqual(roomNote(shop, { infantry: 10, bomber: 3 }), { over: true, text: 'That\'s 13 units, but your factories can place only 10 this turn. The rest wait for a later turn.' });
  assert.equal(roomNote({ ...shop, room: 1 }, {}).text, 'Your factories can place 1 unit this turn.');
  // a thing that is built takes none of the room; what it means for placing is said
  assert.deepEqual(roomNote(shop, { infantry: 10, factory_minor: 1 }), { over: false, text: 'Your factories can place 10 units this turn. A new factory can place units from your next turn.' });
  assert.equal(roomNote(shop, { factory_upgrade: 1 }).text, 'Your factories can place 10 units this turn. An upgraded factory places no more this turn than it did before.');
  assert.equal(roomNote(shop, { infantry: 11, factory_minor: 1 }).text, 'That\'s 11 units, but your factories can place only 10 this turn. A new factory can place units from your next turn. The rest wait for a later turn.');
  // what was bought on an earlier turn and still waits needs the room too
  const waiting = { ...shop, inHand: { infantry: 6 } };
  assert.deepEqual(roomNote(waiting, { infantry: 4 }), { over: false, text: 'Your factories can place 10 units this turn. 6 bought earlier are still waiting.' });
  assert.deepEqual(roomNote(waiting, { infantry: 5 }), { over: true, text: 'That\'s 11 units with the 6 bought earlier, but your factories can place only 10 this turn. The rest wait for a later turn.' });
  assert.deepEqual(roomNote(waiting, {}), { over: false, text: 'Your factories can place 10 units this turn. 6 bought earlier are still waiting.' });
  // an engine that names no room, or a game that sets none: nothing is said
  assert.equal(roomNote({ ...shop, room: undefined }, { infantry: 99 }), null);
  assert.equal(roomNote(null, {}), null);
});

test('buying: what is bought and not on the map yet is told in the steps before placing, and only then', () => {
  const state = { hand: { Germans: { bomber: 3, infantry: 10, factory_minor: 1 }, Japanese: { infantry: 2 } } };
  assert.deepEqual(boughtWaiting(state, { kind: 'move', seat: 'Germans', phase: 'combat' }), [['infantry', 10], ['bomber', 3], ['factory_minor', 1]]);
  assert.deepEqual(boughtWaiting(state, { kind: 'battle', seat: 'Germans' }), [['infantry', 10], ['bomber', 3], ['factory_minor', 1]]);
  assert.deepEqual(boughtWaiting(state, { kind: 'move', seat: 'Japanese', phase: 'noncombat' }), [['infantry', 2]]);
  // while buying the panel counts them itself, and while placing it lists them: no second telling
  assert.deepEqual(boughtWaiting(state, { kind: 'purchase', seat: 'Germans' }), []);
  assert.deepEqual(boughtWaiting(state, { kind: 'place', seat: 'Germans' }), []);
  assert.deepEqual(boughtWaiting(state, { kind: 'move', seat: 'Italians', phase: 'combat' }), []);
  assert.deepEqual(boughtWaiting({}, { kind: 'move', seat: 'Germans' }), [], 'an engine that does not say');
  assert.deepEqual(boughtWaiting(state, null), []);
});

// ---- a place looked at: the original's zone card (js/game.js, zoneCard), from the engine's own entry for the territory
const lookAt = (entry, more = {}) => placeView({ entry, name: 'United Kingdom', powerName: (p) => ({ British: 'United Kingdom', Germans: 'Germany', French: 'France', Americans: 'United States' })[p] ?? p,
  thing: (type) => ({ factory_major: 'Major factory', factory_minor: 'Minor factory', airfield: 'Air base', harbour: 'Naval base' })[type] ?? null, ...more });

test('a place looked at: whose it is, what it is worth, what stands there and the damage it bears', () => {
  const uk = { sea: false, owner: 'British', value: 6, units: { British: { aaGun: 3, infantry: 9, factory_major: 1, airfield: 1, harbour: 1 }, French: { infantry: 1 } }, damage: { factory_major: 11, airfield: 6 } };
  assert.deepEqual(lookAt(uk, { city: 'London', capital: 'United Kingdom' }), {
    name: 'United Kingdom', sea: false, owner: 'British', line: 'United Kingdom',
    chips: ['6 PU', 'Victory city: London', 'United Kingdom capital', 'Major factory (11 damage)', 'Air base (6 damage)', 'Naval base'],
    // who is there: every owner's units, the page's order of kinds; factories and bases are told above, not here
    units: [{ owner: 'British', type: 'infantry', n: 9 }, { owner: 'British', type: 'aaGun', n: 3 }, { owner: 'French', type: 'infantry', n: 1 }],
  });
});

test('a place looked at: land that has changed hands says whose it was; a canal says who may use it', () => {
  const taken = lookAt({ sea: false, owner: 'Americans', value: 5, was: 'Germans', units: { Americans: { infantry: 1, factory_minor: 1 } }, damage: { factory_minor: 3 } }, { name: 'Western Germany' });
  assert.deepEqual(taken.chips, ['5 PU', 'Minor factory (3 damage)', 'Originally Germany']);
  const egypt = lookAt({ sea: false, owner: 'British', value: 2, units: {} }, { name: 'Egypt', canals: [{ name: 'Suez Canal', side: 'allies' }] });
  assert.deepEqual(egypt.chips, ['2 PU', 'Suez Canal: open to the Allies']);
  assert.deepEqual(lookAt({ sea: false, owner: 'Germans', value: 2, units: {} }, { canals: [{ name: 'Suez Canal', side: null }] }).chips, ['2 PU', 'Suez Canal: closed']);
  assert.deepEqual(lookAt({ sea: false, owner: 'Germans', value: 2, units: {} }, { canals: [{ name: 'Kiel Canal', side: 'axis' }] }).chips, ['2 PU', 'Kiel Canal: open to the Axis']);
});

test('a place looked at: a sea, land nobody holds, and an engine that tells no worth', () => {
  const sea = lookAt({ sea: true, owner: null, units: { Germans: { submarine: 2, transport: 1 } } }, { name: 'Baltic Sea', line: 'Sea zone 114' });
  assert.deepEqual(sea, { name: 'Baltic Sea', sea: true, owner: null, line: 'Sea zone 114', chips: [], units: [{ owner: 'Germans', type: 'submarine', n: 2 }, { owner: 'Germans', type: 'transport', n: 1 }] });
  // a neutral's land, or land no unit may enter: the page's own word for it stands where the owner would
  const neutral = lookAt({ sea: false, owner: 'Neutral_True', value: 2, units: { Neutral_True: { infantry: 6 } } }, { name: 'Spain', line: 'Strict neutral', owner: null });
  assert.equal(neutral.line, 'Strict neutral');
  assert.deepEqual(neutral.chips, ['2 PU']);
  assert.deepEqual(lookAt({ sea: false, owner: null, units: {} }, { name: 'Sahara Desert', line: 'Impassable', closed: true }).chips, ['No unit can enter']);
  // the image before 31 Dec tells no worth: nothing is made up
  assert.deepEqual(lookAt({ sea: false, owner: 'Germans', units: {} }).chips, []);
  assert.equal(placeView({ entry: null, name: 'Nowhere', powerName: (p) => p, thing: () => null }), null);
});

// ---- "Your turn": the original's notice (js/alert.js, turnNews) reads the turn as { round, turn, order, winner }
test('your turn: the engine\'s step is read as the original\'s turn notice reads a turn', async () => {
  const { turnNews } = await import('../public/js/alert.js');
  const players = ['Germans', 'Russians', 'Japanese', 'Americans'];
  const at = (round, player, more = {}) => ({ step: { round, player, name: 'x', phase: 'move' }, ...more });
  assert.deepEqual(turnOf(at(3, 'Japanese'), players), { round: 3, turn: 2, order: players, winner: null });
  // as the page opens nothing has "just begun": the title says whose turn, and no banner
  const opened = turnNews(null, turnOf(at(3, 'Russians'), players), ['Germans', 'Japanese']);
  assert.deepEqual([opened.yours, opened.banner, opened.sound], [false, false, false]);
  // the turn comes round to one of this person's powers: a banner, and a chime, once
  const mine = turnNews(opened, turnOf(at(3, 'Japanese'), players), ['Germans', 'Japanese']);
  assert.deepEqual([mine.power, mine.yours, mine.banner, mine.sound], ['Japanese', true, true, true]);
  const still = turnNews(mine, turnOf(at(3, 'Japanese'), players), ['Germans', 'Japanese']);
  assert.deepEqual([still.yours, still.banner, still.sound], [true, false, false], 'the same turn, looked at again');
  // the next round's turn of the same power is a new turn
  const next = turnNews(turnNews(still, turnOf(at(3, 'Americans'), players), ['Germans', 'Japanese']), turnOf(at(4, 'Germans'), players), ['Germans', 'Japanese']);
  assert.deepEqual([next.power, next.banner, next.sound], ['Germans', true, true]);
  // a game that is over is nobody's turn; a step that is no power's of the page (the round's end, a neutral's) says nothing
  assert.equal(turnNews(mine, turnOf(at(3, 'Japanese', { over: true }), players), ['Japanese']).yours, false);
  assert.equal(turnOf(at(3, null), players), null);
  assert.equal(turnOf(at(3, 'Pirates'), players), null);
  assert.equal(turnOf(null, players), null);
});

// ---- the top bar: the original's turn strip and phase bar (js/game.js, renderTop), from the engine's step
test('the turn strip: whose turn it is among the nine powers, who has been, and which are this person\'s', () => {
  const rows = [{ power: 'germany', players: ['Germans'] }, { power: 'ussr', players: ['Russians'] }, { power: 'japan', players: ['Japanese'] }, { power: 'uk', players: ['British', 'UK_Pacific'] }];
  const mine = (player) => player === 'Germans' || player === 'UK_Pacific';
  const strip = turnStrip({ round: 14, player: 'Japanese', phase: 'move', name: 'japaneseCombatMove' }, rows, mine);
  assert.equal(strip.round, 14);
  assert.deepEqual(strip.chips, [
    { power: 'germany', on: false, done: true, mine: true }, { power: 'ussr', on: false, done: true, mine: false },
    { power: 'japan', on: true, done: false, mine: false }, { power: 'uk', on: false, done: false, mine: true }]);
  // Britain's two treasuries are one power on the strip
  assert.deepEqual(turnStrip({ round: 14, player: 'UK_Pacific', phase: 'purchase', name: 'ukPacificPurchase' }, rows, mine).chips.map((c) => `${c.power}${c.on ? ' on' : ''}${c.done ? ' done' : ''}`), ['germany done', 'ussr done', 'japan done', 'uk on']);
  // between rounds nobody is on, and everybody has been
  assert.deepEqual(turnStrip({ round: 14, player: null, phase: 'endRound', name: 'endRound' }, rows, mine).chips.map((c) => `${c.on}${c.done}`), ['falsetrue', 'falsetrue', 'falsetrue', 'falsetrue']);
});

test('the phase bar: the five phases, the one being played lit, those before it past', () => {
  const rows = [{ power: 'germany', players: ['Germans'] }];
  const bar = (phase, name) => turnStrip({ round: 3, player: 'Germans', phase, name }, rows, () => true).phases.map((p) => `${p.name}${p.on ? ' ON' : p.past ? ' past' : ''}`);
  assert.deepEqual(bar('purchase', 'germansPurchase'), ['Purchase ON', 'Combat', 'Battles', 'Non-combat', 'Place units']);
  assert.deepEqual(bar('move', 'germansCombatMove'), ['Purchase past', 'Combat ON', 'Battles', 'Non-combat', 'Place units']);
  assert.deepEqual(bar('battle', 'germansBattle'), ['Purchase past', 'Combat past', 'Battles ON', 'Non-combat', 'Place units']);
  assert.deepEqual(bar('move', 'germansNonCombatMove'), ['Purchase past', 'Combat past', 'Battles past', 'Non-combat ON', 'Place units']);
  assert.deepEqual(bar('place', 'germansPlace'), ['Purchase past', 'Combat past', 'Battles past', 'Non-combat past', 'Place units ON']);
  // the steps between them: war and peace comes after the buying; the turn's end after the placing; research before it all
  assert.deepEqual(bar('politics', 'germansPolitics'), ['Purchase past', 'Combat', 'Battles', 'Non-combat', 'Place units']);
  assert.deepEqual(bar('endTurn', 'germansEndTurn'), ['Purchase past', 'Combat past', 'Battles past', 'Non-combat past', 'Place units past']);
  assert.deepEqual(bar('tech', 'germansTech'), ['Purchase', 'Combat', 'Battles', 'Non-combat', 'Place units']);
  assert.deepEqual(bar('placeNoAirCheck', 'britishPlace'), ['Purchase past', 'Combat past', 'Battles past', 'Non-combat past', 'Place units ON'], 'Britain\'s own place step');
  assert.equal(turnStrip(null, rows, () => true), null);
});

// ---- income: what a power collects as its turn ends (the original's "Income" section, js/game.js), from the engine's own reckoning
const told = { // as the Java program tells it at the start of the 1940 game (BoardJson.collect, BoardJson.objectives)
  collect: { Germans: { land: 30, total: 40 }, British: { land: 28, total: 34, atRisk: 6, raided: ['109 Sea Zone'] }, Italians: { land: 10, capital: false, total: 0 }, Japanese: { land: 26, total: 39 } },
  objectives: { Germans: [{ name: 'objectiveAttachment_Germans_1_Trade_with_Russia', value: 5, met: true }, { name: 'objectiveAttachment_Germans_3_Control_Caucasus', value: 5, met: false },
    { name: 'triggerAttachment_Germans_5_Swedish_Iron_Ore', value: 5, met: true }],
  Japanese: [{ name: 'objectiveAttachment_Japanese_1_Trade_With_America', value: 10, met: true }] } };

test('a bonus is named in plain words from the rules file\'s own name for it', () => {
  assert.equal(bonusName('objectiveAttachment_Germans_1_Trade_with_Russia'), 'Trade with Russia');
  assert.equal(bonusName('triggerAttachment_Germans_5_Swedish_Iron_Ore'), 'Swedish Iron Ore');
  assert.equal(bonusName('objectiveAttachment_Germans_2_Control_Novgorod_Or_Volgograd_Or_Russia'), 'Control Novgorod or Volgograd or Russia');
  assert.equal(bonusName('objectiveAttachment_UK_Pacific_2_Kwangtung_And_Malaya'), 'Kwangtung and Malaya', 'a player whose own name has an underscore');
  assert.equal(bonusName('triggerAttachment_Russians_4_Archangel_Lend_Lease_Lane_War_With_Japan'), 'Archangel Lend Lease Lane War with Japan');
  assert.equal(bonusName('objectiveAttachment_Japanese_3_Control_Honolulu_Or_Sydney_Or_Calcutta_Or_Western_United_States'), 'Control Honolulu or Sydney or Calcutta or Western United States');
  assert.equal(bonusName('Some_Other_Name'), 'Some Other Name', 'a name of another shape is shown as it is');
});

test('in a game on our Standard a bonus is told in our Standard\'s own words', () => {
  const ours = (name) => bonusName(name, true);
  assert.equal(ours('objectiveAttachment_Germans_1_Trade_with_Russia'), 'At peace with the Soviet Union, which sends grain and oil');
  assert.equal(ours('objectiveAttachment_UK_Pacific_2_Kwangtung_And_Malaya'), 'At war with Japan: the UK holds Kwangtung and Malaya');
  assert.equal(ours('triggerAttachment_ANZAC_1_Control_Original_And_Malaya'), 'At war with Japan: ANZAC holds all its original land, and an Ally holds Malaya');
  assert.equal(ours('objectiveAttachment_Germans_9_Something_New'), 'Something New', 'one that is not on our list');
  assert.equal(ours('objectiveAttachment_Dutch_1_Something_New'), 'Something New');
  assert.equal(ours('Some_Other_Name'), 'Some Other Name');
  assert.equal(incomeOf(told, 'Japanese', true).bonuses[0].text, 'At peace with the United States: Japan hasn\'t attacked French Indo-China, or declared war on the UK or ANZAC unprovoked');
});

test('our own words for a bonus, by the player and its number', () => {
  assert.equal(ourBonus('British', 1), 'At war in Europe: the UK holds all its original land in its Europe economy');
  assert.equal(ourBonus('UK_Pacific', 2), 'At war with Japan: the UK holds Kwangtung and Malaya');
  assert.equal(ourBonus('Germans', 9), null);
  assert.equal(ourBonus('Dutch', 1), null);
});

test('a place clicked before the engine has said where they can go is kept, not taken for another pick', () => {
  const sel = { zone: 'germany', counts: {} }, known = { asking: false, entries: new Map([['poland', {}]]) }, asking = { asking: true, entries: new Map() };
  assert.equal(clickMeans('poland', sel, known), 'go', 'a place in reach');
  assert.equal(clickMeans('france', sel, known), 'pick', 'a place out of reach: the stack there');
  assert.equal(clickMeans('poland', sel, asking), 'wait', 'the engine has not answered yet');
  assert.equal(clickMeans('poland', { ...sel, aim: { zone: 'poland' } }, asking), 'pick', 'clicked again: the stack there is meant, at once');
  assert.equal(clickMeans('france', { ...sel, aim: { zone: 'poland' } }, asking), 'wait', 'another place instead');
  assert.equal(clickMeans('germany', sel, asking), 'pick', 'the picked stack\'s own place');
  assert.equal(clickMeans('poland', null, null), 'pick');
});

test('the map says which rules a game is played by, and what the host has switched off', () => {
  assert.deepEqual(rulesOf('standard', {}), { name: 'Standard 1940', by: null, blurb: 'The full war from summer 1940: nine powers, bonus objectives, scrambling, neutrals.' });
  assert.equal(rulesOf('standard', { bonuses: false, scramble: false }).by, 'House rules: no national objectives, no scrambling');
  const other = rulesOf('balanced', { bonuses: false });
  assert.equal(other.name, 'Global 1940 Balanced');
  assert.equal(other.by, 'TripleA\'s own rules file', 'its options are not ours to name');
  assert.match(other.blurb, /before/);
});

test('what a power collects: its land, each bonus met or not, and the total the engine reckons', () => {
  assert.deepEqual(incomeOf(told, 'Germans'), { land: 30, total: 40, other: 0, held: true, atRisk: 0, raided: [],
    bonuses: [{ text: 'Trade with Russia', value: 5, met: true }, { text: 'Control Caucasus', value: 5, met: false }, { text: 'Swedish Iron Ore', value: 5, met: true }] });
  // income the list does not explain is told as its own line, never lost
  assert.equal(incomeOf(told, 'Japanese').other, 3);
  // convoys under threat, and a capital in enemy hands
  const british = incomeOf(told, 'British');
  assert.deepEqual([british.atRisk, british.raided, british.bonuses], [6, ['109 Sea Zone'], []]);
  assert.deepEqual([incomeOf(told, 'Italians').held, incomeOf(told, 'Italians').total], [false, 0]);
  // an engine that does not say (an older one, or a player it has nothing for): nothing is made up
  assert.equal(incomeOf({ pus: {} }, 'Germans'), null);
  assert.equal(incomeOf(told, 'Dutch'), null);
  assert.equal(incomeOf(null, 'Germans'), null);
});

test('the last button of a turn says what ending it collects', () => {
  assert.equal(collectWords(incomeOf(told, 'Germans')), 'collect 40 PUs');
  assert.equal(collectWords(incomeOf(told, 'British')), 'collect up to 34 PUs', 'the convoy dice are not thrown yet');
  assert.equal(collectWords(incomeOf(told, 'Italians')), 'no income this turn');
  assert.equal(collectWords({ ...incomeOf(told, 'Germans'), total: 1 }), 'collect 1 PU');
  assert.equal(collectWords(null), '');
});

// ---- which rules a game is played by is said on the map itself, at every width (Par, of the original: "it doesn't
// display which game version you are playing anywhere"); the top bar's copy was hidden on every screen but the widest
test('the rules a game is played by are named on the map, not in a corner of the top bar that most screens hide', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../public/play/play.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../public/play/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../public/play/play.css', import.meta.url), 'utf8');
  assert.match(js, /board\.el\.append\(rulesTag\)/, 'the tag is put on the board, as the original puts its own');
  assert.match(js, /h\('div\.rules-tag'/, 'with the original\'s own look (app.css .rules-tag)');
  assert.doesNotMatch(html, /id="rules"/);
  assert.doesNotMatch(css, /play-rules/);
});

// ---- a phone (measured at 375 px on 1 Jan: the bar was three rows and 150 px, the log took 120 px of a 298 px panel,
// the rules tag's second line sat under the recap card, the region buttons were two rows over the map)
test('at phone width the bar is short, the controls come before the log, and the map is not covered by buttons', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/play/play.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../public/play/play.js', import.meta.url), 'utf8');
  const phone = /@media \(max-width: 860px\) \{([\s\S]*?)\n\}/.exec(css.slice(css.indexOf('---- a phone')))?.[1] ?? '';
  assert.match(phone, /\.play-log \{[^}]*flex: 0 0 76px/, 'the log keeps its head and a line or two');
  assert.match(phone, /\.board \.rules-tag small \{ display: none; \}/, 'the rules tag is one line');
  assert.match(phone, /\.board \.regions \{[^}]*flex-wrap: nowrap/, 'the region buttons are one row');
  assert.match(css, /@media \(max-width: 480px\) \{ \.play-top \.stat small \.wide \{ display: none; \} \}/, 'the victory counts have short names');
  assert.match(js, /h\('span\.wide', 'Axis · '\)/, 'and the page marks the part of a name that a phone leaves out');
});

// ---- the panel is redrawn whole at every change, so the browser must not "anchor" its scroll: in Chrome each press of a
// count's "+" moved the panel 20 px and the next press at the same spot missed (seen on the test copy, 31 Dec)
test('the panel\'s scroll is left where the player put it when the panel is redrawn', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/play/play.css', import.meta.url), 'utf8');
  const rule = /\.play-main\s*\{[^}]*\}/.exec(css)?.[0] ?? '';
  assert.match(rule, /overflow-anchor:\s*none/, 'no scroll anchoring in the panel');
});

// ---- a computer's turn shown on the map is followed by its own battles, and no one else's (seen on the test copy, 31 Dec:
// the Soviet turn's show opened Japan's later attack on the same place)
test('the battles of a turn that has ended are the ones its own players attacked in, each given to one turn only', () => {
  const starts = new Map([['a', { attacker: 'Russians', at: 'Novosibirsk' }], ['b', { attacker: 'Japanese', at: 'Novosibirsk' }], ['c', { attacker: 'Russians', at: 'Vologda' }], ['d', { attacker: 'UK_Pacific', at: 'Malaya' }]]);
  const given = new Set();
  assert.deepEqual(battlesOfTurn(['a', 'b', 'c', 'd'], starts, ['Russians'], given), ['a', 'c'], 'not Japan\'s, though it is fought in the same place');
  assert.deepEqual([...given], ['a', 'c'], 'and they are marked as given');
  assert.deepEqual(battlesOfTurn(['a', 'b', 'c', 'd'], starts, ['Japanese'], given), ['b']);
  assert.deepEqual(battlesOfTurn(['a', 'b', 'c', 'd'], starts, ['British', 'UK_Pacific'], given), ['d'], 'Britain\'s two players are one turn');
  // the same power attacks again a round later: what was given to its earlier turn is not given twice
  starts.set('e', { attacker: 'Russians', at: 'Novosibirsk' });
  assert.deepEqual(battlesOfTurn(['a', 'c', 'e'], starts, ['Russians'], given), ['e']);
  assert.deepEqual(battlesOfTurn(['x'], starts, ['Russians'], given), [], 'a battle the page knows no opening of is nobody\'s');
  assert.deepEqual(battlesOfTurn([], starts, ['Russians'], given), []);
});

// ---- a game that has ended (the original's win screen, js/game.js result and renderSide)
const ended = { // as the Java program tells it once the Allies hold Berlin, Rome and Tokyo (a game on this computer, 31 Dec)
  over: true, winners: ['Russians', 'British', 'UK_Pacific', 'ANZAC', 'Americans', 'Chinese', 'French', 'Dutch'], step: { name: 'gameInitDelegate', player: null, round: 13 } };
const sides = { Germans: 'axis', Japanese: 'axis', Italians: 'axis', Russians: 'allies', British: 'allies', UK_Pacific: 'allies', ANZAC: 'allies', Americans: 'allies', Chinese: 'allies', French: 'allies' };
const powers = { Germans: 'germany', Russians: 'ussr', Japanese: 'japan', Americans: 'usa', Chinese: 'china', British: 'uk', UK_Pacific: 'uk', Italians: 'italy', ANZAC: 'anzac', French: 'france' };
const told4 = (state, mine, lastRound) => resultOf(state, { side: (p) => sides[p] ?? null, power: (p) => powers[p] ?? null, order: ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'], mine, lastRound });

test('a finished game says which side won, in which round, and how this person fared', () => {
  assert.deepEqual(told4(ended, ['Germans', 'Japanese'], 12), { text: 'The Allies win', side: 'allies', round: 12, powers: ['ussr', 'usa', 'china', 'uk', 'anzac', 'france'], mine: 'lost' });
  assert.equal(told4(ended, ['British'], 12).mine, 'won');
  assert.equal(told4(ended, [], 12).mine, null, 'somebody only watching');
  assert.equal(told4(ended, ['Germans', 'Russians'], 12).mine, 'won', 'one who held a seat on the winning side won');
  // the engine's own step has gone on to the next round: without the record, the round is the one before it
  assert.equal(told4(ended, [], undefined).round, 12);
  const axis = told4({ over: true, winners: ['Germans', 'Italians', 'Japanese'], step: { round: 9 } }, ['Japanese'], 8);
  assert.deepEqual([axis.text, axis.side, axis.powers, axis.mine], ['The Axis win', 'axis', ['germany', 'japan', 'italy'], 'won']);
  // nobody won (the game was ended), or the engine names winners this page cannot put on a side
  assert.deepEqual(told4({ over: true, winners: [], step: { round: 5 } }, ['Germans'], 4), { text: 'The game is over', side: null, round: 4, powers: [], mine: null });
  assert.equal(told4({ over: true, winners: ['Dutch'], step: { round: 5 } }, [], 4).text, 'The game is over');
  // a game still being played has no result
  assert.equal(told4({ over: false, winners: [], step: { round: 5 } }, [], 4), null);
  assert.equal(told4(null, [], 4), null);
});

// ---- the menu (the original's, js/game.js toggleMenu): the recap, the invite link, the map's looks, the switches, the way home
test('the menu lists what the original\'s does, with what is switched on marked', () => {
  const skins = [['vintage', 'Vintage'], ['political', 'Political'], ['satellite', 'Satellite']];
  const menu = menuOf({ recap: true, inRoom: true, skins, skin: 'political', sound: false, dice: true, follow: true, showing: false });
  assert.deepEqual(menu, [
    { id: 'recap', label: 'What happened since my last turn' },
    { id: 'invite', label: 'Copy invite link' },
    { rule: true },
    { id: 'skin:vintage', label: 'Vintage map', radio: true, on: false }, { id: 'skin:political', label: 'Political map', radio: true, on: true }, { id: 'skin:satellite', label: 'Satellite map', radio: true, on: false },
    { rule: true },
    { id: 'chime', label: 'Chime when it\'s my turn', on: false }, { id: 'dice', label: 'Throw the dice on screen', on: true }, { id: 'follow', label: 'Show the computers\' turns', on: true },
    { rule: true },
    { id: 'home', label: 'Leave to home screen' }]);
  // nothing to tell again yet, and a page that is not a game's room has no link to give
  const bare = menuOf({ recap: false, inRoom: false, skins, skin: 'vintage', sound: true, dice: false, follow: false });
  assert.deepEqual(bare.slice(0, 2), [{ id: 'skin:vintage', label: 'Vintage map', radio: true, on: true }, { id: 'skin:political', label: 'Political map', radio: true, on: false }], 'no rule stands first');
  assert.deepEqual(bare.filter((x) => x.id && !x.id.startsWith('skin:')).map((x) => `${x.id}:${x.on ?? ''}`), ['chime:true', 'dice:false', 'follow:false', 'home:']);
  assert.ok(!bare.some((x, i) => x.rule && bare[i + 1]?.rule), 'no two rules together');
  // where the browser offers to install the game, the menu has it just above the way home, as the original's has
  assert.ok(!menu.some((x) => x.id === 'install'), 'not offered where the browser has not offered it');
  const can = menuOf({ recap: false, inRoom: true, skins, skin: 'vintage', sound: true, dice: false, follow: false, install: true });
  assert.deepEqual(can.slice(-3), [{ rule: true }, { id: 'install', label: 'Install the game' }, { id: 'home', label: 'Leave to home screen' }]);
});

// ---- seats in the middle of a game (the original's keptCard and waitingCard, js/game.js): the room's seats, as it tells a page
const order9 = ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'];
const room9 = { germany: { name: 'Par', mine: true, online: true, player: 0 }, ussr: null, japan: { name: 'Computer (Hard)', mine: false, online: true, bot: 'hard', for: 'Par', yours: true },
  usa: { name: 'Computer (TripleA Fast)', mine: false, online: true, bot: 't-fast' }, china: { name: 'Computer (Normal)', mine: false, online: true, bot: 'normal', for: 'Bob', yours: false },
  uk: { name: 'Bob', mine: false, online: false, player: 1 }, italy: { name: 'Computer (Hard)', mine: false, online: true, bot: 'hard', for: 'Par', yours: true },
  anzac: { name: 'Bob', mine: false, online: false, player: 1 }, france: { name: 'Ann', mine: false, online: true, player: 2 } };

test('a seat a computer keeps for this person is offered back, all of them together', () => {
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'germany', isHost: false }).kept, ['japan', 'italy']);
  assert.deepEqual(seatNews({ ...room9, japan: null, italy: null }, { order: order9, mover: 'germany', isHost: false }).kept, []);
  assert.deepEqual(seatNews(null, { order: order9, mover: 'germany', isHost: true }), { kept: [], waiting: null }, 'no room: nothing to say');
});

test('the seat whose turn it is: open for anyone to take, and the host may seat a computer', () => {
  const open = { power: 'ussr', state: 'open', name: null, forWhom: null, theirs: [], take: true, give: false, standIn: false };
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'ussr', isHost: false }).waiting, open);
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'ussr', isHost: true }).waiting, { ...open, give: true });
});

test('the seat whose turn it is: its player is away, and the host may let a computer play all their seats', () => {
  const away = { power: 'uk', state: 'away', name: 'Bob', forWhom: null, theirs: ['uk', 'anzac'], take: false, give: false, standIn: false };
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'uk', isHost: false }).waiting, away);
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'uk', isHost: true }).waiting, { ...away, standIn: true });
  // one who is at the page is only waited for
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'france', isHost: true }).waiting, { power: 'france', state: 'here', name: 'Ann', forWhom: null, theirs: ['france'], take: false, give: false, standIn: false });
});

test('the seat whose turn it is: a computer\'s, its own or kept for someone; and nothing is said of one\'s own turn', () => {
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'usa', isHost: true }).waiting, { power: 'usa', state: 'computer', name: 'Computer (TripleA Fast)', forWhom: null, theirs: [], take: false, give: false, standIn: false });
  assert.deepEqual(seatNews(room9, { order: order9, mover: 'china', isHost: true }).waiting, { power: 'china', state: 'keeping', name: 'Computer (Normal)', forWhom: 'Bob', theirs: [], take: false, give: false, standIn: false });
  assert.equal(seatNews(room9, { order: order9, mover: 'japan', isHost: false }).waiting.forWhom, 'you', 'a seat kept for this person');
  assert.equal(seatNews(room9, { order: order9, mover: 'germany', isHost: true }).waiting, null);
  assert.equal(seatNews(room9, { order: order9, mover: null, isHost: true }).waiting, null);
});

test('handing a seat to a computer is asked first, in the original\'s words', () => {
  assert.equal(handOverAsk(['United Kingdom', 'ANZAC'], 'Bob'), 'Let the computer play United Kingdom and ANZAC for Bob?\n\nIt plays this turn at once, and every turn after it until Bob takes over again. Its turns can\'t be undone.');
  assert.equal(handOverAsk(['Soviet Union'], null), 'Let the computer play Soviet Union?\n\nNobody holds this seat. The computer plays this turn at once, and every turn after it. Its turns can\'t be undone.');
});

// ---- going back into the phase before, and the undo key (the original's "Back to Combat" and U / Ctrl+Z, js/game.js)
test('the way back into the phase before says which phase, and what going back does', () => {
  assert.deepEqual(beforeWords('germansCombatMove'), { button: 'Back to the attack moves',
    ask: 'Go back to your attack moves?\n\nThey stand as you left them: only ending them is undone. Nothing has been rolled since, so nothing is lost.', saying: 'Going back to the attack moves…' });
  assert.equal(beforeWords('germansNonCombatMove').button, 'Back to the moves');
  assert.equal(beforeWords('britishAirborneCombatMove').button, 'Back to the attack moves');
  assert.deepEqual(beforeWords('japanesePurchase'), { button: 'Back to buying', ask: 'Go back to buying?\n\nWhat you bought is put back, and you buy again. Nothing has been rolled since, so nothing is lost.', saying: 'Going back to buying…' });
  assert.equal(beforeWords('japanesePolitics').button, 'Back to war and peace');
  assert.match(beforeWords('japanesePolitics').ask, /^Go back to war and peace\?\n\nYou are asked again/);
  // a step that is none of these is not gone back into by name
  assert.equal(beforeWords('germansBattle'), null);
  assert.equal(beforeWords(undefined), null);
});

test('the undo key takes back the last thing done, or else goes back into the phase before', () => {
  const made = [{ n: 1, canUndo: true }, { n: 2, canUndo: true }];
  assert.deepEqual(undoKey({ mine: true, made, before: { step: 'germansPurchase' } }), { undo: made[1] }, 'the newest first');
  assert.deepEqual(undoKey({ mine: true, made: [{ n: 1, canUndo: true }, { n: 2, canUndo: false }], before: null }), null, 'a move a later one depends on is not taken back by the key');
  assert.deepEqual(undoKey({ mine: true, made: [], before: { step: 'germansCombatMove' } }), { before: 'germansCombatMove' }, 'with nothing done in this phase, the phase before');
  assert.equal(undoKey({ mine: true, made: [], before: null }), null);
  assert.equal(undoKey({ mine: false, made, before: { step: 'germansCombatMove' } }), null, 'only on one\'s own question');
  assert.equal(undoKey({ mine: true, made: undefined, before: null }), null);
});

// ---- what stands to be lost, as the phase is now (the original's red cards, plates and line: js/atrisk.js, js/game.js riskCards)
const RISK_NAMES = { infantry: 'Infantry', fighter: 'Fighter', tactical_bomber: 'Tactical Bomber', bomber: 'Bomber', transport: 'Transport', destroyer: 'Destroyer', carrier: 'Carrier' };
const unitN = (kind, n) => `${n} ${RISK_NAMES[kind]}${n > 1 && kind !== 'infantry' ? 's' : ''}`;
const riskBoard = {
  France: { units: { Germans: { infantry: 3, fighter: 2, tactical_bomber: 1 }, Italians: { fighter: 1 } } },
  '110 Sea Zone': { sea: true, units: { Germans: { fighter: 2 } }, aboard: [{ ship: 's1', type: 'transport', owner: 'Germans', holds: [{ id: 'i1', type: 'infantry', owner: 'Germans' }] }] },
  '111 Sea Zone': { sea: true, units: { Germans: { fighter: 2, bomber: 1, destroyer: 1 }, Italians: { carrier: 1 } } },
  '112 Sea Zone': { sea: true, units: { Germans: { transport: 2 }, British: { destroyer: 1 } } },
};
const riskWords = { place: (t) => t, unit: unitN };

test('planes still in the air as the moves without fighting go on stand in a red card, a row for each place', () => {
  const got = standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['110 Sea Zone', 'France'], cannotFight: [] }, riskBoard, riskWords);
  assert.deepEqual(got.cards, [{ kind: 'plane', level: 'risk', title: 'Planes still to land', advice: 'A plane that has not landed when this phase ends is lost.',
    rows: [{ place: '110 Sea Zone', who: '2 Fighters', n: 2 }, { place: 'France', who: '2 Fighters, 1 Tactical Bomber', n: 3 }] }], 'only this power\'s planes, not the infantry, not an ally\'s fighter');
  assert.equal(got.line, '5 planes will be lost if you end this now');
  assert.deepEqual(got.marks, { '110 Sea Zone': { level: 'risk', label: '2 must land', types: { fighter: 2 } }, France: { level: 'risk', label: '3 must land', types: { fighter: 2, tactical_bomber: 1 } } },
    'the map is told which pieces to ring: it draws them when zoomed in');
  assert.deepEqual(got.notes, ['1 Infantry is still aboard a ship in 110 Sea Zone. It stays aboard this turn.'], 'troops still aboard are a thing to know, not a loss');
});

test('over a deck with too little room only some of the planes are lost, and no number is promised', () => {
  const got = standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['111 Sea Zone'] }, riskBoard, riskWords);
  assert.deepEqual(got.cards[0].rows, [{ place: '111 Sea Zone', who: 'Some of 2 Fighters, 1 Bomber', n: 3, some: true }]);
  assert.equal(got.line, 'Planes will be lost if you end this now');
  assert.deepEqual(got.marks, { '111 Sea Zone': { level: 'risk', label: 'planes must land', types: { fighter: 2, bomber: 1 } } });
  assert.equal(standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['France'] }, riskBoard, riskWords).line, '3 planes will be lost if you end this now');
  assert.equal(standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Italians' }, { cannotLand: ['France'] }, riskBoard, riskWords).line, '1 plane will be lost if you end this now');
});

test('while attacks are made, units sent where they cannot fight stand in a red card; planes in the air are as they should be', () => {
  const got = standingRisks({ kind: 'move', phase: 'combat', seat: 'Germans' }, { cannotLand: ['France'], cannotFight: ['112 Sea Zone'] }, riskBoard, riskWords);
  assert.deepEqual(got.cards, [{ kind: 'fight', level: 'lost', title: 'Cannot fight there', advice: 'They cannot fight the enemy there. Send something that can fight with them, or take the move back.',
    rows: [{ place: '112 Sea Zone', who: '2 Transports', n: 2 }] }]);
  assert.equal(got.line, '2 units cannot fight where they are');
  assert.deepEqual(got.marks, { '112 Sea Zone': { level: 'lost', label: '2 cannot fight', types: { transport: 2 } } });
  assert.deepEqual(got.notes, [], 'troops aboard are spoken of once the attacks are over');
});

test('while placing, planes that flew out to meet a new carrier stand in a red card until it is placed', () => {
  const got = standingRisks({ kind: 'place', seat: 'Germans', toPlace: { carrier: 1 } }, { cannotLand: ['110 Sea Zone'] }, riskBoard, riskWords);
  assert.deepEqual(got.cards, [{ kind: 'deck', level: 'lost', title: 'Waiting for a carrier', advice: 'Lost unless you place a new carrier there.', rows: [{ place: '110 Sea Zone', who: '2 Fighters', n: 2 }] }]);
  assert.equal(got.line, '2 planes will be lost if you end this now');
  assert.deepEqual(got.marks, { '110 Sea Zone': { level: 'lost', label: '2 need a carrier', types: { fighter: 2 } } });
  assert.deepEqual(got.notes, []);
});

test('planes that wait at sea for a carrier that was bought are not lost as the moves end, and their card says so', () => {
  const q = { kind: 'move', phase: 'noncombat', seat: 'Germans' };
  const got = standingRisks(q, { cannotLand: ['110 Sea Zone', 'France'], waiting: ['110 Sea Zone'] }, riskBoard, riskWords);
  assert.deepEqual(got.cards, [
    { kind: 'plane', level: 'risk', title: 'Planes still to land', advice: 'A plane that has not landed when this phase ends is lost.', rows: [{ place: 'France', who: '2 Fighters, 1 Tactical Bomber', n: 3 }] },
    { kind: 'deck', level: 'risk', title: 'Waiting for a carrier', advice: 'Safe as this phase ends. Lost at the end of your turn unless you place a new carrier there.', rows: [{ place: '110 Sea Zone', who: '2 Fighters', n: 2 }] }]);
  assert.equal(got.line, '3 planes will be lost if you end this now', 'those that wait are not counted');
  assert.deepEqual(got.marks, { France: { level: 'risk', label: '3 must land', types: { fighter: 2, tactical_bomber: 1 } }, '110 Sea Zone': { level: 'risk', label: '2 need a carrier', types: { fighter: 2 } } });
  const only = standingRisks(q, { cannotLand: ['110 Sea Zone'], waiting: ['110 Sea Zone'] }, riskBoard, riskWords);
  assert.equal(only.line, null, 'nothing is lost by ending the moves');
  assert.deepEqual(only.cards.map((c) => c.kind), ['deck']);
});

test('with nothing at stake, or no word from the engine, nothing stands', () => {
  const none = { cards: [], notes: [], line: null, marks: {} };
  assert.deepEqual(standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: [], cannotFight: [] }, {}, riskWords), none);
  assert.deepEqual(standingRisks({ kind: 'move', phase: 'combat', seat: 'Germans' }, null, riskBoard, riskWords), none);
  assert.deepEqual(standingRisks({ kind: 'purchase', seat: 'Germans' }, { cannotLand: ['France'] }, riskBoard, riskWords), none);
  assert.deepEqual(standingRisks(null, null, null, riskWords), none);
  // a place the engine names where the board shows none of this power's planes is still told, without a count
  const bare = standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['Poland'] }, riskBoard, riskWords);
  assert.deepEqual(bare.cards[0].rows, [{ place: 'Poland', who: 'Planes', n: 0, some: true }]);
  assert.deepEqual(bare.marks, { Poland: { level: 'risk', label: 'planes must land', types: {} } }, 'a mark always names its kinds, even none: the map reads them');
});

test('a loss that was not there a moment ago is said aloud once; planes still to land are not news', () => {
  const q = { kind: 'move', phase: 'combat', seat: 'Germans' };
  const before = standingRisks(q, { cannotFight: [] }, riskBoard, riskWords), now = standingRisks(q, { cannotFight: ['112 Sea Zone'] }, riskBoard, riskWords);
  assert.deepEqual(freshRisks(before, now), ['2 Transports in 112 Sea Zone cannot fight there.']);
  assert.deepEqual(freshRisks(now, now), [], 'told once');
  assert.deepEqual(freshRisks(null, now), [], 'a page just opened shows the card, and says nothing aloud');
  const land = standingRisks({ kind: 'move', phase: 'noncombat', seat: 'Germans' }, { cannotLand: ['France'] }, riskBoard, riskWords);
  assert.deepEqual(freshRisks(before, land), []);
  const deck = standingRisks({ kind: 'place', seat: 'Germans' }, { cannotLand: ['110 Sea Zone'] }, riskBoard, riskWords);
  assert.deepEqual(freshRisks(land, deck), ['2 Fighters in 110 Sea Zone are waiting for a carrier. Lost unless you place a new carrier there.']);
});

// ---- the banner for a lost connection (the original's "Connection lost. Reconnecting…", js/main.js)
test('a lost connection is said in a banner over the map, whatever the panel shows', () => {
  const fine = { lineDown: false, lookFailing: false, gaveUp: false, gone: false };
  assert.equal(connectionWords(fine), null);
  assert.equal(connectionWords({ ...fine, lineDown: true }), 'Connection lost. Reconnecting…');
  assert.equal(connectionWords({ ...fine, lookFailing: true }), 'Connection lost. Reconnecting…');
  assert.equal(connectionWords({ ...fine, lineDown: true, lookFailing: true, gaveUp: true }), 'Connection lost. Reconnecting…', 'the line to the room is opened again for as long as it takes, whatever the looks have given up on');
  assert.equal(connectionWords({ ...fine, lookFailing: true, gaveUp: true }), 'The game cannot be reached. Press Try again in a moment.', 'with no line trying, looks are not tried by themselves for ever');
  assert.equal(connectionWords({ ...fine, lineDown: true, gone: true }), null, 'a game that was deleted is not a lost connection');
});

// ---- chat (the original's, js/game.js renderFeed; the room's lines are { at, name, power, text })
test('the chat is what the room sends: the whole of it on arriving, then a line at a time', () => {
  const all = [{ at: 1, name: 'Anna', power: 'germany', text: 'hello' }];
  assert.deepEqual(takeChat([], { chat: all }), all);
  assert.deepEqual(takeChat(all, { line: { at: 2, name: 'Ben', power: null, text: 'hi' } }), [...all, { at: 2, name: 'Ben', power: null, text: 'hi' }]);
  assert.deepEqual(takeChat(all, { chat: [] }), [], 'a new game begins with an empty chat');
  assert.deepEqual(takeChat(all, {}), all);
  const long = Array.from({ length: 200 }, (_, i) => ({ at: i, name: 'A', power: null, text: String(i) }));
  const more = takeChat(long, { line: { at: 999, name: 'A', power: null, text: 'last' } });
  assert.equal(more.length, 200, 'no more is kept here than the room keeps');
  assert.equal(more.at(-1).text, 'last');
  assert.equal(more[0].text, '1');
});

test('a chat line says who wrote it and which power they play', () => {
  const name = (power) => ({ germany: 'Germany', ussr: 'Soviet Union' }[power] ?? null);
  const lines = chatLines([{ at: 1, name: 'Anna', power: 'germany', text: 'hello' }, { at: 2, name: 'Ben', power: null, text: 'hi' }, { at: 3, name: 'Global Front', power: null, text: 'Anna is back.' }], name);
  assert.deepEqual(lines, [{ key: '1|Anna|hello', who: 'Anna (Germany)', text: 'hello' }, { key: '2|Ben|hi', who: 'Ben', text: 'hi' }, { key: '3|Global Front|Anna is back.', who: 'Global Front', text: 'Anna is back.' }]);
  assert.equal(chatLines(Array.from({ length: 150 }, (_, i) => ({ at: i, name: 'A', power: null, text: 't' })), name).length, 120, 'the last 120, as in the original');
  assert.deepEqual(chatLines(undefined, name), []);
});

test('what is new in the chat is what others wrote since this person last had it open', () => {
  const chat = [{ at: 10, name: 'Anna', text: 'a' }, { at: 20, name: 'Ben', text: 'b' }, { at: 30, name: 'Anna', text: 'c' }, { at: 40, name: 'Ben', text: 'd' }];
  assert.equal(chatUnseen(chat, 0, 'Anna'), 2, 'one\'s own lines are not news');
  assert.equal(chatUnseen(chat, 20, 'Anna'), 1);
  assert.equal(chatUnseen(chat, 40, 'Anna'), 0);
  assert.equal(chatUnseen([], 0, 'Anna'), 0);
  assert.equal(chatLabel(0, 0), 'Chat');
  assert.equal(chatLabel(4, 0), 'Chat (4)');
  assert.equal(chatLabel(4, 2), 'Chat (4) · 2 new');
});

// ---- what each moving phase is for (the original's help, js/drag.js howTo and js/game.js movePanel)
test('a power at war with nobody on the other side is known from the engine\'s own list of wars', () => {
  const players = ['Germans', 'Russians', 'Americans', 'British', 'Italians', 'Japanese'];
  const side = (p) => ({ Germans: 'axis', Italians: 'axis', Japanese: 'axis', Russians: 'allies', Americans: 'allies', British: 'allies' }[p] ?? null);
  const war = [['British', 'Germans'], ['British', 'Italians'], ['Pirates', 'Russians'], ['Germans', 'Neutral_Allies']];
  assert.equal(atPeace('Russians', war, players, side), true, 'the engine\'s "Pirates" are nobody to fight');
  assert.equal(atPeace('Germans', war, players, side), false);
  assert.equal(atPeace('British', war, players, side), false, 'whichever way round the pair is written');
  assert.equal(atPeace('Russians', [...war, ['Germans', 'Russians']], players, side), false);
  assert.equal(atPeace('Russians', undefined, players, side), false, 'with no word of the wars nothing is claimed');
});

test('each moving phase says what it is for and how to do it, by mouse or by finger', () => {
  const mouse = { attack: true, touch: false, peace: false, back: false, power: 'Germany' };
  assert.deepEqual(moveHelp(mouse), { peace: false, text: 'Drag a unit onto an enemy and choose how many go. When all your attacks are set, press "Done attacking".',
    how: 'Or click a unit, then click where it goes. Shift-click picks one more at a time.' });
  assert.deepEqual(moveHelp({ ...mouse, attack: false }), { peace: false, text: 'Move the units that didn\'t fight, and land your planes: drag a unit to where it should go and choose how many.',
    how: 'Or click a unit, then click where it goes. Shift-click picks one more at a time.' });
  assert.equal(moveHelp({ ...mouse, touch: true }).how, 'Or tap a unit, then tap where it goes.');
  assert.equal(moveHelp({ ...mouse, touch: true }).text, moveHelp(mouse).text, 'a finger can drag too');
});

test('a power at peace is told why it has nobody to attack, and where war is declared', () => {
  const calm = { attack: true, touch: false, peace: true, back: true, power: 'Soviet Union' };
  assert.deepEqual(moveHelp(calm), { peace: true, text: 'Soviet Union is at peace with every power on the other side, so there is no enemy to attack. War is declared in the step before this one, once the rules allow it: "Back to war and peace" is below.', how: null }, 'with nobody to attack, how to attack is not explained');
  assert.equal(moveHelp({ ...calm, back: false }).text, 'Soviet Union is at peace with every power on the other side, so there is no enemy to attack. Press "Done attacking" and move your units in the next step.');
  assert.equal(moveHelp({ ...calm, attack: false }).peace, false, 'moving without fighting is the same at peace');
  // the step where war is declared does not offer a choice when it has none
  assert.equal(politicsHead({ peace: [{ name: 'Germany', action: null }], others: [] }), 'You cannot declare war on anybody yet. Go on to the moves.');
  assert.equal(politicsHead({ peace: [{ name: 'Germany', action: null }, { name: 'Japan', action: { name: 'x' } }], others: [] }), 'You may do one of these now, or go on. It cannot be taken back.');
  assert.equal(politicsHead({ peace: [], others: [{ name: 'x' }] }), 'You may do one of these now, or go on. It cannot be taken back.');
  assert.equal(politicsHead({ peace: [], others: [] }), 'There is nothing to declare now. Go on to the moves.');
});

// ---- Japan's strikes at warships (the original's kamikazeNote, js/game.js)
test('a person with warships where Japan may strike them is told how many strikes are left, and where', () => {
  const q = { kind: 'move', phase: 'combat', seat: 'Americans' }, war = [['Americans', 'Japanese']];
  const strikes = { Japanese: { left: 4, zones: ['19 Sea Zone', '6 Sea Zone', '35 Sea Zone'], atBattles: true } };
  const board = { '6 Sea Zone': { sea: true, units: { Americans: { destroyer: 1, transport: 1 } } }, '19 Sea Zone': { sea: true, units: { Americans: { submarine: 2 } } }, '35 Sea Zone': { sea: true, units: { Americans: { carrier: 1 }, British: { cruiser: 1 } } }, '26 Sea Zone': { sea: true, units: { Americans: { battleship: 3 } } } };
  const words = { name: (p) => ({ Japanese: 'Japan' }[p]), place: (t) => t.replace(' Sea Zone', '') };
  assert.equal(strikeWords(q, strikes, war, board, words), 'Japan has 4 kamikaze strikes left. It may use them on your warships in 6 or 35 before the battles, if you attack there or land from there.');
  assert.equal(strikeWords(q, { Japanese: { ...strikes.Japanese, left: 1, atBattles: false } }, war, board, words), 'Japan has 1 kamikaze strike left. It may use it on your warships in 6 or 35 before the battles.');
  assert.equal(strikeWords(q, { Japanese: { ...strikes.Japanese, left: 0 } }, war, board, words), null);
  assert.equal(strikeWords(q, strikes, [], board, words), null, 'not at war with Japan');
  assert.equal(strikeWords({ ...q, seat: 'British' }, strikes, war, { '19 Sea Zone': board['19 Sea Zone'] }, words), null, 'submarines and transports are no targets');
  assert.equal(strikeWords({ ...q, phase: 'noncombat' }, strikes, war, board, words), null);
  assert.equal(strikeWords(q, undefined, war, board, words), null);
});

test('troops sent into a friendly neutral are told that it becomes theirs; planes alone are not', () => {
  const lines = [{ key: 'infantry', type: 'infantry', count: 2 }, { key: 'fighter', type: 'fighter', count: 1 }], entry = { takes: [] };
  const view = (counts, more = {}) => dropView({ spot: { battle: false, takes: [], load: false, unload: false, group: null, parts: { infantry: entry, fighter: entry }, landing: [] }, there: 'Bulgaria', attack: false, lines, counts, keys: ['infantry', 'fighter'],
    name: pieceName, word: (t, n) => `${n > 1 ? 'x' : ''}${t}`, joins: true, ...more }).joins;
  assert.equal(view({ infantry: 1, fighter: 1 }), 'Bulgaria becomes yours as they arrive.');
  assert.equal(view({ infantry: 0, fighter: 1 }), '');
  assert.equal(view({ infantry: 1 }, { joins: false }), '');
});
