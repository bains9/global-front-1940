// The keeper of a TripleA game's saves, answers and seats. It stands between whoever plays (a page, through the bridge on
// this computer or through the GameRoom on the server) and the Java program (TripleA's engine with our web host), by the
// keeper's rules (game-app/web-host/AGENTS.md in the TripleA copy, "What /save hands back, and what the keeper of saves
// must do"):
//   - a kept save is never replaced by one with a lower count, nor by one from a game that has been set aside;
//   - an answer is written down before it is sent on, and stays written down until a kept save holds it;
//   - after a restart the kept save is the game, and a written-down answer that no kept save holds is sent again;
//   - answers, new games and carrying on are done one at a time.
// A seat can be given to one of our own computer players (triplea/ourbot.mjs). To the engine such a seat is a person;
// the keeper answers its questions itself, each through the same keeping of saves as a person's answer.
// It knows nothing of files, sockets or Java: what it keeps goes to a `store`, and the program is an `engine`.

/** TripleA's players a seat can be given to, in turn order. */
export const SEATS = ['Germans', 'Russians', 'Japanese', 'Americans', 'Chinese', 'British', 'UK_Pacific', 'Italians', 'ANZAC', 'French'];
/** What the other seats can be: TripleA's own computers, or nobody. */
export const OTHERS = ['hard', 'fast', 'easy', 'none'];
/** Our own computer players, by the name a seat is given to them under, and the level each plays at. */
export const OURS = { 'our-easy': 'easy', 'our-normal': 'normal', 'our-hard': 'hard' };

/** The plain answer to a question: what goes when our computer player has none of its own, or its own was refused. */
export function plainAnswer(q) {
  switch (q?.kind) {
    case 'purchase': return { buy: {} };
    case 'battle': return { fight: q.battles?.[0]?.at, type: q.battles?.[0]?.type };
    case 'losses': return { suggested: true };
    case 'retreat': return { stay: true };
    case 'confirm': return { yes: true };
    case 'pickPlace': return { place: q.places?.[0] ?? null };
    case 'pickUnits': return { ids: [] };
    default: return { done: true }; // research, politics, moves, placing
  }
}

const SCRAMBLERS = ['fighter', 'tactical_bomber']; // the planes that can rise from an air base to a battle beside it
const APPLYING_MS = 2000; // how long the keeper watches an answer being applied before it asks for the save regardless (the save itself waits for it)

/** A reply that is not 200: the status and what to say. */
export class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }

/**
 * One call to a door: the Java program's own, or the engine house's way through to it. What the door refuses (400, 409)
 * is passed on in its own words; anything else that goes wrong is said plainly, with the details in the log.
 * @param base  where the door is; null when no program is running
 * @param logName  where a person is told the details are ("the bridge's log")
 */
