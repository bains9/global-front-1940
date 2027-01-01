// The keeper (src/keeper.js) on its own: a store in memory and a stand-in door. The keeping rules themselves are tested
// through the bridge (triplea-bridge.test.mjs), which runs this same code over files; here is what the GameRoom needs of
// it besides: answering for our computer players a little at a time, and waiting without giving up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeeper, doorCall, Refused } from '../src/keeper.js';
import { fakeDoor, b64 } from './fakedoor.mjs';

/** A store as the GameRoom's is: whatever is put is a copy, as if written down. */
export function memoryStore(start = {}) {
  const kept = new Map(Object.entries(start).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    kept,
    get: (k) => (kept.has(k) ? JSON.parse(kept.get(k)) : null),
    put: (k, v) => { kept.set(k, JSON.stringify(v)); },
    del: (k) => { kept.delete(k); },
    add: (k, line) => { kept.set(k, JSON.stringify([...(kept.has(k) ? JSON.parse(kept.get(k)) : []), line])); },
  };
}
/** The stand-in door as the keeper's engine. */
export const engineOn = (door) => ({
  call: (method, p, body, timeout = 30000) => doorCall(door.url, method, p, body, { timeout }),
  health: async () => { try { const r = await fetch(`${door.url}/health`); return r.ok ? await r.json() : null; } catch { return null; } },
  up: async () => {},
  down: async () => { await doorCall(door.url, 'POST', '/stop', {}).catch(() => {}); },
});
const done = () => ({ answer: () => ({ done: true }), refused: [] });

test('with settling left to its caller, a new game leaves our computer player\'s question open', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', ours: done, autoSettle: false });
    const { state } = await keeper.newGame({ seats: { Germans: 'our-hard' } });
    assert.equal(state.question.seat, 'Germans');
    assert.equal(door.answers.length, 0, 'nothing was answered for it');
    assert.equal(keeper.holds('Germans'), true);
    assert.equal(keeper.holds('Russians'), false);
    assert.equal(store.get('kept').answered, 0, 'and the first save is kept');
  } finally { await door.close(); }
});

test('our computer players answer as many questions as they are given room for, and say when more is waiting', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    // the stand-in asks Germany one question after another for ever
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', ours: () => ({ answer: (s) => ({ done: true, n: s.answered }), refused: [] }), autoSettle: false });
    await keeper.newGame({ seats: { Germans: 'our-hard' } });
    const one = await keeper.settle({ most: 1 });
    assert.equal(door.answers.length, 1);
    assert.equal(one.more, true, 'Germany is still asked');
    assert.equal(one.state.question.id, 2);
    const three = await keeper.settle({ most: 3 });
    assert.equal(door.answers.length, 4);
    assert.equal(three.more, true);
    assert.equal(store.get('kept').answered, 4, 'every one of them is in the kept save');
    const none = await keeper.settle({ ms: -1 });
    assert.equal(door.answers.length, 4, 'no time, no answers');
    assert.equal(none.more, true);
  } finally { await door.close(); }
});

test('settling stops by itself at a person\'s question, with nothing more waiting', async () => {
  const door = await fakeDoor(), store = memoryStore();
  const step = { round: 1, name: 'x', player: 'Germans' };
  door.states = [
    { question: { kind: 'purchase', seat: 'Germans', last: null }, step, over: false, log: [], logNext: 0 },
    { question: { kind: 'purchase', seat: 'Russians', last: null }, step: { ...step, player: 'Russians' }, over: false, log: [], logNext: 0 },
  ];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', ours: done, autoSettle: false });
    await keeper.newGame({ seats: { Germans: 'our-hard', Russians: 'person' } });
    const { state, more } = await keeper.settle({ most: 8 });
    assert.equal(door.answers.length, 1);
    assert.equal(state.question.seat, 'Russians');
    assert.equal(more, false);
  } finally { await door.close(); }
});

