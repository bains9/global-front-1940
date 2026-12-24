// Telling a player it is their turn (public/js/alert.js; code review, 2026-12-22): nothing did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { turnNews } = await import('../public/js/alert.js');

const at = (round, turn, winner = null) => ({ round, turn, winner, order: ['germany', 'ussr', 'japan'] });
const tell = (n) => [n.yours, n.banner, n.sound];

test('a page that opens on your own turn says so in its title, without a banner or a sound', () => {
  assert.deepEqual(tell(turnNews(null, at(1, 0), ['germany'])), [true, false, false]);
});

test('your turn coming round after somebody else\'s brings a banner and a sound, once', () => {
  const theirs = turnNews(null, at(1, 0), ['ussr']);
  assert.deepEqual(tell(theirs), [false, false, false]);
  const yours = turnNews(theirs, at(1, 1), ['ussr']);
  assert.deepEqual(tell(yours), [true, true, true]);
  assert.equal(yours.power, 'ussr');
  assert.deepEqual(tell(turnNews(yours, at(1, 1), ['ussr'])), [true, false, false], 'the next move of the same turn');
});

test('going from one of your powers to the next brings the banner alone', () => {
  const first = turnNews(null, at(1, 1), ['ussr', 'japan']);
  assert.deepEqual(tell(turnNews(first, at(1, 2), ['ussr', 'japan'])), [true, true, false]);
});

test('the same power a round later is a new turn', () => {
  const now = turnNews(null, at(1, 0), ['germany']);
  assert.deepEqual(tell(turnNews(now, at(2, 0), ['germany'])), [true, true, false]);
});

test('nothing for a watcher, or once the war is over', () => {
  const was = turnNews(null, at(1, 0), []);
  assert.deepEqual(tell(turnNews(was, at(1, 1), [])), [false, false, false]);
  assert.deepEqual(tell(turnNews(was, at(1, 1, 'axis'), ['ussr'])), [false, false, false]);
});
