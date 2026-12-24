// Signing in with Google (src/auth.js, src/account.js): who is let in, who is not, and what an account keeps.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { site, created, join, tables, HOST } from './site.mjs';
import { verifyGoogle, forgetKeys } from '../src/auth.js';

const CLIENT = '1234-test.apps.googleusercontent.com', HOME = 'https://front.example', NOW = Date.now();
const b64 = (x) => Buffer.from(x).toString('base64url');
const pair = async () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const google = await pair(), other = await pair();
const jwk = async (k, kid) => ({ ...(await crypto.subtle.exportKey('jwk', k.publicKey)), kid, alg: 'RS256', use: 'sig' });

/** A token as Google makes them, with `claims` and `head` changed as asked. */
async function token(claims = {}, { key = google, head = {} } = {}) {
  const now = Math.floor(NOW / 1000);
  const text = `${b64(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head }))}.${b64(JSON.stringify({
    iss: 'https://accounts.google.com', aud: CLIENT, sub: '10769150350006150715113082367', email: 'ann@example.com', name: 'Ann Lee', nonce: 'n'.repeat(32), iat: now, exp: now + 3600, ...claims }))}`;
  return `${text}.${b64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(text))))}`;
}

let asks = 0, keys = [await jwk(google, 'k1')], life = 'public, max-age=20000';
globalThis.fetch = async (url) => {
  assert.equal(String(url), 'https://www.googleapis.com/oauth2/v3/certs', 'the server asks Google for its keys and nothing else');
  asks++;
  return Response.json({ keys }, { headers: { 'cache-control': life } });
};
beforeEach(async () => { asks = 0; keys = [await jwk(google, 'k1')]; life = 'public, max-age=20000'; forgetKeys(); });
const check = (t, more = {}) => verifyGoogle(t, { clientId: CLIENT, nonce: 'n'.repeat(32), now: NOW, ...more });

// ---------- Google's token ----------

test('a token Google made for us says who the person is', async () => {
  assert.deepEqual(await check(await token()), { sub: '10769150350006150715113082367', name: 'Ann Lee', email: 'ann@example.com' });
  assert.equal((await check(await token({ iss: 'accounts.google.com' }))).name, 'Ann Lee', 'Google signs its name both ways');
});

test('any other token is turned away', async () => {
  const now = Math.floor(NOW / 1000), good = await token(), [h, p, s] = good.split('.');
  const bad = {
    'made for another site': await token({ aud: 'someone-else.apps.googleusercontent.com' }),
    'made by somebody else': await token({ iss: 'https://accounts.evil.example' }),
    'run out': await token({ exp: now - 120 }),
    'from the future': await token({ iat: now + 4000, exp: now + 8000 }),
    'an answer to another question': await token({ nonce: 'm'.repeat(32) }),
    'without a question': await token({ nonce: undefined }),
    'about nobody': await token({ sub: undefined }),
    'signed with another key': await token({}, { key: other }),
    'naming a key Google does not have': await token({}, { head: { kid: 'k9' } }),
    'not signed': `${b64(JSON.stringify({ alg: 'none', kid: 'k1' }))}.${p}.`,
    'signed another way': await token({}, { head: { alg: 'HS256' } }),
    'altered': `${h}.${b64(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), sub: '1' }))}.${s}`,
    'cut short': `${h}.${p}`, 'nonsense': 'x.y.z', 'empty': '', 'not text': 7,
  };
  for (const [why, t] of Object.entries(bad)) await assert.rejects(check(t), /sign-in/i, why);
  await assert.rejects(check(good, { nonce: null }), /sign-in/i, 'no question was asked');
});

test('Google\'s keys are kept for as long as Google says, and asked for again when it changes them', async () => {
  await check(await token()); await check(await token());
  assert.equal(asks, 1);
  const later = NOW + 20_001_000, at = Math.floor(later / 1000);
  await check(await token({ iat: at, exp: at + 3600 }), { now: later });
  assert.equal(asks, 2, 'they had run out');
  keys = [await jwk(other, 'k2')];
  const fresh = await token({ iat: at + 90, exp: at + 3600 }, { key: other, head: { kid: 'k2' } });
  await check(fresh, { now: later + 90_000 });
  assert.equal(asks, 3, 'a new key');
  for (let i = 0; i < 5; i++) await assert.rejects(check(await token({ iat: at + 90, exp: at + 3600 }, { head: { kid: `made-up-${i}` } }), { now: later + 90_000 }));
  assert.equal(asks, 3, 'made-up names of keys do not send us back to Google each time');
});

