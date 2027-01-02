// The lobby and the log keep a player's place while others are busy (code review, 2026-12-22): a name being typed, an
// open list and the spot being read in the log are left alone when a seat is claimed or a line comes in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { El } from './page.mjs';

globalThis.localStorage = { getItem: () => 'Ada', setItem() {} };

const { renderLobby } = await import('../public/js/lobby.js');
const { follow } = await import('../public/js/feed.js');
const { ORDER } = await import('../public/engine/powers.js');

function lobby(over = {}) {
  const sent = [], room = { id: 'abcdefg', send: async (m) => { sent.push(m); }, room: { name: 'Test war', rules: 'standard', options: {}, isHost: true, seats: Object.fromEntries(ORDER.map((p) => [p, null])), ...over } };
  const app = new El('div'), screen = renderLobby(app, room, () => {});
  screen.update();
  const find = (label) => app.all.find((e) => e.attrs['aria-label'] === label);
  const button = (text, i = 0) => app.all.filter((e) => e.tag === 'button' && e.text === text)[i];
  const claim = (p, name = 'Bo', mine = false) => { room.room = { ...room.room, seats: { ...room.room.seats, [p]: { name, mine, online: true } } }; screen.update(); };
  const rulesets = () => app.all.find((e) => e.tag === 'select' && /Tournament Rules/.test(e.text));
  return { app, room, screen, sent, find, button, claim, rulesets };
}

test('a name being typed in the lobby stays when somebody else claims a seat', () => {
  const { app, find, claim } = lobby();
  const name = find('Your name');
  name.value = 'Ada Lovel';
  claim('japan');
  assert.equal(find('Your name'), name, 'the same box, so it keeps the cursor too');
  assert.equal(name.value, 'Ada Lovel');
  assert.match(app.text, /1 of 9 nations claimed/);
  assert.match(app.text, /Bo/);
});

test('only the seat that changed is drawn again, so a click on another one lands', () => {
  const { app, button, claim } = lobby();
  const germany = button('Claim');
  claim('japan');
  assert.ok(app.has(germany));
  assert.equal(app.all.filter((e) => e.tag === 'button' && e.text === 'Claim').length, 8);
});

test('the host\'s settings are drawn again only when they change', () => {
  const { app, room, screen, claim, rulesets } = lobby();
  const list = rulesets();
  claim('japan');
  assert.ok(app.has(list), 'an open list isn\'t closed by a claim');
  room.room = { ...room.room, rules: 'lhtr' };
  screen.update();
  assert.ok(!app.has(list));
  assert.match(app.text, /Tournament Rules/);
});

test('a setting that couldn\'t be sent goes back to what the game has', async () => {
  globalThis.document.getElementById = () => new El('div'); // the toast's box
  const { app, room, rulesets } = lobby();
  room.send = async () => { throw new Error('Reconnecting…'); };
  const list = rulesets();
  await list.on.change({ target: { value: 'lhtr' } });
  await new Promise((r) => setImmediate(r));
  assert.ok(!app.has(list), 'drawn again');
});

test('the war can start once every nation is claimed, and only the host is offered it', () => {
  const { button, claim } = lobby();
  assert.equal(button('Start the war').disabled, true);
  for (const p of ORDER) claim(p, 'Ada', true);
  assert.equal(button('Start the war').disabled, false);
  assert.equal(lobby({ isHost: false }).button('Start the war'), undefined);
});

test('the host can give a seat to the computer at three levels, change the level and free it', async () => {
  const { app, room, screen, sent, find } = lobby();
  const pick = find('Computer player for Japan');
  assert.deepEqual(pick.all.filter((e) => e.tag === 'option').map((o) => o.text), ['Computer…', 'Easy', 'Normal', 'Hard']);
  await pick.on.change({ target: { value: 'normal' } });
  assert.deepEqual(sent.at(-1), { t: 'bot', power: 'japan', level: 'normal' });
  room.room = { ...room.room, seats: { ...room.room.seats, japan: { name: 'Computer (Normal)', mine: false, online: true, bot: 'normal' } } };
  screen.update();
  const now = find('Computer player for Japan');
  assert.equal(now.all.find((e) => e.tag === 'option' && e.selected).text, 'Computer: Normal');
  assert.match(app.text, /1 of 9 nations claimed · 1 by the computer/);
  await now.on.change({ target: { value: 'free' } });
  assert.deepEqual(sent.at(-1), { t: 'release', power: 'japan' });
  assert.equal(lobby({ isHost: false }).find('Computer player for Japan'), undefined, 'only the host is offered it');
});

