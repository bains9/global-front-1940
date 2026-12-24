// Every script of the page can be loaded, with everything it asks of the others: no other test opens the game's own screen (game.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import './page.mjs';

const at = new URL('../public/', import.meta.url), store = {};
globalThis.localStorage ??= { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.window ??= globalThis;
const win = new EventTarget();
for (const f of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[f] ??= win[f].bind(win);

test('the game\'s screen loads', async () => {
  const { GameScreen } = await import('../public/js/game.js');
  assert.equal(typeof GameScreen, 'function');
});

test('what each script takes from another one is there', () => {
  const files = ['js', 'engine'].flatMap((d) => readdirSync(new URL(d, at)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`));
  assert.ok(files.length > 30);
  for (const f of files) {
    const text = readFileSync(new URL(f, at), 'utf8');
    assert.doesNotMatch(text, /^(<{7}|={7}|>{7})( |$)/m, `${f}: left over from a merge`);
    for (const [, from] of text.matchAll(/^import [^'"]*from '(\.[^']+)';/gm)) assert.ok(readFileSync(new URL(from, new URL(f, at)), 'utf8'), `${f} takes from ${from}`);
  }
});
