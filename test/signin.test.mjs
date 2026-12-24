// The box that offers "Sign in with Google" (public/js/account.js), and the list of games that comes with an account.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { El } from './page.mjs';

const store = { 'gf.token': 'browser-key-browser-key', 'gf.recent': JSON.stringify([{ id: 'ccccccc', name: 'Three' }]) };
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
const win = new EventTarget(); // the browser's window, for going offline and back
for (const f of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[f] = win[f].bind(win);
globalThis.window = globalThis;
const { accountBox, mergeGames, whoAmI, needsSignIn, onAccountChange } = await import('../public/js/account.js');
const { renderSignIn, renderHome } = await import('../public/js/home.js');

const GUEST = { google: 'id-1', nonce: 'n1', me: null, games: [] }, ANN = { google: 'id-1', me: { name: 'Ann Lee', email: 'ann@example.com' }, games: [{ id: 'abcdefg', name: 'War' }] };
let says, sent, asked, buttons;
globalThis.fetch = async (url, init) => {
  if (url === '/api/me') { asked++; if (says instanceof Error) throw says; return Response.json(says); }
  sent.push([url, init.body && JSON.parse(init.body)]);
  return answer(url);
};
let answer;
const toasts = new El('div');
document.getElementById = () => toasts;
const { setTimeout: later } = globalThis; // a message takes itself away after some seconds: the tests don't wait for that
globalThis.setTimeout = (f, ms) => { const t = later(f, ms); if (ms > 1000) t.unref(); return t; };
const settle = () => new Promise((r) => setTimeout(r, 5));
beforeEach(() => {
  says = GUEST; sent = []; asked = 0; buttons = []; toasts.replaceChildren(); document.head.replaceChildren();
  answer = () => Response.json({ ok: true });
  let how;
  globalThis.google = { accounts: { id: { initialize: (o) => { how = o; }, renderButton: (el) => { buttons.push({ el, ...how }); } } } };
});
/** The box, drawn; `google()` lets Google's script arrive. */
async function box(opts = {}) {
  const el = accountBox({ why: 'Keep your seats on every device.', ...opts });
  await settle();
  const google = async () => { for (const s of document.head.kids.filter((k) => k.tag === 'script')) s.on.load?.(); await settle(); };
  return { el, google, button: (text) => el.all.find((e) => e.tag === 'button' && e.text === text) };
}

test('where signing in isn\'t set up, or the server can\'t be asked, there is no box', async () => {
  says = { google: null, me: null, games: [] };
  assert.equal((await box()).el.hidden, true);
  says = new Error('offline');
  assert.equal((await box()).el.hidden, true);
  assert.equal(document.head.kids.length, 0, 'and Google is not asked for anything');
});

test('a guest is offered Google\'s own button, tied to the question the server asked', async () => {
  const { el, google } = await box();
  assert.equal(el.hidden, false); assert.match(el.text, /Keep your seats on every device/);
  await google();
  assert.equal(buttons.length, 1); assert.ok(el.has(buttons[0].el));
  assert.equal(buttons[0].client_id, 'id-1'); assert.equal(buttons[0].nonce, 'n1'); assert.ok(!buttons[0].auto_select, 'nobody is signed in without asking');
});

test('signing in sends Google\'s token to our server and shows who is signed in', async () => {
  const seen = [], { el, google } = await box({ show: (who) => seen.push(who.me?.name ?? null) });
  await google();
  says = ANN;
  await buttons[0].callback({ credential: 'a.b.c' }); await settle();
  assert.deepEqual(sent, [['/api/auth/google', { credential: 'a.b.c', token: 'browser-key-browser-key', games: ['ccccccc'] }]], 'with the games this browser knows');
  assert.match(el.text, /Ann Lee/); assert.match(el.text, /ann@example\.com/);
  assert.deepEqual(seen, [null, 'Ann Lee']);
});

test('a sign-in that fails says why and offers a fresh try', async () => {
  const { google } = await box();
  await google();
  answer = () => new Response('That sign-in didn\'t work. Try again.', { status: 401 });
  says = { ...GUEST, nonce: 'n2' };
  await buttons[0].callback({ credential: 'a.b.c' }); await settle();
  assert.match(toasts.text, /didn't work/);
  assert.equal(buttons.at(-1).nonce, 'n2');
});

test('the browser\'s other tabs hear of a sign-in and a sign-out, and of nothing else', async () => {
  let fresh = 0;
  const off = onAccountChange(() => { fresh++; }), other = (key) => globalThis.dispatchEvent(Object.assign(new Event('storage'), { key }));
  const { google } = await box(), told = () => { const was = store['gf.account']; delete store['gf.account']; return was; };
  await google(); told();
  answer = () => new Response('No.', { status: 401 });
  await buttons[0].callback({ credential: 'a.b.c' }); await settle();
  assert.equal(told(), undefined, 'a sign-in that failed changes nothing');
  answer = () => Response.json({ ok: true }); says = ANN;
  await buttons.at(-1).callback({ credential: 'a.b.c' }); await settle();
  assert.ok(told());
  await (await box()).button('Sign out').on.click(); await settle();
  assert.ok(told());
  other('gf.recent'); assert.equal(fresh, 0);
  other('gf.account'); assert.equal(fresh, 1); // a browser tells every tab but the one that wrote it
  off(); other('gf.account'); assert.equal(fresh, 1);
});

test('signing out goes back to the offer', async () => {
  says = ANN;
  const { el, button } = await box();
  says = GUEST;
  await button('Sign out').on.click(); await settle();
  assert.deepEqual(sent.map((s) => s[0]), ['/api/auth/out']);
  assert.match(el.text, /Keep your seats/);
});

test('the lobby starts afresh after signing in or out, so that the game learns of it', async () => {
  let fresh = 0;
  const done = () => { fresh++; }, { google } = await box({ done });
  await google();
  says = ANN;
  await buttons[0].callback({ credential: 'a.b.c' }); await settle();
  assert.equal(fresh, 1);
  await (await box({ done })).button('Sign out').on.click(); await settle();
  assert.equal(fresh, 2);
});

test('"Your games" shows the account\'s games first, then what only this browser knows', () => {
  const mine = [{ id: 'aaaaaaa', name: 'One' }, { id: 'bbbbbbb', name: 'Two' }], here = [{ id: 'ccccccc', name: 'Three' }, { id: 'aaaaaaa', name: 'Old name' }];
  assert.deepEqual(mergeGames(mine, here).map((g) => g.name), ['One', 'Two', 'Three']);
  assert.deepEqual(mergeGames([], here), here);
});

// ---------- the first screen (2026-12-23: "Make it sign in required... make that the first screen you see") ----------

test('whoever isn\'t signed in has to, except on a server where nobody can', async () => {
  assert.equal(needsSignIn(await whoAmI()), true);
  says = ANN;
  assert.equal(needsSignIn(await whoAmI()), false);
  says = { google: null, me: null, games: [] };
  assert.equal(needsSignIn(await whoAmI()), false, 'a server for test games');
  says = new Error('offline');
  assert.equal(needsSignIn(await whoAmI()), true, 'a server that can\'t be asked says nothing about who this is');
});

/** The first screen, drawn for what the server says now. */
async function first(opts = {}) {
  const app = new El('div'); let again = 0;
  const screen = renderSignIn(app, await whoAmI(), { again: () => { again++; }, ...opts });
  await settle();
  const google = async () => { for (const s of document.head.kids.filter((k) => k.tag === 'script')) s.on.load?.(); await settle(); };
  return { app, screen, google, again: () => again, button: (text) => app.all.find((e) => e.tag === 'button' && e.text === text) };
}

test('the first screen offers the sign-in and nothing else, and says what is kept', async () => {
  const { app, google, again } = await first();
  await google();
  assert.match(app.text, /Global Front 1940/); assert.match(app.text, /Sign in to play/);
  assert.match(app.text, /name, your email address/); assert.match(app.text, /never see your password/);
  assert.equal(app.all.filter((e) => ['form', 'input', 'a'].includes(e.tag)).length, 0, 'no way round it');
  assert.equal(asked, 1, 'the server is not asked twice');
  assert.equal(buttons.length, 1); assert.ok(app.has(buttons[0].el));
  says = ANN;
  await buttons[0].callback({ credential: 'a.b.c' }); await settle();
  assert.equal(again(), 1, 'and then the page opens as it was asked for');
});

test('someone who came by the link to a game is told they go on to it', async () => {
  assert.doesNotMatch((await first()).app.text, /link opens a game/);
  assert.match((await first({ game: true })).app.text, /link opens a game/);
});

test('without the server the first screen says so, and tries again when asked or when back online', async () => {
  says = new Error('offline');
  const { app, screen, again, button } = await first();
  assert.match(app.text, /can't be reached/); assert.equal(document.head.kids.length, 0, 'Google is not asked for');
  await button('Try again').on.click();
  assert.equal(again(), 1);
  globalThis.dispatchEvent(new Event('online'));
  assert.equal(again(), 2);
  screen.destroy();
  globalThis.dispatchEvent(new Event('online'));
  assert.equal(again(), 2, 'not once another screen is up');
});

test('when Google can\'t be reached the box says so and offers another try', async () => {
  const { accountBox: fresh } = await import('../public/js/account.js?google-not-loaded-yet');
  const el = fresh({}), button = (text) => el.all.find((e) => e.tag === 'button' && e.text === text);
  await settle();
  document.head.kids.find((k) => k.tag === 'script').on.error(); await settle();
  assert.match(el.text, /can't be reached/); assert.doesNotMatch(el.text, /without/, 'there is no playing without it');
  await button('Try again').on.click(); await settle();
  const script = document.head.kids.find((k) => k.tag === 'script');
  script.on.load(); await settle();
  assert.equal(buttons.length, 1);
});

// ---------- the "it's your turn" emails ----------

test('the account\'s box has a tick for the turn emails, where there are any', async () => {
  const tick = (el) => el.all.find((e) => e.tag === 'input');
  says = ANN;
  assert.equal(tick((await box()).el), undefined);
  says = { ...ANN, mail: true, me: { ...ANN.me, mail: false } };
  const { el } = await box(), t = tick(el);
  assert.match(el.text, /Email me when it's my turn/); assert.equal(t.checked, false);
  delete store['gf.account'];
  t.checked = true; await t.on.change({ target: t }); await settle();
  assert.deepEqual(sent, [['/api/emails', { on: true }]]); assert.equal(t.checked, true);
  assert.equal(store['gf.account'], undefined, 'nobody signed in or out, so the other tabs stay as they are');
  answer = () => new Response('Sign in with Google to play.', { status: 401 });
  t.checked = false; await t.on.change({ target: t }); await settle();
  assert.equal(t.checked, true, 'a change that didn\'t get through is taken back'); assert.match(toasts.text, /Sign in/);
});

test('the first screen says that there are turn emails, where there are', async () => {
  assert.doesNotMatch((await first()).app.text, /email you/);
  says = { ...GUEST, mail: true };
  assert.match((await first()).app.text, /email you when it's your turn, unless you switch that off/);
});

// ---------- the home page of someone who is signed in ----------

test('"Your games" comes right under your name, whether the page knew who you are or had to ask', async () => {
  const wrong = [], heard = (e) => wrong.push(e.message);
  process.on('unhandledRejection', heard);
  says = ANN;
  for (const known of [ANN, null]) {
    const app = new El('div');
    renderHome(app, () => {}, known); await settle();
    const at = (what) => { const i = app.text.indexOf(what); assert.ok(i >= 0, what); return i; };
    assert.ok(at('Ann Lee') < at('Your games') && at('Your games') < at('New game'), known ? 'known' : 'asked');
  }
  process.off('unhandledRejection', heard);
  assert.deepEqual(wrong, []);
});
