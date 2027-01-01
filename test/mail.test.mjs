// "It's your turn" emails (docs/superpowers/specs/2026-12-23-turn-emails-design.md): when one goes out, to whom, what it
// says, and how it is switched off. The server runs for real; the post office is a stand-in that keeps what it is given.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { created, join, site, worker, tables } from './site.mjs';
import { ORDER } from '../public/engine/powers.js';

const ANN = 'a'.repeat(32), BOB = 'b'.repeat(32), MIN = 60_000, HOME = 'https://front.example';
const real = Date.now;
let now, post, refuse;
const said = console.log; // the server writes a line for every email it tries; kept out of the test's own output
beforeEach(() => { now = Date.UTC(2026, 11, 24, 12); Date.now = () => now; post = []; refuse = null; console.log = () => {}; });
afterEach(() => { Date.now = real; console.log = said; });
const VARS = { MAIL_FROM: 'turns@front.example', SITE: HOME, EMAIL: { send: async (m) => { if (refuse) throw Object.assign(new Error(refuse), { code: refuse }); post.push(m); return { messageId: 'x' }; } } };

/** A war between Ann and Bob, both signed in. `bobs`: his nations. `bots`: the computer's. The rest are Ann's, who starts it. */
async function war({ bobs = ['ussr'], bots = [], vars = VARS, name = 'Friday night war' } = {}) {
  const s = await created({ name }, { vars });
  await s.env.ACCOUNTS.getByName(ANN).signIn({ name: 'Ann Lee', email: 'ann@example.com' });
  await s.env.ACCOUNTS.getByName(BOB).signIn({ name: 'Bob Ray', email: 'bob@example.com' });
  const ann = join(s.entry, 'h'.repeat(36), ANN), bob = join(s.entry, 'k'.repeat(36), BOB), { room } = s.entry;
  await ann.hello('Ann'); await bob.hello('Bob');
  for (const p of ORDER) if (bots.includes(p)) await ann.say({ t: 'bot', power: p, level: 'easy' }); else await (bobs.includes(p) ? bob : ann).say({ t: 'claim', power: p });
  await ann.say({ t: 'start' });
  const active = () => room.game.order[room.game.turn];
  /** Whoever is to move ends the turn. */
  const pass = async (who) => { const p = active(); for (let i = 0; i < 8 && active() === p; i++) await who.say({ t: 'act', seq: room.game.seq, action: { type: 'endPhase', confirm: true } }); assert.notEqual(active(), p); };
  /** Time goes by, and Cloudflare wakes the room whenever it asked for that. */
  const wait = async (ms) => {
    const end = now + ms, { alarm } = s.entry.ctx;
    while (alarm.at !== null && alarm.at <= end) { now = Math.max(now, alarm.at); alarm.at = null; await s.entry.room.alarm(); }
    now = end;
  };
  const key = () => `${room.game.round}:${room.game.turn}`;
  return { ...s, room, ann, bob, active, pass, wait, key };
}

test('a player who is away when their turn comes gets one email, ten minutes later', async () => {
  const w = await war();
  assert.equal(w.active(), 'germany');
  await w.pass(w.ann);
  assert.equal(w.active(), 'ussr');
  await w.wait(9 * MIN); assert.equal(post.length, 0, 'not at once: they may be on their way');
  await w.wait(2 * MIN); assert.equal(post.length, 1);
  const m = post[0];
  assert.equal(m.to, 'bob@example.com'); assert.deepEqual(m.from, { email: 'turns@front.example', name: 'Global Front 1940' });
  assert.match(m.subject, /your turn/i); assert.match(m.subject, /Soviet Union/); assert.match(m.subject, /Friday night war/);
  for (const body of [m.text, m.html]) {
    assert.ok(body.includes(`${HOME}/g/${w.id}`), 'the way to the game');
    assert.match(body, /Round 1/); assert.match(body, /Germany/, 'who moved last'); assert.match(body, /\/api\/emails\/off\?u=/);
    assert.ok(!body.includes('ann@example.com'));
  }
  await w.wait(3 * 24 * 60 * MIN); assert.equal(post.length, 1, 'and never a second for the same turn');
});

test('a page left open doesn\'t count, one that is touched does', async () => {
  const open = await war(); // Bob's page has been connected all along
  await open.pass(open.ann); await open.wait(11 * MIN);
  assert.equal(post.length, 1);
  const there = await war();
  await there.pass(there.ann); await there.bob.say({ t: 'seen', turn: there.key() }); await there.wait(60 * MIN);
  assert.equal(post.length, 1);
  const moved = await war(); // a page from before it could say so
  await moved.pass(moved.ann); await moved.bob.say({ t: 'act', seq: moved.room.game.seq, action: { type: 'endPhase', confirm: true } }); await moved.wait(60 * MIN);
  assert.equal(moved.active(), 'ussr'); assert.equal(post.length, 1);
});