test('when Google can\'t be reached, it is not asked again with every try', async () => {
  const real = globalThis.fetch;
  let tries = 0;
  try {
    for (const down of [() => new Response('', { status: 500 }), () => { throw new TypeError('no network'); }]) {
      forgetKeys(); tries = 0;
      globalThis.fetch = async () => { tries++; return down(); };
      for (let i = 0; i < 5; i++) await assert.rejects(check(await token()), (e) => !/didn't work/.test(e.message), 'that is not the player\'s fault');
      assert.equal(tries, 1);
    }
    globalThis.fetch = real;
    const later = NOW + 61_000;
    assert.equal((await check(await token(), { now: later })).name, 'Ann Lee', 'a minute later it is');
  } finally { globalThis.fetch = real; }
});

// ---------- signing in ----------

const cookies = (r) => Object.fromEntries(r.headers.getSetCookie().map((c) => [c.split('=')[0], c]));
const value = (c) => c.split(';')[0];
/** A browser: it keeps its cookies. */
function browser(s) {
  const jar = {};
  const keep = (r) => { for (const [k, c] of Object.entries(cookies(r))) { if (/max-age=0/i.test(c)) delete jar[k]; else jar[k] = value(c); } return r; };
  const headers = (more) => ({ cookie: Object.values(jar).join('; '), origin: HOME, 'content-type': 'application/json', ...more });
  const send = async (path, body, more) => keep(await s.env.fetchSite(new Request(`${HOME}${path}`, { method: 'POST', headers: headers(more), body: JSON.stringify(body) })));
  const me = async () => (keep(await s.get('/api/me', headers()))).json();
  const signIn = async (claims = {}, more, extra = {}) => { const { nonce } = await me(); return send('/api/auth/google', { credential: await token({ nonce, ...claims }), ...extra }, more); };
  return { jar, headers, send, me, signIn };
}
async function signSite(vars = { GOOGLE_CLIENT_ID: CLIENT }) {
  const s = site({ vars }), { worker } = await import('./site.mjs');
  s.env.fetchSite = (r) => worker.fetch(r, s.env);
  // a guest's game, from before everybody had to sign in
  s.post = (body) => worker.fetch(new Request(`${HOME}/api/games`, { method: 'POST', body: JSON.stringify(body) }), { ...s.env, GOOGLE_CLIENT_ID: '' });
  return s;
}

test('without a Google ID nobody is offered a sign-in, and none is taken', async () => {
  const s = await signSite({}), b = browser(s);
  assert.deepEqual(await b.me(), { google: null, mail: false, me: null, games: [] });
  assert.equal((await b.send('/api/auth/google', { credential: await token() })).status, 404);
});

