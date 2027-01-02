// A game room's TripleA side: a game whose rules and dice are TripleA's, in a Java program the room reaches through
// its engine (engine.js). The room stays in charge of people: who is signed in, who holds which seat, who gets an email.
// What it keeps of the game is the keeper's (keeper.js): the save, an answer on its way, the save to go back to. The
// room never loads a save from anywhere but its own storage.
// room.js calls in here only for a game made with `engine: 'triplea'`; every other game runs none of this.
import { createKeeper, OURS, Refused } from './keeper.js';
import { engineFor } from './engine.js';
import * as index from '../public/engine/index.js';
import { botPhase, BOT_LEVELS } from '../public/engine/bot.js';
import { battleOdds } from '../public/engine/odds.js';
import { ORDER, POWERS } from '../public/engine/powers.js';
import { makeRules } from '../public/engine/rules.js';
import { createOurBot } from '../triplea/ourbot.mjs';
import { POWER } from '../public/play/translate.mjs';
import names from '../public/play/names.json' with { type: 'json' };

const { GameError } = index;
/** TripleA's own computer players, by the level a seat is given to them under. They can be seated only before the war starts. */
export const T_LEVELS = { 't-easy': { name: 'TripleA Easy', kind: 'easy' }, 't-fast': { name: 'TripleA Fast', kind: 'fast' }, 't-hard': { name: 'TripleA Hard', kind: 'hard' } };
/** Each of our nine powers as TripleA's players: one each, and two for the UK. */
export const THEIRS = Object.fromEntries(ORDER.map((p) => [p, Object.keys(POWER).filter((t) => POWER[t] === p)]));
/** Can a TripleA game be made on this server, for a game of this name? */
export const canWar = (env, id, ctx) => !!engineFor(env, id, ctx);

/**
 * Which rules file a game plays, kept with the game from the moment it is made (`meta.file`): 'standard', our own
 * Standard, or 'balanced', TripleA's own file, which every game played before ours was made. A record with no `file` is
 * one of those.
 */
export const fileFor = (env) => (env.ENGINE_STANDARD ? 'standard' : 'balanced');
export const fileOf = (meta) => meta.file ?? 'balanced';
/** That file, as the engine names it. Only a new game is made from it: after that the save is the game, rules and all. */
export const rulesFile = (env, meta) => (fileOf(meta) === 'standard' ? env.ENGINE_STANDARD : env.ENGINE_XML);
/**
 * The host's switches as the engine's own options. Research is off: our rulesets have it off, and the lobby has no
 * choice for it. Balanced lets nobody switch its objectives off, and its lobby never offered to.
 */
export function engineOptions(meta) {
  const off = { 'Tech Development': false };
  if (fileOf(meta) !== 'standard') return off;
  const { bonuses, scramble } = makeRules(meta.rules, meta.options);
  return { 'National Objectives': bonuses, 'Scramble Rules In Effect': scramble, ...off };
}

