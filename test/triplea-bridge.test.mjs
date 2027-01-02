// The bridge (triplea/bridge.mjs): the local stand-in for the Worker and GameRoom in front of the Java program.
// Most tests use a small fake door, so they need no Java. The last one starts the real program and runs only when
// TRIPLEA_HOME (the TripleA copy) and JAVA_HOME are set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createBridge } from '../triplea/bridge.mjs';
import { fakeDoor, b64, unb64 } from './fakedoor.mjs';

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `bridge-${name}-`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A bridge on its own folders, in front of a door. */
async function bridgeOn(door, work, more = {}) {
  const root = tmp('root'), site = path.join(root, 'site'), pages = path.join(root, 'pages');
  work ??= path.join(root, 'work');
  for (const dir of [path.join(site, 'js'), pages, work]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(site, 'js', 'board.js'), '// the site\'s board');
  fs.writeFileSync(path.join(site, 'app.css'), 'body{}');
  fs.writeFileSync(path.join(pages, 'play.html'), '<!doctype html><title>play</title>');
  fs.writeFileSync(path.join(pages, 'play.js'), '// the play page');
  fs.writeFileSync(path.join(pages, 'names.json'), '{}');
  fs.writeFileSync(path.join(root, 'package.json'), '{"secret":true}'); // beside the two folders: must never be served
  const bridge = createBridge({ doorUrl: door.url, work, site, pages, port: 0, quiet: true, ...more });
  bridge.work = work;
  await bridge.start();
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(bridge.url + p, { method, headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, type: r.headers.get('content-type') ?? '', body: await r.text() };
  };
  const json = async (...a) => { const r = await call(...a); return { status: r.status, json: JSON.parse(r.body) }; };
  return { bridge, work, call, json };
}

/** One request with nothing tidied up on the way: the path and the headers exactly as given. */
function raw(url, { method = 'GET', pathname = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ host: u.hostname, port: u.port, method, path: pathname, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body);
  });
}

const kept = (work) => JSON.parse(fs.readFileSync(path.join(work, 'kept.json'), 'utf8'));

test('pages come from the two folders and nowhere else', async () => {
  const door = await fakeDoor(), { bridge, call } = await bridgeOn(door);
  try {
    const home = await call('GET', '/');
    assert.equal(home.status, 200); assert.match(home.type, /^text\/html/); assert.match(home.body, /<title>play/);
    assert.equal((await call('GET', '/play.js')).body, '// the play page');
    const board = await call('GET', '/js/board.js');
    assert.equal(board.body, '// the site\'s board'); assert.match(board.type, /javascript/);
    assert.match((await call('GET', '/app.css')).type, /^text\/css/);
    assert.equal((await call('GET', '/js/nothing.js')).status, 404);
    for (const pathname of ['/../package.json', '/%2e%2e/package.json', '/js/../../package.json', '/..%5cpackage.json', '/..%2fpackage.json', '/js/..%2f..%2fpackage.json', '/js/%2e%2e/%2e%2e/package.json']) {
      assert.equal(await raw(bridge.url, { pathname, headers: { host: new URL(bridge.url).host } }), 404, pathname);
    }
  } finally { await bridge.stop(); await door.close(); }
});

test('a call from another site is refused', async () => {
  const door = await fakeDoor(), { bridge, call } = await bridgeOn(door);
  const host = new URL(bridge.url).host;
  try {
    assert.equal((await call('GET', '/api/game', undefined, { origin: 'https://example.com' })).status, 403);
    assert.equal((await call('POST', '/api/new', { seat: 'Germans', others: 'none' }, { origin: 'null' })).status, 403);
    assert.equal(await raw(bridge.url, { pathname: '/api/game', headers: { host: 'example.com' } }), 403);
    assert.equal(await raw(bridge.url, { method: 'POST', pathname: '/api/new', headers: { host, 'content-type': 'text/plain' }, body: '{}' }), 415);
    assert.equal(door.started, false, 'nothing reached the door');
    // the page's own calls carry the bridge's own address as their origin
    assert.equal((await call('GET', '/api/game', undefined, { origin: bridge.url })).status, 200);
  } finally { await bridge.stop(); await door.close(); }
});

test('a new game is started with the seats asked for, and its first save is kept', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    const before = await json('GET', '/api/game');
    assert.deepEqual([before.json.running, before.json.kept, before.json.state], [false, null, null]);
    const made = await json('POST', '/api/new', { seat: 'Germans', others: 'hard', seed: 7 });
    assert.equal(made.status, 200);
    assert.equal(made.json.state.question.id, 1);
    assert.equal(door.seats.Germans, 'person');
    assert.equal(door.seats.Russians, 'hard');
    assert.equal(Object.keys(door.seats).length, 10);
    assert.deepEqual([kept(work).count, kept(work).answered], [1, 0]);
    assert.deepEqual(kept(work).seats, door.seats);
    const now = await json('GET', '/api/game');
    assert.deepEqual([now.json.running, now.json.kept], [true, { count: 1, answered: 0 }]);
    assert.equal((await json('POST', '/api/new', { seat: 'Martians', others: 'hard' })).status, 400);
    assert.equal((await json('POST', '/api/new', { seat: 'Germans', others: 'brilliant' })).status, 400);
  } finally { await bridge.stop(); await door.close(); }
});

test('the kept save never goes backwards', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    door.saveScript = [{ count: 5, answered: 0 }, { count: 3, answered: 1 }, { count: 6, answered: 1 }];
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    assert.equal(kept(work).count, 5);
    const done = await json('POST', '/api/answer', { id: 1, answer: { buy: {} } });
    assert.equal(done.status, 200);
    assert.equal(door.saveCalls, 3, 'the older save was seen and passed over');
    assert.deepEqual([kept(work).count, kept(work).answered], [6, 1]);
  } finally { await bridge.stop(); await door.close(); }
});

test('an answer is only reported once a save covers it', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    door.saveScript = [{ count: 1, answered: 0 }, { count: 2, answered: 0 }, { count: 3, answered: 0 }, { count: 4, answered: 1 }];
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    const done = await json('POST', '/api/answer', { id: 1, answer: { buy: { infantry: 1 } } });
    assert.equal(done.status, 200);
    assert.equal(done.json.taken, 'applied');
    assert.equal(done.json.state.question.id, 2);
    assert.equal(door.saveCalls, 4);
    assert.deepEqual([kept(work).count, kept(work).answered], [4, 1]);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false, 'the answer is no longer waiting');
    // a repeat does nothing more
    const again = await json('POST', '/api/answer', { id: 1, answer: { buy: { infantry: 1 } } });
    assert.equal(again.json.taken, 'duplicate');
    assert.equal(door.answers.length, 1);
  } finally { await bridge.stop(); await door.close(); }
});

test('an answer sent but not covered by a save is sent again after a restart', async () => {
  let door = await fakeDoor();
  const first = await bridgeOn(door);
  const { work } = first;
  await first.json('POST', '/api/new', { seat: 'Germans', others: 'none' });
  // the door takes the answer, never hands out a save that holds it, and then dies
  door.saveScript = Array.from({ length: 400 }, () => ({ count: 1, answered: 0 }));
  const sent = first.json('POST', '/api/answer', { id: 1, answer: { buy: { infantry: 3 } } });
  while (door.answers.length === 0) await sleep(10);
  const port = door.port;
  await door.close();
  try {
    assert.notEqual((await sent).status, 200, 'the page is not told the answer is safe');
    const waiting = JSON.parse(fs.readFileSync(path.join(work, 'pending.json'), 'utf8'));
    assert.deepEqual([waiting.id, waiting.answer], [1, { buy: { infantry: 3 } }]);
    assert.equal(waiting.game, kept(work).game, 'the written-down answer says which game it belongs to');
    assert.equal(kept(work).answered, 0);
  } finally { await first.bridge.stop(); }

  // a new door (a fresh Java program) and a new bridge on the same folder
  door = await fakeDoor(port);
  const second = await bridgeOn(door, work);
  try {
    const resumed = await second.json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(door.answers.length, 1, 'sent again, once');
    assert.deepEqual(door.answers[0], { id: 1, answer: { buy: { infantry: 3 } } });
    assert.equal(resumed.json.state.question.id, 2);
    assert.equal(kept(work).answered, 1);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await second.bridge.stop(); await door.close(); }
});