test('signing in is remembered by the browser, in a cookie no script can read', async () => {
  const s = await signSite(), b = browser(s), before = await b.me();
  assert.equal(before.google, CLIENT); assert.equal(before.me, null); assert.ok(before.nonce.length >= 32);
  assert.equal((await b.me()).nonce, before.nonce, 'a second tab gets the same question');
  const r = await b.signIn();
  assert.equal(r.status, 200);
  const c = cookies(r).gf_session;
  for (const part of [/HttpOnly/i, /Secure/i, /SameSite=Lax/i, /Path=\//i, /Max-Age=\d{7,}/i]) assert.match(c, part);
  assert.deepEqual((await b.me()).me, { name: 'Ann Lee', email: 'ann@example.com' });
  assert.doesNotMatch(c, /1076915035/, 'the cookie does not carry Google\'s number for the person');
});

test('where signing in is set up, nobody makes, opens or looks up a game without it', async () => {
  const s = await signSite(), guest = browser(s), ann = browser(s), body = { name: 'War', rules: 'standard', token: LAPTOP };
  await guest.me();
  const no = await guest.send('/api/games', body);
  assert.equal(no.status, 401); assert.match(await no.text(), /sign in/i);
  assert.equal(s.rooms.size, 0, 'nothing was made');
  await ann.signIn();
  const { id } = await (await ann.send('/api/games', body)).json(), room = s.rooms.get(id).room, real = room.fetch;
  let reached = 0;
  room.fetch = (r) => { reached++; return real.call(room, r); };
  for (const what of ['ws', 'info']) {
    for (const headers of [guest.headers(), { origin: HOME }, {}, guest.headers({ 'x-gf-account': 'a'.repeat(32) }), ann.headers({ origin: 'https://evil.example' })]) {
      assert.equal((await s.get(`/api/games/${id}/${what}`, headers)).status, 401, what);
    }
  }
  assert.equal(reached, 0, 'the room never heard of them');
  assert.equal((await (await s.get(`/api/games/${id}/info`, ann.headers())).json()).name, 'War');
  await ann.send('/api/auth/out', {});
  assert.equal((await s.get(`/api/games/${id}/info`, ann.headers())).status, 401, 'nor after signing out');
});

test('a token is no use in another browser than the one that asked for it', async () => {
  const s = await signSite(), b = browser(s), thief = browser(s), { nonce } = await b.me(), credential = await token({ nonce });
  assert.equal((await thief.send('/api/auth/google', { credential })).status, 401, 'one that never asked');
  await thief.me();
  assert.equal((await thief.send('/api/auth/google', { credential })).status, 401, 'one that asked for itself');
  assert.equal((await b.send('/api/auth/google', { credential })).status, 200);
});

test('a page left open for days can still sign in', async () => {
  const s = await signSite(), r = await s.get('/api/me');
  assert.ok(+cookies(r).gf_once.match(/Max-Age=(\d+)/)[1] >= 7 * 86400);
});

test('a sign-in that is far too long is refused unread, and so is a flood of them', async () => {
  const s = await signSite(), big = new Request(`${HOME}/api/auth/google`, { method: 'POST', headers: { origin: HOME, 'content-length': '50000000' }, body: '{}' });
  big.text = () => assert.fail('it was read');
  assert.equal((await s.env.fetchSite(big)).status, 413);
  const keys = [];
  s.env.NEW_GAMES = { limit: async ({ key }) => { keys.push(key); return { success: keys.length < 3 }; } };
  const tries = [];
  for (let i = 0; i < 3; i++) tries.push((await browser(s).signIn()).status);
  assert.deepEqual(tries, [200, 200, 429]);
});

test('another website can neither sign a player in nor out', async () => {
  const s = await signSite(), b = browser(s);
  assert.equal((await b.signIn({}, { origin: 'https://evil.example' })).status, 403);
  await b.signIn();
  assert.equal((await b.send('/api/auth/out', {}, { origin: 'https://evil.example' })).status, 403);
  assert.ok((await b.me()).me, 'still signed in');
});

test('a made-up session is nobody, and leaves nothing behind', async () => {
  const s = await signSite();
  for (const c of [`gf_session=${'a'.repeat(32)}.${'b'.repeat(48)}`, 'gf_session=x', 'gf_session=../../etc', 'gf_session=']) {
    assert.equal((await (await s.get('/api/me', { cookie: c })).json()).me, null, c);
  }
  for (const a of s.accounts.values()) assert.deepEqual(tables(a.ctx), []);
});

test('signing out ends the session on the server, on this device only', async () => {
  const s = await signSite(), here = browser(s), there = browser(s);
  await here.signIn(); await there.signIn();
  const old = here.jar.gf_session;
  await here.send('/api/auth/out', {});
  assert.equal((await here.me()).me, null);
  assert.equal((await (await s.get('/api/me', { cookie: old })).json()).me, null, 'a copy of the cookie is no use either');
  assert.ok((await there.me()).me, 'the other device stays signed in');
});

test('a session ends 180 days after the last visit', async () => {
  const s = await signSite(), b = browser(s), day = 86_400_000, real = Date.now;
  await b.signIn();
  try {
    Date.now = () => NOW + 100 * day; assert.ok((await b.me()).me);
    Date.now = () => NOW + 270 * day; assert.ok((await b.me()).me, 'counted from the last visit');
    Date.now = () => NOW + 460 * day; assert.equal((await b.me()).me, null);
  } finally { Date.now = real; }
});

test('the server keeps only a fingerprint of a session', async () => {
  const s = await signSite(), b = browser(s);
  await b.signIn();
  const secret = b.jar.gf_session.split('.').at(-1);
  for (const a of s.accounts.values()) for (const t of tables(a.ctx)) assert.ok(!JSON.stringify(a.ctx.db.prepare(`SELECT * FROM ${t}`).all()).includes(secret), t);
});

// ---------- seats ----------

test('a room hears from the worker, and only the worker, which account a page is signed in to', async () => {
  const s = await signSite(), b = browser(s);
  await b.signIn();
  let heard;
  s.env.ROOMS = { idFromName: (n) => n, get: () => ({ fetch: async (r) => { heard = r.headers.get('x-gf-account'); return new Response('ok'); } }) };
  const open = (headers) => s.get('/api/games/abcdefg/ws', headers);
  await open(b.headers());
  assert.match(heard, /^[0-9a-f]{32}$/);
  await open(b.headers({ 'x-gf-account': 'a'.repeat(32) }));
  assert.notEqual(heard, 'a'.repeat(32), 'a claim from outside is dropped');
  s.env.GOOGLE_CLIENT_ID = ''; // a server for test games, where nobody has to sign in
  await open({ origin: HOME, 'x-gf-account': 'a'.repeat(32) });
  assert.equal(heard, null, 'there too');
  await open(b.headers({ origin: 'https://evil.example' }));
  assert.equal(heard, null, 'a page of another website is nobody');
});

const ACCT = 'c'.repeat(32), PHONE = 'p'.repeat(36), LAPTOP = 'l'.repeat(36);
const seats = (msgs) => msgs.findLast((m) => m.t === 'state').room;

test('an account\'s seat is there on every device it signs in on', async () => {
  const { entry } = await created(), laptop = join(entry, LAPTOP, ACCT), phone = join(entry, PHONE, ACCT);
  await laptop.hello('Ann'); await laptop.say({ t: 'claim', power: 'uk' });
  assert.equal(seats(await phone.hello('Ann')).seats.uk.mine, true);
  assert.equal(seats(await join(entry, LAPTOP).hello('Bob')).seats.uk.mine, false, 'the browser\'s own key no longer opens it');
});

test('seats taken before signing in come along, and so does being the host', async () => {
  const { entry } = await created(), guest = join(entry, HOST);
  await guest.hello('Ann');
  for (const power of ['germany', 'japan']) await guest.say({ t: 'claim', power });
  const now = seats(await join(entry, HOST, ACCT).hello('Ann'));
  assert.ok(now.seats.germany.mine && now.seats.japan.mine && now.isHost);
  const other = seats(await join(entry, PHONE, ACCT).hello('Ann'));
  assert.ok(other.seats.germany.mine && other.isHost, 'and on the phone');
});

test('a seat the computer is keeping warm comes along too', async () => {
  const { entry } = await created(), host = join(entry), guest = join(entry, LAPTOP);
  await host.hello(); await guest.hello('Ann');
  await guest.say({ t: 'claim', power: 'uk' }); await host.say({ t: 'claim', power: 'usa' });
  for (const power of ['germany', 'ussr', 'japan', 'china', 'italy', 'anzac', 'france']) await host.say({ t: 'bot', power, level: 'easy' });
  await host.say({ t: 'start' }); await guest.leave();
  await host.say({ t: 'standIn', power: 'uk', level: 'easy' });
  assert.equal(seats(await join(entry, LAPTOP, ACCT).hello('Ann')).seats.uk.yours, true);
});

test('a browser key that looks like an account is refused', async () => {
  const { entry } = await created(), ann = join(entry, LAPTOP, ACCT);
  await ann.hello('Ann'); await ann.say({ t: 'claim', power: 'uk' });
  const thief = await join(entry, `acct:${ACCT}`).hello('Ann');
  assert.equal(thief.at(-1).t, 'error');
  const game = await created({ token: `acct:${ACCT}` });
  assert.equal(game.entry.room.meta.host, null, 'nor can it make a game in the account\'s name');
});

test('a game made while signed in belongs to the account', async () => {
  const s = await signSite(), b = browser(s);
  await b.signIn();
  const { id } = await (await b.send('/api/games', { name: 'Signed war', rules: 'standard', token: LAPTOP })).json();
  assert.match(s.rooms.get(id).room.meta.host, /^acct:[0-9a-f]{32}$/);
});

test('an account lists the games it has a seat in or hosts, the latest first', async () => {
  const s = await signSite(), b = browser(s);
  await b.signIn();
  const acct = [...s.accounts.keys()][0], made = [];
  for (const name of ['First war', 'Second war']) made.push((await (await s.post({ name, rules: 'standard', token: HOST })).json()).id);
  const page = (id) => join(s.rooms.get(id), LAPTOP, acct);
  const [one, two] = made.map(page);
  await one.hello('Ann'); await two.hello('Ann');
  assert.deepEqual((await b.me()).games, [], 'looking on is not playing');
  await one.say({ t: 'claim', power: 'uk' }); await new Promise((r) => setTimeout(r, 5)); await two.say({ t: 'claim', power: 'uk' });
  assert.deepEqual((await b.me()).games.map((g) => [g.id, g.name]), [[made[1], 'Second war'], [made[0], 'First war']]);
  await two.say({ t: 'release', power: 'uk' });
  assert.deepEqual((await b.me()).games.map((g) => g.id), [made[0]], 'a seat given up is gone from the list');
});

test('on a new device a player keeps the name their seat has', async () => {
  const { entry } = await created(), laptop = join(entry, LAPTOP, ACCT), phone = join(entry, PHONE, ACCT);
  await laptop.hello('Ann'); await laptop.say({ t: 'claim', power: 'uk' });
  await phone.hello('');
  assert.equal((await phone.say({ t: 'chat', text: 'hi' })).at(-1).line.name, 'Ann');
});

test('signing in brings along every game this browser holds a seat in, without opening them', async () => {
  const s = await signSite(), b = browser(s), made = [];
  for (const name of ['Mine', 'Hosted by me', 'Someone else\'s']) made.push((await (await s.post({ name, rules: 'standard', token: name === 'Hosted by me' ? LAPTOP : HOST })).json()).id);
  const tab = join(s.rooms.get(made[0]), LAPTOP);
  await tab.hello('Ann'); await tab.say({ t: 'claim', power: 'uk' });
  tab.say({ t: 'who' });
  assert.equal((await b.signIn({}, {}, { token: LAPTOP, games: made })).status, 200);
  assert.deepEqual((await b.me()).games.map((g) => g.name).sort(), ['Hosted by me', 'Mine']);
  assert.equal(seats(await tab.say({ t: 'who' })).seats.uk.mine, true, 'a page that is open already keeps its seat');
  await tab.say({ t: 'claim', power: 'usa' });
  assert.match(s.rooms.get(made[0]).room.meta.seats.usa.token, /^acct:/);
});

test('a nonsense list of games does no harm', async () => {
  const s = await signSite();
  for (const games of [7, 'abcdefg', [null, {}, '../info', 'ABCDEFG!'], ['zzzzzzz'], Array(60).fill('zzzzzzz')]) {
    assert.equal((await browser(s).signIn({}, {}, { token: LAPTOP, games })).status, 200);
  }
  assert.equal((await browser(s).signIn({}, {}, { token: LAPTOP, games: Array(5000).fill('zzzzzzz') })).status, 413, 'nor does an endless one');
  assert.deepEqual([...s.rooms.keys()], ['zzzzzzz']);
  assert.deepEqual(tables(s.rooms.get('zzzzzzz').ctx), [], 'a game that never was leaves nothing behind');
});

test('an account\'s name is no key: another account can\'t bring its seats along', async () => {
  const s = await signSite(), ann = browser(s), eve = browser(s);
  await ann.signIn();
  const id = [...s.accounts.keys()][0], { id: game } = await (await ann.send('/api/games', { name: 'War', rules: 'standard', token: LAPTOP })).json();
  await eve.signIn({ sub: '666' }, {}, { token: `acct:${id}`, games: [game] });
  assert.equal(s.rooms.get(game).room.meta.host, `acct:${id}`);
  assert.deepEqual((await eve.me()).games, []);
});

test('signing in looks into eight games at most', async () => {
  const s = await signSite();
  await browser(s).signIn({}, {}, { token: LAPTOP, games: Array.from({ length: 12 }, (_, i) => `aaaaaa${'abcdefghijkl'[i]}`) });
  assert.equal(s.rooms.size, 8);
});

test('signing out takes the account\'s seats out of the hands of every page still open', async () => {
  const s = await signSite(), here = browser(s), there = browser(s);
  await here.signIn(); await there.signIn();
  const acct = [...s.accounts.keys()][0], { id } = await (await here.send('/api/games', { name: 'War', rules: 'standard', token: LAPTOP })).json();
  const tab = join(s.rooms.get(id), LAPTOP, acct), guest = join(s.rooms.get(id), PHONE);
  let closed = 0; tab.ws.close = () => { closed++; };
  await tab.hello('Ann'); await guest.hello('Bob');
  await s.env.fetchSite(new Request(`${HOME}/api/auth/out`, { method: 'POST', headers: { origin: HOME, cookie: `gf_session=${acct}.${'0'.repeat(48)}` } }));
  assert.equal(closed, 0, 'not on the word of someone with a made-up session');
  await here.send('/api/auth/out', {});
  assert.equal(closed, 1);
  assert.equal((await tab.say({ t: 'claim', power: 'uk' })).at(-1).t, 'error');
  assert.equal((await guest.say({ t: 'claim', power: 'uk' })).at(-1).t, 'state', 'nobody else is disturbed');
});

test('a lobby open without a seat follows its player\'s sign-in too', async () => {
  const { entry, id, ...s } = await created({ token: PHONE }), tab = join(entry, LAPTOP);
  await tab.hello('Ann');
  await entry.room.fetch(new Request(`https://room/${id}/bring`, { method: 'POST', headers: { 'x-gf-account': ACCT }, body: JSON.stringify({ token: LAPTOP }) }));
  await tab.say({ t: 'claim', power: 'uk' });
  assert.equal(entry.room.meta.seats.uk.token, `acct:${ACCT}`);
});

test('someone the computer stood in for comes back under their own name', async () => {
  const { entry } = await created(), host = join(entry), ann = join(entry, LAPTOP, ACCT);
  await host.hello(); await ann.hello('Ann');
  await ann.say({ t: 'claim', power: 'uk' }); await host.say({ t: 'claim', power: 'usa' });
  for (const power of ['germany', 'ussr', 'japan', 'china', 'italy', 'anzac', 'france']) await host.say({ t: 'bot', power, level: 'easy' });
  await host.say({ t: 'start' }); await ann.leave();
  await host.say({ t: 'standIn', power: 'uk', level: 'easy' });
  const phone = join(entry, PHONE, ACCT);
  await phone.hello(''); await phone.say({ t: 'back' });
  assert.equal(entry.room.meta.seats.uk.name, 'Ann');
});

/** A signed-in player with a seat in a game of somebody else's. */
async function seated() {
  const s = await signSite(), b = browser(s);
  await b.signIn();
  const acct = [...s.accounts.keys()][0], { id } = await (await s.post({ name: 'War', rules: 'standard', token: HOST })).json(), entry = s.rooms.get(id);
  const host = join(entry), ann = join(entry, LAPTOP, acct);
  await host.hello(); await ann.hello('Ann'); await ann.say({ t: 'claim', power: 'uk' });
  const names = async () => (await b.me()).games.map((g) => g.name);
  return { s, b, acct, entry, host, ann, names };
}

test('the list follows what others do: a seat the host frees, and a new name for the game', async () => {
  const { host, names } = await seated();
  await host.say({ t: 'settings', name: 'Better war' });
  assert.deepEqual(await names(), ['Better war']);
  await host.say({ t: 'release', power: 'uk' });
  assert.deepEqual(await names(), []);
});

test('a game stays on the list while the computer keeps the seat warm, and opening it puts it back', async () => {
  const { s, acct, entry, host, ann, names } = await seated();
  await host.say({ t: 'claim', power: 'usa' });
  for (const power of ['germany', 'ussr', 'japan', 'china', 'italy', 'anzac', 'france']) await host.say({ t: 'bot', power, level: 'easy' });
  await host.say({ t: 'start' }); await ann.leave();
  await host.say({ t: 'standIn', power: 'uk', level: 'easy' });
  await s.accounts.get(acct).dropGame(entry.room.meta.id);
  assert.deepEqual(await names(), []);
  await join(entry, PHONE, acct).hello('Ann');
  assert.deepEqual(await names(), ['War']);
});

test('an account keeps its twenty latest sessions and lists its forty latest games', async () => {
  const s = await signSite(), first = browser(s), real = Date.now;
  await first.signIn();
  const account = [...s.accounts.values()][0];
  try {
    for (let i = 1; i <= 41; i++) { Date.now = () => NOW + 3_600_000 + i * 1000; await account.noteGame({ id: `g${i}`, name: `Game ${i}` }); if (i <= 20) await account.signIn({ name: 'Ann Lee', email: '' }); }
    assert.ok(await account.visit(await account.signIn({ name: 'Ann Lee', email: '' })), 'never the newest');
  } finally { Date.now = real; }
  assert.equal((await first.me()).me, null, 'the oldest went');
  const games = await account.games();
  assert.equal(games.length, 40); assert.equal(games[0].id, 'g41');
});