test('the host can give every open seat to the computer at once', async () => {
  const { app, room, screen, sent, find, claim } = lobby(), LABEL = 'Let the computer play the open nations';
  assert.equal(find(LABEL), undefined, 'not before a person has a seat: the computers would fill them all');
  claim('uk', 'Ada', true); claim('japan', 'Bo');
  const fill = find(LABEL);
  assert.deepEqual(fill.all.filter((e) => e.tag === 'option').map((o) => o.text), ['Computers for the rest…', 'Easy', 'Normal', 'Hard']);
  claim('italy', 'Cy'); assert.equal(find(LABEL), fill, 'an open list isn\'t closed by a claim');
  await fill.on.change({ target: { value: 'hard' } });
  assert.deepEqual(sent, ORDER.filter((p) => !['uk', 'japan', 'italy'].includes(p)).map((power) => ({ t: 'bot', power, level: 'hard' })), 'nobody who holds a seat loses it');
  for (const p of ORDER) if (!room.room.seats[p]) claim(p, 'Computer (Hard)');
  assert.equal(find(LABEL), undefined, 'nothing left to fill');
  room.room = { ...room.room, isHost: false, seats: { ...room.room.seats, france: null } }; screen.update();
  assert.equal(find(LABEL), undefined, 'only the host is offered it'); assert.match(app.text, /8 of 9/);
});

test('a computer that couldn\'t be seated goes back to an open seat', async () => {
  globalThis.document.getElementById = () => new El('div');
  const { app, room, find } = lobby();
  room.send = async () => { throw new Error('Reconnecting…'); };
  const pick = find('Computer player for Japan');
  await pick.on.change({ target: { value: 'hard' } });
  await new Promise((r) => setImmediate(r));
  assert.ok(!app.has(pick), 'drawn again');
});

test('the war can\'t start with computers alone', () => {
  const { app, room, screen, button } = lobby();
  const seat = (p) => ({ name: 'Computer (Easy)', mine: false, online: true, bot: 'easy' });
  room.room = { ...room.room, seats: Object.fromEntries(ORDER.map((p) => [p, seat(p)])) };
  screen.update();
  assert.equal(button('Start the war').disabled, true);
  assert.match(app.text, /needs a person/);
  room.room = { ...room.room, seats: { ...room.room.seats, uk: { name: 'Ada', mine: true, online: true } } };
  screen.update();
  assert.equal(button('Start the war').disabled, false);
});

test('the log adds what is new and drops what has scrolled off, and leaves the rest as it is', () => {
  assert.deepEqual(follow([], ['a', 'b']), { drop: 0, from: 0 });
  assert.deepEqual(follow(['a', 'b'], ['a', 'b']), { drop: 0, from: 2 }, 'nothing new');
  assert.deepEqual(follow(['a', 'b'], ['a', 'b', 'c']), { drop: 0, from: 2 });
  assert.deepEqual(follow(['a', 'b', 'c'], ['b', 'c', 'd']), { drop: 1, from: 2 }, 'the log keeps only so many lines');
  assert.deepEqual(follow(['a', 'a', 'b'], ['a', 'b', 'a']), { drop: 1, from: 2 }, 'lines that say the same');
  assert.deepEqual(follow(['a', 'b', 'c'], ['a', 'b']), { drop: 3, from: 0 }, 'undone: drawn again');
});

// ---- a game on TripleA's engine (stage 4)
const { levelsFor } = await import('../public/js/lobby.js');

