// Deleting a game, or taking it off one's own list (2026-12-24: "How does one delete a map that isn't completed?").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameRoom, site, created, join, tables, HOST } from './site.mjs';
import { ORDER } from '../public/engine/powers.js';

const GUEST = 'g'.repeat(36), ANN = 'a'.repeat(32), BOB = 'b'.repeat(32);
/** Ask as the home page does. `cookie`: a session, for somebody signed in. */
const ask = (s, id, what, { token = HOST, cookie, origin = 'https://front.example' } = {}) => s.send(`/api/games/${id}/${what}`, { token }, { origin, ...(cookie && { cookie }) });
/** A game that Host has made and started, with Guest as Germany and a computer in every other seat but Japan, which is Host's. */
async function war() {
  const g = await created(), host = join(g.entry), guest = join(g.entry, GUEST);
  await host.hello(); await guest.hello('Guest');
  await guest.say({ t: 'claim', power: 'germany' });
  await host.say({ t: 'claim', power: 'japan' });
  for (const power of ORDER.filter((p) => !['germany', 'japan'].includes(p))) await host.say({ t: 'bot', power, level: 'easy' });
  await host.say({ t: 'start' });
  assert.ok(g.entry.room.game);
  return { ...g, host, guest };
}
/** Two people with accounts, Ann's game with Bob in it. */
async function signedIn() {
  const s = site({ vars: { GOOGLE_CLIENT_ID: 'x' } }), who = {};
  for (const [id, name] of [[ANN, 'Ann'], [BOB, 'Bob']]) who[name] = `gf_session=${id}.${await s.env.ACCOUNTS.getByName(id).signIn({ name, email: `${name}@example.com` })}`;
  const r = await s.post({ name: 'Ann\'s war' }, { origin: 'https://front.example', cookie: who.Ann }), { id } = await r.json(), entry = s.rooms.get(id);
  const ann = join(entry, HOST, ANN), bob = join(entry, GUEST, BOB);
  await ann.hello('Ann'); await bob.hello('Bob');
  await bob.say({ t: 'claim', power: 'uk' });
  const lists = async () => [await s.accounts.get(ANN).games(), await s.accounts.get(BOB).games()].map((l) => l.map((g) => g.id));
  assert.deepEqual(await lists(), [[id], [id]]);
  return { s, id, entry, who, ann, bob, lists };
}

test('before anything goes, the page learns what removing the game would mean', async () => {
  const g = await war();
  assert.deepEqual(await (await ask(g, g.id, 'mine')).json(), { host: true, others: ['Guest'], plays: ['Japan'] });
  assert.deepEqual(await (await ask(g, g.id, 'mine', { token: GUEST })).json(), { host: false, others: ['Host'], plays: ['Germany'] });
  assert.deepEqual(await (await ask(g, g.id, 'mine', { token: 'x'.repeat(36) })).json(), { host: false, others: ['Guest', 'Host'].sort(), plays: [] });
  assert.ok(g.entry.room.game, 'asking changes nothing');
});

test('whoever made a game can delete it: nothing of it is kept, and its open pages are closed', async () => {
  const g = await war(), closed = [];
  for (const p of [g.host, g.guest]) p.ws.close = (code) => closed.push(code);
  g.entry.ctx.alarm.at = Date.now() + 1000; // a computer's turn, or an email, was coming
  assert.equal((await ask(g, g.id, 'delete')).status, 200);
  assert.deepEqual(closed, [4004, 4004]);
  assert.deepEqual(tables(g.entry.ctx), []);
  assert.equal(g.entry.ctx.alarm.at, null);
  assert.equal((await g.get(`/api/games/${g.id}/info`)).status, 404);
  assert.equal(new GameRoom(g.entry.ctx, {}).meta, null, 'nor does the room find it when it starts again');
});