test('a waiting answer from another game is never sent to this one', async () => {
  const door = await fakeDoor(), work = tmp('work');
  fs.writeFileSync(path.join(work, 'kept.json'), JSON.stringify({ save: b64({ answered: 0 }), count: 1, answered: 0, seats: { Germans: 'person' }, game: 'this-game' }));
  fs.writeFileSync(path.join(work, 'pending.json'), JSON.stringify({ id: 1, answer: { done: true }, game: 'the-game-before' }));
  const { bridge, json } = await bridgeOn(door, work);
  try {
    const resumed = await json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.state.question.id, 1, 'question 1 of this game is still open');
    assert.equal(door.answers.length, 0);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await bridge.stop(); await door.close(); }
});

test('a waiting answer for a question that is no longer open is dropped', async () => {
  const door = await fakeDoor(), work = tmp('work');
  fs.writeFileSync(path.join(work, 'kept.json'), JSON.stringify({ save: b64({ answered: 1 }), count: 9, answered: 1, seats: { Germans: 'person' } }));
  fs.writeFileSync(path.join(work, 'pending.json'), JSON.stringify({ id: 1, answer: { buy: {} } }));
  const { bridge, json } = await bridgeOn(door, work);
  try {
    const resumed = await json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.state.question.id, 2);
    assert.equal(door.answers.length, 0, 'nothing was sent again');
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await bridge.stop(); await door.close(); }
});

test('a new game sets the last one aside, it does not delete it', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    await json('POST', '/api/answer', { id: 1, answer: { buy: {} } });
    const old = kept(work);
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    const aside = fs.readdirSync(work).filter((f) => /^kept-.*\.json$/.test(f));
    assert.equal(aside.length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(work, aside[0]), 'utf8')), old);
    assert.equal(kept(work).answered, 0);
  } finally { await bridge.stop(); await door.close(); }
});

test('asks pass through and are timed', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    const reply = await json('POST', '/api/ask', { id: 1, what: 'reach', from: 'Germany', units: { infantry: 1 } });
    assert.deepEqual(reply.json, { id: 1, reach: [] });
    // if the engine trips over an ask, the page is told so in plain words, not in the engine's own
    const broken = await json('POST', '/api/ask', { id: 1, what: 'broken' });
    assert.equal(broken.status, 502);
    assert.doesNotMatch(broken.json.error, /java|Exception/);
    assert.match(broken.json.error, /engine/);
    const game = await json('GET', '/api/game');
    assert.equal(game.json.asks.count, 2);
    assert.ok(game.json.asks.slowest >= 0);
  } finally { await bridge.stop(); await door.close(); }
});

test('a folder inside the site that points outside it is not followed', async () => {
  const door = await fakeDoor(), { bridge, call } = await bridgeOn(door);
  try {
    const site = path.join(path.dirname(bridge.work), 'site');
    fs.symlinkSync(path.dirname(bridge.work), path.join(site, 'out'), 'junction'); // the folder that holds package.json
    assert.equal((await call('GET', '/out/package.json')).status, 404);
    assert.equal((await call('GET', '/js/board.js')).status, 200);
  } finally { await bridge.stop(); await door.close(); }
});

test('a request a browser marks as coming from another site is refused', async () => {
  const door = await fakeDoor(), { bridge, call } = await bridgeOn(door);
  try {
    for (const from of ['cross-site', 'same-site']) {
      assert.equal((await call('GET', '/api/game', undefined, { 'sec-fetch-site': from })).status, 403, from);
      assert.equal((await call('GET', '/', undefined, { 'sec-fetch-site': from })).status, 403, from);
    }
    for (const from of ['same-origin', 'none']) assert.equal((await call('GET', '/api/game', undefined, { 'sec-fetch-site': from })).status, 200, from);
    assert.equal((await call('GET', '/')).headers?.['x-frame-options'] ?? (await fetch(bridge.url)).headers.get('x-frame-options'), 'DENY');
  } finally { await bridge.stop(); await door.close(); }
});

test('a look keeps a save at each new question', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    door.answered = 2; // the game has moved on (the computers played, or another page answered)
    const look = await json('GET', '/api/game');
    assert.equal(look.json.state.question.id, 3);
    assert.equal(kept(work).answered, 2);
    assert.deepEqual(look.json.kept, { count: kept(work).count, answered: 2 });
  } finally { await bridge.stop(); await door.close(); }
});

test('a save that cannot be written is not counted as kept', async () => {
  const door = await fakeDoor(), root = tmp('root'), work = path.join(root, 'work');
  fs.mkdirSync(path.join(work, 'kept.json'), { recursive: true }); // a folder where the file should go: every write fails
  const { bridge, json } = await bridgeOn(door, work);
  try {
    assert.notEqual((await json('POST', '/api/new', { seat: 'Germans', others: 'none' })).status, 200);
    assert.equal((await json('GET', '/api/game')).json.kept, null, 'what is not on disk is not kept');
  } finally { await bridge.stop(); await door.close(); }
});

test('a failed engine is stopped and started again from the kept save', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    await json('POST', '/api/answer', { id: 1, answer: { buy: {} } });
    door.failed = 'java.lang.IllegalStateException: boom';
    assert.equal((await json('GET', '/api/game')).json.state.failed, door.failed);
    const resumed = await json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.deepEqual([door.stops, door.starts], [1, 2]);
    assert.equal(resumed.json.state.failed, null);
    assert.equal(resumed.json.state.question.id, 2, 'at the question the kept save holds');
    assert.equal(kept(work).answered, 1);
  } finally { await bridge.stop(); await door.close(); }
});

test('an answer that trips the engine is reported at once, in plain words, and stays written down', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    door.trips = true;
    const t0 = Date.now();
    const sent = await json('POST', '/api/answer', { id: 1, answer: { buy: { infantry: 1 } } });
    assert.ok(Date.now() - t0 < 5000, 'no long wait');
    assert.equal(sent.status, 502);
    assert.doesNotMatch(sent.json.error, /java|boom|Exception/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'pending.json'), 'utf8')).id, 1);
    assert.equal(kept(work).answered, 0);
    // carrying on starts a fresh engine from the kept save and sends the answer again
    door.trips = false;
    const resumed = await json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.state.question.id, 2);
    assert.equal(door.answers.length, 2);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await bridge.stop(); await door.close(); }
});

test('a save from the old game that lands after "new game" is not kept as the new game\'s', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    await json('POST', '/api/answer', { id: 1, answer: { buy: {} } });
    let letGo; door.holdNext = new Promise((r) => { letGo = r; });
    door.answered = 2;
    const look = json('GET', '/api/game'); // its save of the old game is held back on the way
    while (door.holdNext) await sleep(5);
    assert.equal((await json('POST', '/api/new', { seat: 'Germans', others: 'none' })).status, 200);
    letGo();
    await look;
    assert.equal(unb64(kept(work).save).game, 2, 'the kept save is the new game\'s');
    assert.equal(kept(work).answered, 0);
  } finally { await bridge.stop(); await door.close(); }
});

