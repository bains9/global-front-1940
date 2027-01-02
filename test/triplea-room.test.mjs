// A game on TripleA's engine in its game room (src/war.js, with src/room.js and src/worker.js): made in the lobby, kept
// by the room, answered only by whoever holds the seat, and carried on when its Java program has been put away. The
// server runs for real against stand-ins for Cloudflare's storage and sockets; the engine house is real, and stand-in
// doors take the place of its Java programs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { created, join, HOST, GameRoom } from './site.mjs';
import { houseOn } from './fakedoor.mjs';
import { ORDER } from '../public/engine/powers.js';

const ANN = HOST, BOB = 'k'.repeat(36), CAL = 'w'.repeat(36);
const q = (seat, kind = 'purchase', round = 1) => ({ question: { kind, seat, last: null }, step: { round, name: `${seat}Step`, player: seat }, over: false, busy: false, log: [], logNext: 0 });
const busy = (player) => ({ question: null, step: { round: 1, name: `${player}Step`, player }, over: false, busy: true, log: [], logNext: 0 });

/**
 * A lobby with every seat taken and the war not yet started: Ann (the host) is Germany, Bob the powers in `bobs`, our own
 * computer player those in `ours`, and TripleA's Fast the rest. `states`: what the stand-in program shows after each answer.
 */
async function table({ states = null, bobs = ['ussr'], ours = [], vars = {}, accounts = null, name = 'Test war' } = {}) {
  const h = await houseOn({ prepare: (d) => { if (states) d.states = states.map((s) => ({ ...s })); } });
  const s = await created({ engine: 'triplea', name }, { vars: { ENGINE_URL: h.house.url, ENGINE_XML: 'rules.xml', ENGINE_STANDARD: 'standard.xml', ...vars } });
  if (accounts) for (const [id, who] of Object.entries(accounts)) await s.env.ACCOUNTS.getByName(id).signIn(who);
  const [annAcct, bobAcct] = accounts ? Object.keys(accounts) : [null, null];
  const ann = join(s.entry, ANN, annAcct), bob = join(s.entry, BOB, bobAcct);
  await ann.hello('Ann'); await bob.hello('Bob');
  for (const p of ORDER) {
    if (p === 'germany') await ann.say({ t: 'claim', power: p });
    else if (bobs.includes(p)) await bob.say({ t: 'claim', power: p });
    else await ann.say({ t: 'bot', power: p, level: ours.includes(p) ? 'hard' : 't-fast' });
  }
  const call = (who, what, body) => (what === 'game'
    ? s.get(`/api/games/${s.id}/t/game?log=0`, who ? { 'x-gf-token': who } : {})
    : s.send(`/api/games/${s.id}/t/${what}`, body ?? {}, who ? { 'x-gf-token': who } : {}));
  const json = async (...a) => { const r = await call(...a); return { status: r.status, json: await r.json() }; };
  /** A call as the worker passes it on for someone signed in. */
  const asAccount = async (acct, what, body) => {
    const r = await s.entry.room.fetch(new Request(`https://room/${s.id}/t/${what}`, { method: 'POST', headers: { 'x-gf-account': acct }, body: JSON.stringify(body ?? {}) }));
    return { status: r.status, json: await r.json() };
  };
  return { ...s, h, ann, bob, room: s.entry.room, json, asAccount, door: () => h.doors.at(-1), kept: () => s.entry.room.get('t:kept'), close: () => h.close() };
}
const started = async (opts) => { const t = await table(opts); await t.ann.say({ t: 'start' }); assert.equal(t.room.meta.started, true); return t; };
const error = (got) => got.find((m) => m.t === 'error')?.msg ?? null;

test('where the server knows of no engine, a game asked for on TripleA\'s engine is an ordinary one', async () => {
  const { entry, get, id } = await created({ engine: 'triplea' });
  assert.equal(entry.room.meta.engine, undefined);
  assert.equal(entry.room.war, null);
  assert.equal((await (await get(`/api/games/${id}/info`)).json()).engine, null);
  assert.equal((await (await get('/api/me')).json()).triplea, undefined);
});

test('the lobby of a TripleA game seats TripleA\'s own computers too; an ordinary game\'s does not', async () => {
  const t = await table();
  try {
    assert.equal(t.room.meta.engine, 'triplea');
    assert.equal(t.room.meta.rules, 'standard');
    assert.deepEqual(t.room.meta.seats.japan, { bot: 't-fast', name: 'Computer (TripleA Fast)' });
    assert.equal(error(await t.ann.say({ t: 'bot', power: 'japan', level: 't-hard' })), null);
    assert.equal(t.room.meta.seats.japan.name, 'Computer (TripleA Hard)');
    assert.equal(error(await t.ann.say({ t: 'bot', power: 'japan', level: 't-best' })), 'Unknown level.');
    assert.equal((await (await t.get('/api/me')).json()).triplea, true);
    const plain = await created(), host = join(plain.entry);
    await host.hello();
    assert.equal(error(await host.say({ t: 'bot', power: 'japan', level: 't-hard' })), 'Unknown level.');
  } finally { await t.close(); }
});

test('starting the war tells the engine who sits where, and keeps the first save', async () => {
  const t = await table({ ours: ['japan'] });
  try {
    const got = await t.ann.say({ t: 'start' });
    assert.equal(error(got), null);
    assert.equal(t.room.meta.started, true);
    assert.equal(t.room.game, null, 'our own engine holds no game for it');
    const body = t.door().startBodies[0];
    assert.equal(body.xml, 'standard.xml', 'our own Standard');
    assert.deepEqual(body.options, { 'National Objectives': true, 'Scramble Rules In Effect': true, 'Tech Development': false }, 'research is off, as the lobby says');
    // to the engine a seat of our own computer player is a person's: the room answers for it
    assert.deepEqual(body.seats, { Germans: 'person', Russians: 'person', Japanese: 'person', Americans: 'fast', Chinese: 'fast', British: 'fast', UK_Pacific: 'fast', Italians: 'fast', ANZAC: 'fast', French: 'fast' });
    const state = got.findLast((m) => m.t === 'state');
    assert.equal(state.room.engine, 'triplea');
    assert.equal(state.room.started, true);
    assert.equal(state.war.asked, 'Germans');
    assert.equal(t.kept().answered, 0);
    assert.equal(t.kept().kinds.Japanese, 'our-hard');
    assert.equal(error(await t.ann.say({ t: 'bot', power: 'usa', level: 't-hard' })), 'United States is played by TripleA\'s own computer, which keeps its seat for the whole game.');
  } finally { await t.close(); }
});

test('a war that cannot reach its engine does not start, and says so plainly', async () => {
  const t = await table();
  await t.close(); // the engine house is gone
  const got = await t.ann.say({ t: 'start' });
  assert.match(error(got), /rules program/);
  assert.equal(t.room.meta.started, false);
  assert.equal(t.room.get('t:kept'), null);
});

