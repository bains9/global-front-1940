// The game screen: top bar, board, and a side panel that follows the phase.
import { h, s, emblem, unitIcon, toast, ask, clear, stepper, plural } from './ui.js';
import { botPicker } from './lobby.js';
import { Board, SKINS, seaMarks, markText } from './board.js';
import { ORDER, POWERS, sideOf } from '../engine/powers.js';
import { zone, zoneName, isSeaZone, capitalZone, canals } from '../engine/map.js';
import {
  PHASES, PHASE_NAMES, getRules, unitList, powerName, powerCode, powerAdj, placeSpots, canDeclareWar, cartCost, incomeFor, bonusStatus,
  victoryStatus, chinaCanBuy, burmaRoadOpen, BURMA_ROAD, attackers, defenders, retreatOptions, atWar, factoryOutput, movesLeft, moveBlock,
  UNPLACED_NOTE, originalOwner, warGroup, seaFights, joining, battleBlock, kamikazesLeft, landStatus, canalHolder, OIL, RESOURCES,
  capitalHeld, economies, economyOf, economyCapital, purse, paidBy, placingRoom, capitalFor, ECONOMY_NAMES, houseRules,
} from '../engine/index.js';
import { me } from './net.js';
import { pickAll, pickPiece, pickedByType, sortReach, isFoe, whyNot, choosesArmy } from './picks.js';
import { dragPick, reaches, shared, everywhere, party, offer, recount, setCount, takeAll, refusal, words, typeWord, facing, cardSpot, covers, short, howTo, landOffers, landWords, rowsNow, steps } from './drag.js';
import { ashore, landing, landings } from './landing.js';
import { atRisk, drowned, fresh, landingsOff, leftBehind, lostPlanes, riskMarks } from './atrisk.js';
import { HowMany } from './howmany.js';
import { showLines } from './feed.js';
import { turnNews, chime, sound } from './alert.js';
import { recap, recapCard, recapTitle, rowsOf, sinceLast, tellers } from './recap.js';
import { countWords, newMarks, placedNow, putOrder, putRows, putWords, waiting, whyNotThere } from './placing.js';
import { follow, botTurns, scenes, split } from './follow.js';
import { diceGroups, hitsOn, sideLines, battleRows, throwsFrom, percent, MOST } from './dice.js';
import { dice3d, throwDice, skipThrow, warm } from './dice3d.js';
import { faceRows, oddsChip, rolled } from './faceoff.js';
import { Odds } from './odds.js';
import { battleIn, lineUp } from '../engine/odds.js';
import { canInstall, installGame } from './install.js';

/** For a line of transports in a battle in `zid`: how many land units are aboard them, and go down with them. */
const cargoOf = (g, zid) => (l) => (l.type === 'transport' ? g.zones[zid].units.filter((u) => l.units.some((t) => t.id === u.on)).length : 0);

/** A touch screen: no shift-click there, so the panel's own buttons do the counting. */
const TOUCH = matchMedia('(hover: none)').matches;
const FAC = ['minor', 'major', 'upgrade', 'airbase', 'navalbase'];
/** The icon of something bought: a unit, or a facility. */
const boughtIcon = (t) => ({ minor: 'factory-minor', major: 'factory-major', upgrade: 'factory-major' }[t] ?? t);
/** What Undo says when it goes back over the end of a phase. */
const BACK_TO = { purchase: 'purchases', combat: 'combat move', battle: 'battles', noncombat: 'non-combat move', place: 'placing' };

/** A finished game's outcome, or null while it's on. Games that ended before `endRound` was kept were checked as a round ended, after the round counter had moved on. */
const result = (g) => g.winner ? { text: g.winner === 'axis' ? 'The Axis win' : 'The Allies win', round: g.endRound ?? g.round - 1 } : null;
/** What to call land no power holds (landStatus()): Dutch land is Allied land, not a neutral. */
const UNOWNED = { impassable: 'Impassable', strict: 'Strict neutral', axis: 'Pro-Axis neutral', allies: 'Pro-Allies neutral', dutch: 'Dutch' };
/** How each side may take it, in a line for the side panel. */
const joins = (side, others) => `${side} power at war takes it, with its army, by moving land units in during non-combat. ${others} have to attack it.`;
const TAKING = {
  axis: joins('An Axis', 'The Allies'), allies: joins('An Allied', 'The Axis'),
  strict: 'Either side can only attack it. The other strict neutrals then lean to the other side.',
};
/** The line under a sea zone's name: its number, unless the number is its name. */
const seaLine = (id) => (zone(id).name ? `Sea zone ${id.replace(/^sz/, '')}` : 'Open sea');
const FACILITY = { factory: 'factory', airbase: 'air base', navalbase: 'naval base' };
/** One of the UK's two economies (audit D85): as a label, "Europe" or "Pacific", and its capital city. */
const ecoLabel = (e) => ECONOMY_NAMES[e].replace('the ', '');
const ecoCity = (g, p, e) => { const c = economyCapital(g, p, e); return zone(c).vc ?? zoneName(c); };
const orList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}` : xs[0] ?? '');

/** The top bar's victory figures and the rule behind them. */
function victoryStats(v, pn, onPoints) {
  if (v.points) {
    const { held, target, rounds } = v.points;
    const out = [h('button.stat.stat-btn', { 'aria-haspopup': 'true', title: `The Axis win if they hold ${target} of the 32 victory points when round ${rounds} ends; if not, the Allies win. Washington (Axis), or Berlin or Tokyo (Allies), held for a full round wins at once. Click for the list.`,
      on: { click: (e) => { e.stopPropagation(); onPoints(); } } }, h('b.num', `${held}/${target}`), h('small', 'Axis points ▾'))];
    return [...out, ...claimStats(v, pn)];
  }
  const own = v.ownCapitals ? ` The winners must also hold one of their own capitals (${orList(v.ownCapitals.axis)}; ${orList(v.ownCapitals.allies)}).` : '';
  const hold = v.hold ? ' A side must hold its target for a full round, until the end of the next turn of the power that reached it.' : ' Checked at the end of each round.';
  const allies = v.alliesVcTarget
    ? `the Allies with ${v.alliesVcTarget}`
    : `the Allies win holding ${v.alliesCapitals === 3 ? 'all three' : v.alliesCapitals} Axis capital${v.alliesCapitals > 1 ? 's' : ''}`;
  const axis = v.theatres
    ? `The Axis win holding ${v.theatres.map((t) => `${t.target} victory cities in ${t.name}`).join(' or ')}`
    : v.alliesVcTarget ? `Victory cities: the Axis win with ${v.axisVcTarget}` : `The Axis win holding ${v.axisVcTarget} victory cities`;
  const out = (v.theatres?.map((t) => [t.held, t.target, `Axis · ${t.name.replace('the ', '')}`]) ?? [[v.axisVcs, v.axisVcTarget, 'Axis cities']])
    .map(([held, target, label]) => h('div.stat', { title: `${axis}; ${allies}.${own}${hold}` }, h('b.num', `${held}/${target}`), h('small', label)));
  if (v.alliesVcTarget) {
    out.push(h('div.stat', { title: `The Allies win holding ${v.alliesVcTarget} victory cities.${hold}` },
      h('b.num', `${v.alliesVcs}/${v.alliesVcTarget}`), h('small', 'Allied cities')));
  }
  return [...out, ...claimStats(v, pn)];
}
/** A side holding a target it must keep for a full round. */
function claimStats(v, pn) {
  const out = [];
  for (const [k, c] of Object.entries(v.claims)) {
    const side = k === 'axis' ? 'Axis' : 'Allies';
    const cap = v.ownCapitals ? ', with one of their own capitals,' : '';
    out.push(h('div.stat.claim', { title: `The ${side} hold their target. They win if they still hold it${cap} at the end of ${pn(c.by)}'s turn in round ${c.round + 1}.` },
      h('b.num', side), h('small', 'target held')));
  }
  return out;
}

/** The battle mark: crossed blades on a dark disc, as on the map. */
const blades = () => h('div.badge', s('svg', { viewBox: '-14 -14 28 28', 'aria-hidden': 'true' }, s('circle', { r: 13 }),
  s('path', { d: 'M-7.2 -7.2 L7 7 M1.8 5.8 L5.8 1.8 M7.2 -7.2 L-7 7 M-5.8 1.8 L-1.8 5.8' })));

export class GameScreen {
  constructor(app, room, go) {
    this.room = room;
    this.go = go;
    this.sel = { zone: null, pick: {} };   // pick: groupKey -> count chosen
    this.eco = null;        // the economy the purchase panel is buying for: the UK's 'europe' or 'pacific', null for everyone else
    this.carts = {};        // economy -> its cart
    this.placeType = null;
    this.placeEco = null;   // ...and whose money bought it
    this.battleId = null;
    this.manual = localStorage.getItem('gf.manual') === '1';
    this.raid = false;
    this.feedTab = 'log';
    this.busy = false;

    this.top = h('header.topbar');
    this.sideMain = h('div.side-main');
    this.sideFoot = h('div.side-foot'); // the total and the buttons that move the turn on, in view however long the panel is
    this.feed = h('div.feed');
    const boardHost = h('div', { style: 'display:contents' });
    this.root = h('div.room', this.top, h('div.stage', boardHost, this.side = h('aside.side', this.sideMain, this.sideFoot, this.feed)));
    app.append(this.root);
    this.board = new Board(boardHost, {
      onClick: (z, e, piece) => this.clickZone(z, e, piece),
      onHover: () => {},
      onGrab: (z, piece, touch) => this.grab(z, piece, touch),
    });
    this.scene = h('div.scene', { hidden: true });   // a battle shown full-size over the map
    this.card = h('div.preview', { hidden: true });  // a planned battle, looked at before it is fought
    this.recapBox = h('div.recap', { hidden: true }); // what the others did since this player's last turn
    this.howMany = new HowMany({                     // units dropped on a place: how many of them go
      onSet: (key, n) => (this.put ? this.setPut(key, n) : this.setDrop(setCount(this.game, this.drop.to, this.drop.rows, key, n, this.drop.way ?? this.drop.raid))),
      onAll: () => (this.put ? this.setPut(null) : this.setDrop(takeAll(this.game, this.drop.to, this.drop.rows, this.drop.way ?? this.drop.raid))),
      onRaid: (yes) => { this.drop.raid = this.raid = yes; this.render(); },
      onWay: (sea) => this.setWay(sea),
      onGo: () => (this.put ? this.sendPut() : this.sendDrop()),
      onCancel: () => { this.drop = this.put = null; this.render(); },
    });
    this.put = null;                                 // { zone, eco, want, at }: the place bought units are being put (openPut)
    this.live = null;                                // the newest state of the game; `game` is an older one while a computer's turn is shown
    this.shows = [];                                 // what is still to be shown of the computers' turns (follow.js, scenes)
    this.showing = null;                             // the one on the map now
    this.held = false;                               // the player has stopped the clock on it
    this.sawTurns = new Set();                       // the turns that were watched, so needn't be told again
    this.caption = h('section.follow', { hidden: true, 'aria-live': 'polite' });
    this.onSeen = () => this.runClock();
    document.addEventListener('visibilitychange', this.onSeen);
    this.drop = null;                                // { from, to, keys, ids, left, at, raid, way, lands }: what it is open for (dropOn)
    this.landed = null;                              // the last landing sent, { seq, n }: its n orders are undone together
    this.carrying = null;                            // units being dragged over the map: { lit }, the places they can go (grab)
    boardHost.append(this.recapBox, this.card, this.scene, this.caption, this.howMany.el);
    this.rulesTag = h('div.rules-tag');              // which ruleset this game plays by, on the map at every width
    this.board.el.append(this.rulesTag);
    this.preview = null;                             // the zone it shows
    this.odds = new Odds(() => { this.renderScene(); this.renderPreview(); });
    this.roll = null;                                // dice in the air: { id, due } (startRoll)
    this.board.tipFor = (id) => this.tipFor(id);
    this.board.onCam = () => { this.placePreview(); this.placeDrop(); };
    this.board.ready.then(() => { this.board.render(this.game); this.highlight(); if (this.game?.phase === 'place') this.showPlaces(); }).catch(() => {
      clear(this.board.el).append(h('div', { style: 'padding:40px' }, h('h2', 'The map is still being drawn.'), h('p.muted', 'Map data (data/geometry.json) is missing. Rebuild it with npm run map.')));
    });
    this.keys = (e) => {
      if (e.target.closest('input, textarea, select, dialog')) return;
      if (e.key === 'Escape') {
        if (this.board.carry) this.board.letGo();
        else if (this.showing) this.skipShows();
        else if (this.drop || this.put) { this.drop = this.put = null; this.render(); } // the units stay picked
        else if (this.recapOpen) this.closeRecap();
        else { this.clearSel(); this.render(); }
      }
      if (e.key === 'Enter' && (this.drop || this.put) && !e.target.closest('button, a')) this.howMany.go();
      if ((e.key === 'z' && (e.ctrlKey || e.metaKey)) || e.key === 'u') { if (this.room.canUndo && this.myTurn) this.undo(); }
    };
    document.addEventListener('keydown', this.keys);
    // local test runs only: lets a test script read the game and send actions through the real room
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.gf = this;
  }

  destroy() { clearTimeout(this.clock); document.removeEventListener('visibilitychange', this.onSeen); this.roll = null; skipThrow(); this.odds.stop(); document.removeEventListener('keydown', this.keys); this.board.destroy(); }

  get game() { return this.showing?.state ?? this.room.game; }
  get active() { return this.order[this.game.turn]; }
  get mine() { return ORDER.filter((p) => this.room.room.seats[p]?.mine); }
  get myTurn() { return !this.showing && this.mine.includes(this.active) && !this.game.winner; }
  /** Is it this player's to move units now? */
  get moving() { return this.myTurn && (this.game.phase === 'combat' || this.game.phase === 'noncombat'); }
  get R() { return getRules(this.game); }
  get order() { return this.game.order ?? ORDER; }
  pn(p) { return powerName(p, this.game); }
  em(p, cls) { return emblem(p, cls, powerCode(p, this.game)); }
  pa(p) { return powerAdj(p, this.game); }

  get cart() { return this.carts[this.eco] ??= {}; }