test('a game on TripleA\'s engine offers TripleA\'s own computers too, until the war starts', () => {
  assert.deepEqual(levelsFor({ engine: null }).map(([id]) => id), ['easy', 'normal', 'hard']);
  assert.deepEqual(levelsFor(null).map(([id]) => id), ['easy', 'normal', 'hard']);
  assert.deepEqual(levelsFor({ engine: 'triplea', started: false }), [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard'], ['t-easy', 'TripleA Easy'], ['t-fast', 'TripleA Fast'], ['t-hard', 'TripleA Hard']]);
  assert.deepEqual(levelsFor({ engine: 'triplea', started: true }).map(([id]) => id), ['easy', 'normal', 'hard'], 'once it has started, only ours can take a seat over');
});

test('the lobby of a TripleA game lists its computers, says what it plays, and hides the rulesets it does not use', () => {
  const { app, room, screen, rulesets } = lobby();
  assert.ok(rulesets(), 'an ordinary game has its ruleset list');
  room.room = { ...room.room, engine: 'triplea' };
  screen.update();
  assert.equal(rulesets(), undefined, 'none here: TripleA plays its own rules file');
  assert.ok(app.all.some((e) => /TripleA's engine/.test(e.text)), 'and the lobby says so');
  const pick = app.all.find((e) => e.attrs['aria-label'] === 'Computer player for Germany');
  assert.match(pick.text, /TripleA Hard/);
  assert.match(pick.text, /Normal/);
});

test('the lobby of a game on our Standard names it, and lets the host switch its two options, and nobody else', async () => {
  const { app, room, screen, sent, rulesets } = lobby({ engine: 'triplea', file: 'standard' });
  assert.match(app.text, /Standard 1940 on TripleA's engine \(trial\) · 0 of 9/);
  assert.equal(rulesets(), undefined, 'the other rulesets are not on this engine yet');
  const boxes = () => app.all.filter((e) => e.tag === 'input' && e.attrs.type === 'checkbox');
  assert.equal(boxes().length, 2);
  assert.match(app.text, /National objectives/);
  assert.match(app.text, /Fighters scramble from air bases/);
  await boxes()[1].on.change({ target: { checked: false } });
  assert.deepEqual(sent.at(-1), { t: 'settings', options: { scramble: false } });
  room.room = { ...room.room, options: { scramble: false } };
  screen.update();
  assert.match(app.text, /House rules: no scrambling\./);
  room.room = { ...room.room, isHost: false };
  screen.update();
  assert.equal(boxes().length, 0);
  assert.match(app.text, /nine powers, bonus objectives/);
});

test('a game made before, on TripleA\'s Balanced file, still says so and has no options', () => {
  const { app } = lobby({ engine: 'triplea', file: 'balanced', options: { scramble: false } });
  assert.match(app.text, /Balanced/);
  assert.equal(app.all.filter((e) => e.tag === 'input' && e.attrs.type === 'checkbox').length, 0);
  assert.doesNotMatch(app.text, /House rules/);
});

test('"Start the war" can be clicked once: a TripleA game takes a few seconds to start', async () => {
  const { room, screen, sent, button } = lobby();
  let finish;
  room.send = (m) => { sent.push(m); return m.t === 'start' ? new Promise((r) => { finish = r; }) : Promise.resolve(); };
  room.room = { ...room.room, engine: 'triplea', seats: Object.fromEntries(ORDER.map((p, i) => [p, i ? { name: 'Computer (Hard)', bot: 'hard', online: true } : { name: 'Ada', mine: true, online: true }])) };
  screen.update();
  button('Start the war').on.click();
  const busy = button('Starting…');
  assert.ok(busy, 'the button says what is happening');
  assert.equal(busy.disabled, true);
  busy.on.click(); // a second click that got through anyway
  assert.equal(sent.filter((m) => m.t === 'start').length, 1);
  finish();
  await new Promise((r) => setTimeout(r));
  assert.ok(button('Start the war'), 'and is itself again if the game did not start');
});

// ---- the invite a server may ask for before a game on TripleA's engine can be made (the test copy)
const { inviteCode } = await import('../public/js/invite.js');

test('an invite comes in with a link, is kept for next time, and is taken out of the address', () => {
  const kept = new Map(), store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const moved = [], hist = { replaceState: (_, __, url) => moved.push(url) };
  assert.equal(inviteCode({ search: '', pathname: '/' }, store, hist), null);
  assert.equal(inviteCode({ search: '?invite=abc-DEF_123456789012', pathname: '/' }, store, hist), 'abc-DEF_123456789012');
  assert.deepEqual(moved, ['/'], 'the address no longer shows it');
  assert.equal(inviteCode({ search: '', pathname: '/' }, store, hist), 'abc-DEF_123456789012', 'kept from before');
  assert.equal(inviteCode({ search: '?invite=<script>', pathname: '/' }, store, hist), 'abc-DEF_123456789012', 'junk is not an invite, and does not replace one');
  const none = { getItem() { throw new Error('storage is closed'); }, setItem() { throw new Error('storage is closed'); } };
  assert.equal(inviteCode({ search: '?invite=abc-DEF_123456789012', pathname: '/' }, none, hist), 'abc-DEF_123456789012', 'a browser that keeps nothing still has it for this visit');
});

test('an invite comes in after the # of a link, which no server is ever sent, is kept for next time, and is taken out of the address', () => {
  const kept = new Map(), store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const went = [], hist = { replaceState: (_s, _t, path) => went.push(path) };
  assert.equal(inviteCode({ search: '', hash: '#invite=hash-DEF_123456789012', pathname: '/' }, store, hist), 'hash-DEF_123456789012');
  assert.deepEqual(went, ['/'], 'the address is left without it');
  assert.equal(inviteCode({ search: '', hash: '', pathname: '/' }, store, hist), 'hash-DEF_123456789012', 'kept from before');
  assert.equal(inviteCode({ search: '', hash: '#invite=<script>', pathname: '/' }, store, hist), 'hash-DEF_123456789012', 'junk is not an invite');
  assert.equal(inviteCode({ search: '', hash: '#somewhere', pathname: '/' }, store, hist), 'hash-DEF_123456789012', 'nor is any other #');
});
