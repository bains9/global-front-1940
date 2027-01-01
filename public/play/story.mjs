// The game's record, read: the log cut into turns, the "since your last turn" card, and the other players' turns
// as scenes to play back on the map. Everything here is in the TripleA engine's own names and from its own record
// (the lines of its history, where each step begins, every move with its route). Nothing here draws, and nothing
// decides a rule: it only tells what the record already says.

/** What kind of step a TripleA step name is: purchase, combat, battle, noncombat, place, politics, research, end, other. */
export function kindOfStep(name) {
  const n = String(name ?? '');
  if (/Purchase$/.test(n)) return 'purchase';
  if (/NonCombatMove$/.test(n)) return 'noncombat';
  if (/CombatMove$/.test(n)) return 'combat';
  if (/Battle$/.test(n)) return 'battle';
  if (/Place$/.test(n) && !/BidPlace$/.test(n)) return 'place';
  if (/Politics$/.test(n)) return 'politics';
  if (/Tech(Activation)?$/.test(n)) return 'research';
  if (/EndTurn$/.test(n)) return 'end';
  return 'other';
}

/** A kind of unit as the record names it ("2 submarines", "3 artilleries", "4 mech_infantrys"), in the singular. */
export function unitKind(said) {
  const s = String(said);
  if (s === 'infantry' || s === 'armour' || s === 'artillery') return s;
  if (s.endsWith('ies')) return `${s.slice(0, -3)}y`;
  if (s.endsWith('s')) return s.slice(0, -1);
  return s;
}

/**
 * The record cut at each step: [{ round, player, step, kind, at, lines }]. `at` is the index of its first line in the whole record.
 * @param lines     lines of the record, the first of them numbered `base` in the whole record
 * @param logSteps  where each step that wrote something begins: [{ at, round, player, step }]
 */
export function turnsOf(lines, logSteps, base = 0) {
  const end = base + lines.length, out = [];
  if (!lines.length) return out;
  const steps = (logSteps ?? []).filter((s, i, all) => (all[i + 1]?.at ?? Infinity) > base && s.at < end);
  if (!steps.length || steps[0].at > base) out.push({ round: null, player: null, step: null, kind: 'other', at: base, lines: lines.slice(0, (steps[0]?.at ?? end) - base) });
  steps.forEach((s, i) => {
    const from = Math.max(s.at, base) - base, to = Math.min(steps[i + 1]?.at ?? end, end) - base;
    out.push({ round: s.round, player: s.player, step: s.step, kind: kindOfStep(s.step), at: from + base, lines: lines.slice(from, to) });
  });
  return out;
}

const TAKES = /^\s*(\w+) takes (.+) from (\w+)\s*$/;
/** A "takes" line that tells of land changing hands: TripleA also writes one when a sea zone gets a new holder, which is no news to a person. */
const landTaken = (line) => { const m = line.match(TAKES); return m && !/Sea Zone$/.test(m[2]) && m[3] !== 'Neutral' ? m : null; };
const LOST = /(\d+) (\w+) owned by the (\w+)/g;

/**
 * What has happened since this person's own last step, power by power, from the record alone.
 * @param mine  the TripleA players this person holds
 * @returns { powers: [{ player, bought, collected, objectives, took: [{ place, from }], lost: [{ place, to }],
 *            battles: { won, lost }, units: { lost: { kind: n }, killed: { kind: n } }, raids: [{ at, damage }], wars: [whom] }], empty,
 *            opening, since }
 *   `opening`: this person has not played yet in what was given. `since`: the record index where the stretch told of begins.
 *   Powers are in the order they first come up. One that did nothing and lost nothing is left out.
 */