/** What our computer players think with: our own rules engine. TripleA judges every order they send. */
const THINK = { ...index, botPhase, BOT_LEVELS, battleOdds };
/** What the engine is told a seat is. An empty seat is a person's that nobody holds: its questions wait. */
const kindFor = (seat) => (!seat?.bot ? 'person' : T_LEVELS[seat.bot]?.kind ?? `our-${seat.bot}`);
const MOST_BODY = 100_000; // characters in what a page sends: an answer naming every unit of a very large stack is a few thousand
const MOST_ASKS = 16; // asks in one call from a page: a stack is asked about as a whole and once for each kind of unit in it
const ASKS_AT_ONCE = 2; // of those, how many are on their way to the program together: its door has four hands and takes asks one at a time, so two stay free for a look or an answer
const TICK_MS = 50; // before the room is woken again while a computer plays
const TRIPS = 3; // how often a rules program that has tripped is started afresh before a person has to ask for it
const TRIES = 12; // how often in a row the room tries by itself to reach a program it cannot reach (later each time: some 45 minutes in all) before it leaves the game until one of its players looks
const PIECE = 600_000; // characters of a kept thing in one row of the room's storage: a row holds two megabytes, and a letter can take three bytes
const nobody = { call: async () => { throw new Refused(409, 'The rules program is not set up on this server.'); }, health: async () => null, up: async () => { throw new Refused(409, 'The rules program is not set up on this server.'); }, down: async () => {} };
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const whole = (n) => Number.isSafeInteger(n) && n >= 0;
/** Does `work` for each of `list`, `n` at a time, and hands back what came of each, in the list's order. After one fails no more are begun. */
async function some(list, n, work) {
  const out = new Array(list.length);
  let next = 0, failed = false;
  const hand = async () => { while (!failed && next < list.length) { const i = next++; try { out[i] = await work(list[i]); } catch (e) { failed = true; throw e; } } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, hand));
  return out;
}
/** A state without its record: the room's picture of the game, shown while its program is being woken. */
function pictureOf(s) {
  const { moved, logSteps, events, eventsFrom, eventsNext, ...rest } = s;
  return { ...rest, log: [] };
}

export class War {
  /** @param room  the GameRoom: its storage, its seats and its sockets */
  constructor(room) {
    this.room = room;
    const engine = engineFor(room.env, room.meta.id, room.ctx) ?? nobody;
    // When the game last used its program, kept to the half minute: a room that comes back to life tells Cloudflare how
    // long the container is still owed (engine.js, keep), so that a wake-up for an email does not buy it ten more minutes.
    let used = room.get('t:used');
    const use = (f) => (...a) => { const t = Date.now(); if (!(t - used < 30_000)) { used = t; room.put('t:used', t); } return f(...a); };
    this.engine = { ...engine, call: use(engine.call), health: use(engine.health), up: use(engine.up), ...(engine.keep && { keep: () => engine.keep(used) }) };
    const key = (k) => `t:${k}`;
    // What the keeper keeps, in the room's own table. A save grows with the game (a quarter of a megabyte after three
    // rounds, three quarters after fifteen), so anything long is kept in pieces: `{ pieces: n }` under its own name, and
    // the pieces under `name~1` … `name~n`.
    this.store = {
      get(k) {
        const head = room.get(key(k));
        if (!head?.pieces) return head;
        let text = '';
        for (let i = 1; i <= head.pieces; i++) text += room.get(`${key(k)}~${i}`);
        return JSON.parse(text);
      },
      put(k, v) {
        const text = JSON.stringify(v);
        this.del(k);
        if (text.length <= PIECE) { room.put(key(k), v); return; }
        const n = Math.ceil(text.length / PIECE);
        for (let i = 0; i < n; i++) room.put(`${key(k)}~${i + 1}`, text.slice(i * PIECE, (i + 1) * PIECE));
        room.put(key(k), { pieces: n });
      },
      del(k) { room.sql.exec('DELETE FROM kv WHERE k = ? OR k LIKE ?', key(k), `${key(k)}~%`); },
      add(k, line) { this.put(k, [...(this.get(k) ?? []), line].slice(-200)); },
    };
    this.keeper = createKeeper({
      store: this.store, engine: this.engine, xml: rulesFile(room.env, room.meta), autoSettle: false, patient: false, // the room answers a little at a time, and waits out nobody's turn
      ours: (level) => createOurBot({ engine: THINK, names, level }),
      log: (...a) => console.log(room.meta?.id, ...a),
    });
    this.keeper.load();
    this.last = room.get('t:last'); // where the game stood when the room last saw it: { id, seat, round, player, over, busy, failed, answered, log, epoch }
    // What has gone wrong, and how often, is kept with the game: a room leaves memory between two tries, and one that
    // began its counts afresh each time would try every few seconds for ever, starting a program each time.
    const tries = room.get('t:tries') ?? {};
    this.fails = tries.fails ?? 0; // wake-ups in a row that could not reach the engine
    this.retryAt = tries.retryAt ?? null;
    this.followMs = 3000; // how long one wake-up watches TripleA's own computer before it tells the pages and wakes again
    this.trips = tries.trips ?? 0; // times the rules program has been started afresh after tripping, with the game no further on
    this.tripAt = tries.tripAt ?? null; // where the game stood when it first tripped: { answered, log }
    this.triesKept = JSON.stringify(this.tries());
    this.seating = null; // seat changes on their way to the keeper, one after another
    this.outOfStep = false; // the room's seats have changed and the keeper has not been told yet
    this.pictured = null; // whether the room has a picture of the game stored: not known until it is first needed
  }

