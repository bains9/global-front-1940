// How the battle screen lays out a fight: each side's units in rows by the number they hit on, with the dice each kind
// rolled beside it (2026-12-22). Plain data, so the tests can check it.
/** Dice thrown on screen at once; more than that go straight to their places. */
export const MOST = 24;

/** A roll's dice by kind of unit and the number it needs, the best shots first. */
export function diceGroups(dice) {
  const groups = new Map();
  for (const d of dice) {
    const key = `${d.type}|${d.v}`;
    if (!groups.has(key)) groups.set(key, { type: d.type, v: d.v, dice: [] });
    groups.get(key).dice.push(d);
  }
  return [...groups.values()].sort((a, b) => b.v - a.v);
}

export const hitsOn = (v) => `hits on 1${v > 1 ? `–${v}` : ''}`;

/**
 * One side's lines: { owner, type, v, dmg, units, dice, lost, away }.
 * now: the units still fighting, [{ u, v }] (engine lineUp()). rolls: this round's rolls by this side, each die with a
 * name of its own `k`. lost: this round's losses, [{ owner, type }]. A kind of unit stays in the row it rolled in until
 * the next roll, even if what is left would now hit on another number. `perUnit(type)`: how many dice each unit rolls.
 * `away`: ships firing on the shore from their own sea zone; they are in no line of the land battle.
 */
export function sideLines({ now, rolls = [], lost = [], perUnit = () => 1 }) {
  const lines = new Map(), kind = (x) => `${x.owner ?? ''}|${x.type}`;
  const line = (owner, type, v, dmg = 0, away = false) => {
    const key = `${owner}|${type}|${v}|${dmg}|${away}`;
    if (!lines.has(key)) lines.set(key, { owner, type, v, dmg, units: [], dice: [], lost: 0, away });
    return lines.get(key);
  };
  const left = new Map(), gone = new Map(); // kind -> units not yet in a line; kind -> losses not yet told
  for (const x of now) left.set(kind(x.u), [...(left.get(kind(x.u)) ?? []), x]);
  for (const x of lost) gone.set(kind(x), (gone.get(kind(x)) ?? 0) + 1);
  for (const list of left.values()) list.sort((a, b) => b.v - a.v || (a.u.dmg || 0) - (b.u.dmg || 0));

  // AA fire is a number of shots, not one a gun: it goes to the first gun's line.
  const flak = rolls.flatMap((r) => r.dice.filter((d) => d.type === 'aa'));
  if (flak.length) {
    const guns = now.filter((x) => x.u.type === 'aa'), l = line(guns[0]?.u.owner ?? lost.find((x) => x.type === 'aa')?.owner ?? null, 'aa', 1);
    l.dice.push(...flak);
    for (const g of guns) { line(g.u.owner, 'aa', 1).units.push(g.u); left.delete(kind(g.u)); }
  }
  for (const r of rolls) {
    const away = r.label === 'Shore bombardment';
    for (const g of byKind(r.dice.filter((d) => d.type !== 'aa'))) {
      if (away) { line(g.owner, g.type, g.v, 0, true).dice.push(...g.dice); continue; }
      // who rolled these dice and is still here, the undamaged first; a die of one that isn't goes in the first of the lines
      const per = perUnit(g.type), here = (left.get(kind(g)) ?? []).splice(0, Math.ceil(g.dice.length / per)), dice = [...g.dice];
      let first = null;
      for (const { u } of here) { const l = line(g.owner, g.type, g.v, u.dmg || 0); first ??= l; l.units.push(u); l.dice.push(...dice.splice(0, per)); }
      first ??= line(g.owner, g.type, g.v);
      const dead = Math.min(Math.ceil(dice.length / per), gone.get(kind(g)) ?? 0);
      first.dice.push(...dice);
      first.lost += dead;
      gone.set(kind(g), (gone.get(kind(g)) ?? 0) - dead);
    }
  }
  for (const list of left.values()) for (const { u, v } of list) line(u.owner, u.type, v, u.dmg || 0).units.push(u); // it didn't roll
  for (const [key, n] of gone) { // sunk or shot down before it could fire
    const l = n > 0 && [...lines.values()].find((x) => `${x.owner ?? ''}|${x.type}` === key && !x.away);
    if (l) l.lost += n;
  }
  for (const l of lines.values()) l.dice = [...l.dice].sort((a, b) => (b.r <= b.v) - (a.r <= a.v) || a.r - b.r); // the hits first
  return [...lines.values()];
}

function byKind(dice) {
  const groups = new Map();
  for (const d of dice) {
    const key = `${d.owner}|${d.type}|${d.v}`;
    if (!groups.has(key)) groups.set(key, { owner: d.owner, type: d.type, v: d.v, dice: [] });
    groups.get(key).dice.push(d);
  }
  return [...groups.values()].sort((a, b) => b.v - a.v);
}

/** Both sides' lines in rows by the number needed, lowest first; what doesn't roll comes last (v: 0). */
export function battleRows(att, def) {
  const rows = new Map();
  for (const [side, lines] of [['att', att], ['def', def]]) for (const l of lines) {
    if (!rows.has(l.v)) rows.set(l.v, { v: l.v, att: [], def: [] });
    rows.get(l.v)[side].push(l);
  }
  return [...rows.values()].sort((a, b) => (a.v || 99) - (b.v || 99));
}

/** The rolls from number `from` on, in the order they are thrown: one throw for each side in turn, the attacker's and then the defender's reply. */
export function throwsFrom(rolls, from) {
  const out = [];
  rolls.forEach((r, i) => {
    if (i < from || r.round !== rolls.at(-1).round) return;
    if (out.at(-1)?.side !== r.side) out.push({ side: r.side, dice: [] });
    r.dice.forEach((d, j) => out.at(-1).dice.push({ k: `${i}:${j}`, r: d.r }));
  });
  return out.filter((t) => t.dice.length);
}

/** When winning the battle isn't the same as taking the land, how likely that is: a few words, or null. odds: battleOdds' answer; land: a land battle. */
export function takeNote(odds, land) {
  if (!odds || !land) return null;
  if (odds.take === null) return "planes can't take it";
  return odds.win - odds.take > 0.03 ? `${percent(odds.take)} to take it` : null;
}
/** How likely a chance (0 to 1) is, in a word. */
export const likely = (p) => (p >= 0.95 ? 'Near certain' : p >= 0.75 ? 'Likely' : p >= 0.55 ? 'Favoured' : p >= 0.45 ? 'Even' : p >= 0.25 ? 'Risky' : p >= 0.05 ? 'Long shot' : 'Next to none');
/** A chance as a percentage that never claims to be sure: many trials aren't all of them. */
export const percent = (p) => (p > 0.99 ? 'over 99%' : p < 0.01 ? 'under 1%' : `${Math.round(p * 100)}%`);
