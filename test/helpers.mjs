// A tiny test board so engine tests don't depend on the real map.
//
//   [N neutral]--D(fr)--C(fr,cap)--A(ger,cap)--B(ger)--E(ussr,cap)
//        \_____________________________________/ (B-N)
//   Seas: s1 touches A, C, I ; s2 touches s1, D, I ; s3 touches s2, J
import { readFileSync } from 'node:fs';
import { useMap } from '../public/engine/map.js';
import { newGame } from '../public/engine/index.js';
import { upgradeState } from '../public/engine/upgrade.js';

export const LANDS = [
  { id: 'A', name: 'Alpha', owner: 'germany', value: 5, capital: 'germany', vc: 'Berlin', factory: 'major', airbase: true, navalbase: true },
  { id: 'B', name: 'Bravo', owner: 'germany', value: 2 },
  { id: 'C', name: 'Charlie', owner: 'france', value: 3, capital: 'france', vc: 'Paris', factory: 'major' },
  { id: 'D', name: 'Delta', owner: 'france', value: 1 },
  { id: 'E', name: 'Echo', owner: 'ussr', value: 3, capital: 'ussr', vc: 'Moscow', factory: 'major' },
  { id: 'N', name: 'Neutralia', owner: null, neutral: 'strict', garrison: 2, value: 2 },
  { id: 'I', name: 'Isle', owner: 'uk', value: 4, capital: 'uk', vc: 'London', factory: 'minor', airbase: true },
  { id: 'J', name: 'Jade', owner: 'japan', value: 4, capital: 'japan', vc: 'Tokyo', factory: 'major' },
];
export const SEAS = [{ id: 's1', name: 'Sea 1' }, { id: 's2', name: 'Sea 2' }, { id: 's3', name: 'Sea 3' }];
const EDGES = [['A', 'B'], ['A', 'C'], ['B', 'E'], ['C', 'D'], ['D', 'N'], ['B', 'N'],
  ['A', 's1'], ['C', 's1'], ['I', 's1'], ['I', 's2'], ['D', 's2'], ['s1', 's2'], ['s2', 's3'], ['J', 's3']];

export function testMap() {
  const adj = {};
  for (const z of [...LANDS, ...SEAS]) adj[z.id] = [];
  for (const [a, b] of EDGES) { adj[a].push(b); adj[b].push(a); }
  useMap({ lands: LANDS, seas: SEAS, adj, canals: [] });
}

/** Dice in order: rngOf([1, 6, 3]) makes the next three rolls 1, 6, 3 (then 6s). */
export function rngOf(dice) {
  const q = [...dice];
  return () => ((q.length ? q.shift() : 6) - 1) / 6 + 0.001;
}

export function game(setup = [], opts = {}) {
  testMap();
  return newGame({ setup, ...opts });
}

export const ids = (s, zid, type, owner) => s.zones[zid].units.filter((u) => (!type || u.type === type) && (!owner || u.owner === owner)).map((u) => u.id);
export const count = (s, zid, type, owner) => ids(s, zid, type, owner).length;

const OLD = JSON.parse(readFileSync(new URL('./fixtures/old-board.json', import.meta.url), 'utf8'));
/** Put game s (from newGame) on the board as it was before 22 Dec 2026, with the forces that board started with. */
export function onOldBoard(s) {
  s.v = 1; // every save's number until 24 Dec 2026
  s.zones = {};
  s.nextId = 1;
  const add = (z, type, owner, n) => { for (let i = 0; i < n; i++) z.units.push({ id: s.nextId++, type, owner, spent: 0, dmg: 0 }); };
  for (const [id, l] of Object.entries(OLD.lands)) {
    const z = s.zones[id] = { owner: l.owner, orig: l.owner, neutral: l.owner || l.impassable ? null : l.neutral, units: [],
      factory: l.factory ? { size: l.factory, dmg: 0 } : null, airbase: l.airbase ? { dmg: 0 } : null, navalbase: l.navalbase ? { dmg: 0 } : null };
    if (!l.owner) add(z, 'infantry', 'neutral', l.garrison ?? 0);
  }
  for (let i = 1; i <= OLD.seas; i++) s.zones[`sz${i}`] = { units: [] };
  for (const [id, owner, counts] of OLD.setup) for (const [type, n] of Object.entries(counts)) add(s.zones[id], type, owner, n);
  return s;
}

/** An upgraded game, upgraded once more: the games that were running on 24 Dec 2026 had been through it and still said 1. */
export const again = (s) => upgradeState({ ...structuredClone(s), v: 1 });
