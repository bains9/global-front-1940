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

const PLACED = /^\s*(\d+ \w+(?:(?:, | and )\d+ \w+)*) placed in (.+?)\s*$/; // "2 fighters and 4 infantry placed in Japan"
const uniq = (xs) => [...new Set(xs)];

/**
 * The turns that are over, from record index `from` on, each told as the original tells a computer's turn (js/follow.js):
 * [{ round, player, players, at, end, sent, later, fights, took, dead, own, placed }].
 *  - a turn is a run of steps of one power in one round; `key(player)` says which players are one power (Britain's two
 *    players take their steps in among each other); `player` is the first of them, `players` all of them;
 *  - `at`, `end`: where its record begins and where the next turn's does;
 *  - `sent`: the moves of its attack steps, `later`: its other moves, each { from, to, via, units };
 *  - `fights`: where a battle or a raid was fought; `took`: land that changed hands, [{ place, by, from }];
 *  - `own`: units it lost, `dead`: units of others that were lost; `placed`: [{ place, kind, n }];
 *  - for the recap card: `results`: how each battle came out, [{ place, result: 'attacker' | 'defender' | 'retreat' | null }]
 *    (an attacker that pulled back retreated, whoever is then named the winner); `losses`: { owner: { kind: n } }, a plane
 *    shot down by AA guns or left with nowhere to land among them; `raids`: [{ place, damage }]; `wars`: on whom it
 *    declared war; `bought`: { kind: n }; `collected` and `bonus`: PUs from its land and from its bonuses.
 * A turn still being played is not told, and neither is one that began before `from`: it is never told in part. A turn
 * is over when the record has a later step, when the game is (`over`), or when the engine's own step (`now`: { round,
 * player }) is another power's or another round's: the next power may have written nothing yet (a person who has not
 * acted), and the record alone would not say.
 * @param moved  every move with its route, each with `at`, the index of its line in the whole record
 * @param lines  lines of the record, the first of them numbered `base`
 */
export function turnsPlayed(moved, logSteps, lines, base, from, { key = (player) => player, over = false, now = null } = {}) {
  const steps = logSteps ?? [], end = base + (lines?.length ?? 0), out = [];
  let i = 0;
  while (i < steps.length) {
    const first = steps[i];
    if (!first.player) { i++; continue; }
    const who = key(first.player);
    let j = i;
    while (j < steps.length && steps[j].player && steps[j].round === first.round && key(steps[j].player) === who) j++;
    const gone = !!now && (now.round !== first.round || !now.player || key(now.player) !== who); // the engine has left this turn behind
    const done = j < steps.length || over || gone, stop = steps[j]?.at ?? end;
    if (done && first.at >= from && first.at >= base) {
      const t = { round: first.round, player: first.player, players: uniq(steps.slice(i, j).map((s) => s.player)), at: first.at, end: stop, sent: [], later: [], fights: [], took: [], dead: 0, own: 0, placed: [],
        results: [], losses: {}, raids: [], wars: [], bought: {}, collected: 0, bonus: 0 };
      const lose = (owner, kind, n) => { (t.losses[owner] ??= {})[kind] = (t.losses[owner][kind] ?? 0) + n; if (key(owner) === who) t.own += n; else t.dead += n; };
      let fight = null; // the battle whose lines are being read
      for (let k = i; k < j; k++) {
        const s = steps[k], till = steps[k + 1]?.at ?? end, into = kindOfStep(s.step) === 'combat' ? t.sent : t.later;
        for (const m of moved ?? []) if (m.at >= s.at && m.at < till) into.push({ from: m.from, to: m.to, via: m.via ?? [], units: m.units ?? {} });
        for (const line of lines.slice(Math.max(s.at - base, 0), Math.max(till - base, 0))) {
          let m;
          if ((m = line.match(/^Battle in (.+)$/) ?? line.match(/^Strategic bombing raid in (.+)$/))) {
            if (!t.fights.includes(m[1])) t.fights.push(m[1]);
            fight = line.startsWith('Battle') ? { place: m[1], result: null } : null;
            if (fight) t.results.push(fight);
          } else if ((m = landTaken(line))) t.took.push({ place: m[2], by: m[1], from: m[3] });
          else if (/ lost in | killed by AA in /.test(line)) { for (const u of line.matchAll(LOST)) lose(u[3], unitKind(u[2]), Number(u[1])); }
          else if ((m = line.match(/^\s*(.+) could not land in .+ and (?:was|were) removed\s*$/))) { for (const u of unitsIn(m[1])) lose(first.player, u.kind, u.n); }
          else if (/ owned by the \w+ retreated( to .+)?\s*$/.test(line)) { if (fight && [...line.matchAll(LOST)].some((u) => key(u[3]) === who)) fight.result = 'retreat'; }
          else if ((m = line.match(/^\s+(\w+) win\s*$/))) { if (fight && fight.result === null) fight.result = key(m[1]) === who ? 'attacker' : 'defender'; }
          else if ((m = line.match(/^\s*Bombing raid in (.+?) causes (\d+) damage total/))) t.raids.push({ place: m[1], damage: Number(m[2]) });
          else if (/takes Political Action|succeeds on action/.test(line) && (m = line.match(/To War With (\w+)/))) { if (!t.wars.includes(m[1])) t.wars.push(m[1]); }
          else if ((m = line.match(/^(\w+) buy (.*?); Remaining resources/))) { if (m[2] !== 'nothing') for (const u of unitsIn(m[2])) t.bought[u.kind] = (t.bought[u.kind] ?? 0) + u.n; }
          else if ((m = line.match(/^(\w+) collect (\d+) PUs?/))) t.collected += Number(m[2]);
          else if ((m = line.match(/: (\w+) met a national objective for an additional (\d+) /))) t.bonus += Number(m[2]);
          else if ((m = line.match(PLACED))) for (const u of unitsIn(m[1])) t.placed.push({ place: m[2], kind: u.kind, n: u.n });
        }
      }
      out.push(t);
    }
    i = j;
  }
  return out;
}

