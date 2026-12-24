// Bloodbath's victory points (docs/rulesets/bloodbath.md 4.19): 20 cities and 12 objectives, each held by the Axis or not.
import { sideOf, SIDES } from './powers.js';
import { getRules } from './rules.js';
import { zone, zoneName, landIds, vcCities, vcZone } from './map.js';
import { income } from './state.js';

/** Points the Axis need for each length of game the host may pick. */
export const POINTS_NEEDED = { 8: 12, 9: 13, 10: 14 };

/** The 10 oil territories. The book leaves them to its map and never lists them, so these are our choice. */
export const OIL = ['romania', 'caucasus', 'iraq', 'persia', 'saudi-arabia', 'venezuela', 'central-us', 'mexico', 'sumatra', 'british-borneo'];
export const RESOURCES = ['siberia', 'urals', 'ukraine', 'manchuria', 'caucasus'];
const WALL = ['norway', 'denmark', 'western-france', 'low-countries'];
const MED_ISLES = ['malta', 'cyprus', 'crete', 'sardinia', 'sicily'], MED_GATES = ['egypt', 'greece', 'southern-france', 'gibraltar'];
const ISLANDS = ['guam', 'wake', 'midway', 'gilberts', 'line-islands', 'johnston', 'aleutians', 'hawaii', 'british-borneo', 'philippines',
  'samoa', 'new-britain', 'solomon-islands', 'fiji'];

const axisHolds = (s) => (id) => sideOf(s.zones[id]?.owner) === 'axis';
/** An objective met by holding `need` of `zones` (all of them if not said). */
const hold = (id, name, zones, text, need = zones.length) => ({ id, name, zones, text, need, count: (s) => zones.filter(axisHolds(s)).length });

const OBJECTIVES = [
  { id: 'imperial', name: 'Imperial', need: 55, text: 'Japan\'s territory is worth 55 PUs or more', count: (s) => income(s, 'japan') },
  { id: 'reich', name: 'Reich', need: 70, text: 'Germany\'s and Italy\'s territory is worth 70 PUs or more together', count: (s) => income(s, 'germany') + income(s, 'italy') },
  hold('oil1', 'World Oil 1', OIL, 'The Axis hold 4 of the 10 oil territories', 4),
  hold('oil2', 'World Oil 2', OIL, 'The Axis hold 8 of the 10 oil territories', 8),
  {
    id: 'wall', name: 'Atlantic Wall', zones: WALL, need: 4, text: 'Five or more Axis land units in each of Norway, Denmark, Normandy and Holland',
    count: (s) => WALL.filter((id) => (s.zones[id]?.units ?? []).filter((u) => getRules(s).units[u.type].kind === 'land' && sideOf(u.owner) === 'axis').length >= 5).length,
  },
  {
    id: 'med', name: 'Mediterranean', zones: [...MED_GATES, ...MED_ISLES], need: 3,
    text: 'The Allies hold none of Malta, Cyprus, Crete, Sardinia and Sicily, and the Axis hold 3 of Egypt, Greece, Southern France and Gibraltar',
    count: (s) => MED_GATES.filter(axisHolds(s)).length, unless: (s) => MED_ISLES.some((id) => sideOf(s.zones[id]?.owner) === 'allies'),
  },
  hold('resources', 'Resources', RESOURCES, 'The Axis hold 3 of Siberia, Urals, Ukraine, Manchuria and Caucasus', 3),
  hold('south-asia', 'South Asia', ['burma', 'shan-state', 'thailand', 'malaya', 'french-indochina'], 'The Axis hold Burma, Shan State, Siam, Malaya and French Indo-China'),
  { id: 'china', name: 'China', text: 'The Axis hold every Chinese territory' }, // its land comes from the board (chinese())
  hold('horn', 'Horn of Africa', ['kenya', 'ethiopia', 'somaliland', 'italian-somaliland', 'sudan'], 'The Axis hold Kenya, Ethiopia, both Somalilands and the Sudan'),
  hold('south-africa', 'South Africa', ['south-africa', 'south-west-africa'], 'The Axis hold South Africa and South West Africa'),
  hold('islands', 'Pacific Islands', ISLANDS, 'The Axis hold 5 of the 14 Pacific islands that were first American, British or Commonwealth', 5),
];
const chinese = (o) => (o.id === 'china' ? hold(o.id, o.name, landIds().filter((id) => zone(id).china), o.text) : o);

/** Where the 20 cities are: the board's victory cities but Washington, and the two that count only here (`pointCity`). */
const cityZones = () => [...vcCities().map(vcZone).filter((id) => zone(id).capital !== 'usa'), ...landIds().filter((id) => zone(id).pointCity)];

/** Every point: { id, kind: 'city' | 'objective', name, held (by the Axis), text, count: [how many, needed], zones }. */
export function victoryPoints(s) {
  const mine = axisHolds(s);
  return [
    ...cityZones().map((id) => ({ id, kind: 'city', name: zone(id).vc ?? zone(id).pointCity, held: mine(id), text: `The Axis hold ${zoneName(id)}`, zones: [id] })),
    ...OBJECTIVES.map(chinese).map(({ id, name, text, need, zones, count, unless }) => {
      const n = count(s);
      return { id, kind: 'objective', name, text, zones, count: [n, need], held: n >= need && !unless?.(s) };
    }),
  ];
}

/** The capitals whose capture wins the game before the count, by the side that takes them. Rome is not one: its fall changes Italy's side. */
export const SUDDEN = { axis: ['usa'], allies: ['germany', 'japan'] };
export const suddenHeld = (s, side) => SUDDEN[side].map((p) => landIds().find((id) => zone(id).capital === p))
  .filter((id) => id && SIDES[side].includes(s.zones[id].owner));

/** The count for the top bar and the last round. */
export function pointsStatus(s) {
  const list = victoryPoints(s), rounds = getRules(s).gameRounds;
  return { list, held: list.filter((x) => x.held).length, total: list.length, target: POINTS_NEEDED[rounds], rounds };
}
