// "Your games" on the home page, and taking one away (2026-12-24: "How does one delete a map that isn't completed?").
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { El } from './page.mjs';

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {};
const toasts = new El('div');
document.getElementById = () => toasts;
const { setTimeout: later } = globalThis;
globalThis.setTimeout = (f, ms) => { const t = later(f, ms); if (ms > 1000) t.unref(); return t; };
let sent, answers;
globalThis.fetch = async (url, init) => {
  sent.push([url, JSON.parse(init.body)]);
  const a = answers[url.split('/').at(-1)];
  if (a instanceof Error) throw a;
  return a();
};
const { yourGames, question } = await import('../public/js/yourgames.js');
const { recentGames } = await import('../public/js/net.js');
const { renderMissing } = await import('../public/js/lobby.js');

const MINE = [{ id: 'abcdefg', name: 'Ann\'s war' }, { id: 'bbbbbbb', name: 'Bob\'s war' }];
let asked, yes, went, reloads;
beforeEach(() => {
  Object.assign(store, { 'gf.token': 'browser-key-browser-key', 'gf.recent': JSON.stringify([{ id: 'abcdefg', name: 'Ann\'s war' }, { id: 'ccccccc', name: 'Three' }]) });
  sent = []; asked = []; yes = true; went = []; reloads = 0; toasts.replaceChildren();
  answers = { mine: () => Response.json({ host: true, others: [], plays: ['Germany'] }), delete: () => Response.json({ ok: true }), forget: () => Response.json({ ok: true }) };
});
const open = (mine = MINE) => {
  const box = yourGames((p) => went.push(p), { ask: async (...a) => { asked.push(a); return yes; }, reload: () => { reloads++; } });
  box.show(mine);
  const names = () => box.el.all.filter((e) => e.tag === 'a').map((a) => a.kids[0].text);
  const remove = (name) => box.el.all.find((e) => e.tag === 'button' && e.attrs['aria-label'] === `Remove ${name}`).on.click();
  return { box, names, remove };
};
const calls = () => sent.map(([u]) => u);

test('each game has a button of its own to remove it, beside the link that opens it', () => {
  const { box, names } = open();
  assert.deepEqual(names(), ['Ann\'s war', 'Bob\'s war', 'Three']);
  assert.equal(box.el.all.filter((e) => e.tag === 'button' && e.text === 'Remove').length, 3);
  assert.equal(box.el.all.filter((e) => e.tag === 'a').some((a) => a.all.some((e) => e.tag === 'button')), false, 'not inside the link');
  box.show([]); store['gf.recent'] = '[]'; box.show([]);
  assert.equal(box.el.hidden, true, 'no games, no list');
});

test('a game of one\'s own is deleted after a yes, and goes from the list and from this browser', async () => {
  const { names, remove } = open();
  await remove('Ann\'s war');
  assert.match(asked[0][0], /^Delete "Ann's war"\?/);
  assert.equal(asked[0][1], 'Delete game');
  assert.deepEqual(asked[0][3], { danger: true });
  assert.deepEqual(calls(), ['/api/games/abcdefg/mine', '/api/games/abcdefg/delete']);
  assert.deepEqual(sent[1][1], { token: 'browser-key-browser-key' });
  assert.deepEqual(names(), ['Bob\'s war', 'Three']);
  assert.deepEqual(recentGames().map((g) => g.id), ['ccccccc']);
});

test('after a no, nothing has happened', async () => {
  const { names, remove } = open();
  yes = false;
  await remove('Ann\'s war');
  assert.deepEqual(calls(), ['/api/games/abcdefg/mine']);
  assert.equal(names().length, 3);
});

test('somebody else\'s game is only removed from the list', async () => {
  const { names, remove } = open();
  answers.mine = () => Response.json({ host: false, others: ['Bob'], plays: ['Germany'] });
  await remove('Bob\'s war');
  assert.match(asked[0][0], /^Remove "Bob's war" from your list\?/);
  assert.equal(asked[0][1], 'Remove from my list');
  assert.deepEqual(calls(), ['/api/games/bbbbbbb/mine', '/api/games/bbbbbbb/forget']);
  assert.deepEqual(names(), ['Ann\'s war', 'Three']);
});

test('the question says who else it touches, and what becomes of one\'s seat', () => {
  const q = (is) => question('War', { host: false, others: [], plays: [], ...is }).text;
  assert.match(q({ host: true }), /can't be undone/);
  assert.doesNotMatch(q({ host: true }), /everybody|also/);
  assert.match(q({ host: true, others: ['Bob'] }), /Bob is in it too: it goes for everybody/);
  assert.match(q({ host: true, others: ['Bob', 'Cy', 'Di'] }), /Bob, Cy and Di are in it too/);
  assert.match(q({ others: ['Ann'] }), /goes on for the others/);
  assert.doesNotMatch(q({ others: ['Ann'] }), /seat|play/);
  assert.match(q({ plays: ['Germany', 'Italy'] }), /You still play Germany and Italy in it/);
});

test('a game that is already gone just leaves the list', async () => {
  const { names, remove } = open();
  answers.mine = () => new Response('No such game', { status: 404 });
  await remove('Three');
  assert.equal(asked.length, 0);
  assert.deepEqual(calls(), ['/api/games/ccccccc/mine', '/api/games/ccccccc/forget'], 'the account\'s list too');
  assert.deepEqual(names(), ['Ann\'s war', 'Bob\'s war']);
  assert.match(toasts.text, /already gone/);
});

test('when it fails the game stays on the list, with a word why', async () => {
  const { names, remove } = open();
  answers.delete = () => new Response('Only whoever made this game can delete it.', { status: 403 });
  await remove('Ann\'s war');
  assert.equal(names().length, 3);
  assert.match(toasts.text, /Only whoever made this game/);
  answers.mine = new TypeError('no network');
  await remove('Ann\'s war');
  assert.match(toasts.text, /can't be reached/);
  assert.equal(names().length, 3);
  assert.equal(recentGames().length, 2);
});

test('signed out since, in another tab: the page starts again', async () => {
  const { remove } = open();
  answers.mine = () => new Response('Sign in with Google to play.', { status: 401 });
  await remove('Ann\'s war');
  assert.equal(reloads, 1);
});

test('a link to a deleted game says that may be why; a page open when it happens knows it is', () => {
  const page = (...a) => { const app = new El('div'); renderMissing(app, 'abcdefg', () => {}, ...a); return app.text; };
  assert.match(page(), /No such game.*deleted/);
  assert.match(page(true), /This game was deleted/);
  assert.doesNotMatch(page(true), /copied wrong/);
});

test('a second press while the first is being answered does nothing more', async () => {
  const { remove } = open();
  await Promise.all([remove('Ann\'s war'), remove('Ann\'s war')]);
  assert.equal(calls().filter((u) => u.endsWith('delete')).length, 1);
});