  // ---- what the room asks
  /** The war begins: a new game in a fresh program, every seat as the lobby has it. */
  async start() {
    const seats = {};
    for (const p of ORDER) for (const t of THEIRS[p]) seats[t] = kindFor(this.room.meta.seats[p]);
    try { this.note((await this.keeper.newGame({ seats, options: engineOptions(this.room.meta) })).state); } catch (e) { throw this.plain(e); }
  }
  /** For the turn emails: which turn it is, and whose. */
  turnKey() { const l = this.last; return l && !l.over && l.round !== null ? `${l.round}:${l.player}` : null; }
  mover() { return POWER[this.last?.seat ?? this.last?.player] ?? null; }
  round() { return this.last?.round ?? 1; }
  /**
   * What every page is told when something has changed: enough to know to look again. While TripleA's own computers
   * play nobody is asked and no answer is counted, so it also says whose turn it is and how long the record has grown.
   */
  poke() {
    const l = this.last;
    return { epoch: this.keeper.epoch(), answered: l?.answered ?? 0, asked: l?.seat ?? null, busy: !!l?.busy, over: !!l?.over, round: l?.round ?? null, player: l?.player ?? null, log: l?.log ?? 0 };
  }
  tries() { return { fails: this.fails, retryAt: this.retryAt, trips: this.trips, tripAt: this.tripAt }; }
  /** Keeps the counts of what went wrong, when they have changed. */
  keepTries() {
    const now = JSON.stringify(this.tries());
    if (now !== this.triesKept) { this.triesKept = now; this.room.put('t:tries', this.tries()); }
  }
  /** When the room should next be woken for this game: while a computer is playing. Null when a person is asked, or it is over. */
  nextTick() {
    const l = this.last;
    if (!l || l.over) return null;
    // it could not be reached a dozen times running: left alone until one of its players looks, and reaches it
    if (this.fails >= TRIES) return null;
    if (this.outOfStep) return this.retryAt ?? Date.now() + 5000;
    // a rules program that has tripped is started afresh a few times; one that keeps tripping waits for a person to ask
    if (l.failed) return this.trips < TRIPS ? this.retryAt ?? Date.now() + TICK_MS : null;
    if (!(l.busy || (l.seat && this.keeper.holds(l.seat)))) return null;
    return this.retryAt ?? Date.now() + TICK_MS;
  }
  /** A seat TripleA's own computer holds cannot change hands once the war is on. */
  mustBeFree(power) {
    if (!this.room.meta.started) return;
    const now = this.keeper.seats();
    if (THEIRS[power].some((t) => now[t] !== 'person' && !OURS[now[t]])) throw new GameError(`${POWERS[power].name} is played by TripleA's own computer, which keeps its seat for the whole game.`);
  }
  /**
   * After the room's seats have changed in a running war: the keeper is told who answers for each now, a person or our
   * computer. The room's seats are what counts. Changes are told one after another, each from the seats as they then
   * are, so two that overlap end with the keeper having what the room has. One that cannot be told (the engine cannot
   * be reached) is told at the next wake-up or look.
   */
  reseat() {
    const tell = () => this.sync();
    this.seating = (this.seating ?? Promise.resolve()).then(tell, tell);
    return this.seating;
  }
  async sync() {
    try {
      await this.awake();
      for (const p of ORDER) {
        const [first] = THEIRS[p], has = this.keeper.seats()[first], want = kindFor(this.room.meta.seats[p]);
        if (has === want || (has !== 'person' && !OURS[has])) continue;
        await this.keeper.seat({ player: first, to: OURS[want] ? want : { person: 'held' } }); // the UK's second player goes with its first
      }
      this.outOfStep = false;
      this.note(await this.keeper.where());
    } catch (e) {
      this.outOfStep = true;
      throw this.plain(e);
    }
  }
  /** The end of the game for everybody: its program is put away. */
  async end() { await this.engine.down().catch(() => {}); }