test('anyone at the table can look; the look says which seats are theirs', async () => {
  const t = await started();
  try {
    const mine = await t.json(ANN, 'game');
    assert.equal(mine.status, 200);
    assert.equal(mine.json.running, true);
    assert.equal(mine.json.state.question.seat, 'Germans');
    assert.deepEqual(mine.json.mine, ['Germans']);
    assert.equal(mine.json.room.seats.germany.mine, true);
    assert.equal(mine.json.room.engine, 'triplea');
    assert.equal(mine.json.people, undefined, 'who holds what is told by seat, never by key');
    assert.ok(!JSON.stringify(mine.json).includes(BOB), 'another player\'s key is not sent');
    assert.deepEqual((await t.json(BOB, 'game')).json.mine, ['Russians']);
    assert.deepEqual((await t.json(CAL, 'game')).json.mine, []);
    assert.deepEqual((await t.json(null, 'game')).json.mine, []);
  } finally { await t.close(); }
});

test('an answer is taken from whoever holds the asked seat, and the kept save holds it before they hear back', async () => {
  const t = await started();
  try {
    const r = await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal(r.status, 200);
    assert.equal(r.json.taken, 'applied');
    assert.deepEqual(t.door().answers, [{ id: 1, answer: { buy: {} } }]);
    assert.equal(t.kept().answered, 1);
    assert.equal(t.room.get('t:pending'), null);
  } finally { await t.close(); }
});

test('an answer, an ask or a start-again from anyone else is refused and reaches nothing', async () => {
  const t = await started();
  try {
    for (const who of [BOB, CAL, null, 'short', 'acct:' + 'a'.repeat(32)]) {
      for (const [what, body] of [['answer', { id: 1, answer: { buy: {} } }], ['ask', { id: 1, what: 'odds' }], ['back', {}]]) {
        const r = await t.json(who, what, body);
        assert.equal(r.status, 403, `${what} from ${who}`);
        assert.match(r.json.error, /Germany/);
      }
    }
    assert.deepEqual(t.door().answers, []);
    assert.equal(t.kept().answered, 0);
    // and a name the worker alone may give is not taken from outside
    const forged = await t.send(`/api/games/${t.id}/t/answer`, { id: 1, answer: { buy: {} } }, { 'x-gf-account': 'a'.repeat(32) });
    assert.equal(forged.status, 403);
  } finally { await t.close(); }
});

test('the same answer sent twice is applied once, and the second is no failure', async () => {
  const t = await started({ states: [q('Germans'), q('Russians'), q('Russians')] });
  try {
    const [one, two] = await Promise.all([t.json(ANN, 'answer', { id: 1, answer: { buy: {} } }), t.json(ANN, 'answer', { id: 1, answer: { buy: {} } })]);
    assert.deepEqual([one.status, two.status], [200, 200]);
    assert.deepEqual([one.json.taken, two.json.taken].sort(), ['applied', 'duplicate']);
    assert.equal(t.door().answers.length, 1);
    // later still, when it is another player's question
    const late = await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal(late.status, 200);
    assert.equal(late.json.taken, 'duplicate');
    assert.equal(t.door().answers.length, 1);
    // an answer to a question that has not been asked yet goes nowhere
    const early = await t.json(BOB, 'answer', { id: 7, answer: { buy: {} } });
    assert.equal(early.json.taken, 'not_open');
    assert.equal(t.door().answers.length, 1);
  } finally { await t.close(); }
});

test('with its program put away, the next answer starts one from the kept save and is applied once', async () => {
  const t = await started();
  try {
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    const save = t.kept().save;
    await t.h.call('POST', `/games/${t.id}/down`, {});
    assert.deepEqual(t.h.house.programs(), []);
    const r = await t.json(ANN, 'answer', { id: 2, answer: { done: true } });
    assert.equal(r.status, 200);
    assert.equal(r.json.taken, 'applied');
    assert.equal(t.h.started.length, 2, 'a fresh program');
    assert.equal(t.door().startBodies[0].save, save, 'started from the room\'s own save');
    assert.deepEqual(t.door().startBodies[0].seats.Germans, 'person');
    assert.deepEqual(t.door().answers, [{ id: 2, answer: { done: true } }]);
    assert.equal(t.kept().answered, 2);
  } finally { await t.close(); }
});

test('a look at a game whose program was put away wakes it', async () => {
  const t = await started();
  try {
    await t.h.call('POST', `/games/${t.id}/down`, {});
    const r = await t.json(BOB, 'game');
    assert.equal(r.json.running, true);
    assert.equal(r.json.state.question.id, 1);
    assert.equal(t.h.started.length, 2);
  } finally { await t.close(); }
});

test('a room that wakes up finds its TripleA game again', async () => {
  const t = await started();
  try {
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    const { GameRoom } = await import('./site.mjs');
    const again = new GameRoom(t.entry.ctx, t.entry.room.env);
    assert.equal(again.meta.engine, 'triplea');
    assert.deepEqual(again.war.keeper.kept(), t.room.war.keeper.kept());
    assert.equal(again.war.turnKey(), '1:Germans');
  } finally { await t.close(); }
});

test('our own computer player\'s questions are answered when the room is woken, a few at a time', async () => {
  const t = await started({ ours: ['japan'], states: [q('Germans'), q('Japanese'), q('Japanese'), q('Russians')] });
  try {
    let pokes = 0;
    const send = t.bob.ws.send;
    t.bob.ws.send = (m) => { if (JSON.parse(m).t === 'state') pokes++; send(m); };
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal(t.door().answers.length, 1, 'not in the same breath as a person\'s answer');
    assert.ok(t.entry.ctx.alarm.at !== null && t.entry.ctx.alarm.at <= Date.now() + 1000, 'the room asks to be woken soon');
    const before = pokes;
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.equal(t.door().answers.length, 3, 'both of Japan\'s questions');
    assert.equal(t.kept().answered, 3);
    assert.equal(t.room.war.last.seat, 'Russians');
    assert.ok(pokes > before, 'and the pages are told');
    assert.equal(t.entry.ctx.alarm.at, null, 'a person is asked now: nothing more to wake for');
  } finally { await t.close(); }
});

test('while TripleA\'s own computer plays, the room follows it and tells the pages', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  try {
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal(t.room.war.last.busy, true);
    assert.ok(t.entry.ctx.alarm.at !== null);
    t.door().states[1] = q('Russians'); // the computer has finished
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.equal(t.room.war.last.seat, 'Russians');
    assert.equal(t.room.war.last.busy, false);
    assert.equal((await t.bob.say({ t: 'who' })).find((m) => m.t === 'state').war.asked, 'Russians');
  } finally { await t.close(); }
});

test('a room that cannot reach its engine waits longer each time, and does not fall over', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
  await t.close(); // the engine house is gone, mid-game
  const quiet = console.error; console.error = () => {};
  try {
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    const first = t.entry.ctx.alarm.at - Date.now();
    assert.ok(first > 1000, `not at once (${first} ms)`);
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.ok(Math.abs(t.entry.ctx.alarm.at - Date.now() - first) < 500, 'woken early for something else, it does not try before its time');
    t.room.war.retryAt = Date.now(); // the time has come
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.ok(t.entry.ctx.alarm.at - Date.now() > first, 'and longer the second time');
    assert.equal(t.kept().answered, 1, 'the save is as it was');
  } finally { console.error = quiet; }
});