test('waiting for the engine can give up quietly, or loudly', async () => {
  const door = await fakeDoor(), store = memoryStore();
  door.states = [{ question: null, busy: true, over: false, step: { round: 1, name: 'x', player: 'Russians' }, log: [], logNext: 0 }];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await doorCall(door.url, 'POST', '/start', { xml: 'x', seats: {} });
    const s = await keeper.rest(60, true);
    assert.equal(s.question, null);
    assert.equal(s.busy, true, 'the busy game is handed back as it is');
    await assert.rejects(keeper.rest(60), (e) => e instanceof Refused && e.status === 504);
  } finally { await door.close(); }
});

test('a keeper that starts on a store with an answer no save holds sends it again, once', async () => {
  const door = await fakeDoor();
  const store = memoryStore({
    kept: { save: b64({ answered: 0 }), count: 1, answered: 0, seats: { Germans: 'person' }, game: 'g' },
    pending: { id: 1, answer: { buy: {} }, game: 'g' },
  });
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    keeper.load();
    assert.deepEqual(keeper.kept(), { count: 1, answered: 0, game: 'g' });
    await keeper.carryOn();
    assert.deepEqual(door.answers, [{ id: 1, answer: { buy: {} } }]);
    assert.equal(store.get('pending'), null);
    assert.equal(store.get('kept').answered, 1);
    await keeper.carryOn();
    assert.equal(door.answers.length, 1, 'carrying on again sends nothing');
  } finally { await door.close(); }
});

test('a store that sets nothing aside has its old game replaced by a new one', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    const first = store.get('kept').game;
    await keeper.answer({ id: 1, answer: { buy: {} } });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    assert.notEqual(store.get('kept').game, first);
    assert.equal(store.get('kept').answered, 0);
    assert.deepEqual([...store.kept.keys()].sort(), ['began', 'kept'].filter((k) => store.kept.has(k)).sort(), 'nothing else is left behind');
  } finally { await door.close(); }
});

// ---- from the review of 26 December
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const asks = (seat, kind = 'purchase', last = null) => ({ question: { kind, seat, last }, step: { round: 1, name: `${seat}Step`, player: seat }, over: false, busy: false, log: [], logNext: 0 });

test('a seat of ours whose plain answer is refused again and again is left for a person, however the answering is cut up', async () => {
  const door = await fakeDoor(), store = memoryStore();
  door.states = [asks('Japanese', 'pickUnits'), asks('Japanese', 'pickUnits', 'refused: choose two')];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', ours: () => ({ answer: () => { throw new Error('no plan'); }, refused: [] }), autoSettle: false });
    await keeper.newGame({ seats: { Japanese: 'our-hard', Germans: 'person' } });
    let out = null;
    for (let i = 0; i < 6 && !out?.stuck; i++) out = await keeper.settle({ most: 8 });
    assert.equal(out.stuck, 'Japanese');
    assert.equal(out.more, false);
    assert.ok(door.answers.length <= 13, `a dozen tries, not ${door.answers.length}`);
    assert.ok(store.get('refused').some((l) => /left for a person/.test(l.reason)));
    const n = door.answers.length;
    assert.equal((await keeper.settle({ most: 8 })).stuck, 'Japanese', 'and it stays left');
    assert.equal(door.answers.length, n, 'nothing more is sent for it');
    await keeper.seat({ player: 'Japanese', to: 'our-easy' });
    await keeper.settle({ most: 2 });
    assert.ok(door.answers.length > n, 'a seat given afresh is tried afresh');
  } finally { await door.close(); }
});

