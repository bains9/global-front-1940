// A battle on the TripleA engine, read for the battle screen (2026-12-29): the engine's events for one battle
// (see "Battles, blow by blow" in the web host's notes) turned into what the original's face-off draws: each side's
// units in rows by the number they hit on, each throw's dice beside the units that threw them (faceoff.js), and the
// throws in the order they are thrown on screen (dice3d.js). Nothing is decided here and no die is made: the lines and
// the numbers are the engine's, the faces are the record's. Plain data, so the tests can check it.
//
// The engine says what a die needed and what it showed, not which unit threw it. It rolls for a side's units strongest
// first and counts the hits together, so a die is laid beside the first line of that side that hits on its number and
// still has a die to throw: the submarines' strike beside the submarines, the planes' fire beside the planes.
//
// A bombing raid (2026-12-31) is read as one round too: the guns' fire is the defender's throw, and the bombs are the
// attacker's, told once. It has no lines to face: raidView says what its own screen shows. The air battle the engine
// holds before a raid is a battle like any other, on the numbers planes hit on in the air.

/** What kind of unit a line is, where that says which dice are its own. The engine's names. */
const KIND = { aaGun: 'aa', submarine: 'sub', fighter: 'air', tactical_bomber: 'air', bomber: 'air' };

/** What kind of fire a throw was, from the step it is shown at (TripleA's words). */
const kindOfFire = (step = '') => (/naval bombardment/i.test(step) ? 'bombard' : /first strike/i.test(step) ? 'first' : /air vs non subs/i.test(step) ? 'air' : /\bAA\b/.test(step) ? 'aa' : 'main');

const sides = (lines) => ({ att: (lines?.attacking ?? []).map((l) => ({ ...l })), def: (lines?.defending ?? []).map((l) => ({ ...l })) });
const sideOf = (b, owner) => (owner === b.attacker ? 'att' : 'def');

/** The battles of a list of events, in the order they began. */
export function battlesIn(events) {
  return [...new Set((events ?? []).filter((e) => e.what === 'start').map((e) => e.battle))];
}

/**
 * One battle, from the events: { id, at, type, attacker, defender, fromTheSea, offshore, rounds, now, end, retreat }.
 * A round: { lines: { att, def } as it began, throws: [{ side, by, kind, step, hits, dice: [{ k, r, v, hit }] }],
 * lost and hurt: { att, def }, each [{ id, owner, type }] }. `now`: the lines as the engine last told them.
 * `end`, `retreat`: the engine's own line, or null. `fled`: the attacker called the whole attack off. Null when the
 * events hold no such battle.
 *
 * A raid also has `targets`: what stands there to be bombed, [{ id, type, owner, damage, most }] (null from an engine
 * that does not say); `damage`: what the raid did, [{ id, type, owner, by, now, most }], told at its end (null before,
 * and from such an engine); `cost`: the damage as its bombing told it. Its bombs are a throw of the attacker's, kind
 * 'bombs': each die { k, r: the face thrown, plus: what the rules add to it, by: the kind of plane that dropped it or
 * null, ignored }.
 */