test('a signed-in player who is away when their turn comes gets an email, as in any game', async () => {
  const A = 'a'.repeat(32), B = 'b'.repeat(32), post = [];
  const VARS = { MAIL_FROM: 'turns@front.example', SITE: 'https://front.example', EMAIL: { send: async (m) => { post.push(m); return { messageId: 'x' }; } } };
  const t = await started({ states: [q('Germans'), q('Russians'), q('Russians')], vars: VARS, name: 'Friday night war',
    accounts: { [A]: { name: 'Ann Lee', email: 'ann@example.com' }, [B]: { name: 'Bob Ray', email: 'bob@example.com' } } });
  try {
    assert.equal(t.room.turn.due ?? null, null, 'Ann started it: she is there');
    // someone who is not signed in as Ann cannot answer for her, whatever they say they are
    assert.equal((await t.send(`/api/games/${t.id}/t/answer`, { id: 1, answer: { buy: {} } }, { 'x-gf-account': A })).status, 403);
    assert.equal((await t.asAccount(B, 'answer', { id: 1, answer: { buy: {} } })).status, 403);
    assert.equal((await t.asAccount(A, 'answer', { id: 1, answer: { buy: {} } })).json.taken, 'applied');
    assert.ok(t.room.turn.due > Date.now(), 'an email for Bob is due');
    assert.equal(post.length, 0, 'not at once');
    t.room.turn = { ...t.room.turn, due: Date.now() - 1 };
    await t.room.alarm();
    assert.equal(post.length, 1);
    assert.equal(post[0].to, 'bob@example.com');
    assert.match(post[0].subject, /Soviet Union/);
    assert.match(post[0].subject, /Friday night war/);
    assert.ok(post[0].text.includes(`https://front.example/g/${t.id}`));
    assert.match(post[0].text, /Round 1/);
    // Bob answers: he is there, and his next question in the same turn brings no second email
    assert.equal((await t.asAccount(B, 'answer', { id: 2, answer: { buy: {} } })).json.taken, 'applied');
    assert.equal(t.room.turn.due ?? null, null);
  } finally { await t.close(); }
});

test('a player who says they are at the page gets no email', async () => {
  const A = 'a'.repeat(32), B = 'b'.repeat(32), post = [];
  const VARS = { MAIL_FROM: 'turns@front.example', SITE: 'https://front.example', EMAIL: { send: async (m) => { post.push(m); return { messageId: 'x' }; } } };
  const t = await started({ states: [q('Germans'), q('Russians')], vars: VARS, accounts: { [A]: { name: 'Ann', email: 'ann@example.com' }, [B]: { name: 'Bob', email: 'bob@example.com' } } });
  try {
    await t.asAccount(A, 'answer', { id: 1, answer: { buy: {} } });
    assert.ok(t.room.turn.due);
    await t.bob.say({ t: 'seen', turn: t.room.turnKey() });
    assert.equal(t.room.turn.due, null);
    assert.equal(t.room.turn.seen, true);
  } finally { await t.close(); }
});

test('the host lets our computer play for someone who has gone, and they take their seat back', async () => {
  const t = await started({ states: [q('Germans'), q('Russians'), q('Russians'), q('Germans')] });
  try {
    await t.bob.leave();
    assert.equal(error(await t.ann.say({ t: 'standIn', power: 'ussr', level: 't-hard' })), 'Unknown level.', 'TripleA\'s own cannot stand in');
    assert.equal(error(await t.ann.say({ t: 'standIn', power: 'ussr', level: 'hard' })), null);
    assert.equal(t.kept().kinds.Russians, 'our-hard');
    assert.equal(t.room.meta.seats.ussr.for.name, 'Bob');
    assert.equal(t.door().starts, 1, 'the program was not restarted for it');
    const bob = join(t.entry, BOB);
    await bob.hello('Bob');
    assert.equal(error(await bob.say({ t: 'back' })), null);
    assert.equal(t.kept().kinds.Russians, 'person');
    assert.equal(t.room.meta.seats.ussr.name, 'Bob');
    assert.deepEqual((await t.json(BOB, 'game')).json.mine, ['Russians']);
  } finally { await t.close(); }
});

test('the UK\'s two TripleA players change hands together', async () => {
  const t = await started({ bobs: ['ussr', 'uk'] });
  try {
    assert.equal(t.door().startBodies[0].seats.British, 'person');
    assert.equal(t.door().startBodies[0].seats.UK_Pacific, 'person');
    assert.deepEqual((await t.json(BOB, 'game')).json.mine, ['Russians', 'British', 'UK_Pacific']);
    await t.bob.leave();
    await t.ann.say({ t: 'standIn', power: 'uk', level: 'normal' });
    assert.equal(t.kept().kinds.British, 'our-normal');
    assert.equal(t.kept().kinds.UK_Pacific, 'our-normal');
    assert.equal(t.kept().kinds.Russians, 'our-normal', 'all of Bob\'s seats: he is the one who has gone');
  } finally { await t.close(); }
});

test('a seat TripleA\'s own computer holds stays its own for the whole game', async () => {
  const t = await started();
  try {
    for (const m of [{ t: 'release', power: 'usa' }, { t: 'bot', power: 'usa', level: 'hard' }]) {
      assert.match(error(await t.ann.say(m)), /keeps its seat for the whole game/, m.t);
    }
    assert.equal(t.room.meta.seats.usa.bot, 't-fast');
    assert.equal(t.kept().kinds.Americans, 'fast');
  } finally { await t.close(); }
});

test('a player frees their seat mid-game and another takes it', async () => {
  const t = await started({ states: [q('Germans'), q('Russians')] });
  try {
    assert.equal(error(await t.bob.say({ t: 'release', power: 'ussr' })), null);
    assert.equal(t.room.meta.seats.ussr, undefined);
    assert.deepEqual((await t.json(BOB, 'game')).json.mine, []);
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal((await t.json(BOB, 'answer', { id: 2, answer: { buy: {} } })).status, 403, 'the seat is nobody\'s now');
    const cal = join(t.entry, CAL);
    await cal.hello('Cal');
    assert.equal(error(await cal.say({ t: 'claim', power: 'ussr' })), null);
    assert.equal((await t.json(CAL, 'answer', { id: 2, answer: { buy: {} } })).json.taken, 'applied');
  } finally { await t.close(); }
});

test('each kind of game refuses the other\'s calls, in plain words', async () => {
  const t = await started();
  try {
    assert.match(error(await t.ann.say({ t: 'act', seq: 0, action: { type: 'endPhase' } })), /TripleA's engine/);
    assert.deepEqual(t.door().answers, []);
    const plain = await created();
    const r = await plain.send(`/api/games/${plain.id}/t/answer`, { id: 1, answer: {} }, { 'x-gf-token': HOST });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /not played on TripleA's engine/);
    assert.equal((await plain.get(`/api/games/${plain.id}/t/game`)).status, 409);
    assert.equal((await plain.get('/api/games/abcdefg/t/game')).status, 404, 'and a game that was never made is still no game');
  } finally { await t.close(); }
});

test('before the war starts there is nothing to answer', async () => {
  const t = await table();
  try {
    assert.equal((await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } })).status, 409);
    assert.equal((await t.json(ANN, 'game')).status, 409);
    assert.deepEqual(t.h.started, [], 'and no program was started for the asking');
  } finally { await t.close(); }
});

