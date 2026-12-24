// What a finished turn came to, kept in the game for the recap (public/js/recap.js): the log says it in words, this says it in facts.

/**
 * The turn power p is ending, before its battles and turnInfo are cleared:
 *   took    [{ zone, from, to }]  land that changed hands; `from` null for a neutral
 *   fights  [{ zone, kind, result, damage }]  kind land, sea or raid; damage for a raid
 *   lost    { power: { type: n } }  every unit gone, whosever it was
 *   war     the powers it declared war on
 *   moves   [{ phase, path, units, raid }]  the routes it moved by, for the map to show again (public/js/follow.js)
 *   placed  { zone: { type: n } }  what it built, and where
 */
export function turnReport(s, p) {
  const { took = [], lost = {}, warDeclared = [], moves = [], placed = [] } = s.turnInfo, built = {};
  for (const { zone, type } of placed) (built[zone] ??= {})[type] = (built[zone][type] ?? 0) + 1;
  const fights = Object.values(s.battles ?? {}).map((b) => ({ zone: b.zone, kind: b.kind, result: b.result, ...(b.kind === 'raid' && { damage: b.damage ?? 0 }) }));
  return { p, r: s.round, took, fights, lost, ...(warDeclared.length && { war: warDeclared }), moves: moves.map(({ owner, ...m }) => m), placed: built };
}
