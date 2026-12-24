// The game's address (2026-12-23): front.example. Typed without https:// a browser may open the plain page,
// where Google refuses to sign anyone in and the game can't be installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { worker, site } from './site.mjs';

/** The site with stand-in files, so that a page can be asked for. */
const pages = () => { const s = site(); s.env.ASSETS = { fetch: async () => new Response('the page') }; return (url, init) => worker.fetch(new Request(url, init), s.env); };
/** The example settings, and one's own where there are any (git leaves those out). */
const settings = ['../wrangler.example.jsonc', '../wrangler.jsonc'].map((f) => new URL(f, import.meta.url)).filter((f) => existsSync(f))
  .map((f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '')));

test('a page asked for without https moves to the same page with it', async () => {
  const ask = pages();
  for (const [from, to] of [['http://front.example/', 'https://front.example/'], ['http://front.example/g/zavuzt9?a=1', 'https://front.example/g/zavuzt9?a=1']]) {
    const r = await ask(from);
    assert.equal(r.status, 308, from);
    assert.equal(r.headers.get('location'), to);
  }
  assert.equal((await ask('http://front.example/api/auth/google', { method: 'POST', body: '{}' })).status, 308, 'nor is anything taken there');
});

test('a page asked for with https is simply served', async () => {
  const r = await pages()('https://front.example/g/zavuzt9');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'the page');
});

test('the game server on one\'s own computer has no https, and stays where it is', async () => {
  for (const url of ['http://localhost:8790/', 'http://127.0.0.1:8790/g/zavuzt9', 'http://[::1]:8790/']) assert.equal((await pages()(url)).status, 200, url);
});

test('the settings send every page past the server, and leave the local one its own name', () => {
  for (const s of settings) {
    for (const path of ['/', '/g/*', '/api/*']) assert.ok(s.assets.run_worker_first.includes(path), path);
    assert.equal(s.dev.host, 'localhost', 'or the local server takes itself for the real address and sends its visitors there');
  }
});