test('what a page sends is read with care', async () => {
  const t = await started();
  try {
    for (const body of ['not json', '[]', 'null', '{"id":"1","answer":{}}', '{"id":1,"answer":[]}', '{"id":1}']) {
      const r = await t.send(`/api/games/${t.id}/t/answer`, body, { 'x-gf-token': ANN });
      assert.equal(r.status, 400, body);
    }
    assert.equal((await t.send(`/api/games/${t.id}/t/answer`, { id: 1, answer: { junk: 'x'.repeat(200_000) } }, { 'x-gf-token': ANN })).status, 413);
    assert.equal((await t.send(`/api/games/${t.id}/t/answer`, { id: 1, answer: { buy: {} } }, { 'x-gf-token': ANN, origin: 'https://evil.example' })).status, 403, 'not from another site\'s page');
    assert.deepEqual(t.door().answers, []);
  } finally { await t.close(); }
});

test('deleting a TripleA game puts its program away and leaves nothing behind', async () => {
  const t = await started();
  try {
    const r = await t.send(`/api/games/${t.id}/delete`, { token: ANN });
    assert.equal(r.status, 200);
    assert.deepEqual(t.h.house.programs(), []);
    assert.equal(t.room.meta, null);
    assert.equal((await t.get(`/api/games/${t.id}/t/game`, { 'x-gf-token': ANN })).status, 404);
  } finally { await t.close(); }
});

test('a rules program that has tripped is started afresh from the kept save at the next look', async () => {
  const t = await started();
  const quiet = console.log; console.log = () => {};
  try {
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    t.door().failed = 'java.lang.IllegalStateException: boom';
    const r = await t.json(ANN, 'game');
    assert.equal(r.status, 200);
    assert.equal(r.json.state.failed ?? null, null);
    assert.equal(r.json.state.question.id, 2, 'the same question, open again');
    assert.equal(t.h.started.length, 2, 'in a fresh program');
    assert.equal(t.kept().answered, 1);
  } finally { console.log = quiet; await t.close(); }
});

test('"start" said twice at once starts one war', async () => {
  const t = await table();
  try {
    const [a, b] = await Promise.all([t.ann.say({ t: 'start' }), t.ann.say({ t: 'start' })]);
    assert.equal(t.h.started.length, 1, 'one program');
    assert.equal(t.door().startBodies.length, 1, 'one new game');
    assert.equal(t.room.meta.started, true);
    assert.ok([error(a), error(b)].some((e) => /already|starting/i.test(e ?? '')), 'and the second is told so');
  } finally { await t.close(); }
});

// ---- from the review of 26 December (docs/triplea/stage4a-ledger-2026-12-26.md, "Final")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAIL = (post) => ({ MAIL_FROM: 'turns@front.example', SITE: 'https://front.example', EMAIL: { send: async (m) => { post.push(m); return { messageId: 'x' }; } } });
const PEOPLE = { ['a'.repeat(32)]: { name: 'Ann', email: 'ann@example.com' }, ['b'.repeat(32)]: { name: 'Bob', email: 'bob@example.com' } };

test('a look that set out before the turn passed and comes back after it does not turn the room back, and the email still goes', async () => {
  const post = [], A = 'a'.repeat(32);
  const t = await started({ ours: ['japan'], states: [q('Germans'), q('Japanese'), q('Russians')], vars: MAIL(post), accounts: PEOPLE });
  const quiet = console.log; console.log = () => {};
  try {
    assert.equal((await t.asAccount(A, 'answer', { id: 1, answer: { buy: {} } })).json.taken, 'applied');
    assert.equal(t.room.war.last.seat, 'Japanese');
    let letGo; t.door().holdState = new Promise((r) => { letGo = r; }); // a page's look that is slow to come back
    const asked = t.door().stateQueries.length, look = t.json(BOB, 'game');
    while (t.door().stateQueries.length === asked) await sleep(5);
    t.entry.ctx.alarm.at = null;
    await t.room.alarm(); // meanwhile our computer answers for Japan and the turn passes to Bob, who is away
    assert.equal(t.room.war.last.seat, 'Russians');
    assert.ok(t.room.turn.due, 'an email for Bob is due');
    letGo();
    assert.equal((await look).json.state.question.seat, 'Japanese', 'the late look shows what it saw');
    assert.equal(t.room.war.last.seat, 'Russians', 'but the room is not turned back by it');
    assert.equal(t.room.turnKey(), '1:Russians');
    assert.ok(t.room.turn.due, 'and the email is still due');
    t.room.turn = { ...t.room.turn, due: Date.now() - 1 };
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.equal(post.length, 1);
    assert.equal(post[0].to, 'bob@example.com');
  } finally { console.log = quiet; await t.close(); }
});

test('a rules program that trips with nobody looking is started afresh; one that keeps tripping is left alone until a person asks', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  const quiet = console.log, quiet2 = console.error; console.log = console.error = () => {};
  try {
    t.room.war.followMs = 60;
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    t.door().failed = 'java.lang.IllegalStateException: boom';
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.equal(t.h.started.length, 2, 'a fresh program, with nobody looking');
    assert.equal(t.room.war.last.failed, false);
    for (let i = 0; i < 8 && t.entry.ctx.alarm.at !== null; i++) { t.door().failed = 'boom again'; t.entry.ctx.alarm.at = null; await t.room.alarm(); }
    assert.equal(t.entry.ctx.alarm.at, null, 'a game that trips every time is left alone: the room does not wake for ever');
    assert.ok(t.h.started.length <= 4, `nor is it started for ever (${t.h.started.length} programs)`);
    const n = t.h.started.length;
    const shown = await t.json(BOB, 'game');
    assert.ok(shown.json.state.failed, 'a look shows that it has stopped');
    assert.equal(t.h.started.length, n, 'and starts nothing by itself, so pages nudged by the room cannot keep it going round');
    const again = await (await t.get(`/api/games/${t.id}/t/game?log=0&again=1`, { 'x-gf-token': BOB })).json();
    assert.equal(again.state.failed ?? null, null, 'a person who asks for it gets a fresh try');
    assert.equal(t.h.started.length, n + 1);
  } finally { console.log = quiet; console.error = quiet2; await t.close(); }
});

// ---- what went wrong is counted with the game, not in the room's memory (from the review of 29 December)
test('a game that cannot be carried on is tried later and later though the room leaves memory between tries, and after a dozen is left until a player looks', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
  await t.close(); // the engine is gone, mid-game, while a computer has the turn
  const quiet = console.error, quiet2 = console.log; console.error = console.log = () => {};
  try {
    let room = t.room, tries = 0, last = 0;
    for (; tries < 40; ) {
      t.entry.ctx.alarm.at = null;
      await room.alarm();
      tries++;
      const at = t.entry.ctx.alarm.at;
      if (at === null) break;
      const wait = at - Date.now();
      assert.ok(wait > 1000, `try ${tries}: not at once (${wait} ms)`);
      assert.ok(wait >= last - 500, `try ${tries}: no sooner than the time before (${wait} ms after ${last})`);
      last = wait;
      // the room leaves memory; it is woken again when the time has come
      const kept = room.get('t:tries');
      assert.ok(kept?.retryAt > Date.now(), `try ${tries}: when to try next is kept with the game`);
      room.put('t:tries', { ...kept, retryAt: Date.now() });
      room = t.entry.room = new GameRoom(t.entry.ctx, t.env);
      await Promise.all(t.entry.ctx.blocked);
    }
    assert.equal(t.entry.ctx.alarm.at, null, 'it is left alone: the room does not wake, and start a program, for ever');
    assert.equal(tries, 12, 'after a dozen tries');
    assert.ok(last >= 500_000, `by then the waits had grown to ten minutes (${last} ms)`);
    const look = await (await t.get(`/api/games/${t.id}/t/game?log=0`, { 'x-gf-token': ANN })).json();
    assert.ok(look.error, 'a player who looks is told it cannot be reached');
    assert.equal(t.entry.ctx.alarm.at, null, 'and a look that fails sets nothing going');
    assert.equal(t.kept().answered, 1, 'the save is as it was');
  } finally { console.error = quiet; console.log = quiet2; }
});