  async act(action, { quiet } = {}) {
    if (this.busy) return false;
    this.busy = true;
    try {
      await this.room.act(action);
      return true;
    } catch (e) {
      const msg = e.message || String(e);
      if (msg.startsWith('TAKEBACK:')) { // combat moves that can't stand: the phase goes on, so they can be ordered again
        if (await ask(`${msg.slice(9)}\n\nTake those moves back?`, 'Take them back', 'Go back')) { this.busy = false; await this.act({ type: 'takeBack' }); } else this.showRisk();
      } else if (msg.startsWith('CRASH:')) {
        if (await ask([msg.slice(6), ...this.risks().map((r) => r.text)].join('\n\n'), 'Lose them', 'Go back', { danger: true })) { this.busy = false; return this.act({ ...action, confirm: true }); }
        this.showRisk();
      } else if (msg.startsWith('UNPLACED:')) {
        if (await ask(`${msg.slice(9)}\n\nEnd the turn anyway?`, 'End the turn', 'Go back', { danger: / lost/.test(msg) })) { this.busy = false; return this.act({ ...action, confirm: true }); }
      } else if (!quiet) toast(msg, 'error');
      return false;
    } finally { this.busy = false; }
  }

  update() {
    if (!this.room.game) return;
    const now = this.room.game, was = this.live;
    this.live = now;
    if (was && was !== now && follow.on && !this.skipping) this.shows.push(...botTurns(was, now, this.room.room.seats).flatMap((x) => scenes(x, now.order ?? ORDER)));
    this.shows.splice(0, this.shows.length - 32); // where only computers play they get ahead of the page: show the last two rounds
    if (!this.botNext()) this.skipping = false;
    if (this.shows.length && !this.showing) { this.view ??= { ...this.board.cam }; this.nextShow(); } else { this.redraw(); this.countShows(); }
  }

  // ---------- the computers' turns, one after another (follow.js) ----------
  /** On to the next thing to show; with nothing left, back to the game as it is, where the player was looking. */
  nextShow() {
    const next = this.shows.shift(), { board } = this;
    if (next && !next.part && board.g) this.shows.unshift(...split(next, (id) => board.g.zones[id].anchor, ...board.room(160), board.W).map((x) => ({ ...x, part: true })));
    this.showing = next && !next.part && board.g ? this.shows.shift() : next ?? null;
    if (this.showing?.stage === 'after') this.sawTurns.add(`${this.showing.turn.r}:${this.showing.turn.p}`);
    if (!this.showing) this.endShows();
    this.redraw();
    this.board.tip.classList.add('hidden');
    this.runClock();
    this.board.top = this.showing ? this.caption.offsetHeight + 12 : 0;
    if (this.showing) this.board.show(this.showing.look, Math.max(this.board.minK() * 2.6, 0.9), this.board.top);
  }
  /** Is a computer playing right now? */
  botNext() { const g = this.room.game; return !g.winner && !!this.room.room.seats[this.order[g.turn]]?.bot; }
  /** Past everything up to the next person's turn, also what the computers have yet to play. */
  skipShows() { this.shows = []; this.skipping = this.botNext(); this.nextShow(); }
  endShows() {
    this.held = false;
    this.board.top = 0;
    if (this.botNext() && !this.skipping) return; // the player is ahead of the computers: stay, the next turn is on its way
    if (this.view) { Object.assign(this.board.cam, this.view); this.board.applyCam(); }
    this.view = null;
    const g = this.room.game; // whoever watched it all needn't be told it again
    if (this.mine.includes(this.order[g.turn]) && sinceLast(g, this.mine).every((t) => this.sawTurns.has(`${t.r}:${t.p}`))) localStorage.setItem('gf.recap', `${this.room.id}:${g.round}:${g.turn}`);
    this.sawTurns.clear();
  }
  /** Each stays for as long as it takes to read. The clock waits while the page is out of sight, or the player holds it. */
  runClock() {
    clearTimeout(this.clock);
    if (this.showing && !this.held && !document.hidden) this.clock = setTimeout(() => this.nextShow(), this.showing.ms);
    this.renderCaption();
  }
  renderCaption() {
    const x = this.showing, el = clear(this.caption);
    el.hidden = !x;
    this.root.classList.toggle('showing', !!x);
    if (!x) return;
    el.classList.toggle('held', this.held);
    el.append(this.em(x.turn.p), h('div', h('b', this.pn(x.turn.p)), h('p', x.text)),
      h('div.acts',
        h('button.btn.primary', { type: 'button', on: { click: () => this.nextShow() } }, 'Next'),
        h('button.btn', { type: 'button', on: { click: () => { this.held = !this.held; this.runClock(); } } }, this.held ? 'Resume' : 'Pause'),
        h('button.btn', { type: 'button', title: 'Skip (Esc)', on: { click: () => this.skipShows() } }, 'Skip all'),
        this.toCome = h('span.dim')),
      h('span.clock', { style: `animation-duration:${x.ms}ms` }));
    this.countShows();
  }
  /** How many turns are still to be shown after this one; more may arrive while it is on. */
  countShows() {
    if (!this.showing || !this.toCome) return;
    const n = new Set(this.shows.map((s) => s.turn)).size - (this.shows.some((s) => s.turn === this.showing.turn) ? 1 : 0);
    this.toCome.textContent = n > 0 ? `${plural(n, 'more turn')} to show` : '';
  }
  /** The panel beside it: what came of the turn, in full. */
  showPanel() {
    const { turn: t, stage } = this.showing, g = this.game, { told, row, place, places } = tellers(g, { goTo: (id) => this.board.centerOn(id, Math.max(this.board.cam.k, this.board.minK() * 2)), point: (id) => this.board.point(id) });
    const rows = stage === 'after' ? rowsOf(g, t) : [], placed = stage === 'after' ? Object.entries(t.placed ?? {}) : [];
    return [
      h('div.phase-head', h('div.row', this.em(t.p), h('h2', this.pn(t.p))), h('p', `The computer's turn in round ${t.r}: ${stage === 'attack' ? 'its attacks' : 'how it ended'}.`)),
      h('div.told', h('dl', stage === 'attack' && this.showing.fights.length ? row('Attacks', places(this.showing.fights)) : null, rows.map(told),
        placed.length ? row('New units', placed.map(([id, by]) => h('div', place(id), `: ${countWords(g, by)}`))) : null)),
      stage === 'after' && !rows.length ? h('p.muted', 'It attacked nothing.') : null,
      h('p.dim', 'You can turn this off in the menu.'),
    ].filter(Boolean);
  }

  redraw() {
    const g0 = this.game;
    const began = this.lastTurnKey !== `${this.game.round}:${this.game.turn}:${this.game.phase}`;
    if (began) {
      this.lastTurnKey = `${this.game.round}:${this.game.turn}:${this.game.phase}`;
      this.board.letGo?.();
      this.clearSel();
      this.placeType = null;
      if (this.game.phase !== 'battle') this.battleId = null;
      this.battleSigs = {}; this.watchId = null; this.watchClosed = null;
      this.rollCounts = {}; this.roll = null; skipThrow();
      if (this.game.phase === 'purchase') {
        const g = this.game, p = this.active, all = economies(g, p);
        this.carts = Object.fromEntries(all.map((e) => [e, { ...(purse(g, p, e).bought || {}) }]));
        this.eco = all.find((e) => capitalHeld(g, p, e)) ?? all[0];
      }
    }
    // Everyone who isn't fighting follows the battle that last changed.
    if (this.game.phase === 'battle') {
      for (const [id, b] of Object.entries(this.game.battles)) {
        const sig = `${b.rolls.length}:${b.status}:${b.pending ? 1 : 0}`;
        if ((this.battleSigs ||= {})[id] !== undefined && this.battleSigs[id] !== sig) { this.watchId = id; if (this.watchClosed === id) this.watchClosed = null; }
        this.battleSigs[id] = sig;
        const had = (this.rollCounts ||= {})[id];
        this.rollCounts[id] = b.rolls.length;
        if (had !== undefined && b.rolls.length > had) this.startRoll(id, had);
      }
    }
    if (!this.roll) this.board.render(this.game);
    this.render();
    this.tellTurn();
    this.tellLosses();
    if (began && g0.phase === 'place') this.showPlaces();
  }

  /** Say whose turn it is when it is this player's: in the tab's title (`notice`, main.js), on a banner, and with a chime. */
  tellTurn() {
    const g = this.game, news = this.news = turnNews(this.news ?? null, { ...g, order: this.order }, this.mine);
    const live = this.room.game, next = this.order[live.turn], key = `${live.round}:${live.turn}`, due = !live.winner && this.mine.includes(next); // it may have come round while the computers' turns are still shown
    this.notice = due ? `Your turn: ${this.pn(next)}` : '';
    if (!news.yours) this.banner?.remove();
    if (news.banner) {
      this.banner?.remove();
      this.banner = h('button.turn-banner', { type: 'button', 'aria-live': 'polite', on: { click: () => this.banner.remove(), animationend: (e) => { if (e.animationName === 'banner-out') this.banner.remove(); } } },
        h('span', { 'aria-hidden': 'true' }, this.em(news.power)), h('b', `Your turn: ${this.pn(news.power)}`), h('span', `Round ${g.round}`));
      this.root.append(this.banner);
    }
    // somebody in another tab is called at once, not when they have seen it all
    if ((news.sound || (this.showing && due && document.hidden)) && this.chimed !== key) { this.chimed = key; if (sound.on) chime(); }
  }

  // ---------- units about to be lost, or left behind ----------
  /** This player's units at risk as the phase stands (atrisk.js), worked out once for each state of the game. */
  risks() {
    const g = this.game;
    if (this.riskOf?.g !== g) this.riskOf = { g, list: this.myTurn && !g.winner ? atRisk(g, this.active) : [] };
    return this.riskOf.list;
  }
  /** Said aloud as it happens, wherever the player is looking: what is newly at stake, and any plane that came down in the sea. */
  tellLosses() {
    const g = this.game, now = this.risks();
    const said = [...fresh(this.hadRisk ?? null, now).map((r) => r.text), ...(this.heard === undefined ? [] : lostPlanes(g, this.heard))];
    for (const text of said.slice(0, 3)) toast(text, 'lost');
    this.hadRisk = now; this.heard = g.seq;
  }
  /** Go to units at risk, the worst first unless told which, and pick them: the map then shows where they can go. */
  showRisk(r = this.risks().find((x) => x.level !== 'todo')) {
    if (!r) return;
    const ids = new Set(r.units.map((u) => u.id)), pick = {};
    if (this.moving) for (const x of this.groups(r.zone)) if (!x.why) { const n = x.units.filter((u) => ids.has(u.id)).length; if (n) pick[x.key] = n; }
    this.preview = this.drop = null;
    this.board.centerOn(r.zone, Math.max(this.board.cam.k, this.board.minK() * 2));
    this.sel = { zone: r.zone, pick };
    this.render();
  }
  /** The warning at the top of the panel: a red box for each kind of loss, with a row for each place. */
  riskCards() {
    const list = this.risks(), marked = list.filter((r) => r.level !== 'todo');
    const boxes = [...new Set(marked.map((r) => r.title))].map((title) => {
      const rows = marked.filter((r) => r.title === title), same = rows.every((r) => r.advice === rows[0].advice);
      return h(`section.risk.${rows[0].level}`, h('h3', title),
        rows.map((r) => h('div.risk-row', h('b', r.who), h('span', zoneName(r.zone)),
          h('button.btn.small', { type: 'button', 'aria-label': `Show ${r.who} in ${zoneName(r.zone)}`, on: { click: () => this.showRisk(r) } }, 'Show'),
          same ? null : h('p', r.advice))),
        same ? h('p', rows[0].advice) : null);
    });
    return [...boxes, ...list.filter((r) => r.level === 'todo').map((r) => h('div.note', r.text))];
  }
  /** The same in a line over the button that ends the phase, which stays in view however far the panel is scrolled. */
  riskLine() {
    const marked = this.risks().filter((r) => r.level !== 'todo'), n = marked.reduce((a, r) => a + r.units.length, 0);
    if (!n) return null;
    if (this.game.phase !== 'combat') return h('p.risk-line', `${plural(n, 'plane')} will be lost if you end this now`);
    return h('p.risk-line', marked[0].kind === 'aboard' ? `${plural(n, 'unit')} left on the transport` : `${plural(n, 'plane')} with nowhere to land`);
  }

  // ---------- what happened since this player's last turn ----------
  /**
   * The card opens by itself as a turn of theirs begins, once for each turn, also for someone who comes back to the page
   * days later, and goes away with the purchase phase. The menu opens it at any time (`recapOpen` is then 'menu').
   */
  renderRecap() {
    const g = this.game, key = `${this.room.id}:${g.round}:${g.turn}`, buying = this.myTurn && g.phase === 'purchase';
    if (buying && localStorage.getItem('gf.recap') !== key) this.recapOpen ||= 'turn';
    else if (this.recapOpen === 'turn') this.recapOpen = null;
    const r = this.recapOpen && !this.showing ? recap(g, this.mine) : null, drawn = r && `${key}:${this.mine}`;
    if (!r && !this.showing) this.recapOpen = null;
    this.recapBox.hidden = !r;
    if (this.recapDrawn === drawn) return; // leave it be: someone may be reading further down
    this.recapDrawn = drawn;
    clear(this.recapBox);
    if (r) this.recapBox.append(recapCard(r, g, { goTo: (id) => this.goTo(id), point: (id) => this.board.point(id), close: () => this.closeRecap() }));
  }
  closeRecap() {
    const g = this.game;
    if (this.myTurn) localStorage.setItem('gf.recap', `${this.room.id}:${g.round}:${g.turn}`);
    this.recapOpen = null;
    this.board.point(null);
    this.renderRecap();
  }
  /** Bring a place to the middle of the map, close enough to read, and look at it in the side panel. */
  goTo(id) {
    this.board.centerOn(id, Math.max(this.board.cam.k, this.board.minK() * 2));
    if (!Object.keys(this.sel.pick).length) { this.sel = { zone: id, pick: {} }; this.render(); }
  }

  clearSel() { this.sel = { zone: null, pick: {} }; this.raid = false; this.preview = this.drop = this.put = null; }

  /**
   * New dice in battle `id`, from roll number `from` on: thrown one side at a time, the attacker's and then the defender's
   * reply, each lined up by the units that rolled them before the next is thrown (2026-12-22). The battle is
   * already decided on the server; until the last die lies still the page only holds back telling it.
   */
  async startRoll(id, from) {
    if (this.sceneBattle() !== id || !dice3d.on || document.hidden) return;
    const queue = throwsFrom(this.game.battles[id].rolls, from);
    if (!queue.length) return;
    skipThrow();
    const roll = this.roll = { id, due: new Set(queue.flatMap((t) => t.dice.map((d) => d.k))), side: queue[0].side, skip: false };
    const on = () => this.roll === roll, wait = (ms) => new Promise((r) => setTimeout(r, roll.skip ? 0 : ms));
    try {
      for (const [i, t] of queue.entries()) {
        roll.side = t.side;
        this.renderScene();
        await wait(i ? 300 : 40); // a moment to read the first side's hits
        const field = on() && !roll.skip && this.scene.querySelector('.field');
        const spots = field ? await throwDice(field.getBoundingClientRect(), t.side, t.dice.slice(0, MOST).map((d) => d.r)) : null;
        if (!on()) return;
        for (const d of t.dice) roll.due.delete(d.k);
        this.renderScene();
        if (!roll.skip) await this.lineUpDice(t.dice, spots);
        if (!on()) return;
      }
    } finally {
      if (on()) { this.roll = null; this.board.render(this.game); this.render(); }
    }
  }

