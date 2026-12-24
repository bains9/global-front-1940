// Unit roster. att/def are the die value that hits (roll <= value on a d6).
export const UNITS = {
  infantry:   { name: 'Infantry',          cost: 3,  att: 1, def: 2, move: 1, kind: 'land' },
  artillery:  { name: 'Artillery',         cost: 4,  att: 2, def: 2, move: 1, kind: 'land' },
  mech:       { name: 'Mechanized Inf.',   cost: 4,  att: 1, def: 2, move: 2, kind: 'land' },
  tank:       { name: 'Tank',              cost: 6,  att: 3, def: 3, move: 2, kind: 'land', blitz: true },
  aa:         { name: 'AA Gun',            cost: 5,  att: 0, def: 0, move: 1, kind: 'land' },
  fighter:    { name: 'Fighter',           cost: 10, att: 3, def: 4, move: 4, kind: 'air' },
  tactical:   { name: 'Tactical Bomber',   cost: 11, att: 3, def: 3, move: 4, kind: 'air' },
  bomber:     { name: 'Strategic Bomber',  cost: 12, att: 4, def: 1, move: 6, kind: 'air' },
  battleship: { name: 'Battleship',        cost: 20, att: 4, def: 4, move: 2, kind: 'sea', hits: 2 },
  carrier:    { name: 'Aircraft Carrier',  cost: 16, att: 0, def: 2, move: 2, kind: 'sea', hits: 2, air: 2 },
  cruiser:    { name: 'Cruiser',           cost: 12, att: 3, def: 3, move: 2, kind: 'sea' },
  destroyer:  { name: 'Destroyer',         cost: 8,  att: 2, def: 2, move: 2, kind: 'sea' },
  submarine:  { name: 'Submarine',         cost: 6,  att: 2, def: 1, move: 2, kind: 'sea' },
  transport:  { name: 'Transport',         cost: 7,  att: 0, def: 0, move: 2, kind: 'sea' },
};

// Units only some rulesets field (a ruleset lists them in its own `units`).
export const EXTRA_UNITS = {
  cavalry:    { name: 'Cavalry',           cost: 4,  att: 2, def: 1, move: 2, kind: 'land', blitz: true },
};
const ANY = { ...UNITS, ...EXTRA_UNITS };

export const TYPES = Object.keys(UNITS);
export const LAND_TYPES = TYPES.filter((t) => UNITS[t].kind === 'land');
export const AIR_TYPES = TYPES.filter((t) => UNITS[t].kind === 'air');
export const SEA_TYPES = TYPES.filter((t) => UNITS[t].kind === 'sea');

export const isLand = (type) => ANY[type]?.kind === 'land';
export const isAir = (type) => ANY[type]?.kind === 'air';
export const isSea = (type) => ANY[type]?.kind === 'sea';
// Warships that block enemy sea movement and stop transports unloading.
export const isSurfaceWarship = (type) => ['battleship', 'carrier', 'cruiser', 'destroyer'].includes(type);
export const canBombard = (type) => type === 'battleship' || type === 'cruiser';
export const carrierAir = (type) => type === 'fighter' || type === 'tactical';

// Facilities bought in the purchase phase and placed like units.
export const FACILITIES = {
  minor:     { name: 'Minor Factory',  cost: 12, output: 3,  maxDmg: 6 },
  major:     { name: 'Major Factory',  cost: 30, output: 10, maxDmg: 20 },
  upgrade:   { name: 'Factory Upgrade', cost: 20 },
  airbase:   { name: 'Air Base',       cost: 15, maxDmg: 6 },
  navalbase: { name: 'Naval Base',     cost: 15, maxDmg: 6 },
};

// Land units a transport can carry: 2 infantry, or 1 infantry + 1 other land unit, or 1 other land unit.
export function transportFits(cargoTypes) {
  if (cargoTypes.length > 2) return false;
  const nonInf = cargoTypes.filter((t) => t !== 'infantry').length;
  return nonInf <= 1;
}