test('a game left alone after tripping stays left alone when its room comes back to life: somebody with the link cannot set it going', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  const quiet = console.log, quiet2 = console.error; console.log = console.error = () => {};
  try {
    t.room.war.followMs = 60;
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    t.door().failed = 'java.lang.IllegalStateException: boom';
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    for (let i = 0; i < 8 && t.entry.ctx.alarm.at !== null; i++) { t.door().failed = 'boom again'; t.entry.ctx.alarm.at = null; await t.room.alarm(); }
    assert.equal(t.entry.ctx.alarm.at, null, 'left alone');
    const n = t.h.started.length;
    const room = t.entry.room = new GameRoom(t.entry.ctx, t.env); // the room has left memory, and is back
    await Promise.all(t.entry.ctx.blocked);
    room.war.followMs = 60;
    const cal = join(t.entry, CAL);
    await cal.hello('Cal'); // no seat, only the link
    if (t.entry.ctx.alarm.at !== null) { t.entry.ctx.alarm.at = null; await room.alarm(); }
    assert.equal(t.h.started.length, n, 'no fresh program');
    assert.equal(t.entry.ctx.alarm.at, null, 'and no wake-up');
    const again = await (await t.get(`/api/games/${t.id}/t/game?log=0&again=1`, { 'x-gf-token': BOB })).json();
    assert.equal(again.state.failed ?? null, null, 'one of its players who asks still gets a fresh try');
    assert.equal(t.h.started.length, n + 1);
  } finally { console.log = quiet; console.error = quiet2; await t.close(); }
});

test('a seat of ours that cannot go on is given up after a dozen tries, as in any game, and the room stops waking', async () => {
  const stuck = { ...q('Japanese', 'pickUnits'), question: { kind: 'pickUnits', seat: 'Japanese', last: 'refused: choose two' } };
  const t = await started({ ours: ['japan'], states: [q('Germans'), q('Japanese', 'pickUnits'), stuck] });
  const quiet = console.log; console.log = () => {};
  try {
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    let wakes = 0;
    for (; wakes < 12 && t.entry.ctx.alarm.at !== null; wakes++) { t.entry.ctx.alarm.at = null; await t.room.alarm(); }
    assert.ok(t.door().answers.length - 1 <= 13, `a dozen tries, not ${t.door().answers.length - 1}`);
    assert.equal(t.entry.ctx.alarm.at, null, 'nothing more to wake for');
    assert.equal(t.room.meta.seats.japan, undefined, 'the seat is free');
    assert.equal(t.kept().kinds.Japanese, 'person');
    assert.ok(t.room.chat.some((c) => /couldn't go on with Japan/.test(c.text)), 'and everyone is told');
    assert.ok((t.room.get('t:refused') ?? []).some((l) => /left for a person/.test(l.reason)));
  } finally { console.log = quiet; await t.close(); }
});

test('while TripleA\'s own computers play one after another, the pages are told each time the game has moved', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  try {
    t.room.war.followMs = 80;
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    const first = JSON.stringify(t.room.war.poke());
    t.door().states[1] = { ...busy('Chinese'), logNext: 40 };
    const t0 = Date.now();
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.ok(Date.now() - t0 < 1500, 'a wake-up does not sit out a computer\'s whole turn');
    const second = t.room.war.poke();
    assert.notEqual(JSON.stringify(second), first, 'the nudge is a new one');
    assert.equal(second.player, 'Chinese');
    assert.equal(second.log, 40);
    assert.ok(t.entry.ctx.alarm.at !== null, 'and the room wakes again while they play');
  } finally { await t.close(); }
});

test('two seat changes that overlap leave the room and the keeper agreeing', async () => {
  const t = await started({ states: [q('Germans'), q('Germans')] });
  const quiet = console.log; console.log = () => {};
  try {
    const keeper = t.room.war.keeper, seat = keeper.seat;
    let go, held = 0; const gate = new Promise((r) => { go = r; });
    keeper.seat = async (a) => { if (held++ === 0) await gate; return seat(a); }; // the keeper is busy: its first change takes its turn late
    await t.bob.leave();
    const standIn = t.ann.say({ t: 'standIn', power: 'ussr', level: 'hard' });
    await sleep(60);
    const bob = join(t.entry, BOB);
    await bob.hello('Bob');
    const back = bob.say({ t: 'back' });
    await sleep(60);
    go();
    assert.equal(error(await standIn), null);
    assert.equal(error(await back), null);
    assert.equal(t.room.meta.seats.ussr.name, 'Bob');
    assert.equal(t.room.meta.seats.ussr.bot, undefined);
    assert.equal(keeper.seats().Russians, 'person', 'the keeper has what the room has');
    assert.equal(keeper.holds('Russians'), false);
    assert.equal(t.kept().kinds.Russians, 'person');
  } finally { console.log = quiet; await t.close(); }
});

test('a seat change the rules program cannot be told of stands, is said plainly, and is told as soon as it can be', async () => {
  const t = await started({ states: [q('Germans'), q('Russians')] });
  const quiet = console.log, quiet2 = console.error; console.log = console.error = () => {};
  try {
    await t.bob.leave();
    await t.close(); // the engine house is gone
    const got = await t.ann.say({ t: 'standIn', power: 'ussr', level: 'hard' });
    assert.match(error(got), /rules program/);
    assert.equal(t.room.meta.seats.ussr.bot, 'hard', 'the room has it');
    assert.equal(t.room.get('meta').seats.ussr.bot, 'hard', 'and has stored it: nothing else that changed meanwhile is undone');
    assert.equal(t.room.war.outOfStep, true);
    assert.ok(t.entry.ctx.alarm.at !== null, 'and it will try again by itself');
  } finally { console.log = quiet; console.error = quiet2; }
});

test('someone with no seat in a war cannot wake its program; its players can', async () => {
  const t = await started();
  try {
    await t.h.call('POST', `/games/${t.id}/down`, {});
    for (const who of [null, CAL]) {
      const r = await t.json(who, 'game');
      assert.equal(r.status, 200);
      assert.equal(r.json.asleep, true, `${who}`);
      assert.equal(r.json.running, false);
      assert.equal(r.json.state, null);
      assert.ok(r.json.room.seats.germany, 'the seats are still shown');
    }
    assert.equal(t.h.started.length, 1, 'no program was started for them');
    const mine = await t.json(BOB, 'game');
    assert.equal(mine.json.running, true);
    assert.equal(mine.json.asleep ?? false, false);
    assert.equal(t.h.started.length, 2);
    assert.equal((await t.json(CAL, 'game')).json.running, true, 'while it is awake, anyone at the table can watch');
  } finally { await t.close(); }
});

test('a save too big for one row of the room\'s storage is kept in pieces, and comes back whole', async () => {
  const t = await started();
  try {
    const store = t.room.war.store, rows = () => t.entry.ctx.db.prepare("SELECT k, length(v) AS n FROM kv WHERE k LIKE 't:big%' ORDER BY k").all();
    const big = { save: 'x'.repeat(3_300_000) + 'é'.repeat(1000), count: 9, answered: 4 };
    store.put('big', big);
    assert.deepEqual(store.get('big'), big);
    assert.ok(rows().length >= 4, `in pieces (${rows().length} rows)`);
    assert.ok(rows().every((r) => r.n <= 700_000), 'each well inside a row\'s two megabytes, whatever the letters');
    store.put('big', { save: 'small', count: 10, answered: 5 });
    assert.deepEqual(store.get('big'), { save: 'small', count: 10, answered: 5 });
    assert.equal(rows().length, 1, 'no old piece is left behind');
    store.put('big', big);
    store.del('big');
    assert.equal(store.get('big'), null);
    assert.equal(rows().length, 0);
    assert.equal(store.get('kept').answered, 0, 'and what was there before is untouched');
  } finally { await t.close(); }
});

// ---- a server that asks for an invite (the test copy): only whoever has it can make a game that runs a Java program
test('where the server asks for an invite, a TripleA game is made only with it; without, the game is an ordinary one', async () => {
  const h = await houseOn();
  const vars = { ENGINE_URL: h.house.url, ENGINE_XML: 'rules.xml', ENGINE_INVITE: 'the-right-code-0123456789' };
  try {
    for (const invite of [undefined, '', 'the-wrong-code', 'the-right-code-012345678', ['the-right-code-0123456789'], { toString: 'x' }]) {
      const s = await created({ engine: 'triplea', invite }, { vars });
      assert.equal(s.entry.room.meta.engine, undefined, `invite ${JSON.stringify(invite)}`);
      assert.equal(s.entry.room.war, null);
    }
    const s = await created({ engine: 'triplea', invite: 'the-right-code-0123456789' }, { vars });
    assert.equal(s.entry.room.meta.engine, 'triplea');
    const me = await (await s.get('/api/me')).json();
    assert.equal(me.triplea, true);
    assert.equal(me.invite, true, 'the page is told one is asked for');
    assert.ok(!JSON.stringify(me).includes('the-right-code'), 'and never what it is');
    const open = await created({ engine: 'triplea' }, { vars: { ENGINE_URL: h.house.url, ENGINE_XML: 'rules.xml' } });
    assert.equal(open.entry.room.meta.engine, 'triplea', 'a server that asks for none takes none');
    assert.equal((await (await open.get('/api/me')).json()).invite, undefined);
  } finally { await h.close(); }
});

// ---- speed: fewer trips between the room and its program, and fewer calls from the page (27 December)
/** What the game's program was asked since call `n`, leaving out "are you there". */
const asked = (t, n = 0) => t.door().calls.slice(n).filter((p) => p !== '/health');
const look = async (t, who, more = '') => { const r = await t.get(`/api/games/${t.id}/t/game?log=0${more}`, who ? { 'x-gf-token': who } : {}); return { status: r.status, json: await r.json() }; };

test('a look, an ask and an answer each reach the program in as few calls as will do', async () => {
  const t = await started();
  try {
    let n = t.door().calls.length;
    assert.equal((await t.json(ANN, 'game')).json.state.question.id, 1);
    assert.deepEqual(t.door().calls.slice(n), ['/state'], 'a look: the game, and nothing else');
    n = t.door().calls.length;
    assert.equal((await t.json(ANN, 'ask', { id: 1, what: 'reach' })).status, 200);
    assert.deepEqual(t.door().calls.slice(n), ['/ask'], 'an ask changes nothing: it goes straight to the program');
    n = t.door().calls.length;
    assert.equal((await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } })).json.taken, 'applied');
    assert.deepEqual(asked(t, n), ['/answer', '/state', '/save'], 'an answer: taken, the game at rest, and the save of it');
    n = t.door().calls.length;
    assert.equal((await t.json(ANN, 'game')).json.state.question.id, 2);
    assert.deepEqual(t.door().calls.slice(n), ['/state'], 'and the look after it takes no second save');
  } finally { await t.close(); }
});

