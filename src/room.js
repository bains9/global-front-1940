// GameRoom: one Durable Object per game. Holds seats, the authoritative game state and the sockets.
import { DurableObject } from 'cloudflare:workers';
import { SETUP } from '../public/engine/board.js';
import { upgradeState } from '../public/engine/upgrade.js';
import { newGame, applyAction, GameError, activePower, powerName } from '../public/engine/index.js';
import { hasRuleset, cleanOptions } from '../public/engine/rules.js';
import { ORDER, POWERS } from '../public/engine/powers.js';
import { botPhase, BOT_LEVELS } from '../public/engine/bot.js';
import { mailSet } from './mail.js';
import { War, T_LEVELS, canWar, fileFor, fileOf } from './war.js';

const UNDOABLE = new Set(['move', 'seaFight', 'takeBack', 'place', 'buy', 'repair']);
// The end of a phase can be taken back too, so that a phase clicked away by accident isn't lost: until a die is rolled, the
// defender has answered (planes that scramble or rise to a raid; no one may see that and then think again), or the turn passes.
const goesBack = (was, now, dice) => !dice && !now.winner && was.round === now.round && was.turn === now.turn
  && !Object.values(now.zones).some((z) => z.units.some((u) => u.scrambled || u.intercept));
const MAX_UNDO = 40;
// Computer players. A computer's whole turn is played in one wake-up of this object (an alarm), so it costs one
// billed request, one write of the game and one broadcast. Nothing is scheduled while a person is to move, and no
// timer is held open: between wake-ups the object sleeps.
const BOT_PAUSE_MS = 1200; // before each computer turn, so that people can follow a run of them
const botSeat = (level) => ({ bot: level, name: `Computer (${(BOT_LEVELS[level] ?? T_LEVELS[level]).name})` });
// A page asks for a sign of life every half minute (net.js). One that hasn't for this long has gone, whether or not its
// connection was ever closed: a laptop that goes to sleep doesn't say so.
const AWAY_MS = 180_000;
const CHAT_MOST = 8, CHAT_MS = 10_000; // so many chat messages in so long, from one player
// Someone whose turn has come gets an email if they haven't touched the game's page by then (a page left open doesn't count).
const MAIL_WAIT_MS = 600_000;
const MAIL_AGAIN_MS = 900_000, MAIL_TRIES = 3; // when the sending fails for a passing reason
// Who holds a seat: a browser's own key, or `acct:` and an account's name for someone signed in (worker.js says who that is).
const ofAccount = (id) => `acct:${id}`;
const accountOf = (key) => (key?.startsWith('acct:') ? key.slice(5) : null);
const isKey = (key) => typeof key === 'string' && key.length >= 16 && !key.startsWith('acct:');
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const MAX_MESSAGE = 16384; // characters: the longest real one names every casualty of a very big battle