test('only the player to move can say they have seen it, and only of this turn', async () => {
  const w = await war();
  const early = w.key();
  await w.pass(w.ann);
  for (const [who, turn] of [[w.ann, w.key()], [w.bob, early], [w.bob, undefined], [w.bob, {}]]) await who.say({ t: 'seen', turn });
  await w.wait(11 * MIN); assert.equal(post.length, 1);
});

test('going on to one\'s own next nation, past computers or not, sends nothing', async () => {
  const w = await war({ bobs: ['france'], bots: ['ussr', 'usa'] }); // Germany, then computers up to Japan, both Ann's
  await w.pass(w.ann); await w.wait(5000);
  assert.ok(!['germany', 'ussr'].includes(w.active()));
  await w.wait(60 * MIN); assert.equal(post.length, 0);
});

test('a game with one person in it sends nothing', async () => {
  const w = await war({ bobs: [], bots: ORDER.filter((p) => p !== 'germany') });
  await w.pass(w.ann); await w.wait(60 * MIN);
  assert.equal(w.active(), 'germany'); assert.equal(w.room.game.round, 2); assert.equal(post.length, 0);
});

test('computers between two people take their turns at once, and the next person hears of it', async () => {
  const w = await war({ bobs: ['ussr', 'uk'], bots: ['japan', 'usa', 'china'] });
  await w.pass(w.ann); // Bob is away, so an email to him is waiting
  await w.wait(1 * MIN); await w.pass(w.bob); // but here he is
  const { alarm } = w.entry.ctx;
  assert.ok(alarm.at <= now + 5000, 'the computer isn\'t held up by an email that was waiting');
  await w.wait(20_000); assert.equal(w.active(), 'uk', 'round to Bob again');
  await w.wait(60 * MIN); assert.equal(post.length, 0, 'who moved last himself');
  await w.pass(w.bob); // Italy is Ann's
  await w.wait(11 * MIN); assert.deepEqual(post.map((m) => m.to), ['ann@example.com']);
});

test('nothing goes to a seat that changed hands, was given to the computer, or when the war is over', async () => {
  const freed = await war(); await freed.pass(freed.ann); await freed.ann.say({ t: 'release', power: 'ussr' }); await freed.ann.say({ t: 'claim', power: 'ussr' }); await freed.wait(60 * MIN);
  const bot = await war({ bobs: ['ussr', 'uk'] }); await bot.pass(bot.ann); await bot.bob.leave(); await bot.ann.say({ t: 'standIn', power: 'ussr', level: 'easy' }); await bot.wait(60 * MIN);
  assert.notEqual(bot.active(), 'ussr', 'the computer has played');
  const over = await war(); await over.pass(over.ann); over.room.game = { ...over.room.game, winner: 'axis' }; await over.wait(60 * MIN);
  assert.deepEqual(post, []);
});

test('whoever starts the war knows, the others hear of the first turn', async () => {
  const w = await war({ bobs: ['germany'] });
  await w.wait(11 * MIN); assert.deepEqual(post.map((m) => m.to), ['bob@example.com']);
  assert.match(post[0].text, /has begun/);
  await war(); await w.wait(11 * MIN); assert.equal(post.length, 1);
});

test('a seat held without an account gets no email, and a server without a sender waits for nothing', async () => {
  const w = await war({ vars: {} });
  await w.pass(w.ann); assert.equal(w.entry.ctx.alarm.at, null);
  const s = await created({}, { vars: VARS }), ann = join(s.entry), bob = join(s.entry, 'k'.repeat(36));
  await ann.hello('Ann'); await bob.hello('Bob');
  for (const p of ORDER) await (p === 'ussr' ? bob : ann).say({ t: 'claim', power: p });
  await ann.say({ t: 'start' });
  for (let i = 0; i < 8 && s.entry.room.game.turn === 0; i++) await ann.say({ t: 'act', seq: s.entry.room.game.seq, action: { type: 'endPhase', confirm: true } });
  assert.equal(s.entry.room.game.turn, 1); assert.equal(s.entry.ctx.alarm.at, null);
  assert.equal(post.length, 0);
});

