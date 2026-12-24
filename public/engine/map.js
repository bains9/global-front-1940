// The board graph. The host (server, client, tests) calls useMap() once with the board data;
// engine modules then query it through these helpers.
let M = null;

/** One name for a pair, whichever way round. */
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * `tags` puts extra marks on zones without changing the board data: `{ name: [zoneId, ...] }` sets `name: true` on
 * each, `{ name: { zoneId: value } }` sets that value where the zone has none of its own (data/politics.js).
 */
export function useMap({ lands, seas, adj, canals = [], tags = {} }) {
  const zones = {};
  for (const l of lands) zones[l.id] = { ...l, kind: 'land' };
  for (const s of seas) zones[s.id] = { ...s, kind: 'sea' };
  for (const [name, set] of Object.entries(tags)) {
    if (Array.isArray(set)) { for (const id of set) if (zones[id]) zones[id][name] = true; }
    else for (const [id, v] of Object.entries(set)) if (zones[id]) zones[id][name] ??= v;
  }
  const canalByPair = new Map(canals.map((c) => [pairKey(c.seas[0], c.seas[1]), c]));
  const vcs = {};
  const theatres = {};
  const capitals = {};
  for (const l of lands) {
    if (l.vc) { vcs[l.vc] = l.id; theatres[l.vc] = l.theatre ?? null; }
    if (l.capital) capitals[l.capital] = l.id;
  }
  M = { zones, adj, canals, canalByPair, vcs, theatres, capitals, landIds: lands.map((l) => l.id), seaIds: seas.map((s) => s.id) };
  return M;
}

export const mapLoaded = () => !!M;
export const zone = (id) => M.zones[id];
export const zoneIds = () => Object.keys(M.zones);
export const landIds = () => M.landIds;
export const seaIds = () => M.seaIds;
export const isSeaZone = (id) => M.zones[id]?.kind === 'sea';
export const isLandZone = (id) => M.zones[id]?.kind === 'land';
export const neighbors = (id) => M.adj[id] ?? [];
export const adjacent = (a, b) => (M.adj[a] ?? []).includes(b);
export const canalOn = (a, b) => M.canalByPair.get(pairKey(a, b)) ?? null;
export const canals = () => M.canals;
export const vcZone = (city) => M.vcs[city];
export const vcCities = () => Object.keys(M.vcs);
/** Which theatre a victory city counts in: 'europe' or 'pacific' (the `theatre` tag in the board data). */
export const vcTheatre = (city) => M.theatres[city] ?? null;
/** Which half of the standard board a space would sit on: 'europe', 'pacific', or null on a board without the tag. */
export const theatreOf = (id) => M.zones[id]?.theatre ?? null;
export const capitalZone = (power) => M.capitals[power];
export const capitalPowers = () => Object.keys(M.capitals);
export const isCoastal = (id) => isLandZone(id) && neighbors(id).some(isSeaZone);
/** A single territory with sea all round it (audit D72); two or more territories sharing an island don't count. */
export const isIsland = (id) => isLandZone(id) && !neighbors(id).some(isLandZone);
/** A place's name; open ocean goes by its number. */
export const zoneName = (id) => M.zones[id]?.name || String(id).replace(/^sz(\d+)$/, 'Sea Zone $1');