test('answering with a time to keep does not wait out what follows the last answer, nor hold up a seat change', async () => {
  const door = await fakeDoor(), store = memoryStore();
  door.states = [asks('Germans'), { question: null, step: { round: 1, name: 'x', player: 'Americans' }, over: false, busy: true, log: [], logNext: 0 }];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', ours: () => ({ answer: () => ({ done: true }), refused: [] }), autoSettle: false });
    await keeper.newGame({ seats: { Germans: 'our-hard', Russians: 'person', Americans: 'hard' } });
    const t0 = Date.now(), settling = keeper.settle({ most: 8, ms: 200 }); // TripleA's computer plays on and on after ours
    await sleep(100);
    const seating = keeper.seat({ player: 'Russians', to: 'our-easy' }).then(() => Date.now() - t0);
    const out = await settling;
    assert.ok(Date.now() - t0 < 1500, `back in its time (${Date.now() - t0} ms)`);
    assert.equal(out.state.question, null, 'with the game as it is: busy');
    assert.equal(out.more, false);
    assert.ok(await seating < 1500, 'and the seat change did not wait for the computer\'s turn');
    assert.equal(door.answers.length, 1);
  } finally { await door.close(); }
});

test('a keeper told not to wait starts and carries on a game whose computer has the turn without sitting it out', async () => {
  const door = await fakeDoor(), store = memoryStore();
  const playing = { question: null, step: { round: 1, name: 'x', player: 'Germans' }, over: false, busy: true, log: [], logNext: 0 };
  door.states = [playing];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false, patient: false, waitMs: 150 });
    let t0 = Date.now();
    const made = await keeper.newGame({ seats: { Germans: 'hard', Russians: 'person' } });
    assert.ok(Date.now() - t0 < 2000, `a new game whose first turn is a computer's (${Date.now() - t0} ms)`);
    assert.equal(made.state.question, null);
    assert.equal(store.get('kept').answered, 0, 'its first save is kept all the same');
    await doorCall(door.url, 'POST', '/stop', {});
    t0 = Date.now();
    const on = await keeper.carryOn();
    assert.ok(Date.now() - t0 < 2000, `and carrying on (${Date.now() - t0} ms)`);
    assert.equal(on.state.busy, true);
    assert.equal(door.starts, 2);
  } finally { await door.close(); }
});

// ---- speed: fewer calls to the program (27 December). On a server each call is a trip from the room to its container.
const playing = (player) => ({ question: null, step: { round: 1, name: 'x', player }, over: false, busy: true, log: [], logNext: 0 });

test('an answer followed at once by a question is kept with one save, made at that question', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    const n = door.calls.length, saves = door.saveCalls;
    const out = await keeper.answer({ id: 1, answer: { buy: {} } });
    assert.equal(out.taken, 'applied');
    assert.equal(out.state.question.id, 2);
    // where the game stands is read before the save: at rest at a question, so the save is of that very question
    assert.deepEqual(door.calls.slice(n), ['/answer', '/state', '/save']);
    assert.equal(store.get('kept').answered, 1);
    assert.equal(store.get('pending'), null);
    await keeper.look({ log: 0 });
    assert.equal(door.saveCalls, saves + 1, 'the look that follows takes no second save');
  } finally { await door.close(); }
});

test('an answer after which a computer plays is still kept before anyone hears of it, and the next question gets a save of its own', async () => {
  const door = await fakeDoor(), store = memoryStore();
  door.states = [asks('Germans'), playing('Americans')];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seats: { Germans: 'person', Americans: 'hard', Russians: 'person' } });
    const out = await keeper.answer({ id: 1, answer: { buy: {} }, look: { log: 0, events: 0 } });
    assert.equal(out.taken, 'applied');
    assert.equal(out.state.question, null);
    assert.equal(out.view, undefined, 'nothing is at rest to show: its page looks for itself');
    assert.equal(store.get('kept').answered, 1);
    door.states[1] = asks('Russians'); // the computer has finished
    const saves = door.saveCalls;
    await keeper.look({ log: 0 });
    assert.equal(door.saveCalls, saves + 1, 'the new question is saved at');
  } finally { await door.close(); }
});

test('every look asks the program what each power would collect and which bonuses it has, and hands it to the page', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    await keeper.look({ log: 0 });
    assert.match(door.stateQueries.at(-1), /[?&]objectives=1(&|$)/, 'the engine reckons them only when asked (under 3 ms)');
  } finally { await door.close(); }
});

