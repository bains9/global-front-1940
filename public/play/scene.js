// The battle scene on the play page (2026-12-29): a battle full-size over the map, as on the original's page
// (public/js/game.js, battleScene). The attacker on the left and the defender on the right, in rows by the number they
// hit on; each throw is thrown on screen, the attacker's red and the defender's white, and then lined up beside the
// units that threw it. It draws with the original's own pieces (faceoff.js, dice.js, dice3d.js, the scene's styles in
// app.css) and decides nothing: the lines, the numbers and the faces are the engine's (battle.mjs reads them), and a
// question is the engine's question, answered through the page as before. The dice act out what is already decided.
//
// A bombing raid has a screen of its own (2026-12-31), laid out as the original's: the planes, the dice in the middle
// (the guns' fire in white, then the bombs in the attacker's red), and what stands there to be bombed with the damage
// done to each thing. The air battle the engine holds before a raid is a face-off like any other.
import { h, s, clear, stepper, unitIcon, emblem, plural, ask } from '/js/ui.js';
import { POWERS } from '/engine/powers.js';
import { battleRows, MOST, hitsOn } from '/js/dice.js';
import { faceRows, rolled } from '/js/faceoff.js';
import { dice3d, throwDice, skipThrow, warm } from '/js/dice3d.js';
import { battleOf, battlesIn, battleLines, throwQueue, hitsOf, verdictOf, lostIn, endOf, spread, screenOf, raidView } from './battle.mjs';

/** The battle mark: crossed blades on a dark disc, as on the map. */
/** How long a battle that is over stays on screen once its attacker's turn has passed. */
const READ_MS = 5000;
export const blades = () => h('div.badge', s('svg', { viewBox: '-14 -14 28 28', 'aria-hidden': 'true' }, s('circle', { r: 13 }),
  s('path', { d: 'M-7.2 -7.2 L7 7 M1.8 5.8 L5.8 1.8 M7.2 -7.2 L-7 7 M-5.8 1.8 L-1.8 5.8' })));

/**
 * @param host      where the board is: the scene shares the map's place on the page
 * @param R         our rules, for a unit's name
 * @param POWER, UNIT  the engine's players and unit types as ours (translate.mjs)
 * @param powerName, placeName  what to call an engine's player and territory
 * @param isSea     (territory) => whether it is a sea zone
 * @param holds     (territory, player) => whether that player now holds it
 * @param mine      (player) => whether this person plays it
 * @param turn      () => the player whose turn it is
 * @param events    () => the battle events the page holds
 * @param question  () => the question open for this person, or null
 * @param busy      () => what is being sent just now, in words, or null
 * @param act       (answer, saying) => sends an answer
 * @param losing    () => the page's choice of losses: { killed: { type: n }, hit: [ids] }
 * @param logic     { lossesChoice, lossesAnswerOf, lossesFit, retreatChoices } (logic.mjs)
 * @param thing     (type) => { icon, name } for something a raid bombs (a factory, a base), or null
 * @param failed    (battle) => what else its end means, in words: cargo gone down with its ships, landings that do not happen
 * @param redraw    () => draws the page again
 */