function rng() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // the page's heartbeat (net.js), answered without waking the room
    // Any address of the right shape opens a room, so one without a game must leave nothing behind: its tables come with the game (init).
    const made = this.sql.exec('SELECT name FROM sqlite_master WHERE type = ? AND name = ?', 'table', 'kv').toArray().length > 0;
    this.meta = made ? this.get('meta') : null;
    this.game = made ? upgradeState(this.get('game')) : null;
    this.chat = (made && this.get('chat')) || [];
    this.turn = made ? this.get('turn') : null; // for the emails: see noteTurn
    this.said = new Map(); // token -> when they last wrote in the chat
    // A game on TripleA's engine (war.js): its rules and dice are a Java program's, and `game` stays empty. Every other game has none.
    this.war = this.meta?.engine === 'triplea' ? new War(this) : null;
    // Its container may have outlived the room's last time in memory: the room says again how long it is kept (engine.js), before anything else.
    if (this.war?.engine.keep) void ctx.blockConcurrencyWhile(() => this.war.engine.keep());
  }

  createTables() {
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS undo (i INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT NOT NULL)');
  }

  get(k) {
    const row = this.sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    return row ? JSON.parse(row.v) : null;
  }
  put(k, v) { this.sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v)); }

  // Undo history: one row per snapshot (rows are capped at 2 MB).
  undoCount() { return this.sql.exec('SELECT COUNT(*) AS n FROM undo').one().n; }
  undoPush(state) {
    this.sql.exec('INSERT INTO undo (v) VALUES (?)', JSON.stringify(state));
    if (this.undoCount() > MAX_UNDO) this.sql.exec('DELETE FROM undo WHERE i = (SELECT MIN(i) FROM undo)');
  }
  undoPop() {
    const row = this.sql.exec('SELECT i, v FROM undo ORDER BY i DESC LIMIT 1').toArray()[0];
    if (!row) return null;
    this.sql.exec('DELETE FROM undo WHERE i = ?', row.i);
    return upgradeState(JSON.parse(row.v));
  }
  undoClear() { this.sql.exec('DELETE FROM undo'); }
  /** The phase Undo would go back to; null when there is nothing to undo. */
  undoTo() { return this.sql.exec("SELECT json_extract(v, '$.phase') AS phase FROM undo ORDER BY i DESC LIMIT 1").toArray()[0]?.phase ?? null; }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.endsWith('/init') && req.method === 'POST') {
      if (this.meta) return Response.json({ error: 'exists' }, { status: 409 });
      const body = await req.json();
      const token = body.account ? ofAccount(body.account) : isKey(body.token) ? body.token.slice(0, 64) : null; // as `hello` reads it
      this.createTables();
      this.meta = {
        id: body.id, name: String(body.name || 'New war').slice(0, 60), created: Date.now(),
        host: token, rules: hasRuleset(body.rules) ? body.rules : 'standard', options: cleanOptions(body.options), seats: {}, started: false,
      };
      // Only where this server has been told of an engine. Standard is the one ruleset of ours that engine plays so far, whatever was asked for.
      if (body.engine === 'triplea' && canWar(this.env, body.id, this.ctx)) Object.assign(this.meta, { engine: 'triplea', rules: 'standard', file: fileFor(this.env) });
      this.put('meta', this.meta);
      if (this.meta.engine) this.war = new War(this);
      return Response.json({ ok: true });
    }
    if (!this.meta) return new Response('No such game', { status: 404 });
    const t = url.pathname.match(/\/t\/(game|answer|ask|back)$/);
    if (t) { // the play page of a TripleA game: a look, an answer, a question about the board, a phase started again
      if (!this.war) return Response.json({ error: 'This game is not played on TripleA\'s engine.' }, { status: 409 });
      const acct = req.headers.get('x-gf-account'), key = req.headers.get('x-gf-token'); // the account from the worker alone; the key as `hello` takes it
      return this.war.fetch(t[1], req, acct ? ofAccount(acct) : isKey(key) ? key.slice(0, 64) : null);
    }
    if (req.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ token: null, name: null, acct: req.headers.get('x-gf-account') });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname.endsWith('/bring') && req.method === 'POST') { // someone signed in: from the worker, never from outside
      const { token } = await req.json(), acct = req.headers.get('x-gf-account');
      if (acct && isKey(token) && this.bringAlong(token.slice(0, 64), ofAccount(acct))) {
        await this.tellAccount(ofAccount(acct));
        this.broadcast();
      }
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith('/part') && req.method === 'POST') { // someone signed out: also from the worker
      const acct = req.headers.get('x-gf-account');
      for (const ws of this.ctx.getWebSockets()) {
        if (!acct || ws.deserializeAttachment()?.acct !== acct) continue;
        ws.serializeAttachment({ token: null, name: null, acct: null });
        try { ws.close(4001, 'Signed out'); } catch { /* already closed */ }
      }
      this.broadcast();
      return Response.json({ ok: true });
    }
    const what = url.pathname.match(/\/(mine|delete)$/)?.[1];
    if (what && req.method === 'POST') { // the "Remove" button under Your games: from the worker, never from outside
      const { token: sent } = await req.json(), acct = req.headers.get('x-gf-account'), key = isKey(sent) ? sent.slice(0, 64) : null;
      if (!this.meta) return new Response('No such game', { status: 404 }); // deleted while this was being read
      const token = acct ? ofAccount(acct) : key;
      if (acct && key) this.bringAlong(key, token); // as `hello` does
      const host = !!token && this.meta.host === token;
      if (what === 'mine') return Response.json({ host, others: this.people(token), plays: this.powersOf(token).map((p) => powerName(p, this.game ?? this.meta)) });
      if (!host) return new Response('Only whoever made this game can delete it.', { status: 403 });
      await this.remove();
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith('/info')) {
      return Response.json({ name: this.meta.name, rules: this.meta.rules, engine: this.meta.engine ?? null, started: this.meta.started, seats: this.publicSeats(null) });
    }
    return new Response('Not found', { status: 404 });
  }

  // ---- sockets ----
  async webSocketMessage(ws, raw) {
    if (!this.meta || typeof raw !== 'string' || raw.length > MAX_MESSAGE) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (typeof msg !== 'object' || msg === null) return;
    const who = ws.deserializeAttachment() || {};
    const rid = typeof msg.rid === 'number' ? msg.rid : null;
    this.reply = { ws, rid };
    let others = []; // whose lists of games this changes, besides the player's own
    const running = !!this.war && this.meta.started; // a running TripleA war: its keeper is told of seat changes
    try {
      switch (msg.t) {
        case 'hello': {
          const key = String(msg.token || '').slice(0, 64);
          if (!isKey(key)) throw new GameError('Bad player token.');
          const token = who.acct ? ofAccount(who.acct) : key, now = { ...who, token, name: '' };
          if (who.acct) this.bringAlong(key, token);
          // A player's new device doesn't know what they are called; their seat does.
          now.name = String(msg.name || Object.values(this.meta.seats).flatMap((s) => [s, s.for]).find((s) => s?.token === token)?.name || 'Commander').slice(0, 24);
          ws.serializeAttachment(now);
          if (!this.meta.host) { this.meta.host = token; this.put('meta', this.meta); }
          this.tellAccount(token);
          this.send(ws, { t: 'chat', chat: this.chat });
          this.broadcast();
          await this.wakeBot(); // in case a computer's turn was lost on the way
          return;
        }
        case 'name': {
          const name = String(msg.name || 'Player').slice(0, 24);
          ws.serializeAttachment({ ...who, name });
          for (const s of Object.values(this.meta.seats)) for (const x of [s, s.for]) if (x?.token && x.token === who.token) x.name = name;
          this.put('meta', this.meta);
          this.broadcast();
          return;
        }
        case 'claim': {
          this.need(who);
          if (!ORDER.includes(msg.power)) throw new GameError('Unknown nation.');
          const seat = this.meta.seats[msg.power];
          if (seat && seat.token !== who.token) throw new GameError(`${POWERS[msg.power].name} is taken by ${seat.name}.`);
          this.meta.seats[msg.power] = { token: who.token, name: who.name };
          break;
        }
        case 'bot': { // the host seats a computer player, or changes its level
          this.need(who); this.hostOnly(who);
          if (!ORDER.includes(msg.power)) throw new GameError('Unknown nation.');
          this.war?.mustBeFree(msg.power);
          this.needLevel(msg.level, !this.meta.started);
          const seat = this.meta.seats[msg.power];
          if (seat && !seat.bot) throw new GameError(`${POWERS[msg.power].name} is taken by ${seat.name}: free the seat first.`);
          if (this.meta.started) this.needPerson(msg.power);
          this.meta.seats[msg.power] = { ...botSeat(msg.level), ...(seat?.for && { for: seat.for }) };
          break;
        }
        // The host lets the computer play for someone who has gone: all their seats, which are kept for them (`for`).
        case 'standIn': {
          this.need(who); this.hostOnly(who);
          if (!this.meta.started) throw new GameError('The game hasn\'t started.');
          if (!ORDER.includes(msg.power)) throw new GameError('Unknown nation.');
          this.needLevel(msg.level);
          const seat = this.meta.seats[msg.power];
          if (!seat?.token) throw new GameError('No player holds that seat.');
          if (this.online().has(seat.token)) throw new GameError(`${seat.name} is connected. The computer can take over only for someone who is offline.`);
          const theirs = this.powersOf(seat.token);
          this.needPerson(...theirs);
          for (const p of theirs) this.meta.seats[p] = { ...botSeat(msg.level), for: { token: seat.token, name: seat.name } };
          this.say(`The computer (${BOT_LEVELS[msg.level].name}) now plays ${this.names(theirs)} for ${seat.name}, who can take over again at any time.`);
          break;
        }
        case 'back': { // ...and they take their seats back
          this.need(who);
          const kept = ORDER.filter((p) => this.meta.seats[p]?.for?.token === who.token);
          if (!kept.length) throw new GameError('No seat is being kept for you.');
          for (const p of kept) this.meta.seats[p] = { token: who.token, name: who.name };
          this.say(`${who.name} is back and plays ${this.names(kept)} again.`);
          break;
        }
        case 'seen': // the player is at the page, now that it's their turn
          this.need(who);
          if (typeof msg.turn === 'string' && msg.turn === this.turnKey() && this.meta.seats[this.mover()]?.token === who.token) this.seen();
          return;
        case 'who': this.need(who); this.sendState(ws); return; // who is here now: nothing is sent when a page falls silent
        case 'release': {
          this.need(who);
          const seat = ORDER.includes(msg.power) ? this.meta.seats[msg.power] : null;
          if (!seat || ((seat.bot || seat.token !== who.token) && this.meta.host !== who.token)) throw new GameError('Not your seat.');
          this.war?.mustBeFree(msg.power);
          others = [seat.token, seat.for?.token];
          delete this.meta.seats[msg.power];
          break;
        }
        case 'settings': {
          this.need(who); this.hostOnly(who);
          if (this.meta.started) throw new GameError('The game has started.');
          if (this.starting) throw new GameError('The war is already starting: its settings are fixed.'); // the engine has been told them
          if (hasRuleset(msg.rules) && !this.war) this.meta.rules = msg.rules;
          if (msg.options) this.meta.options = cleanOptions(msg.options);
          if (msg.name) { this.meta.name = String(msg.name).slice(0, 60); others = Object.values(this.meta.seats).map((s) => s.token); }
          break;
        }
        case 'start': {
          this.need(who); this.hostOnly(who);
          if (this.meta.started) throw new GameError('Already started.');
          const empty = ORDER.filter((p) => !this.meta.seats[p]);
          if (empty.length) throw new GameError(`Nobody has claimed: ${empty.map((p) => POWERS[p].name).join(', ')}.`);
          this.needPerson();
          if (this.starting) throw new GameError('The war is already starting. It takes a few seconds.');
          if (this.war) { // a fresh Java program and a new game in it: a few seconds, in which a second click must not start another
            this.starting = true;
            try { await this.war.start(); } finally { this.starting = false; }
          }
          else this.game = newGame({ rules: this.meta.rules, options: cleanOptions(this.meta.options), setup: SETUP });
          this.meta.started = true;
          this.undoClear();
          if (this.game) this.put('game', this.game);
          this.turn = { key: null, last: who.token }; // whoever starts the war is there
          break;
        }
        case 'act': {
          this.need(who);
          if (this.war) throw new GameError('This game is played on TripleA\'s engine: its orders go through its own page.');
          if (!this.game) throw new GameError('The game hasn\'t started.');
          const p = activePower(this.game);
          const seat = this.meta.seats[p];
          if (!seat || seat.token !== who.token) throw new GameError(`It's ${POWERS[p].name}'s turn.`);
          if (msg.seq !== this.game.seq) {
            this.reply = null;
            this.sendState(ws);
            this.reply = { ws, rid };
            throw new GameError('Out of date: refreshed, try again.');
          }
          this.turn ??= { key: this.turnKey(), last: who.token }; // a game from before the emails
          this.seen();
          const a = msg.action;
          if (a?.type === 'undo') {
            const prev = this.undoPop();
            if (!prev) throw new GameError('Nothing to undo.');
            prev.seq = this.game.seq + 1;
            this.game = prev;
          } else {
            let dice = 0;
            const next = applyAction(this.game, a, { rng: () => { dice++; return rng(); }, power: p });
            if (UNDOABLE.has(a.type) || (a.type === 'endPhase' && goesBack(this.game, next, dice))) this.undoPush(this.game);
            else this.undoClear();
            this.game = next;
          }
          this.put('game', this.game);
          break;
        }
        case 'chat': {
          this.need(who);
          const text = String(msg.text || '').trim().slice(0, 300);
          if (!text) return;
          const said = (this.said.get(who.token) ?? []).filter((at) => at > Date.now() - CHAT_MS);
          if (said.length >= CHAT_MOST) throw new GameError('That\'s a lot of messages: wait a few seconds.');
          this.said.set(who.token, [...said, Date.now()]);
          const line = { at: Date.now(), name: who.name, power: this.powersOf(who.token)[0] || null, text };
          this.chat.push(line);
          if (this.chat.length > 200) this.chat.shift();
          this.put('chat', this.chat);
          for (const s of this.ctx.getWebSockets()) this.send(s, { t: 'chat', line });
          return;
        }
        default: return;
      }
      if (running && ['claim', 'bot', 'standIn', 'back', 'release'].includes(msg.t)) {
        // The room's seats are what counts. If the rules program cannot be told just now, the change stands, everyone sees
        // it, whoever asked is told why, and the war tells its keeper as soon as it can (war.js).
        try { await this.war.reseat(); } catch (e) { this.put('meta', this.meta); this.broadcast(); await this.wakeBot(); throw e; }
      }
      this.put('meta', this.meta);
      this.noteTurn();
      if (['claim', 'back', 'release', 'settings'].includes(msg.t)) for (const t of new Set([who.token, ...others])) this.tellAccount(t);
      this.broadcast();
      await this.wakeBot();
    } catch (e) {
      if (e instanceof GameError) this.send(ws, { t: 'error', msg: e.message, rid });
      else { console.error(e); this.send(ws, { t: 'error', msg: 'Something went wrong on the server. Try again.', rid }); }
    } finally {
      this.reply = null;
    }
  }

  async webSocketClose(ws) { try { ws.close(); } catch { /* already closed */ } this.broadcast(ws); }
  async webSocketError(ws) { this.broadcast(ws); }

  // ---- computer players ----
  // A game played by computers alone would run, and bill, for ever: every game keeps one person in it, so that the
  // computers only ever play up to that person's next turn.
  needPerson(...except) {
    if (!ORDER.some((p) => !except.includes(p) && this.meta.seats[p]?.token)) throw new GameError('At least one nation needs a person to play it.');
  }
  botToMove() {
    if (!this.game || this.game.winner) return null;
    const p = activePower(this.game);
    return this.meta.seats[p]?.bot ? p : null;
  }
  /**
   * If a computer is to move, wake up shortly to play its turn; if somebody may need an email, wake up when it is due. Called
   * after anything that can pass the turn. There is one alarm for both, so a computer's turn takes the place of a later email.
   */
  async wakeBot() {
    const due = [this.war?.nextTick(), this.turn?.due].filter(Boolean);
    const at = this.botToMove() ? Date.now() + BOT_PAUSE_MS : due.length ? Math.min(...due) : null, set = await this.ctx.storage.getAlarm();
    if (at && (set === null || set > at)) await this.ctx.storage.setAlarm(at);
  }
  async alarm() {
    if (this.war) { await this.war.tick(); await this.mailTurn(); await this.wakeBot(); return; }
    const p = this.botToMove();
    if (p) this.playBot(p); else await this.mailTurn();
    await this.wakeBot(); // the next seat may be a computer too
  }
  playBot(p) {
    this.turn ??= { key: this.turnKey(), last: null }; // a game from before the emails
    const level = this.meta.seats[p].bot, round = this.game.round;
    let game = this.game;
    try {
      for (let i = 0; i < 8 && !game.winner && activePower(game) === p && game.round === round; i++) game = botPhase(game, { level, rng }).state;
    } catch (e) {
      // The computer could not finish. Keep what it did, free its seat and say so: a person, or another computer, can take over.
      console.error(e);
      delete this.meta.seats[p];
      this.put('meta', this.meta);
      this.say(`The computer couldn't finish ${POWERS[p].name}'s turn, so the seat is free: anyone can take it.`);
    }
    if (game !== this.game) {
      this.game = game;
      this.undoClear();
      this.put('game', game);
      this.noteTurn();
    }
    this.broadcast();
  }

  // ---- "it's your turn" emails (docs/superpowers/specs/2026-12-23-turn-emails-design.md) ----
  turnKey() { return this.war ? this.war.turnKey() : this.game && !this.game.winner ? `${this.game.round}:${this.game.turn}` : null; }
  /** The power whose move it is, or null. */
  mover() { return this.war ? this.war.mover() : this.game && !this.game.winner ? activePower(this.game) : null; }
  /**
   * Has the turn passed? Then settle whether whoever has it now may need an email. What is kept: `key`, the turn; `last`, who
   * had the last turn a person played; `due`, when to write to them; `tries`, how often that has failed; `seen`, no need to.
   */
  noteTurn() {
    const key = this.turnKey();
    if (!this.turn || this.turn.key === key) return;
    const token = key && this.meta.seats[this.mover()]?.token, people = new Set(ORDER.map((p) => this.meta.seats[p]?.token).filter(Boolean));
    const write = accountOf(token) && token !== this.turn.last && people.size > 1 && mailSet(this.env);
    this.turn = { key, last: token || this.turn.last, ...(write && { due: Date.now() + MAIL_WAIT_MS, tries: 0 }) };
    this.put('turn', this.turn);
  }
  /** Whoever's turn it is knows. */
  seen() {
    if (!this.turn || this.turn.seen || this.turn.key !== this.turnKey()) return;
    this.turn = { ...this.turn, due: null, seen: true };
    this.put('turn', this.turn);
  }
  async mailTurn() {
    const was = this.turn;
    if (!was?.due || was.due > Date.now()) return;
    const keep = (due, tries) => { this.turn = { ...this.turn, due, tries }; this.put('turn', this.turn); };
    keep(null, was.tries); // before the sending: rather no email than two
    const power = was.key === this.turnKey() ? this.mover() : null, token = power && this.meta.seats[power]?.token;
    if (!token || token !== was.last) return; // the war is over, or the seat has changed hands
    const id = accountOf(token), after = this.game?.turns?.at(-1)?.p;
    const done = await this.env.ACCOUNTS.getByName(id).yourTurn(id, {
      id: this.meta.id, name: this.meta.name, power: powerName(power, this.game ?? this.meta), round: this.war ? this.war.round() : this.game.round, after: after ? powerName(after, this.game) : null,
    }).catch((e) => { console.error(e); return 'again'; });
    if (done === 'again' && was.tries + 1 < MAIL_TRIES && this.turn?.key === was.key && !this.turn.seen) keep(Date.now() + MAIL_AGAIN_MS, was.tries + 1);
  }

  say(text) {
    const line = { at: Date.now(), name: 'Global Front', power: null, text };
    this.chat.push(line);
    if (this.chat.length > 200) this.chat.shift();
    this.put('chat', this.chat);
    for (const s of this.ctx.getWebSockets()) this.send(s, { t: 'chat', line });
  }

  /** What this browser held before its player signed in (seats, being the host) is the account's from now on. False when it held nothing. */
  bringAlong(key, token) {
    let any = this.meta.host === key;
    if (any) this.meta.host = token;
    for (const s of Object.values(this.meta.seats)) for (const x of [s, s.for]) if (x?.token === key) { x.token = token; any = true; }
    if (any) this.put('meta', this.meta);
    if (this.turn?.last === key) { this.turn = { ...this.turn, last: token }; this.put('turn', this.turn); }
    for (const ws of this.ctx.getWebSockets()) { // its other pages, already open, go along
      const a = ws.deserializeAttachment();
      if (a?.token === key) ws.serializeAttachment({ ...a, token, acct: accountOf(token) });
    }
    return any;
  }
  /** Keep the account's own list of games right. A move neither waits for that nor fails with it. */
  tellAccount(token) {
    const acct = accountOf(token);
    if (!acct || !this.env.ACCOUNTS) return null;
    const plays = this.meta.host === token || Object.values(this.meta.seats).some((s) => s.token === token || s.for?.token === token);
    const account = this.env.ACCOUNTS.getByName(acct);
    const told = (plays ? account.noteGame({ id: this.meta.id, name: this.meta.name }) : account.dropGame(this.meta.id)).catch((e) => console.error(e));
    this.ctx.waitUntil(told);
    return told;
  }

  /** The end of this game, for everybody: nothing of it is kept, its open pages are closed, and it goes from the lists of all who are in it. */
  async remove() {
    await this.war?.end(); // its Java program is put away
    this.war = null;
    const { id, host, seats } = this.meta, everyone = new Set([host, ...Object.values(seats).flatMap((s) => [s.token, s.for?.token])].map(accountOf).filter(Boolean));
    this.meta = this.game = this.turn = null; // from here on the room is one that has no game
    this.chat = [];
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4004, 'Deleted'); } catch { /* already closed */ }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    if (this.env.ACCOUNTS) await Promise.all([...everyone].map((a) => this.env.ACCOUNTS.getByName(a).dropGame(id).catch((e) => console.error(e))));
  }

  need(who) { if (!who.token) throw new GameError('Say hello first.'); }
  hostOnly(who) { if (this.meta.host !== who.token) throw new GameError('Only the host can do that.'); }
  /** `theirs`: TripleA's own computer players can be chosen too (in a TripleA game, before it starts). */
  needLevel(level, theirs = false) {
    if (typeof level !== 'string' || !(Object.hasOwn(BOT_LEVELS, level) || (theirs && this.war && Object.hasOwn(T_LEVELS, level)))) throw new GameError('Unknown level.');
  }
  names(powers) { return list(powers.map((p) => powerName(p, this.game ?? this.meta))); }
  /** What the people in this game are called, besides this one: those the computer stands in for too. */
  people(but) {
    const seats = ORDER.map((p) => this.meta.seats[p]).flatMap((s) => [s, s?.for]).filter((s) => s?.token && s.token !== but);
    return [...new Map(seats.map((s) => [s.token, s.name])).values()];
  }
  powersOf(token) { return ORDER.filter((p) => this.meta.seats[p]?.token === token); }

  online(except) {
    const set = new Set();
    for (const s of this.ctx.getWebSockets()) {
      if (s === except || s.readyState > 1) continue;
      const heard = this.ctx.getWebSocketAutoResponseTimestamp(s);
      if (heard && Date.now() - heard > AWAY_MS) continue;
      const a = s.deserializeAttachment();
      if (a?.token) set.add(a.token);
    }
    return set;
  }

  // `player`: a number of its own for each person, so that a page can tell which seats go together. Their tokens stay here.
  publicSeats(token, online = new Set()) {
    const out = {}, people = [...new Set(ORDER.map((p) => this.meta.seats[p]?.token).filter(Boolean))];
    for (const p of ORDER) {
      const s = this.meta.seats[p];
      out[p] = !s ? null : s.bot ? { name: s.name, mine: false, online: true, bot: s.bot, ...(s.for && { for: s.for.name, yours: s.for.token === token }) }
        : { name: s.name, mine: s.token === token, online: online.has(s.token), player: people.indexOf(s.token) };
    }
    return out;
  }

  send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch { /* socket gone */ } }

  /** The room as one visitor may see it: the lobby's and the game page's, and the play page's of a TripleA game. */
  roomView(token, online = this.online()) {
    const players = [];
    for (const s of this.ctx.getWebSockets()) {
      const x = s.deserializeAttachment();
      if (x?.token && s.readyState <= 1 && !players.some((p) => p.name === x.name)) players.push({ name: x.name });
    }
    return {
      id: this.meta.id, name: this.meta.name, rules: this.meta.rules, engine: this.meta.engine ?? null, file: this.meta.engine ? fileOf(this.meta) : null, options: this.meta.options,
      started: this.meta.started, isHost: this.meta.host === token,
      seats: this.publicSeats(token, online), watchers: players.length,
    };
  }

  sendState(ws, online = this.online()) {
    const a = ws.deserializeAttachment() || {};
    this.send(ws, {
      t: 'state', v: this.env.VERSION?.id,
      room: this.roomView(a.token, online),
      game: this.game,
      ...(this.war && { war: this.war.poke() }), // a TripleA game: where it stands, so that its page knows to look again
      canUndo: this.undoCount() > 0, undoTo: this.undoTo(),
      rid: this.reply?.ws === ws ? this.reply.rid : null,
    });
  }

  broadcast(except) {
    if (!this.meta) return; // the game has just been deleted
    const online = this.online(except);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.sendState(ws, online);
  }
}
