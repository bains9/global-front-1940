// A stand-in for the Java program's door, for the tests of everything in front of it (the keeper, the bridge, the engine
// house, the game room). Not a test file.
import http from 'node:http';
import { createHouse } from '../triplea/house.mjs';

export const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
export const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));

/** A door that answers like the Java program's, with a script for what /save hands back. */
export async function fakeDoor(port = 0) {
  // states: instead of the one made-up question, a list of whole states; the one at the count of answers is shown
  const d = { started: false, answered: 0, count: 0, answers: [], saveCalls: 0, saveScript: [], seats: null, starts: 0, stops: 0, failed: null, trips: false, saveFails: false, holdNext: null, holdState: null, holdAnswer: null, onAnswer: null, states: null, options: null, stopGate: null, startBodies: [], stateQueries: [], refuseAfter: false, calls: [], asks: [], realLog: false, applyMs: 0, applying: null, askMs: 0, asksNow: 0, mostAsks: 0, events: [] };
  // events: this program's battle events, numbered from 0 for its own life (a fresh program's list is empty); fight(...) adds some
  d.fight = (...events) => { for (const e of events) d.events.push({ ...e, n: d.events.length }); };
  // calls: every path asked for, in order; asks: what each /ask was sent; realLog: the record is counted as the Java program counts it;
  // applyMs: an answer is taken at once and applied this much later, as on the engine's own thread; askMs: how long an ask takes; mostAsks: how many were ever in hand at once
  const reply = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  d.server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, 'http://x');
    d.calls.push(url.pathname);
    if (url.pathname === '/health') return reply(res, 200, { ok: true, started: d.started });
    if (url.pathname === '/start') {
      if (d.started) return reply(res, 409, { error: 'already started' });
      d.startBodies.push(body);
      if (body.after && d.refuseAfter) return reply(res, 400, { error: 'the dice have moved since that save' });
      // as a fresh Java program: nothing carried over but what the save holds
      d.started = true; d.starts++; d.failed = null; d.count = 0; d.events = []; d.seats = body.seats; d.options = body.options ?? null; d.answered = body.after ? body.after.answered : body.save ? unb64(body.save).answered : 0; if (body.after) d.count = body.after.count;
      return reply(res, 200, { ok: true });
    }
    if (!d.started) return reply(res, 409, { error: 'not started' });
    if (url.pathname === '/state') d.stateQueries.push(url.search);
    if (url.pathname === '/state') {
      const base = d.states?.[Math.min(d.answered, d.states.length - 1)];
      let out = base ? { ...base, answered: d.answered, failed: d.failed, question: d.failed || !base.question ? null : { ...base.question, id: d.answered + 1 } }
        : { answered: d.answered, busy: false, over: false, winners: [], failed: d.failed,
          question: d.failed ? null : { id: d.answered + 1, kind: d.answered ? 'move' : 'purchase', seat: 'Germans', last: null },
          step: { round: 1, name: 'germansPurchase', phase: 'purchase', player: 'Germans' }, pus: {}, board: {}, log: [], logNext: 0 };
      if (d.applying) out = { ...out, question: null, busy: true }; // an answer is being applied: nobody is asked anything
      if (d.realLog) { // the lines from where it was asked on, and that place plus their number: asked for none, it says nothing of the record's length
        const from = Math.max(0, Number(url.searchParams.get('log') ?? 0)), lines = (out.log ?? []).slice(from);
        out = { ...out, log: lines, logNext: from + lines.length };
      }
      if (url.searchParams.has('events')) { // the battle events from that number on, as the Java program tells them
        const from = Math.min(d.events.length, Number(url.searchParams.get('events')));
        out = { ...out, events: d.events.slice(from), eventsFrom: from, eventsNext: d.events.length };
      }
      const gate = d.holdState; d.holdState = null;
      if (gate) await gate; // this one reply, of the game as it was when asked, is held back until the test lets it go
      return reply(res, 200, out);
    }
    if (url.pathname === '/answer') {
      const gate = d.holdAnswer; d.holdAnswer = null;
      if (gate) await gate; // this one answer waits at the door until the test lets it in
      if (body.id !== d.answered + 1) return reply(res, 200, { taken: body.id <= d.answered ? 'duplicate' : 'not_open' });
      d.onAnswer?.(body);
      d.answers.push(body);
      if (d.trips) d.failed = 'java.lang.IllegalStateException: boom'; // an answer that trips the engine is not counted
      else if (d.applyMs) d.applying = new Promise((r) => setTimeout(() => { d.answered++; d.applying = null; r(); }, d.applyMs));
      else d.answered++;
      return reply(res, 200, { taken: 'applied' });
    }
    if (url.pathname === '/save') {
      d.saveCalls++;
      if (d.applying) await d.applying; // no save is made while an answer is being applied
      if (d.saveFails) return reply(res, 500, { error: 'java.io.IOException: disk' });
      const next = d.saveScript.shift() ?? { count: ++d.count, answered: d.answered };
      d.count = Math.max(d.count, next.count);
      const out = { save: b64({ answered: next.answered, game: d.starts }), count: next.count, answered: next.answered };
      const gate = d.holdNext; d.holdNext = null;
      if (gate) await gate; // this one reply is held back until the test lets it go
      return reply(res, 200, out);
    }
    if (url.pathname === '/ask') {
      d.asks.push(body);
      d.mostAsks = Math.max(d.mostAsks, ++d.asksNow);
      if (d.askMs) await new Promise((r) => setTimeout(r, d.askMs));
      d.asksNow--;
      return body.what === 'broken' ? reply(res, 500, { error: 'java.lang.UnsupportedOperationException' }) : reply(res, 200, { id: body.id, reach: [], ...(body.n !== undefined && { n: body.n }) });
    }
    if (url.pathname === '/stop') { const gate = d.stopGate; d.stopGate = null; if (gate) await gate; d.started = false; d.stops++; return reply(res, 200, { ok: true }); }
    reply(res, 404, { error: 'not found' });
  });
  await new Promise((r) => d.server.listen(port, '127.0.0.1', r));
  d.port = d.server.address().port;
  d.url = `http://127.0.0.1:${d.port}`;
  d.close = () => new Promise((r) => { d.server.closeAllConnections(); d.server.close(r); });
  return d;
}