  /** The room is woken while a computer plays: TripleA's own is followed, ours is answered for, a few questions at a time. */
  async tick() {
    const due = this.nextTick();
    if (due === null || due > Date.now() + TICK_MS) return;
    try {
      await this.awake();
      if (this.outOfStep) await this.reseat();
      let s = await this.keeper.rest(this.followMs, true);
      if (s.failed && this.trips < TRIPS) { await this.recover(s); s = await this.keeper.rest(this.followMs, true); }
      if (s.question && this.keeper.holds(s.question.seat)) {
        const out = await this.keeper.settle({ most: 8, ms: 12_000 });
        s = out.state;
        if (out.stuck) await this.giveUp(out.stuck);
      } else await this.keeper.follow(s);
      this.fails = 0; this.retryAt = null;
      this.note(s);
    } catch (e) {
      // The engine cannot be reached, or tripped. The save is safe in the room: try again, a little later each time.
      console.error(e);
      this.fails++;
      this.retryAt = Date.now() + Math.min(600_000, 2000 * 2 ** this.fails);
    }
    this.keepTries();
    this.room.broadcast();
  }

  /** A page's call: `game` (a look), `answer`, `ask`, `back`. `token`: who is calling, as the room knows people; null for nobody. */
  async fetch(what, req, token) {
    try {
      if (!this.room.meta.started) throw new Refused(409, 'The war hasn\'t started.');
      // one of this war's own: someone who holds a seat in it, or whoever made it
      const player = this.mine(token).length > 0 || (!!token && this.room.meta.host === token);
      if (what === 'game') {
        if (req.method !== 'GET') throw new Refused(405, 'A look is a GET.');
        const url = new URL(req.url), num = (k) => (/^\d+$/.test(url.searchParams.get(k) ?? '') ? Number(url.searchParams.get(k)) : null);
        const from = { log: num('log') ?? 0, events: num('events') }, again = player && url.searchParams.get('again') === '1';
        const table = this.table(token);
        // The game is asked for straight away: when all is well, that is the one thing its program is asked.
        let view = await this.keeper.look(from);
        if (!view.running) {
          // Put away, or gone. Its own players wake it. Anyone else is told it is resting: a stranger with the link must
          // not be able to start a Java program, or keep one going.
          const kept = this.keeper.kept();
          const rested = { running: false, kept: kept && { count: kept.count, answered: kept.answered }, state: null, seats: this.keeper.seats(), back: null, epoch: this.keeper.epoch(), ...table };
          if (!player) return json({ ...rested, asleep: true });
          // Waking takes some seconds. A page that asks to be quick is shown the game as the room last saw it, at once;
          // the look it sends next, not quick, is the one that wakes the program.
          const picture = url.searchParams.get('quick') === '1' ? this.store.get('picture') : null;
          if (picture) return json({ ...rested, waking: true, state: picture });
          await this.keeper.carryOn();
          view = null;
        }
        if (this.outOfStep) { await this.reseat(); view = null; }
        view ??= await this.keeper.look(from);
        // The rules program has tripped. Its last good save is the room's: a fresh program carries on from it. A few
        // times by itself; after that only when one of its players asks, so that pages told of a failure cannot keep it going round.
        if (view.state?.failed && (again || this.trips < TRIPS)) {
          if (again) this.trips = 0;
          await this.recover(view.state);
          view = await this.keeper.look(from);
        }
        if (view.state) { this.note(view.state); await this.room.wakeBot(); }
        return json({ ...view, people: undefined, ...table, war: this.poke() });
      }
      if (req.method !== 'POST') throw new Refused(405, 'That is a POST.');
      const body = await this.read(req);
      // someone with no seat in this war has nothing to answer: the program is not woken for them
      if (!this.mine(token).length) throw new Refused(403, `That is for whoever plays ${POWERS[POWER[this.last?.seat]]?.name ?? 'in this war'}.`);
      const asking = what === 'ask';
      if (asking && body.asks !== undefined && (!Array.isArray(body.asks) || !body.asks.length || body.asks.length > MOST_ASKS || body.asks.some((a) => typeof a !== 'object' || a === null || Array.isArray(a)))) {
        throw new Refused(400, `"asks" is a list of one to ${MOST_ASKS} asks.`);
      }
      // where the page that answers has the record: the game then goes back with the answer, and the page need not look again
      const page = what === 'answer' && body.log !== undefined ? { log: body.log, events: body.events ?? null } : null;
      if (page && !(whole(page.log) && (page.events === null || whole(page.events)))) throw new Refused(400, '"log" and "events" are whole numbers: where the page has the record.');
      const go = async () => {
        const now = await this.keeper.where(), open = now.question;
        if (what === 'answer') {
          if (!Number.isSafeInteger(body.id) || typeof body.answer !== 'object' || body.answer === null || Array.isArray(body.answer)) throw new Refused(400, 'An answer is {id: number, answer: {...}}.');
          // an answer to a question already answered (a second click, a second tab) changes nothing, and is no failure
          if (body.id <= now.answered) return json({ taken: 'duplicate', state: now });
          if (!open || body.id !== open.id) return json({ taken: 'not_open', state: now });
        }
        if (!open) throw new Refused(409, 'Nobody is being asked anything just now.');
        if (!token || this.holder(open.seat) !== token) throw new Refused(403, `That is for whoever plays ${POWERS[POWER[open.seat]]?.name ?? open.seat}.`);
        if (asking) {
          if (body.asks === undefined) return json(await this.keeper.ask(body));
          // several about the one question, in one call from the page: each is a trip to the program, a few at a time
          return json({ id: body.id, replies: await some(body.asks, ASKS_AT_ONCE, (one) => this.keeper.ask({ ...one, id: body.id })) });
        }
        this.room.seen(); // whoever answers is at the page: before the answer, which may pass the turn to someone who is not
        const out = what === 'answer' ? await this.keeper.answer({ id: body.id, answer: body.answer, look: page }) : await this.keeper.back({ earlier: body.earlier === true });
        this.note(out.state);
        this.room.broadcast();
        await this.room.wakeBot();
        return json(out.view ? { taken: out.taken, view: { ...out.view, people: undefined, ...this.table(token), war: this.poke() } } : out);
      };
      // An answer changes the game, so its program is made sure of first.
      if (!asking) {
        await this.awake();
        if (this.outOfStep) await this.reseat();
        return await go();
      }
      // An ask changes nothing. It goes straight to the program; only if that turns out to be gone is it woken, and
      // asked once more.
      if (this.outOfStep) await this.reseat();
      try { return await go(); } catch (e) {
        if (!(e instanceof Refused) || ![409, 502].includes(e.status) || (await this.engine.health())?.started) throw e;
        await this.keeper.carryOn();
        return await go();
      }
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on the server. Try again.' }, 500);
    }
  }