test('two answers at once are taken one after the other', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seat: 'Germans', others: 'none' });
    // the save that holds answer 1 comes late
    door.saveScript = [{ count: 2, answered: 0 }, { count: 3, answered: 0 }, { count: 4, answered: 0 }];
    const keptWhenAsked = {};
    door.onAnswer = (body) => { keptWhenAsked[body.id] = kept(work).answered; };
    const [first, second] = await Promise.all([json('POST', '/api/answer', { id: 1, answer: { buy: {} } }), json('POST', '/api/answer', { id: 2, answer: { done: true } })]);
    assert.deepEqual([first.status, second.status], [200, 200]);
    assert.deepEqual([first.json.taken, second.json.taken], ['applied', 'applied']);
    assert.equal(keptWhenAsked[2], 1, 'answer 2 went on only once a kept save held answer 1');
    assert.equal(kept(work).answered, 2);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await bridge.stop(); await door.close(); }
});

test('carrying on keeps a waiting answer until a kept save holds it', async () => {
  const door = await fakeDoor(), work = tmp('work');
  fs.writeFileSync(path.join(work, 'kept.json'), JSON.stringify({ save: b64({ answered: 0 }), count: 4, answered: 0, seats: { Germans: 'person' } }));
  fs.writeFileSync(path.join(work, 'pending.json'), JSON.stringify({ id: 1, answer: { buy: {} } }));
  // the engine is alive and took answer 1; no save holding it was ever kept, and saving fails for now
  door.started = true; door.starts = 1; door.answered = 1; door.saveFails = true;
  const { bridge, json } = await bridgeOn(door, work);
  try {
    assert.notEqual((await json('POST', '/api/resume', {})).status, 200);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), true, 'still written down');
    door.saveFails = false;
    const resumed = await json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(kept(work).answered, 1);
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
    assert.equal(door.answers.length, 0, 'it was applied already: not sent again');
  } finally { await bridge.stop(); await door.close(); }
});