export function recapOf(lines, logSteps, base, mine, { fromSeen = false } = {}) {
  const turns = turnsOf(lines, logSteps, base);
  // What is told begins after this person's own last step. Or, when the lines given begin where this person last
  // looked (`fromSeen`): after their own steps that run on from there. What was done later with their seat while they
  // were away, by a computer player it was handed to, is then told like anybody else's turn.
  const own = turns.findIndex((t) => t.player && !mine.includes(t.player));
  const last = fromSeen ? (own < 0 ? turns.length : own) - 1 : turns.findLastIndex((t) => mine.includes(t.player));
  const powers = new Map();
  const of = (player) => {
    if (!powers.has(player)) powers.set(player, { player, bought: null, collected: 0, objectives: 0, took: [], lost: [], battles: { won: 0, lost: 0 }, units: { lost: {}, killed: {} }, raids: [], wars: [] });
    return powers.get(player);
  };
  const add = (counts, kind, n) => { counts[kind] = (counts[kind] ?? 0) + n; };
  for (const turn of turns.slice(last + 1)) {
    if (!turn.player) continue;
    let fighting = false;
    for (const line of turn.lines) {
      let m;
      if ((m = line.match(/^(\w+) buy (.*?); Remaining resources/))) { if (m[2] !== 'nothing') of(m[1]).bought = m[2]; }
      else if ((m = line.match(/^(\w+) collect (\d+) PUs/))) of(m[1]).collected += Number(m[2]);
      else if ((m = line.match(/: (\w+) met a national objective for an additional (\d+) /))) of(m[1]).objectives += Number(m[2]);
      else if (TAKES.test(line)) { if ((m = landTaken(line))) { of(m[1]).took.push({ place: m[2], from: m[3] }); of(m[3]).lost.push({ place: m[2], to: m[1] }); } }
      else if (/^Battle in /.test(line)) fighting = true;
      else if ((m = line.match(/^\s+(\w+) win\s*$/))) { if (fighting) { of(turn.player).battles[m[1] === turn.player ? 'won' : 'lost']++; fighting = false; } }
      else if (/ lost in /.test(line)) {
        for (const u of line.matchAll(LOST)) {
          add(of(u[3]).units.lost, unitKind(u[2]), Number(u[1]));
          if (u[3] !== turn.player) add(of(turn.player).units.killed, unitKind(u[2]), Number(u[1]));
        }
      } else if ((m = line.match(/^\s+Bombing raid in (.+) causes (\d+) damage total/))) of(turn.player).raids.push({ at: m[1], damage: Number(m[2]) });
      else if ((m = line.match(/^\s+(\w+) succeeds on action: .*?To War With (\w+)/))) { const p = of(m[1]); if (!p.wars.includes(m[2])) p.wars.push(m[2]); }
    }
  }
  const told = [...powers.values()].filter((p) => p.bought || p.collected || p.objectives || p.took.length || p.lost.length || p.battles.won || p.battles.lost
    || Object.keys(p.units.lost).length || Object.keys(p.units.killed).length || p.raids.length || p.wars.length);
  return { powers: told, empty: told.length === 0, opening: !fromSeen && last < 0, since: turns[last + 1]?.at ?? base + lines.length };
}

/**
 * The steps that moved something or fought, from record index `from` on, as scenes for the map:
 * [{ round, player, step, kind, moves: [{ from, to, via, units }], battles: [place], took: [{ place, from }] }].
 * @param moved  every move with its route, each with `at`, the index of its line in the whole record
 * @param lines  lines of the record, the first of them numbered `base`
 */
export function scenesOf(moved, logSteps, lines, base, from) {
  const steps = logSteps ?? [], out = [];
  steps.forEach((s, i) => {
    const end = steps[i + 1]?.at ?? base + lines.length;
    if (end <= from || !s.player) return;
    const start = Math.max(s.at, from);
    const moves = (moved ?? []).filter((m) => m.at >= start && m.at < end).map((m) => ({ from: m.from, to: m.to, via: m.via ?? [], units: m.units ?? {} }));
    const battles = [], took = [];
    for (const line of lines.slice(Math.max(start - base, 0), Math.max(end - base, 0))) {
      let m;
      if ((m = line.match(/^Battle in (.+)$/))) { if (!battles.includes(m[1])) battles.push(m[1]); }
      else if ((m = line.match(/^Strategic bombing raid in (.+)$/))) { if (!battles.includes(m[1])) battles.push(m[1]); }
      else if ((m = landTaken(line))) took.push({ place: m[2], from: m[3] });
    }
    if (moves.length || battles.length || took.length) out.push({ round: s.round, player: s.player, step: s.step, kind: kindOfStep(s.step), moves, battles, took });
  });
  return out;
}

const PLACED = /^\s*(\d+) (\w+) placed in (.+?)\s*$/;
const uniq = (xs) => [...new Set(xs)];

/**
 * The turns that are over, from record index `from` on, each told as the original tells a computer's turn (js/follow.js):
 * [{ round, player, players, at, end, sent, later, fights, took, dead, own, placed }].
 *  - a turn is a run of steps of one power in one round; `key(player)` says which players are one power (Britain's two
 *    players take their steps in among each other); `player` is the first of them, `players` all of them;
 *  - `at`, `end`: where its record begins and where the next turn's does;
 *  - `sent`: the moves of its attack steps, `later`: its other moves, each { from, to, via, units };
 *  - `fights`: where a battle or a raid was fought; `took`: land that changed hands, [{ place, by, from }];
 *  - `own`: units it lost, `dead`: units of others that were lost; `placed`: [{ place, kind, n }].
 * A turn still being played is not told (nothing in the record says it is over, unless the game is: `over`), and
 * neither is one that began before `from`: it is never told in part.
 * @param moved  every move with its route, each with `at`, the index of its line in the whole record
 * @param lines  lines of the record, the first of them numbered `base`
 */