test('an answer brings the game back with it, so its page need not look again', async () => {
  const t = await started({ states: [q('Germans'), q('Germans', 'move'), busy('Americans')] });
  try {
    const pokes = [], send = t.ann.ws.send;
    t.ann.ws.send = (m) => { const j = JSON.parse(m); if (j.t === 'state') pokes.push(j.war); send(m); };
    const plain = await t.json(ANN, 'game');
    assert.deepEqual(plain.json.war, t.room.war.poke(), 'a look says what the room tells every page');
    const n = t.door().calls.length;
    const r = await t.json(ANN, 'answer', { id: 1, answer: { buy: {} }, log: 0, events: 0 });
    assert.equal(r.json.taken, 'applied');
    assert.deepEqual(asked(t, n), ['/answer', '/state', '/save'], 'at no call more');
    const v = r.json.view;
    assert.equal(v.running, true);
    assert.equal(v.state.question.id, 2);
    assert.deepEqual(v.mine, ['Germans']);
    assert.equal(v.room.seats.germany.mine, true);
    assert.deepEqual(Object.keys(v).sort(), Object.keys(plain.json).sort(), 'the same things a look tells');
    assert.ok(!JSON.stringify(v).includes(BOB), 'and no more: nobody else\'s key');
    assert.ok(pokes.length > 0);
    assert.deepEqual(v.war, pokes.at(-1), 'the nudge the room sent with it tells nothing newer');
    const old = await t.json(ANN, 'answer', { id: 1, answer: { buy: {} }, log: 0, events: 0 });
    assert.equal(old.json.taken, 'duplicate');
    assert.equal(old.json.view, undefined);
    const two = await t.json(ANN, 'answer', { id: 2, answer: { done: true }, log: 0, events: 0 });
    assert.equal(two.json.taken, 'applied');
    assert.equal(two.json.view, undefined, 'a computer plays on: the page follows it by looking');
    for (const bad of [{ log: -1 }, { log: 1.5 }, { log: '0' }, { log: 0, events: -2 }, { log: 0, events: 'x' }]) {
      const no = await t.json(ANN, 'answer', { id: 3, answer: { done: true }, ...bad });
      assert.equal(no.status, 400, JSON.stringify(bad));
    }
  } finally { await t.close(); }
});

test('an answer sent without saying where the page\'s record ends comes back as it always did', async () => {
  const t = await started();
  try {
    const r = await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal(r.json.taken, 'applied');
    assert.equal(r.json.state.question.id, 2);
    assert.equal(r.json.view, undefined);
  } finally { await t.close(); }
});