const HOME = process.env.TRIPLEA_HOME, JAVA = process.env.JAVA_HOME;
test('a game survives the Java program being killed', { skip: !(HOME && JAVA) && 'set TRIPLEA_HOME and JAVA_HOME to run this one' }, async () => {
  const work = tmp('java'), site = tmp('site'), pages = tmp('pages');
  const bridge = createBridge({ javaHome: JAVA, install: path.join(HOME, 'game-app/web-host/build/install/web-host'), xml: path.join(HOME, 'game-app/game-core/src/testFixtures/resources/ww2_g40_balanced.xml'), work, site, pages, port: 0, quiet: true });
  await bridge.start();
  const json = async (method, p, body) => { const r = await fetch(bridge.url + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  try {
    const made = await json('POST', '/api/new', { seat: 'Germans', others: 'none', seed: 20261225, options: { 'Tech Development': false } });
    assert.equal(made.json.state.question.kind, 'purchase');
    let bought = await json('POST', '/api/answer', { id: made.json.state.question.id, answer: { buy: { infantry: 10 } } });
    // a newer engine asks about politics between the purchase and the moves
    while (bought.json.state.question.kind === 'politics') bought = await json('POST', '/api/answer', { id: bought.json.state.question.id, answer: { done: true } });
    assert.equal(bought.json.state.question.kind, 'move');
    const id = bought.json.state.question.id;
    const reach = await json('POST', '/api/ask', { id, what: 'reach', from: 'Holland Belgium', units: { infantry: -1 } });
    assert.ok(reach.json.reach.some((e) => e.to === 'France' && e.battle));

    await bridge.killJava();
    assert.equal((await json('GET', '/api/game')).json.running, false);
    const resumed = await json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.deepEqual([resumed.json.state.question.id, resumed.json.state.question.kind], [id, 'move']);
    assert.equal(resumed.json.state.pus.Germans, 0, 'the purchase is in the save');
  } finally { await bridge.stop(); }
});

test('the Java program ends by itself when the program that started it is gone', { skip: !(HOME && JAVA) && 'set TRIPLEA_HOME and JAVA_HOME to run this one' }, async () => {
  const work = tmp('orphan'), port = 8700 + Math.floor(Math.random() * 90);
  const lib = path.join(HOME, 'game-app/web-host/build/install/web-host/lib');
  const child = spawn(path.join(JAVA, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'), ['-Xmx256m', `-Djava.io.tmpdir=${path.join(work, 'tmp')}`, '-cp', path.join(lib, '*'), 'org.globalfront.webhost.WebHostMain', '--work', work, '--port', String(port), '--parent', 'stdin'], { stdio: ['pipe', 'ignore', 'ignore'] });
  const exited = new Promise((r) => child.once('exit', r));
  try {
    let up = false;
    for (let i = 0; i < 300 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${port}/health`)).ok; } catch { await sleep(100); } }
    assert.ok(up, 'the program came up');
    await sleep(500);
    assert.equal(child.exitCode, null, 'it stays up while the pipe is held');
    child.stdin.end(); // what happens to the pipe when the parent dies
    assert.equal(await Promise.race([exited.then(() => 'ended'), sleep(8000).then(() => 'still running')]), 'ended');
  } finally { child.kill(); }
});

// ---------- our own computer players in a seat ----------
import '../public/engine/board.js';
import * as index from '../public/engine/index.js';
import { botPhase, BOT_LEVELS } from '../public/engine/bot.js';
import { battleOdds } from '../public/engine/odds.js';
import { createOurBot } from '../triplea/ourbot.mjs';
import { plainAnswer } from '../triplea/bridge.mjs';
import { engineHome } from '../triplea/host.mjs';

const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
const names = readJson('../public/play/names.json');
const fixture = (name) => readJson(`./fixtures/triplea-units-${name}.json`);
const engine = { ...index, botPhase, BOT_LEVELS, battleOdds };
const ours = (level) => createOurBot({ engine, names, level });
/** A fixture, as if this player were asked its question. */
const askedOf = (state, player, change = {}) => ({ ...state, step: { ...state.step, player }, question: { ...state.question, seat: player, ...change } });
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('a question for a seat of ours is answered without the page', async () => {
  const door = await fakeDoor(), start = fixture('start');
  door.states = [start, askedOf(start, 'Russians')];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person', Japanese: 'hard' }, seed: 5, options: { 'Tech Development': false } });
    assert.equal(made.status, 200);
    assert.equal(made.json.state.question.seat, 'Russians', 'the reply is the state at the person\'s question');
    assert.equal(door.answers.length, 1);
    assert.equal(door.answers[0].id, 1);
    assert.ok(Object.keys(door.answers[0].answer.buy).length >= 1, 'Germany bought something');
    assert.deepEqual([door.seats.Germans, door.seats.Russians, door.seats.Japanese, door.seats.French], ['person', 'person', 'hard', 'none'], 'a seat of ours is a person\'s to the engine; a seat not named is nobody\'s');
    assert.deepEqual(door.options, { 'Tech Development': false });
    assert.deepEqual(kept(work).ours, { Germans: 'hard' });
    assert.equal(kept(work).answered, 1, 'the computer\'s answer is in a kept save, like a person\'s');
    assert.deepEqual((await json('GET', '/api/game')).json.ours, { seats: { Germans: 'hard' }, answers: 1, plain: 0, refused: 0 });
    // a person\'s answer is followed by the computer\'s next ones
    door.states = [start, askedOf(start, 'Russians'), start, askedOf(start, 'Russians')];
    const next = await json('POST', '/api/answer', { id: 2, answer: { buy: {} } });
    assert.equal(next.json.taken, 'applied');
    assert.equal(next.json.state.question.id, 4);
    assert.deepEqual(door.answers.map((a) => a.id), [1, 2, 3]);
  } finally { await bridge.stop(); await door.close(); }
});

test('seats are checked, and a seat of ours needs our computer players set up', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door);
  try {
    assert.equal((await json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' } })).status, 400, 'no computer players of ours in this bridge');
    assert.equal((await json('POST', '/api/new', { seats: { Martians: 'person' } })).status, 400);
    assert.equal((await json('POST', '/api/new', { seats: { Germans: 'our-brilliant' } })).status, 400);
    assert.equal((await json('POST', '/api/new', { seats: ['Germans'] })).status, 400);
    assert.equal((await json('POST', '/api/new', { seats: { Germans: 'person' }, options: 'none' })).status, 400);
    assert.equal((await json('POST', '/api/new', { seats: { Germans: 'person' }, until: { round: 0 } })).status, 400);
    assert.equal(door.starts, 0);
    assert.equal((await json('POST', '/api/new', { seats: { Germans: 'person' } })).status, 200);
    assert.equal((await json('POST', '/api/go', {})).status, 409, 'nobody of ours to play on');
  } finally { await bridge.stop(); await door.close(); }
});

test('when our planner throws, or has no answer, the plain one is sent', async () => {
  for (const answer of [() => { throw new Error('stuck'); }, () => null]) {
    const door = await fakeDoor(), start = fixture('start');
    door.states = [start, askedOf(start, 'Russians')];
    const { bridge, work, json } = await bridgeOn(door, undefined, { ours: () => ({ answer, refused: [] }) });
    try {
      const made = await json('POST', '/api/new', { seats: { Germans: 'our-normal', Russians: 'person' } });
      assert.equal(made.json.state.question.seat, 'Russians');
      assert.deepEqual(door.answers.map((a) => a.answer), [{ buy: {} }]);
      // a plain answer is counted apart from our player's own; and a planner that gave up leaves a line behind
      const told = (await json('GET', '/api/game')).json.ours, written = lines(path.join(work, 'refused.jsonl'));
      assert.deepEqual([told.answers, told.plain], [0, 1]);
      if (answer() === null) assert.deepEqual(written, [], 'no answer of its own is not a fault');
    } catch (e) {
      if (e.message !== 'stuck') throw e;
      const written = lines(path.join(work, 'refused.jsonl'));
      assert.deepEqual(written, [{ round: 1, player: 'Germans', phase: 'purchase', order: null, reason: 'our planner had no answer: stuck' }]);
      assert.equal((await json('GET', '/api/game')).json.ours.refused, 1);
    } finally { await bridge.stop(); await door.close(); }
  }
});

test('the plain answer for every kind of question', () => {
  assert.deepEqual(plainAnswer({ kind: 'purchase' }), { buy: {} });
  assert.deepEqual(plainAnswer({ kind: 'battle', battles: [{ at: 'France', type: 'normal' }, { at: 'Yugoslavia', type: 'normal' }] }), { fight: 'France', type: 'normal' });
  assert.deepEqual(plainAnswer({ kind: 'losses' }), { suggested: true });
  assert.deepEqual(plainAnswer({ kind: 'retreat' }), { stay: true });
  assert.deepEqual(plainAnswer({ kind: 'confirm' }), { yes: true });
  assert.deepEqual(plainAnswer({ kind: 'pickPlace', places: ['Germany', 'Poland'] }), { place: 'Germany' });
  assert.deepEqual(plainAnswer({ kind: 'pickUnits' }), { ids: [] });
  for (const kind of ['research', 'politics', 'move', 'place']) assert.deepEqual(plainAnswer({ kind }), { done: true });
});

test('a refused order is written down', async () => {
  const door = await fakeDoor(), place = fixture('place');
  const placing = (change) => ({ ...place, question: { ...place.question, toPlace: { transport: 1, infantry: 4 }, ...change } });
  door.states = [placing({}), placing({ last: 'refused: Cannot place these units in 112 Sea Zone' }), placing({ last: 'ok', toPlace: { transport: 1 } }), askedOf(fixture('start'), 'Russians')];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' } });
    assert.equal(made.json.state.question.seat, 'Russians');
    assert.equal(door.answers.length, 3);
    assert.deepEqual(Object.keys(door.answers[0].answer.units), ['transport']);
    assert.deepEqual(Object.keys(door.answers[1].answer.units), ['infantry']);
    assert.deepEqual(door.answers[2].answer, { done: true });
    const written = lines(path.join(work, 'refused.jsonl'));
    assert.deepEqual(written, [{ round: 1, player: 'Germans', phase: 'place', order: door.answers[0].answer, reason: 'Cannot place these units in 112 Sea Zone' }]);
    assert.equal((await json('GET', '/api/game')).json.ours.refused, 1);
    // a new game starts its own list
    door.states = [askedOf(fixture('start'), 'Russians')];
    await json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' } });
    assert.deepEqual(lines(path.join(work, 'refused.jsonl')), []);
  } finally { await bridge.stop(); await door.close(); }
});

test('an answer refused again and again gives way to the plain one, and then the seat is left alone', async () => {
  const door = await fakeDoor(), start = fixture('start');
  door.states = [start, askedOf(start, 'Germans', { last: 'refused: no' })]; // every answer after the first is "refused"
  let asked = 0;
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours: () => ({ answer: () => { asked++; return { buy: { infantry: 99 } }; }, refused: [] }) });
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-hard' } });
    assert.equal(made.status, 200, 'it gives up and hands the state back');
    assert.equal(asked, 2, 'our player is asked again after the refusal; the same answer a second time is not sent');
    assert.deepEqual(door.answers.map((a) => a.answer), [{ buy: { infantry: 99 } }, ...Array(12).fill({ buy: {} })], 'then the plain answer, and after twelve refusals of that the seat is left');
    const written = lines(path.join(work, 'refused.jsonl'));
    assert.equal(written.at(-1).reason, 'the plain answer was refused twelve times: the seat is left for a person');
  } finally { await bridge.stop(); await door.close(); }
});

test('our players stop at the round they are told to, and play on when asked', async () => {
  const door = await fakeDoor(), start = fixture('start');
  const round = (n) => ({ ...start, step: { ...start.step, round: n } });
  door.states = [round(1), round(1), round(2), round(2), round(3)];
  const { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-easy' }, until: { round: 2 } });
    assert.equal(made.json.state.step.round, 2);
    assert.equal(door.answers.length, 2);
    const on = await json('POST', '/api/go', { until: { round: 3 } });
    assert.equal(on.json.state.step.round, 3);
    assert.equal(door.answers.length, 4);
    // carrying on after a restart stops at a round too
    door.states = [...door.states, round(3), round(4)];
    door.started = false;
    const back = await json('POST', '/api/resume', { until: { round: 4 } });
    assert.deepEqual([back.status, back.json.state.step.round], [200, 4]);
    assert.equal((await json('POST', '/api/resume', { until: { round: 'soon' } })).status, 400);
  } finally { await bridge.stop(); await door.close(); }
});

test('after a restart the phase is planned again and nothing is sent twice', async () => {
  const door = await fakeDoor(), work = tmp('restart');
  const start = fixture('start'), combat = fixture('combat');
  const plan = ours('hard').planOf(combat);
  // Germany buys; then its attack moves, one question for each order and one for "done"; then Russia is asked
  door.states = [start, ...Array(plan.length + 1).fill(combat), askedOf(start, 'Russians')];
  // the Java program takes the purchase and dies before a save holds it
  door.onAnswer = () => { door.saveFails = true; };
  const first = await bridgeOn(door, work, { ours });
  const made = await first.json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' } });
  assert.equal(made.status, 502);
  assert.equal(door.answers.length, 1);
  const waiting = JSON.parse(fs.readFileSync(path.join(work, 'pending.json'), 'utf8'));
  assert.deepEqual([waiting.id, waiting.answer], [1, door.answers[0].answer]);
  assert.equal(kept(work).answered, 0);
  await first.bridge.stop();
  // a new bridge and a new Java program, from the kept save
  door.started = false; door.saveFails = false; door.onAnswer = null; door.answers = [];
  const second = await bridgeOn(door, work, { ours });
  try {
    const resumed = await second.json('POST', '/api/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.state.question.seat, 'Russians');
    assert.deepEqual(door.answers.map((a) => a.id), Array.from({ length: plan.length + 2 }, (_, i) => i + 1), 'every id once, in order');
    assert.deepEqual(door.answers[0].answer, waiting.answer, 'the purchase no save held goes again, as it was written down');
    assert.deepEqual(door.answers.slice(1).map((a) => a.answer), [...plan.map((p) => p.answer), { done: true }], 'the moves are planned from the board as it then is');
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
    assert.equal(kept(work).answered, plan.length + 2);
  } finally { await second.bridge.stop(); await door.close(); }
});

const java = engineHome();
test('our Hard plays Germany\'s whole turn', { skip: !java && 'the Java program is not set up here' }, async () => {
  const work = tmp('ours'), site = tmp('site'), pages = tmp('pages');
  const bridge = createBridge({ ...java, work, site, pages, port: 0, quiet: true, ours });
  await bridge.start();
  const json = async (method, p, body) => { const r = await fetch(bridge.url + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' }, seed: 20261226, options: { 'Tech Development': false } });
    assert.equal(made.status, 200);
    assert.deepEqual([made.json.state.question.seat, made.json.state.step.round], ['Russians', 1], 'it comes to rest at Russia\'s first question');
    const game = (await json('GET', '/api/game?log=0')).json;
    const log = game.state.log.join('\n');
    assert.match(log, /Germans buy/i, 'something bought');
    assert.ok(game.state.moved.length >= 3 || /moved/i.test(log), 'something moved');
    assert.ok(game.ours.answers >= 15, `${game.ours.answers} answers given for Germany`);
    const refused = lines(path.join(work, 'refused.jsonl'));
    console.log(`  our Hard played Germany's first turn: ${game.ours.answers} answers, ${refused.length} refused${refused.length ? `: ${[...new Set(refused.map((r) => r.reason))].join(' | ')}` : ''}`);
    assert.ok(refused.length <= game.ours.answers / 4);
  } finally { await bridge.stop(); }
});

test('many orders refused one after another do not cut the phase short', async () => {
  const door = await fakeDoor(), combat = fixture('combat');
  const plan = ours('hard').planOf(combat);
  assert.ok(plan.length >= 8);
  // the engine refuses the first seven orders, one after another, then takes the rest
  const refusedThrough = 7;
  door.states = [combat, ...Array.from({ length: plan.length }, (_, i) => askedOf(combat, 'Germans', { last: i < refusedThrough ? 'refused: Not all units have enough movement' : 'ok: units moved' })), askedOf(fixture('start'), 'Russians')];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' } });
    assert.equal(made.json.state.question.seat, 'Russians');
    const sent = door.answers.map((a) => a.answer);
    assert.equal(sent.filter((a) => a.done).length, 1);
    assert.deepEqual(sent.at(-1), { done: true }, 'done comes last');
    // every order whose units a refused order did not leave behind was sent: none was dropped for the count of refusals
    const written = lines(path.join(work, 'refused.jsonl'));
    assert.equal(written.filter((r) => r.reason === 'Not all units have enough movement').length, refusedThrough);
    assert.equal(sent.length - 1 + written.filter((r) => r.reason === 'follows a refused order').length, plan.length, 'each order of the plan was sent, or dropped with a line saying why');
  } finally { await bridge.stop(); await door.close(); }
});

// ---------- who holds which seat (part 3) ----------
const TABLE = { Germans: 'person', Russians: 'person', Japanese: 'hard', British: 'person', UK_Pacific: 'person' };
const PEOPLE = { Germans: 'Anna', Russians: 'Bo', British: 'Bo', UK_Pacific: 'Bo' };

test('a seat carries the name of who holds it', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    const made = await json('POST', '/api/new', { seats: TABLE, people: PEOPLE });
    assert.equal(made.status, 200);
    const game = (await json('GET', '/api/game')).json;
    assert.deepEqual(game.people, PEOPLE);
    assert.deepEqual([game.seats.Germans, game.seats.Japanese, game.seats.French], ['person', 'hard', 'none']);
    assert.deepEqual([kept(work).people, kept(work).kinds.Japanese], [PEOPLE, 'hard']);
    // a name is only for a person's seat, and is a short piece of plain text
    for (const people of [{ Japanese: 'Bo' }, { Germans: '' }, { Germans: 'x'.repeat(41) }, { Germans: 7 }, ['Anna'], { Martians: 'Anna' }]) {
      assert.equal((await json('POST', '/api/new', { seats: TABLE, people })).status, 400, JSON.stringify(people));
    }
  } finally { await bridge.stop(); await door.close(); }
});

test('an answer for someone else\'s seat is refused, as a courtesy between people at one table', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: TABLE, people: PEOPLE });
    const no = await json('POST', '/api/answer', { id: 1, answer: { buy: {} }, as: 'Bo' });
    assert.equal(no.status, 403);
    assert.match(no.json.error, /Anna/);
    assert.equal(door.answers.length, 0, 'nothing reached the engine');
    assert.equal((await json('POST', '/api/answer', { id: 1, answer: { buy: {} }, as: 7 })).status, 400);
    assert.equal((await json('POST', '/api/answer', { id: 1, answer: { buy: {} }, as: 'Anna' })).json.taken, 'applied');
    assert.equal((await json('POST', '/api/answer', { id: 2, answer: { done: true } })).json.taken, 'applied', 'with no name given, as before');
    assert.equal(door.answers.length, 2);
  } finally { await bridge.stop(); await door.close(); }
});