export function turnsPlayed(moved, logSteps, lines, base, from, { key = (player) => player, over = false } = {}) {
  const steps = logSteps ?? [], end = base + (lines?.length ?? 0), out = [];
  let i = 0;
  while (i < steps.length) {
    const first = steps[i];
    if (!first.player) { i++; continue; }
    const who = key(first.player);
    let j = i;
    while (j < steps.length && steps[j].player && steps[j].round === first.round && key(steps[j].player) === who) j++;
    const done = j < steps.length || over, stop = steps[j]?.at ?? end;
    if (done && first.at >= from && first.at >= base) {
      const t = { round: first.round, player: first.player, players: uniq(steps.slice(i, j).map((s) => s.player)), at: first.at, end: stop, sent: [], later: [], fights: [], took: [], dead: 0, own: 0, placed: [] };
      for (let k = i; k < j; k++) {
        const s = steps[k], till = steps[k + 1]?.at ?? end, into = kindOfStep(s.step) === 'combat' ? t.sent : t.later;
        for (const m of moved ?? []) if (m.at >= s.at && m.at < till) into.push({ from: m.from, to: m.to, via: m.via ?? [], units: m.units ?? {} });
        for (const line of lines.slice(Math.max(s.at - base, 0), Math.max(till - base, 0))) {
          let m;
          if ((m = line.match(/^Battle in (.+)$/) ?? line.match(/^Strategic bombing raid in (.+)$/))) { if (!t.fights.includes(m[1])) t.fights.push(m[1]); }
          else if ((m = landTaken(line))) t.took.push({ place: m[2], by: m[1], from: m[3] });
          else if (/ lost in /.test(line)) { for (const u of line.matchAll(LOST)) { if (key(u[3]) === who) t.own += Number(u[1]); else t.dead += Number(u[1]); } }
          else if ((m = line.match(PLACED))) t.placed.push({ place: m[3], kind: unitKind(m[2]), n: Number(m[1]) });
        }
      }
      out.push(t);
    }
    i = j;
  }
  return out;
}

/** "France, Egypt and 2 more places" */
const some = (names) => { const more = names.length - 3;
  if (more > 0) return `${names.slice(0, 3).join(', ')} and ${more} more place${more > 1 ? 's' : ''}`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''; };

/**
 * What a watcher is shown of a finished turn, as the original shows a computer's (js/follow.js `scenes`): first the attack
 * as it sets out, then how it ended. [{ stage: 'attack' | 'after', fights, goals, look, moves, placed, text, ms }], in the
 * engine's names: `fights` the places fought over, `goals` those and the land that changed hands, `look` the places to
 * have in view, `moves` the moves to draw, `text` what it did in a line, `ms` how long it takes to read. A turn with no
 * attack is one thing, and a turn in which nothing moved, fought or was placed is not shown at all.
 * @param place  (territory) => what to call a place
 */
export function watchOf(t, { place }) {
  const taken = uniq(t.took.map((x) => x.place)), goals = uniq([...t.fights, ...taken]), names = (places) => some(places.map(place));
  const ends = (moves) => moves.flatMap((m) => [m.from, m.to]), n = t.placed.reduce((a, x) => a + x.n, 0), out = [];
  if (goals.length) {
    out.push({ stage: 'attack', fights: t.fights, goals, look: uniq([...goals, ...ends(t.sent.filter((m) => goals.includes(m.to)))]), moves: t.sent, placed: [],
      text: `${t.fights.length ? 'attacks' : 'moves into'} ${names(t.fights.length ? t.fights : taken)}`, ms: 2600 + 500 * Math.min(5, goals.length) });
  }
  const gained = uniq(t.took.filter((x) => t.players.includes(x.by)).map((x) => x.place));
  const told = [goals.length ? (gained.length ? `takes ${names(gained)}` : taken.length ? `gains ${names(taken)} for its side` : 'holds no new land') : 'attacks nothing',
    t.dead && `destroys ${t.dead} unit${t.dead > 1 ? 's' : ''}`, t.own && `loses ${t.own}`, n && `places ${n} new unit${n > 1 ? 's' : ''}`].filter(Boolean);
  const seen = uniq([...goals, ...t.placed.map((x) => x.place)]), look = seen.length ? seen : uniq(ends(t.later));
  if (!look.length) return out;
  out.push({ stage: 'after', fights: t.fights, goals, look, moves: t.later, placed: t.placed, text: told.join(', '), ms: 2400 + (goals.length ? 900 * Math.min(5, told.length) : 0) });
  return out;
}

