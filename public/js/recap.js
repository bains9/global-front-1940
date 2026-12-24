// "Since your last turn": what the others did while this player waited, from the record the engine keeps of each finished turn (report.js).
import { sideOf } from '../engine/powers.js';
import { getRules } from '../engine/rules.js';
import { zoneName } from '../engine/map.js';
import { powerName, powerCode } from '../engine/state.js';
import { h, emblem } from './ui.js';

/** What units { kind: n } cost to buy. */
const worth = (g, units) => Object.entries(units).reduce((n, [type, c]) => n + c * (getRules(g).units[type]?.cost ?? 0), 0);
/** The losses of every power `ours` says yes to, added up. */
function losses(turn, ours) {
  const out = {};
  for (const [p, units] of Object.entries(turn.lost)) if (ours(p)) for (const [type, n] of Object.entries(units)) out[type] = (out[type] ?? 0) + n;
  return out;
}

const RESULTS = { attacker: 'Won in', defender: 'Beaten in', retreat: 'Retreated from' };

/**
 * One turn as rows: { label, zones | powers | units, … }, only those with something in them. `now`: zone -> who has it by the
 * end of the recap; `gone` names the zones that the other side has won back by then.
 */
export function rowsOf(g, t, now = new Map(t.took.map((x) => [x.zone, x.to]))) {
  const rows = [], took = (label, list) => {
    for (const to of new Set(list.map((x) => x.to))) {
      const zones = list.filter((x) => x.to === to).map((x) => x.zone), gone = zones.filter((id) => sideOf(now.get(id)) !== sideOf(to));
      rows.push({ label, zones, ...(to !== t.p && { to }), ...(gone.length && { gone }) });
    }
  };
  if (t.war) rows.push({ label: 'War on', powers: t.war });
  took('Took', t.took.filter((x) => x.to === t.p));
  took('Freed', t.took.filter((x) => x.to !== t.p && x.from));
  took('Joined', t.took.filter((x) => x.to !== t.p && !x.from));
  // a fight that ended with the land taken is told by the land
  const fights = t.fights.filter((f) => f.kind !== 'raid' && !t.took.some((x) => x.zone === f.zone));
  for (const label of [...Object.values(RESULTS), 'Undecided in']) {
    const zones = fights.filter((f) => (RESULTS[f.result] ?? 'Undecided in') === label).map((f) => f.zone);
    if (zones.length) rows.push({ label, zones });
  }
  const raids = t.fights.filter((f) => f.kind === 'raid');
  if (raids.length) rows.push({ label: 'Bombed', zones: raids.map((f) => f.zone), damage: Object.fromEntries(raids.map((f) => [f.zone, f.damage])) });
  for (const [label, units] of [['Lost', losses(t, (p) => p === t.p)], ['Destroyed', losses(t, (p) => sideOf(p) !== sideOf(t.p))]]) {
    if (Object.keys(units).length) rows.push({ label, units, pus: worth(g, units) });
  }
  return rows;
}

/** The records of the turns finished since the player of `mine` last played; for someone only watching, all that are kept. */
export const sinceLast = (g, mine) => (g.turns ?? []).slice((g.turns ?? []).findLastIndex((t) => mine.includes(t.p)) + 1);

/**
 * What happened since the player of `mine` last played; for someone only watching, the last round. Null when nobody has
 * played since.
 *   turns    each turn in order, { p, r, rows }
 *   quiet    the powers whose turns had nothing worth a row
 *   you      what it cost and brought this player: { land, gained, units, pus }; null for someone watching
 *   partial  the record starts later than it should: the game was saved before turns were kept
 *   opening  it goes back to the start of the war: the player has not had a turn yet
 */
export function recap(g, mine) {
  const kept = g.turns ?? [], last = kept.findLastIndex((t) => mine.includes(t.p)), since = sinceLast(g, mine);
  if (!since.length) return null;
  const now = new Map(since.flatMap((t) => t.took).map((x) => [x.zone, x.to]));
  const turns = since.map((t) => ({ p: t.p, r: t.r, rows: rowsOf(g, t, now) }));
  const played = (g.round - 1) * g.order.length + g.turn, partial = last < 0 && kept.length < Math.min(g.order.length, played);
  return { turns, quiet: turns.filter((t) => !t.rows.length).map((t) => t.p), you: mine.length ? yours(g, since, mine) : null, partial, opening: last < 0 && played <= g.order.length };
}

