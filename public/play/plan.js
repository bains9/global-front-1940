// The card over the map before a battle, as in the original (public/js/game.js, renderPreview): who would face whom in
// a place the person has moved units into, in rows by the number they hit on, and the odds, as the moves so far stand.
// It serves the choice of which battle to fight next as well, where it carries the button that fights it.
// Every number is the engine's. Who faces whom is its "facing" ask, told at once; the odds are its "odds" ask, a battle
// fought 200 times over by TripleA's own calculator, which takes a moment: the card shows the units first and the odds
// when they come. It is drawn with the original's face-off (faceoff.js) and its card's styles (app.css), unchanged.
import { h, clear, plural } from '/js/ui.js';
import { battleRows } from '/js/dice.js';
import { faceRows, oddsChip } from '/js/faceoff.js';
import { cardSpot } from '/js/drag.js';
import { previewLines } from './battle.mjs';
import { blades } from './scene.js';

/**
 * @param host       the map's box: the card is put in it
 * @param board      the Board: where a zone is on screen
 * @param question   () => the question on screen, if it is one a card can be shown for (this person's attack moves, or
 *                   their choice of battle); otherwise null
 * @param places     () => the engine's names of the places a card can be opened for now
 * @param routes     (place) => [[fromZone, toZone]]: the moves made into it, in our zones, to keep the card off them
 * @param zoneOf     (place) => our zone, or null
 * @param title      (place) => the small line over the place's name ("Planned battle")
 * @param landing    (place) => units were landed there from the sea in these moves
 * @param action     (place) => { label, run } for a button on the card, or null
 * @param ask        (body) => the engine's answer to an ask about the question on screen
 * @param changed    () => something the page shows of this has changed: the engine has said more, or the card was put away
 * @returns { look(place), close(), word(place), render(), place(), at }: `at` is the place shown, or null
 */
export function createPlan({ host, board, R, POWER, UNIT, powerName, placeName, zoneOf, question, places, routes, title, landing, action = () => null, ask, changed = () => {} }) {
  const el = h('div.preview', { hidden: true });
  host.append(el);
  let open = null; // { at, lines, odds }: the place shown, and what is drawn of it (the last the engine said)
  // What the engine has said of each place for the question on screen: { lines, odds, gone }. Asked once, so that the
  // odds of a battle do not change under the person's eyes (200 battles fought again never come out quite the same).
  // A move made is a new question, and is asked afresh. `lines` and `odds` are undefined until told; `odds` null when
  // there are none to be had; `gone` when the engine finds no battle of this seat's there.
  let said = { qid: null, by: new Map() };
  let queue = Promise.resolve(); // the asks go one after another: the rules program takes them one at a time

  /** What the engine has said of a place so far, asking it if it has not been asked for this question. Null with no question. */
  function word(at) {
    const q = question();
    if (!q) return null;
    if (said.qid !== q.id) said = { qid: q.id, by: new Map() };
    let e = said.by.get(at);
    if (!e) {
      e = { lines: undefined, odds: undefined, gone: false };
      said.by.set(at, e);
      const fresh = () => said.qid === q.id && said.by.get(at) === e;
      const one = (what) => { const reply = queue.then(() => (fresh() ? ask({ id: q.id, what, at }) : null)); queue = reply.then(() => {}, () => {}); return reply; };
      one('facing').then((reply) => {
        if (!fresh() || !reply) return;
        e.lines = previewLines(reply) ?? undefined;
        if (!e.lines) { e.gone = true; e.odds = null; return changed(); }
        changed();
        one('odds').then((odds) => { if (fresh() && odds) { e.odds = odds; changed(); } }, () => { if (fresh()) { e.odds = null; changed(); } });
      }, () => { if (fresh()) { e.gone = true; e.odds = null; changed(); } }); // no battle of this seat's there, or the engine cannot say
    }
    return e;
  }

  /** Keeps the card beside its place as the map moves, off the place itself and off the routes into it. */
  function place() {
    if (el.hidden || !open) return;
    const zone = zoneOf(open.at), at = zone && board.screenPos(zone), cw = el.offsetWidth, ch = el.offsetHeight;
    if (!at || !cw) return;
    const legs = routes(open.at).map(([a, b]) => [board.screenPos(a), board.screenPos(b)]).filter(([a, b]) => a && b);
    const [x, y] = cardSpot({ at, w: board.el.clientWidth, h: board.el.clientHeight, cw, ch, legs });
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  function render() {
    // the card goes when its question is over, or its place is no longer one of the question's battles
    if (open && (!question() || !places().includes(open.at))) open = null;
    const e = open && word(open.at);
    if (e?.gone) open = null;
    // what was drawn stays up until the engine has said who faces whom now: after a move made, the old rows for a moment
    if (open && e?.lines) { open.lines = e.lines; open.odds = e.odds; }
    const o = open;
    el.hidden = !o?.lines;
    clear(el);
    if (el.hidden) return;
    const l = o.lines, ours = (x) => ({ ...x, owner: POWER[x.owner] ?? null, type: UNIT[x.type] ?? x.type });
    const me = powerName(l.attacker), them = [...new Set(l.defenders.map(powerName))].join(' & ') || 'Nobody', there = placeName(o.at);
    const count = (lines) => lines.reduce((n, x) => n + x.units.length, 0), about = (n) => (Math.round(n * 10) / 10).toLocaleString('en');
    const close = () => { open = null; render(); changed(); };
    const act = action(o.at);
    el.append(h('section.pcard', { role: 'dialog', 'aria-label': `${title(o.at)}: ${there}` },
      h('header', blades(), h('div', h('small', title(o.at)), h('h3', there)),
        h('button.btn.ghost.x', { type: 'button', 'aria-label': 'Close', on: { click: close } }, '×')),
      h('div.pvs', h('b', me), oddsChip(o.odds, me) ?? h('span.dim', 'against'), h('b', them)),
      faceRows(battleRows(l.att.map(ours), l.def.map(ours)), { R }),
      o.odds ? h('p.dim', `Fought to the end, you keep about ${about(o.odds.attackersLeft)} of your ${plural(count(l.att), 'unit')} on average, and they keep ${about(o.odds.defendersLeft)} of their ${count(l.def)}.`) : null,
      landing(o.at) ? h('p.dim', 'Ships that fire from offshore are not counted in these odds.') : null,
      act ? h('div.play-actions', h('button.btn.primary', { type: 'button', on: { click: act.run } }, act.label)) : null));
    place();
  }

  return {
    /** Opens the card for a place, if it is one of the question's battles. */
    look(at) {
      if (!question() || !places().includes(at)) return;
      if (open?.at !== at) open = { at, lines: undefined, odds: undefined };
      render();
    },
    close() { if (open) { open = null; render(); } },
    word, render, place,
    get at() { return open?.at ?? null; },
  };
}
