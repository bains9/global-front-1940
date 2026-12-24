// Every zone the rules name in code is on the board (code review, 2026-12-22). A misspelt one, or one a redrawn map no
// longer has, would never be held by anybody, and the objective that asks for it would quietly never pay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LANDS, SEAS, ADJ, CANALS, TAGS } from '../public/engine/board.js';
import { useMap, zoneIds } from '../public/engine/map.js';
import { ORDER, SIDES } from '../public/engine/powers.js';
import { RULESETS, makeRules } from '../public/engine/rules.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });
const dir = new URL('../public/engine/', import.meta.url);
const words = (file) => {
  const code = readFileSync(new URL(file, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/import .*?;/g, '');
  return new Set([...code.matchAll(/(?<![\\\w])'([a-z][a-z0-9]*(?:-[a-z0-9]+)*)'/g)].map((m) => m[1]));
};
const units = Object.keys(RULESETS).flatMap((id) => Object.keys(makeRules(id, {}).units));

test('the objectives and victory points name only zones on the board', () => {
  const known = new Set([...zoneIds(), ...ORDER, ...Object.keys(SIDES), ...units]);
  // the rest of what these two files put in quotes: names of objectives, kinds and economies
  for (const w of ['europe', 'pacific', 'land', 'city', 'objective', 'us-entry', 'calcutta', 'berlin', 'function',
    'imperial', 'reich', 'oil1', 'oil2', 'wall', 'med', 'resources', 'south-asia', 'horn', 'islands']) known.add(w);
  for (const file of ['bonuses.js', 'points.js']) assert.deepEqual([...words(file)].filter((w) => !known.has(w)), [], file);
});

test('so does the rest of the engine, wherever it names a sea zone', () => {
  const zones = new Set(zoneIds());
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) assert.deepEqual([...words(file)].filter((w) => /^sz\d+$/.test(w) && !zones.has(w)), [], file);
});