test('a seat is handed to our computer player and taken back', async () => {
  const door = await fakeDoor(), start = fixture('start');
  door.states = [start, askedOf(start, 'Russians'), start, askedOf(start, 'Russians')];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: TABLE, people: PEOPLE });
    assert.equal(door.answers.length, 0, 'Germany is Anna\'s: nothing is answered for her');
    const given = await json('POST', '/api/seat', { player: 'Germans', to: 'our-hard' });
    assert.equal(given.status, 200);
    assert.equal(door.answers.length, 1, 'our Hard answered Germany\'s question at once');
    assert.equal(given.json.state.question.seat, 'Russians');
    let game = (await json('GET', '/api/game')).json;
    assert.deepEqual([game.seats.Germans, game.people.Germans, game.ours.seats.Germans], ['our-hard', undefined, 'hard']);
    assert.deepEqual([kept(work).kinds.Germans, kept(work).ours.Germans, kept(work).people.Germans], ['our-hard', 'hard', undefined]);
    // Anna takes it back before Germany is asked again: the next question waits for her
    const back = await json('POST', '/api/seat', { player: 'Germans', to: { person: 'Anna' } });
    assert.equal(back.status, 200);
    const next = await json('POST', '/api/answer', { id: 2, answer: { buy: {} }, as: 'Bo' });
    assert.equal(next.json.state.question.seat, 'Germans');
    assert.equal(door.answers.length, 2, 'nobody answered for Anna');
    game = (await json('GET', '/api/game')).json;
    assert.deepEqual([game.seats.Germans, game.people.Germans, game.ours.seats.Germans], ['person', 'Anna', undefined]);
  } finally { await bridge.stop(); await door.close(); }
});