/**
 * The turns since this person last played, and whether they have played at all (`opening`: they have not, and are told
 * the war so far). For someone only watching (`mine` empty): the turns of the last round that has any.
 * @param turns  finished turns in order (turnsPlayed);  @param mine  the engine's players this person holds
 */
export function sinceLast(turns, mine) {
  if (!mine.length) { const round = turns.at(-1)?.round; return { turns: turns.filter((t) => t.round === round), opening: false }; }
  const last = turns.findLastIndex((t) => t.players.some((player) => mine.includes(player)));
  return { turns: turns.slice(last + 1), opening: last < 0 };
}

/**
 * The turns this person has not seen yet: those that reach past `seenAt`, the index in the record up to which they have
 * looked. Their own turn that runs on from there is theirs and is left out; a later turn of their seat, which a computer
 * played while they were away, is told like anybody else's. A turn is told whole, never in part. With nothing seen yet
 * (`seenAt` 0) it is as from their last turn (sinceLast).
 */
export function sinceSeen(turns, mine, seenAt) {
  if (!seenAt) return sinceLast(turns, mine);
  const after = turns.filter((t) => t.end > seenAt);
  let own = 0;
  while (own < after.length && after[own].at < seenAt && after[own].players.some((player) => mine.includes(player))) own++;
  return { turns: after.slice(own), opening: false };
}

/**
 * The recap card over the map (the original's js/recap.js `recap` and `rowsOf`), from finished turns in the engine's
 * names: { turns: [{ player, players, round, rows }], you }.
 *  rows, in the original's order, only those with something in them:
 *    { label: 'War on', whom }                          on whom it declared war
 *    { label: 'Took', places, gone? }                   land its own players took; `gone`: lost again to the other side by the end
 *    { label: 'Freed', places, to, gone? }              land it took for another power
 *    { label: 'Won in' | 'Beaten in' | 'Retreated from' | 'Undecided in', places }   a battle that ended with the land taken is told by the land
 *    { label: 'Bombed', places, damage: { place: n } }
 *    { label: 'Lost', units } and { label: 'Destroyed', units }   its own units, and the other side's, { kind: n }
 *    { label: 'Bought', units } and { label: 'Collected', pus, bonus? }   (what the original's card does not tell)
 *  you: what it cost and brought this person, { land, gained, units }: land that began theirs and ended with the other
 *    side, land that began another's and ended theirs (a place lost and won back is neither), and their units lost;
 *    null for someone only watching.
 * @param side  (player) => 'axis' | 'allies' | null
 */