test('a game from before the emails sends none for the turn it was in', async () => {
  const w = await war({ bobs: ['germany'], vars: {} });
  Object.assign(w.room.env, VARS); // the new version arrives in the middle of Bob's turn
  await w.bob.hello('Bob'); await w.bob.say({ t: 'act', seq: w.room.game.seq, action: { type: 'endPhase', confirm: true } });
  await w.wait(60 * MIN); assert.equal(w.active(), 'germany'); assert.equal(post.length, 0);
  await w.pass(w.bob); assert.notEqual(w.entry.ctx.alarm.at, null, 'the next turn counts');
});

// ---------- the email itself ----------

test('a game\'s name can\'t smuggle anything into the email', async () => {
  const w = await war({ name: '<img src=x onerror=1>&\r\nBcc: eve@x.example' });
  await w.pass(w.ann); await w.wait(11 * MIN);
  const m = post[0];
  assert.doesNotMatch(m.subject, /[\r\n]/); assert.ok(!m.html.includes('<img')); assert.ok(m.html.includes('&lt;img')); assert.equal(m.to, 'bob@example.com');
});

test('mail programs are told how to unsubscribe, and that nobody wrote this by hand', async () => {
  const w = await war();
  await w.pass(w.ann); await w.wait(11 * MIN);
  const { headers } = post[0];
  assert.match(headers['List-Unsubscribe'], /^<https:\/\/front\.example\/api\/emails\/off\?u=[0-9a-f]{32}\.[0-9a-f]{48}>$/);
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click'); assert.equal(headers['Auto-Submitted'], 'auto-generated');
  const local = await war({ vars: { ...VARS, SITE: 'http://localhost:8790' } });
  await local.pass(local.ann); await local.wait(11 * MIN);
  assert.ok(!('List-Unsubscribe' in post[1].headers), 'which only takes https');
});

test('a sending that fails for a passing reason is tried again, three times in all; another is not', async () => {
  const w = await war();
  await w.pass(w.ann); refuse = 'E_RATE_LIMIT_EXCEEDED';
  await w.wait(11 * MIN); refuse = null; await w.wait(30 * MIN);
  assert.equal(post.length, 1);
  const never = await war(); let tries = 0;
  await never.pass(never.ann); never.entry.room.env.ACCOUNTS.getByName(BOB).env = { ...VARS, EMAIL: { send: async () => { tries++; throw Object.assign(new Error('x'), { code: 'E_INTERNAL_SERVER_ERROR' }); } } };
  await never.wait(24 * 60 * MIN); assert.equal(tries, 3);
  const gone = await war(); tries = 0;
  await gone.pass(gone.ann); gone.entry.room.env.ACCOUNTS.getByName(BOB).env = { ...VARS, EMAIL: { send: async () => { tries++; throw Object.assign(new Error('x'), { code: 'E_RECIPIENT_SUPPRESSED' }); } } };
  await gone.wait(24 * 60 * MIN); assert.equal(tries, 1);
});

test('nobody gets more than twenty a day', async () => {
  const s = site({ vars: VARS }), bob = s.env.ACCOUNTS.getByName(BOB);
  await bob.signIn({ name: 'Bob', email: 'bob@example.com' });
  const turn = { id: 'abcdefg', name: 'War', power: 'Italy', round: 2, after: 'Germany' };
  for (let i = 0; i < 25; i++) await bob.yourTurn(BOB, turn);
  assert.equal(post.length, 20);
  now += 25 * 60 * MIN; await bob.yourTurn(BOB, turn); assert.equal(post.length, 21);
});

