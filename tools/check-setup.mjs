// Checks public/engine/data/setup.js against the map:  node tools/check-setup.mjs
// Every zone exists; land units stand on land their side owns; ships are at sea; aircraft are on their
// side's land, or at sea within that power's carrier capacity (2 each); no zone starts with Axis and
// Allied units together; each power's totals match the real setup.
import { LANDS, SEAS } from '../public/engine/data/territories.js';
import { ADJ } from '../public/engine/data/adjacency.js';
import { SETUP } from '../public/engine/data/setup.js';
import { UNITS } from '../public/engine/units.js';
import { POWERS } from '../public/engine/powers.js';

// Unit totals of the real Global 1940 2nd Edition setup (docs/rulesets/setup-comparison.md). One difference:
const EXPECT = {
  germany: { infantry: 36, artillery: 8, mech: 4, tank: 9, aa: 6, fighter: 5, tactical: 5, bomber: 2, battleship: 1, cruiser: 1, submarine: 5, transport: 1 },
  ussr: { infantry: 45, artillery: 3, mech: 2, tank: 2, aa: 6, fighter: 2, tactical: 1, cruiser: 1, submarine: 2 },
  japan: { infantry: 37, artillery: 8, mech: 1, tank: 1, aa: 5, fighter: 11, tactical: 8, bomber: 2, battleship: 2, carrier: 3, cruiser: 2, destroyer: 4, submarine: 2, transport: 3 },
  usa: { infantry: 8, artillery: 2, mech: 4, tank: 1, aa: 4, fighter: 6, tactical: 1, bomber: 1, battleship: 1, carrier: 1, cruiser: 3, destroyer: 3, submarine: 2, transport: 3 },
  china: { infantry: 17, fighter: 1 },
  uk: { infantry: 27, artillery: 5, mech: 2, tank: 3, aa: 9, fighter: 7, tactical: 2, bomber: 1, battleship: 3, carrier: 1, cruiser: 5, destroyer: 6, transport: 4 },
  italy: { infantry: 17, artillery: 5, mech: 1, tank: 3, aa: 4, fighter: 2, bomber: 1, battleship: 1, cruiser: 2, destroyer: 2, submarine: 1, transport: 3 },
  anzac: { infantry: 8, artillery: 1, aa: 2, fighter: 3, cruiser: 1, destroyer: 1, transport: 1 },
  france: { infantry: 15, artillery: 3, tank: 1, aa: 1, fighter: 2, cruiser: 2, destroyer: 2 },
};

const errors = [];
const fail = (m) => errors.push(m);
const land = new Map(LANDS.map((l) => [l.id, l]));
const seas = new Set(SEAS.map((s) => s.id));
const totals = {};
const sides = new Map(); // zone → Set of sides present
const seen = new Set();

for (const [zone, power, counts] of SETUP) {
  const where = `${zone} (${power})`;
  if (!POWERS[power]) { fail(`${where}: unknown power`); continue; }
  if (!land.has(zone) && !seas.has(zone)) { fail(`${where}: no such zone`); continue; }
  if (!ADJ[zone]) fail(`${where}: zone missing from ADJ`);
  if (seen.has(`${zone}|${power}`)) fail(`${where}: listed twice`);
  seen.add(`${zone}|${power}`);
  if (!sides.has(zone)) sides.set(zone, new Set());
  sides.get(zone).add(POWERS[power].side);
  const atSea = seas.has(zone);
  let air = 0, decks = 0;
  for (const [type, n] of Object.entries(counts)) {
    const u = UNITS[type];
    if (!u) { fail(`${where}: unknown unit ${type}`); continue; }
    if (!Number.isInteger(n) || n < 1) fail(`${where}: bad count ${type}=${n}`);
    totals[power] ??= {};
    totals[power][type] = (totals[power][type] || 0) + n;
    if (u.kind === 'sea' && !atSea) fail(`${where}: ${type} on land`);
    if (u.kind === 'land' && atSea) fail(`${where}: ${type} at sea`);
    if (u.kind === 'air') air += n;
    if (u.air) decks += u.air * n;
  }
  const owner = land.get(zone)?.owner;
  if (!atSea && POWERS[owner]?.side !== POWERS[power].side) fail(`${where}: land owned by ${owner ?? 'nobody'}`);
  if (atSea && air > decks) fail(`${where}: ${air} aircraft but room for ${decks} on carriers`);
}
for (const [zone, s] of sides) if (s.size > 1) fail(`${zone}: Axis and Allied units start together`);
for (const [power, want] of Object.entries(EXPECT)) {
  const got = totals[power] || {};
  for (const type of new Set([...Object.keys(want), ...Object.keys(got)])) {
    if ((got[type] || 0) !== (want[type] || 0)) fail(`${power}: ${type} ${got[type] || 0}, want ${want[type] || 0}`);
  }
}

for (const [power, t] of Object.entries(totals)) {
  console.log(power.padEnd(8), Object.entries(t).map(([k, v]) => `${k} ${v}`).join(', '));
}
for (const e of errors) console.log('FAIL', e);
if (errors.length) { console.log(`\n${errors.length} setup check(s) failed`); process.exit(1); }
console.log(`\nsetup OK: ${SETUP.length} rows`);