export function battleOf(events, id) {
  let b = null, round = null, cur = null, again = false;
  const open = () => {
    if (!round) { round = { lines: { att: cur.att.map((l) => ({ ...l })), def: cur.def.map((l) => ({ ...l })) }, throws: [], lost: { att: [], def: [] }, hurt: { att: [], def: [] } }; b.rounds.push(round); }
    return round;
  };
  for (const e of events ?? []) {
    if (e.battle !== id) continue;
    if (e.what === 'start') {
      // shown again when a game is carried on inside a battle: the same battle, and the steps told with it are no new round
      if (b) again = true;
      else b = { id, at: e.at, type: e.type, attacker: e.attacker, defender: e.defender, fromTheSea: !!e.fromTheSea, offshore: (e.lines?.offshore ?? []).map((l) => ({ ...l })), rounds: [], now: null, end: null, retreat: null, fled: false,
        targets: e.targets ? e.targets.map((t) => ({ ...t })) : null, damage: null, cost: 0, drowned: [] };
      cur = sides(e.lines);
    } else if (!b) continue;
    else if (e.what === 'lines') cur = sides(e);
    else if (e.what === 'steps') { if (again) again = false; else if (round?.throws.length) round = null; }
    else if (e.what === 'dice') {
      const r = open(), i = b.rounds.length - 1, j = r.throws.length;
      r.throws.push({ side: sideOf(b, e.by), by: e.by, kind: kindOfFire(e.step), step: e.step ?? '', hits: e.hits ?? 0,
        dice: (e.rolls ?? []).map((d, n) => ({ k: `${i}:${j}:${n}`, r: d.value, v: d.hitAt, hit: !!d.hit })) });
    } else if (e.what === 'losses') {
      const r = open();
      for (const u of e.damaged ?? []) r.hurt[sideOf(b, u.owner)].push({ id: u.id, owner: u.owner, type: u.type });
      for (const u of e.killed ?? []) r.lost[sideOf(b, u.owner)].push({ id: u.id, owner: u.owner, type: u.type });
      if (e.cargo?.length) b.drowned.push({ ships: (e.killed ?? []).map((u) => u.type), units: e.cargo.map((u) => u.type) });
    } else if (e.what === 'dead' && e.units?.length) {
      // transports caught with no warship are told as dead alone, with no die thrown; whoever was told as killed is told here again
      const had = new Set(b.rounds.flatMap((r) => [...r.lost.att, ...r.lost.def]).map((u) => u.id)), fresh = e.units.filter((u) => !had.has(u.id));
      if (fresh.length) {
        const r = b.rounds.at(-1) ?? open();
        for (const u of fresh) r.lost[sideOf(b, u.owner)].push({ id: u.id, owner: u.owner, type: u.type });
        if (e.cargo?.length) b.drowned.push({ ships: fresh.map((u) => u.type), units: e.cargo.map((u) => u.type) });
      }
    } else if (e.what === 'bombing') {
      // told once for each thing hit, with all the raid's dice each time: the dice are taken from the first
      b.cost += e.cost ?? 0;
      const r = open(), i = b.rounds.length - 1, j = r.throws.length;
      if (!r.throws.some((t) => t.kind === 'bombs')) r.throws.push({ side: 'att', by: b.attacker, kind: 'bombs', step: '', hits: 0,
        // the engine tells a bomb's die as the damage it counts for; where the rules add to a bomber's die it says how much, and the face is the rest
        dice: (e.rolls ?? []).map((d, n) => ({ k: `${i}:${j}:${n}`, r: d.value - (d.plus ?? 0), v: 0, hit: false, by: d.by ?? null, plus: d.plus ?? 0, ignored: !!d.ignored })) });
    } else if (e.what === 'end') { b.end = e.text ?? ''; if (e.damage) b.damage = e.damage.map((t) => ({ ...t })); }
    else if (e.what === 'retreat') { b.retreat = e.text ?? ''; if (b.end !== null && e.by === b.attacker) b.fled = true; } // told after the end: the whole attack left
  }
  if (b) b.now = cur;
  return b;
}

/** How many hits a side threw in a round: the record's own count. */
export function hitsOf(b, i, side) {
  return (b.rounds[i]?.throws ?? []).filter((t) => t.side === side).reduce((n, t) => n + t.hits, 0);
}

/**
 * Round `i` of a battle as the face-off's lines: { att, def }, each [{ owner, type, v, dmg, units, dice, lost, away }]
 * (what dice.js's battleRows and faceoff.js's faceRows take). `units`: those still standing after the round's losses;
 * `lost`: how many of the line fell in it; `dice`: [{ k, r }], the hits first; `away`: ships firing from the sea.
 * A unit stays in the line it threw in for the whole round. With no such round: the lines as they stand, no dice.
 * `early`: the round's dice are still in the air, so a ship hit in this very round is not shown damaged yet (the
 * fallen are held back by the face-off itself, which is given the dice still due).
 */