test('the UK changes hands as one, and what cannot change hands is refused', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    assert.equal((await json('POST', '/api/seat', { player: 'Germans', to: 'our-hard' })).status, 409, 'no game is running');
    await json('POST', '/api/new', { seats: TABLE, people: PEOPLE });
    assert.equal((await json('POST', '/api/seat', { player: 'UK_Pacific', to: 'our-normal' })).status, 200);
    let game = (await json('GET', '/api/game')).json;
    assert.deepEqual([game.seats.British, game.seats.UK_Pacific, game.ours.seats.British, game.ours.seats.UK_Pacific], ['our-normal', 'our-normal', 'normal', 'normal']);
    assert.equal((await json('POST', '/api/seat', { player: 'British', to: { person: 'Cy' } })).status, 200);
    game = (await json('GET', '/api/game')).json;
    assert.deepEqual([game.people.British, game.people.UK_Pacific], ['Cy', 'Cy']);
    assert.equal((await json('POST', '/api/seat', { player: 'Japanese', to: { person: 'Bo' } })).status, 409, 'TripleA\'s own computer keeps its seat in a running game');
    assert.equal((await json('POST', '/api/seat', { player: 'French', to: 'our-easy' })).status, 409, 'nobody\'s seat is the engine\'s, not ours to give');
    for (const body of [{ player: 'Martians', to: 'our-hard' }, { player: 'Germans', to: 'hard' }, { player: 'Germans', to: { person: '' } }, { player: 'Germans' }]) {
      assert.equal((await json('POST', '/api/seat', body)).status, 400, JSON.stringify(body));
    }
  } finally { await bridge.stop(); await door.close(); }
});

test('a seat of ours cannot be given where no computer player of ours is set up', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door);
  try {
    await json('POST', '/api/new', { seats: TABLE, people: PEOPLE });
    assert.equal((await json('POST', '/api/seat', { player: 'Germans', to: 'our-hard' })).status, 400);
    assert.equal((await json('POST', '/api/seat', { player: 'Germans', to: { person: 'Cy' } })).status, 200);
  } finally { await bridge.stop(); await door.close(); }
});

test('two people answer the same question at once: one answer is taken', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: TABLE });
    const both = await Promise.all([json('POST', '/api/answer', { id: 1, answer: { buy: { infantry: 1 } } }), json('POST', '/api/answer', { id: 1, answer: { buy: { infantry: 2 } } })]);
    assert.deepEqual(both.map((r) => r.json.taken).sort(), ['applied', 'duplicate']);
    assert.equal(door.answers.length, 1);
  } finally { await bridge.stop(); await door.close(); }
});

test('a look while the old game is still being put away does not keep its save as the new game\'s', async () => {
  const door = await fakeDoor(), { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: TABLE });
    await json('POST', '/api/answer', { id: 1, answer: { buy: {} } });
    let open; door.stopGate = new Promise((r) => { open = r; });
    const second = json('POST', '/api/new', { seats: { Germans: 'person' }, people: { Germans: 'Anna' } });
    for (let i = 0; i < 100 && door.stopGate; i++) await sleep(10); // the old program has been told to stop, and has not yet
    const look = await json('GET', '/api/game');
    assert.equal(look.status, 200);
    assert.equal(fs.existsSync(path.join(work, 'kept.json')), false, 'nothing is kept between the two games');
    open();
    assert.equal((await second).status, 200);
    const record = kept(work);
    assert.equal(unb64(record.save).game, 2, 'the kept save is the new game\'s');
    assert.deepEqual([record.seats.Germans, record.people], ['person', { Germans: 'Anna' }]);
  } finally { await bridge.stop(); await door.close(); }
});

test('a person takes a seat back while our computer player is in the middle of its moves', async () => {
  const door = await fakeDoor(), combat = fixture('combat');
  const plan = ours('hard').planOf(combat);
  // Germany's attack moves, a question for each order and one for "done"; then Russia is asked
  door.states = [...Array(plan.length + 1).fill(combat), askedOf(fixture('start'), 'Russians')];
  const { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    const made = json('POST', '/api/new', { seats: { Germans: 'our-hard', Russians: 'person' } });
    for (let i = 0; i < 400 && door.answers.length < 2; i++) await sleep(5);
    const taken = await json('POST', '/api/seat', { player: 'Germans', to: { person: 'Anna' } });
    assert.equal(taken.status, 200);
    await made;
    const sent = door.answers.length;
    assert.ok(sent >= 2 && sent < plan.length, `our player stopped after ${sent} of ${plan.length} orders`);
    assert.deepEqual(door.answers.map((a) => a.id), Array.from({ length: sent }, (_, i) => i + 1), 'no order was given twice');
    assert.equal(taken.json.state.question.seat, 'Germans');
    await sleep(150);
    assert.equal(door.answers.length, sent, 'and nothing more is answered for Anna');
    // she hands it back in the middle of the phase: the plan is made again from the board as it stands, and goes on
    const again = await json('POST', '/api/seat', { player: 'Germans', to: 'our-hard' });
    assert.equal(again.status, 200);
    assert.ok(door.answers.length > sent);
    assert.equal(again.json.state.question.seat, 'Russians');
    assert.deepEqual(door.answers.map((a) => a.id), Array.from({ length: door.answers.length }, (_, i) => i + 1));
  } finally { await bridge.stop(); await door.close(); }
});

test('a question that takes the same answer for ever does not keep our player answering for ever', async () => {
  const door = await fakeDoor(); // its one question for Germany is asked again after every answer
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours: () => ({ answer: () => ({ done: true }), refused: [] }) });
  try {
    const made = await json('POST', '/api/new', { seats: { Germans: 'our-hard' } });
    assert.equal(made.status, 200, 'it gives up and hands the state back');
    assert.equal(door.answers.length, 40);
    assert.equal(lines(path.join(work, 'refused.jsonl')).at(-1).reason, 'the same answer was taken forty times and the question came back each time: the seat is left for a person');
  } finally { await bridge.stop(); await door.close(); }
});

// ---------- going back to the start of a phase (the keeper's rule 8), and battle events ----------
/** A state of the stand-in engine at Germany's attack moves: the step has just begun, or an answer has been counted in it. */
const movesAt = (first, more = {}) => ({ game: 'g1', dice: 0, busy: false, over: false, winners: [], pus: {}, board: {}, log: [], logNext: 0,
  step: { round: 1, name: 'germansCombatMove', phase: 'move', player: 'Germans', first }, question: { kind: 'move', seat: 'Germans', last: null, phase: 'combat', made: [] }, ...more });

test('going back starts the phase again, from the save made as it began', async () => {
  const door = await fakeDoor();
  door.states = [movesAt(true), movesAt(false), movesAt(false)];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' }, people: { Germans: 'Anna' } });
    assert.equal((await json('GET', '/api/game')).json.back, null, 'nothing has been done in the phase yet');
    const began = kept(work);
    await json('POST', '/api/answer', { id: 1, answer: { from: 'Germany', to: 'Poland', units: { infantry: 1 } }, as: 'Anna' });
    await json('POST', '/api/answer', { id: 2, answer: { from: 'Germany', to: 'Poland', units: { infantry: 1 } }, as: 'Anna' });
    assert.deepEqual((await json('GET', '/api/game')).json.back, { step: 'germansCombatMove', round: 1, player: 'Germans' });
    const newest = kept(work);
    assert.equal((await json('POST', '/api/back', { as: 'Bo' })).status, 403, 'it is Anna\'s phase');
    const back = await json('POST', '/api/back', { as: 'Anna' });
    assert.equal(back.status, 200);
    const started = door.startBodies.at(-1);
    assert.equal(started.save, began.save, 'the engine is started from the save made as the phase began');
    assert.deepEqual(started.after, { game: 'g1', count: newest.count, answered: 2, dice: 0 }, 'and told the counts to carry on from');
    assert.deepEqual(started.seats, began.seats);
    assert.ok(kept(work).count > newest.count, 'the next kept save is newer than any before');
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await bridge.stop(); await door.close(); }
});

