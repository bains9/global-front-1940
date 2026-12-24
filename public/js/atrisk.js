// The units a player is about to lose, or has left behind, told as soon as it is so (2026-12-24: "add a warning when
// units are left on the transport"; "Make lost units for landing etc ...very apparent"). The rules themselves are the engine's:
// combatFaults is what stops combat move from ending, crashCheck what loses planes as non-combat and placement end.
import { activePower, countTypes, crashCheck, defenders, getRules, movesLeft, powerName } from '../engine/index.js';
import { isLandZone, zoneName } from '../engine/map.js';
import { combatFaults } from '../engine/combatmove.js';
import { deckZones, landingInReach } from '../engine/move.js';
import { trial, typeWord } from './drag.js';

const WORST = ['lost', 'risk', 'todo'];
const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');
/** "2 infantry and 1 tank" */
const named = (g, units) => and(Object.entries(countTypes(units)).map(([type, n]) => `${n} ${typeWord(g, type, n)}`));

/**
 * The units of power p that are, as its phase stands: 'lost' (gone, or stopping the phase, unless something is done), at
 * 'risk' (planes still in the air as non-combat goes on), or a thing still 'todo' (loaded, and to be landed this turn).
 * [{ kind: 'aboard' | 'plane' | 'deck', level, zone, units, who, title, advice, text }], the worst first. `text` says it all in
 * one go; the panel puts `title` over a row for each place and its `advice` under them.
 */
export function atRisk(g, p = activePower(g)) {
  const out = [], one = (units, a, b) => (units.length === 1 ? a : b);
  const put = (kind, level, zone, units, title, said, advice) => {
    if (units.length) out.push({ kind, level, zone, units, who: named(g, units), title, advice, text: `${named(g, units)} ${said} ${advice}`.trim() });
  };
  if (g.phase === 'combat') {
    for (const { kind, zone, units } of combatFaults(g, p)) {
      const at = zoneName(zone);
      if (kind === 'aboard') { // audit D36
        const men = units.filter((u) => u.on), ships = g.zones[zone].units.filter((u) => u.type === 'transport' && u.owner === p);
        const shores = [...new Set(men.map((u) => ships.find((t) => t.id === u.on)?.unloadTo ?? null))], they = one(men, 'it', 'them');
        if (ships.some((t) => t.unloadTo)) {
          put(kind, 'lost', zone, men, 'Left on the transport', `${one(men, 'is', 'are')} still on the transport in ${at}.`,
            `Land ${they} ${shores.length === 1 && shores[0] ? `in ${zoneName(shores[0])} too` : 'on enemy territory too'}, or undo. You can't go to battle with ${they} aboard.`);
        } else put(kind, 'todo', zone, men, 'Still to land', `on the transport in ${at} must land on enemy territory this turn.`, '');
      } else if (kind === 'nowhere') { // audit D32
        put('plane', 'lost', zone, units, 'Nowhere to land', `in ${at} can't reach anywhere to land.`, 'You can\'t go to battle like that: undo the move, or that of the carrier you counted on.');
      }
    }
  }
  if (g.phase === 'noncombat') {
    const lost = crashCheck(g, p, false), decks = lost.length ? deckZones(g, p) : null;
    for (const zone of new Set(lost.map((x) => x.zone))) {
      const units = lost.filter((x) => x.zone === zone).map((x) => g.zones[zone].units.find((u) => u.id === x.id)), at = zoneName(zone);
      const can = units.filter((u) => landingInReach(g, p, u, zone, movesLeft(g, u, zone), decks));
      put('plane', 'lost', zone, units.filter((u) => !can.includes(u)), 'About to be lost', `in ${at} can't reach anywhere to land.`, 'No landing is in reach: lost when this phase ends.');
      put('plane', 'risk', zone, can, 'Planes still to land', `in ${at} still ${one(can, 'needs', 'need')} somewhere to land.`, 'A plane that hasn\'t landed when this phase ends is lost.');
    }
  }
  if (g.phase === 'place') {
    const lost = crashCheck(g, p, false, true); // planes that flew out to meet a carrier still to be placed (audit D69)
    for (const zone of new Set(lost.map((x) => x.zone))) {
      const units = lost.filter((x) => x.zone === zone);
      put('deck', 'lost', zone, units, 'Waiting for a carrier', `in ${zoneName(zone)} ${one(units, 'waits', 'wait')} for a new carrier.`, 'Lost unless you place a new carrier there.');
    }
  }
  return out.sort((a, b) => WORST.indexOf(a.level) - WORST.indexOf(b.level));
}