test('what became of a turn email is written in the server\'s log, and never the address', async () => {
  const vars = { ...VARS, EMAIL: { send: async (m) => { if (refuse) throw Object.assign(new Error(refuse), { code: refuse }); post.push(m); return { messageId: '<id-1@front.example>' }; } } };
  const s = site({ vars }), bob = s.env.ACCOUNTS.getByName(BOB);
  await bob.signIn({ name: 'Bob', email: 'bob@example.com' });
  const turn = { id: 'abcdefg', name: 'War', power: 'Italy', round: 2, after: 'Germany' };
  const lines = [], log = console.log, error = console.error;
  console.log = console.error = (...a) => { lines.push(a.join(' ')); };
  try {
    assert.equal(await bob.yourTurn(BOB, turn), 'sent');
    refuse = 'E_RECIPIENT_SUPPRESSED'; assert.equal(await bob.yourTurn(BOB, turn), 'no'); refuse = null;
    await bob.setMail(false);
    assert.equal(await bob.yourTurn(BOB, turn), 'no');
  } finally { console.log = log; console.error = error; }
  assert.equal(lines.length, 3, 'one line for each try');
  assert.match(lines[0], /turn email/i); assert.ok(lines[0].includes('<id-1@front.example>'), 'the id Cloudflare gave it, to find it in their record');
  assert.match(lines[1], /wasn't sent/); assert.match(lines[1], /E_RECIPIENT_SUPPRESSED/);
  assert.match(lines[2], /turn email/i); assert.match(lines[2], /switched off/);
  assert.ok(!lines.join('\n').includes('bob@example.com'));
  // one more than a day allows: that too is said
  await bob.setMail(true); lines.length = 0;
  console.log = (...a) => { lines.push(a.join(' ')); };
  try { for (let i = 0; i < 20; i++) await bob.yourTurn(BOB, turn); } finally { console.log = log; }
  assert.match(lines.at(-1), /twenty/);
});

// ---------- switching off ----------

const ask = (s, path, init = {}) => worker.fetch(new Request(`${HOME}${path}`, init), s.env);
const offLink = () => post.at(-1).text.match(/\/api\/emails\/off\?u=\S+/)[0];

test('the link in an email switches them off with one button, for good', async () => {
  const w = await war();
  await w.pass(w.ann); await w.wait(11 * MIN);
  const link = offLink(), look = await ask(w, link);
  assert.equal(look.status, 200); assert.match(look.headers.get('content-type'), /html/); assert.match(await look.text(), /<form method="post"/);
  assert.equal(look.headers.get('referrer-policy'), 'no-referrer', 'the key stays here'); assert.equal(look.headers.get('cache-control'), 'no-store');
  assert.equal(await w.env.ACCOUNTS.getByName(BOB).mailOn(), true, 'looking changes nothing: mail scanners open links');
  const done = await ask(w, link, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(done.status, 200); assert.match(await done.text(), /off/i);
  assert.equal(await w.env.ACCOUNTS.getByName(BOB).mailOn(), false);
  await w.pass(w.bob); await w.pass(w.ann); // Japan
  for (let i = 0; i < 12 && w.active() !== 'ussr'; i++) await w.pass(w.ann);
  await w.wait(60 * MIN); assert.equal(post.length, 1, 'the next round too');
  await w.env.ACCOUNTS.getByName(BOB).signIn({ name: 'Bob Ray', email: 'bob@example.com' });
  assert.equal(await w.env.ACCOUNTS.getByName(BOB).mailOn(), false, 'and after signing in again');
});

test('a wrong key switches nothing off and leaves nothing behind', async () => {
  const w = await war();
  for (const u of [`${BOB}.${'0'.repeat(48)}`, `${BOB}.`, '', '../x', `${'9'.repeat(32)}.${'0'.repeat(48)}`]) {
    const r = await ask(w, `/api/emails/off?u=${u}`, { method: 'POST' });
    assert.equal(r.status, 404, u);
  }
  assert.equal(await w.env.ACCOUNTS.getByName(BOB).mailOn(), true);
  assert.deepEqual(tables(w.accounts.get('9'.repeat(32)).ctx), []);
});

test('the tick box needs a sign-in on our own page', async () => {
  const s = site({ vars: { ...VARS, GOOGLE_CLIENT_ID: 'id-1' } }), secret = await s.env.ACCOUNTS.getByName(BOB).signIn({ name: 'Bob', email: 'bob@example.com' });
  const cookie = `gf_session=${BOB}.${secret}`, set = (on, headers) => ask(s, '/api/emails', { method: 'POST', headers, body: JSON.stringify({ on }) });
  const me = async (headers) => (await ask(s, '/api/me', { headers })).json();
  assert.equal((await me({ cookie })).me.mail, true);
  assert.equal((await set(false, { origin: HOME })).status, 401);
  assert.equal((await set(false, { cookie, origin: 'https://evil.example' })).status, 403);
  assert.equal((await me({ cookie })).me.mail, true);
  assert.equal((await set(false, { cookie, origin: HOME })).status, 200); assert.equal((await me({ cookie })).me.mail, false);
  assert.equal((await set('yes', { cookie, origin: HOME })).status, 400);
  assert.equal((await set(true, { cookie, origin: HOME })).status, 200); assert.equal((await me({ cookie })).me.mail, true);
});

test('where no sender is set nothing is said about emails', async () => {
  const s = site({ vars: { GOOGLE_CLIENT_ID: 'id-1' } }), secret = await s.env.ACCOUNTS.getByName(BOB).signIn({ name: 'Bob', email: 'bob@example.com' });
  const on = await (await ask(s, '/api/me', { headers: { cookie: `gf_session=${BOB}.${secret}` } })).json(), guest = await (await ask(s, '/api/me')).json();
  assert.ok(!('mail' in on.me)); assert.equal(guest.mail, false);
  assert.equal((await (await ask({ env: { ...s.env, ...VARS } }, '/api/me')).json()).mail, true);
});
