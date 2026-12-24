// Following the computers' turns. A computer plays a whole turn in a moment, and a run of them is over before anyone has seen
// where to look (2026-12-24: "I think computer just moves faster than I can see"). So the page holds each of them on the
// map for a while: first the attack as it sets out, on the map as it was, then how it ended. The game itself doesn't wait.
import { zoneName } from '../engine/map.js';

export const follow = {
  get on() { return localStorage.getItem('gf.follow') !== '0'; },
  set on(v) { localStorage.setItem('gf.follow', v ? '1' : '0'); },
};

/** The turns computers finished between two states of the game, in order: [{ turn: the engine's record of it, before, after }]. */
export function botTurns(was, now, seats) {
  if (!was?.turns && !was?.zones) return [];
  const had = new Set((was.turns ?? []).map((t) => `${t.r}:${t.p}`));
  return (now.turns ?? []).filter((t) => !had.has(`${t.r}:${t.p}`) && seats[t.p]?.bot).map((turn) => ({ turn, before: was, after: now }));
}

/** "France, Egypt and 2 more places" */
const some = (ids) => { const names = [...ids].map((id) => zoneName(id)), more = names.length - 3;
  if (more > 0) return `${names.slice(0, 3).join(', ')} and ${more} more place${more > 1 ? 's' : ''}`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''; };
const said = (ids, fought) => `${fought ? 'attacks' : 'moves into'} ${some(ids)}`;
const sum = (by) => Object.values(by).reduce((n, x) => n + x, 0);

/**
 * What the page shows of one of them: [{ stage: 'attack' | 'after', state, turn, fights, look, text, ms }]. `state` is the game to
 * draw, with the turn still that power's; `fights` the places fought over; `look` the places to have in view; `text` what it did, in a line.
 */
export function scenes({ turn: t, before, after }, order) {
  const moves = (t.moves ?? []).map((m) => ({ ...m, owner: t.p })), sent = moves.filter((m) => m.phase === 'combat'), later = moves.filter((m) => m.phase !== 'combat');
  const fights = [...new Set(t.fights.map((f) => f.zone))], took = [...new Set(t.took.map((x) => x.zone))], goals = [...new Set([...fights, ...took])];
  const placed = t.placed ?? {}, list = Object.entries(placed).flatMap(([zone, by]) => Object.entries(by).flatMap(([type, n]) => Array(n).fill({ zone, type })));
  const at = (g, phase, turnInfo) => ({ ...g, turn: order.indexOf(t.p), round: t.r, phase, winner: null, battles: {}, turnInfo: { ...g.turnInfo, ...turnInfo } });
  const ends = (ms) => ms.flatMap((m) => [m.path[0], m.path.at(-1)]), seen = (...ids) => [...new Set(ids.flat())];
  const out = [];
  if (goals.length) {
    out.push({ stage: 'attack', turn: t, fights, look: seen(goals, ends(sent.filter((m) => goals.includes(m.path.at(-1))))), text: said(fights.length ? fights : took, fights.length > 0),
      ms: 2600 + 500 * Math.min(5, goals.length), state: at(before, 'combat', { moves: sent, placed: [] }) });
  }
  const gained = t.took.filter((x) => x.to === t.p).map((x) => x.zone), n = list.length, dead = Object.entries(t.lost).filter(([p]) => p !== t.p).reduce((a, [, by]) => a + sum(by), 0), own = sum(t.lost[t.p] ?? {});
  const told = [goals.length ? (gained.length ? `takes ${some(gained)}` : took.length ? `gains ${some(took)} for its side` : 'holds no new land') : 'attacks nothing',
    dead && `destroys ${dead} unit${dead > 1 ? 's' : ''}`, own && `loses ${own}`, n && `places ${n} new unit${n > 1 ? 's' : ''}`].filter(Boolean);
  const look = seen(goals, Object.keys(placed));
  out.push({ stage: 'after', turn: t, fights, look: look.length ? look : seen(ends(later)), text: told.join(', '),
    ms: 2400 + (goals.length ? 900 * Math.min(5, told.length) : 0), state: at(after, 'place', { moves: later, placed: list }) });
  return out;
}

/**
 * A scene whose fights don't fit in one view of the map becomes several, one for each area. `at(id)` is where a place lies on the
 * map, `w` and `h` the most of the map that can be in view, `W` the map's whole width: it goes round. A scene keeps the fights of
 * its area and the other places (where units set out, what was built) only as far as they fit in beside them.
 */
export function split(scene, at, w, h, W, words = said) {
  const goals = [...new Set([...scene.fights, ...scene.turn.took.map((x) => x.zone)])], left = goals.length ? [...goals] : [...scene.look], areas = [];
  const near = ([x], [x0]) => (x < x0 - W / 2 ? x + W : x > x0 + W / 2 ? x - W : x);
  const fits = (ids) => { const ps = ids.map(at), xs = ps.map((q) => near(q, ps[0])), ys = ps.map((q) => q[1]); return Math.max(...xs) - Math.min(...xs) <= w && Math.max(...ys) - Math.min(...ys) <= h; };
  const grow = (ids, more) => { for (const id of more) if (!ids.includes(id) && fits([...ids, id])) ids.push(id); return ids; };
  while (left.length) {
    const area = grow([left[0]], left);
    areas.push(area);
    for (const id of area) left.splice(left.indexOf(id), 1);
  }
  if (!goals.length) return [{ ...scene, look: areas.sort((a, b) => b.length - a.length)[0] ?? [] }];
  return areas.map((area, i) => {
    const fights = scene.fights.filter((id) => area.includes(id));
    if (areas.length === 1) return { ...scene, look: grow(area, scene.look) };
    return { ...scene, fights, look: grow(area, scene.look.filter((id) => !goals.includes(id))), text: scene.stage === 'attack' ? words(fights.length ? fights : area, fights.length > 0) : scene.text,
      ms: scene.stage === 'attack' ? 2600 + 500 * Math.min(5, area.length) : i ? 3000 : scene.ms };
  });
}
