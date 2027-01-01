// Stand-ins for Cloudflare's storage and sockets, so that the tests run the real server (src/worker.js) in Node.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

registerHooks({
  resolve: (name, ctx, next) => (name === 'cloudflare:workers'
    ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : next(name, ctx)),
});
globalThis.WebSocketRequestResponsePair = class { constructor(request, response) { this.request = request; this.response = response; } };
export const { GameRoom, Account, default: worker } = await import('../src/worker.js');

/** An object's storage and sockets: SQLite as a Durable Object has it, `exec` returning a cursor. */
export function roomContext() {
  const db = new DatabaseSync(':memory:'), sockets = [];
  const exec = (q, ...args) => {
    const st = db.prepare(q), rows = /^\s*SELECT/i.test(q) ? st.all(...args) : (st.run(...args), []);
    return { toArray: () => rows, one: () => rows[0] };
  };
  const alarm = { at: null }; // the one wake-up a room can ask for
  const storage = { sql: { exec }, getAlarm: async () => alarm.at, setAlarm: async (at) => { alarm.at = at; }, deleteAlarm: async () => { alarm.at = null; },
    deleteAll: async () => { for (const t of tables({ db })) db.exec(`DROP TABLE ${t}`); } };
  const blocked = []; // what a room held everything back for while it came to life
  return { db, sockets, alarm, storage, blocked, waitUntil() {}, blockConcurrencyWhile: (work) => { const p = Promise.resolve().then(work); blocked.push(p); return p; },
    getWebSockets: () => sockets, acceptWebSocket: (s) => sockets.push(s), setWebSocketAutoResponse(x) { this.auto = x; },
    getWebSocketAutoResponseTimestamp: (s) => s.heard ?? null }; // when a page's last sign of life was answered
}
export const tables = (ctx) => ctx.db.prepare('SELECT name FROM sqlite_master WHERE type = \'table\' AND name NOT LIKE \'sqlite_%\' ORDER BY name').all().map((r) => r.name);

/**
 * The worker with its rooms and accounts, each kept by name as Cloudflare keeps them. `limit` is what the rate limiter
 * answers; `vars` its settings; `room(ctx, name)` gives a room's stand-in context something more (a container of its own).
 */
export function site({ limit, vars = {}, room = null } = {}) {
  const rooms = new Map(), accounts = new Map(), asked = [];
  const ACCOUNTS = { getByName: (n) => { if (!accounts.has(n)) accounts.set(n, new Account(roomContext(), vars)); return accounts.get(n); } };
  const env = {
    ...vars, ACCOUNTS,
    ROOMS: {
      idFromName: (n) => n,
      get: (n) => {
        if (!rooms.has(n)) { const ctx = roomContext(); room?.(ctx, n); rooms.set(n, { ctx, room: new GameRoom(ctx, { ...vars, ACCOUNTS }) }); }
        return { fetch: (r) => rooms.get(n).room.fetch(r) };
      },
    },
    ...(limit ? { NEW_GAMES: { limit: async ({ key }) => { asked.push(key); return { success: limit(asked.length) }; } } } : {}),
  };
  const send = (path, body, headers = {}) => worker.fetch(new Request(`https://front.example${path}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers }), env);
  const post = (body, headers = {}) => send('/api/games', body, headers);
  return { env, rooms, accounts, asked, send, post, get: (path, headers = {}) => worker.fetch(new Request(`https://front.example${path}`, { headers }), env) };
}

export const HOST = 'h'.repeat(36);
/** A page's connection to a room. `acct`: the account the worker says it is signed in to. */
export function join(entry, token = HOST, acct = null) {
  const got = [], ws = { readyState: 1, send: (m) => got.push(JSON.parse(m)), close() {}, a: acct && { token: null, name: null, acct }, serializeAttachment(a) { this.a = structuredClone(a); }, deserializeAttachment() { return this.a; } };
  entry.ctx.sockets.push(ws);
  const say = async (m) => { got.length = 0; await entry.room.webSocketMessage(ws, typeof m === 'string' ? m : JSON.stringify(m)); return got; };
  return { ws, say, hello: (name = 'Host') => say({ t: 'hello', token, name }), leave: () => { entry.ctx.sockets.splice(entry.ctx.sockets.indexOf(ws), 1); return entry.room.webSocketClose(ws); } };
}
export async function created(body = {}, opts) {
  const s = site(opts), r = await s.post({ name: 'Test war', rules: 'standard', token: HOST, ...body });
  assert.equal(r.status, 200);
  const { id } = await r.json();
  return { ...s, id, entry: s.rooms.get(id) };
}
