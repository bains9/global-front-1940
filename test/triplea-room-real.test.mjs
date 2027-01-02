// The whole way through with the real engine: the game room (src/war.js) → the engine house (triplea/house.mjs) → the
// Java program (TripleA's engine with our web host). Runs only when TRIPLEA_HOME (the TripleA copy, with the engine
// built) and JAVA_HOME are set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { created, join, HOST } from './site.mjs';
import { createHouse } from '../triplea/house.mjs';
import { engineHome, startHost } from '../triplea/host.mjs';
import { plainAnswer } from '../src/keeper.js';
import { ORDER } from '../public/engine/powers.js';

const home = engineHome(), skip = home ? false : 'set TRIPLEA_HOME and JAVA_HOME to run this one';

test('a war in its room: made in the lobby, answered, its program put away and started again, our computer playing its turn', { skip }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'room-real-'));
  const house = createHouse({ start: (id) => startHost({ javaHome: home.javaHome, install: home.install, work: path.join(work, id) }), port: 0, key: 'a-key-for-this-test-only' });
  await house.start();
  const quiet = console.log; console.log = () => {};
  try {
    const s = await created({ engine: 'triplea' }, { vars: { ENGINE_URL: house.url, ENGINE_KEY: 'a-key-for-this-test-only', ENGINE_XML: home.xml } });
    const room = s.entry.room, ann = join(s.entry);
    await ann.hello('Ann');
    // Germany is Ann's, Japan our own Hard's, the rest TripleA's Fast
    for (const p of ORDER) await ann.say(p === 'germany' ? { t: 'claim', power: p } : { t: 'bot', power: p, level: p === 'japan' ? 'hard' : 't-fast' });
    const got = await ann.say({ t: 'start' });
    assert.equal(got.find((m) => m.t === 'error')?.msg ?? null, null);
    assert.equal(room.meta.started, true);
    const look = async () => (await (await s.get(`/api/games/${s.id}/t/game?log=0`, { 'x-gf-token': HOST })).json());
    const answer = async (id, a) => (await (await s.send(`/api/games/${s.id}/t/answer`, { id, answer: a }, { 'x-gf-token': HOST })).json());

    let view = await look();
    assert.equal(view.running, true);
    assert.equal(view.state.question.seat, 'Germans');
    assert.deepEqual(view.mine, ['Germans']);
    assert.ok(Object.keys(view.state.board).length > 200, 'the whole board comes through');
    const first = view.state.question;
    assert.equal((await answer(first.id, plainAnswer(first))).taken, 'applied');
    assert.equal(room.get('t:kept').answered, first.id, 'the kept save holds the answer');

    // the program is put away, as after ten idle minutes: the save in the room is the game
    await fetch(`${house.url}/games/${s.id}/down`, { method: 'POST', headers: { authorization: 'Bearer a-key-for-this-test-only', 'content-type': 'application/json' }, body: '{}' });
    assert.deepEqual(house.programs(), []);
    const t0 = Date.now();
    view = await look();
    const woke = Date.now() - t0;
    assert.equal(view.running, true);
    assert.equal(view.state.question.seat, 'Germans');
    assert.equal(view.state.question.id, first.id + 1, 'the next question, not the first again');
    assert.deepEqual(house.programs(), [s.id]);

    // Ann plays Germany's turn out with plain answers; then TripleA's Fast plays Russia, and our Hard is asked for Japan
    for (let i = 0; i < 60 && view.state.question?.seat === 'Germans'; i++) {
      const q = view.state.question, r = await answer(q.id, plainAnswer(q));
      assert.equal(r.taken, 'applied');
      view = await look();
    }
    assert.notEqual(view.state.question?.seat, 'Germans', 'Germany\'s turn is over');
    const before = room.get('t:kept').answered;
    let ticks = 0;
    for (; ticks < 400 && !(room.war.last.seat === 'Germans' && room.war.last.round === 2); ticks++) {
      assert.ok(s.entry.ctx.alarm.at !== null, 'the room asks to be woken while computers play');
      s.entry.ctx.alarm.at = null;
      await room.alarm();
    }
    view = await look();
    assert.equal(view.state.question.seat, 'Germans');
    assert.equal(view.state.step.round, 2, 'round 2: every other power has played');
    assert.ok(view.ours.answers > 5, `our Hard answered for Japan itself (${view.ours.answers} answers, ${view.ours.plain} plain)`);
    assert.ok(room.get('t:kept').answered > before);
    assert.equal(room.war.fails, 0);
    console.error(`  the room woke its program in ${woke} ms; the round took ${ticks} wake-ups; our Hard gave ${view.ours.answers} answers of its own, ${view.ours.plain} plain, ${view.ours.refused} refused`);
  } finally {
    console.log = quiet;
    await house.stop();
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('a war on our Standard with both options switched off: the engine has them off, and a turn pays for land alone', { skip: skip || (home.standard ? false : 'the TripleA copy has no Standard rules file') }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'room-real-'));
  const house = createHouse({ start: (id) => startHost({ javaHome: home.javaHome, install: home.install, work: path.join(work, id) }), port: 0, key: 'a-key-for-this-test-only' });
  await house.start();
  const quiet = console.log; console.log = () => {};
  try {
    const s = await created({ engine: 'triplea' }, { vars: { ENGINE_URL: house.url, ENGINE_KEY: 'a-key-for-this-test-only', ENGINE_XML: home.xml, ENGINE_STANDARD: home.standard } });
    const room = s.entry.room, ann = join(s.entry);
    await ann.hello('Ann');
    for (const p of ORDER) await ann.say(p === 'germany' ? { t: 'claim', power: p } : { t: 'bot', power: p, level: 't-fast' });
    await ann.say({ t: 'settings', options: { bonuses: false, scramble: false } });
    const got = await ann.say({ t: 'start' });
    assert.equal(got.find((m) => m.t === 'error')?.msg ?? null, null);
    const look = async () => (await (await s.get(`/api/games/${s.id}/t/game?log=0`, { 'x-gf-token': HOST })).json());
    const answer = async (q) => (await (await s.send(`/api/games/${s.id}/t/answer`, { id: q.id, answer: plainAnswer(q) }, { 'x-gf-token': HOST })).json());
    let view = await look();
    assert.equal(view.room.file, 'standard');
    assert.deepEqual(['National Objectives', 'Scramble Rules In Effect', 'Tech Development'].map((k) => view.state.options[k]), [false, false, false]);
    assert.ok(Object.values(view.state.objectives).every((list) => !list.length), 'no power has a bonus to collect');
    assert.deepEqual(view.state.collect.Germans, { ...view.state.collect.Germans, land: 30, total: 30 });
    // the save is the game: a program started from it has the same rules
    await answer(view.state.question);
    await fetch(`${house.url}/games/${s.id}/down`, { method: 'POST', headers: { authorization: 'Bearer a-key-for-this-test-only', 'content-type': 'application/json' }, body: '{}' });
    view = await look();
    assert.equal(view.state.options['National Objectives'], false);
    assert.equal(view.state.question.seat, 'Germans');
    for (let i = 0; i < 60 && view.state.question?.seat === 'Germans'; i++) { assert.equal((await answer(view.state.question)).taken, 'applied'); view = await look(); }
    assert.equal(view.state.pus.Germans, 60, '30 kept and 30 for land: with the bonuses on it would be 70');
  } finally {
    console.log = quiet;
    await house.stop();
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('on the real engine: attack moves ended by mistake are gone back into, but not once the defender has sent planes up', { skip: skip || (home.standard ? false : 'the TripleA copy has no Standard rules file') }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'room-real-'));
  const house = createHouse({ start: (id) => startHost({ javaHome: home.javaHome, install: home.install, work: path.join(work, id) }), port: 0, key: 'a-key-for-this-test-only' });
  await house.start();
  const quiet = console.log; console.log = () => {};
  try {
    const s = await created({ engine: 'triplea' }, { vars: { ENGINE_URL: house.url, ENGINE_KEY: 'a-key-for-this-test-only', ENGINE_XML: home.xml, ENGINE_STANDARD: home.standard } });
    const ann = join(s.entry);
    await ann.hello('Ann');
    for (const p of ORDER) await ann.say(p === 'germany' ? { t: 'claim', power: p } : { t: 'bot', power: p, level: 'normal' });
    await ann.say({ t: 'start' });
    const look = async () => (await (await s.get(`/api/games/${s.id}/t/game?log=0`, { 'x-gf-token': HOST })).json());
    const back = () => s.send(`/api/games/${s.id}/t/back`, { earlier: true }, { 'x-gf-token': HOST });
    let view = await look();
    const answer = async (given) => {
      const r = await (await s.send(`/api/games/${s.id}/t/answer`, { id: view.state.question.id, answer: given }, { 'x-gf-token': HOST })).json();
      assert.equal(r.taken, 'applied');
      view = await look();
    };
    const sail = async (from, to) => { await answer({ from: `${from} Sea Zone`, to: `${to} Sea Zone`, units: { submarine: 1 } }); assert.match(view.state.question.last, /^ok/, `${from} to ${to}`); };
    for (let i = 0; i < 5 && view.state.step.name !== 'germansCombatMove'; i++) await answer(plainAnswer(view.state.question));
    // two attacks out of reach of any air base: nobody is asked anything, and no die is thrown until one is chosen
    await sail(117, 106); await sail(103, 91);
    await answer({ done: true });
    assert.equal(view.state.step.name, 'germansBattle');
    assert.deepEqual(view.before, { step: 'germansCombatMove', round: 1, player: 'Germans' });
    assert.equal((await back()).status, 200);
    view = await look();
    assert.equal(view.state.step.name, 'germansCombatMove');
    assert.equal(view.state.question.made.length, 2, 'the moves stand as they were');
    // and one the planes in Scotland and the United Kingdom can rise to
    await sail(118, 109);
    await answer({ done: true });
    assert.equal(view.state.step.name, 'germansBattle');
    assert.ok(view.state.log.some((l) => /^British scrambles \d+ units? out of /.test(l.trim())), 'the UK sends planes up');
    assert.equal(view.before, null, 'not offered');
    assert.equal((await back()).status, 409);
    assert.equal((await look()).state.step.name, 'germansBattle', 'and refused when asked for');
  } finally {
    console.log = quiet;
    await house.stop();
    fs.rmSync(work, { recursive: true, force: true });
  }
});