/** An engine house (triplea/house.mjs) whose programs are stand-in doors. `doors` and `started` say what it made. */
export async function houseOn({ prepare = null, ...more } = {}) {
  const doors = [], started = [];
  const start = async (id) => {
    const d = await fakeDoor();
    d.game = id; doors.push(d); started.push(id);
    prepare?.(d, id); // what this program will say, set before anything is asked of it
    return { url: d.url, stop: async () => { d.put = 'stopped'; await d.close(); }, kill: async () => { d.put = 'killed'; await d.close(); } };
  };
  const house = createHouse({ start, port: 0, ...more });
  await house.start();
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(house.url + p, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return { house, doors, started, call, close: () => house.stop() };
}

/**
 * A stand-in for a room's own container (Cloudflare's `ctx.container`): its program is a stand-in door, reached only
 * through the port. `slow`: how many calls find nothing listening after a start. `never`: nothing ever listens.
 * `images`: as under the `durable_object` policy. `prepare(door)`: what each fresh program will say.
 */
export async function fakeContainer({ slow = 0, never = false, images = undefined, prepare = null } = {}) {
  const c = { running: false, starts: [], idle: [], destroyed: 0, doubles: 0, hosts: [], ports: [], doors: [], door: null, deaf: 0, images };
  const fresh = async () => { c.door = await fakeDoor(); c.doors.push(c.door); prepare?.(c.door); };
  await fresh();
  // `doubles`: starts asked for while one was running. Counted before the refusal, so a test sees them whatever the caller makes of it.
  c.start = (options = {}) => { if (c.running) { c.doubles++; throw new Error('the container is already running'); } c.running = true; c.starts.push(options); c.deaf = slow; };
  c.getTcpPort = (port) => ({
    fetch: async (url, init) => {
      const u = new URL(url);
      c.hosts.push(u.host); c.ports.push(port);
      if (!c.running || never || c.deaf-- > 0) throw new TypeError('fetch failed'); // nothing is listening there
      return fetch(c.door.url + u.pathname + u.search, init);
    },
  });
  c.destroy = async () => { c.destroyed++; c.running = false; await c.door.close(); await fresh(); }; // the next start is a fresh program
  c.setInactivityTimeout = async (ms) => { c.idle.push(ms); };
  c.close = () => c.door.close();
  return c;
}