  /** Slide the dice that just landed from where they lie to their places in the rows. Without `spots` they drop in where they belong. */
  async lineUpDice(dice, spots) {
    const moves = dice.map((d, i) => {
      const el = this.scene.querySelector(`.die[data-k="${d.k}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect(), at = spots?.[i], to = getComputedStyle(el).opacity;
      const start = at ? { transform: `translate(${at.x - r.left - r.width / 2}px, ${at.y - r.top - r.height / 2}px) rotate(${at.turn}deg) scale(${at.size / r.width})`, opacity: 1 }
        : { transform: 'translateY(-14px) scale(1.5)', opacity: 0 };
      const delay = Math.min(i * 14, 240), still = { transform: 'none', opacity: 1 };
      return el.animate([start, { ...still, offset: 0.8 }, { transform: 'none', opacity: to }], { duration: at ? 520 : 320, delay, easing: 'cubic-bezier(0.3, 0, 0.1, 1)', fill: 'backwards' }).finished.catch(() => {});
    });
    await Promise.race([Promise.all(moves), new Promise((r) => setTimeout(r, 1400))]);
  }

  // ---------- a planned battle, before it is fought ----------
  /** The card over the map: who would face whom in the zone being looked at, and the odds, as the combat moves so far stand. */
  renderPreview() {
    const g = this.game, id = this.preview;
    const x = id && g?.phase === 'combat' && !g.winner ? battleIn(g, id) : null;
    this.card.hidden = !x;
    clear(this.card);
    if (this.cardOpen !== id) this.cardOpen = null;
    if (!x) return;
    const l = lineUp(ashore(x.s, id), x.b), R = this.R, me = this.pn(x.b.attacker), odds = this.odds.of(g, id);
    const def = [...new Set(l.def.map((d) => d.u.owner))].map((o) => this.pn(o)).join(' & ') || 'Nobody';
    const deps = (x.b.deps ?? []).filter((d) => x.s.battles[d]);
    const pus = (n) => `${Math.round(n)} PUs`;
    this.card.append(h('section.pcard', { role: 'dialog', 'aria-label': `Planned battle: ${zoneName(id)}` },
      h('header', blades(), h('div', h('small', x.b.kind === 'sea' ? 'Planned sea battle' : 'Planned battle'), h('h3', zoneName(id))),
        h('button.btn.ghost.x', { type: 'button', 'aria-label': 'Close', on: { click: () => { this.preview = null; this.renderPreview(); } } }, '×')),
      h('div.pvs', h('b', me), oddsChip(odds, me) ?? h('span.dim', 'against'), h('b', def)),
      h('button.btn.small.more', { type: 'button', on: { click: () => { this.cardOpen = id; this.renderPreview(); } } }, 'Show the units'),
      deps.length ? h('p.dim', `The sea battle in ${deps.map(zoneName).join(' and ')} comes first; the odds count it.`) : null,
      faceRows(battleRows(sideLines({ now: l.att }), sideLines({ now: l.def })), { R, aboard: cargoOf(x.s, x.b.zone) }),
      odds ? h('p.dim', `Fought to the end, about ${pus(odds.attLoss)} lost against ${pus(odds.defLoss)}.`,
        odds.take === null && x.b.kind === 'land' && !l.att.some((a) => R.units[a.u.type].kind === 'land') ? ' Planes alone can\'t take the territory.' : odds.take !== null && odds.win - odds.take > 0.03 ? ` ${percent(odds.take)} to take the territory.` : '') : null));
    // where the whole card would lie on units that still have to move, only the odds show, until the player opens it
    this.card.classList.remove('short');
    if (this.placePreview() && this.cardOpen !== id) { this.card.classList.add('short'); this.placePreview(); }
  }

  /** Where the player still has units to move. */
  unmoved() {
    const g = this.game, p = this.active;
    return Object.keys(g.zones).filter((id) => g.zones[id].units.some((u) => u.owner === p && !u.cm && movesLeft(g, u, id) > 0));
  }
  /** Keep the card near its zone as the map moves, where it covers the least of the zone, the routes into it and the units still to be moved. How many of those it does cover. */
  placePreview() {
    if (!this.card || this.card.hidden || !this.preview) return 0;
    const at = this.board.screenPos(this.preview), w = this.board.el.clientWidth, ht = this.board.el.clientHeight, cw = this.card.offsetWidth, ch = this.card.offsetHeight;
    if (!at || !cw) return 0;
    const left = this.moving ? new Set(this.unmoved()) : null, units = left ? this.board.ownPieces().filter((u) => left.has(u.zone)) : [];
    const legs = (this.game.turnInfo?.moves ?? []).filter((m) => m.path.at(-1) === this.preview).flatMap((m) => m.path.slice(1).map((id, i) => [this.board.screenPos(m.path[i]), this.board.screenPos(id)]));
    const [x, y] = cardSpot({ at, w, h: ht, cw, ch, legs, units });
    this.card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    return covers([x, y], cw, ch, units);
  }

  // ---------- rendering ----------
  render() {
    this.renderTop();
    if (this.roll) { this.renderScene(); return; } // the map, the panel and the log would give the result away: they wait for the dice
    this.renderSide();
    this.renderScene();
    this.renderPreview();
    this.renderDrop();
    this.renderRecap();
    this.renderFeed();
    this.highlight();
  }

  renderTop() {
    const g = this.game, r = this.room.room, p = this.active;
    const end = result(g);
    const v = victoryStatus(g);
    const inc = incomeFor(g, p);
    const phaseIdx = PHASES.indexOf(g.phase);
    const menuBtn = h('button.btn.ghost', { 'aria-haspopup': 'true', on: { click: (e) => { e.stopPropagation(); this.toggleMenu(); } } }, 'Menu');
    this.menuWrap = h('div.menu-wrap', menuBtn);
    // A finished game has no active power or phase: the winning side's chips light up instead.
    const chipState = (q, i) => end ? (sideOf(q) === g.winner ? '.won' : '') : `${q === p ? '.active' : ''}${i < g.turn ? '.done' : ''}`;
    clear(this.top).append(
      h('a.brand', { href: '/', on: { click: (e) => { e.preventDefault(); this.go('/'); } } }, 'GF', h('span', '40')),
      h('span.gamename', r.name),
      h('div.top-sep'),
      h('div.turnstrip', this.order.map((q, i) => h(`div.tp${chipState(q, i)}${r.seats[q]?.mine ? '.mine' : ''}`,
        { title: `${this.pn(q)}${r.seats[q] ? ' · ' + r.seats[q].name : ''}${r.seats[q]?.for ? ` for ${r.seats[q].for}` : ''}${r.seats[q] && !r.seats[q].online ? ' (offline)' : ''}` }, this.em(q)))),
      end
        ? h('div.phasebar.final', h('span.on', 'Game over'), h('span.past', end.text))
        : h('div.phasebar', PHASES.map((ph, i) => h(`span${i === phaseIdx ? '.on' : i < phaseIdx ? '.past' : ''}`, PHASE_NAMES[ph].replace(' & repair', '').replace(' move', '')))),
      h('div.top-right',
        end
          ? h('div.stat', h('b.num', `R${end.round}`), h('small', 'Final round'))
          : h('div.stat', h('b.num', `R${g.round}`), h('small', v.points ? `of ${v.points.rounds}` : 'Round')),
        end ? null : h('div.stat', { title: inc.parts.map((x) => `${this.pn(p)}${x.economy ? ` in ${ECONOMY_NAMES[x.economy]}` : ''}: ${x.base} from territory${x.bonus ? ` + ${x.bonus} bonus` : ''}`).join('; ') },
          h('b.num', inc.parts.map((x) => purse(g, p, x.economy).pus).join(' · ')),
          h('small', inc.parts[0].economy
            ? `${this.pa(p)} ${inc.parts.map((x) => `${ecoLabel(x.economy).slice(0, 3)} +${x.total}`).join(' · ')}`
            : `${this.pa(p)} PUs · +${inc.total}`)),
        ...victoryStats(v, (q) => this.pn(q), () => this.togglePoints()),
        this.menuWrap));
    if (v.points && this.pointsOpen) this.menuWrap.append(this.pointsPanel(v));
    const house = houseRules(g.rules, g.options);
    this.rulesTag.title = this.R.blurb;
    this.rulesTag.replaceChildren(h('b', this.R.name), ...(house.length ? [h('small', `House rules: ${house.join(', ')}`)] : []));
  }

  /** The list behind the top bar's points: the 20 cities, then the 12 objectives with how far each has got. */
  pointsPanel(v) {
    const { list, held, target, rounds } = v.points;
    const cities = list.filter((x) => x.kind === 'city'), goals = list.filter((x) => x.kind === 'objective');
    return h('div.menu.points', { role: 'dialog', 'aria-label': 'Victory points', on: { click: (e) => e.stopPropagation() } },
      h('div.points-head', h('h3', 'Victory points'), h('div.dim', `The Axis hold ${held} and need ${target} when round ${rounds} ends.`)),
      h('h4', `Cities ${cities.filter((x) => x.held).length}/${cities.length}`),
      h('div.chips', cities.map((x) => h(`span.chip${x.held ? '.held' : ''}`, { title: x.text }, x.name))),
      h('h4', `Objectives ${goals.filter((x) => x.held).length}/${goals.length}`),
      h('div.point-list', goals.map((x) => h(`div.point${x.held ? '.held' : ''}`, h('b', x.name), h('span.num', `${x.count[0]}/${x.count[1]}`), h('small', x.text),
        // the lists nobody knows by heart, those the Axis hold in bold
        ['oil1', 'islands'].includes(x.id) ? h('small', x.zones.map((id, i) => [i ? ', ' : '', h(sideOf(this.game.zones[id].owner) === 'axis' ? 'b' : 'span', zoneName(id))])) : null))));
  }

  togglePoints() {
    this.pointsOpen = !this.pointsOpen;
    this.renderTop();
    if (!this.pointsOpen) return;
    const close = () => { document.removeEventListener('click', close); if (this.pointsOpen) this.togglePoints(); };
    setTimeout(() => document.addEventListener('click', close), 0);
  }

  toggleMenu() {
    const open = this.menuWrap.querySelector('.menu');
    if (open) { open.remove(); return; }
    const close = () => { menu.remove(); document.removeEventListener('click', close); };
    const past = recap(this.game, this.mine);
    const menu = h('div.menu', { on: { click: (e) => e.stopPropagation() } },
      past ? h('button', { on: { click: () => { close(); this.recapOpen = 'menu'; this.renderRecap(); } } }, recapTitle(past)) : null,
      h('button', { on: { click: () => { navigator.clipboard.writeText(`${location.origin}/g/${this.room.id}`); toast('Invite link copied.'); close(); } } }, 'Copy invite link'),
      h('hr'),
      ...Object.entries(SKINS).map(([k, v]) => h('button', { on: { click: () => { this.board.setSkin(k); close(); } } }, `${this.board.skin === k ? '● ' : '○ '}${v.name} map`)),
      h('hr'),
      h('button', { on: { click: () => { this.manual = !this.manual; localStorage.setItem('gf.manual', this.manual ? '1' : '0'); close(); this.render(); } } },
        `${this.manual ? '● ' : '○ '}Pick my own casualties`),
      h('button', { on: { click: () => { sound.on = !sound.on; if (sound.on) chime(); close(); } } }, `${sound.on ? '● ' : '○ '}Chime when it's my turn`),
      h('button', { on: { click: () => { dice3d.on = !dice3d.on; close(); } } }, `${dice3d.on ? '● ' : '○ '}Throw the dice on screen`),
      h('button', { on: { click: () => { follow.on = !follow.on; close(); if (!follow.on && this.showing) this.skipShows(); } } }, `${follow.on ? '● ' : '○ '}Show the computers' turns`),
      h('hr'),
      canInstall() ? h('button', { on: { click: () => { close(); installGame(); } } }, 'Install the game') : null,
      h('button', { on: { click: () => this.go('/') } }, 'Leave to home screen'));
    this.menuWrap.append(menu);
    setTimeout(() => document.addEventListener('click', close), 0);
  }

  renderSide() {
    const g = this.game;
    const el = clear(this.sideMain), foot = clear(this.sideFoot);
    const end = result(g);
    if (end) {
      el.append(h('div.over', h('h2', end.text), h('p.muted', `Round ${end.round}.`)));
      el.append(this.zoneCard());
      return;
    }
    if (this.showing) { el.append(...this.showPanel()); return; }
    const kept = this.keptCard();
    if (kept) el.append(kept);
    if (!this.myTurn) { el.append(this.waitingCard()); if (g.phase === 'battle') el.append(this.battleList(false)); el.append(this.zoneCard()); return; }
    const view = { purchase: () => this.purchasePanel(), combat: () => this.movePanel(), noncombat: () => this.movePanel(), battle: () => this.battlePanel(), place: () => this.placePanel() }[g.phase];
    const parts = [view?.()].flat().filter(Boolean);
    parts.splice(1, 0, ...this.riskCards()); // under the phase's name
    const total = parts.findIndex((x) => x.matches('.cart-total')), last = total < 0 ? parts.length - 1 : total; // each panel ends with its buttons
    el.append(...parts.slice(0, last));
    foot.append(...[this.riskLine(), this.toPlaceLine(), ...parts.slice(last)].filter(Boolean));
  }

  phaseHead(title, text, extra) {
    const p = this.active;
    return h('div.phase-head',
      h('div.row', this.em(p), h('h2', title)),
      h('p', text), extra);
  }

  endButton(label, action = { type: 'endPhase' }, disabled = false) {
    return h('button.btn.primary.big', { disabled, on: { click: () => this.act(action) } }, label);
  }
  undoButton() {
    const { canUndo, undoTo } = this.room, back = canUndo && undoTo && undoTo !== this.game.phase; // over the end of a phase
    return h('button.btn', { disabled: !canUndo, title: 'Undo (U)', on: { click: () => this.undo() } }, back ? `Back to ${BACK_TO[undoTo]}` : 'Undo');
  }
  /** Take back the last order; a landing that was just sent goes back whole. */
  async undo() {
    const n = this.landed?.seq === this.game.seq ? this.landed.n : 1;
    this.landed = null;
    for (let i = 0; i < n; i++) if (!await this.act({ type: 'undo' })) break;
  }

  /** For a player who was away: the seats the computer is keeping for them, and the way back in. */
  keptCard() {
    const kept = ORDER.filter((p) => this.room.room.seats[p]?.yours).map((p) => this.pn(p));
    if (!kept.length) return null;
    const names = kept.length > 1 ? `${kept.slice(0, -1).join(', ')} and ${kept.at(-1)}` : kept[0];
    return h('div.waiting.kept',
      h('div', h('b', 'Welcome back'), h('div.muted', `The computer has been playing ${names} for you while you were away.`)),
      h('button.btn.primary', { on: { click: () => this.room.send({ t: 'back' }).catch((e) => toast(e.message, 'error')) } }, `Take over ${names}`));
  }

  waitingCard() {
    const p = this.active, r = this.room.room, seat = r.seats[p];
    // An empty seat (a computer that couldn't go on gives its own up) would hold the game up: anyone here may take it.
    const send = (msg) => this.room.send(msg).catch((e) => toast(e.message, 'error'));
    const take = seat ? null : h('div.seat-acts', h('button.btn.primary', { on: { click: () => send({ t: 'claim', power: p }) } }, `Play ${this.pn(p)}`),
      r.isHost ? botPicker(p, this.pn(p), null, send) : null);
    // A player who has gone: the host can let the computer play until they are back.
    const gone = seat && !seat.bot && !seat.online && r.isHost;
    const standIn = async ({ level }) => {
      const theirs = ORDER.filter((q) => r.seats[q]?.player === seat.player).map((q) => this.pn(q));
      const names = theirs.length > 1 ? `${theirs.slice(0, -1).join(', ')} and ${theirs.at(-1)}` : theirs[0];
      if (await ask(`Let the computer play ${names} for ${seat.name}?\n\nIt plays this turn at once, and every turn after it until ${seat.name} takes over again. Its turns can't be undone.`, 'Hand over')) send({ t: 'standIn', power: p, level });
      else this.render(); // the list goes back to what it said
    };
    const playing = !seat ? 'Nobody holds this seat.' : seat.for ? `${seat.name} is playing for ${seat.yours ? 'you' : seat.for}`
      : `${seat.name} is playing${seat.online ? '' : ' (offline: they\'ll pick up when they\'re back)'}`;
    return h('div.waiting',
      h('div.row', this.em(p), h('div', h('b', `${this.pn(p)} · ${PHASE_NAMES[this.game.phase]}`),
        h('div.muted', playing))),
      take, gone ? botPicker(p, this.pn(p), null, standIn, 'Let the computer play…') : null,
      this.mine.length ? h('div.dim', `You play ${this.mine.map((q) => this.pn(q)).join(', ')}. Click any territory to inspect it.`) : h('div.dim', 'You are watching.'));
  }

  // ---------- purchase ----------
  purchasePanel() {
    const g = this.game, p = this.active, R = this.R;
    const all = economies(g, p), eco = this.eco, split = !!eco;
    const leftIn = (e) => purse(g, p, e).pus - cartCost(g, this.carts[e] ?? {});
    const pus = purse(g, p, eco).pus;
    const cost = cartCost(g, this.cart), spending = all.reduce((n, e) => n + cartCost(g, this.carts[e] ?? {}), 0);
    const left = pus - cost;
    const types = Object.keys(R.units).filter((t) => (p !== 'china' || chinaCanBuy(g, R).includes(t)) && (!R.units[t].buyers || R.units[t].buyers.includes(p)));
    const facs = p === 'china' ? [] : FAC.filter((t) => R.facilities[t] && (R.bases || !t.endsWith('base')));
    const row = (t, info, isFac) => {
      const n = this.cart[t] || 0;
      const u = R.units[t];
      return h(`div.urow${n ? '.sel' : ''}`,
        unitIcon(isFac ? ({ minor: 'factory-minor', major: 'factory-major', upgrade: 'factory-major' }[t] || t) : t, p),
        h('div.nm', info.name, h('small', isFac ? `${info.cost} PUs` : h('span.stats', `${u.cost} PUs · A${u.att} D${u.def} M${u.move}${u.hits > 1 ? ' · 2 hits' : ''}`))),
        stepper(n, { max: n + Math.floor(left / info.cost), onChange: (v) => { if (v) this.cart[t] = v; else delete this.cart[t]; this.render(); } }));
    };
    const repairs = [];
    for (const [id, z] of Object.entries(g.zones)) {
      if (z.owner !== p || p === 'china' || (split && economyOf(g, p, id) !== eco)) continue;
      for (const f of ['factory', 'airbase', 'navalbase']) if (z[f]?.dmg) repairs.push([id, f, z[f].dmg]);
    }
    const blocked = !capitalHeld(g, p, eco);
    if (blocked) repairs.length = 0;
    // The UK buys twice, once from each treasury: a tab for each, with what it has left to spend (audit D85).
    const tabs = split ? h('div.feed-tabs', all.map((e) => h(`button${e === eco ? '.on' : ''}`, { on: { click: () => { this.eco = e; this.render(); } } }, `${ecoLabel(e)}: ${leftIn(e)} PUs`))) : null;
    return [
      this.phaseHead('Purchase', split
        ? `You have two treasuries: ${all.map((e) => `${purse(g, p, e).pus} PUs in ${ECONOMY_NAMES[e]}`).join(' and ')}. Each buys units only for its own half of the empire. Units arrive in the placement phase at the end of your turn.`
        : blocked ? 'Your capital is occupied: until it is freed you can\'t buy, repair or place units.' : `You have ${pus} PUs. Units arrive in the placement phase at the end of your turn.${p !== 'china' ? '' : burmaRoadOpen(g) ? ' The Burma Road is open, so you can buy artillery.' : ' The Burma Road is cut, so you can\'t buy artillery.'}`),
      tabs,
      split && blocked ? h('div.note.bad', `${ecoCity(g, p, eco)} is occupied: until it is freed you can't buy, repair or place units in ${ECONOMY_NAMES[eco]}.`) : null,
      blocked ? null : h('div.section', h('div.ulist', types.map((t) => row(t, R.units[t], false)))),
      facs.length && !blocked ? h('div.section', h('h3', 'Facilities'), h('div.ulist', facs.map((t) => row(t, R.facilities[t], true)))) : null,
      repairs.length ? h('div.section', h('h3', 'Repairs'), ...repairs.map(([id, f, d]) => h('div.row.between',
        h('span', `${zoneName(id)} ${f === 'factory' ? 'factory' : f === 'airbase' ? 'air base' : 'naval base'}: ${d} damage`),
        h('button.btn.small', { disabled: left < 1, on: { click: () => this.act({ type: 'repair', zone: id, facility: f, amount: Math.min(d, left) }) } }, `Repair (${Math.min(d, left)} PU)`)))) : null,
      h('div.cart-total', h('span', `Spending ${cost} of ${pus}${split ? ` in ${ECONOMY_NAMES[eco]}` : ''}`), h('b.num', `${left} left`)),
      this.capacityNote(),
      h('div.actions',
        h('button.btn', { disabled: !cost, on: { click: () => { this.carts[eco] = {}; this.render(); } } }, 'Clear'),
        h('button.btn.primary.big', {
          on: {
            click: async () => {
              for (const e of all) if (!await this.act({ type: 'buy', units: this.carts[e] ?? {}, ...(e ? { economy: e } : {}) })) return;
              await this.act({ type: 'endPhase' });
            },
          },
        }, spending ? `Buy for ${spending} PUs` : 'Buy nothing')),
    ];
  }

  /** How many units this turn's factories can take, and a warning when the cart is bigger. */
  capacityNote() {
    const g = this.game, p = this.active, R = this.R, eco = this.eco;
    if (p === 'china') return null;
    const cap = placingRoom(g, p, eco);
    const waiting = Object.values(purse(g, p, eco).unplaced).reduce((a, c) => a + c, 0);
    const units = Object.entries(this.cart).filter(([t]) => R.units[t]).reduce((a, [, c]) => a + c, 0) + waiting;
    const later = [this.cart.minor || this.cart.major ? 'A new factory can place units from your next turn.' : '',
      this.cart.upgrade ? 'An upgraded factory places no more this turn than it did before.' : ''].filter(Boolean).join(' ');
    const whose = `Your factories${eco ? ` in ${ECONOMY_NAMES[eco]}` : ''}`;
    if (units <= cap) return h('p.dim', { style: 'margin:0' }, `${whose} can place ${cap} unit${cap === 1 ? '' : 's'} this turn. ${later}`);
    return h('div.note.bad', `That's ${units} units, but ${whose.replace('Y', 'y')} can place only ${cap} this turn. ${later ? `${later} ` : ''}`,
      UNPLACED_NOTE[R.unplaced] ?? UNPLACED_NOTE.keep);
  }

  // ---------- movement ----------
  /** My movable units in the selected zone, grouped. */
  groups(zid) {
    const g = this.game, p = this.active, R = this.R;
    const out = new Map();
    for (const u of g.zones[zid].units) {
      if (u.owner !== p) continue;
      const k = R.units[u.type].kind;
      let why = moveBlock(g, p, u, zid)?.[0] ?? null;
      if (why) { /* the engine's own reason */ }
      else if (k === 'land' && !u.on && u.spent >= (u.mx || R.units[u.type].move)) why = 'no moves left';
      else if (k !== 'land' && movesLeft(g, u, zid) <= 0) why = 'no moves left';
      else if (k === 'land' && u.on && u.pend) why = 'landing after sea battle';
      const key = `${u.on && k === 'land' ? 'cargo:' : ''}${u.type}${why ? '!' + why : ''}`;
      if (!out.has(key)) out.set(key, { key, type: u.type, cargo: !!(u.on && k === 'land'), why, units: [] });
      out.get(key).units.push(u);
    }
    // the first ones go first: on a ship those that must land this turn, otherwise those with the most moves left
    for (const grp of out.values()) grp.units.sort((a, b) => (grp.cargo ? !!b.loadedFrom - !!a.loadedFrom : 0) || movesLeft(g, b, zid) - movesLeft(g, a, zid));
    return [...out.values()];
  }

  selectedIds() {
    if (!this.sel.zone) return [];
    const ids = [];
    for (const grp of this.groups(this.sel.zone)) {
      if (grp.why) continue;
      const n = this.sel.pick[grp.key] ?? 0;
      ids.push(...grp.units.slice(0, n).map((u) => u.id));
    }
    return ids;
  }

  /** Zones every selected unit can reach (move, load or unload). */
  reach() {
    const from = this.sel.zone, ids = this.selectedIds();
    return shared(this.game, this.active, from, ids.map((id) => this.game.zones[from].units.find((u) => u.id === id)));
  }

  movePanel() {
    const g = this.game, p = this.active, combat = g.phase === 'combat', how = combat ? howTo(g) : null;
    const parts = [
      this.phaseHead(combat ? 'Combat move' : 'Non-combat move', combat ? how.text
        : 'Move the units that didn\'t fight, and land your planes: drag a unit to where it should go and choose how many.'),
    ];
    if (how?.peace) parts[0].classList.add('peace'); // nobody to attack: that is the first thing to see
    if (combat) parts.push(this.warSection());
    parts.push(this.boughtNote());
    if (this.sel.zone) parts.push(this.selectionCard());
    else if (!how?.peace) parts.push(h('p.dim', { style: 'margin:0' }, TOUCH ? 'Or tap a unit, then tap where it goes.' : 'Or click a unit, then click where it goes. Shift-click picks one more at a time.'));
    if (combat) parts.push(this.seaSection(), this.kamikazeNote());
    if (!combat) {
      const joins = joining(g, p).map(zoneName);
      if (joins.length) parts.push(h('div.note', `${joins.length > 1 ? `${joins.slice(0, -1).join(', ')} and ${joins.at(-1)} become` : `${joins[0]} becomes`} yours when this phase ends.`));
    }
    parts.push(h('div.actions', this.undoButton(), this.endButton(combat ? 'Done: to battle' : 'Done: place units')));
    return parts;
  }

  /**
   * Declaring war: the powers this one is at peace with, a button for each it may declare on now, and in words why
   * it can't declare on the rest yet. Shown in combat move, and in placement when a declaration is open there (the
   * United States in its turn 3, before collecting income).
   */
  warSection() {
    const g = this.game, p = this.active;
    if (!this.R.politics) return null;
    const enemies = ORDER.filter((q) => sideOf(q) !== sideOf(p) && !atWar(g, p, q));
    const why = Object.fromEntries(enemies.map((q) => [q, canDeclareWar(g, p, q)]));
    if (!enemies.length || (g.phase !== 'combat' && enemies.every((q) => why[q]))) return null;
    const reasons = [...new Set(enemies.map((q) => why[q]).filter(Boolean))];
    return h('div.section', h('h3', 'At peace with'),
      h('div.actions', enemies.map((q) => h('button.btn.small', {
        title: why[q] || `Declare war on ${this.pn(q)}`, disabled: !!why[q],
        on: { click: () => this.declareWar(q) },
      }, this.em(q), why[q] ? this.pn(q) : `War on ${this.pn(q)}`))),
      reasons.map((r) => h('p.dim', { style: 'margin:0' }, r)));
  }

  async declareWar(q) {
    const g = this.game, p = this.active;
    const also = [
      ...warGroup(g, q).filter((x) => x !== q && !atWar(g, p, x)).map((x) => `${this.pn(x)} will be at war with you too.`),
      ...warGroup(g, p).filter((x) => x !== p && !atWar(g, x, q)).map((x) => `${this.pn(x)} will be at war with ${this.pn(q)} too.`),
    ];
    return await ask([`Declare war on ${this.pn(q)}?`, also.join(' ')].filter(Boolean).join('\n\n'), 'Declare war') && this.act({ type: 'declareWar', target: q });
  }

  /**
   * The sea zones this power's ships and planes share with an enemy, and what happens in each when combat move ends.
   * Lone submarines and transports are its to attack or leave alone (audit D31); warships it fights, or moves away from (D30).
   */
  seaSection() {
    const g = this.game, p = this.active, fights = seaFights(g, p);
    if (!fights.length) return null;
    const foes = (zid) => {
      const n = {};
      for (const u of g.zones[zid].units) if (atWar(g, p, u.owner)) n[u.type] = (n[u.type] || 0) + 1;
      return unitList(g, n);
    };
    const what = (f) => (f.forced ? (f.able ? 'You attack unless you move away.' : 'Move away: nothing of yours there can attack.')
      : f.attack ? 'You attack.' : f.able ? 'You leave them alone.' : 'Nothing of yours there can attack, so you leave them alone.');
    return h('div.section', h('h3', 'Enemy ships beside yours'),
      fights.map((f) => h('div',
        h('div.row.between', h('b', zoneName(f.zone)), f.forced || !f.able ? null
          : h('button.btn.small', { on: { click: () => this.act({ type: 'seaFight', zone: f.zone, attack: !f.attack }) } }, f.attack ? 'Leave them alone' : 'Attack them')),
        h('p.dim', { style: 'margin:0' }, `${foes(f.zone)}. ${what(f)}`))));
  }

  /** Japan's kamikaze strikes, before this power's ships end combat move in a sea zone where it may use them. */
  kamikazeNote() {
    const g = this.game, p = this.active, left = kamikazesLeft(g);
    if (!left || !atWar(g, p, 'japan')) return null;
    const zones = Object.keys(g.zones).filter((z) => zone(z).kamikaze && g.zones[z].units.some((u) => u.owner === p && this.R.units[u.type].kind === 'sea'));
    if (!zones.length) return null;
    return h('div.note', `Japan has ${plural(left, 'kamikaze strike')} left. It may use them on your warships in ${orList(zones.map(zoneName))} before the battles${
      this.R.kamikazeOn === 'entry' ? '' : ', if you attack Japanese units there or land from there'}.`);
  }

  /** May these units fly a bombing raid together: bombers, and fighters to escort them (with them now, or sent ahead by another move). */
  canRaid(ids) {
    const g = this.game, p = this.active, bombs = (t) => t === 'bomber' || t === 'tactical';
    if (g.phase !== 'combat' || !ids.length) return false;
    const types = ids.map((id) => g.zones[this.sel.zone].units.find((u) => u.id === id)?.type);
    if (!types.every((t) => bombs(t) || (t === 'fighter' && this.R.raidEscorts))) return false;
    return types.some(bombs) || Object.values(g.zones).some((z) => z.units.some((u) => u.owner === p && u.raid && bombs(u.type)));
  }

  selectionCard() {
    const g = this.game, zid = this.sel.zone, p = this.active, R = this.R;
    const groups = this.groups(zid);
    const movable = groups.filter((x) => !x.why);
    const ids = this.selectedIds();
    const card = this.zoneCard(zid);
    if (!groups.length) return card;
    const list = h('div.ulist', groups.map((grp) => {
      const n = this.sel.pick[grp.key] ?? 0;
      return h(`div.urow${n ? '.sel' : ''}`,
        unitIcon(grp.type, p),
        h('div.nm', `${R.units[grp.type].name}${grp.cargo ? ' (aboard)' : ''}`, h('small', grp.why ? grp.why : `${grp.units.length} here · ${movesLeft(g, grp.units[0], zid)} move${movesLeft(g, grp.units[0], zid) === 1 ? '' : 's'} left`)),
        grp.why ? h('span.ct.dim', grp.units.length) : stepper(n, { max: grp.units.length, onChange: (v) => { this.sel.pick[grp.key] = v; this.render(); } }));
    }));
    card.append(...[h('h3', 'Your units'), list,
      movable.length ? h('div.actions',
        h('button.btn.small', { on: { click: () => { for (const x of movable) this.sel.pick[x.key] = x.units.length; this.render(); } } }, 'All'),
        h('button.btn.small', { on: { click: () => { this.sel.pick = {}; this.render(); } } }, 'None')) : null,
      this.canRaid(ids) ? h('label.check', h('input', { type: 'checkbox', checked: this.raid, on: { change: (e) => { this.raid = e.target.checked; } } }),
        `Bombing raid on factories${this.R.bases ? ' and bases' : ''}${ids.some((id) => g.zones[zid].units.find((u) => u.id === id)?.type === 'fighter') ? ', fighters as escorts' : ''}`) : null,
      ids.length ? this.destinationList(ids) : null].filter(Boolean)); // native append would print null
    return card;
  }

  /** Where the picked units can go, by name: the same as clicking the place on the map, which is fiddly where Europe is crowded. */
  destinationList(ids) {
    const g = this.game, { foes, rest } = sortReach(g, this.active, this.reach());
    const n = plural(ids.length, 'unit');
    if (!foes.length && !rest.length) return h('p.dim', { style: 'margin:0' }, `${n} selected. There is nowhere they can all go together.`);
    const go = (id, cls) => h(`button.dest${cls}`, {
      on: { click: () => { this.board.point(null); this.clickZone(id); }, pointerenter: () => this.board.point(id), pointerleave: () => this.board.point(null), focus: () => this.board.point(id), blur: () => this.board.point(null) },
    }, zoneName(id));
    return h('div.dests', h('p.dim', { style: 'margin:0' }, `${n} selected. Click where they go, on the map or here.`),
      foes.length ? h('div.dest-row', h('span.dest-kind', 'Attack'), foes.map((id) => go(id, '.foe'))) : null,
      rest.length ? h('div.dest-row', foes.length ? h('span.dest-kind', 'Move') : null, rest.map((id) => go(id, ''))) : null);
  }

  // ---------- battles ----------
  battlePanel() {
    const g = this.game;
    const open = Object.values(g.battles).filter((x) => x.status !== 'done').length;
    return [
      this.phaseHead('Battles', open ? `${plural(open, 'battle')} to fight. ${this.R.battleOrder ? 'Bombing raids first, then landings with their sea battles, then the rest.' : 'Sea battles before the landings that depend on them.'}` : 'All battles fought.'),
      this.battleList(true),
      this.boughtNote(),
      h('div.actions', this.room.canUndo ? this.undoButton() : null, open ? h('p.next', 'The non-combat move comes next, once every battle is fought.') : this.endButton('Done: non-combat move')),
    ];
  }

  battleList(clickable) {
    const g = this.game;
    const list = Object.entries(g.battles);
    if (!list.length) return null;
    return h('div.battles', list.map(([id, b]) => {
      const locked = battleBlock(g, b);
      const kind = b.kind === 'raid' ? 'Bombing raid' : b.kind === 'sea' ? 'Sea battle' : 'Land battle';
      const status = b.status === 'done' ? (b.result === 'attacker' ? 'won' : b.result === 'retreat' ? 'retreated' : b.result === 'defender' ? 'lost' : 'ended') : locked ? (b.deps?.some((d) => g.battles[d]?.status !== 'done') ? 'waits for the sea battle' : 'waits its turn') : b.round ? `round ${b.round}` : 'ready';
      return h(`button.battle-item${b.status === 'done' ? '.done' : ''}${locked ? '.locked' : ''}${id === this.sceneBattle() ? '.on' : ''}`, {
        title: locked || '',
        on: {
          // the player opens a battle to fight it; anyone else opens it to watch
          click: () => { if (clickable) this.battleId = id; else { this.watchId = id; this.watchClosed = null; } this.board.bringIntoView(b.zone); this.render(); },
          mouseenter: () => this.board.setHighlights({ ...this.board.hl, selected: b.zone }),
        },
      }, h('b', zoneName(b.zone)), h('small', status), h('small', kind));
    }));
  }

  /**
   * A battle shown full-size over the map: the attackers and defenders face each other with their hit
   * numbers, this round's dice sit between them, and the buttons below offer only what the rules allow now.
   * Players who aren't fighting see the same scene without the buttons.
   */
  battleScene(id, b, canAct) {
    const g = this.game, R = this.R;
    const att = attackers(g, b).filter((u) => !u.dead), def = defenders(g, b).filter((u) => !u.dead);
    const pend = canAct ? b.pending : null;
    if (!pend || this.casPickFor !== `${id}:${b.round}:${pend.step}`) { this.casPick = {}; this.casPickFor = pend ? `${id}:${b.round}:${pend.step}` : null; }
    const picks = this.casPick, pools = new Map(); // what a stepper picks from: its key -> the units
    const due = this.roll?.id === id ? this.roll.due : null; // dice still in the air: nothing they decide is told yet
    const tiles = (units, who, pickable) => {
      const byType = new Map();
      for (const u of units) {
        const key = `${u.owner}|${u.type}|${u.dmg ? 'd' : ''}`;
        if (!byType.has(key)) byType.set(key, []);
        byType.get(key).push(u);
      }
      if (!byType.size) return h('p.dim.none-left', 'None left');
      return h('div.tiles', [...byType.values()].map((us) => {
        const u = us[0], st = R.units[u.type];
        const key = `${u.type}|${u.dmg ? 'd' : ''}`;
        const n = picks[key] || 0;
        if (pickable) pools.set(key, us);
        const v = airBattle ? 1 : 0; // in the air battle before a raid every plane hits on a 1
        return h(`div.tile${u.dmg ? '.damaged' : ''}${n ? '.picked' : ''}`, { style: `--pc:${POWERS[u.owner]?.color ?? '#b9ad8f'}` },
          unitIcon(u.type, u.owner === 'neutral' ? null : u.owner, 'big'),
          h('div.tile-nm', h('b.num', us.length), h('span', st.name)),
          v ? h('small.need', hitsOn(v)) : null,
          u.dmg ? h('small.dmg', 'Damaged') : null,
          pickable ? stepper(n, { max: most(n, us.length * ((st.hits || 1) - (u.dmg || 0))), onChange: (x) => { picks[key] = x; this.render(); } }) : null);
      }));
    };
    const owners = (units) => [...new Set(units.map((u) => u.owner))];
    // who defended, even once they're all gone (the dead are counted in b.lost)
    const defOwners = b.kind === 'raid' ? [g.zones[b.zone].owner].filter(Boolean)
      : owners([...defenders(g, b), ...(b.lost || []).filter((x) => x.owner === 'neutral' || (POWERS[x.owner] && sideOf(x.owner) !== sideOf(b.attacker)))]);
    // Only a raid is laid out with these; a battle is a face-off (faceoff.js).
    const force = (who, ps, title, units, pickable, extra) => h(`section.force.${who}`, { style: `--pc:${POWERS[ps[0]]?.color ?? '#b9ad8f'}` },
      h('header', h('div.ems', ps.filter((q) => POWERS[q]).map((q) => this.em(q))), h('div', h('h3', title), h('small', who === 'att' ? 'Attacking' : 'Defending'))),
      extra ?? tiles(units, who, pickable));

    // this round's dice, and a line for each round before it
    const need = pend ? pend.suggested.length : 0;
    const picked = Object.values(picks).reduce((a, x) => a + x, 0);
    const most = (n, all) => Math.min(all, n + Math.max(0, need - picked)); // no more losses than the hits call for
    const rolls = b.rolls.map((r, i) => ({ ...r, dice: r.dice.map((d, j) => ({ ...d, k: `${i}:${j}` })) })).filter((r) => r.round === b.round);
    const landed = (r) => !r.dice.some((d) => due?.has(d.k));
    const isDamage = (r) => r.label.startsWith('Bomb damage');
    const isHit = (r, d) => !isDamage(r) && d.r <= d.v;
    const tray = rolls.length ? rolls.map((r) => h(`div.roll.${r.side}`,
      h('p.roll-head', h('small', r.label === 'Defence' ? r.label : `${r.side === 'att' ? this.pa(b.attacker) : 'Defence'} · ${r.label}`),
        isDamage(r) || !landed(r) ? null : h('b', plural(r.dice.filter((d) => isHit(r, d)).length, 'hit'))),
      diceGroups(r.dice).map((x) => h('div.dgroup',
        h('p', h('b', x.type === 'aa' ? 'AA Gun' : R.units[x.type]?.name ?? x.type), isDamage(r) ? null : ` ${hitsOn(x.v)}`),
        h('div.dice', x.dice.map((d) => rolled(d, isDamage(r) ? 6 : d.v, r.side, due))))))) : [h('p.dim', b.kind === 'raid' ? (def.length ? 'Fighters rise to meet the raid.' : 'The bombers are over the target.') : 'No dice rolled yet.')];
    const earlier = [];
    const suicide = b.round ? b.rolls.find((r) => r.round === 0) : null; // the strikes before the battle (audit D48)
    if (suicide) earlier.push(h('li', `${suicide.label}: ${plural(suicide.dice.filter((d) => isHit(suicide, d)).length, 'hit')} of ${suicide.dice.length}`));
    for (let n = 1; n < b.round; n++) {
      const sum = (side) => b.rolls.filter((r) => r.round === n && r.side === side).reduce((a, r) => a + r.dice.filter((d) => isHit(r, d)).length, 0);
      earlier.push(h('li', `Round ${n}: ${this.pa(b.attacker)} ${plural(sum('att'), 'hit')}, defence ${plural(sum('def'), 'hit')}`));
    }

    const locked = battleBlock(g, b);
    const retreats = b.status === 'decide' ? retreatOptions(g, b) : [];
    const subs = b.status !== 'done' && att.some((u) => u.type === 'submarine') && !def.some((u) => u.type === 'destroyer')
      && (!R.submergeAfterRound || b.status === 'decide');
    // Planes may leave a landing after a round while the troops from the sea fight on, and so may what came by land (audit D51).
    const onLand = att.filter((u) => R.units[u.type].kind === 'land'), landing = b.kind === 'land' && onLand.some((u) => u.amph);
    const planesOut = landing && b.status === 'decide' && !(R.overlandRetreat && onLand.some((u) => !u.amph)) && att.some((u) => R.units[u.type].kind === 'air');
    const airOnly = b.status === 'decide' && att.length && att.every((u) => R.units[u.type].kind === 'air');
    const buildIds = () => {
      const ids = [];
      for (const [key, n] of Object.entries(picks)) {
        const pool = pools.get(key) ?? [];
        let left = n;
        for (const u of pool) if (left > 0) { ids.push(u.id); left--; }
        for (const u of pool) if (left > 0 && (R.units[u.type].hits || 1) - (u.dmg || 0) > 1) { ids.push(u.id); left--; }
      }
      return ids;
    };
    const kindName = b.kind === 'raid' ? 'Bombing raid' : b.kind === 'sea' ? 'Sea battle' : 'Land battle';
    const resultText = {
      attacker: b.kind === 'land' && g.zones[b.zone].owner && sideOf(g.zones[b.zone].owner) === sideOf(b.attacker) ? `Victory: ${zoneName(b.zone)} is taken` : 'Victory',
      defender: 'The defenders hold', retreat: 'The attack is called off', stalemate: 'Stalemate: neither side can hurt the other', draw: 'Both sides are wiped out',
    }[b.result] ?? 'Battle over';
    const close = () => { if (canAct) this.battleId = null; this.watchClosed = id; this.render(); };
    const nextOpen = Object.entries(g.battles).find(([k, x]) => k !== id && x.status !== 'done' && !battleBlock(g, x));
    // A raid with several targets and several bombers: the player splits them (audit D50). To begin with, all go for the first they can bomb.
    const targets = b.kind === 'raid' ? Object.keys(FACILITY).filter((t) => g.zones[b.zone][t]) : [];
    const bombers = b.kind === 'raid' ? att.filter((u) => u.type !== 'fighter') : [];
    const canBomb = (type, t) => type === 'bomber' || t !== 'factory';
    const airBattle = b.kind === 'raid' && !b.round && def.length > 0;
    const splitting = canAct && !locked && !pend && !airBattle && b.status !== 'done' && targets.length > 1 && bombers.length > 1;
    const bomberTypes = [...new Set(bombers.map((u) => u.type))], over = (type) => bombers.filter((u) => u.type === type).length;
    if (splitting && this.raidPickFor !== `${id}:${b.round}`) {
      this.raidPickFor = `${id}:${b.round}`;
      this.raidPick = {};
      for (const type of bomberTypes) (this.raidPick[targets.find((t) => canBomb(type, t))] ??= {})[type] = over(type);
    }
    const unsent = (type) => over(type) - targets.reduce((n, t) => n + (this.raidPick[t]?.[type] || 0), 0);

    let status;
    if (due) status = h('p.dim', { 'aria-live': 'polite' }, this.roll.side === 'att' ? `${this.pn(b.attacker)} rolls…` : 'The defence rolls back…');
    else if (b.status === 'done') status = h(`div.verdict${b.result === 'attacker' ? '.won' : ''}`, resultText);
    else if (pend) status = h('div.note', `Choose ${plural(need, 'casualty', 'casualties')} (${picked} chosen).${pend.groups.some((x) => x.kind.startsWith('t:')) ? ' AA hits only take planes of the type they were fired at.' : pend.groups.some((x) => x.kind !== 'any') ? ' Sub hits can\'t take planes; AA hits only take planes.' : ''}`);
    else if (locked) status = h('p.dim', locked);
    else if (b.standoff) status = h('p.dim', 'Only transports are left on both sides. Stay here, or pull back.');
    else if (splitting) status = h('p.dim', bomberTypes.some(unsent) ? 'Give every bomber a target.' : 'Choose what each bomber goes for.');
    else if (b.kind === 'raid' && b.status === 'decide') status = h('p.dim', 'The air battle is over. The bombers go on to their target.');
    else if (b.status === 'decide') status = h('p.dim', `Round ${b.round} fought. Fight on${retreats.length || planesOut || airOnly ? ', or pull back' : ''}.`);
    else status = h('p.dim', canAct ? 'Ready when you are.' : `Waiting for ${this.pn(b.attacker)} to roll.`);

    const actions = [];
    if (due) actions.push(h('button.btn', { on: { click: () => { this.roll.skip = true; skipThrow(); } } }, 'Skip the dice'));
    else if (canAct && b.status === 'done') {
      actions.push(nextOpen
        ? h('button.btn.primary.big', { on: { click: () => { this.battleId = nextOpen[0]; this.board.bringIntoView(nextOpen[1].zone); this.render(); } } }, `Next battle: ${zoneName(nextOpen[1].zone)}`)
        : h('button.btn.primary.big', { on: { click: close } }, 'Back to the map'));
    } else if (canAct && pend) {
      actions.push(h('button.btn', { on: { click: () => this.act({ type: 'battle', id, step: 'casualties', ids: 'auto' }) } }, 'Choose for me'),
        h('button.btn.primary.big', { disabled: picked !== need, on: { click: () => this.act({ type: 'battle', id, step: 'casualties', ids: buildIds() }) } }, 'Confirm losses'));
    } else if (canAct && !locked) {
      if (b.kind === 'raid') {
        const go = (label, extra, disabled = false) => actions.push(h('button.btn.primary.big', { disabled, on: { click: () => this.act({ type: 'battle', id, step: 'fire', manual: this.manual, ...extra }) } }, label));
        if (airBattle) go('Fight the air battle');
        else if (splitting) go('Drop the bombs', { targets: this.raidPick }, bomberTypes.some(unsent));
        else for (const t of targets.filter((x) => bombers.some((u) => canBomb(u.type, x)))) go(`Bomb the ${FACILITY[t]}`, { target: t });
        if (!actions.length) go('Call off the raid');
      } else {
        actions.push(h('button.btn.primary.big', { on: { click: () => this.act({ type: 'battle', id, step: 'fire', manual: this.manual }) } }, b.standoff ? 'Stay here' : b.round ? 'Fight another round' : 'Roll the dice'));
        if (subs) actions.push(h('button.btn', { on: { click: () => this.act({ type: 'battle', id, step: 'submerge' }) } }, 'Submerge subs'));
        for (const z of retreats) actions.push(h('button.btn', { on: { click: async () => await ask(landing ? `Retreat your planes and the units that came by land to ${zoneName(z)}?\n\nWhat came by sea fights on.` : `Retreat everything to ${zoneName(z)}?`, 'Retreat') && this.act({ type: 'battle', id, step: 'retreat', to: z }) } }, `Retreat to ${zoneName(z)}`));
        if (planesOut) actions.push(h('button.btn', { on: { click: () => this.act({ type: 'battle', id, step: 'retreat', air: true }) } }, 'Pull the planes out'));
        else if (airOnly && !retreats.length) actions.push(h('button.btn', { on: { click: () => this.act({ type: 'battle', id, step: 'retreat' }) } }, 'Call off the air attack'));
      }
    }

    const byOwner = Object.entries((b.lost || []).reduce((m, x) => { ((m[x.owner] ||= {})[x.type] = (m[x.owner][x.type] || 0) + 1); return m; }, {}));
    const off = due ? [] : landingsOff(g, b), sunk = due ? '' : drowned(g, b);
    const lost = byOwner.length && !due ? h('div.lost', h('b', b.status === 'done' ? 'Lost' : 'Lost so far'),
      byOwner.map(([o, ts]) => h('span.lost-of', { role: 'img', 'aria-label': `${this.pa(o)}: ${unitList(g, ts)}`, title: `${this.pa(o)}: ${unitList(g, ts)}` }, POWERS[o] ? this.em(o) : null,
        Object.entries(ts).map(([type, n]) => h('span', unitIcon(type, POWERS[o] ? o : null), h('b.num', `×${n}`)))))) : null;
    const failed = sunk || off.length ? h('p.failed', [sunk, off.length ? `Nobody lands in ${off.map(zoneName).join(' or ')} from here.` : ''].filter(Boolean).join(' ')) : null;
    const split = splitting ? targets.map((t) => h('div.ulist', h('h3', `${FACILITY[t][0].toUpperCase()}${FACILITY[t].slice(1)}`),
      bomberTypes.filter((type) => canBomb(type, t)).map((type) => {
        const n = this.raidPick[t]?.[type] || 0;
        return h(`div.urow${n ? '.sel' : ''}`, unitIcon(type, b.attacker), h('div.nm', R.units[type].name, h('small', `${unsent(type)} without a target`)),
          stepper(n, { max: n + unsent(type), onChange: (x) => { (this.raidPick[t] ??= {})[type] = x; this.render(); } }));
      }))) : null;
    const target = b.kind === 'raid' ? h('div', def.length ? tiles(def, 'def') : null, split, h('div.raid-target', unitIcon(g.zones[b.zone].factory?.size === 'major' ? 'factory-major' : 'factory-minor', g.zones[b.zone].owner, 'big'),
      h('p', R.sbr === 'treasury' ? `Each hit costs ${this.pn(g.zones[b.zone].owner)} PUs, up to ${zone(b.zone).value ?? 0} this turn.` : 'Bombs damage the facility.'))) : null;

    // The face-off: each side's units in rows by the number they hit on, their dice beside them.
    const face = () => {
      const now = lineUp(g, b);
      // this round's losses: those already off the board, and those hit but still on it while the attacker picks
      const fell = [...(b.lost || []).filter((x) => x.round === b.round), ...[...attackers(g, b), ...defenders(g, b)].filter((u) => u.dead)];
      // rolls from before dice carried their owner (2026-12-22): the first on that side with such a unit
      const whose = (who, type) => (who === 'att' ? b.attacker : [...now.def.map((x) => x.u), ...(b.lost || [])].find((x) => x.type === type && x.owner !== b.attacker)?.owner);
      const thrown = (who) => rolls.filter((r) => r.side === who).map((r) => ({ ...r, dice: r.dice.map((d) => ({ ...d, owner: d.owner ?? whose(who, d.type) })) }));
      const side = (who) => sideLines({ now: now[who], rolls: thrown(who), lost: fell, perUnit: (type) => (who === 'att' && R.units[type]?.dice) || 1 });
      const total = (who) => {
        const mine = rolls.filter((r) => r.side === who && landed(r)), hits = (r) => r.dice.filter((d) => isHit(r, d)).length;
        if (!mine.length) return null;
        return h('div.fhits', h('b', plural(mine.reduce((n, r) => n + hits(r), 0), 'hit')), mine.length > 1 ? h('small', mine.map((r) => `${r.label}: ${hits(r)}`).join(' · ')) : null);
      };
      const head = (who, ps, title) => h(`header.fhead.${who}`, { style: `--pc:${POWERS[ps[0]]?.color ?? '#b9ad8f'}` },
        h('div.ems', ps.filter((q) => POWERS[q]).map((q) => this.em(q))), h('div', h('h3', title), h('small', who === 'att' ? 'Attacking' : 'Defending')), total(who));
      const chance = b.status === 'done' || pend || due || b.standoff ? null : oddsChip(this.odds.of(g, id), this.pn(b.attacker), b.kind === 'land');
      const pick = (l, who) => {
        if (!pend || who !== 'att' || !l.units.length) return null;
        const key = `${l.owner}|${l.type}|${l.v}|${l.dmg}`;
        pools.set(key, l.units);
        return stepper(picks[key] || 0, { max: most(picks[key] || 0, l.units.length * ((R.units[l.type].hits || 1) - (l.dmg || 0))), onChange: (x) => { picks[key] = x; this.render(); } });
      };
      return h(`div.field.face${due ? '.rolling' : ''}`,
        h('div.fheads', head('att', [b.attacker], this.pn(b.attacker)), h('div.fmid', chance ?? h('span.vs', 'vs')),
          head('def', defOwners.length ? defOwners : ['neutral'], defOwners.length ? defOwners.map((q) => this.pn(q)).join(' & ') : 'Defenders')),
        faceRows(battleRows(side('att'), side('def')), { R, due, extra: due ? null : pick, aboard: cargoOf(g, b.zone) }),
        earlier.length ? h('ul.earlier', earlier) : null);
    };
    return h('div.scene-card', { role: 'dialog', 'aria-label': `${kindName}: ${zoneName(b.zone)}` },
      h('header.scene-head',
        blades(),
        h('div.ttl', h('small', `${kindName}${b.round ? ` · round ${b.round}` : ''}`), h('h2', zoneName(b.zone))),
        h('button.btn.ghost', { on: { click: close } }, 'Back to the map')),
      b.kind !== 'raid' ? face() : h('div.field',
        force('att', [b.attacker], this.pn(b.attacker), att.filter((u) => u.type !== 'aa'), !!pend), // an AA gun never attacks: one here was just captured
        h('div.tray', ...tray, earlier.length ? h('ul.earlier', earlier) : null),
        force('def', defOwners.length ? defOwners : ['neutral'], defOwners.length ? defOwners.map((q) => this.pn(q)).join(' & ') : 'Defenders', def, false, target)),
      h('footer.scene-foot', h('div.status', status, failed, lost),
        h('div.actions', actions),
        canAct && !due && b.status !== 'done' ? h('label.check', h('input', { type: 'checkbox', checked: this.manual, on: { change: (e) => { this.manual = e.target.checked; localStorage.setItem('gf.manual', this.manual ? '1' : '0'); } } }), 'Let me pick my own casualties') : null));
  }

  /** Which battle the scene shows: the one the player opened, else the one last fought (what a watcher follows). */
  sceneBattle() {
    const g = this.game;
    if (!g || g.phase !== 'battle') return null;
    if (this.myTurn && this.battleId && g.battles[this.battleId]) return this.battleId;
    return this.watchId && this.watchId !== this.watchClosed && g.battles[this.watchId] ? this.watchId : null;
  }

  renderScene() {
    const id = this.sceneBattle();
    if (!id) { this.scene.hidden = true; clear(this.scene); this.sceneFor = null; return; }
    const card = this.battleScene(id, this.game.battles[id], this.myTurn);
    const same = this.sceneFor === id, at = same ? this.scene.querySelector('.field')?.scrollTop : 0;
    if (!same) { card.classList.add('enter'); warm(); } // the entrance plays once per battle opened
    this.sceneFor = id;
    clear(this.scene).append(card);
    this.scene.hidden = false;
    if (at) card.querySelector('.field').scrollTop = at; // picking a casualty at the foot of a long list mustn't jump back to its top
  }

  // ---------- placement ----------
  /** In the phases before placing: what was bought is not on the map yet, and when it will be. */
  boughtNote() {
    const list = waiting(this.game, this.active);
    if (!list.length) return null;
    return h('div.bought', h('h3', 'Bought, not on the map yet'),
      h('div.bought-row', list.map((x) => h('span', { title: (this.R.units[x.type] ?? this.R.facilities[x.type]).name }, unitIcon(boughtIcon(x.type), this.active), x.n))),
      h('p', 'You choose where they go in the last step of your turn, Place units.'));
  }
  /** Over the button that ends the turn: how many still wait. */
  toPlaceLine() {
    if (this.game.phase !== 'place') return null;
    const list = waiting(this.game, this.active), n = list.reduce((a, x) => a + x.n, 0);
    if (!n) return null;
    const none = list.every((x) => !placeSpots(this.game, this.active, x.type, x.eco).size);
    return h('p.todo-line', none ? `${plural(n, 'unit')} with no room left this turn` : `${plural(n, 'unit')} still to place`);
  }
  /** What has been placed this turn, and where: each place can be shown on the map. */
  placedCard() {
    const list = Object.entries(placedNow(this.game));
    if (!list.length) return null;
    return h('section.placed', h('h3', 'Placed this turn'), list.map(([id, by]) => h('div.risk-row', h('b', zoneName(id)), h('span', countWords(this.game, by)),
      h('button.btn.small', { type: 'button', 'aria-label': `Show ${zoneName(id)}`, on: { click: () => { this.board.centerOn(id, Math.max(this.board.cam.k, this.board.minK() * 2.6)); this.board.point(id); } } }, 'Show'))));
  }
  /** As placing begins, have the places in view: the map may still be where the last battle was. */
  showPlaces() {
    if (!this.myTurn) return;
    const g = this.game, p = this.active, ids = [...new Set(waiting(g, p).flatMap((x) => [...placeSpots(g, p, x.type, x.eco).keys()]))], lands = ids.filter((id) => !isSeaZone(id));
    if (ids.length && (!this.board.lod || !this.board.sees(ids))) this.board.show(lands.length ? lands : ids, this.board.minK() * 4.5);
  }
  /** Choose how many go in this place: of the kind picked all there is room for, and any other kind that can go there too. One unit on its own just goes. */
  async openPut(zone, at, touch) {
    const g = this.game, p = this.active, eco = this.placeEco, rows = putRows(g, p, eco, zone, { [this.placeType]: Infinity });
    if (!rows.some((r) => r.max > 0)) { toast(whyNotThere(g, p, eco, this.placeType, zone) ?? 'There is no room there.', 'error'); return; }
    if (rows.length === 1 && rows[0].have === 1) { await this.act(putOrder(zone, eco, rows)); return; }
    this.put = { zone, eco, at, want: Object.fromEntries(rows.map((r) => [r.type, r.n])) };
    this.render();
    this.howMany.focus(touch, this.placeType);
  }
  /** Row `key` becomes n; null takes everything there is room for. */
  setPut(key, n) {
    const { put } = this;
    if (key === null) put.want = Object.fromEntries(put.rows.map((r) => [r.type, r.have]));
    else put.want = { ...put.want, [key]: Math.max(put.rows.length > 1 ? 0 : 1, Math.min(put.rows.find((r) => r.key === key).max, n)) };
    this.render();
  }
  async sendPut() {
    const { zone, eco, rows } = this.put;
    this.put = null;
    this.howMany.hide();
    if (!await this.act(putOrder(zone, eco, rows))) this.render();
  }
  renderPut() {
    const g = this.game, p = this.active, d = this.put;
    const rows = d.rows = putRows(g, p, d.eco, d.zone, d.want);
    if (!rows.some((r) => r.max > 0)) { this.put = null; this.howMany.hide(); return; }
    d.want = Object.fromEntries(rows.map((r) => [r.type, r.n]));
    const full = rows.find((r) => r.max < r.have), from = full && placeSpots(g, p, full.type, d.eco).get(d.zone), out = from && factoryOutput(g, from), left = from && out - (g.turnInfo.placedAt[from] || 0);
    this.howMany.show({ kind: 'move', title: `Place in ${zoneName(d.zone)}`, order: putWords(g, d.zone, rows), raid: null, steps: null, ways: null, against: '', warn: '', behind: '',
      note: from ? `The factory in ${zoneName(from)} can take ${left === out ? out : `${left} more`} this turn.` : '',
      rows: rows.map((r) => ({ key: r.key, name: (this.R.units[r.type] ?? this.R.facilities[r.type]).name, icon: unitIcon(boughtIcon(r.type), p), n: r.n, max: r.max })) });
    this.placeDrop();
  }
  /** A kind of unit is dragged from the list onto the map. */
  dragBought(e, eco, type) {
    if (e.button !== 0 || e.pointerType === 'touch') return; // a finger scrolls the list: tap the unit, then the place
    const x0 = e.clientX, y0 = e.clientY, stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); };
    const move = (m) => {
      if (Math.abs(m.clientX - x0) + Math.abs(m.clientY - y0) < 6) return;
      stop();
      if (!this.myTurn || this.game.phase !== 'place') return;
      this.placeType = type; this.placeEco = eco; this.put = null;
      this.render();
      const g = this.game, p = this.active, spots = placeSpots(g, p, type, eco), n = purse(g, p, eco).unplaced[type];
      this.board.bring({
        ghost: h('div.carry-pcs', h('span', unitIcon(boughtIcon(type), p), h('b.num', n))),
        aim: (z) => (spots.has(z) ? { kind: 'move', text: `Place in ${zoneName(z)}` } : { kind: 'no', text: 'Not here: the places are outlined' }),
        drop: (z, up) => { if (spots.has(z)) this.openPut(z, this.board.toMap(up.clientX, up.clientY), false); else toast(whyNotThere(g, p, eco, type, z), 'error'); },
      }, m);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', stop);
  }
  placePanel() {
    const g = this.game, p = this.active, R = this.R;
    const all = economies(g, p), split = !!all[0];
    const types = all.flatMap((e) => Object.keys(purse(g, p, e).unplaced).map((t) => [e, t])); // each kind of unit, by the treasury that bought it
    const inc = incomeFor(g, p);
    const bonuses = bonusStatus(g, p);
    if (this.placeType && !purse(g, p, this.placeEco).unplaced[this.placeType]) this.placeType = null;
    if (!this.placeType && types.length) [this.placeEco, this.placeType] = types[0];
    const row = ([e, t]) => {
      const info = R.units[t] || R.facilities[t];
      const spots = placeSpots(g, p, t, e);
      return h(`div.urow.click.drag${this.placeType === t && this.placeEco === e ? '.sel' : ''}`, { on: { pointerdown: (ev) => this.dragBought(ev, e, t), click: () => { this.placeType = t; this.placeEco = e; this.put = null; this.render(); } } },
        unitIcon(boughtIcon(t), p),
        h('div.nm', info.name, h('small', spots.size ? `${spots.size} place${spots.size === 1 ? '' : 's'} to put it` : 'nowhere to place it now')),
        h('span.ct.num', purse(g, p, e).unplaced[t]));
    };
    const rows = (e) => types.filter((x) => x[0] === e).map(row);
    const factories = Object.entries(g.zones).filter(([id, z]) => z.owner === p && z.factory && g.turnInfo.heldAtStart.includes(id));
    const capacity = (e) => {
      const list = factories.filter(([id]) => !split || economyOf(g, p, id) === e);
      return list.length ? h('div.section', h('h3', `Factory capacity${split ? `: ${ecoLabel(e)}` : ''}`), h('div.chips', list.map(([id]) => h('span.chip', `${zoneName(id)} ${factoryOutput(g, id) - (g.turnInfo.placedAt[id] || 0)}/${factoryOutput(g, id)}`)))) : null;
    };
    const line = (text, n, on = true) => h('div.row.between', h('span', { class: on ? '' : 'dim' }, text), h('b.num', { class: on ? '' : 'dim' }, n));
    const risk = inc.convoys.most; // what enemy ships may still take from it (audit D84)
    return [
      this.phaseHead('Place units', !types.length ? (g.turnInfo.placed?.length ? 'Everything you bought is on the map.' : 'You bought nothing to place.')
        : `${TOUCH ? 'Tap a unit, then tap an outlined place' : 'Drag a unit onto an outlined place, or click it and then the place'}, and choose how many. Ships go in the sea beside a factory.`),
      this.warSection(),
      ...all.flatMap((e) => [
        split && rows(e).length ? h('div.section', h('h3', `Bought in ${ECONOMY_NAMES[e]}`), h('div.ulist', rows(e))) : null,
        !split && types.length ? h('div.ulist', rows(e)) : null,
        capacity(e),
      ]),
      this.placedCard(),
      h('div.section', h('h3', 'Income'),
        inc.parts.map((x) => line(`Territory${split ? ` in ${ECONOMY_NAMES[x.economy]}` : ''}`, x.base)),
        ...bonuses.map((x) => line(`${x.text}${x.economy && split ? ` (${ecoLabel(x.economy)})` : ''}`, x.met ? `+${x.pu}` : `(${x.pu}${x.each ? ' each' : ''})`, x.met)),
        houseRules(g.rules, g.options).includes('no national objectives') ? h('p.dim', { style: 'margin:0' }, 'House rule: this game has no national objectives.') : null,
        inc.parts.filter((x) => x.blocked).map((x) => h('div.note.bad', split ? `${ecoCity(g, p, x.economy)} is occupied: no income in ${ECONOMY_NAMES[x.economy]} this turn.` : 'Capital occupied: no income this turn.')),
        risk ? h('div.note.bad', `Enemy ships in convoy zones (${inc.convoys.raids.map((r) => zoneName(r.zone)).join(', ')}) may cost you up to ${risk} PUs as you collect.`) : null),
      types.length ? h('p.dim', { style: 'margin:0' }, UNPLACED_NOTE[R.unplaced] ?? UNPLACED_NOTE.keep) : null,
      h('div.actions', this.undoButton(), this.endButton(`End turn: collect ${risk ? 'up to ' : ''}${inc.parts.map((x) => x.total).join(' + ')} PUs`)),
    ];
  }

  // ---------- zones ----------
  zoneCard(zid = this.sel.zone) {
    if (!zid) return h('p.dim', 'Click a territory or sea zone to see what\'s there.');
    const g = this.game, z = g.zones[zid], info = zone(zid), R = this.R;
    const sea = isSeaZone(zid);
    const chips = [], status = sea ? null : landStatus(g, zid);
    if (sea) for (const m of seaMarks(g).get(zid) ?? []) chips.push(h(`span.chip${m.raided?.length ? '.warn' : ''}`, markText(m, (o) => this.pa(o))));
    if (!sea) {
      chips.push(h('span.chip', status === 'impassable' ? 'No unit can enter' : `${info.value || 0} PU`));
      if (info.vc) chips.push(h('span.chip.vc', `Victory city: ${info.vc}`));
      if (info.capital) chips.push(h('span.chip', `${this.pa(info.capital)} capital`));
      for (const q of ORDER) if (capitalFor(g, q, zid) && zid !== capitalZone(q)) chips.push(h('span.chip', `${this.pa(q)} capital in ${ECONOMY_NAMES[capitalFor(g, q, zid)]}`));
      if (z.owner && economies(g, z.owner)[0] && info.value) chips.push(h('span.chip', `Pays the ${ecoLabel(economyOf(g, z.owner, zid))} treasury`));
      if (R.victoryPoints && info.pointCity) chips.push(h('span.chip.vc', `Victory city: ${info.pointCity}`));
      if (R.victoryPoints && OIL.includes(zid)) chips.push(h('span.chip', 'Oil territory'));
      if (R.victoryPoints && RESOURCES.includes(zid)) chips.push(h('span.chip', 'Resource territory'));
      if (BURMA_ROAD.includes(zid)) chips.push(h('span.chip', `Burma Road: ${burmaRoadOpen(g) ? 'open' : 'cut'}`));
      if (z.factory) chips.push(h('span.chip', `${z.factory.size === 'major' ? 'Major' : 'Minor'} factory${z.factory.dmg ? ` (${z.factory.dmg} dmg)` : ''}`));
      if (z.airbase) chips.push(h('span.chip', `Air base${z.airbase.dmg ? ` (${z.airbase.dmg} dmg)` : ''}`));
      if (z.navalbase) chips.push(h('span.chip', `Naval base${z.navalbase.dmg ? ` (${z.navalbase.dmg} dmg)` : ''}`));
      if (status === 'dutch') chips.push(h('span.chip', 'Friendly to the Allies'));
      for (const c of canals()) if (c.control.includes(zid)) {
        const side = canalHolder(g, c.id);
        chips.push(h('span.chip', `${c.name}: ${side ? `open to the ${side === 'axis' ? 'Axis' : 'Allies'}` : 'closed'}`));
      }
      const orig = originalOwner(g, zid);
      if (orig && orig !== z.owner) chips.push(h('span.chip', `Originally ${this.pa(orig)}`));
    }
    const owners = new Map();
    for (const u of z.units) {
      if (!owners.has(u.owner)) owners.set(u.owner, new Map());
      const m = owners.get(u.owner);
      m.set(u.type, (m.get(u.type) || 0) + 1);
    }
    const isMine = (o) => o === this.active && this.myTurn && (g.phase === 'combat' || g.phase === 'noncombat');
    return h('div.zonecard',
      h('div.zt', sea ? null : this.em(z.owner || 'neutral'), h('div', h('h3', zoneName(zid)), h('div.dim', sea ? seaLine(zid) : z.owner ? this.pn(z.owner) : UNOWNED[status]))),
      chips.length ? h('div.chips', chips) : null,
      TAKING[status] ? h('p.dim.taking', TAKING[status]) : null,
      ...[...owners].filter(([o]) => !isMine(o)).map(([o, m]) => h('div.ulist', [...m].map(([t, n]) => h('div.urow', unitIcon(t, o === 'neutral' ? null : o), h('div.nm', R.units[t].name, h('small', o === 'neutral' ? 'Neutral garrison' : this.pn(o))), h('span.ct.num', n))))));
  }

  tipFor(id) {
    const g = this.game;
    if (!g) return null;
    const z = g.zones[id], info = zone(id);
    const n = z.units.length;
    return [h('b', zoneName(id)), h('div.muted', isSeaZone(id) ? seaLine(id) : landStatus(g, id) === 'impassable' ? 'Impassable' : `${z.owner ? this.pn(z.owner) : UNOWNED[landStatus(g, id)]} · ${info.value || 0} PU${info.vc ? ` · victory city: ${info.vc}` : ''}`), n ? h('div.dim', plural(n, 'unit')) : null,
      ...(seaMarks(g).get(id) ?? []).map((m) => h('div.dim', markText(m, (o) => this.pa(o))))];
  }

  // ---------- clicks + highlights ----------
  /**
   * A click on the map. `piece` is set when it landed on a unit piece ({ type, owner }). While moving:
   * a highlighted territory takes the picked units (even a click on its own pieces); otherwise a click on one
   * of the mover's pieces picks that type there (shift-click: one more), and a click on open ground picks everything.
   */
  async clickZone(zid, e, piece) {
    const g = this.game;
    if (!g) return;
    if (!zid) { this.clearSel(); this.render(); return; }
    if (this.drop || this.put) { this.drop = this.put = null; this.render(); return; } // a click beside the how-many panel only closes it: no order goes out by accident
    if (this.myTurn && g.phase === 'place' && this.placeType) {
      const spots = placeSpots(g, this.active, this.placeType, this.placeEco);
      if (spots.has(zid)) { await this.openPut(zid, e ? this.board.toMap(e.clientX, e.clientY) : zone(zid).anchor ?? this.board.g.zones[zid].anchor, TOUCH); return; }
    }
    const { moving } = this;
    if (moving && this.sel.zone && zid !== this.sel.zone) {
      const ids = this.selectedIds(), from = this.sel.zone;
      if (ids.length && this.reach().has(zid)) { await this.send(from, ids, zid, this.raid && this.canRaid(ids)); return; }
      // the click still selects what is there; when it wasn't to choose that army, say why the units stayed
      const why = choosesArmy(this.groups(zid), piece, this.active) ? null : whyNot(g, ids, from, zid);
      if (why) toast(why, 'error');
    }
    if (this.myTurn && g.phase === 'battle') {
      const here = Object.entries(g.battles).filter(([, x]) => x.zone === zid && x.status !== 'done'), b = here.find(([, x]) => !battleBlock(g, x)) ?? here[0];
      if (b) { this.battleId = b[0]; }
    }
    this.preview = g.phase === 'combat' && this.planned?.has(zid) ? zid : null;
    if (!moving) this.sel = { zone: zid, pick: {} };
    else if (piece?.owner === this.active) this.sel = pickPiece(this.sel, zid, piece.type, this.groups(zid), { add: !!e?.shiftKey });
    else this.sel = { zone: zid, pick: pickAll(this.groups(zid)) };
    this.render();
  }

  /** Order these units from one place to another, and stay where they left, so the next group can be picked straight away. */
  async send(from, ids, to, raid) {
    const ok = await this.act({ type: 'move', units: ids, to, raid: raid || undefined });
    if (ok) { this.sel = { zone: from, pick: {} }; this.raid = false; this.preview = to; this.render(); }
    return ok;
  }

  // ---------- units dragged over the map ----------
  /**
   * A press on the map at `zid` is being dragged: what comes along, for the board to carry (its `lift`), or null when the map
   * itself moves. A finger moves units only by their pieces: it needs the open ground to move the map.
   */
  grab(zid, piece, touch) {
    if (!zid || !this.moving || this.busy) return null;
    const g = this.game, p = this.active, own = piece?.owner === p ? piece : null, groups = this.groups(zid);
    const take = own || !touch ? dragPick(this.sel, zid, own, groups) : null;
    if (!take) return null;
    this.drop = this.preview = null;
    const copy = (list) => h('div.carry-pcs', list.slice(0, 3).map(([type, n]) => h('span', unitIcon(type, p), h('b.num', n))), list.length > 3 ? h('span.more', `+${list.length - 3}`) : null);
    if (take.stuck) {
      const why = `${this.R.units[take.type].name}: ${take.stuck}`;
      this.render();
      return { ghost: copy([[take.type, groups.filter((x) => x.type === take.type).reduce((n, x) => n + x.units.length, 0)]]),
        aim: () => ({ kind: 'no', text: why }), drop: (z) => { if (z && z !== zid) toast(why, 'error'); } };
    }
    this.sel = { zone: zid, pick: { ...take.pick } };
    const picked = party(groups, this.sel.pick, zid), units = picked.flatMap((r) => r.units.slice(0, r.n));
    const cargo = picked.some((r) => r.type === 'transport') ? groups.filter((x) => x.cargo && !x.why).flatMap((x) => x.units) : []; // a loaded transport may be dropped on the shore
    const raid = this.raid && this.canRaid(units.map((u) => u.id)), seen = new Map();
    const shores = raid ? new Map() : landings(g, zid, [...units, ...cargo], null, true); // across the sea, with the ships beside them
    this.carrying = { lit: new Set([...everywhere(reaches(g, p, zid, [...units, ...cargo])), ...shores.keys()]) };
    const look = (z) => {
      const o = offer(g, z, party(groups, this.sel.pick, z), { raid });
      if (!o.rows.length && shores.has(z)) { const w = landWords(g, p, z); return { kind: w.kind, text: w.act }; }
      if (!o.rows.length) return { kind: 'no', text: o.mayDeclare ? `${o.brief}: drop here to declare war` : o.brief ?? o.why };
      const w = words(g, p, zid, z, o.rows, { raid });
      return { kind: w.kind, text: w.act };
    };
    this.render();
    return {
      ghost: copy(Object.entries(pickedByType(this.sel.pick, groups))),
      aim: (z) => { if (z === zid) return null; if (!seen.has(z)) seen.set(z, look(z)); return seen.get(z); },
      cancel: () => { this.carrying = null; this.render(); },
      drop: (z, e) => {
        this.carrying = null;
        if (z && z !== zid) this.dropOn(zid, z, this.board.toMap(e.clientX, e.clientY), touch); else this.render(); // put back: they stay picked
      },
    };
  }

  /** The picked units of `from` were dropped on `to`, at the place `at` on the map: ask how many go, or say why none can. One unit on its own just goes. */
  async dropOn(from, to, at, touch) {
    const g = this.game, group = party(this.groups(from), this.sel.pick, to), raid = this.raid && this.canRaid(this.selectedIds());
    let { rows, left, why, peace, mayDeclare } = offer(g, to, group, { raid });
    const lands = rows.length || raid ? [] : landOffers(g, from, to, group);
    if (lands.length) ({ rows, left } = lands[0]);
    if (!rows.length) {
      this.render();
      if (mayDeclare) { if (await this.declareWar(peace) && this.sel.zone === from) await this.dropOn(from, to, at, touch); } else if (why) toast(why, 'error');
      return;
    }
    this.sel = { zone: from, pick: Object.fromEntries(rows.map((r) => [r.key, r.n])) }; // the pieces on the map count along with the panel
    if (!lands.length && group.length === 1 && group[0].units.length === 1 && !this.raidAt(to, rows)) { await this.send(from, [group[0].units[0].id], to, raid); return; }
    this.drop = { from, to, at, raid, lands, ...this.dropFor({ rows, left, way: lands[0]?.way }) };
    this.render();
    this.howMany.focus(touch);
  }

  /** What the how-many panel counts, of an offer: the groups, the units in them that were dropped, who stays, and the way over the sea. */
  dropFor({ rows, left, way = null }) {
    return { way, keys: rows.map((r) => r.key), ids: new Set(rows.flatMap((r) => r.units.map((u) => u.id))), left: left.map((x) => typeWord(this.game, x.type, x.units.length)) };
  }
  /** Land from another sea instead. */
  setWay(sea) {
    const o = this.drop?.lands.find((x) => x.way.sea === sea);
    if (!o) return;
    Object.assign(this.drop, this.dropFor(o), { key: null });
    this.setDrop(o.rows);
  }

  /** What a bombing raid by these rows would hit in `to`; null when they can't make one there. */
  raidAt(to, rows) {
    const units = rows.flatMap((r) => r.units.slice(0, r.n)), z = this.game.zones[to];
    if (!this.canRaid(units.map((u) => u.id)) || refusal(this.game, units, to, true)) return null;
    return Object.keys(FACILITY).filter((f) => z[f]).map((f) => FACILITY[f]).join(', ').replace(/, (?=[^,]*$)/, ' and ');
  }

  setDrop(rows) {
    if (rows.length === 1) rows[0].n = Math.max(1, rows[0].n);
    this.sel.pick = Object.fromEntries(rows.map((r) => [r.key, r.n]));
    this.render();
  }

  async sendDrop() {
    const { from, to, rows, raid, way } = this.drop, units = rows.flatMap((r) => r.units.slice(0, r.n));
    this.drop = null;
    this.howMany.hide();
    if (!await (way ? this.sendLanding(from, units, to, way) : this.send(from, units.map((u) => u.id), to, raid))) this.render();
  }

  /** Give the orders of a landing one after another: aboard, across, ashore. The engine has tried them all already. */
  async sendLanding(from, units, to, way) {
    let orders, done = 0;
    try { ({ orders } = landing(this.game, units, to, way)); } catch (e) { toast(e.message, 'error'); return false; }
    while (done < orders.length && await this.act({ type: 'move', ...orders[done] })) done++;
    this.landed = done > 1 ? { seq: this.game.seq, n: done } : null;
    if (done < orders.length) { if (done) toast(`They got as far as ${zoneName(orders[done - 1].to)}.`, 'error'); return false; }
    this.sel = { zone: from, pick: {} };
    this.preview = to;
    this.render();
    return true;
  }

  /** The how-many panel, for the game as it is now. What it counts is the pick itself. */
  renderDrop() {
    if (this.put) { if (this.myTurn && this.game.phase === 'place') { this.renderPut(); return; } this.put = null; }
    const d = this.drop, g = this.game;
    if (d && (!this.moving || this.sel.zone !== d.from)) this.drop = null;
    if (!this.drop) { this.howMany.hide(); return; }
    const key = JSON.stringify([d.keys.map((k) => this.sel.pick[k]), d.raid]);
    if (d.game !== g || d.key !== key) {
      const over = d.way ?? d.raid, rows = recount(g, d.to, rowsNow(this.groups(d.from), d.keys, d.ids, this.sel.pick), over);
      Object.assign(d, { game: g, key, rows, behind: leftBehind(g, this.active, d.to, rows, over) });
    }
    if (!d.rows.some((r) => r.max > 0)) { this.drop = null; this.howMany.hide(); return; } // the board changed, and none can go any more
    const { way } = d, sail = way && steps(g, d.to, d.rows, way);
    const sea = !way ? '' : way.warn || (way.fight ? `The sea battle in ${zoneName(way.sea)} comes first: they land only if you win it.` : '');
    const note = [d.left.length ? `Can't go there: ${d.left.join(', ')}.` : '', short(g, d.to, d.rows, way ?? d.raid), sail?.along].filter(Boolean).join(' ');
    const w = words(g, this.active, d.from, d.to, d.rows, { raid: d.raid, way }), bombs = way ? null : this.raidAt(d.to, d.rows);
    this.howMany.show({ kind: w.kind, title: w.act, against: w.kind === 'attack' ? facing(g, this.active, d.to, { raid: d.raid }) : '', order: w.order, note, warn: sea, behind: d.behind, raid: bombs ? { on: d.raid, text: `Bomb its ${bombs} instead` } : null,
      steps: sail ? sail.list : null, ways: d.lands.length > 1 ? { on: way.sea, list: d.lands.map((o) => ({ key: o.way.sea, name: zoneName(o.way.sea) })) } : null,
      rows: d.rows.map((r) => ({ key: r.key, name: this.R.units[r.type].name, icon: unitIcon(r.type, this.active), n: r.n, max: r.max })) });
    this.placeDrop();
  }

  /** Beside the place they were dropped, wherever the map moves to; at the foot of the map on a phone (app.css). */
  placeDrop() {
    const d = this.drop ?? this.put, el = this.howMany?.el;
    if (!d || !el || el.hidden) return;
    const at = this.board.toScreen(d.at), w = this.board.el.clientWidth, ht = this.board.el.clientHeight, cw = el.offsetWidth, ch = el.offsetHeight, gap = 28;
    const clamp = (v, most) => Math.max(10, Math.min(most, v));
    const x = at.x + gap + cw + 10 <= w ? at.x + gap : at.x - gap - cw;
    el.style.transform = `translate(${Math.round(clamp(x, w - cw - 10))}px, ${Math.round(clamp(at.y - ch / 3, ht - ch - 10))}px)`;
  }

  highlight() {
    const g = this.game;
    if (!g) return;
    const { moving } = this;
    let reach = new Set();
    if (moving && this.sel.zone) reach = this.carrying?.lit ?? (this.drop ? new Set([this.drop.way?.load, this.drop.way?.sea, this.drop.to].filter(Boolean)) : this.reach());
    if (this.myTurn && g.phase === 'place' && this.placeType) reach = new Set(placeSpots(g, this.active, this.placeType, this.placeEco).keys());
    const battles = new Set(Object.values(g.battles).filter((b) => b.status !== 'done').map((b) => b.zone));
    // During combat move, mark where the moves so far will start battles.
    const planned = new Set();
    if (g.phase === 'combat') {
      const p = this.active;
      for (const f of seaFights(g, p)) if (f.attack) planned.add(f.zone);
      for (const [id, z] of Object.entries(g.zones)) {
        for (const u of z.units) if (u.owner === p && u.pend) planned.add(u.pend);
        if (isSeaZone(id) || !z.units.some((u) => u.owner === p && u.cm && !u.raid && !u.pend)) continue;
        if (z.units.some((u) => u.owner === 'neutral' || atWar(g, p, u.owner))) planned.add(id);
      }
    }
    this.planned = planned;
    this.board.setRisk({ ...(g.phase === 'place' ? newMarks(g, placedNow(g), this.active) : {}), ...riskMarks(this.risks()) });
    if (this.showing) {
      const { fights, stage } = this.showing, at = new Set(fights);
      this.board.setPick({});
      this.board.setHighlights({ selected: null, reach: new Set(), foes: new Set(), battles: stage === 'attack' ? at : new Set(), fights: at, planned: new Set(), moves: g.turnInfo.moves });
      return;
    }
    const selected = g.phase === 'battle' && this.battleId ? g.battles[this.battleId]?.zone : this.sel.zone;
    // the mover's pieces on the map, and which of them are picked
    const zid = this.sel.zone;
    this.board.setPick(moving ? { owner: this.active, zone: zid, counts: zid ? pickedByType(this.sel.pick, this.groups(zid)) : {} } : {});
    const fights = new Set(Object.values(g.battles).map((b) => b.zone)); // attack arrows stay red-orange after the battle
    const foes = g.phase === 'combat' ? new Set([...reach].filter((id) => isFoe(g, this.active, id))) : new Set();
    this.board.setHighlights({ selected, reach, foes, battles, fights, planned, moves: g.turnInfo?.moves || [] });
  }

  // ---------- log + chat ----------
  renderFeed() {
    if (!this.feedBody) {
      this.feedTabs = h('div.feed-tabs');
      this.feedBody = h('div.feed-body');
      this.chatInput = h('input.input', { placeholder: 'Message everyone…', maxlength: 300, 'aria-label': 'Chat message' });
      this.chatForm = h('form.chatform', {
        on: {
          submit: (e) => {
            e.preventDefault();
            const text = this.chatInput.value.trim();
            if (text) this.room.post({ t: 'chat', text });
            this.chatInput.value = '';
          },
        },
      }, this.chatInput, h('button.btn.small', 'Send'));
      this.feed.append(this.feedTabs, h('div', { style: 'display:grid;grid-template-rows:minmax(0,1fr) auto;min-height:0' }, this.feedBody, this.chatForm));
    }
    const folded = localStorage.getItem('gf.feedFolded') === '1';
    const fold = (v) => { localStorage.setItem('gf.feedFolded', v ? '1' : '0'); this.renderFeed(); };
    const tab = (k, label) => h(`button${this.feedTab === k && !folded ? '.on' : ''}`, { on: { click: () => { this.feedTab = k; fold(false); } } }, label);
    this.side.classList.toggle('feed-folded', folded);
    this.feedTabs.replaceChildren(tab('log', 'Log'), tab('chat', `Chat${this.room.chat.length ? ` (${this.room.chat.length})` : ''}`),
      h('button.fold', { 'aria-expanded': String(!folded), on: { click: () => fold(!folded) } }, folded ? 'Show' : 'Hide'));
    const lines = this.feedTab === 'log'
      ? this.game.log.slice(-120).map((l) => ({ key: `${l.r}|${l.msg}`, draw: () => h(`div.ln${/ (takes|captures|liberates|joins) /.test(l.msg) ? '.cap' : /^(Losses|Battle for|Sea battle|Bombing raid|Kamikaze)/.test(l.msg) ? '.bat' : ''}`, h('b', `R${l.r} `), ...l.msg.split('\n').map((x, i) => (i ? h('div.sub', x) : x))) }))
      : this.room.chat.slice(-120).map((l) => ({ key: `${l.at}|${l.name}|${l.text}`, draw: () => h('div.ln', h('b', `${l.name}${l.power ? ` (${this.pa(l.power)})` : ''}: `), l.text) }));
    showLines(this.feedBody, this.feedTab, lines);
    this.chatForm.classList.toggle('hidden', this.feedTab !== 'chat');
  }
}

