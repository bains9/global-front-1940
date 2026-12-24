// The battle face-off (2026-12-22): the attacker's units on the left, the defender's on the right, in rows by the
// number they hit on, and each side's dice beside the units that rolled them. Used by the battle scene and, before
// the attack, by the card over the map.
import { h, s, unitIcon, plural } from './ui.js';
import { POWERS } from '../engine/powers.js';
import { PIPS } from './dice3d.js';
import { likely, percent, takeNote } from './dice.js';

/** One flat die showing `n`. cls: 'att' (red), 'def' (white) or 'need' (the number a row hits on). */
export const die = (n, cls, props = {}) => h(`span.die.${cls}`, props,
  s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, (PIPS[n] ?? []).map(([cx, cy]) => s('circle', { cx, cy, r: 2.5 }))));

/** A rolled die: an empty place while it is still in the air (`due`), then a hit or a miss. */
export function rolled(d, v, side, due) {
  if (due?.has(d.k)) return h('span.die.slot', { 'data-k': d.k });
  return die(d.r, `${side}.${d.r <= v ? 'hit' : 'miss'}`, { 'data-k': d.k });
}

/** The rows. extra(line): something to add under an attacker's name, such as a stepper to pick losses. aboard(line): how many units its ships carry. due: names of the dice not yet landed. */
export function faceRows(rows, { R, due = null, extra = null, aboard = null } = {}) {
  const tell = (l) => { // in words, for a screen reader
    const hits = l.dice.filter((d) => d.r <= l.v).length;
    return l.dice.length && !l.dice.some((d) => due?.has(d.k)) ? `rolled ${l.dice.map((d) => d.r).join(', ')}: ${plural(hits, 'hit')}` : null;
  };
  const line = (l, side) => {
    const n = l.units.length + (due ? l.lost : 0); // losses show once the dice have landed
    const type = R.units[l.type], cargo = n ? aboard?.(l) : 0;
    return h(`div.fline${n || l.away ? '' : '.out'}`, { style: `--pc:${POWERS[l.owner]?.color ?? '#b9ad8f'}` },
      unitIcon(l.type, POWERS[l.owner] ? l.owner : null, 'big'),
      h('div.fname', l.away ? null : h('b.num', `×${n}`), h('span', type?.name ?? l.type),
        l.dmg ? h('small.dmg', 'Damaged') : null, l.away ? h('small', 'offshore') : null, cargo ? h('small.cargo', `${cargo} aboard`) : null,
        l.lost && !due ? h('small.dmg', `${l.lost} lost`) : null, extra?.(l, side)),
      l.dice.length ? h('div.dice', { role: 'img', 'aria-label': tell(l) ?? 'dice in the air' }, l.dice.map((d) => rolled(d, l.v, side, due))) : null);
  };
  return h('div.frows', rows.map((r) => h('div.frow',
    h('div.fside.att', r.att.map((l) => line(l, 'att'))),
    h('div.fneed', r.v ? [die(r.v, 'need'), h('small', r.v > 1 ? `${r.v} or less` : '1 only')] : h('small', 'no roll')),
    h('div.fside.def', r.def.map((l) => line(l, 'def'))))));
}

/** The odds in a few words: the attacker's chance to win if they fight to the end. `odds` undefined: still being worked out.
    land: a land battle, so say too when taking the territory is less likely than winning. */
export function oddsChip(odds, who, land = false) {
  if (odds === null) return null;
  if (!odds) return h('div.odds.wait', { 'aria-live': 'polite' }, h('b', '…'), h('small', 'odds'));
  const tone = odds.win >= 0.55 ? 'good' : odds.win >= 0.45 ? 'even' : 'bad';
  return h(`div.odds.${tone}`, { title: `${who} won ${percent(odds.win)} of ${odds.runs} trial battles fought to the end, each side choosing its losses the way the game suggests.` },
    h('b', percent(odds.win)), h('span', likely(odds.win)), h('small', `${who} to win`), takeNote(odds, land) ? h('small', takeNote(odds, land)) : null);
}