test('a look asks the program one thing; only when nothing answers does it ask whether a program is there', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    let n = door.calls.length;
    const view = await keeper.look({ log: 0 });
    assert.equal(view.running, true);
    assert.equal(view.state.question.id, 1);
    assert.deepEqual(door.calls.slice(n), ['/state']);
    await doorCall(door.url, 'POST', '/stop', {});
    n = door.calls.length;
    const gone = await keeper.look({ log: 0 });
    assert.equal(gone.running, false);
    assert.equal(gone.state, null);
    assert.deepEqual(door.calls.slice(n), ['/state', '/health']);
  } finally { await door.close(); }
});

test('a look that fails while a program is there is a failure, not a game that is not running', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: { ...engineOn(door), call: async (m, p, ...a) => { if (p.startsWith('/state') && door.sick) throw new Refused(502, 'The rules program did not answer.'); return engineOn(door).call(m, p, ...a); } }, xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    door.sick = true;
    await assert.rejects(keeper.look({ log: 0 }), (e) => e instanceof Refused && e.status === 502);
  } finally { await door.close(); }
});

test('while a question is open the game does not move, so where it stands is asked once', async () => {
  const door = await fakeDoor(), store = memoryStore();
  door.states = [asks('Germans'), asks('Germans', 'move'), playing('Americans')];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seats: { Germans: 'person', Americans: 'hard' } });
    let n = door.calls.length;
    assert.equal((await keeper.where()).question.id, 1);
    assert.equal((await keeper.rest()).question.id, 1);
    assert.deepEqual(door.calls.slice(n), [], 'the new game left it at rest at a question');
    await keeper.answer({ id: 1, answer: { buy: {} } });
    n = door.calls.length;
    assert.equal((await keeper.where()).question.id, 2, 'after an answer it is the new question');
    assert.equal((await keeper.where()).question.kind, 'move');
    assert.deepEqual(door.calls.slice(n), []);
    await keeper.answer({ id: 2, answer: { done: true } });
    n = door.calls.length;
    assert.equal((await keeper.where()).question, null);
    assert.equal((await keeper.where()).busy, true);
    assert.deepEqual(door.calls.slice(n), ['/state', '/state'], 'a game a computer is playing is asked every time');
  } finally { await door.close(); }
});

test('what the keeper remembers of a game at rest is forgotten when the program does not answer', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    await doorCall(door.url, 'POST', '/stop', {}); // the program is gone, and nobody told the keeper
    await assert.rejects(keeper.ask({ id: 1, what: 'reach' }), (e) => e instanceof Refused && e.status === 409);
    const n = door.calls.length;
    await assert.rejects(keeper.where(), (e) => e instanceof Refused, 'it asks again, and hears the same');
    assert.deepEqual(door.calls.slice(n), ['/state']);
    await keeper.carryOn();
    assert.equal((await keeper.where()).question.id, 1, 'and carrying on finds the game again');
  } finally { await door.close(); }
});

test('an answer can bring back the look its page would ask for next, at no call more', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    const n = door.calls.length;
    const out = await keeper.answer({ id: 1, answer: { buy: {} }, look: { log: 7, events: 3 } });
    assert.deepEqual(door.calls.slice(n), ['/answer', '/state', '/save']);
    assert.equal(door.stateQueries.at(-1), '?log=7&events=0&objectives=1', 'the record from where the page has it; the battle events from where the keeper has them');
    assert.equal(out.view.running, true);
    assert.equal(out.view.state.question.id, 2);
    assert.deepEqual(out.view.kept, { count: store.get('kept').count, answered: 1 });
    assert.deepEqual(Object.keys(out.view).sort(), Object.keys(await keeper.look({ log: 7, events: 3 })).sort(), 'the same things a look tells');
    assert.equal((await keeper.answer({ id: 2, answer: { done: true } })).view, undefined, 'only when it is asked for');
  } finally { await door.close(); }
});