  // ---- its own
  /** Who holds what, as a look tells it: by seat (`room.seats`, `mine`), never by key. */
  table(token) { return { mine: this.mine(token), room: { ...this.room.roomView(token), isHost: !!token && this.room.meta.host === token } }; }
  /** Makes sure the game's program is running the game: one that was put away, or has died, is started from the kept save. */
  async awake() {
    if ((await this.engine.health())?.started) return;
    await this.keeper.carryOn();
  }
  /** A rules program that has tripped is stopped, and a fresh one carries on from the kept save. `s`: the state that showed it. */
  async recover(s) {
    if (!this.trips) this.tripAt = { answered: s.answered ?? 0, log: s.logNext ?? 0 };
    this.trips++;
    this.keepTries();
    await this.keeper.carryOn();
  }
  /**
   * Our computer player could not go on with a seat (its plain answer refused a dozen times over). As in any game, the
   * seat is given up: back to whoever it was playing for, or free for anyone to take. The game waits for a person.
   */
  async giveUp(theirs) {
    const p = POWER[theirs], seat = this.room.meta.seats[p];
    if (!seat?.bot) return;
    if (seat.for) this.room.meta.seats[p] = { token: seat.for.token, name: seat.for.name }; else delete this.room.meta.seats[p];
    this.room.put('meta', this.room.meta);
    this.room.say(`The computer couldn't go on with ${POWERS[p].name}'s turn, so ${seat.for ? `${seat.for.name} has the seat again` : 'the seat is free: anyone can take it'}.`);
    await this.reseat();
  }
  /** Remembers where the game stands, for the emails, the wake-ups and the nudges. */
  note(s) {
    const q = s.question ?? null, l = this.last;
    const next = { id: q?.id ?? null, seat: q?.seat ?? null, round: s.step?.round ?? null, player: s.step?.player ?? null, over: !!s.over, busy: !q && !s.over && !s.failed, failed: !!s.failed,
      answered: s.answered ?? 0, log: s.logNext ?? 0, epoch: this.keeper.epoch() };
    // A state that set out earlier and comes in later (a page's look, held up by its save while the room was woken and the
    // turn passed) must not turn the room back: a turn would be gone through twice, and its email lost. Within one run of
    // the engine the count of answers and the length of the record only grow.
    // A state in hand: the program was reached, whoever asked (a wake-up, a look, an answer).
    this.fails = 0; this.retryAt = null;
    if (l && l.epoch === next.epoch && (next.answered < l.answered || (next.answered === l.answered && next.log < l.log))) { this.keepTries(); return; }
    if (!next.failed && this.trips && (next.answered > this.tripAt.answered || next.log > this.tripAt.log)) { this.trips = 0; this.tripAt = null; } // it has got further than where it tripped
    this.keepTries();
    if (JSON.stringify(next) !== JSON.stringify(l)) { this.last = next; this.room.put('t:last', next); }
    // The room's picture of the game, for whoever opens it while its program is put away. Written when the game has
    // moved, and once for a game that has none (one from before pictures were kept).
    this.pictured ??= this.room.sql.exec('SELECT 1 FROM kv WHERE k = ?', 't:picture').toArray().length > 0;
    if (!next.failed && (!this.pictured || !l || ['id', 'seat', 'round', 'player', 'over', 'answered'].some((k) => next[k] !== l[k]))) { this.store.put('picture', pictureOf(s)); this.pictured = true; }
    this.room.noteTurn();
  }
  /** Who holds one of TripleA's players' seats: a person's token, or null (a computer, or nobody). */
  holder(theirs) { return this.room.meta.seats[POWER[theirs]]?.token ?? null; }
  /** TripleA's players this person holds. */
  mine(token) { return token ? Object.keys(POWER).filter((t) => this.holder(t) === token) : []; }
  async read(req) {
    if (+req.headers.get('content-length') > MOST_BODY) throw new Refused(413, 'That is too long.');
    const text = await req.text();
    if (text.length > MOST_BODY) throw new Refused(413, 'That is too long.');
    let body = null;
    try { body = JSON.parse(text || '{}'); } catch { /* not ours */ }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refused(400, 'Send an object.');
    return body;
  }
  /** A refusal as the lobby and the game page show errors. */
  plain(e) {
    if (e instanceof Refused) return new GameError(e.message);
    return e;
  }
}
