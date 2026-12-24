// The gate every action goes through before the rules read it: a player's browser may send anything at all.
import { fail } from './state.js';

const MOST = 500; // units in one order, more than any army on the board
const isText = (v) => typeof v === 'string';
const isIds = (v) => Array.isArray(v) && v.length <= MOST && v.every(Number.isInteger);
const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 50;

// What each field may hold. The rest (confirm, raid, manual, attack, air) are read as yes or no, whatever they hold.
const FIELDS = {
  target: isText, zone: isText, to: isText, from: isText, facility: isText, unit: isText, economy: isText, id: isText, step: isText,
  amount: Number.isFinite,
  ids: (v) => v === 'auto' || isIds(v),
  targets: (v) => isTable(v) && Object.values(v).every((x) => x === null || isTable(x)),
};

/**
 * Refuse an action the rules couldn't read: not an object, a field of the wrong kind, or a place or battle that isn't
 * in the game. Names are looked up as the game's own (Object.hasOwn), so "constructor" is as unknown as any other word.
 */
export function checkAction(s, a) {
  if (typeof a !== 'object' || a === null || !isText(a.type)) fail('That isn\'t an order.');
  for (const [k, ok] of Object.entries(FIELDS)) if (a[k] !== undefined && !ok(a[k])) fail(`That order can't be read: "${k}" is wrong.`);
  if (a.units !== undefined && !(['buy', 'place'].includes(a.type) ? isTable : isIds)(a.units)) fail('That order can\'t be read: "units" is wrong.');
  if (a.to !== undefined && !Object.hasOwn(s.zones, a.to)) fail('Unknown destination.');
  for (const k of ['zone', 'from']) if (a[k] !== undefined && !Object.hasOwn(s.zones, a[k])) fail('There is no such place.');
  if (a.id !== undefined && !Object.hasOwn(s.battles, a.id)) fail('No such battle.');
}