const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const WAR_ON = { Allies: 'the Allies', Russians: 'Russia', TrueNeutrals: 'the strict neutrals', Axis: 'the Axis', Japanese: 'Japan', Germans: 'Germany', Italians: 'Italy' };

/**
 * The card in plain words: [{ player, title, lines }], a power at a time.
 * @param name   (player) => what to call a power
 * @param place  (territory) => what to call a place
 * @param unit   (kind, n) => "3 Infantry"
 */
export function words(recap, { name, place, unit }) {
  const units = (counts) => list(Object.entries(counts).map(([kind, n]) => unit(kind, n)));
  return recap.powers.map((p) => {
    const lines = [];
    if (p.wars.length) lines.push(`Went to war with ${list(p.wars.map((w) => WAR_ON[w] ?? name(w)))}.`);
    if (p.took.length) lines.push(`Took ${list(p.took.map((t) => `${place(t.place)} from ${name(t.from)}`))}.`);
    if (p.lost.length) lines.push(`Lost ${list(p.lost.map((t) => `${place(t.place)} to ${name(t.to)}`))}.`);
    if (p.battles.won || p.battles.lost) lines.push(`Won ${p.battles.won} ${p.battles.won === 1 ? 'battle' : 'battles'} and lost ${p.battles.lost}.`);
    for (const r of p.raids) lines.push(`Bombed ${place(r.at)}: ${r.damage} damage.`);
    if (Object.keys(p.units.lost).length) lines.push(`Lost ${units(p.units.lost)}.`);
    if (Object.keys(p.units.killed).length) lines.push(`Destroyed ${units(p.units.killed)}.`);
    if (p.bought) lines.push(`Bought ${p.bought}.`);
    if (p.collected || p.objectives) lines.push(p.objectives ? `Collected ${p.collected} PUs, and ${p.objectives} more for objectives.` : `Collected ${p.collected} PUs.`);
    return { player: p.player, title: name(p.player), lines };
  });
}

// ---------------------------------------------------------------- the page's own copy of the record

/** An empty copy of a game's record: its lines, where each step begins, and every move. `key` names whose record it is. */
export const newRecord = (key = null) => ({ key, lines: [], steps: [], moved: [] });

/**
 * Adds what a look brought to the page's copy of the record, and gives the copy to keep. The next look asks from
 * `lines.length`.
 *
 * The copy only ever grows by the part that comes next. Whatever does not fit is left out, never patched in:
 *  - `key` is another one (another game, or the engine was started again, as after going back a phase): the copy
 *    is emptied, and so is what this look brought unless it was asked for from the beginning;
 *  - the engine's record is shorter than the copy: the same;
 *  - the look did not ask from where the copy ends (two looks were out at once): what it brought is not added;
 *  - a move was taken back in a step that began before this part: the engine could not take that move out of a
 *    part it was not asked for, so the copy drops back to where the step began, to be told that part again.
 *
 * @param key    what names the engine's record now: the bridge's `epoch` with the game's own name
 * @param state  the engine's state, asked for with `log=asked`: { log, logNext, logSteps, moved }
 */
export function takeRecord(rec, key, state, asked) {
  const next = state?.logNext ?? 0;
  if (rec.key !== key || next < rec.lines.length) rec = newRecord(key);
  const log = state?.log ?? [];
  if (asked !== rec.lines.length || asked + log.length !== next) return rec;
  rec.lines.push(...log);
  rec.steps.push(...(state.logSteps ?? []).filter((s) => s.at >= asked));
  rec.moved.push(...(state.moved ?? []).filter((m) => m.at >= asked));
  const undo = log.findIndex((line) => line.includes(' undo move '));
  if (undo >= 0) {
    const began = rec.steps.findLast((s) => s.at <= asked + undo)?.at ?? 0;
    if (began < asked) {
      rec.lines.length = began;
      rec.steps = rec.steps.filter((s) => s.at < began);
      rec.moved = rec.moved.filter((m) => m.at < began);
    }
  }
  return rec;
}

/** How many battle events a page holds: as many as the game keeps. */
export const MOST_EVENTS = 2000;
/**
 * The same for battle events: { events, next }. They are taken once and in order; a list that begins at 0 again is
 * another game's, and what was held goes. The game keeps only its newest: when what comes begins after where the
 * page is, the ones between are gone for good, and what there is is taken. The newest MOST_EVENTS are kept.
 */
export function takeEvents(held, state, asked) {
  if (state?.eventsNext === undefined) return held;
  if (state.eventsNext < held.next) return { events: [], next: state.eventsNext };
  if (asked !== held.next || (state.eventsFrom ?? asked) < held.next) return held;
  return { events: [...held.events, ...(state.events ?? [])].slice(-MOST_EVENTS), next: state.eventsNext };
}