/** What the map shows of it: { zone: { level, label, types: { type: n } } }. A thing still to do is no reason to mark anything. */
export function riskMarks(list) {
  const out = {};
  for (const r of list) { // the worst first, so a place wears the mark of its worst
    if (r.level === 'todo') continue;
    const n = r.units.length, label = r.kind === 'aboard' ? `${n} left aboard` : r.kind === 'deck' ? `${n} need${n === 1 ? 's' : ''} a carrier` : r.level === 'lost' ? `${n} will be lost` : `${n} must land`;
    const z = out[r.zone] ??= { level: r.level, label, types: {} };
    for (const [type, m] of Object.entries(countTypes(r.units))) z.types[type] = (z.types[type] ?? 0) + m;
  }
  return out;
}

/** Of what is lost now, what wasn't a moment ago: each is told aloud once. `before` null: the page was just opened, and shows it anyway. */
export function fresh(before, now) {
  const key = (r) => r.units.map((u) => `${r.kind}:${r.zone}:${u.id}`), had = new Set((before ?? []).filter((r) => r.level === 'lost').flatMap(key));
  return before ? now.filter((r) => r.level === 'lost' && key(r).some((k) => !had.has(k))) : [];
}

/** Who a landing by these rows would leave on the transport though they must land this turn too, in words; '' when nobody. */
export function leftBehind(g, p, to, rows, raid = false) {
  const units = rows.flatMap((r) => r.units.slice(0, r.n)), R = getRules(g);
  if (g.phase !== 'combat' || !isLandZone(to) || !units.some((u) => R.units[u.type].kind === 'land')) return '';
  try {
    const left = atRisk(trial(g, units, to, raid), p).filter((r) => r.kind === 'aboard' && r.level === 'lost').flatMap((r) => r.units);
    return left.length ? `${named(g, left)} ${left.length === 1 ? 'stays' : 'stay'} on the transport, and must land this turn too before you can go to battle.` : '';
  } catch { return ''; } // these can't land there: the panel says why
}

const DOWN = / (ran out of fuel and was|has nowhere to land and is) lost near .*$/;
/** The planes the log says came down with nowhere to land since the game stood at number `seq`, a line for each power. */
export function lostPlanes(g, seq) {
  const by = new Map();
  for (const l of g.log ?? []) {
    if (l.seq < seq || !DOWN.test(l.msg)) continue;
    const name = l.msg.replace(DOWN, '').slice(powerName(l.p, g).length + 1), of = by.get(l.p) ?? by.set(l.p, new Map()).get(l.p);
    of.set(name, (of.get(name) ?? 0) + 1);
  }
  return [...by].map(([p, of]) => `${powerName(p, g)} lost ${and([...of].map(([name, n]) => `${n} ${name}${n > 1 ? 's' : ''}`))}: nowhere to land.`);
}

/** The land units that went down with their transports in battle b at sea, in words; '' when none did. */
export function drowned(g, b) {
  const R = getRules(g), men = b.kind === 'sea' ? (b.lost ?? []).filter((x) => R.units[x.type].kind === 'land') : [];
  return men.length ? `${named(g, men)} went down with the ${b.lost.filter((x) => x.type === 'transport').length > 1 ? 'transports' : 'transport'}.` : '';
}

/** Where nobody lands because sea battle b, now over, wasn't won: the territories, by id. */
export function landingsOff(g, b) {
  if (b.kind !== 'sea' || b.status !== 'done' || (b.result !== 'retreat' && !defenders(g, b).some((u) => u.type !== 'transport'))) return [];
  return Object.values(g.battles).filter((x) => x.deps?.includes(b.zone)).map((x) => x.zone);
}