test('a look that set out before an answer and comes back after it does not put the game back at the old question', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    let letGo; door.holdState = new Promise((r) => { letGo = r; });
    const n = door.stateQueries.length, late = keeper.look({ log: 0 }); // it is shown question 1, and its reply is slow to come
    while (door.stateQueries.length === n) await sleep(5);
    assert.equal((await keeper.answer({ id: 1, answer: { buy: {} } })).state.question.id, 2); // meanwhile the game moves on
    letGo();
    assert.equal((await late).state.question.id, 1, 'the late look shows what it saw');
    assert.equal((await keeper.where()).question.id, 2, 'but the game stands where the answer left it');
    // the same for a look that sets out while the answer is on its way to the program, and has not been taken yet
    let letIn, letBack;
    door.holdAnswer = new Promise((r) => { letIn = r; });
    const sent = door.calls.length, answering = keeper.answer({ id: 2, answer: { done: true } });
    while (!door.calls.slice(sent).includes('/answer')) await sleep(5);
    door.holdState = new Promise((r) => { letBack = r; });
    const m = door.stateQueries.length, between = keeper.look({ log: 0 }); // question 2 is still open when this is asked
    while (door.stateQueries.length === m) await sleep(5);
    letIn();
    assert.equal((await answering).state.question.id, 3);
    letBack();
    assert.equal((await between).state.question.id, 2);
    assert.equal((await keeper.where()).question.id, 3);
  } finally { await door.close(); }
});

// ---- from the review of 27 December
test('an answer the program takes a moment to apply still comes back with the game, and with one save', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    door.applyMs = 60; // as the Java program: an answer is taken at once and applied on the engine's own thread
    const saves = door.saveCalls;
    const out = await keeper.answer({ id: 1, answer: { buy: {} }, look: { log: 0, events: 0 } });
    assert.equal(out.taken, 'applied');
    assert.equal(out.view?.state.question.id, 2, 'the game at rest at the next question');
    assert.equal(store.get('kept').answered, 1);
    assert.equal(store.get('pending'), null);
    await keeper.look({ log: 0 });
    assert.equal(door.saveCalls, saves + 1, 'one save for it, made at that question');
  } finally { await door.close(); }
});

test('a state without its record says nothing of how long the record is, whoever asked for it', async () => {
  const door = await fakeDoor(), store = memoryStore();
  door.realLog = true;
  door.states = [{ ...asks('Germans'), log: ['a', 'b', 'c'] }];
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    const own = (await keeper.where()).logNext;
    assert.equal((await keeper.look({ log: 0 })).state.logNext, 3, 'a look is told the length');
    const after = await keeper.where();
    assert.equal(after.logNext, own, 'where the game stands is the same thing after a page has looked as before');
    assert.deepEqual(after.log, []);
  } finally { await door.close(); }
});

// ---------- battles, blow by blow: kept with the game ----------
const ev = (battle, what, more = {}) => ({ battle, what, ...more });
const told = (view) => view.state.events.map((e) => `${e.n} ${e.battle} ${e.what}`);

test('the keeper takes a battle\'s events in as it reads the game, counts them for the game\'s whole life, and tells a page from where the page has them', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    door.fight(ev('b1', 'start'), ev('b1', 'dice'));
    const one = await keeper.look({ log: 0, events: 0 });
    assert.deepEqual(told(one), ['0 b1 start', '1 b1 dice']);
    assert.deepEqual([one.state.eventsFrom, one.state.eventsNext], [0, 2]);
    door.fight(ev('b1', 'end'));
    const two = await keeper.look({ log: 0, events: 2 });
    assert.equal(door.stateQueries.at(-1), '?log=0&events=2&objectives=1', 'the program is asked from where the keeper has its list');
    assert.deepEqual(told(two), ['2 b1 end']);
    assert.deepEqual([two.state.eventsFrom, two.state.eventsNext], [2, 3]);
    // a page that is behind is told from where it is; one that asked for none is told none
    assert.deepEqual(told(await keeper.look({ log: 0, events: 1 })), ['1 b1 dice', '2 b1 end']);
    assert.equal((await keeper.look({ log: 0 })).state.events, undefined);
    assert.deepEqual((await keeper.look({ log: 0, events: 99 })).state.events, []);
  } finally { await door.close(); }
});