export function battleLines(b, i, { early = false } = {}) {
  const round = b.rounds[i] ?? null, from = round?.lines ?? b.now, out = {};
  // ships that took a hit and still float, up to and with this round
  const hurt = new Map();
  for (const r of b.rounds.slice(0, round ? i + (early ? 0 : 1) : b.rounds.length)) for (const side of ['att', 'def']) {
    for (const u of r.hurt[side]) hurt.set(u.id, `${side}|${u.owner}|${u.type}`);
    for (const u of r.lost[side]) hurt.delete(u.id);
  }
  const hurtOf = (key) => [...hurt.values()].filter((k) => k === key).length;
  for (const side of ['att', 'def']) {
    const lines = from[side].map((l) => ({ owner: l.owner, type: l.type, v: l.hitAt, n: l.n, per: l.rolls ?? 1, dice: [], lost: 0, away: false }));
    if (side === 'att' && (i === 0 || !b.rounds.length)) for (const l of b.offshore) lines.push({ owner: l.owner, type: l.type, v: l.hitAt, n: l.n, per: l.rolls ?? 1, dice: [], lost: 0, away: true });
    for (const t of round?.throws ?? []) {
      if (t.side !== side) continue;
      const want = { first: 'sub', air: 'air' }[t.kind] ?? null;
      for (const d of t.dice) {
        const fits = (l) => l.v === d.v && l.dice.length < l.n * l.per;
        let l;
        if (t.kind === 'bombard') l = lines.find((x) => x.away && fits(x)) ?? lines.find((x) => x.away && x.v === d.v);
        else if (t.kind === 'aa') {
          // a gun's fire is a number of shots, not one a gun: all of it lies beside the first gun, which fights on no number of its own
          l = lines.find((x) => !x.away && KIND[x.type] === 'aa' && (x.v === d.v || !x.dice.length));
          if (l) l.v = d.v;
        } else l = (want && lines.find((x) => !x.away && KIND[x.type] === want && fits(x))) ?? lines.find((x) => !x.away && fits(x)) ?? lines.find((x) => !x.away && x.v === d.v);
        if (!l) lines.push(l = { owner: t.by, type: null, v: d.v, n: 0, per: 1, dice: [], lost: 0, away: false }); // never left out
        l.dice.push({ k: d.k, r: d.r });
      }
    }
    // the fallen: from the weakest line of their kind first, as the lines the engine tells next bear out
    for (const u of round?.lost[side] ?? []) {
      const mine = lines.filter((l) => !l.away && l.owner === u.owner && l.type === u.type && l.n - l.lost > 0).sort((a, c) => a.v - c.v);
      if (mine.length) mine[0].lost++;
      else lines.push({ owner: u.owner, type: u.type, v: 0, n: 1, per: 1, dice: [], lost: 1, away: false });
    }
    out[side] = [];
    const left = new Map(); // damaged units of a kind not yet given a line
    for (const l of lines) {
      const hitsFirst = (dice) => [...dice].sort((a, c) => (c.r <= l.v) - (a.r <= l.v) || a.r - c.r);
      const standing = l.n - l.lost, key = `${side}|${l.owner}|${l.type}`;
      if (!left.has(key)) left.set(key, hurtOf(key));
      const dmg = l.away ? 0 : Math.min(standing, left.get(key));
      left.set(key, left.get(key) - dmg);
      const make = (n, d, dice, lost) => ({ owner: l.owner, type: l.type, v: l.v, dmg: d, units: Array.from({ length: n }, () => ({ owner: l.owner, type: l.type })), dice: hitsFirst(dice), lost, away: l.away });
      if (!dmg || dmg === standing) out[side].push(make(standing, dmg ? 1 : 0, l.dice, l.lost));
      else { // some of the line are damaged: they get a line of their own, with the dice they threw
        const theirs = l.dice.slice(Math.max(0, l.dice.length - dmg * l.per));
        out[side].push(make(standing - dmg, 0, l.dice.slice(0, l.dice.length - theirs.length), l.lost), make(dmg, 1, theirs, 0));
      }
    }
  }
  return out;
}

/**
 * The throws from `from` on ({ round, throw }, counted as the rounds hold them), as they are thrown on screen: one
 * throw for each side in turn within a round, [{ round, side, dice: [{ k, r }], to }]. `to`: where the screen has shown
 * up to once that throw has landed, to ask from next time.
 */
export function throwQueue(b, from = { round: 0, throw: 0 }) {
  const out = [];
  b.rounds.forEach((round, i) => round.throws.forEach((t, j) => {
    if (i < from.round || (i === from.round && j < from.throw)) return;
    if (out.at(-1)?.round !== i || out.at(-1).side !== t.side) out.push({ round: i, side: t.side, dice: [], to: null });
    out.at(-1).dice.push(...t.dice.map((d) => ({ k: d.k, r: d.r })));
    out.at(-1).to = { round: i, throw: j + 1 };
  }));
  return out.filter((t) => t.dice.length);
}