test('once the dice have moved, going back is not offered, and refused if asked for', async () => {
  const door = await fakeDoor();
  door.states = [movesAt(true), movesAt(false, { dice: 3 })];
  const { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' } });
    await json('POST', '/api/answer', { id: 1, answer: { done: true } });
    assert.equal((await json('GET', '/api/game')).json.back, null);
    const starts = door.starts;
    const no = await json('POST', '/api/back', {});
    assert.equal(no.status, 409);
    assert.match(no.json.error, /dice/);
    assert.equal(door.starts, starts, 'the engine was not touched');
    assert.equal((await json('GET', '/api/game')).json.running, true);
  } finally { await bridge.stop(); await door.close(); }
});

test('a phase that has only just begun, or another step\'s save, is not gone back to', async () => {
  const door = await fakeDoor();
  const battle = (first) => movesAt(first, { step: { round: 1, name: 'germansBattle', phase: 'battle', player: 'Germans', first }, question: { kind: 'battle', seat: 'Germans', last: null, battles: [] } });
  door.states = [movesAt(true), battle(true)];
  const { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' } });
    assert.equal((await json('POST', '/api/back', {})).status, 409, 'nothing to undo yet');
    await json('POST', '/api/answer', { id: 1, answer: { done: true } });
    assert.equal((await json('GET', '/api/game')).json.back, null, 'the moves are over: the battle step has its own beginning');
    assert.equal((await json('POST', '/api/back', {})).status, 409);
    assert.equal(door.starts, 1);
  } finally { await bridge.stop(); await door.close(); }
});

// ---- going back into the phase before (Par, of the original, 2026-12-24: "if I accidentally click through the combat
// phase... I cannot reverse"): the answer that ended a phase is taken back, while no die has been thrown since
const laterMoves = (first, more = {}) => movesAt(first, { step: { round: 1, name: 'germansNonCombatMove', phase: 'move', player: 'Germans', first },
  question: { kind: 'move', seat: 'Germans', last: null, phase: 'noncombat', made: [] }, ...more });

test('a phase ended by mistake can be gone back into, from the save made before it was ended', async () => {
  const door = await fakeDoor();
  door.states = [movesAt(true), movesAt(false), laterMoves(true)];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' }, people: { Germans: 'Anna' } });
    assert.equal((await json('GET', '/api/game')).json.before, null, 'the turn has only begun');
    await json('POST', '/api/answer', { id: 1, answer: { from: 'Germany', to: 'Poland', units: { infantry: 1 } }, as: 'Anna' });
    assert.equal((await json('GET', '/api/game')).json.before, null, 'a move within the phase ends nothing');
    const atTheEnd = kept(work); // the attack moves as they stood, before they were ended
    await json('POST', '/api/answer', { id: 2, answer: { done: true }, as: 'Anna' });
    const look = (await json('GET', '/api/game')).json;
    assert.deepEqual(look.before, { step: 'germansCombatMove', round: 1, player: 'Germans' });
    assert.equal(look.back, null, 'the new phase has only just begun: there is nothing in it to start again');
    const newest = kept(work);
    assert.equal((await json('POST', '/api/back', { as: 'Bo', earlier: true })).status, 403, 'it is Anna\'s turn');
    door.states[2] = movesAt(false); // what a program started from that save shows: the attack moves again, as they stood
    const back = await json('POST', '/api/back', { as: 'Anna', earlier: true });
    assert.equal(back.status, 200);
    const started = door.startBodies.at(-1);
    assert.equal(started.save, atTheEnd.save, 'the engine is started from the save made before the phase was ended');
    assert.deepEqual(started.after, { game: 'g1', count: newest.count, answered: 2, dice: 0 }, 'and told the counts to carry on from');
    assert.ok(kept(work).count > newest.count, 'the next kept save is newer than any before');
    const after = (await json('GET', '/api/game')).json;
    assert.equal(after.state.step.name, 'germansCombatMove');
    assert.equal(after.before, null, 'it is not offered twice');
    assert.equal(fs.existsSync(path.join(work, 'pending.json')), false);
  } finally { await bridge.stop(); await door.close(); }
});

test('the phase before is not gone back into past the dice, nor once something has been done in the new phase, nor in another power\'s turn', async () => {
  const run = async (states, play) => {
    const door = await fakeDoor();
    door.states = states;
    const { bridge, json } = await bridgeOn(door, undefined, { ours });
    try { await json('POST', '/api/new', { seats: { Germans: 'person', Russians: 'person' } }); await play(json, door); } finally { await bridge.stop(); await door.close(); }
  };
  await run([movesAt(true), laterMoves(true, { dice: 2 })], async (json, door) => { // a battle was fought between the two
    await json('POST', '/api/answer', { id: 1, answer: { done: true } });
    assert.equal((await json('GET', '/api/game')).json.before, null);
    const no = await json('POST', '/api/back', { earlier: true });
    assert.equal(no.status, 409);
    assert.equal(door.starts, 1, 'the engine was not touched');
  });
  await run([movesAt(true), laterMoves(true), laterMoves(false)], async (json, door) => {
    await json('POST', '/api/answer', { id: 1, answer: { done: true } });
    assert.ok((await json('GET', '/api/game')).json.before, 'offered while the new phase has only begun');
    await json('POST', '/api/answer', { id: 2, answer: { from: 'Germany', to: 'Poland', units: { infantry: 1 } } });
    assert.equal((await json('GET', '/api/game')).json.before, null, 'a move has been made in the new phase');
    const no = await json('POST', '/api/back', { earlier: true });
    assert.equal(no.status, 409);
    assert.match(no.json.error, /start it again first/);
    assert.equal(door.starts, 1);
    // the new phase started again: it has only just begun once more, and the way back into the phase before is open again
    door.states[2] = laterMoves(true);
    assert.equal((await json('POST', '/api/back', {})).status, 200);
    assert.deepEqual((await json('GET', '/api/game')).json.before, { step: 'germansCombatMove', round: 1, player: 'Germans' });
  });
  const russia = movesAt(true, { step: { round: 1, name: 'russiansCombatMove', phase: 'move', player: 'Russians', first: true }, question: { kind: 'move', seat: 'Russians', last: null, phase: 'combat', made: [] } });
  await run([laterMoves(true), russia], async (json) => { // the answer ended the turn: the next phase is another power's
    await json('POST', '/api/answer', { id: 1, answer: { done: true } });
    assert.equal((await json('GET', '/api/game')).json.before, null);
    assert.equal((await json('POST', '/api/back', { earlier: true })).status, 409);
  });
  await run([movesAt(true), movesAt(false)], async (json) => { // with no phase ended at all
    assert.equal((await json('POST', '/api/back', { earlier: true })).status, 409);
  });
});