export async function doorCall(base, method, p, body, { timeout = 30000, fetcher = fetch, log = () => {}, headers = {}, logName = 'the server\'s log' } = {}) {
  if (!base) throw new Refused(409, 'The engine is not running.');
  let r;
  try {
    r = await fetcher(base + p, { method, headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch (e) { log(`no answer from the engine to ${method} ${p}: ${e.cause?.code ?? e.name}`); throw new Refused(502, 'The rules program did not answer. It may have stopped: carry on from the last save.'); }
  let json; try { json = await r.json(); } catch { throw new Refused(502, 'The engine sent something that could not be read.'); }
  if ([400, 409].includes(r.status)) throw new Refused(r.status, json.error ?? `The engine said ${r.status}.`);
  // anything else is the engine tripping over itself: its own words go in the log here, plain ones to the page
  if (!r.ok) { log(`the engine answered ${r.status} to ${method} ${p}: ${json.error}`); throw new Refused(502, `The rules program (the engine) had a problem with that. The details are in ${logName}.`); }
  return json;
}

/**
 * @param store   what is kept, and where: synchronous `get(key)`, `put(key, value)`, `del(key)`, `add(key, line)` (one
 *                more line on a list) and, where old games are set aside and not thrown away, `aside(key)`. The keys are
 *                `kept` (the save: { save, count, answered, seats, ours, kinds, people, game }), `pending` (an answer on
 *                its way), `began` (the save to go back to), `refused` (what did not go as our computer player meant),
 *                and `battles` with `battles.<n>` (the battles blow by blow: see "battles, blow by blow" below)
 * @param engine  the Java program: `call(method, path, body?, timeoutMs?)` → what it answered, throwing Refused;
 *                `health()` → { ok, started } or null; `up()` makes sure one is running; `down()` stops it
 * @param xml     the rules file, as the program knows it
 * @param ours    (level) => one of our computer players, `{ answer(state), refused }`; without it no seat can be given to one
 * @param autoSettle  after a new game, carrying on, an answer or a seat change, let our computer players answer all that
 *                is theirs before returning. Off where that is done a little at a time (the GameRoom's wake-ups)
 * @param patient  a new game, carrying on and going back wait until somebody is asked something, however long TripleA's own
 *                computer plays first. Off where nothing may wait that long (the GameRoom): then they wait `waitMs` at most
 *                and hand the game back as it is, still busy, for their caller to follow
 */
export function createKeeper({ store, engine, xml, ours = null, autoSettle = true, patient = true, waitMs = 3000, log = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let mine = {};           // the seats our own computer players hold: TripleA player → level
  let kinds = {};          // what every seat is now: 'person', 'our-hard'…, 'hard'…, 'none'
  let people = {};         // who holds a person's seat, where a name was given: TripleA player → name
  let changing = false;    // a new game is being started: the program still running is the old game's, and no save of it is kept
  let epoch = null;        // names this run of the engine: new with every game, going back and carrying on, so a page can tell its copy of the record is another one
  let began = null;        // the save made as the step now being played began, to go back to: { save, count, answered, dice, game, step, round, player }
  let ended = null;        // the save at the question whose answer ended a phase, to go back into that phase: the same, with `seat` and `next` (the step that followed)
  let waitingToSeat = 0;   // seat changes asked for and not yet made: our players stop answering so that they can be
  const bots = new Map();  // a player of ours for each such seat, made when it is first asked something
  const played = { answers: 0, plain: 0, refused: 0 }; // our players' own answers; plain ones sent in their place; lines written to the refusals list
  let kept = null;     // the save in the store: { save, count, answered, seats, game }
  let keptFor = null;  // what the game was waiting on when a save was last kept by a look
  let round = 0;       // goes up at every new game: a reply that set out under an older round is not kept
  let queue = Promise.resolve();
  // Our players' answering for the seat now asked, carried from one call of `settle` to the next (a room answers a few
  // questions at a time): { seat, last: { json, plain }, plainRefused, sameTaken, stuck }
  let run = null;
  // The game as it was last seen at rest at a question, without its record. The program moves only when it is answered,
  // and answers go through here: so until one is sent, or the program is stopped or does not answer, this is where the
  // game stands, and nothing need be asked. (Each call is a trip to wherever the program runs.)
  let resting = null;
  // Goes up whenever the game is about to move, has just been answered, or its program is changed or does not answer. A
  // state that was asked for before that (a look, slow to come back) says nothing of where the game rests now.
  let era = 0;
  const forget = () => { era++; resting = null; };
  // ---- battles, blow by blow
  // The program keeps a battle's events in its memory only: they are not in a save, and a program that is put away
  // takes them with it. So the keeper takes each new one in whenever it reads the game, whoever asked and whether or
  // not they asked for events, numbers them for the game's whole life, and keeps the newest with the game. A page is
  // told them in that numbering, from where it has them, and never sees the program's own.
  // `feed`: { next: the number the next event gets, first: the oldest still kept, fed: how many of this program's own
  // list have been taken }. The events are kept a row at a time (`battles.<n>`), so that a battle rewrites one row.
  const ROW = 200, ROWS = 10;
  let feed = { next: 0, first: 0, fed: 0 };
  let program = 0; // goes up with every program started: a reply from the one before is none of this one's events
  const rowOf = (n) => Math.floor(n / ROW);
  function freshProgram() { program++; if (feed.fed) { feed = { ...feed, fed: 0 }; store.put('battles', feed); } }
  function noBattles() { for (let i = rowOf(feed.first); i <= rowOf(feed.next); i++) store.del(`battles.${i}`); store.del('battles'); feed = { next: 0, first: 0, fed: 0 }; }
  /** Takes in the events a state came with, and takes the program's own numbering off it. */
  function drain(s, of) {
    const { events, eventsNext } = s;
    delete s.events; delete s.eventsFrom; delete s.eventsNext;
    if (of !== program || eventsNext === undefined) return;
    // fewer than were taken: another run of the program, begun without this keeper. Its list is read from its start next time.
    if (eventsNext < feed.fed) { feed = { ...feed, fed: 0 }; store.put('battles', feed); return; }
    const fresh = (events ?? []).filter((e) => e.n >= feed.fed);
    if (eventsNext === feed.fed && !fresh.length) return;
    let row = null, at = -1;
    for (const e of fresh) {
      if (rowOf(feed.next) !== at) { if (row) store.put(`battles.${at}`, row); at = rowOf(feed.next); row = feed.next % ROW ? store.get(`battles.${at}`) ?? [] : []; }
      row.push({ ...e, n: feed.next++ });
    }
    if (row) store.put(`battles.${at}`, row);
    while (rowOf(feed.next) - rowOf(feed.first) >= ROWS) { store.del(`battles.${rowOf(feed.first)}`); feed.first = (rowOf(feed.first) + 1) * ROW; }
    feed = { ...feed, fed: eventsNext };
    store.put('battles', feed);
  }
  /** The kept events numbered `n` and after, as a page is told them. */
  function battlesFrom(n) {
    const from = Math.min(feed.next, Math.max(n, feed.first)), events = [];
    if (from < feed.next) for (let i = rowOf(from); i <= rowOf(feed.next - 1); i++) for (const e of store.get(`battles.${i}`) ?? []) if (e.n >= from) events.push(e);
    return { events, eventsFrom: from, eventsNext: feed.next };
  }

  /** Runs one thing at a time: answers, new games and carrying on never overlap. */
  const inTurn = (work) => { const run = queue.then(work, work); queue = run.catch(() => {}); return run; };
  const call = async (...a) => { try { return await engine.call(...a); } catch (e) { forget(); throw e; } };
  const health = () => engine.health();

  /** What the store holds, read again: as the keeper starts, and after anything else has written there. */
  function load() {
    kept = store.get('kept');
    mine = { ...(kept?.ours ?? {}) }; kinds = { ...(kept?.kinds ?? kept?.seats ?? {}) }; people = { ...(kept?.people ?? {}) };
    began = store.get('began');
    ended = store.get('ended');
    feed = { next: 0, first: 0, fed: 0, ...(store.get('battles') ?? {}) };
  }
  /** Keeps a save, unless it is older than the one kept or set out before the game was changed. The store is written first. */
  function keep(saved, at, seats) {
    if (at !== round) return false;
    if (kept && saved.count < kept.count) return false;
    const next = { save: saved.save, count: saved.count, answered: saved.answered, seats: seats ?? kept?.seats ?? null, ours: mine, kinds, people, game: kept?.game ?? crypto.randomUUID() };
    store.put('kept', next);
    kept = next;
    return true;
  }

  // ---- the door
  // The place in the record that is past its end: a state asked for from there comes without any of the record, and its
  // `logNext` is this same number, so it says nothing of how long the record is.
  const NO_LOG = 999999999;
  /**
   * A state without the part of the record it was asked for with: just as the program hands one over when asked for
   * none of it, so that where the game stands is the same thing whether the keeper asked or a page's look did. (The
   * room tells a newer state from an older one by `logNext` among other things: war.js, note.)
   */
  function bare(s) {
    const out = { ...s };
    for (const k of ['log', 'moved', 'logSteps']) if (Array.isArray(out[k])) out[k] = [];
    if ('logNext' in out) out.logNext = NO_LOG;
    delete out.events; delete out.eventsFrom; delete out.eventsNext;
    return out;
  }
  /** Every state the program hands over says whether the game is at rest, and where. */
  const seen = (s) => { resting = s.question && !s.over && !s.failed ? bare(s) : null; return s; };
  /** `events`: where a page has the battle events, in the game's own count; null when it asked for none. */
  async function state(from = 0, events = null) {
    const at = era, of = program, s = await call('GET', `/state?log=${from}&events=${feed.fed}&objectives=1`);
    drain(s, of);
    if (at === era) seen(s);
    return events === null ? s : { ...s, ...battlesFrom(events) };
  }
  /** Where the game stands, without its log (a page reads the log through `look`, a part at a time). Asked only when it may have moved. */
  const where = async () => resting ?? state(NO_LOG);
  /**
   * Waits until somebody is asked something, or the game is over or has failed. With `soft`, a game still busy when the
   * time is up is handed back as it is; without, that is a refusal.
   */
  async function rest(limit = 600000, soft = false) {
    for (let t0 = Date.now(), pause = 40; ; pause = Math.min(500, pause * 1.5)) {
      const s = await where();
      if (s.question || s.over || s.failed) return s;
      if (Date.now() - t0 > limit) { if (soft) return s; throw new Refused(504, 'The engine is still busy.'); }
      await sleep(pause);
    }
  }
  /** The game after it has been started or started again: at rest, or (for a keeper that does not wait) as it is by then. */
  const settled = () => (patient ? rest() : rest(waitMs, true));
  /** What a state is waiting on, so that one save is kept for each. */
  const mark = (s) => (s.question ? `question ${s.question.id}` : s.over ? 'over' : `round ${s.step?.round} ${s.step?.player}`);

  // ---- keeping answers and saves
  /**
   * Returns once a kept save holds answer `id`. Stops at once if the engine has failed or gone.
   * Where the game stands is read before each save. A game found at rest at a question stays there, so the save that
   * follows is of that very question: then that state is handed back, and no other save of the question is needed.
   * Otherwise (a computer plays on, or the game is over) nothing is handed back.
   * @param page  where a page has the record ({ log, events }): the state is then read with the record from there on
   */
  async function cover(id, page = null) {
    const at = round;
    for (const t0 = Date.now(); ;) {
      const s = page ? await state(page.log, page.events) : await state(NO_LOG);
      if (s.failed) throw new Refused(502, 'The engine stopped while taking that. Carry on from the last save: nothing is lost.');
      // The program takes an answer at once and applies it on its own thread. While it does, nobody is asked anything:
      // it is given a moment, so that the save is asked for with the game at rest, if it comes to rest.
      if (s.answered < id && !s.question && !s.over && Date.now() - t0 < APPLYING_MS) { await sleep(15); continue; }
      const saved = await call('POST', '/save', {});
      if (saved.answered >= id && keep(saved, at)) return s.question && s.answered === saved.answered ? s : null;
      if (at !== round) throw new Refused(409, 'Another game was started.');
      if (Date.now() - t0 > 120000) throw new Refused(504, 'The engine has not saved that answer yet.');
      await sleep(25);
    }
  }
  /** What a look tells: the game as it stands, and what the keeper holds of it. */
  const viewOf = (running, s) => ({
    running, kept: kept && { count: kept.count, answered: kept.answered }, state: s, ours: { seats: mine, ...played }, seats: kinds, people,
    back: running && s && !noWayBack(s) ? { step: began.step, round: began.round, player: began.player } : null, epoch,
    before: running && s && !noWayBefore(s) ? { step: ended.step, round: ended.round, player: ended.player } : null,
  });
  /**
   * Sends an answer on, and returns once a kept save holds it.
   * @param page  ({ log, events }) where the page that sent it has the record: if the game is at rest afterwards, the
   *              look that page would ask for next comes back with the answer (`view`)
   */
  async function send(id, answer, page = null) {
    // where the game rests as the answer is given, if a save was kept there: should the answer end a phase, that save is the way back into it
    const from = resting?.question?.id === id && kept && kept.answered === resting.answered
      ? { save: kept.save, count: kept.count, answered: kept.answered, dice: resting.dice ?? 0, game: resting.game ?? null, step: resting.step?.name, round: resting.step?.round, player: resting.step?.player, seat: resting.question.seat }
      : null;
    const others = from && planesOfOthers(resting.board, from.player);
    store.put('pending', { id, answer, game: kept?.game ?? null });
    forget(); // the game is about to move
    const { taken } = await call('POST', '/answer', { id, answer });
    forget(); // and has been answered: a state asked for while the answer was on its way may show the old question
    const at = taken === 'not_open' ? null : await cover(id, page); // the state its save was made at, if it was made at a question
    if (store.get('pending')?.id === id) store.del('pending');
    const s = at ?? await where();
    noteBeginning(s);
    noteEnding(from, s, others !== null && planesOfOthers(s.board, from.player) !== others);
    keptFor = at || !s.question ? mark(s) : null; // at a question no save was made at, a fresh one is taken on the next look
    return { taken, state: s, ...(at && page && { view: viewOf(true, s) }) };
  }
  /** Keeps a save for each new question and each new turn, so that a restart loses as little as can be. */
  async function follow(s) {
    if (changing || s.failed || mark(s) === keptFor) return;
    const at = round;
    try { if (keep(await call('POST', '/save', {}), at)) { keptFor = mark(s); noteBeginning(s); } } catch { /* the next look tries again */ }
  }

  // ---- going back to the start of a phase (the keeper's rule 8)
  /** Remembers the kept save as the one to go back to, when it was made at a step's first question. */
  function noteBeginning(s) {
    if (!s?.question || !s.step?.first || !kept || kept.answered !== s.answered) return;
    if (began && began.answered === kept.answered && began.step === s.step.name && began.game === s.game) return;
    began = { save: kept.save, count: kept.count, answered: kept.answered, dice: s.dice ?? 0, game: s.game ?? null, step: s.step.name, round: s.step.round, player: s.step.player };
    store.put('began', began);
  }
  /** Why the phase being played cannot be started again, or null if it can. Only a person's phase can, and never past the dice. */
  function noWayBack(s) {
    const same = began && s?.question && began.game === (s.game ?? null) && began.step === s.step?.name && began.round === s.step?.round;
    if (same && (s.dice ?? 0) !== began.dice) return 'The dice have been rolled since this phase began, so it cannot be started again.';
    if (!same || mine[s.question.seat] || s.answered <= began.answered) return 'There is nothing to go back to: this phase has only just begun.';
    return null;
  }

  // ---- going back into the phase before: the answer that ended a phase is taken back
  /**
   * Where every other power's planes are, as one text to compare. The program answers for a defender by our rule as the
   * battles begin, and asks nobody: planes that are somewhere else than when the attack moves were ended are that answer.
   */
  const planesOfOthers = (board, player) => JSON.stringify(Object.entries(board ?? {}).flatMap(([place, { units }]) =>
    Object.entries(units ?? {}).filter(([owner]) => owner !== player).flatMap(([owner, kinds]) =>
      SCRAMBLERS.filter((type) => kinds[type] > 0).map((type) => `${place}|${owner}|${type}|${kinds[type]}`))).sort());
  /**
   * Remembers the save an answer was given at, when that answer ended a phase of a person's turn and the same person is
   * now asked the first thing of the next one, with no die thrown in between. It is kept while that next phase is
   * played (started again, the way back is open once more) and forgotten once the game has gone on past it.
   * `met`: the defender has answered the attack (planes sent up): nobody may see that and then think again.
   */
  function noteEnding(from, s, met) {
    const on = from && !met && !mine[from.seat] && s?.question && !mine[s.question.seat] && s.step?.first === true && s.step.name !== from.step
      && s.step.round === from.round && s.step.player === from.player && (s.game ?? null) === from.game && (s.dice ?? 0) === from.dice;
    if (on) { ended = { ...from, next: s.step.name }; store.put('ended', ended); }
    else if (ended && !(s?.question && s.step?.name === ended.next && s.step.round === ended.round && s.step.player === ended.player && (s.game ?? null) === ended.game && (s.dice ?? 0) === ended.dice)) {
      ended = null; store.del('ended');
    }
  }
  /** Why the phase before the one being played cannot be gone back into, or null if it can: only at the very start of the next phase of the same turn, and never past the dice. */
  function noWayBefore(s) {
    const here = ended && s?.question && ended.game === (s.game ?? null) && ended.next === s.step?.name && ended.round === s.step?.round && ended.player === s.step?.player && !mine[s.question.seat];
    if (!here) return 'There is no earlier phase of this turn to go back into.';
    if ((s.dice ?? 0) !== ended.dice) return 'The dice have been rolled since that phase was ended, so it cannot be gone back into.';
    if (s.step.first !== true) return 'Something has been done in this phase: start it again first.';
    return null;
  }

  // ---- our own computer players
  const hasOurs = () => Object.keys(mine).length > 0;
  /**
   * Answers for the seats our computer players hold, one question after another, until a person is asked, the game
   * is over or has failed, or the round named in `until` has begun; or until `most` answers have gone or `ms` have
   * passed. Returns the state it stopped at; `more`: whether a seat of ours is still asked and can be answered for; and
   * `stuck`: the seat our player could not go on with, which is left as it stands for a person.
   */
  async function settle({ until = null, most = Infinity, ms = Infinity } = {}) {
    /** One line in the list of what did not go as our player meant it to. */
    const writeDown = (line) => { store.add('refused', line); played.refused++; };
    const t0 = Date.now();
    // With a time to keep, the waiting keeps to it too: a game still busy then (TripleA's own computer has the turn) is
    // handed back as it is, and nothing else waits behind this for that computer's whole turn.
    const wait = () => (Number.isFinite(ms) ? rest(Math.max(250, ms - (Date.now() - t0)), true) : rest());
    let s = await wait();
    let sent = 0, more = false, stuck = null;
    while (s.question && !s.over && !s.failed && mine[s.question.seat]) {
      if (until?.round && (s.step?.round ?? 0) >= until.round) break;
      if (waitingToSeat > 0) break; // somebody is taking a seat over: stop here, the change is made next
      const seat = s.question.seat;
      if (run?.seat !== seat) run = { seat, last: null, plainRefused: 0, sameTaken: 0, stuck: false };
      if (run.stuck) { stuck = seat; break; } // left for a person: nothing more is sent for it until the seat changes hands
      if (sent >= most || Date.now() - t0 > ms) { more = true; break; }
      if (!bots.has(seat)) bots.set(seat, ours(mine[seat]));
      const bot = bots.get(seat), noted = bot.refused?.length ?? 0;
      const full = await call('GET', '/state?log=999999999&units=1');
      const q = full.question;
      if (!q || q.seat !== seat) { forget(); s = await wait(); continue; }
      const refusedLast = typeof q.last === 'string' && q.last.startsWith('refused');
      const here = { round: full.step?.round ?? null, player: full.step?.player ?? null, phase: q.kind === 'move' ? q.phase : q.kind };
      // Our player never sends a refused order twice and its plans come to an end, so however many of its orders are
      // refused one after another, it is asked for the next. Only a plain answer refused again and again means the
      // seat cannot go on: it is then left as it stands, for a person.
      const { last } = run; // what was sent last: { json, plain }
      run.plainRefused = refusedLast && last?.plain ? run.plainRefused + 1 : 0;
      if (run.plainRefused >= 12) {
        writeDown({ ...here, order: null, reason: 'the plain answer was refused twelve times: the seat is left for a person' });
        log(`${seat} is stuck at a ${q.kind} question: ${q.last}`);
        run.stuck = true; stuck = seat;
        break;
      }
      let reply = null;
      if (!run.plainRefused) {
        try { reply = bot.answer(full); } catch (e) {
          writeDown({ ...here, order: null, reason: `our planner had no answer: ${e?.message ?? e}` });
          log(`our computer player for ${seat} had no answer to a ${q.kind} question: ${e?.message ?? e}`);
        }
      }
      for (const r of (bot.refused ?? []).slice(noted)) writeDown(r);
      // the very answer that was just refused is not sent a second time: the plain one goes instead
      if (reply && refusedLast && last && !last.plain && JSON.stringify(reply) === last.json) reply = null;
      const answer = reply ?? plainAnswer(q);
      // The same answer taken again and again while the same seat is asked again: nothing is moving. Forty is far
      // more than any step asks for.
      run.sameTaken = last && !refusedLast && JSON.stringify(answer) === last.json ? run.sameTaken + 1 : 1;
      if (run.sameTaken > 40) {
        writeDown({ ...here, order: answer, reason: 'the same answer was taken forty times and the question came back each time: the seat is left for a person' });
        log(`${seat} is going round in circles at a ${q.kind} question`);
        run.stuck = true; stuck = seat;
        break;
      }
      await send(q.id, answer);
      sent++;
      if (reply) played.answers++; else played.plain++;
      run.last = { json: JSON.stringify(answer), plain: !reply };
      s = await wait();
    }
    await follow(s);
    return { state: s, more, stuck };
  }
  /** A person's name: a short piece of plain text. */
  function nameOf(name) {
    if (typeof name !== 'string' || !name.trim() || name.length > 40) throw new Refused(400, 'A name is one to forty letters.');
    return name.trim();
  }
  /** The seats asked for, as the engine is to be told them, and which of them are ours. */
  function seating({ seat, others, seats, people: named }) {
    let table;
    if (seats !== undefined) {
      if (typeof seats !== 'object' || seats === null || Array.isArray(seats)) throw new Refused(400, 'Seats are {player: kind}.');
      const known = ['person', ...OTHERS, ...Object.keys(OURS)];
      for (const [p, kind] of Object.entries(seats)) {
        if (!SEATS.includes(p)) throw new Refused(400, `There is no seat called ${p}. The seats are: ${SEATS.join(', ')}.`);
        if (!known.includes(kind)) throw new Refused(400, `A seat can be: ${known.join(', ')}.`);
      }
      table = Object.fromEntries(SEATS.map((p) => [p, seats[p] ?? 'none']));
    } else {
      if (!SEATS.includes(seat)) throw new Refused(400, `Choose a power to play: ${SEATS.join(', ')}.`);
      if (!OTHERS.includes(others)) throw new Refused(400, `The other seats can be: ${OTHERS.join(', ')}.`);
      table = Object.fromEntries(SEATS.map((p) => [p, p === seat ? 'person' : others]));
    }
    const held = Object.fromEntries(Object.entries(table).filter(([, kind]) => OURS[kind]).map(([p, kind]) => [p, OURS[kind]]));
    if (Object.keys(held).length && !ours) throw new Refused(400, 'Our own computer players are not set up here.');
    // a name is only for a person's seat
    if (named !== undefined) {
      if (typeof named !== 'object' || named === null || Array.isArray(named)) throw new Refused(400, 'People are {player: name}.');
      for (const [p, name] of Object.entries(named)) {
        if (table[p] !== 'person') throw new Refused(400, `${p} is not a person's seat, so it has no name.`);
        nameOf(name);
      }
    }
    // to the engine a seat of ours is a person's: the keeper answers for it
    return { engine: Object.fromEntries(Object.entries(table).map(([p, kind]) => [p, OURS[kind] ? 'person' : kind])), held, kinds: table, people: { ...(named ?? {}) } };
  }
  const untilOf = (until) => {
    if (until === undefined || until === null) return null;
    if (typeof until !== 'object' || !Number.isSafeInteger(until.round) || until.round < 1) throw new Refused(400, '"until" is {round: a whole number}.');
    return { round: until.round };
  };

  // ---- what can be asked of the keeper
  /** The game as it stands, with the log from line `log` on and the battle events from `events` on. Keeps a save on the way. */
  async function look({ log: from = 0, events = null } = {}) {
    // The game is asked for straight away. Only when nothing answers is the program asked whether it is there at all.
    let s = null;
    try { s = await state(from, events); } catch (e) {
      if (!(e instanceof Refused) || (await health())?.started) throw e;
    }
    if (s) await follow(s);
    return viewOf(!!s, s);
  }
  const newGame = ({ seat, others, seats: asked, people: named, seed, options, until } = {}) => inTurn(async () => {
    const table = seating({ seat, others, seats: asked, people: named }), stopAt = untilOf(until);
    if (seed !== undefined && !Number.isSafeInteger(seed)) throw new Refused(400, 'The seed must be a whole number.');
    if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) throw new Refused(400, 'Options are {name: value}.');
    round++; // from here on, a save of the old game that is still on its way is not kept
    changing = true; // and until the new game has its first save, a look keeps nothing: the program still up is the old one
    forget();
    try {
      if (kept) { if (store.aside) store.aside('kept'); else store.del('kept'); kept = null; }
      store.del('pending');
      store.del('began'); began = null;
      store.del('ended'); ended = null;
      noBattles();
      keptFor = null;
      const at = round;
      await engine.down();
      await engine.up();
      const seats = table.engine;
      mine = table.held; kinds = table.kinds; people = table.people; bots.clear(); run = null; played.answers = 0; played.plain = 0; played.refused = 0;
      store.del('refused');
      await call('POST', '/start', { xml, seats, ...(seed === undefined ? {} : { seed }), ...(options === undefined ? {} : { options }) }, 120000); freshProgram(); epoch = crypto.randomUUID(); forget(); // a fresh program: what a look saw of the old one meanwhile is void
      const s = await settled();
      changing = false;
      if (keep(await call('POST', '/save', {}), at, seats)) { keptFor = mark(s); noteBeginning(s); }
      log(`a new game: ${Object.entries(table.kinds).map(([p, kind]) => `${p} ${kind}`).join(', ')}`);
    } finally { changing = false; }
    if (autoSettle && hasOurs()) await settle({ until: stopAt });
    return { state: await where() };
  });
  /** Carries on from the kept save: starts a program if none is up, and sends again an answer no kept save holds. */
  const carryOn = ({ until } = {}) => inTurn(async () => {
    const stopAt = untilOf(until);
    if (!kept) throw new Refused(409, 'There is no game to carry on.');
    forget(); // whatever was last seen may be another run of the program
    let h = await health();
    // an engine that has failed is alive and useless: stop it, and the kept save starts a fresh one
    if (h?.started && (await where()).failed) { log('the engine had failed: starting a fresh one from the kept save'); await engine.down(); h = await health(); }
    if (!h) await engine.up();
    if (!(await health())?.started) { await call('POST', '/start', { save: kept.save, seats: kept.seats ?? {} }, 120000); freshProgram(); forget(); }
    epoch = crypto.randomUUID();
    let s = await settled();
    const waiting = store.get('pending');
    if (waiting && (waiting.game ?? null) === (kept.game ?? null) && kept.answered < waiting.id) {
      // No kept save holds the written-down answer. Its question is open again: it goes again.
      // The game has moved past it: it was applied, and only a save that holds it is missing.
      if (s.question?.id === waiting.id) { log(`sending answer ${waiting.id} again`); s = (await send(waiting.id, waiting.answer)).state; }
      else { await cover(waiting.id); store.del('pending'); }
    } else store.del('pending');
    await follow(s);
    log('the game is carried on');
    // Our computer players keep nothing between questions: each plans again from the board as it now is.
    mine = { ...(kept.ours ?? {}) }; kinds = { ...(kept.kinds ?? kept.seats ?? {}) }; people = { ...(kept.people ?? {}) };
    bots.clear(); run = null;
    if (autoSettle && hasOurs() && ours) await settle({ until: stopAt });
    return { state: await where() };
  });
  /**
   * `from`: who it is from, where people give their names; such an answer is only taken for a seat that person holds.
   * `look`: ({ log, events }) where its page has the record, for the look to come back with the answer (see `send`).
   */
  const answer = ({ id, answer: given, from, look: page = null } = {}) => inTurn(async () => {
    if (!Number.isSafeInteger(id) || typeof given !== 'object' || given === null || Array.isArray(given)) throw new Refused(400, 'An answer is {id: number, answer: {...}}.');
    if (from !== undefined) {
      // Two people at one table: a courtesy, not a lock. Who may answer is settled by whoever knows who is signed in.
      const name = nameOf(from), open = (await where()).question;
      const holder = open?.id === id ? people[open.seat] : undefined;
      if (holder && holder !== name) throw new Refused(403, `That is ${holder}'s to answer (${open.seat}).`);
    }
    const whole = (n) => Number.isSafeInteger(n) && n >= 0;
    if (page !== null && (typeof page !== 'object' || !whole(page.log ?? 0) || !(page.events == null || whole(page.events)))) throw new Refused(400, '"look" is {log: a whole number, events: a whole number}.');
    const sent = await send(id, given, page && { log: page.log ?? 0, events: page.events ?? null });
    if (!autoSettle || !hasOurs() || !ours) return sent;
    await settle();
    return { taken: sent.taken, state: await where() };
  });
  /**
   * A person starts the phase they are in again, from the save made as it began. Never past the dice.
   * `earlier`: they go back into the phase before instead, as it stood when they ended it (the answer that ended it is
   * taken back), which is open only while nothing has been done in the new phase.
   */
  const back = ({ from, earlier = false } = {}) => inTurn(async () => {
    if (!kept || !(await health())?.started) throw new Refused(409, 'No game is running.');
    const s = await where();
    if (from !== undefined) {
      const name = nameOf(from), holder = s.question ? people[s.question.seat] : undefined;
      if (holder && holder !== name) throw new Refused(403, `That is ${holder}'s phase (${s.question.seat}).`);
    }
    const why = earlier ? noWayBefore(s) : noWayBack(s);
    if (why) throw new Refused(409, why);
    const goal = earlier ? ended : began;
    const after = { game: s.game, count: kept.count, answered: s.answered, dice: s.dice ?? 0 };
    const at = ++round; // a save of the program about to be stopped, still on its way, is not kept
    changing = true;
    try {
      store.del('pending');
      keptFor = null;
      forget();
      await engine.down();
      await engine.up();
      try { await call('POST', '/start', { save: goal.save, seats: kept.seats ?? {}, after }, 120000); freshProgram(); epoch = crypto.randomUUID(); forget(); } catch (e) {
        // The engine would not. As after any restart, the newest kept save is the game.
        log(`the engine would not go back: ${e.message}`);
        await call('POST', '/start', { save: kept.save, seats: kept.seats ?? {} }, 120000); freshProgram(); epoch = crypto.randomUUID(); forget();
        await rest();
        throw new Refused(409, 'That phase could not be started again. The game carries on from where it was.');
      }
      const now = await settled();
      changing = false;
      if (keep(await call('POST', '/save', {}), at)) {
        keptFor = mark(now);
        began = null; // (a phase gone back into has no beginning kept any more: what was done in it is taken back one thing at a time)
        noteBeginning(now);
      }
      if (earlier && ended) { ended = null; store.del('ended'); } // the way back has been taken
      log(`${now.step?.player}: ${now.step?.name} is ${earlier ? 'gone back into' : 'started again'}`);
      return { state: await where() };
    } finally { changing = false; }
  });
  /**
   * A seat changes hands: to a person by name, or to one of our computer players. Only a seat that is a person's or
   * one of ours can: to the engine both are a person's seat, so this is the keeper's business alone. The UK's two
   * players go together. Our players stop answering first, so the change is made between two questions.
   */
  function seat({ player, to } = {}) {
    if (!SEATS.includes(player)) throw new Refused(400, `There is no seat called ${player}. The seats are: ${SEATS.join(', ')}.`);
    const level = typeof to === 'string' ? OURS[to] : null;
    const name = to && typeof to === 'object' && !Array.isArray(to) ? nameOf(to.person) : null;
    if (!level && !name) throw new Refused(400, `A seat can be given to {person: name} or to one of: ${Object.keys(OURS).join(', ')}.`);
    if (level && !ours) throw new Refused(400, 'Our own computer players are not set up here.');
    waitingToSeat++;
    return inTurn(async () => {
      waitingToSeat--;
      if (!kept || !(await health())?.started) throw new Refused(409, 'No game is running.');
      const both = ['British', 'UK_Pacific'].includes(player) ? ['British', 'UK_Pacific'] : [player];
      for (const p of both) if (kinds[p] !== 'person' && !OURS[kinds[p]]) throw new Refused(409, `${p} is held by the engine's own computer, or by nobody: that seat cannot change hands in a game that is running.`);
      for (const p of both) {
        bots.delete(p);
        if (run?.seat === p) run = null; // a seat given afresh is tried afresh
        if (level) { kinds[p] = to; mine[p] = level; delete people[p]; } else { kinds[p] = 'person'; people[p] = name; delete mine[p]; }
      }
      kept = { ...kept, ours: mine, kinds, people };
      store.put('kept', kept);
      log(`${both.join(' and ')}: now ${level ? `our ${level} computer player` : name}`);
      if (autoSettle && hasOurs() && ours) await settle();
      return { state: await where(), seats: kinds, people };
    });
  }
  /** Lets our computer players play on (a game with no person in it), up to the start of a round. */
  const go = ({ until } = {}) => inTurn(async () => {
    const stopAt = untilOf(until);
    if (!hasOurs() || !ours) throw new Refused(409, 'No seat in this game is held by one of our computer players.');
    await settle({ until: stopAt });
    return { state: await where() };
  });
  /** Something a page needs to know to draw a person's choices. Changes nothing. */
  const ask = (body) => call('POST', '/ask', body);

  return {
    load, look, newGame, carryOn, answer, back, seat, go, ask, where, rest,
    /** A part of our computer players' answering, in its turn among the other things. */
    settle: (opts) => inTurn(() => settle(opts)),
    /** Keeps a save for the state given, if it is waiting on something no kept save was made for. */
    follow: (s) => inTurn(() => follow(s)),
    kept: () => kept && { count: kept.count, answered: kept.answered, game: kept.game },
    /** Is this seat held by one of our computer players? */
    holds: (player) => !!mine[player],
    seats: () => ({ ...kinds }),
    epoch: () => epoch,
  };
}