/**
 * How a battle ended: 'attacker' (won), 'defender' (held), 'retreat' (the attacker called it off), 'stalemate', or
 * null while it is on. The engine tells who won in a line of its own ("Germans win"); a retreat it tells after the
 * end. Submarines that dive, or planes that leave, are told before it, and call nothing off.
 */
export function verdictOf(b) {
  if (b.end === null) return null;
  // an air battle is fought for a round and decides nothing by itself: 'air', unless no attacker is left flying
  if (IN_THE_AIR.has(b.type)) return (b.now?.att ?? []).some((l) => l.n > 0) ? 'air' : 'defender';
  if (b.fled) return 'retreat';
  const won = b.end.match(/^(.+) win\s*$/)?.[1];
  return won === b.attacker ? 'attacker' : won ? 'defender' : 'stalemate';
}

/** The kinds of battle fought in the air alone: before a battle, and before a raid. The engine's names. */
const IN_THE_AIR = new Set(['air', 'raidAir']);

/** What screen a battle gets: 'face' for units against units (in the air too), 'raid' for a bombing raid, null for none. */
export function screenOf(b) {
  return !b ? null : b.type === 'raid' ? 'raid' : b.type === 'normal' || IN_THE_AIR.has(b.type) ? 'face' : null;
}

/**
 * A bombing raid as its screen shows it, from battleOf: { planes: [{ owner, type, n, lost }], those that came and how
 * many the guns shot down; guns: { by, at: the number they hit on, hits, dice: [{ k, r, hit }] } or null where no gun
 * fired; bombs: [{ type, plus, dice: [{ k, r, ignored }] }], by the kind of plane that dropped them (`type` null where
 * the record names none), `plus` what the rules add to each of its dice; hit: [{ owner, type, by, now, most }], each thing damaged; there: the same for everything that
 * stands there to be bombed, `by` 0 and `now` as it stood until the raid's end is told ([] from an engine that names
 * no targets); total: all the damage; left: the planes still flying; over }. Nothing is reckoned here but sums of
 * what the engine told.
 */
export function raidView(b) {
  const round = b.rounds[0] ?? null, throws = round?.throws ?? [];
  const planes = [];
  for (const l of round?.lines.att ?? b.now?.att ?? []) {
    const p = planes.find((x) => x.owner === l.owner && x.type === l.type);
    if (p) p.n += l.n; else planes.push({ owner: l.owner, type: l.type, n: l.n, lost: 0 });
  }
  for (const r of b.rounds) for (const u of r.lost.att) { const p = planes.find((x) => x.owner === u.owner && x.type === u.type); if (p) p.lost++; }
  const aa = throws.filter((t) => t.kind !== 'bombs');
  const guns = aa.length ? { by: aa[0].by, at: aa[0].dice[0]?.v ?? 1, hits: aa.reduce((n, t) => n + t.hits, 0), dice: aa.flatMap((t) => t.dice.map((d) => ({ k: d.k, r: d.r, hit: d.hit }))) } : null;
  const bombs = [];
  for (const d of throws.find((t) => t.kind === 'bombs')?.dice ?? []) {
    let g = bombs.find((x) => x.type === d.by);
    if (!g) bombs.push(g = { type: d.by, plus: d.plus, dice: [] });
    g.dice.push({ k: d.k, r: d.r, ignored: d.ignored });
  }
  const hit = (b.damage ?? []).map((t) => ({ owner: t.owner, type: t.type, by: t.by, now: t.now, most: t.most }));
  const there = (b.targets ?? []).map((t) => { const d = (b.damage ?? []).find((x) => x.id === t.id); return { owner: t.owner, type: t.type, by: d?.by ?? 0, now: d?.now ?? t.damage, most: d?.most ?? t.most }; });
  return { planes, guns, bombs, hit, there, total: b.damage ? hit.reduce((n, t) => n + t.by, 0) : b.cost, left: planes.reduce((n, p) => n + p.n - p.lost, 0), over: b.end !== null };
}

