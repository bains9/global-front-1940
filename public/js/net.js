// Connection to a game room: reconnects, keeps the latest state, queues actions on seq.
import { toast } from './ui.js';

const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');

export const me = {
  get token() {
    let t = localStorage.getItem('gf.token');
    if (!t) { t = rand(); localStorage.setItem('gf.token', t); }
    return t;
  },
  get name() { return localStorage.getItem('gf.name') || ''; },
  set name(v) { localStorage.setItem('gf.name', v); },
};

export function rememberGame(id, name) {
  const list = JSON.parse(localStorage.getItem('gf.recent') || '[]').filter((g) => g.id !== id);
  list.unshift({ id, name, at: Date.now() });
  localStorage.setItem('gf.recent', JSON.stringify(list.slice(0, 8)));
}
export const recentGames = () => JSON.parse(localStorage.getItem('gf.recent') || '[]');
export function forgetGame(id) {
  localStorage.setItem('gf.recent', JSON.stringify(recentGames().filter((g) => g.id !== id)));
}

const DELETED = 4004; // the server closes a game's pages with this when the game is deleted (src/room.js)
const BEAT = 30_000; // how often to ask the server for a sign of life
const PATIENCE = 8_000; // and how long to wait for one before taking the connection for dead
const TOUCHES = ['pointermove', 'pointerdown', 'keydown']; // signs that somebody is at the page
const STALE = 180_000; // how old the host's view of who is here may get: the server says nothing when a page falls silent