test('several asks go to the program in one call from the page, and come back in order', async () => {
  const t = await started();
  try {
    const n = t.door().calls.length;
    const r = await t.json(ANN, 'ask', { id: 1, asks: [{ what: 'reach', from: 'Germany', units: { infantry: 2 } }, { what: 'reach', from: 'Germany', units: { armour: 1 }, id: 99 }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { id: 1, replies: [{ id: 1, reach: [] }, { id: 1, reach: [] }] });
    assert.deepEqual(t.door().calls.slice(n), ['/ask', '/ask']);
    assert.deepEqual(t.door().asks.slice(-2).sort((a, b) => (a.units.infantry ?? 0) - (b.units.infantry ?? 0)).reverse(),
      [{ id: 1, what: 'reach', from: 'Germany', units: { infantry: 2 } }, { id: 1, what: 'reach', from: 'Germany', units: { armour: 1 } }], 'each about the question the call names');
    const before = t.door().calls.length;
    for (const asks of [[], Array(17).fill({ what: 'reach' }), ['reach'], [null], { what: 'reach' }, 'reach']) {
      const no = await t.json(ANN, 'ask', { id: 1, asks });
      assert.equal(no.status, 400, JSON.stringify(asks).slice(0, 40));
    }
    assert.equal((await t.json(BOB, 'ask', { id: 1, asks: [{ what: 'reach' }] })).status, 403, 'only from whoever is asked');
    assert.equal(t.door().calls.length, before, 'none of those reached the program');
    const quiet = console.log; console.log = () => {};
    try {
      const no = await t.json(ANN, 'ask', { id: 1, asks: [{ what: 'reach' }, { what: 'broken' }] });
      assert.equal(no.status, 502, 'one the program trips over fails the lot');
      assert.equal(no.json.replies, undefined);
    } finally { console.log = quiet; }
  } finally { await t.close(); }
});

test('an ask of a program that has been put away wakes it, and is asked once more', async () => {
  const t = await started();
  try {
    await t.h.call('POST', `/games/${t.id}/down`, {});
    const r = await t.json(ANN, 'ask', { id: 1, what: 'reach' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { id: 1, reach: [] });
    assert.equal(t.h.started.length, 2, 'a fresh program, from the room\'s save');
    assert.deepEqual(t.door().calls.filter((p) => p === '/ask'), ['/ask']);
    const quiet = console.log; console.log = () => {};
    try {
      assert.equal((await t.json(ANN, 'ask', { id: 1, what: 'broken' })).status, 502, 'what the program itself trips over is passed on');
      assert.equal(t.h.started.length, 2, 'and starts nothing');
    } finally { console.log = quiet; }
  } finally { await t.close(); }
});

test('a player who opens a rested game is shown the board as the room last saw it, at once; the look after that wakes it', async () => {
  const t = await started();
  try {
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    await t.h.call('POST', `/games/${t.id}/down`, {});
    const r = await look(t, BOB, '&quick=1');
    assert.equal(r.status, 200);
    assert.equal(r.json.running, false);
    assert.equal(r.json.waking, true);
    assert.equal(r.json.state.question.id, 2, 'the game as it stood');
    assert.equal(r.json.state.question.seat, 'Germans');
    assert.deepEqual(r.json.state.log, [], 'without its record: the look that wakes it brings that');
    assert.deepEqual(r.json.mine, ['Russians']);
    assert.ok(r.json.room.seats.germany);
    assert.equal(t.h.started.length, 1, 'nothing was started for it');
    for (const who of [null, CAL]) {
      const s = await look(t, who, '&quick=1');
      assert.equal(s.json.asleep, true, 'someone with no seat is told it rests');
      assert.equal(s.json.state, null);
      assert.equal(s.json.waking, undefined);
    }
    assert.equal(t.h.started.length, 1);
    // a room that has left memory and come back still has the picture
    const { GameRoom } = await import('./site.mjs');
    const again = new GameRoom(t.entry.ctx, t.entry.room.env);
    const back = await (await again.fetch(new Request(`https://room/${t.id}/t/game?log=0&quick=1`, { headers: { 'x-gf-token': ANN } }))).json();
    assert.equal(back.waking, true);
    assert.equal(back.state.question.id, 2);
    assert.equal(t.h.started.length, 1);
    const live = await look(t, BOB);
    assert.equal(live.json.running, true);
    assert.equal(live.json.waking, undefined);
    assert.equal(live.json.state.question.id, 2);
    assert.equal(t.h.started.length, 2, 'the look that does not ask to be quick wakes it, as before');
    const awake = await look(t, BOB, '&quick=1');
    assert.equal(awake.json.running, true, 'a quick look at a game that is awake is a look like any other');
    assert.equal(awake.json.waking, undefined);
  } finally { await t.close(); }
});

test('a rested game the room has no picture of is woken by a quick look too', async () => {
  const t = await started();
  try {
    t.room.war.store.del('picture'); // a game from before pictures were kept
    await t.h.call('POST', `/games/${t.id}/down`, {});
    const r = await look(t, ANN, '&quick=1');
    assert.equal(r.json.running, true);
    assert.equal(r.json.state.question.id, 1);
    assert.equal(t.h.started.length, 2);
  } finally { await t.close(); }
});

test('the picture the room keeps follows the game, and is written only when the game has moved', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  try {
    const writes = () => t.entry.ctx.db.prepare("SELECT v FROM kv WHERE k = 't:picture'").all().length;
    const pic = () => t.room.war.store.get('picture');
    assert.equal(pic().question.seat, 'Germans', 'from the start of the war');
    let puts = 0;
    const put = t.room.war.store.put.bind(t.room.war.store);
    t.room.war.store.put = (k, v) => { if (k === 'picture') puts++; put(k, v); };
    await t.json(ANN, 'game'); await t.json(BOB, 'game'); await t.json(ANN, 'ask', { id: 1, what: 'reach' });
    assert.equal(puts, 0, 'looks and asks at a game that has not moved write nothing');
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    assert.equal(pic().question, null);
    assert.equal(pic().step.player, 'Americans', 'a computer\'s turn is pictured as it begins');
    assert.equal(puts, 1, 'written once for the answer');
    t.door().states[1] = q('Russians');
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.equal(pic().question.seat, 'Russians');
    assert.equal(puts, 2, 'and once more when the computer has finished');
    assert.equal(writes(), 1, 'one picture is kept, the newest');
  } finally { await t.close(); }
});

test('a game from before pictures were kept gets one at its next look, without having to move first', async () => {
  const t = await started();
  try {
    t.room.war.store.del('picture');
    const { GameRoom } = await import('./site.mjs');
    const again = new GameRoom(t.entry.ctx, t.entry.room.env); // the room as a new version of the server finds it
    const r = await again.fetch(new Request(`https://room/${t.id}/t/game?log=0`, { headers: { 'x-gf-token': ANN } }));
    assert.equal((await r.json()).running, true);
    assert.equal(again.war.store.get('picture')?.question.id, 1);
    let puts = 0;
    const put = again.war.store.put.bind(again.war.store);
    again.war.store.put = (k, v) => { if (k === 'picture') puts++; put(k, v); };
    await again.fetch(new Request(`https://room/${t.id}/t/game?log=0`, { headers: { 'x-gf-token': ANN } }));
    assert.equal(puts, 0, 'and it is not written again while the game stands still');
  } finally { await t.close(); }
});

// ---- from the review of 27 December
test('a page that sees a computer finish before the room does does not leave the room thinking the computer still plays', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  try {
    t.door().realLog = true; // the record counted as the Java program counts it
    t.room.war.followMs = 40;
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } });
    t.entry.ctx.alarm.at = null;
    await t.room.alarm(); // the room follows the computer
    assert.equal(t.room.war.last.busy, true);
    t.door().states[1] = { ...q('Russians'), log: ['a', 'b', 'c'] }; // the computer has finished, and Bob is asked
    assert.equal((await t.json(BOB, 'game')).json.state.question.seat, 'Russians'); // his page looks before the room is woken again
    t.entry.ctx.alarm.at = null;
    await t.room.alarm();
    assert.equal(t.room.war.last.busy, false, 'the room has seen it too');
    assert.equal(t.room.war.last.seat, 'Russians');
    assert.equal(t.room.turnKey(), '1:Russians');
    await t.room.wakeBot();
    assert.equal(t.entry.ctx.alarm.at, null, 'a person is asked: the room stops waking, and its program can rest');
  } finally { await t.close(); }
});