test('battles fought before the program was put away are still told when the game is carried on, and new ones are counted on from there', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    door.fight(ev('b1', 'start'), ev('b1', 'dice'), ev('b1', 'end'));
    await keeper.look({ log: 0, events: 0 });
    await engineOn(door).down(); // put away: a fresh program knows nothing of that battle
    await keeper.carryOn();
    assert.deepEqual(door.events, []);
    assert.deepEqual(told(await keeper.look({ log: 0, events: 0 })), ['0 b1 start', '1 b1 dice', '2 b1 end']);
    door.fight(ev('b2', 'start'), ev('b2', 'dice')); // the fresh program numbers its own from 0 again
    const view = await keeper.look({ log: 0, events: 3 });
    assert.deepEqual(told(view), ['3 b2 start', '4 b2 dice']);
    assert.equal(view.state.eventsNext, 5);
    // a keeper made anew over the same store (the room left memory and came back) goes on from there
    const again = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    again.load();
    door.fight(ev('b2', 'end'));
    assert.deepEqual(told(await again.look({ log: 0, events: 4 })), ['4 b2 dice', '5 b2 end']);
  } finally { await door.close(); }
});

test('events are taken in whoever reads the game: an answer nobody asked a look with keeps them too', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    door.onAnswer = () => door.fight(ev('b1', 'start'), ev('b1', 'dice'));
    await keeper.answer({ id: 1, answer: { done: true } });
    await engineOn(door).down();
    await keeper.carryOn();
    assert.deepEqual(told(await keeper.look({ log: 0, events: 0 })), ['0 b1 start', '1 b1 dice'], 'kept though no page had asked for them');
  } finally { await door.close(); }
});

test('a new game begins the count of battle events again', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    door.fight(ev('b1', 'start'));
    await keeper.look({ log: 0, events: 0 });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    const view = await keeper.look({ log: 0, events: 0 });
    assert.deepEqual([view.state.events, view.state.eventsFrom, view.state.eventsNext], [[], 0, 0]);
    door.fight(ev('c1', 'start'));
    assert.deepEqual(told(await keeper.look({ log: 0, events: 0 })), ['0 c1 start']);
  } finally { await door.close(); }
});

test('only the newest battle events are kept, and a page is told where what it is given begins', async () => {
  const door = await fakeDoor(), store = memoryStore();
  try {
    const keeper = createKeeper({ store, engine: engineOn(door), xml: 'x', autoSettle: false });
    await keeper.newGame({ seat: 'Germans', others: 'none' });
    for (let i = 0; i < 23; i++) { door.fight(...Array.from({ length: 100 }, (_, j) => ev(`b${i}`, 'dice', { j }))); await keeper.look({ log: 0, events: i * 100 }); }
    const view = await keeper.look({ log: 0, events: 0 }), events = view.state.events;
    assert.equal(view.state.eventsNext, 2300);
    assert.ok(events.length >= 1800 && events.length <= 2000, `${events.length} kept`);
    assert.equal(events[0].n, view.state.eventsFrom);
    assert.equal(events.at(-1).n, 2299);
    assert.ok(events.every((e, i) => e.n === events[0].n + i), 'none missing among those kept');
    const rows = [...store.kept.keys()].filter((k) => k.startsWith('battles'));
    assert.ok(rows.length <= 12, `kept in a few rows, the old ones gone: ${rows.length}`);
    assert.ok(rows.every((k) => store.kept.get(k).length < 200_000), 'and no row is long');
  } finally { await door.close(); }
});