export function recapCardOf(turns, { mine, side }) {
  const now = new Map(turns.flatMap((t) => t.took).map((x) => [x.place, x.by])); // who has each place by the end
  const sum = (into, units) => { for (const [kind, n] of Object.entries(units ?? {})) into[kind] = (into[kind] ?? 0) + n; return into; };
  const RESULTS = [['attacker', 'Won in'], ['defender', 'Beaten in'], ['retreat', 'Retreated from'], [null, 'Undecided in']];
  const told = turns.map((t) => {
    const rows = [], took = (label, list, to) => {
      if (!list.length) return;
      const places = list.map((x) => x.place), gone = list.filter((x) => side(now.get(x.place)) !== side(x.by)).map((x) => x.place);
      rows.push({ label, places, ...(to && { to }), ...(gone.length && { gone }) });
    };
    if (t.wars.length) rows.push({ label: 'War on', whom: t.wars });
    took('Took', t.took.filter((x) => t.players.includes(x.by)));
    for (const to of uniq(t.took.filter((x) => !t.players.includes(x.by)).map((x) => x.by))) took('Freed', t.took.filter((x) => x.by === to), to);
    const fights = t.results.filter((f) => !t.took.some((x) => x.place === f.place));
    for (const [result, label] of RESULTS) { const places = fights.filter((f) => f.result === result).map((f) => f.place); if (places.length) rows.push({ label, places }); }
    if (t.raids.length) rows.push({ label: 'Bombed', places: t.raids.map((r) => r.place), damage: Object.fromEntries(t.raids.map((r) => [r.place, r.damage])) });
    const lost = {}, destroyed = {};
    for (const [owner, units] of Object.entries(t.losses)) { if (t.players.includes(owner)) sum(lost, units); else if (side(owner) !== side(t.player)) sum(destroyed, units); }
    if (Object.keys(lost).length) rows.push({ label: 'Lost', units: lost });
    if (Object.keys(destroyed).length) rows.push({ label: 'Destroyed', units: destroyed });
    if (Object.keys(t.bought).length) rows.push({ label: 'Bought', units: t.bought });
    if (t.collected || t.bonus) rows.push({ label: 'Collected', pus: t.collected, ...(t.bonus && { bonus: t.bonus }) });
    return { player: t.player, players: t.players, round: t.round, rows };
  });
  let you = null;
  if (mine.length) {
    const held = new Map(); // place → who had it first, and who has it now
    for (const x of turns.flatMap((t) => t.took)) held.set(x.place, { from: held.has(x.place) ? held.get(x.place).from : x.from, to: x.by });
    const places = (test) => [...held].filter(([, x]) => test(x)).map(([place]) => place), units = {};
    for (const t of turns) for (const [owner, lost] of Object.entries(t.losses)) if (mine.includes(owner)) sum(units, lost);
    you = { land: places(({ from, to }) => mine.includes(from) && side(to) !== side(from)), gained: places(({ from, to }) => !mine.includes(from) && mine.includes(to)), units };
  }
  return { turns: told, you };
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

// ---------------------------------------------------------------- the log in our own words

/** Lines the engine writes for itself: nothing a player needs. A declaration of war is told once, by its own line, not pair by pair. */
const NOISE = [/^Resetting and Giving Bonus Movement to Units$/, /^Cleaning up during movement phase$/, /^Recording Battle Statistics$/, /^Setting uses for triggers used this phase\.?$/, /^Game Loaded$/,
  /^\w+ (is|are) now being played by: /, /^Battle casualty summary: /, /^Adding original owners$/, /^Adding shipyard production rules/, /^Preparing Airbases for Possible Scrambling$/,
  /^\w+ removes resources: nothing$/, /^Units Change Ownership$/, /^(Trigger .+?|trigger\w+): Setting /, /^Trigger .+?: has removed /, /^\w+ succeeds on action: /,
  /^\w+ creates battle in territory /, / activates a trigger called: /, /^Cleaning up after air battles$/, /^\w+ roll dice for .+:\s*none$/];
/** "3 armour, 2 artilleries and 3 infantry" → [{ kind, n }] */
const unitsIn = (text) => text.split(/, | and /).map((item) => item.trim().match(/^(\d+) (\w+)$/)).filter(Boolean).map((m) => ({ kind: unitKind(m[2]), n: Number(m[1]) }));
/** "1 cruiser owned by the French, 1 cruiser owned by the British and …" → [[owner, [{ kind, n }]]], each owner once, in the order they come. */
function ownersIn(text) {
  const by = new Map();
  for (const u of text.matchAll(LOST)) { if (!by.has(u[3])) by.set(u[3], []); by.get(u[3]).push({ kind: unitKind(u[2]), n: Number(u[1]) }); }
  return [...by];
}
const pus = (n) => `${n} PU${Number(n) === 1 ? '' : 's'}`;
/** A bonus as the record names it ("Japanese 1 Trade With America", "UK Pacific 4 No Enemy Submarines"), without the power and the number. */
const bonusSaid = (said) => (said.match(/ \d+ (.+)$/)?.[1] ?? said).replace(/ (Or|And|Of|The|In|With|At|To) /g, (m) => m.toLowerCase());

/**
 * A line of the engine's record in our own words, for the log (the original's feed, js/game.js renderFeed):
 * { text, kind, sub }, or null for a line the engine writes for itself. `kind` marks it for colour: 'bat' a battle,
 * 'cap' land or war changing hands, 'loss' units or money lost, 'money' buying and income, '' the rest; `sub`: it
 * belongs under the line before it (the engine sets such lines in). A line of a kind not known here is given as the
 * engine wrote it: shown, never hidden.
 * @param name   (player) => what to call a power
 * @param place  (territory) => what to call a place
 * @param unit   (kind, n) => "3 Infantry"
 * @param bonus  (player, n) => our own words for that player's nth bonus, or null; left out where the rules are not ours
 */
export function sayLine(line, { name, place, unit, bonus = null }) {
  const sub = /^\s/.test(line), t = line.trim(), out = (text, kind = '') => ({ text, kind, sub });
  if (NOISE.some((re) => re.test(t))) return null;
  const units = (text) => list(unitsIn(text).map((u) => unit(u.kind, u.n))), theirs = (us) => list(us.map((u) => unit(u.kind, u.n))), dice = (text) => text.split(',').join(' ');
  let m;
  if ((m = t.match(/^(.+) moved from (.+) to (.+)$/))) return out(`${units(m[1])}: ${place(m[2])} to ${place(m[3])}`);
  if ((m = t.match(TAKES))) return /Sea Zone$/.test(m[2]) ? null : out(m[3] === 'Neutral' ? `${name(m[1])} takes ${place(m[2])}` : `${name(m[1])} takes ${place(m[2])} from ${name(m[3])}`, 'cap');
  if ((m = t.match(/^(\w+) captures (\d+)\s*PUs? while taking .* capital$/))) return out(`${name(m[1])} captures ${pus(m[2])} with the capital`, 'cap');
  if ((m = t.match(/^(\w+) destroys (\d+)\s*PUs? while taking .* capital$/))) return Number(m[2]) ? out(`${name(m[1])} destroys ${pus(m[2])} with the capital`, 'cap') : null;
  if (/^\w+ converts factory_major into different units$/.test(t)) return out('The major factory taken there becomes a minor one');
  if ((m = t.match(/^Battle in (.+)$/))) return out(`Battle for ${place(m[1])}`, 'bat');
  if ((m = t.match(/^Strategic bombing raid in (.+)$/))) return out(`Bombing raid on ${place(m[1])}`, 'bat');
  if (/(^|; )\w+ (attack|defend) with /.test(t)) {
    // (an ally that is there and does not fight, "loiter and taunt", is not told)
    const sides = t.split('; ').filter((side) => !/^\w+ loiter and taunt$/.test(side)).map((side) => side.match(/^(\w+) (attack|defend) with (.+)$/));
    if (sides.length && sides.every(Boolean)) return out(sides.map((x) => `${name(x[1])} ${x[2]}s with ${units(x[3])}`).join('; '));
  }
  if ((m = t.match(/^(\w+) roll dice for .+ in .+, round \d+\s*:\s*([\d,]+)$/))) return out(`${name(m[1])} rolls ${dice(m[2])}`);
  // raids, guns and planes
  const bare = (kind) => unit(kind, 1).replace(/^1 /, '');
  if ((m = t.match(/^(\w+) roll AA dice in (.+?)\s*:\s*([\d,]+)$/))) return out(`${name(m[1])}'s AA guns fire over ${place(m[2])}: ${dice(m[3])}`);
  if ((m = t.match(/^(.+ owned by the \w+) killed by AA in .+$/))) return out(ownersIn(m[1]).map(([owner, us]) => `${name(owner)} loses ${theirs(us)} to AA fire`).join('; '), 'loss');
  if ((m = t.match(/^Bombing raid in .+ rolls: ([\d,]+) and causes: (\d+) damage to unit: (\w+)$/))) return out(`Bombs on the ${bare(m[3])}: ${dice(m[1])}, ${m[2]} damage`);
  if ((m = t.match(/^Air Battle in (.+)$/))) return out(`Air battle over ${place(m[1])}`, 'bat');
  if ((m = t.match(/^(\w+) attacks with (\d+) units? heading to (.+)$/))) return out(`${name(m[1])} attacks with ${m[2]} unit${m[2] === '1' ? '' : 's'} on ${m[2] === '1' ? 'its' : 'their'} way to ${place(m[3])}`);
  if (/^Air Battle is over, the remaining bombers go on to their targets$/.test(t)) return out('The air battle is over: the bombers go on to their targets');
  if ((m = t.match(/^Bombing raid in (.+) causes (\d+) damage total\.\s+Damaged units is as follows: (.+)$/))) {
    const each = m[3].split(', ').map((x) => x.match(/^(\w+) = (\d+)$/)).filter(Boolean);
    return out(`The raid on ${place(m[1])} does ${m[2]} damage${each.length ? `: ${each.map((x) => `${bare(x[1])} ${x[2]}`).join(', ')}` : ''}`, 'loss');
  }
  if ((m = t.match(/^(\w+) scrambles to create a battle in territory (.+)$/))) return out(`${name(m[1])} scrambles to defend ${place(m[2])}`);
  if ((m = t.match(/^Moving scrambled units? from .+ back to originating territory: (.+)$/))) return out(`The scrambled planes go back to ${place(m[1])}`);
  if ((m = t.match(/^Trigger .+?: (\w+) captures territory (.+)$/))) return out(`${name(m[1])} takes ${place(m[2])}`, 'cap');
  if ((m = t.match(/^Bombing raid in (.+) causes (\d+) damage total\.?$/))) return Number(m[2]) ? out(`The raid on ${place(m[1])} does ${m[2]} damage`, 'loss') : out(`The raid on ${place(m[1])} does no damage`);
  if ((m = t.match(/^(\w+) repair damage of (.+?); Remaining resources: (\d+) PUs?;/))) {
    const mended = m[2].split(/, | and /).map((x) => x.trim().match(/^(\d+)x (\w+)$/)).filter(Boolean);
    if (mended.length) return out(`${name(m[1])} repairs ${list(mended.map((x) => `${x[1]} damage on the ${bare(x[2])}`))}. ${pus(m[3])} left.`, 'money');
  }
  if ((m = t.match(/^Kamikaze Suicide Attack attacks (.+ owned by the \w+) scoring (\d+) hits?\.\s+Rolls: ([\d,]+)$/))) {
    return out(`Kamikaze attack on ${ownersIn(m[1]).map(([owner, us]) => `${theirs(us)} (${name(owner)})`).join(', ')}: rolls ${dice(m[3])}, ${Number(m[2]) ? `${m[2]} hit${m[2] === '1' ? '' : 's'}` : 'no hit'}`, 'bat');
  }
  if ((m = t.match(/^(\w+) scrambles (\d+) units? out of (.+) to defend against the attack in (.+)$/))) return out(`${name(m[1])} scrambles ${m[2]} unit${m[2] === '1' ? '' : 's'} from ${place(m[3])} to defend ${place(m[4])}`);
  if ((m = t.match(/^(.+) could not land in (.+) and (?:was|were) removed$/))) {
    const us = unitsIn(m[1]);
    if (us.length) return out(`${theirs(us)} could not land at ${place(m[2])} and ${us.reduce((a, u) => a + u.n, 0) > 1 ? 'are' : 'is'} lost`, 'loss');
  }
  if ((m = t.match(/^(.+ owned by the \w+) submerged$/))) return out(ownersIn(m[1]).map(([owner, us]) => `${name(owner)} submerges ${theirs(us)}`).join('; '));
  if ((m = t.match(/^(.+ owned by the \w+) retreated$/))) return out(ownersIn(m[1]).map(([owner, us]) => `${name(owner)} retreats ${theirs(us)}`).join('; '));
  if ((m = t.match(/^(\w+) undo move \d+\.?$/))) return out(`${name(m[1])} takes a move back`);
  if ((m = t.match(/^Trigger .+?: Changing Relationship for (\w+) and (\w+) from \w+ to (\w+)$/))) return out(`${name(m[1])} and ${name(m[2])} are now ${m[3] === 'War' ? 'at war' : m[3].toLowerCase()}`, 'cap');
  if ((m = t.match(/^(.+ owned by the \w+) lost in .+$/))) return out(ownersIn(m[1]).map(([owner, us]) => `${name(owner)} loses ${theirs(us)}`).join('; '), 'loss');
  if ((m = t.match(/^(.+ owned by the \w+) retreated to (.+)$/))) return out(ownersIn(m[1]).map(([owner, us]) => `${name(owner)} retreats ${theirs(us)} to ${place(m[2])}`).join('; '));
  if ((m = t.match(/^Units damaged: (.+ owned by the \w+)$/))) return out(ownersIn(m[1]).map(([owner, us]) => `${name(owner)}: ${theirs(us)} damaged`).join('; '), 'loss');
  if ((m = t.match(/^(\w+) win$/))) return out(`${name(m[1])} wins`, 'bat');
  if ((m = t.match(PLACED))) return out(`${units(m[1])} placed in ${place(m[2])}`);
  if ((m = t.match(/^(\w+) buy (.*?); Remaining resources: (\d+) PUs?;/))) return out(`${name(m[1])} buys ${m[2] === 'nothing' ? 'nothing' : units(m[2])}. ${pus(m[3])} left.`, 'money');
  if ((m = t.match(/^(\w+) collect (\d+) PUs?(?: \((\d+) lost to blockades\))?; end with (\d+) PUs?$/))) return out(`${name(m[1])} collects ${pus(m[2])}${m[3] ? ` (${m[3]} lost to convoy raids)` : ''}: ${m[4]} in hand`, 'money');
  if ((m = t.match(/^(?:Objective|Trigger) (.+?): (\w+) met a national objective for an additional (\d+) (?:Optional\[)?PUs?\]?; end with (\d+) /))) {
    // (what it takes to be paid at all, "At war in Europe: …", goes without saying once it is paid)
    const ours = bonus?.(m[2], Number(m[1].match(/ (\d+) /)?.[1]))?.replace(/^At war[^:]*: /, '');
    return out(ours ? `${name(m[2])}, bonus: ${ours}. +${pus(m[3])}, ${m[4]} in hand` : `${name(m[2])}, bonus for ${bonusSaid(m[1])}: +${pus(m[3])}, ${m[4]} in hand`, 'money');
  }
  if ((m = t.match(/^Total Cost from Convoy Blockades: (\d+)$/))) return out(`Convoy raids cost ${pus(m[1])}`, 'loss');
  if ((m = t.match(/^Rolling for Convoy Blockade Damage in (.+?)\.(?: Rolls: ([\d,]+))?$/))) return out(`Convoy raid in ${place(m[1])}${m[2] ? `: rolls ${dice(m[2])}` : ''}`);
  if ((m = t.match(/^Rolls: ([\d,]+)$/))) return out(`Rolls ${dice(m[1])}`);
  if ((m = t.match(/^Trigger .+?: (\w+) has (\d+) (\w+) placed in (.+)$/))) return out(`${name(m[1])} gets ${unit(unitKind(m[3]), Number(m[2]))} in ${place(m[4])}`);
  if ((m = t.match(/^Some Units in (.+) change ownership: (.+)$/))) return out(`In ${place(m[1])}, ${units(m[2])} change hands`);
  if ((m = t.match(/^(\w+) takes Political Action: Political Action \w+ To War With (\w+)$/))) return out(`${name(m[1])} declares war on ${WAR_ON[m[2]] ?? name(m[2])}`, 'cap');
  if ((m = t.match(/have just won the game, with this victory: (\w+) Win$/))) return out(`The game is won: ${m[1]} win`, 'cap');
  if ((m = t.match(/^Trigger (.+?): \w+ has their production frontier changed to: /))) return out(m[1]);
  return out(t);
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

/**
 * The places a player's landings set out for from one sea in the attack moves of its turn now: where nobody lands if
 * the sea battle there is not won. `moved`, `steps`: the record's (newRecord); `isSea(name)`: whether a place is sea.
 */
export function landingsFrom(moved, steps, player, sea, isSea) {
  const i = (steps ?? []).findLastIndex((s) => s.player === player && kindOfStep(s.step) === 'combat');
  if (i < 0) return [];
  const from = steps[i].at, to = steps[i + 1]?.at ?? Infinity;
  return [...new Set((moved ?? []).filter((m) => m.at >= from && m.at < to && m.from === sea && !isSea(m.to)).map((m) => m.to))];
}