test('asks sent together reach the program two at a time, so that it stays free for anything else', async () => {
  const t = await started();
  try {
    t.door().askMs = 15;
    const r = await t.json(ANN, 'ask', { id: 1, asks: Array.from({ length: 7 }, (_, n) => ({ what: 'reach', n })) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.replies.map((x) => x.n), [0, 1, 2, 3, 4, 5, 6], 'in the order they were sent');
    assert.equal(t.door().mostAsks, 2, 'the program has four hands and takes asks one at a time: two are left for a look or an answer');
    const quiet = console.log; console.log = () => {};
    try {
      const n = t.door().asks.length;
      const no = await t.json(ANN, 'ask', { id: 1, asks: [{ what: 'broken' }, { what: 'reach' }, { what: 'reach' }, { what: 'reach' }, { what: 'reach' }, { what: 'reach' }] });
      assert.equal(no.status, 502);
      assert.ok(t.door().asks.length - n <= 3, `after one fails, no more are sent (${t.door().asks.length - n})`);
    } finally { console.log = quiet; }
  } finally { await t.close(); }
});

test('a battle fought with nobody looking is kept with the game: after its program was put away, a page is still told it blow by blow', async () => {
  const t = await started({ states: [q('Germans'), busy('Americans')] });
  try {
    const look = async (who, events) => (await t.get(`/api/games/${t.id}/t/game?log=0&events=${events}`, { 'x-gf-token': who })).json();
    await t.json(ANN, 'answer', { id: 1, answer: { buy: {} } }); // a computer plays on
    t.door().fight({ battle: 'b1', what: 'start', at: 'France' }, { battle: 'b1', what: 'dice', by: 'Americans', rolls: [{ value: 1, hitAt: 3, hit: true }], hits: 1 });
    t.door().states[1] = q('Russians');
    t.entry.ctx.alarm.at = null;
    await t.room.alarm(); // the room follows the computer; no page has looked
    await t.h.call('POST', `/games/${t.id}/down`, {});
    const got = await look(BOB, 0);
    assert.equal(t.h.started.length, 2, 'a fresh program, which knows nothing of that battle');
    assert.deepEqual(got.state.events.map((e) => [e.n, e.battle, e.what]), [[0, 'b1', 'start'], [1, 'b1', 'dice']]);
    assert.deepEqual(got.state.events[1].rolls, [{ value: 1, hitAt: 3, hit: true }], 'the faces as they were thrown');
    assert.deepEqual([got.state.eventsFrom, got.state.eventsNext], [0, 2]);
    t.door().fight({ battle: 'b2', what: 'start', at: 'Poland' }); // what the fresh program tells is counted on from there
    assert.deepEqual((await look(BOB, 2)).state.events.map((e) => [e.n, e.battle]), [[2, 'b2']]);
    const again = new GameRoom(t.entry.ctx, t.entry.room.env); // and a room that comes back to life has them all
    assert.deepEqual((await (await again.war.fetch('game', new Request('https://room/x/t/game?log=0&events=0'), BOB)).json()).state.events.map((e) => e.n), [0, 1, 2]);
  } finally { await t.close(); }
});

// ---- which rules file a game plays, and its house options (stage 5a, Task 6)
test('a game made now plays our Standard, with the host\'s house options as the engine\'s own', async () => {
  const t = await table();
  try {
    assert.equal(t.room.meta.file, 'standard');
    assert.equal(t.room.roomView(ANN).file, 'standard', 'and its pages are told');
    assert.equal(error(await t.ann.say({ t: 'settings', options: { bonuses: false, scramble: false } })), null);
    assert.equal(error(await t.ann.say({ t: 'start' })), null);
    assert.equal(t.door().startBodies[0].xml, 'standard.xml');
    assert.deepEqual(t.door().startBodies[0].options, { 'National Objectives': false, 'Scramble Rules In Effect': false, 'Tech Development': false });
  } finally { await t.close(); }
});

test('a game from before there was a choice has no file in its record, and starts on the one it was made for', async () => {
  const t = await table();
  try {
    delete t.room.meta.file;
    t.room.put('meta', t.room.meta);
    const room = t.entry.room = new GameRoom(t.entry.ctx, t.entry.room.env); // as the room finds its record when it is next woken
    assert.equal(room.roomView(ANN).file, 'balanced');
    assert.equal(error(await t.ann.say({ t: 'start' })), null);
    assert.equal(t.door().startBodies[0].xml, 'rules.xml');
    assert.deepEqual(t.door().startBodies[0].options, { 'Tech Development': false }, 'that file lets nobody switch its objectives off');
  } finally { await t.close(); }
});

test('a server that names no Standard file makes its games on the file it has', async () => {
  const t = await table({ vars: { ENGINE_STANDARD: undefined } });
  try {
    assert.equal(t.room.meta.file, 'balanced');
    assert.equal(error(await t.ann.say({ t: 'start' })), null);
    assert.equal(t.door().startBodies[0].xml, 'rules.xml');
  } finally { await t.close(); }
});

test('an ordinary game has no rules file, and a TripleA game\'s ruleset cannot be changed to one its file does not play', async () => {
  const plain = await created({}, { vars: {} });
  assert.equal(plain.entry.room.meta.file, undefined);
  assert.equal(plain.entry.room.roomView(HOST).file, null);
  const t = await table();
  try {
    await t.ann.say({ t: 'settings', rules: 'lhtr' });
    assert.equal(t.room.meta.rules, 'standard');
  } finally { await t.close(); }
});

test('the options cannot be changed in the seconds the war takes to start: the engine has been told them', async () => {
  const t = await table();
  try {
    const starting = t.ann.say({ t: 'start' });
    assert.match(error(await t.ann.say({ t: 'settings', options: { bonuses: false } })) ?? '', /already starting/);
    await starting;
    assert.equal(t.room.meta.started, true);
    assert.deepEqual(t.room.meta.options, {});
  } finally { await t.close(); }
});