/** What each side has lost up to and with round `i`: { att: { owner: { type: n } }, def: … }. */
export function lostIn(b, i) {
  const out = { att: {}, def: {} };
  for (const r of b.rounds.slice(0, i + 1)) for (const side of ['att', 'def']) for (const u of r.lost[side]) (out[side][u.owner] ??= {})[u.type] = (out[side][u.owner][u.type] ?? 0) + 1;
  return out;
}

const SHIPS = new Set(['transport', 'submarine', 'destroyer', 'cruiser', 'carrier', 'battleship']), FLYING = new Set(['fighter', 'tactical_bomber', 'bomber']);
/**
 * What went down with the ships it was on, in words, over all of a battle's rounds: [] or one line (the original's
 * `drowned`). The engine tells it apart from the losses: it fought in no line. `unit(kind, n)`: "2 Tanks".
 */
export function drownedWords(b, unit) {
  const by = {};
  for (const d of b.drowned ?? []) for (const type of d.units) by[type] = (by[type] ?? 0) + 1;
  const said = Object.entries(by).map(([type, n]) => unit(type, n));
  if (!said.length) return [];
  const planes = Object.keys(by).some((type) => FLYING.has(type)), ships = b.drowned.flatMap((d) => d.ships).filter((type) => (planes ? SHIPS.has(type) : type === 'transport')).length;
  return [`${said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said[0]} went down with the ${planes ? 'ship' : 'transport'}${ships > 1 ? 's' : ''}.`];
}

/** Where a battle's throws end, as throwQueue counts them: { round, throw }. */
export function endOf(b) {
  return b.rounds.length ? { round: b.rounds.length - 1, throw: b.rounds.at(-1).throws.length } : { round: 0, throw: 0 };
}

/**
 * Losses chosen by kind ({ type: n }) spread over that kind's lines ([{ type, v, n }]), the weakest line first: how
 * many fall from each line, in the lines' order. Which of a kind falls is the same to the engine; the screen shows it
 * on the line a player would choose.
 */
export function spread(lines, counts) {
  const out = lines.map(() => 0), left = { ...counts };
  for (const i of lines.map((_, j) => j).sort((a, c) => lines[a].v - lines[c].v || a - c)) {
    const take = Math.min(lines[i].n, left[lines[i].type] ?? 0);
    out[i] = take;
    if (take) left[lines[i].type] -= take;
  }
  return out;
}

/**
 * Which kept battle each battle of a playback's scenes is: for every scene ({ player, battles: [places] }, oldest
 * first) a list of { place, id }, `id` null where the game no longer keeps that battle's events. A battle is known by
 * where it was fought and who attacked. The record goes back further than the kept events do, so the scenes are
 * matched from the newest back: the newest scene takes the newest battle at its place.
 */
export function battlesOfScenes(scenes, events) {
  const starts = new Map(); // "place|attacker" -> ids, oldest first
  for (const e of events ?? []) {
    if (e.what !== 'start') continue;
    const key = `${e.at}|${e.attacker}`, ids = starts.get(key) ?? [];
    if (!ids.includes(e.battle)) starts.set(key, [...ids, e.battle]);
  }
  const out = scenes.map(() => []);
  for (let i = scenes.length - 1; i >= 0; i--) {
    const taken = [];
    for (const place of [...(scenes[i].battles ?? [])].reverse()) taken.unshift({ place, id: starts.get(`${place}|${scenes[i].player}`)?.pop() ?? null });
    out[i] = taken;
  }
  return out;
}

/**
 * A battle not yet fought, from the engine's "facing" ask ({ at, attacker, defenders, lines: { attacking, defending } },
 * the lines as a battle's own record tells them): { at, attacker, defenders, att, def }, the two sides in the face-off's
 * shape, with no dice thrown and nobody fallen. Null when there is nothing to show: no reply, or a side with nobody in it.
 */
export function previewLines(facing) {
  const line = (l) => ({ owner: l.owner, type: l.type, v: l.hitAt, dmg: 0, units: Array.from({ length: l.n }, () => ({ owner: l.owner, type: l.type })), dice: [], lost: 0, away: false });
  const side = (lines) => (lines ?? []).filter((l) => l.n > 0).map(line);
  const att = side(facing?.lines?.attacking), def = side(facing?.lines?.defending);
  if (!att.length || !def.length) return null;
  return { at: facing.at, attacker: facing.attacker, defenders: [...(facing.defenders ?? [])], att, def };
}