export function createScene({ host, R, POWER, UNIT, powerName, placeName, isSea, holds, mine, turn, events, question, busy, act, losing, logic, thing = () => null, failed = () => [], redraw }) {
  const box = host.appendChild(h('div.scene', { hidden: true }));
  let watch = null;           // the battle on screen: { id, round: the round shown, shown: { round, throw } thrown up to, roll: the throw in the air, rested: when all of it had been shown, to its end (0: not yet) }
  let queue = [];             // battles with something new to show, in the order they are shown
  const seen = new Map();     // how far each battle has been thrown on this page: id -> { round, throw }
  const closed = new Set();   // battles the person sent back to the map: they open again only when asked for
  let picks = null;           // losses being chosen on the lines: { id: the question's, n: [how many from each line of the person's side] }
  let drawnFor = null;        // the battle the card was last drawn for: its entrance plays once

  const all = () => events() ?? [];
  const of = (id) => battleOf(all(), id);
  /** A battle the scene can show: units against units as a face-off, a bombing raid on its own screen. */
  const shows = (b) => !!screenOf(b);
  /** One whose questions the scene asks on its lines: a face-off. A raid's are answered in the panel. */
  const faces = (b) => screenOf(b) === 'face';
  /** Whether this person has units in a battle: attacking, or attacked. */
  const inIt = (b) => !!b && (mine(b.attacker) || [...b.rounds.flatMap((r) => r.lines.def), ...(b.now?.def ?? [])].some((l) => mine(l.owner)));
  /** The battle this person's open question is about, if it is one the scene can show. */
  function asked() {
    const q = question();
    return q && (q.kind === 'losses' || q.kind === 'retreat') && q.battle && faces(of(q.battle)) ? q.battle : null;
  }

  /** Which battle the scene is on: the one being shown stays until it is done with; then the next that has news; then the one that asks. */
  function settle() {
    if (watch?.roll) return; // dice in the air: it rolls on, and settles when they have landed
    const mineNow = asked();
    if (watch && !of(watch.id)) watch = null;
    // a battle shown to its end goes from the screen when its attacker's turn is over: the map is the next player's.
    // Not at once: how it ended stays up long enough to read.
    if (watch?.rested && !watch.asked && turn() && turn() !== of(watch.id).attacker && watch.id !== mineNow) {
      const left = READ_MS - (Date.now() - watch.rested);
      if (left <= 0) watch = null; else if (!watch.leaving) { const w = watch; w.leaving = setTimeout(() => { w.leaving = null; if (watch === w) { settle(); redraw(); } }, left + 20); }
    }
    if (!watch) {
      const next = queue.shift() ?? (mineNow && !closed.has(mineNow) ? mineNow : null);
      if (next) { watch = { id: next, round: 0, shown: seen.get(next) ?? { round: 0, throw: 0 }, roll: null, rested: 0 }; closed.delete(next); }
    } else queue = queue.filter((id) => id !== watch.id);
    if (watch) rollOn();
  }

  /**
   * The page has taken events in. `fresh`: the new ones. `first`: the page has only just opened its game, so nothing
   * is news: every battle counts as seen, and only one that asks this person something is put on screen, standing still.
   */
  function news(fresh, first) {
    if (first) {
      queue = []; watch = null; closed.clear(); seen.clear();
      for (const id of battlesIn(all())) seen.set(id, endOf(of(id)));
    } else {
      for (const id of new Set(fresh.filter((e) => e.what === 'dice' || e.what === 'bombing' || e.what === 'end').map((e) => e.battle))) {
        const b = of(id);
        if (!shows(b) || closed.has(id) || watch?.id === id || queue.includes(id)) continue;
        if (!b.rounds.length) { seen.set(id, endOf(b)); continue; } // over without a die thrown: nothing to watch
        // battles one is in, attacking or attacked, are each shown; of anybody else's, the newest is followed
        queue = inIt(b) ? [...queue, id] : [...queue.filter((x) => inIt(of(x))), id];
      }
      // The battle on screen had been shown to its end before this news came: the person has gone on, and it makes
      // way. One that ends in this very news is thrown and stays with how it ended, until the person moves on.
      if (watch && watch.rested && !watch.asked && queue.length) { clearTimeout(watch.leaving); watch = null; }
    }
    settle();
  }

  /**
   * Throws what the scene has not thrown yet, a side at a time: the attacker's, lined up beside its units, then the
   * defender's reply, round after round. The battle is already decided; until the last die lies still the scene only
   * holds back saying so, and asks nothing.
   */
  async function rollOn() {
    const w = watch, b = of(w.id), list = throwQueue(b, w.shown);
    const last = Math.max(0, b.rounds.length - 1);
    // nothing to throw, or no dice thrown on this device: it is simply shown as it stands
    if (!list.length || !dice3d.on || document.hidden) { w.round = last; seen.set(w.id, w.shown = endOf(b)); w.rested = verdictOf(b) === null ? 0 : w.rested || Date.now(); return; }
    w.rested = 0;
    skipThrow();
    const roll = w.roll = { due: new Set(list.flatMap((t) => t.dice.map((d) => d.k))), side: list[0].side, skip: false };
    const on = () => watch === w && w.roll === roll, wait = (ms) => new Promise((r) => setTimeout(r, roll.skip ? 0 : ms));
    try {
      for (const [i, t] of list.entries()) {
        roll.side = t.side; w.round = t.round;
        draw();
        await wait(i ? 300 : 40); // a moment to read the first side's hits
        const field = on() && !roll.skip && box.querySelector('.field');
        const spots = field ? await throwDice(field.getBoundingClientRect(), t.side, t.dice.slice(0, MOST).map((d) => Math.min(6, d.r))) : null;
        if (!on()) return;
        for (const d of t.dice) roll.due.delete(d.k);
        seen.set(w.id, w.shown = t.to);
        draw();
        if (!roll.skip) await lineUp(t.dice, spots);
        if (!on()) return;
        if (list[i + 1] && list[i + 1].round !== t.round) await wait(1100); // the round's losses, before the next begins
        if (!on()) return;
      }
    } finally {
      if (on()) {
        w.roll = null; w.round = Math.max(0, of(w.id).rounds.length - 1);
        // one's own battle stays, with how it ended, until the person moves on; anybody else's makes way for a newer one
        if (queue.length && !inIt(of(w.id))) watch = null;
        settle(); redraw();
      }
    }
  }
  /** Slides the dice that just landed from where they lie to their places in the rows. Without `spots` they drop in where they belong. */
  async function lineUp(dice, spots) {
    const moves = dice.map((d, i) => {
      const el = box.querySelector(`.die[data-k="${d.k}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect(), at = spots?.[i], to = getComputedStyle(el).opacity;
      const start = at ? { transform: `translate(${at.x - r.left - r.width / 2}px, ${at.y - r.top - r.height / 2}px) rotate(${at.turn}deg) scale(${at.size / r.width})`, opacity: 1 }
        : { transform: 'translateY(-14px) scale(1.5)', opacity: 0 };
      return el.animate([start, { transform: 'none', opacity: 1, offset: 0.8 }, { transform: 'none', opacity: to }], { duration: at ? 520 : 320, delay: Math.min(i * 14, 240), easing: 'cubic-bezier(0.3, 0, 0.1, 1)', fill: 'backwards' }).finished.catch(() => {});
    });
    await Promise.race([Promise.all(moves), new Promise((r) => setTimeout(r, 1400))]);
  }

  /** Back to the map. A battle that still asks something is answered in the panel, which can open it again. */
  function close() {
    if (!watch) return;
    closed.add(watch.id);
    if (watch.roll) { seen.set(watch.id, endOf(of(watch.id))); skipThrow(); }
    watch = null;
    settle(); redraw();
  }
  /**
   * Opens a battle the person asked for: the one their question is about, or one out of the record. `again`: from
   * its first throw, every die thrown once more. It stays until the person sends it back to the map.
   */
  function open(id, again = false) {
    if (!shows(of(id))) return;
    closed.delete(id);
    if (again) { if (watch?.id === id) { if (watch.roll) skipThrow(); watch = null; } seen.set(id, { round: 0, throw: 0 }); }
    if (watch && watch.id !== id) { if (watch.roll) skipThrow(); clearTimeout(watch.leaving); watch = null; }
    queue = [id, ...queue.filter((x) => x !== id)];
    settle();
    if (watch?.id === id) watch.asked = true;
    redraw();
  }

  // ---------------------------------------------------------------- the card
  function card(b) {
    const w = watch, i = Math.min(w.round, Math.max(0, b.rounds.length - 1)), round = b.rounds[i] ?? null;
    const q = question(), mineQ = q && !w.roll && asked() === b.id && endOf(b).round === i ? q : null; // asked only once its dice have landed, and of the round that asks
    const saying = busy(), verdict = w.roll ? null : verdictOf(b), over = verdict !== null;
    const due = w.roll && round?.throws.some((t) => t.dice.some((d) => w.roll.due.has(d.k))) ? w.roll.due : null;
    const ours = (l) => ({ ...l, owner: POWER[l.owner] ?? null, type: UNIT[l.type] ?? l.type, theirs: l });
    const lines = battleLines(b, i, { early: !!due }), att = lines.att.map(ours), def = lines.def.map(ours);
    const sea = isSea(b.at), air = b.type === 'air' || b.type === 'raidAir', kind = air ? 'Air battle' : sea ? 'Sea battle' : 'Land battle';
    const defOwners = [...new Set([...b.rounds.flatMap((r) => r.lines.def), ...(b.now?.def ?? [])].map((l) => POWER[l.owner] ?? null))];
    const defName = defOwners.filter((p) => POWERS[p]).map((p) => POWERS[p].name).join(' & ') || powerName(b.defender);

    // ---- losses, chosen on the lines
    const loss = mineQ?.kind === 'losses' ? lossesOn(mineQ, b, lines) : null;

    const total = (who) => (!round || due || !round.throws.some((t) => t.side === who) ? null : h('div.fhits', h('b', plural(hitsOf(b, i, who), 'hit'))));
    const head = (who, ps, title) => h(`header.fhead.${who}`, { style: `--pc:${POWERS[ps[0]]?.color ?? '#b9ad8f'}` },
      h('div.ems', ps.filter((p) => POWERS[p]).map((p) => emblem(p))), h('div', h('h3', title), h('small', who === 'att' ? 'Attacking' : 'Defending')), total(who));
    const earlier = Array.from({ length: i }, (_, n) => h('li', `Round ${n + 1}: ${powerName(b.attacker)} ${plural(hitsOf(b, n, 'att'), 'hit')}, defence ${plural(hitsOf(b, n, 'def'), 'hit')}`));

    let status;
    if (w.roll) status = h('p.dim', { 'aria-live': 'polite' }, w.roll.side === 'att' ? `${powerName(b.attacker)} rolls…` : 'The defence rolls back…');
    else if (saying) status = h('p.play-busy', saying);
    else if (over) {
      // said from where this person stands: their own attack, an attack on them, or somebody else's battle
      const attacking = mine(b.attacker), attacked = !attacking && inIt(b), took = !sea && !air && holds(b.at, b.attacker), there = placeName(b.at), who = powerName(b.attacker);
      const text = air ? {
        // fought for a round, and nothing is won by it: the planes still flying go on to what they came for
        air: b.type === 'raidAir' ? 'The air battle is over. The bombers go on to their target.' : 'The air battle is over.',
        defender: attacking ? 'Defeat: no plane gets through' : attacked ? 'Victory: no plane gets through' : 'No plane gets through' }[verdict] : {
        attacker: attacked ? (took ? `Defeat: ${there} is lost` : 'Defeat') : attacking ? (took ? `Victory: ${there} is taken` : 'Victory') : took ? `${who} takes ${there}` : `${who} wins`,
        defender: attacking ? 'Defeat: the defenders hold' : attacked ? `Victory: ${there} holds` : 'The defenders hold',
        retreat: 'The attack is called off', stalemate: 'Stalemate: neither side can hurt the other' }[verdict];
      status = h(`div.verdict${verdict === 'air' ? '.plain' : (attacked ? verdict !== 'attacker' : verdict === 'attacker') ? '.won' : ''}`, text ?? 'The battle is over');
    } else if (loss) status = h('div.note', `Choose ${plural(mineQ.hits, 'casualty', 'casualties')} (${loss.used} chosen).`);
    else if (mineQ?.kind === 'retreat') status = h('p.dim', mineQ.submerge ? 'Your submarines may dive and sit this battle out.' : `Round ${i + 1} fought. Fight on${(mineQ.to ?? []).length ? ', or pull back' : ''}.`);
    else status = h('p.dim', round ? `Round ${i + 1} fought.` : `Waiting for ${powerName(b.attacker)} to roll.`);

    const actions = [];
    const next = queue[0] ?? (asked() && asked() !== b.id ? asked() : null);
    if (w.roll) actions.push(h('button.btn', { on: { click: () => { w.roll.skip = true; skipThrow(); } } }, 'Skip the dice'));
    else if (loss && !saying) {
      actions.push(h('button.btn', { on: { click: () => act({ suggested: true }, 'Taking the losses…') } }, 'Choose for me'),
        h('button.btn.primary.big', { disabled: !loss.fits, on: { click: () => act(loss.answer, 'Taking the losses…') } }, 'Confirm losses'));
    } else if (mineQ?.kind === 'retreat' && !saying) {
      for (const c of logic.retreatChoices(mineQ, placeName)) {
        const go = async () => { if (c.main || c.answer.submerge || await ask(`${c.label}? Everything that can leave goes there.`, 'Retreat')) act(c.answer, c.main ? 'Fighting on…' : 'Falling back…'); };
        actions.push(h(`button.btn${c.main ? '.primary.big' : ''}`, { on: { click: go } }, c.main ? (round ? 'Fight another round' : 'Fight') : c.label));
      }
    } else if (!saying && (over || !mineQ)) {
      actions.push(onward(next));
    }

    const lost = lostTally(due ? null : lostIn(b, i), over), sad = over ? failed(b) : [];

    return h('div.scene-card', { role: 'dialog', 'aria-label': `${kind}: ${placeName(b.at)}` },
      h('header.scene-head', blades(),
        h('div.ttl', h('small', `${kind}${b.type === 'raidAir' ? ' · before the bombing raid' : ''}${b.fromTheSea ? ' · landing from the sea' : ''}${round ? ` · round ${i + 1}` : ''}`), h('h2', placeName(b.at))),
        h('button.btn.ghost', { on: { click: close } }, 'Back to the map')),
      h(`div.field.face${due ? '.rolling' : ''}`,
        h('div.fheads', head('att', [POWER[b.attacker] ?? null], powerName(b.attacker)), h('div.fmid', h('span.vs', 'vs')), head('def', defOwners.length ? defOwners : [null], defName)),
        faceRows(battleRows(att, def), { R, due, extra: due || !loss ? null : loss.pick }),
        earlier.length ? h('ul.earlier', earlier) : null),
      h('footer.scene-foot', h('div.status', status, loss?.ships ?? null, lost, sad.length ? h('p.failed', sad.join(' ')) : null), h('div.actions', actions), diceTick()));
  }

  /** The button that leaves a battle that is done with: on to the next that waits, or back to the map. */
  function onward(next) {
    if (!next) return h('button.btn.primary.big', { on: { click: close } }, 'Back to the map');
    const b = of(next), words = screenOf(b) === 'raid' ? `Next: the raid on ${placeName(b?.at)}` : `Next battle: ${placeName(b?.at)}`;
    return h('button.btn.primary.big', { on: { click: () => { watch = null; if (!queue.length) open(next); else { settle(); redraw(); } } } }, words);
  }
  /** Who lost what, as the scene's foot shows it. `fallen`: lostIn's, or null while the dice that decide it are in the air. */
  function lostTally(fallen, over) {
    const tally = [];
    for (const side of ['att', 'def']) for (const [owner, types] of Object.entries(fallen?.[side] ?? {})) {
      const o = POWER[owner] ?? null, words = `${powerName(owner)}: ${Object.entries(types).map(([type, n]) => `${n} ${R.units[UNIT[type]]?.name ?? type}`).join(', ')}`;
      tally.push(h('span.lost-of', { role: 'img', 'aria-label': words, title: words }, POWERS[o] ? emblem(o) : null,
        Object.entries(types).map(([type, n]) => h('span', unitIcon(UNIT[type] ?? 'infantry', POWERS[o] ? o : null), h('b.num', `×${n}`)))));
    }
    return tally.length ? h('div.lost', h('b', over ? 'Lost' : 'Lost so far'), tally) : null;
  }
  const diceTick = () => h('label.check', h('input', { type: 'checkbox', checked: dice3d.on, on: { change: (e) => { dice3d.on = e.target.checked; if (!dice3d.on) skipThrow(); } } }), 'Throw the dice on screen');

  // ---------------------------------------------------------------- a bombing raid
  /**
   * A raid: the planes on the left; in the middle the guns' fire and then the bombs; on the right what stands there,
   * with the damage each thing bears. Nothing a die decides is told while that die is in the air.
   */
  function raidCard(b) {
    const w = watch, v = raidView(b), saying = busy(), due = w.roll?.due ?? null;
    const up = (dice) => !!due && dice.some((d) => due.has(d.k));
    const gunsUp = !!v.guns && up(v.guns.dice), bombsUp = v.bombs.some((g) => up(g.dice)), over = v.over && !w.roll;
    const attacking = mine(b.attacker), attacked = !attacking && inIt(b), there = placeName(b.at), who = powerName(b.attacker);
    const our = (owner) => (POWERS[POWER[owner]] ? POWER[owner] : null);
    const color = (owner) => `--pc:${POWERS[our(owner)]?.color ?? '#b9ad8f'}`;
    const nameOf = (type) => R.units[UNIT[type]]?.name ?? thing(type)?.name ?? String(type).replace(/_/g, ' ');
    const defender = v.there[0]?.owner ?? v.hit[0]?.owner ?? b.defender;
    const force = (side, owner, title, ...body) => h(`section.force.${side}`, { style: color(owner) },
      h('header', h('div.ems', our(owner) ? emblem(our(owner)) : null), h('div', h('h3', title), h('small', side === 'att' ? 'Attacking' : 'Defending'))), body);

    // the planes: those the guns shot down are told once the guns' dice lie still
    const planes = v.planes.length ? h('div.tiles', v.planes.map((p) => {
      const lost = gunsUp ? 0 : p.lost;
      return h(`div.tile${lost ? '.damaged' : ''}`, { style: color(p.owner) }, unitIcon(UNIT[p.type] ?? 'bomber', our(p.owner), 'big'),
        h('div.tile-nm', h('b.num', String(p.n - lost)), h('span', nameOf(p.type))), lost ? h('small.dmg', `${lost} shot down`) : null);
    })) : h('p.dim.none-left', 'None left');

    const tray = [];
    if (v.guns) tray.push(h('div.roll.def', h('p.roll-head', h('small', `${powerName(v.guns.by)} · AA fire`), gunsUp ? null : h('b', plural(v.guns.hits, 'hit'))),
      h('div.dgroup', h('p', h('b', 'AA guns'), ` ${hitsOn(v.guns.at)}`), h('div.dice', v.guns.dice.map((d) => rolled(d, d.hit ? 6 : 0, 'def', due))))));
    // a bomb's die is its damage: every one counts, but one the rules set aside for a better throw
    if (v.bombs.length) tray.push(h('div.roll.att', h('p.roll-head', h('small', `${who} · bombs`), bombsUp || !v.over ? null : h('b', `${v.total} damage`)),
      v.bombs.map((g) => h('div.dgroup', h('p', h('b', g.type ? nameOf(g.type) : 'Bombers'), g.plus ? ` +${g.plus} a die` : ''),
        // a number no die shows (an engine that tells only the damage a die counted for) is written on the die
        h('div.dice', g.dice.map((d) => (d.r > 6 && !due?.has(d.k) ? h('span.die.att.hit.told', { 'data-k': d.k }, String(d.r)) : rolled(d, d.ignored ? 0 : 6, 'att', due))))))));
    if (!tray.length) tray.push(h('p.dim', v.over ? 'No bombs fell.' : 'The bombers are over the target.'));

    // what stands there: the damage this raid did to each thing is told once the bombs have landed
    const told = v.over && !bombsUp && !gunsUp;
    const things = (v.there.length ? v.there : v.hit).map((t) => {
      const by = told ? t.by : 0, now = told ? t.now : t.now - t.by;
      return h(`div.raid-target${by ? '.hit' : ''}`, unitIcon(thing(t.type)?.icon ?? 'factory-major', our(t.owner), 'big'),
        // nothing done to it: nobody aimed at it, or bombs fell on a thing that already bears all it can
        h('p', h('b', nameOf(t.type)), h('span', by ? `${by} damage` : !told ? '' : v.total || now < t.most ? 'Not hit' : 'Can take no more'), h('small', now ? `Damage now ${now} of ${t.most}` : 'No damage')));
    });
    const target = h('div.raid-things', things.length ? things : h('p.dim', told && v.total ? `${v.total} damage in all.` : 'Bombs damage what they are sent at.'));

    let status;
    if (w.roll) status = h('p.dim', { 'aria-live': 'polite' }, w.roll.side === 'def' ? 'The guns open fire…' : 'The bombs fall…');
    else if (saying) status = h('p.play-busy', saying);
    else if (over) {
      const text = !v.left ? (attacking ? 'Defeat: every bomber is shot down' : attacked ? 'Victory: every bomber is shot down' : 'Every bomber is shot down')
        : !v.total ? 'The raid does no damage'
          : attacking ? `The raid hits ${there}: ${v.total} damage` : attacked ? `${there} is bombed: ${v.total} damage` : `${who} bombs ${there}: ${v.total} damage`;
      // one's own raid that did damage, or a raid on oneself that did none, is good news; somebody else's raid is news
      status = h(`div.verdict${(attacking ? v.total > 0 : attacked && !v.total) ? '.won' : !attacking && !attacked ? '.plain' : ''}`, text);
    } else status = h('p.dim', 'The bombers are over the target.');

    const actions = [];
    if (w.roll) actions.push(h('button.btn', { on: { click: () => { w.roll.skip = true; skipThrow(); } } }, 'Skip the dice'));
    else if (!saying) actions.push(onward(queue[0] ?? (asked() ? asked() : null)));

    return h('div.scene-card', { role: 'dialog', 'aria-label': `Bombing raid: ${there}` },
      h('header.scene-head', blades(), h('div.ttl', h('small', 'Bombing raid'), h('h2', there)), h('button.btn.ghost', { on: { click: close } }, 'Back to the map')),
      h(`div.field.raid${due ? '.rolling' : ''}`, force('att', b.attacker, who, planes), h('div.tray', tray), force('def', defender, powerName(defender), target)),
      h('footer.scene-foot', h('div.status', status, lostTally(gunsUp ? null : lostIn(b, 0), over)), h('div.actions', actions), diceTick()));
  }

  /**
   * Losses chosen on the person's own lines: a stepper on each, the weakest line of a kind taking that kind's losses
   * first. What is chosen is kept by kind, as the page keeps it and the engine is told it.
   */
  function lossesOn(q, b, lines) {
    const side = q.seat === b.attacker ? 'att' : 'def', choice = logic.lossesChoice(q), mineLines = lines[side], kept = losing();
    const canLose = (l) => !l.away && l.owner === q.seat && (choice.kinds[l.type] ?? 0) > 0;
    const shape = mineLines.map((l) => ({ type: canLose(l) ? l.type : null, v: l.v, n: l.units.length }));
    // begun afresh for each question, from what the page holds (the engine's own suggestion)
    if (picks?.id !== q.id || picks.n.length !== mineLines.length) picks = { id: q.id, n: spread(shape, kept.killed ?? {}) };
    const sum = () => { const killed = {}; mineLines.forEach((l, j) => { if (picks.n[j]) killed[l.type] = (killed[l.type] ?? 0) + picks.n[j]; }); return killed; };
    kept.killed = sum();
    const answer = logic.lossesAnswerOf(q, kept), used = answer.killed.length + (answer.damaged?.length ?? 0);
    const pick = (line, who) => {
      const j = who === side ? mineLines.indexOf(line.theirs) : -1;
      if (j < 0 || !canLose(mineLines[j])) return null;
      const n = picks.n[j], ofKind = kept.killed[mineLines[j].type] ?? 0;
      const most = Math.min(mineLines[j].units.length, n + Math.max(0, q.hits - used), n + Math.max(0, choice.kinds[mineLines[j].type] - ofKind));
      return stepper(n, { max: most, onChange: (x) => { picks.n[j] = x; redraw(); } });
    };
    // a ship that can take a hit and stay afloat: which of them do
    const ships = choice.tough.length ? h('div.play-rows', choice.tough.map((id, n) => {
      const type = q.from.find((u) => u.id === id)?.type, on = kept.hit.includes(id);
      return h('label.play-check', h('input', { type: 'checkbox', checked: on, on: { change: () => { kept.hit = on ? kept.hit.filter((x) => x !== id) : [...kept.hit, id]; redraw(); } } }), ` ${R.units[UNIT[type]]?.name ?? type} ${n + 1} takes a hit and stays afloat`);
    })) : null;
    return { pick, used, answer, fits: logic.lossesFit(q, kept), ships };
  }

  function draw() {
    const b = watch && of(watch.id);
    if (!b) { box.hidden = true; clear(box); drawnFor = null; return; }
    const made = screenOf(b) === 'raid' ? raidCard(b) : card(b), same = drawnFor === b.id, at = same ? box.querySelector('.field')?.scrollTop : 0;
    if (!same) { made.classList.add('enter'); warm(); } // the entrance plays once for each battle opened
    drawnFor = b.id;
    clear(box).append(made);
    box.hidden = false;
    if (at) made.querySelector('.field').scrollTop = at; // choosing a loss at the foot of a long list must not jump back to its top
  }

  return {
    news, open, close,
    /** Draws the scene as things stand: called whenever the page is drawn. */
    render() { if (!watch?.roll) settle(); draw(); },
    /** Another game, or the record begun again: nothing is on screen and nothing is remembered. */
    reset() { if (watch?.roll) skipThrow(); watch = null; queue = []; seen.clear(); closed.clear(); picks = null; draw(); },
    /** The battle on screen, if any; whether one is being thrown; whether the scene can show a battle. */
    get on() { return watch?.id ?? null; },
    get rolling() { return !!watch?.roll; },
    can: (id) => shows(of(id)),
  };
}