/** A place that was lost and won back while they waited is neither: only where it began and ended counts. */
function yours(g, since, mine) {
  const held = new Map(); // zone -> who had it first and who has it now
  for (const { zone, from, to } of since.flatMap((t) => t.took)) held.set(zone, { from: held.has(zone) ? held.get(zone).from : from, to });
  const zones = (test) => [...held].filter(([, x]) => test(x)).map(([zone]) => zone);
  const units = {};
  for (const t of since) for (const [type, n] of Object.entries(losses(t, (p) => mine.includes(p)))) units[type] = (units[type] ?? 0) + n;
  return {
    land: zones(({ from, to }) => mine.includes(from) && sideOf(to) !== sideOf(from)),
    gained: zones(({ from, to }) => !mine.includes(from) && mine.includes(to)),
    units, pus: worth(g, units),
  };
}

/** What to call it: a player's own gap between turns, or the round for someone watching. */
export const recapTitle = (r) => (r.opening ? 'The war so far' : r.you ? 'Since your last turn' : 'The last round');

/** "7 Infantry, 1 Fighter, 3 Submarines", in the order they are bought in; a number stays on the line of what it counts. */
export function unitsText(g, units) {
  const kinds = getRules(g).units, name = (type, n) => (n === 1 || /(Infantry|Artillery|Inf\.)$/.test(kinds[type].name) ? kinds[type].name : `${kinds[type].name}s`);
  return Object.keys(kinds).filter((type) => units[type]).map((type) => `${units[type]}\u00a0${name(type, units[type])}`).join(', ');
}

const andList = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** How a turn's rows are put on the page; places can be clicked (`goTo`) and light up on the map while pointed at (`point`). */
export function tellers(g, { goTo, point }) {
  const pn = (p) => powerName(p, g), cost = (units, pus) => `${unitsText(g, units)} (${pus}\u00a0PUs)`;
  const place = (id, note, more) => h('span.stop', h('button.place', { type: 'button', on: {
    click: () => goTo(id), pointerenter: () => point(id), pointerleave: () => point(null), focus: () => point(id), blur: () => point(null) } }, zoneName(id)), note, more ? ',' : null);
  const places = (ids, note = () => null) => ids.flatMap((id, i) => [place(id, note(id), i < ids.length - 1), ' ']);
  const row = (label, ...what) => [h('dt', label), h('dd', ...what)];
  const told = (x) => {
    if (x.powers) return row(x.label, andList(x.powers.map(pn)));
    if (x.units) return row(x.label, cost(x.units, x.pus));
    const damage = (id) => (x.damage[id] ? ` (${x.damage[id]} damage)` : ' (no damage)'), gone = (id) => (x.gone?.includes(id) ? h('span.gone', ' (lost again)') : null);
    return row(x.label, places(x.zones, x.damage ? damage : gone), x.to ? `${x.label === 'Freed' ? 'for' : 'to'} ${pn(x.to)}` : null);
  };
  return { place, places, row, told };
}

/**
 * The recap as a card over the map. `goTo(zone)` shows a place that was clicked, `point(zone)` lights it up on the map
 * while it is pointed at (null puts it out), `close()` puts the card away.
 */
export function recapCard(r, g, { goTo, point, close }) {
  const { places, row, told } = tellers(g, { goTo, point });
  const pn = (p) => powerName(p, g), cost = (units, pus) => `${unitsText(g, units)} (${pus}\u00a0PUs)`;
  const you = r.you && [
    r.you.land.length ? row('Lost', places(r.you.land)) : null,
    r.you.gained.length ? row('Gained', places(r.you.gained)) : null,
    Object.keys(r.you.units).length ? row('Units lost', cost(r.you.units, r.you.pus)) : null,
  ].filter(Boolean);
  return h('section.recap-card', { role: 'region', 'aria-label': recapTitle(r) },
    h('header', h('h3', recapTitle(r)), h('button.btn.ghost.x', { type: 'button', 'aria-label': 'Close', on: { click: close } }, '×')),
    h('div.recap-body',
      you ? h('div.recap-you', h('b', 'You'), you.length ? h('dl', you) : h('p', 'You lost no land and no units.')) : null,
      r.turns.filter((t) => t.rows.length).map((t) => h('div.recap-turn', h('div.who', emblem(t.p, 'em', powerCode(t.p, g)), h('b', pn(t.p))), h('dl', t.rows.map(told)))),
      r.quiet.length ? h('p', `${andList(r.quiet.map(pn))} attacked nothing${r.quiet.length === r.turns.length ? ', and nothing changed hands' : ''}.`) : null,
      r.partial ? h('p', 'Earlier turns were played before the game kept a recap. They are in the log.') : null));
}