test('once the defender has sent planes up, the attack moves are not gone back into', async () => {
  // (the original, src/room.js goesBack: no one may see the answer and then think again. The program answers for a
  // defender by our rule as the battles begin, and asks nobody: only the board tells that it has.)
  const attack = { 'Irish Sea': { owner: 'Neutral', units: { Germans: { submarine: 2 }, British: { cruiser: 1 } } }, 'United Kingdom': { owner: 'British', units: { British: { fighter: 3, infantry: 2 } } } };
  const answered = { 'Irish Sea': { owner: 'Neutral', units: { Germans: { submarine: 2 }, British: { cruiser: 1, fighter: 2 } } }, 'United Kingdom': { owner: 'British', units: { British: { fighter: 1, infantry: 2 } } } };
  const battles = (board) => movesAt(true, { board, step: { round: 1, name: 'germansBattle', phase: 'battle', player: 'Germans', first: true }, question: { kind: 'battle', seat: 'Germans', last: null, battles: [] } });
  const run = async (board) => {
    const door = await fakeDoor();
    door.states = [movesAt(true, { board: attack }), battles(board)];
    const { bridge, json } = await bridgeOn(door, undefined, { ours });
    try {
      await json('POST', '/api/new', { seats: { Germans: 'person' } });
      await json('POST', '/api/answer', { id: 1, answer: { done: true } });
      const { before } = (await json('GET', '/api/game')).json;
      return { before, asked: (await json('POST', '/api/back', { earlier: true })).status, starts: door.starts };
    } finally { await bridge.stop(); await door.close(); }
  };
  assert.deepEqual(await run(answered), { before: null, asked: 409, starts: 1 }, 'planes went up: the engine is not touched');
  const quiet = await run(attack);
  assert.deepEqual(quiet.before, { step: 'germansCombatMove', round: 1, player: 'Germans' }, 'nobody went up: still offered');
});

test('if the engine will not go back, the game carries on from where it was', async () => {
  const door = await fakeDoor();
  door.states = [movesAt(true), movesAt(false), movesAt(false)];
  const { bridge, work, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' } });
    await json('POST', '/api/answer', { id: 1, answer: { from: 'Germany', to: 'Poland', units: { infantry: 1 } } });
    const before = kept(work);
    door.refuseAfter = true;
    const no = await json('POST', '/api/back', {});
    assert.equal(no.status, 409);
    assert.match(no.json.error, /carries on/);
    const look = (await json('GET', '/api/game')).json;
    assert.equal(look.running, true);
    assert.equal(look.state.answered, 1, 'the game is where it was');
    assert.equal(door.startBodies.at(-1).save, before.save);
    assert.equal(door.startBodies.at(-1).after, undefined);
  } finally { await bridge.stop(); await door.close(); }
});

test('a seat of ours is not offered the way back, and a look can ask for the battle events', async () => {
  const door = await fakeDoor();
  door.states = [movesAt(true), movesAt(false)];
  const { bridge, json } = await bridgeOn(door, undefined, { ours: () => ({ answer: () => null, refused: [] }) });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' } });
    await json('POST', '/api/answer', { id: 1, answer: { done: true } });
    // the program is asked for its battle events from where the keeper has them, whatever a page asks: the keeper keeps
    // them with the game, and tells a page from where the page is, in the game's own count
    door.fight({ battle: 'b1', what: 'start' }, { battle: 'b1', what: 'dice' }, { battle: 'b1', what: 'end' });
    const seen = (await json('GET', '/api/game?log=4&events=1')).json;
    assert.ok(seen.back);
    assert.equal(door.stateQueries.at(-1), '?log=4&events=0&objectives=1');
    assert.deepEqual(seen.state.events.map((e) => `${e.n} ${e.what}`), ['1 dice', '2 end']);
    assert.deepEqual([seen.state.eventsFrom, seen.state.eventsNext], [1, 3]);
    assert.equal((await json('GET', '/api/game?log=4')).json.state.events, undefined, 'a look that asks for none is told none');
    assert.equal(door.stateQueries.at(-1), '?log=4&events=3&objectives=1');
    assert.equal((await json('GET', '/api/game?events=abc')).status, 200);
    assert.equal(door.stateQueries.at(-1), '?log=0&events=3&objectives=1');
  } finally { await bridge.stop(); await door.close(); }
});

test('a person starts their attack moves again, on the real engine', { skip: !java && 'the Java program is not set up here' }, async () => {
  const work = tmp('back'), site = tmp('site'), pages = tmp('pages');
  const bridge = createBridge({ ...java, work, site, pages, port: 0, quiet: true, ours });
  await bridge.start();
  const json = async (method, p, body) => { const r = await fetch(bridge.url + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  const answer = async (state, reply) => (await json('POST', '/api/answer', { id: state.question.id, answer: reply })).json.state;
  try {
    let state = (await json('POST', '/api/new', { seats: { Germans: 'person' }, seed: 20261226, options: { 'Tech Development': false } })).json.state;
    state = await answer(state, { buy: { infantry: 2 } });
    while (state.question.kind !== 'move') state = await answer(state, { done: true });
    const menInPoland = (s) => s.board.Poland.units.Germans?.infantry ?? 0, before = menInPoland(state), money = state.pus.Germans;
    assert.equal((await json('GET', '/api/game')).json.back, null, 'the phase has only just begun');
    state = await answer(state, { from: 'Germany', to: 'Poland', units: { infantry: 2 } });
    assert.match(state.question.last, /^ok/);
    assert.equal(menInPoland(state), before + 2);
    assert.deepEqual((await json('GET', '/api/game')).json.back, { step: 'germansCombatMove', round: 1, player: 'Germans' });
    const back = await json('POST', '/api/back', {});
    assert.equal(back.status, 200);
    state = back.json.state;
    assert.deepEqual([state.question.kind, state.question.phase, state.question.made.length, state.step.first], ['move', 'combat', 0, true]);
    assert.equal(menInPoland(state), before, 'the men are back where they were');
    assert.equal(state.pus.Germans, money, 'the purchase, made a phase earlier, stands');
    assert.equal((await json('GET', '/api/game')).json.back, null);
    // and the phase is played again, differently
    state = await answer(state, { from: 'Germany', to: 'Poland', units: { infantry: 1 } });
    assert.match(state.question.last, /^ok/);
    assert.equal(menInPoland(state), before + 1);
  } finally { await bridge.stop(); }
});

// ---------- found by the review of part 3 ----------
test('a look says which run of the engine it saw, so a page can tell when its copy of the record is another one', async () => {
  const door = await fakeDoor(), { bridge, json } = await bridgeOn(door, undefined, { ours });
  try {
    await json('POST', '/api/new', { seats: { Germans: 'person' } });
    const first = (await json('GET', '/api/game')).json.epoch;
    assert.ok(typeof first === 'string' && first.length > 0);
    assert.equal((await json('GET', '/api/game')).json.epoch, first, 'the same while the same engine runs');
    await json('POST', '/api/new', { seats: { Germans: 'person' } });
    const second = (await json('GET', '/api/game')).json.epoch;
    assert.notEqual(second, first, 'another game');
    door.started = false;
    await json('POST', '/api/resume', {});
    assert.notEqual((await json('GET', '/api/game')).json.epoch, second, 'carried on in a fresh engine');
  } finally { await bridge.stop(); await door.close(); }
});

test('a seat change in a game kept before seats had kinds does not change what the engine is told', async () => {
  const door = await fakeDoor(), work = tmp('oldkept');
  // a kept record as stage 2 wrote it: the engine's seats, and nothing about kinds, people or ours
  const seats = { Germans: 'person', Russians: 'hard' };
  fs.writeFileSync(path.join(work, 'kept.json'), JSON.stringify({ save: b64({ answered: 0, game: 1 }), count: 1, answered: 0, seats, game: 'old' }));
  const { bridge, json } = await bridgeOn(door, work, { ours });
  try {
    assert.equal((await json('POST', '/api/resume', {})).status, 200);
    assert.equal((await json('POST', '/api/seat', { player: 'Germans', to: 'our-hard' })).status, 200);
    assert.deepEqual(kept(work).seats, seats, 'the engine is still told a person sits there');
    assert.equal(kept(work).kinds.Germans, 'our-hard');
    door.started = false;
    assert.equal((await json('POST', '/api/resume', {})).status, 200);
    assert.deepEqual(door.startBodies.at(-1).seats, seats);
  } finally { await bridge.stop(); await door.close(); }
});