test('what still arrives for a game that has just been deleted is harmless', async () => {
  const g = await war();
  await ask(g, g.id, 'delete');
  assert.deepEqual(await g.guest.say({ t: 'chat', text: 'hello?' }), []);
  await g.guest.leave();
  await g.entry.room.webSocketError(g.host.ws);
  await g.entry.room.alarm();
  assert.deepEqual(tables(g.entry.ctx), []);
  assert.equal(g.entry.ctx.alarm.at, null);
  for (const what of ['mine', 'delete']) assert.equal((await ask(g, g.id, what)).status, 404);
});

test('nobody else can delete it', async () => {
  const g = await war();
  for (const token of [GUEST, 'x'.repeat(36), 'short', null, { big: 1 }]) assert.equal((await ask(g, g.id, 'delete', { token })).status, 403, String(token));
  assert.equal((await ask(g, g.id, 'delete', { origin: 'https://evil.example' })).status, 403, 'nor a page of somebody else\'s, in the host\'s own browser');
  g.env.ASSETS = { fetch: async () => new Response('the page') };
  assert.equal(await (await g.get(`/api/games/${g.id}/delete`)).text(), 'the page', 'nor a link');
  assert.ok(g.entry.room.game);
});

test('a game nobody is known to have made isn\'t anybody\'s to delete', async () => {
  const { id, entry, ...g } = await created({ token: null });
  assert.equal(entry.room.meta.host, null);
  assert.equal((await ask(g, id, 'delete', { token: null })).status, 403);
});

test('with accounts: a deleted game goes from everybody\'s list', async () => {
  const { s, id, who, lists } = await signedIn();
  assert.equal((await ask(s, id, 'delete', { cookie: who.Bob, token: HOST.toUpperCase() })).status, 403, 'Bob didn\'t make it');
  assert.equal((await ask(s, id, 'delete', { cookie: who.Ann, token: null })).status, 200);
  assert.deepEqual(await lists(), [[], []]);
});

test('with accounts: taking a game off one\'s own list leaves the game, the seat and the others alone; opening it again brings it back', async () => {
  const { s, id, entry, who, bob, lists } = await signedIn();
  assert.deepEqual(await (await ask(s, id, 'mine', { cookie: who.Bob })).json(), { host: false, others: [], plays: ['United Kingdom'] });
  assert.equal((await ask(s, id, 'forget', { cookie: who.Bob })).status, 200);
  assert.deepEqual(await lists(), [[id], []]);
  assert.equal(entry.room.meta.seats.uk.name, 'Bob');
  await bob.hello('Bob');
  assert.deepEqual(await lists(), [[id], [id]]);
});

test('where signing in is asked for, nothing of this works without it', async () => {
  const { s, id, entry } = await signedIn();
  for (const what of ['mine', 'delete', 'forget']) assert.equal((await ask(s, id, what)).status, 401, what);
  assert.ok(entry.room.meta);
});

test('a game made before its maker signed in is theirs to delete afterwards', async () => {
  const s = site(), r = await s.post({ name: 'Old war', token: HOST }), { id } = await r.json();
  const cookie = `gf_session=${ANN}.${await s.env.ACCOUNTS.getByName(ANN).signIn({ name: 'Ann', email: 'ann@example.com' })}`;
  assert.equal((await (await ask(s, id, 'mine', { cookie })).json()).host, true);
  assert.equal((await ask(s, id, 'delete', { cookie })).status, 200);
});

test('an odd request doesn\'t crash the server', async () => {
  const g = await war();
  for (const body of ['null', '5', '[]', 'not json', '']) assert.equal((await g.send(`/api/games/${g.id}/delete`, body, { origin: 'https://front.example' })).status, 403, body);
  assert.equal((await g.send(`/api/games/${g.id}/delete`, { token: 'x'.repeat(9000) }, {})).status, 413);
  assert.equal((await g.send('/api/games/zzzzzzz/mine', { token: HOST }, {})).status, 404);
  assert.deepEqual(tables(g.rooms.get('zzzzzzz').ctx), [], 'asking about a game that never was stores nothing');
});