export class Room {
  constructor(id) {
    this.id = id;
    this.room = null;
    this.game = null;
    this.canUndo = false;
    this.undoTo = null; // the phase Undo goes back to
    this.chat = [];
    this.listeners = new Set();
    this.waiters = new Map();
    this.nextRid = 1;
    this.retry = 0;
    this.closed = false;
    this.deleted = false; // whoever made the game has deleted it while this page was open
    this.outdated = false; // the server has moved to a newer version than this page
    this.status = 'connecting';
    this.answers = false; // the server has answered a heartbeat: one from before there was one never does
    this.wake = () => { if (document.visibilityState === 'visible') this.revive(); };
    document.addEventListener('visibilitychange', this.wake);
    globalThis.addEventListener?.('online', this.wake);
    this.touched = () => this.look();
    for (const e of TOUCHES) document.addEventListener(e, this.touched, { passive: true });
    this.connect();
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/games/${this.id}/ws`);
    let opened = false;
    this.ws = ws;
    ws.onopen = () => {
      opened = true;
      this.retry = 0;
      this.status = 'online';
      this.beat();
      ws.send(JSON.stringify({ t: 'hello', token: me.token, name: me.name }));
    };
    ws.onmessage = (ev) => {
      if (ws !== this.ws) return;
      clearTimeout(this.quiet);
      this.quiet = null;
      if (ev.data === 'pong') { this.answers = true; return; }
      const m = JSON.parse(ev.data);
      const waiter = m.rid != null ? this.waiters.get(m.rid) : null;
      if (waiter) this.waiters.delete(m.rid);
      if (m.t === 'state') {
        if (m.v) { this.v ??= m.v; this.outdated ||= m.v !== this.v; }
        this.room = m.room; this.game = m.game; this.canUndo = m.canUndo; this.undoTo = m.undoTo ?? null;
        const seat = !me.name && Object.values(m.room.seats ?? {}).find((s) => s?.mine);
        if (seat && seat.name !== 'Commander') me.name = seat.name; // a new device of someone signed in ('Commander': room.js's name for who gave none)
        this.fresh = Date.now();
        this.emit('state');
        waiter?.resolve();
      } else if (m.t === 'chat') {
        if (m.chat) this.chat = m.chat; else this.chat.push(m.line);
        this.emit('chat');
      } else if (m.t === 'error') {
        if (waiter) waiter.reject(new Error(m.msg));
        else toast(m.msg, 'error');
      }
    };
    ws.onclose = (ev) => {
      if (ev?.code === DELETED && ws === this.ws) { this.deleted = true; this.leave('This game was deleted.'); this.stop('missing'); } else this.dropped(ws, !opened);
    };
  }

  /** The connection is gone: closed, or taken for dead. Tell whoever was waiting on it, and get another. */
  dropped(ws, refused = false) {
    if (ws !== this.ws) return; // an old one, closing at last
    this.leave('Connection lost. Reconnecting…');
    if (this.closed) return;
    this.status = 'offline';
    this.emit('status');
    // The server turns away a socket for a game it doesn't know, or from someone who isn't signed in, and that looks like
    // any dropped connection. So when one never opened, or no game came through it, ask: only a clear answer stops the retrying.
    if (this.room && !refused) this.retryLater();
    else this.whyNot().then((why) => (why ? this.stop(why) : this.retryLater()));
  }

  /** Done with this connection: whoever was waiting on it hears why. */
  leave(why) {
    this.ws = null;
    clearTimeout(this.beating);
    clearTimeout(this.quiet);
    this.quiet = null;
    for (const w of this.waiters.values()) w.reject(new Error(why));
    this.waiters.clear();
  }

  /** Ask the server for a sign of life, now and every so often. Anything it sends counts as one. */
  beat() {
    clearTimeout(this.beating);
    const ws = this.ws;
    if (this.closed || ws?.readyState !== 1) return;
    ws.send('ping');
    if (this.room?.isHost && this.game && document.visibilityState === 'visible' && Date.now() - this.fresh >= STALE) ws.send(JSON.stringify({ t: 'who' }));
    if (this.answers) this.quiet ??= setTimeout(() => { this.dropped(ws); ws.close(); }, PATIENCE);
    this.beating = setTimeout(() => this.beat(), BEAT);
  }

  /** Somebody is at the page. In a turn of theirs the server hears of it, once, and then needn't email them that it's their turn. */
  look() {
    const g = this.game, turn = g && `${g.round}:${g.turn}`;
    if (!g || g.winner || turn === this.looked || this.ws?.readyState !== 1 || !this.room.seats?.[g.order?.[g.turn]]?.mine) return;
    this.looked = turn;
    this.ws.send(JSON.stringify({ t: 'seen', turn }));
  }

  /** Back in view, or back on the network: check the connection now, or reconnect now if it is waiting to. */
  revive() {
    if (this.closed) return;
    if (!this.retrying) { this.beat(); return; }
    clearTimeout(this.retrying);
    this.retrying = null;
    this.connect();
  }

  retryLater() {
    if (this.closed) return;
    const wait = Math.min(8000, 500 * 2 ** this.retry++);
    clearTimeout(this.retrying);
    this.retrying = setTimeout(() => { this.retrying = null; if (!this.closed) this.connect(); }, wait);
  }

  /** What keeps this page out: 'missing' (no such game), 'signin' (nobody is signed in here), or null when the server can't be reached or knows no reason. */
  async whyNot() {
    try { return { 404: 'missing', 401: 'signin' }[(await fetch(`/api/games/${this.id}/info`)).status] ?? null; } catch { return null; }
  }

  stop(why) {
    if (this.closed) return;
    this.closed = true;
    this.status = why;
    if (why === 'missing') forgetGame(this.id);
    this.emit('status');
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind) { for (const f of this.listeners) f(kind); }
  close() {
    this.closed = true;
    for (const t of [this.beating, this.quiet, this.retrying]) clearTimeout(t);
    document.removeEventListener('visibilitychange', this.wake);
    globalThis.removeEventListener?.('online', this.wake);
    for (const e of TOUCHES) document.removeEventListener(e, this.touched);
    this.ws?.close();
  }

  /** Send a request that the server answers with a state (or an error); resolves once applied. */
  send(obj) {
    if (this.ws?.readyState !== 1) return Promise.reject(new Error('Reconnecting… try again in a moment.'));
    const rid = this.nextRid++;
    return new Promise((resolve, reject) => {
      this.waiters.set(rid, { resolve, reject });
      this.ws.send(JSON.stringify({ ...obj, rid }));
    });
  }

  /** Fire-and-forget (chat). */
  post(obj) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj));
    else toast('Reconnecting… try again in a moment.', 'error');
  }

  /** Send a game action; resolves when the new state arrives, rejects with the server's reason. */
  act(action) {
    return this.send({ t: 'act', seq: this.game.seq, action });
  }
}
