// The play page: people and computers at one table, on the TripleA engine, on our own map.
// It draws with our Board, pieces and stylesheet, and it decides no rules: the engine asks the questions, says where
// units can go and be placed, what is at risk and what the odds are, and judges every answer.
// It has two homes. On one's own computer it is served by the bridge (triplea/bridge.mjs), where people give their names.
// On the site it is /play/?g=<game>, served for a game on TripleA's engine and talking to that game's room (src/war.js),
// which knows who is signed in and who holds which seat. net.js is where the two differ. What can be decided without a
// screen is in logic.mjs (what to send) and story.mjs (the record, read), and tested there.
import '/engine/board.js';
import { Board, SKINS } from '/js/board.js';
import { loadPieces } from '/js/pieces.js';
import { h, clear, stepper, unitIcon, emblem, ask, plural, toast } from '/js/ui.js';
import { getRules, victoryStatus } from '/engine/index.js';
import { newGame, addUnit, seatCarriers, setWar, landStatus, canalHolder } from '/engine/state.js';
import { isSeaZone, zoneName, zone as mapZone, canals } from '/engine/map.js';
import { POWERS, sideOf } from '/engine/powers.js';
import { toOurs, POWER, UNIT, ourZone, theirZone } from './translate.mjs';
import { rulesOf, stackOf, lossesStart, reachKey, refusal, total, ordersFor, staysPicked, unitWords, linesOf, startCounts, pickOf, goingTo, lineWords,
  SEAT_ROWS, SEAT_KINDS, tableBody, defaultRows, whoHolds, holderWords, researchAnswer, politicsWords, battleAnswer, retreatChoices, confirmWords, pickPlaceAnswer, pickUnitsAnswer,
  roomSeats, plainAnswer, lossesChoice, lossesAnswerOf, lossesFit, purchaseAnswer, purchaseCost, raidChoices, raidOrders, shipChoices, madeWords, warningsFor, roundsOf, dragCounts, dropWords, lookAgainIn, LOOK_TRIES, onlyNew, plannedAt, landedAt, arrowsOf, battleChoices, pickedOurs, clickCounts, dropView, standingAgainst, raidsAt, landingLines, landingWays, blitzPair, sentence, peaceList, alsoWords, peaceWith, inRaid, escortOnly, startPicks, putRows, putWant, putAll, putSet, putWords, putAnswer, putNote, spotsFor, putsAtOnce, placedMarks, kindsToPlace, optionStats, roomNote, boughtWaiting, placeView, turnOf, turnStrip, incomeOf, collectWords, battlesOfTurn, resultOf, menuOf, seatNews, handOverAsk, beforeWords, undoKey, standingRisks, freshRisks, connectionWords, takeChat, chatLines, chatUnseen, chatLabel, atPeace, moveHelp, politicsHead, strikeWords, clickMeans, ourBonus } from './logic.mjs';
import { turnsOf, recapOf, scenesOf, words, newRecord, takeRecord, takeEvents, turnsPlayed, watchOf, sayLine, sinceLast, sinceSeen, recapCardOf, landingsFrom } from './story.mjs';
import { netFor, roomSocket } from './net.js';
import { createScene } from './scene.js';
import { createPlan } from './plan.js';
import { HowMany } from '/js/howmany.js';
import { typeWord } from '/js/drag.js';
import { battlesOfScenes, drownedWords, verdictOf } from './battle.mjs';
import { me as browser } from '/js/net.js';
import { turnNews, sound, chime } from '/js/alert.js';
import { follow, split } from '/js/follow.js';
import { dice3d } from '/js/dice3d.js';
import { tellUpdate, startOffline, canInstall, installGame } from '/js/install.js';

const TOUCHY = matchMedia('(hover: none)').matches; // a finger, not a mouse: things are tapped, not dragged from the panel
const CLICK = TOUCHY ? 'tap' : 'click', CLICKS = TOUCHY ? 'Tap' : 'Click'; // what is done to a thing on this screen, in words
const engine = { newGame, addUnit, seatCarriers, setWar, isSeaZone };
const FACILITY = { factory_minor: ['factory-minor', 'Minor factory'], factory_major: ['factory-major', 'Major factory'], factory_upgrade: ['factory-major', 'Factory upgrade'], airfield: ['airbase', 'Air base'], harbour: ['navalbase', 'Naval base'] };
const HEAD = { purchase: 'Buy units', combat: 'Move to attack', noncombat: 'Move without fighting', losses: 'Choose losses', place: 'Place new units', research: 'Research', politics: 'War and peace',
  battle: 'Choose a battle', retreat: 'Fight on or fall back', confirm: 'Yes or no', pickPlace: 'Choose a place', pickUnits: 'Choose units' };
const STEP = { purchase: 'buying', combat: 'attack moves', battle: 'battles', noncombat: 'moves without fighting', place: 'placing', politics: 'war and peace', research: 'research', end: 'end of turn', other: '' };
const NEUTRAL = { Neutral_True: 'the strict neutrals', Neutral_Allies: 'a pro-Allied neutral', Neutral_Axis: 'a pro-Axis neutral', Dutch: 'the Dutch', Mongolians: 'Mongolia', Pirates: 'pirates' };
const picked = (counts) => Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

const panel = document.getElementById('panel'), logBox = document.getElementById('log'), who = document.getElementById('who');
const net = netFor(location, { token: () => browser.token }), inRoom = net.mode === 'room';

// ---- who this tab is: a name, kept for the tab. Sign-in comes with the server.
// A browser that will not keep anything still plays: the name then lasts as long as the page.
const store = (kind) => { try { return window[kind]; } catch { return null; } };
const tabStore = store('sessionStorage'), longStore = store('localStorage');
const kept1 = (s, key) => { try { return s?.getItem(key) ?? null; } catch { return null; } };
const keep1 = (s, key, value) => { try { s?.setItem(key, value); } catch { /* full or closed: it is asked again next time */ } };
// The name is asked for, never made up: two tabs that had both been given a made-up name would be the same person.
let me = inRoom ? null : (kept1(tabStore, 'gf.me') ?? new URLSearchParams(location.search).get('as') ?? '').trim().slice(0, 40) || null;
if (me) keep1(tabStore, 'gf.me', me);
if (inRoom) {
  // In a game's room nobody types who they are: the site knows who is signed in, and the room knows their seats.
  const account = await fetch('/api/me').then((r) => r.json()).catch(() => null);
  if (account?.google && !account.me) { location.replace(`/g/${net.game}`); await new Promise(() => {}); } // sign in first, on the game's own address
  me = (account?.me?.name ?? browser.name ?? '').trim().slice(0, 24) || 'Commander';
  document.getElementById('where').replaceChildren(h('a', { href: '/' }, 'Home'));
}

const names = await (await fetch(new URL('./names.json', import.meta.url))).json();
await loadPieces().catch(() => {});
// only the main mouse button (or a tap) acts: any other button on the map does nothing here
let live = false; // the page has taken in its game: until then a click or a drag on the map does nothing
const board = new Board(document.getElementById('host'), { onClick: (zone, event, piece) => { if (live && !watching.showing && !event?.button) { looked = zone; clickZone(zone, piece, !!event?.shiftKey); render(); } }, onHover() {}, onGrab: (zone, piece, touch) => (live && !watching.showing ? grab(zone, piece, touch) : null) });
// which rules this game is played by, on the map at every width (the original's tag, js/game.js rulesTag)
const rulesTag = h('div.rules-tag');
/** In a room the room knows, once it has answered. On one's own computer the bridge plays TripleA's file. */
function drawRules() {
  const file = inRoom ? info.room?.file : 'balanced';
  if (!file) return;
  const rules = rulesOf(file, info.room?.options), shows = JSON.stringify(rules);
  if (rulesTag.dataset.shows === shows) return;
  rulesTag.dataset.shows = shows;
  rulesTag.title = rules.blurb;
  rulesTag.replaceChildren(h('b', rules.name), ...(rules.by ? [h('small', rules.by)] : []));
  if (!rulesTag.isConnected) board.el.append(rulesTag);
}
Object.assign(board, { stackFoot: {}, labelLift: {}, roadText: 'Burma Road' }); // what the board's first layout reads before a game is drawn
const blank = newGame({ rules: 'standard', setup: [] }), R = getRules(blank);
board.render(blank);
await board.ready;
// The units are drawn when the game has moved, not at every drawing of the screen: a selection, a count or a box that
// opens changes the highlights and the panel only (the board keeps its own drawing for a zoom).
const drawGame = onlyNew((g) => board.render(g));

// ---- what the page knows
let running = false, kept = null, asks = null;
let info = { seats: {}, people: {}, back: null, room: null, mine: [] }; // who holds which seat, and whether this phase can be started again; in a room, the room as it shows itself and this person's seats
let asleep = false, wantAgain = false; // in a room: the game's program is put away and this visitor is not one of its players; a player asks for a stopped program to be tried again
let waking = false, missed = null; // in a room: the game is shown as the room last saw it while its program is woken; a nudge that came while an answer was out
let line = null, gone = false, toldSeen = null, lastWar = null; // in a room: the line to it; the game was deleted; the turn the room was last told this person has seen; its last nudge
let raw = null, game = blank, unknown = [], missing = []; // the engine's state, ours drawn from it, names with no match, zones it lacks
let rec = newRecord();                           // the page's copy of the engine's record: its lines, where each step begins, every move (story.mjs keeps it true)
let fights = { events: [], next: 0 };            // battles blow by blow, as the game keeps them: the page holds the newest
let primed = false;                              // the battle scene has been told what was fought before this page opened
let looking = null, lookAgain = false;           // the look that is out, and whether another was asked for meanwhile
let seatsOpen = false, seating = null, seatsOut = 0; // whether "Who sits where" is open; what the newest seat change out says, and how many are out
let seenAt = 0, seenKey = null;                  // how much of the record this person has seen, for the card
let lastCard = null;                             // the newest card, to open again from its button
let card = null, play = null;                    // the "since your last turn" card: { from, powers }; a playback: { scenes, i, paused, timer }
let qid = null;                                  // the number of the question on screen
let table = defaultRows(), research = false;     // the table a new game would start from
let setup = false;                               // the table is being set for a new game while one is running
let cart = {}, repairs = {};                     // buying: { theirType: n }, { unit id: points }
let sendTarget = null;                           // sends the move pointed at, while its card is up (the Enter key's yes)
let orderShown = null;                           // the place whose order card was last brought into view
let sel = null, reach = null, target = null, extra = {}; // moving: the stack picked; where it can go; the place clicked; { raid, ship, way } for the order
let drop = null;                                 // units dropped on a place, and the box there that asks how many go: { q, from, to, at, spot, keys, raids }
let reachOut = Promise.resolve();                 // the ask about a selection that is out, for the next one to wait for
let noLandings = false;                           // the rules program is from before landings across the sea could be asked about
let placing = null;                              // placing: { type: the kind picked, key, places: Map(ourZone → { at, max, kinds }), note, asking, put: the box at a place, { zone, at, want }, or null }
let looked = null;                               // the place last clicked on the map: what it is and who is there stands in the panel
let roomTitle = '', turnWas = null, turnBanner = null, chimedFor = null; // "Your turn": the game's name for the tab; the turn as last told; the banner; the turn last chimed for
let placeKind = null, placesShownFor = null;     // the kind last picked, kept from one placing to the next; the placing whose places the map was last brought to
let losing = null;                               // losses: { killed: { theirType: n }, hit: [ids] }
let picking = {}, warned = new Set();           // pickUnits counts; places a warning names
let standing = { key: null, q: null, facts: null, said: null }; // what stands to be lost: the engine's `risks` for this state of the person's question; what was last told aloud
let madeAt = { phase: null, n: 0 };              // how many moves this phase had made when its question was last taken up, to tell a move just made
let acting = null, trouble = null, timer = null; // what is being sent, what went wrong, the next look
let lineDown = false;                            // in a room: the line to it is down, and being opened again
let misses = 0;                                  // looks that have failed in a row: each is tried a little later, and after LOOK_TRIES none by the clock
/** The page has stopped trying to reach its game by itself (logic.mjs, lookAgainIn): the person can ask. */
const gaveUp = () => trouble?.from === 'look' && misses > LOOK_TRIES;
const tryAgain = () => { misses = 0; trouble = null; refresh(); };

const pieceName = (type) => (type === 'marine' ? 'Marine' : UNIT[type] ? R.units[UNIT[type]]?.name ?? UNIT[type] : FACILITY[type]?.[1] ?? type.replace(/_/g, ' '));
const pieceIcon = (type, power) => unitIcon(UNIT[type] ?? FACILITY[type]?.[0] ?? 'infantry', power);
const powerOf = (seat) => POWER[seat] ?? null;
const powerName = (seat) => POWERS[powerOf(seat)]?.name ?? NEUTRAL[seat] ?? seat ?? 'Nobody';
const placeName = (theirs) => { const id = ourZone(theirs, names); return id ? zoneName(id) : theirs; };
/** A power's name inside a sentence: "the Soviet Union", "Germany". */
const inWords = (seat) => { const name = powerName(seat); return /^(Soviet Union|United States|United Kingdom)$/.test(name) ? `the ${name}` : name; };
/** A player's side; null for a neutral. */
const sideOfPlayer = (player) => sideOf(powerOf(player));
/**
 * Why units cannot go to a place that is not in reach: the land of a power the seat is at peace with says so. On this
 * engine war is declared in a step of its own, before the attack moves, and not by sending units.
 */
function whyNot(zone, short = false) {
  const q = raw?.question, owner = q ? peaceWith(raw.board, theirZone(zone, names), q.seat, raw.war, sideOfPlayer) : null;
  if (!owner) return short ? `They cannot go to ${zoneName(zone)} from here now` : `They cannot go to ${zoneName(zone)} from here now.`;
  if (short) return `At peace with ${inWords(owner)}`;
  return q.phase === 'combat' ? `You are at peace with ${inWords(owner)}. War is declared at the start of your turn, before the attack moves.`
    : `You are at peace with ${inWords(owner)}: your units do not enter its land.`;
}
const holder = (seat) => (inRoom ? roomHolder(seat) : whoHolds(info, seat, me));
/** In a game's room: a person's seat is theirs by the room's word, whatever anyone is called. `open`: a person's seat nobody holds. */
function roomHolder(seat) {
  const kind = info.seats?.[seat] ?? 'person', s = info.room?.seats?.[POWER[seat]] ?? null;
  return { kind, name: kind === 'person' ? s?.name ?? null : null, mine: info.mine.includes(seat), canChange: false, open: kind === 'person' && !s };
}
const mineNow = () => !!raw?.question && holder(raw.question.seat).mine;
// A battle full-size over the map, with its dice thrown on screen (scene.js). It answers through `act`, like the panel.
// (`scene`, further down, is a scene of the playback: one step of somebody's turn.)
const fight = createScene({ host: document.getElementById('host'), R, POWER, UNIT, powerName, placeName,
  isSea: (name) => { const id = ourZone(name, names); return !!id && isSeaZone(id); },
  holds: (name, player) => { const id = ourZone(name, names); return !!id && !!powerOf(player) && game.zones?.[id]?.owner === powerOf(player); },
  mine: (player) => holder(player).mine, turn: () => raw?.step?.player ?? null,
  events: () => fights.events, question: () => (running && !waking && mineNow() ? raw.question : null), busy: () => acting,
  act: (answer, saying) => act(answer, saying), losing: () => (losing ??= { killed: {}, hit: [] }),
  failed: (b) => failedWords(b), logic: { lossesChoice, lossesAnswerOf, lossesFit, retreatChoices }, thing: (type) => (FACILITY[type] ? { icon: FACILITY[type][0], name: FACILITY[type][1] } : null), redraw: () => render() });
// The card over the map before a battle (plan.js): who would face whom where the person has moved units in, and the
// odds; and the same card for each battle when there is a choice of which to fight next.
const seaName = (name) => { const id = ourZone(name, names); return !!id && isSeaZone(id); };
/** Whether a place is a neutral that leans to this person's side: it goes over to them when their troops walk in. */
const leansHere = (zone) => { const owner = raw?.board?.[theirZone(zone, names)]?.owner, side = raw?.question && sideOfPlayer(raw.question.seat); return (owner === 'Neutral_Axis' && side === 'axis') || (owner === 'Neutral_Allies' && side === 'allies'); };
/** What else the end of a battle means: the units that went down with their ships, and where nobody lands because the sea was not won. */
function failedWords(b) {
  const off = seaName(b.at) && ['defender', 'retreat'].includes(verdictOf(b)) ? landingsFrom(rec.moved, rec.steps, b.attacker, b.at, seaName) : [];
  return [...drownedWords(b, cardWords.unit), ...(off.length ? [`Nobody lands in ${off.map(placeName).join(' or ')} from here.`] : [])];
}
/** The question on screen, if it is this person's attack moves. */
const attackMoves = () => { const q = raw?.question; return running && !waking && !play && q?.kind === 'move' && q.phase === 'combat' && mineNow() ? q : null; };
/** The places those moves attack, as the engine names them: units of the other side stand where this seat's have gone. */
const plannedNow = () => {
  const q = attackMoves(), side = q && sideOf(powerOf(q.seat));
  return q ? plannedAt(q.made, raw.board, q.seat, (other) => !!side && sideOf(powerOf(other)) === side, q.planned) : [];
};
/** The places those moves send planes to bomb, by the engine's word: a raid is no battle, and has no card or odds. */
const raidsNow = () => raidsAt(attackMoves()?.planned);
/** The question on screen, if it is this person's choice of which battle to fight next. */
const battleChoice = () => { const q = raw?.question; return running && !waking && !play && q?.kind === 'battle' && mineNow() ? q : null; };
/** The battles a card can be opened for: those planned while moving, or the plain battles offered to choose from. */
const cardPlaces = () => (attackMoves() ? plannedNow() : (battleChoice()?.battles ?? []).filter((b) => b.type === 'normal').map((b) => b.at));
const fightAt = (b) => act(battleAnswer(b), `Fighting in ${placeName(b.at)}…`);
const plan = createPlan({ host: document.getElementById('host'), board, R, POWER, UNIT, powerName, placeName,
  zoneOf: (name) => ourZone(name, names), question: () => attackMoves() ?? battleChoice(), places: cardPlaces,
  title: (at) => (battleChoice() ? (seaName(at) ? 'Sea battle to fight' : 'Battle to fight') : seaName(at) ? 'Planned sea battle' : 'Planned battle'),
  action: (at) => { const b = battleChoice()?.battles.find((x) => x.at === at && x.type === 'normal'); return b ? { label: 'Fight this battle', run: () => fightAt(b) } : null; },
  routes: (at) => (attackMoves()?.made ?? []).filter((m) => m.to === at).map((m) => [ourZone(m.from, names), ourZone(m.to, names)]).filter(([a, b]) => a && b),
  landing: (at) => landedAt(attackMoves()?.made, at, seaName),
  ask: (body) => net.ask(body), changed: () => render() });
// The box where units were dropped (the original's, js/howmany.js): how many of them go, typed or stepped, and the order.
// It counts what is picked itself, so the pieces on the map and the panel's rows count along with it.
const unitWord = (type, n) => (type === 'marine' ? (n === 1 ? 'marine' : 'marines') : UNIT[type] && R.units[UNIT[type]] ? typeWord(blank, UNIT[type], n) : pieceName(type).toLowerCase());
const howMany = new HowMany({
  onSet: (key, n) => { if (dropNow()) { sel.counts[key] = n; askReach(); } },
  onAll: () => { const d = dropNow(); if (!d) return; for (const l of linesOf(raw.board, sel.name, raw.question.seat)) if (d.keys.includes(l.key)) sel.counts[l.key] = l.count; askReach(); },
  onRaid: (yes) => { const d = dropNow(); if (!d) return; extra = { ...extra, raid: yes ? d.raids[0]?.raid ?? true : null }; render(); }, // true: an escort, which names no target
  onWay: (sea) => { if (dropNow()) { extra = { ...extra, way: sea }; render(); } },
  onGo: async () => {
    await reachOut; // a count that has just changed is asked about first: the order is what the engine allows of it
    const d = dropNow(), spot = d && target === d.to ? reach?.entries.get(d.to) : null;
    if (!spot || acting) return;
    const orders = ordersNow(spot, linesOf(raw.board, sel.name, raw.question.seat)), there = zoneName(d.to);
    if (orders.length) act(orders, sending(spot, orders, there));
  },
  onCancel: () => closeDrop(),
});
document.getElementById('host').append(howMany.el);
/** The box at the drop point, if it is still about this question and the stack picked. */
function dropNow() {
  const q = raw?.question;
  if (drop && !(running && !waking && !play && q?.kind === 'move' && q.id === drop.q && mineNow() && sel?.zone === drop.from)) drop = null;
  return drop;
}
/** Puts the box away. The units stay picked. */
function closeDrop() { drop = null; target = null; extra = {}; render(); }
/** The orders that send what is picked to a place the engine offered, as the person has set them: a raid, or a ship chosen. */
const ordersNow = (spot, all) => (extra.raid ? raidOrders(spot, sel.name, all, sel.counts, extra.raid) : ordersFor(spot, sel.name, all, sel.counts, wayNow(spot)).map((o) => ({ ...o, ...(extra.ship && !o.landing ? { ship: extra.ship } : {}) })));
/** The way over the sea the person chose for a landing there (the sea to land from); null for the best one, or where there is no landing. */
const wayNow = (spot) => spot?.landing?.find((w) => w.sea === extra.way) ?? null;
/** What an order to a place is doing while it is sent. */
const sending = (spot, orders, there) => (orders.some((o) => o.landing) ? `Landing in ${there}…` : spot.load ? `Boarding in ${there}…` : `Moving to ${there}…`);
function renderDrop() {
  const d = dropNow();
  if (!d || acting) return howMany.hide();
  const q = raw.question, attack = q.phase === 'combat', power = powerOf(q.seat), side = sideOf(power);
  const spot = d.spot = reach?.entries.get(d.to) ?? d.spot; // while a changed count is asked about, the place as it was last known
  d.raids = attack ? raidChoices(spot.group ?? Object.values(spot.parts).find((e) => e.raid), pieceName) : [];
  // fighters may fly with a raid as its escort where planes could rise to meet it: with the bombers, or alone for a raid another move sends
  const escorts = attack && linesOf(raw.board, sel.name, q.seat).some((l) => (sel.counts[l.key] ?? 0) > 0 && spot.parts[l.key]?.escort);
  const view = dropView({ spot, there: zoneName(d.to), attack, lines: linesOf(raw.board, sel.name, q.seat), counts: sel.counts, keys: d.keys, name: pieceName, word: unitWord, raid: !!extra.raid,
    way: wayNow(spot), place: placeName, defenders: attack ? standingAgainst(raw.board, theirZone(d.to, names), q.seat, (other) => !!side && sideOf(powerOf(other)) === side) : null, joins: leansHere(d.to) });
  howMany.show({ ...view, note: [view.joins, view.note].filter(Boolean).join(' '), rows: view.rows.map((r) => ({ ...r, icon: pieceIcon(r.type, power) })), behind: '',
    raid: d.raids.length ? { on: !!extra.raid, text: `Bomb its ${d.raids[0].label.toLowerCase()} instead${escorts ? ', fighters as escorts' : ''}` }
      : escorts ? { on: !!extra.raid, text: 'Fly as escort to a bombing raid there instead' } : null });
  placeDrop();
}
/** Beside the place they were dropped, wherever the map moves to; at the foot of the screen on a phone (app.css). */
function placeDrop() { if (drop) boxAt(howMany.el, drop.at); }
/** Puts a box beside a point of the map, inside the map's frame. */
function boxAt(el, point) {
  if (el.hidden) return;
  const at = board.toScreen(point), w = board.el.clientWidth, ht = board.el.clientHeight, cw = el.offsetWidth, ch = el.offsetHeight, gap = 28;
  const clamp = (v, most) => Math.max(10, Math.min(most, v));
  const x = at.x + gap + cw + 10 <= w ? at.x + gap : at.x - gap - cw;
  el.style.transform = `translate(${Math.round(clamp(x, w - cw - 10))}px, ${Math.round(clamp(at.y - ch / 3, ht - ch - 10))}px)`;
}
board.onCam = () => { plan.place(); placeDrop(); const p = placing?.put; if (p) boxAt(putBox.el, p.at); };
const myPlayers = () => SEAT_ROWS.flatMap((r) => r.players).filter((p) => (info.seats?.[p] ?? 'person') === 'person' && holder(p).mine);

/** How the game ended, once it has: which side won, in which round, and how this person fared (logic.mjs resultOf). */
const ending = () => resultOf(raw, { side: sideOfPlayer, power: powerOf, order: SEAT_ROWS.map((r) => r.power), mine: myPlayers(), lastRound: rec.steps.findLast((s) => s.player)?.round });
let endTold = false; // the card of how it ended has been opened once

/** What a look at the game showed, as one string: the screen is only drawn again when this changes. */
const seen = () => JSON.stringify([lineDown, running, kept, info, gone, asleep, waking, raw && [raw.answered, raw.busy, raw.over, raw.failed, raw.question, raw.step, rec.lines.length], trouble, gaveUp(), acting, me, seating]);
let drawn = null;

/**
 * Looks at the game again, and looks again later while others are playing. Only one look is ever out: a second asked
 * for meanwhile (the timer, the end of an answer) waits for it and then looks once more, so that no look's reply is
 * laid over a newer one.
 */
function refresh() {
  if (looking) { lookAgain = true; return looking; }
  looking = look().finally(() => { looking = null; if (lookAgain) { lookAgain = false; refresh(); } });
  return looking;
}
async function look() {
  clearTimeout(timer);
  try {
    const asked = rec.lines.length, askedEvents = fights.next;
    // In a room a look is quick: a game whose program is put away comes back at once, as the room last saw it
    // (`waking`), and the look after it, which is not quick, wakes the program. The board is on screen meanwhile.
    const got = await net.look(asked, askedEvents, wantAgain, !waking);
    wantAgain = false;
    show(got, asked, askedEvents);
    misses = 0;
    if (trouble?.from === 'look') trouble = null;
  } catch (e) { waking = false; misses++; trouble = { from: 'look', text: e.message }; }
  shown();
}

/**
 * Takes in what a look showed: a look's own reply, or the one that came back with an answer.
 * `asked`, `askedEvents`: where this page had the record when it was asked for.
 */
function show(got, asked, askedEvents) {
  let fresh = null; // battle events newly taken in, for the scene: { from, first }
  asleep = !!got.asleep; waking = !!got.waking;
  ({ running, kept, asks } = got);
  info = inRoom ? { ...roomSeats(got.room), people: {}, back: got.back ?? null, before: got.before ?? null, room: got.room ?? null }
    : { seats: got.seats ?? {}, people: got.people ?? {}, back: got.back ?? null, before: got.before ?? null, room: null, mine: [] };
  if (inRoom && got.room?.name) roomTitle = got.room.name;
  if (got.war) lastWar = JSON.stringify(got.war); // what the room's next nudge says if nothing has moved since
  if (got.state && !waking) { // the room's picture of a game being woken has no record with it
    const key = `${got.epoch ?? ''}|${got.state.game ?? ''}`, before = fights.next;
    rec = takeRecord(rec, key, got.state, asked);
    // The game numbers its battle events for its whole life, whichever run of its program made them: they are not
    // begun again when the record is (takeEvents tells another game by its count beginning again).
    fights = takeEvents(fights, got.state, askedEvents);
    fresh = got.state.eventsNext !== undefined && (!primed || fights.next !== before) ? { from: before, first: !primed || fights.next < before } : null;
  }
  take(got.state);
  askRisks().catch((e) => console.error(e));
  if (fresh) { primed = true; fightNews(fights.events.filter((e) => e.n >= fresh.from), fresh.first); }
  try { watchNews(); } catch (e) { console.error(e); }
}

// The banner for a lost connection, and the service worker, which says when it has stored a new version (the original's, js/main.js, js/install.js).
const lostBanner = h('div.offline', { role: 'status', hidden: true });
document.body.append(lostBanner);
// (on the site the service worker keeps the game's files on this device, which is what lets a browser offer to install it; the bridge on one's own computer has none)
if (inRoom) startOffline();

// The menu (the original's, js/game.js toggleMenu): the card of what happened, the invite link, the map's looks, the
// switches that are kept on this device, and the way home. It stands at the end of the top bar whatever the bar shows.
const menuWrap = h('div.menu-wrap');
const menuBtn = h('button.btn.ghost', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', on: { click: (e) => { e.stopPropagation(); toggleMenu(); } } }, 'Menu');
menuWrap.append(menuBtn);
document.querySelector('.play-top').append(menuWrap);
function closeMenu() { menuWrap.querySelector('.menu')?.remove(); menuBtn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', closeMenu); }
/** Whether the computers' turns are shown: the original's own setting. Switched off, what is on the map and in line goes, and no battle stays kept back. */
function setFollow(on) {
  follow.on = on;
  if (!on) { watching.queue = []; releaseFights(); if (watching.showing) nextShow(); }
  watching.since = rec.lines.length;
}
function menuDo(id) {
  closeMenu();
  if (id === 'recap') { card = lastCard ?? sinceMine(); render(); panel.scrollTop = 0; }
  else if (id === 'invite') navigator.clipboard?.writeText(`${location.origin}/g/${net.game}`).then(() => toast('Invite link copied.'), () => toast('The link could not be copied.')) ?? toast('The link could not be copied.');
  else if (id.startsWith('skin:')) board.setSkin(id.slice(5));
  else if (id === 'chime') { sound.on = !sound.on; if (sound.on) chime(); }
  else if (id === 'dice') dice3d.on = !dice3d.on;
  else if (id === 'follow') setFollow(!follow.on);
  else if (id === 'install') installGame(); // the browser's own question
  else if (id === 'home') location.href = '/';
}
function toggleMenu() {
  if (menuWrap.querySelector('.menu')) { closeMenu(); return; }
  const lines = menuOf({ recap: running && !!raw && !!(lastCard ?? sinceMine()), inRoom, skins: Object.entries(SKINS).map(([key, v]) => [key, v.name]), skin: board.skin, sound: sound.on, dice: dice3d.on, follow: follow.on, install: canInstall() });
  const menu = h('div.menu', { role: 'menu', on: { click: (e) => e.stopPropagation() } }, lines.map((x) => (x.rule ? h('hr')
    : h('button', { type: 'button', role: x.radio ? 'menuitemradio' : x.on === undefined ? 'menuitem' : 'menuitemcheckbox', ...(x.on === undefined ? {} : { 'aria-checked': String(x.on) }), on: { click: () => menuDo(x.id) } },
      `${x.on === undefined ? '' : x.on ? '● ' : '○ '}${x.label}`))));
  menuWrap.append(menu);
  menuBtn.setAttribute('aria-expanded', 'true');
  setTimeout(() => document.addEventListener('click', closeMenu), 0);
}

// The top bar (the original's, js/game.js renderTop): the nine powers in the order they play, the one whose turn it
// is lit and this person's marked; the turn's five phases; the round; and how the war stands in victory cities.
const topBox = h('div.play-strip');
who.after(topBox);
function renderTop() {
  const strip = running && raw && !waking ? turnStrip(raw.step, SEAT_ROWS, (player) => holder(player).mine) : null;
  if (!strip) { clear(topBox); return; }
  const seatOf = (row) => { const hold = holder(row.players[0]); return `${POWERS[row.power].name} · ${holderWords(hold.kind, hold.name)}${hold.mine && hold.kind === 'person' ? ' (you)' : ''}`; };
  const v = victoryStatus(game), over = !!raw.over, end = ending();
  const cities = 'The Axis win holding 8 victory cities in Europe or 6 in the Pacific, and one of their own capitals. The Allies win holding Berlin, Rome and Tokyo, and one of their own.';
  clear(topBox).append(h('div.top-sep'),
    // a finished game has no power to move and no phase: the winning side's chips are lit instead (the original's)
    h(`div.turnstrip${over ? '.ended' : ''}`, { role: 'list', 'aria-label': over ? 'The powers; the winners are lit' : 'The powers, in the order they play' }, strip.chips.map((c, i) => h(`div.tp${over ? (end?.powers.includes(c.power) ? '.won' : '') : `${c.on ? '.active' : ''}${c.done ? '.done' : ''}`}${c.mine ? '.mine' : ''}`,
      { role: 'listitem', title: seatOf(SEAT_ROWS[i]), 'aria-label': `${seatOf(SEAT_ROWS[i])}${c.on && !over ? ': playing now' : ''}` }, emblem(c.power)))),
    over ? h('div.phasebar.final', h('span.on', 'Game over'), end?.side ? h('span.past', end.text) : null) : h('div.phasebar', strip.phases.map((p) => h(`span${p.on ? '.on' : p.past ? '.past' : ''}`, p.name))),
    h('div.top-right',
      h('div.stat', h('b.num', `R${over ? end?.round ?? strip.round : strip.round}`), h('small', over ? 'Final round' : 'Round')),
      over ? null : purseStat(raw.step.player),
      (v.theatres ?? []).map((t) => h('div.stat', { title: cities }, h('b.num', `${t.held}/${t.target}`), h('small', h('span.wide', 'Axis · '), t.name.replace('the ', '')))),
      h('div.stat', { title: cities }, h('b.num', `${v.capitalsTaken}/3`), h('small', h('span.wide', 'Axis '), 'capitals', h('span.wide', ' taken')))));
}

/** What a player collects as its turn ends (logic.mjs incomeOf), its bonuses in the words of this game's rules. */
const earns = (player) => incomeOf(raw, player, info.room?.file === 'standard');
/** Which of this person's income lists are unfolded: the panel is redrawn whole, so it is kept here. */
const incomeOpen = new Set();
/** The top bar's money: what the power to move has, and what it collects as its turn ends (the original's "German PUs · +40"). */
function purseStat(player) {
  const pus = raw.pus?.[player];
  if (pus == null) return null;
  const inc = earns(player), which = player === 'British' ? 'Eur ' : player === 'UK_Pacific' ? 'Pac ' : ''; // Britain's two purses, as the original shortens them
  const why = !inc ? '' : !inc.held ? `${powerName(player)} collects nothing: its capital is in enemy hands.`
    : `${powerName(player)} collects ${inc.land} from territory${inc.total - inc.land ? ` and ${inc.total - inc.land} in bonuses` : ''} as its turn ends${inc.atRisk ? `, less up to ${inc.atRisk} to convoy raids` : ''}.`;
  return h('div.stat', { title: why }, h('b.num', String(pus)), h('small', inc ? `${which}PUs · +${inc.total}` : `${which}PUs`));
}
/** What a player collects as its turn ends, line by line: the original's "Income" section (js/game.js). Null where the engine has not said. */
function incomeLines(player, mine = true) {
  const inc = earns(player);
  if (!inc) return null;
  const line = (text, n, on = true) => h('div.row.between', h(`span${on ? '' : '.dim'}`, text), h(`b.num${on ? '' : '.dim'}`, n));
  const whose = mine ? 'your' : 'its', Whose = mine ? 'Your' : 'Its';
  return [line('Territory', String(inc.land)),
    ...inc.bonuses.map((b) => line(b.text, b.met ? `+${b.value}` : `(${b.value})`, b.met)),
    raw.options?.['National Objectives'] === false ? h('p.dim', { style: 'margin:0' }, 'House rule: this game has no national objectives.') : null,
    inc.other ? line('Other income', `${inc.other > 0 ? '+' : ''}${inc.other}`) : null,
    !inc.held ? h('div.note.bad', `${Whose} capital is in enemy hands: no income this turn.`) : null,
    inc.atRisk ? h('div.note.bad', `Enemy ships in ${whose} convoy zones (${inc.raided.map(placeName).join(', ')}) may cost up to ${plural(inc.atRisk, 'PU')} as the turn ends.`) : null].filter(Boolean);
}

/**
 * Says whose turn it is when it is this person's, as the original does: in the tab's title, on a banner over the map
 * as the turn begins, and with a chime for those who asked for one (the same switch as the original's, kept on this device).
 */
function tellTurn() {
  const at = running && raw && !waking ? turnOf(raw, SEAT_ROWS.flatMap((r) => r.players)) : null;
  if (at) turnWas = turnNews(turnWas, at, myPlayers());
  const yours = !!at && turnWas.yours;
  document.title = [yours ? `Your turn: ${powerName(turnWas.power)}` : '', roomTitle, 'Global Front 1940'].filter(Boolean).join(' · ');
  if (!at) return;
  if (!turnWas.yours) turnBanner?.remove();
  if (turnWas.banner) {
    turnBanner?.remove();
    turnBanner = h('button.turn-banner', { type: 'button', 'aria-live': 'polite', on: { click: () => turnBanner.remove(), animationend: (e) => { if (e.animationName === 'banner-out') e.currentTarget.remove(); } } },
      h('span', { 'aria-hidden': 'true' }, emblem(powerOf(turnWas.power))), h('b', `Your turn: ${powerName(turnWas.power)}`), h('span', `Round ${at.round}`));
    document.body.append(turnBanner);
  }
  // one whose tab is behind another is called at once
  if ((turnWas.sound || (turnWas.yours && document.hidden)) && chimedFor !== turnWas.key) { chimedFor = turnWas.key; if (sound.on) chime(); }
}

/** After anything was taken in: the screen, and when to look next. */
function shown() {
  clearTimeout(timer);
  try { if (seen() !== drawn) render(); } catch (e) { console.error(e); } // a look that shows nothing new leaves the screen, and what has the focus, alone
  try { tellTurn(); } catch (e) { console.error(e); }
  try { renderTop(); } catch (e) { console.error(e); }
  if (waking) { timer = setTimeout(refresh, 0); return; } // the board is up: now the look that wakes the program
  tellSeen();
  // In a room the room says when something has changed, so a page left open asks nothing (and the game's program can be
  // put away): only a page whose line is down looks by the clock, and one whose last look failed, later each time and
  // in the end not at all. An answer that was refused stays on the screen; it is no reason to look. At the bridge: often while others play, now and then
  // while this person's own question is open, in case it was answered from elsewhere. A copy that is behind the engine's
  // record (it was emptied, or dropped back) is brought up to date at once.
  const wait = lookAgainIn({ inRoom, connected: !!line?.connected(), running, trouble: trouble?.from ?? null, misses, asked: !!raw?.question,
    behind: !!raw && rec.lines.length < (raw.logNext ?? 0), waiting: !!(running && raw && !raw.over && !raw.failed && !mineNow()) });
  if (wait !== null) timer = setTimeout(refresh, wait);
}

/** In a room: this person is at the page and it is their turn, so no email is needed. Said once a turn, and only by a page that is being looked at. */
function tellSeen() {
  if (!inRoom || !mineNow() || document.visibilityState !== 'visible') return;
  const key = `${raw.step?.round}:${raw.step?.player}`;
  if (key === toldSeen || !line?.connected()) return;
  toldSeen = key;
  line.tell({ t: 'seen', turn: key });
}

function take(state) {
  raw = state;
  if (!state) { game = blank; unknown = []; missing = []; qid = null; return; }
  ({ game, unknown, missing } = toOurs(state, names, engine));
  // how much of this game's record this person had seen, from before this tab was opened
  const key = `gf.seen|${state.game ?? ''}|${me}`;
  if (key !== seenKey) { seenKey = key; seenAt = Number(kept1(longStore, key)) || 0; card = null; stopPlay(); }
  if (seenAt > (state.logNext ?? 0)) seenAt = 0; // the record is shorter than what was seen: a phase was started again, or it is another game under an old name
  const q = state.question;
  if (q?.kind === 'purchase') for (const o of q.options ?? []) if (typeof o.cost === 'number') unitCost[o.unit] = o.cost; // prices, for the recap card
  // a game that has ended: what happened since this person last looked is told once, as after any turn
  if (state.over && !endTold && rec.lines.length >= (state.logNext ?? 0)) { endTold = true; openCard(); }
  if (!state.over) endTold = false;
  if ((q?.id ?? null) === qid) return;
  qid = q?.id ?? null;
  target = null; extra = {}; warned = new Set();
  const again = staysPicked(q); // a refused answer keeps what was picked
  if (!again) { sel = null; reach = null; losing = null; placing = null; picking = {}; if (q?.kind !== 'purchase') { cart = {}; repairs = {}; } }
  // What the question's own panel starts from is set at once, before anything below puts the rest off: its panel is
  // drawn even while the page is still catching up with the record. A placing's places are asked for once it is taken up.
  const start = running && mineNow() ? startPicks(q) : {};
  if (start.losing) losing ??= start.losing;
  if (start.placing) placing ??= { type: q.toPlace[placeKind] > 0 ? placeKind : start.placing.type, places: new Map(), asking: true, put: null };
  if (!q || !running || !mineNow() || rec.lines.length < (state.logNext ?? 0)) { if (q && mineNow()) qid = null; return; } // with the record behind, or the game still being woken, the question is taken up at the next look
  openCard();
  // An attack move just made: the card of the battle it plans opens over the map. Not for moves found already made
  // when the page opens, nor for one taken back.
  const phase = q.kind === 'move' ? `${state.step?.round}|${q.seat}|${q.phase}` : null, n = q.made?.length ?? 0;
  if (phase && phase === madeAt.phase && n > madeAt.n) { const to = q.made.at(-1)?.to; if (to && plannedNow()[0] === to) plan.look(to); }
  madeAt = { phase, n };
  if (q.kind === 'losses' || q.kind === 'retreat') { const id = ourZone(q.site, names); if (id) board.centerOn(id); }
  if (q.kind === 'place') { placing = { type: placing.type, places: new Map(), put: null }; askPlaces(); }
  if (q.kind === 'move' && sel) {
    // the same selection, asked about afresh for the new question; lines that have gone are no longer picked
    const here = linesOf(raw.board, sel.name, q.seat);
    sel.counts = Object.fromEntries(here.map((l) => [l.key, Math.min(sel.counts[l.key] ?? 0, l.count)]));
    if (here.length) askReach(); else { sel = null; reach = null; }
  }
}

/** This person has seen the record as far as it goes. */
function markSeen() {
  seenAt = rec.lines.length;
  if (seenKey) keep1(longStore, seenKey, String(seenAt));
}

/**
 * Sends an answer, or several one after the other. A refusal stops the rest. In a room the game comes back with the
 * answer (the look that would have followed it), so nothing more is asked; otherwise the page looks again.
 */
async function act(answers, saying) {
  if (acting || !raw?.question) return;
  acting = saying; trouble = null; target = null; card = null; stopPlay(); markSeen(); render();
  let id = raw.question.id, view = null, at = null;
  const seat = raw.question.seat;
  missed = null;
  try {
    for (const answer of [answers].flat()) {
      at = { log: rec.lines.length, events: fights.next };
      const reply = await net.answer(id, answer, me, at);
      view = reply.view ?? null;
      if (reply.taken !== 'applied') { trouble = { from: 'act', text: 'The game had already moved on. That was not sent again.' }; break; }
      const next = (view?.state ?? reply.state)?.question;
      if (!next || refusal(next) || next.seat !== seat) break;
      id = next.id;
    }
  } catch (e) { view = null; trouble = { from: 'act', text: e.message }; }
  acting = null;
  // No game came back (a computer plays on, or something went wrong), or a look is out that would be laid over it: look.
  if (!view || looking) { await refresh(); return; }
  show(view, at.log, at.events);
  shown();
  if (missed !== null && missed !== lastWar) refresh(); // a nudge that came meanwhile tells of something else
}

/** Any other call that changes the game: a new one, carrying on, going back. `what`: the bridge's address for it, or the call itself. */
async function begin(what, body, saying, fresh = false) {
  if (acting) return;
  acting = saying; trouble = null; render();
  try {
    await (typeof what === 'function' ? what() : net.begin(what, body));
    if (fresh) { seenKey = null; setup = false; }
    qid = null; cart = {}; repairs = {}; sel = null; target = null; card = null; stopPlay();
  } catch (e) { trouble = { from: 'act', text: e.message }; }
  acting = null;
  await refresh();
}

/** Gives a seat to someone else. It goes at once, even while a computer is answering: the bridge stops it between two questions. */
async function giveSeat(player, to, saying) {
  // A change can be asked for while an earlier one is still out (a seat handed to a computer, then taken back while
  // it plays): the bridge makes them in turn, and the later one stops the computer between two questions.
  seatsOut++; seating = saying; trouble = null; render();
  try { await net.seat(player, to); qid = null; } catch (e) { trouble = { from: 'act', text: e.message }; }
  if (--seatsOut === 0) seating = null;
  await refresh();
}

// ---- moving
function clickZone(zone, piece = null, more = false) {
  const q = raw?.question;
  if (play) { stopPlay(); render(); }
  if (acting || !running || !q || !mineNow()) return; // nor while the game is being woken: its picture is not yet the game
  if (q.kind === 'move') {
    // a click beside the box at the drop point only puts it away: no order goes out by accident
    if (dropNow()) return closeDrop();
    // a place in reach is only marked: the move is sent when the person says yes in the panel
    const means = clickMeans(zone, sel, reach);
    if (means === 'go') { sel.aim = null; target = zone; extra = {}; render(); return; }
    // the engine has not said yet where they can go: the place is kept, and askReach points them at it if they can
    if (means === 'wait') { sel.aim = { zone, piece, more }; target = null; render(); return; }
    // a place where a battle is planned shows its card; a click anywhere else puts the card away
    const name = theirZone(zone, names);
    if (name && plannedNow().includes(name)) plan.look(name); else plan.close();
    select(zone, piece, more);
  } else if (q.kind === 'battle') {
    // a battle's mark on the map shows its card, which has the button that fights it; a click anywhere else puts the card away
    const name = theirZone(zone, names);
    if (name && cardPlaces().includes(name)) plan.look(name); else plan.close();
    render();
  } else if (q.kind === 'place') {
    // a click beside the box only puts it away; a click on an outlined place opens the box there
    if (putNow()) return closePut();
    openPut(zone);
  }
}

/** Selects the person's own stack in a zone, or clears the selection if they have none there. */
function select(zone, piece = null, more = false) {
  const q = raw.question, name = theirZone(zone, names), here = name ? linesOf(raw.board, name, q.seat) : [];
  // one of the person's own pieces clicked: that kind alone, or with shift one more of it; open ground: the stack
  const kind = piece?.owner === powerOf(q.seat) ? clickCounts(here, sel?.zone === zone ? sel.counts : null, piece, more) : null;
  sel = here.length ? { zone, name, counts: kind ?? startCounts(here) } : null;
  reach = null; target = null; extra = {}; drop = null;
  render();
  if (sel) askReach();
}

/**
 * Asks where the selection can go. First as one group: some moves are only allowed together (mechanized infantry
 * blitz with tanks). Then each line on its own, because they seldom go the same way (AA guns don't move to attack,
 * tanks go further than infantry, planes fly over the sea, ships sail and the units aboard them land). A reply for an
 * older question or selection is thrown away.
 */
async function askReach() {
  const q = raw.question, from = sel.name, key = reachKey(q.id, from, sel.counts);
  const here = linesOf(raw.board, from, q.seat).filter((l) => (sel.counts[l.key] ?? 0) > 0);
  const pointed = dropNow()?.to ?? (reach?.entries.has(target) ? target : null); // the place pointed at stays pointed at, if what is picked now can still go there
  reach = { key, entries: new Map(), stuck: [], note: null, asking: true };
  target = null;
  if (!here.length) { sel.aim = null; reach = { key, entries: new Map(), stuck: [], note: 'Pick at least one unit.' }; return render(); }
  render();
  const found = { key, entries: new Map(), stuck: [], note: null };
  let failed = false;
  const stale = () => reach?.key !== key || raw?.question?.id !== q.id;
  const spotAt = (e) => {
    const id = ourZone(e.to, names);
    if (!id) return null;
    if (!found.entries.has(id)) found.entries.set(id, { group: null, parts: {}, battle: false, takes: [], load: false, unload: false });
    const spot = found.entries.get(id);
    spot.battle ||= e.battle; spot.takes = [...new Set([...spot.takes, ...e.takes])];
    spot.load ||= !!e.load; spot.unload ||= !!e.unload;
    return spot;
  };
  const asking = (some) => ({ what: 'reach', from, ...pickOf(some, sel.counts) });
  // One ask about a selection is out at a time, so that quick changes of mind do not pile up at the rules program: this
  // one waits for the one before it, and is not sent at all if a newer selection has been asked about meanwhile.
  const before = reachOut;
  let done;
  reachOut = new Promise((r) => { done = r; });
  try {
    await before;
    if (stale()) return;
    // all of it in one go: a room takes the asks in one call, so a stack of five kinds is one trip and not six
    const group = here.length > 1 ? [asking(here)] : [];
    // land units picked may also cross the sea: the engine says where its troopships could land them, in the same trip
    // tanks and mechanized infantry picked among others are asked about as a pair too: only beside tanks do mechanized infantry blitz
    const pair = q.phase === 'combat' ? blitzPair(here, sel.counts) : null;
    const men = noLandings ? [] : landingLines(here), asks = [...group, ...here.map((line) => asking([line])), ...(pair ? [{ what: 'reach', from, ...pickOf(pair.lines, pair.counts) }] : [])];
    let replies, shores = null;
    try { replies = await net.asks(q.id, men.length ? [...asks, { what: 'landings', from, ...pickOf(men, sel.counts) }] : asks); if (men.length) shores = replies.pop().landings; }
    catch (e) {
      // a rules program from before landings could be asked about: the rest is asked without it, from now on
      if (!men.length || !/landings/.test(e.message)) throw e;
      noLandings = true;
      replies = await net.asks(q.id, asks);
    }
    if (stale()) return;
    if (group.length) for (const e of replies[0].reach) { const spot = spotAt(e); if (spot) spot.group = e; }
    here.forEach((line, i) => {
      const reply = replies[group.length + i];
      if (!reply.reach.length) found.stuck.push(line.key);
      for (const e of reply.reach) { const spot = spotAt(e); if (spot) spot.parts[line.key] = e; }
    });
    if (pair) for (const e of replies[group.length + here.length].reach) { const spot = spotAt(e); if (spot && !spot.group && !spot.parts.mech_infantry) spot.pair = e; }
    for (const [to, ways] of landingWays(shores)) {
      const id = ourZone(to, names), spot = id ? found.entries.get(id) ?? null : null;
      // what can get there by a plain move goes that way: a landing is for the land units that cannot
      if (!id || (spot && (spot.group || men.every((l) => spot.parts[l.key])))) continue;
      const at = spot ?? { group: null, parts: {}, battle: false, takes: [], load: false, unload: false };
      at.landing = ways; at.unload = true; at.battle ||= ways[0].battle; at.takes = [...new Set([...at.takes, ...ways[0].takes])];
      found.entries.set(id, at);
    }
    if (!found.entries.size) found.note = 'None of these can move from here now.';
  } catch (e) {
    if (e.status === 409) return refresh(); // the question has moved on: look again, and the selection is asked about afresh
    failed = true; found.note = e.message; found.entries.clear();
  } finally { done(); }
  if (stale()) return;
  reach = found;
  const aim = sel.aim; // a place clicked while the engine was working it out
  sel.aim = null;
  if (aim && !target && !dropNow()) {
    if (found.entries.has(aim.zone)) { target = aim.zone; extra = {}; }
    else if (!failed) { clickZone(aim.zone, aim.piece, aim.more); return render(); } // not in reach: the click means what it always does there
  } else if (pointed && !target && found.entries.has(pointed)) { target = pointed; if (!dropNow()) extra = {}; }
  // what is left in the box cannot go there after all: it is put away, with the reason
  else if (dropNow() && !found.entries.has(drop.to)) { toast(found.note ?? `They cannot go to ${zoneName(drop.to)} from here now.`, 'error'); drop = null; extra = {}; }
  render();
}

// ---- dragging: the same move as clicking a stack and then a place, made in one go
/**
 * A press on the map at `zone` is being dragged: what comes along, for the board to carry (its `lift`), or null when the
 * map itself moves. A press on one of the person's own pieces takes that kind, or all that is picked there; open ground
 * takes along only what is already picked. A finger moves units only by their pieces: it needs the ground to move the map.
 * The engine is asked where they can go as they are lifted; dropped on such a place they are pointed at it, and the
 * panel asks how many go. One unit on its own just goes.
 */
function grab(zone, piece, touch) {
  const q = raw?.question;
  if (!zone || play || acting || !running || !q || q.kind !== 'move' || !mineNow()) return null;
  const power = powerOf(q.seat), own = piece?.owner === power ? piece : null;
  if (touch && !own) return null;
  const name = theirZone(zone, names), here = name ? linesOf(raw.board, name, q.seat) : [];
  const counts = dragCounts(here, sel?.zone === zone ? sel.counts : null, own);
  if (!counts || !total(counts)) return null;
  const same = sel?.zone === zone && reach && !reach.asking && !reach.note && reach.key === reachKey(q.id, name, counts); // already asked about and answered, after a click
  sel = { zone, name, counts };
  target = null; extra = {}; drop = null;
  const asked = same ? Promise.resolve() : askReach();
  if (same) render();
  const mine = () => sel?.zone === zone && sel.counts === counts && raw?.question?.id === q.id; // nothing else has been picked since
  const going = here.filter((l) => counts[l.key] > 0);
  const what = {
    ghost: h('div.carry-pcs', going.slice(0, 3).map((l) => h('span', pieceIcon(l.type, power), h('b.num', counts[l.key]))), going.length > 3 ? h('span.more', `+${going.length - 3}`) : null),
    aim(z) {
      if (z === zone || !mine()) return null;
      if (!reach || reach.asking) return { kind: 'move', text: 'Working out where they can go…' };
      const spot = reach.entries.get(z);
      return spot ? dropWords(spot, zoneName(z), q.phase === 'combat') : { kind: 'no', text: reach.note ?? whyNot(z, true) };
    },
    cancel: () => render(), // put back: they stay picked
    async drop(z, e) {
      const at = e?.clientX === undefined ? null : board.toMap(e.clientX, e.clientY); // where they were let go, on the map
      await asked;
      if (!mine() || !z || z === zone) return render();
      const spot = reach?.entries.get(z);
      if (!spot) { toast(reach?.note ?? whyNot(z), 'error'); return render(); }
      target = z; extra = {};
      const orders = ordersFor(spot, name, here, counts), entry = spot.group ?? Object.values(spot.parts)[0];
      const choice = (q.phase === 'combat' && raidChoices(spot.group ?? Object.values(spot.parts).find((e) => e.raid), pieceName).length) || (spot.load && shipChoices(entry, pieceName).length) || orders.some((o) => o.landing) || (q.phase === 'combat' && escortOnly(spot, here, counts));
      // one unit on its own, with nothing to choose, just goes; anything more is asked about in the panel. A landing is always asked about: it is several moves.
      if (total(counts) === 1 && orders.length === 1 && !choice) return act(orders, `${dropWords(spot, zoneName(z), q.phase === 'combat').text}…`);
      // the box where they were dropped asks how many go; the panel says the same
      drop = { q: q.id, from: zone, to: z, at: at ?? board.g?.zones[z]?.anchor ?? [0, 0], spot, keys: Object.keys(goingTo(spot, here, counts)), raids: [] };
      if (!drop.keys.length) drop.keys = going.map((l) => l.key);
      render();
      howMany.focus(touch);
    },
  };
  // the answer about where they can go comes while they are held: the tag beside them, and the place under them, follow
  asked.then(() => { const c = board.carry; if (c?.drop === what.drop) { c.zone = undefined; board.carryTo(c.x, c.y); } });
  return what;
}

/** Asks where everything still to place can go: one answer says it for every kind, and the room each place has. */
async function askPlaces() {
  const q = raw.question, key = reachKey(q.id, 'place', q.toPlace);
  placing = { ...placing, key, places: new Map(), note: null, asking: true, put: null };
  if (!total(q.toPlace)) { placing = { ...placing, asking: false }; return render(); }
  render();
  let found;
  try {
    const reply = await net.ask({ id: q.id, what: 'places', units: Object.fromEntries(Object.entries(q.toPlace).filter(([, n]) => n > 0)) });
    found = { places: new Map(reply.places.map((p) => [ourZone(p.at, names), p]).filter(([id]) => id)), note: reply.places.length ? null : 'Nowhere can take these just now.' };
  } catch (e) {
    if (e.status === 409) return refresh();
    found = { places: new Map(), note: e.message };
  }
  if (placing?.key !== key || raw?.question?.id !== q.id) return;
  placing = { ...placing, ...found, asking: false };
  showPlaces();
  render();
}
/** As a placing begins, the places are brought into view: the map may still be where the last battle was. */
function showPlaces() {
  const q = raw.question, key = `${raw.step?.round}|${q.seat}`, ids = [...placing.places.keys()], lands = ids.filter((id) => !isSeaZone(id));
  if (placesShownFor === key || !ids.length) return;
  placesShownFor = key;
  if (!board.lod || !board.sees(ids)) board.show(lands.length ? lands : ids, board.minK() * 4.5);
}

// The box at a place where units are put (the original's, js/howmany.js and js/placing.js): which of what was bought
// goes there, and how many. The kind put on the place gets all there is room for; the person adds the others.
const putBox = new HowMany({
  onSet: (key, n) => { const p = putNow(); if (!p) return; p.want = putSet(putRows(placing.places.get(p.zone), p.want), key, n); render(); },
  onAll: () => { const p = putNow(); if (!p) return; p.want = putAll(placing.places.get(p.zone)); render(); },
  onRaid: () => {}, onWay: () => {},
  onGo: () => {
    const p = putNow(), spot = p && placing.places.get(p.zone), answer = spot && putAnswer(spot, putRows(spot, p.want));
    if (answer && !acting) act(answer, `Placing in ${zoneName(p.zone)}…`);
  },
  onCancel: () => closePut(),
});
document.getElementById('host').append(putBox.el);
/** The box at a place, if it is still about this placing and a place that takes something. */
function putNow() {
  const q = raw?.question;
  if (placing?.put && !(running && !waking && !play && q?.kind === 'place' && mineNow() && placing.places.has(placing.put.zone))) placing.put = null;
  return placing?.put ?? null;
}
function closePut() { if (placing) placing.put = null; render(); }
/** The kind picked: its places are outlined on the map. */
function pickKind(type) { if (!placing) return; placeKind = placing.type = type; placing.put = null; render(); }
/**
 * A place was clicked, or a kind dropped on it: the box opens there for the kind picked. One unit with nothing to
 * choose about it just goes. A place that does not take the kind does nothing.
 */
function openPut(zone, at = null, touch = TOUCHY) {
  const q = raw?.question, spot = placing?.places.get(zone);
  if (acting || q?.kind !== 'place' || !spot || !((spot.kinds?.[placing.type] ?? 0) > 0)) return;
  const rows = putRows(spot, putWant(placing.type));
  if (putsAtOnce(rows)) { act(putAnswer(spot, rows), `Placing in ${zoneName(zone)}…`); return; }
  placing.put = { zone, at: at ?? board.g?.zones[zone]?.anchor ?? [0, 0], want: putWant(placing.type) };
  render();
  putBox.focus(touch, placing.type);
}
function renderPut() {
  const p = putNow();
  if (!p || acting) return putBox.hide();
  const power = powerOf(raw.question.seat), spot = placing.places.get(p.zone), rows = putRows(spot, p.want), there = zoneName(p.zone);
  p.want = Object.fromEntries(rows.map((r) => [r.type, r.n]));
  putBox.show({ kind: 'move', title: `Place in ${there}`, against: '', order: putWords(rows, there, unitWord), note: putNote(spot, there), warn: '', behind: '', raid: null, steps: null, ways: null,
    rows: rows.map((r) => ({ key: r.key, name: pieceName(r.type), icon: pieceIcon(r.type, power), n: r.n, max: r.max })) });
  boxAt(putBox.el, p.at);
}
/** A kind of unit is dragged from the panel's list onto the map. */
function dragBought(e, type) {
  if (e.button !== 0 || e.pointerType === 'touch') return; // a finger scrolls the list: tap the unit, then the place
  const x0 = e.clientX, y0 = e.clientY, stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); };
  const move = (m) => {
    if (Math.abs(m.clientX - x0) + Math.abs(m.clientY - y0) < 6) return;
    stop();
    const q = raw?.question;
    if (acting || !running || q?.kind !== 'place' || !mineNow() || !placing) return;
    pickKind(type);
    const takes = (z) => (placing?.places.get(z)?.kinds?.[type] ?? 0) > 0;
    board.bring({
      ghost: h('div.carry-pcs', h('span', pieceIcon(type, powerOf(q.seat)), h('b.num', String(q.toPlace[type])))),
      aim: (z) => (takes(z) ? { kind: 'move', text: `Place in ${zoneName(z)}` } : { kind: 'no', text: 'Not here: the places are outlined' }),
      drop: (z, up) => { if (takes(z)) openPut(z, board.toMap(up.clientX, up.clientY), false); else toast(`${pieceName(type)} cannot be placed in ${zoneName(z)}.`, 'error'); },
    }, m);
  };
  addEventListener('pointermove', move); addEventListener('pointerup', stop);
}

// ---- what stands to be lost (the original's red cards, plates on the map and line over the button: js/game.js riskCards)
/**
 * Asks the engine what stands to be lost, once for each state of this person's moving or placing. What it said of the
 * state before stays up until the new word is in, so the cards do not blink at every move.
 */
async function askRisks() {
  const q = raw?.question, on = running && !waking && raw && !raw.over && q && mineNow() && (q.kind === 'move' || q.kind === 'place');
  // (between this person's questions nothing stands; a loss that shows when the next one opens is news, unless the page has only just opened)
  if (!on) { standing = { key: null, q: null, facts: null, said: standing.said && standingRisks(null, null, null, {}) }; return; }
  const key = `${q.id}|${raw.answered ?? ''}|${(q.made ?? []).length}`;
  if (standing.key === key) return;
  const same = standing.q === q.id;
  standing = { key, q: q.id, facts: same ? standing.facts : null, said: standing.said };
  const facts = await net.ask({ id: q.id, what: 'risks' }).catch(() => null);
  if (standing.key !== key || raw?.question?.id !== q.id) return;
  standing.facts = facts ?? { cannotLand: [], cannotFight: [] };
  // a loss that was not there a moment ago is said aloud, wherever the person is looking
  const now = risksNow();
  for (const text of freshRisks(standing.said, now, placeName).slice(0, 3)) toast(text, 'lost');
  standing.said = now;
  render();
}
/** What stands to be lost in the question now open, as the engine last said; nothing while it has not said. */
function risksNow() {
  const q = raw?.question;
  return standingRisks(q && standing.q === q.id && standing.facts && mineNow() ? q : null, standing.facts, raw?.board, { place: placeName, unit: cardWords.unit });
}
/** Brings a place chosen from a list onto the map: into view, and on a small screen close enough to see its pieces. */
function goTo(id) {
  if (!id) return;
  if (matchMedia('(max-width: 860px)').matches) board.centerOn(id, Math.max(board.cam.k, board.minK() * 3));
  else board.bringIntoView(id);
}
/** Goes to units at risk and picks them (of planes still to land, the planes alone): the map then shows where they can go. */
function showRisk(row, kind) {
  const id = ourZone(row.place, names), q = raw.question;
  if (!id) return;
  board.centerOn(id, Math.max(board.cam.k, board.minK() * 2));
  if (q.kind !== 'move') { looked = id; render(); return; }
  select(id);
  const planes = sel && kind === 'plane' ? linesOf(raw.board, sel.name, q.seat).filter((l) => ['fighter', 'tactical_bomber', 'bomber'].includes(l.key)) : [];
  if (planes.length) { sel.counts = Object.fromEntries(planes.map((l) => [l.key, l.count])); askReach(); }
}
/** The red cards at the top of the panel: one for each kind of loss, a row for each place, and a way to go there. */
function riskCards() {
  const { cards, notes } = risksNow();
  return [...cards.map((c) => h(`section.risk.${c.level}`, { role: 'status' }, h('h3', c.title),
    c.rows.map((row) => h('div.risk-row', h('b', row.who), h('span', placeName(row.place)),
      h('button.btn.small', { type: 'button', 'aria-label': `Show ${row.who} in ${placeName(row.place)}`, on: { click: () => showRisk(row, c.kind) } }, 'Show'))),
    h('p', c.advice))), ...notes.map((text) => h('div.note', text))];
}
/** The same in a line over the button that ends the phase, which stays in view however far the panel is scrolled. */
function riskLine() {
  const { line } = risksNow();
  return line ? h('p.risk-line', line) : null;
}

/** Ends a phase, after a yes that names whatever would be lost. */
async function endPhase(q, question, yes, saying) {
  let warnings = [];
  try {
    const risks = q.kind === 'move' || q.kind === 'place' ? await net.ask({ id: q.id, what: 'risks' }).catch(() => null) : null;
    if (raw?.question?.id !== q.id) return;
    warnings = warningsFor(q, risks, raw.board, placeName, pieceName);
  } catch { /* with no word from the engine the plain question is asked */ }
  warned = new Set(warnings.flatMap((w) => w.places).map((name) => ourZone(name, names)).filter(Boolean));
  if (warned.size) render();
  const ok = await ask(warnings.length ? `${warnings.map((w) => w.text).join(' ')} ${question}` : question, yes, 'Cancel', { danger: warnings.some((w) => w.kind === 'land') });
  warned = new Set();
  if (ok && raw?.question?.id === q.id) act({ done: true }, saying); else render();
}

// ---- the card, and the playback
/** How the card names things. Britain is two players in the engine: the card says which half. */
const cardWords = { name: (player) => (player === 'UK_Pacific' ? 'United Kingdom, the Pacific half' : powerName(player)), place: placeName, unit: (kind, n) => `${n} ${many(pieceName(kind), n)}` };
/** "2 Tanks", "3 Infantry": a piece's name for more than one of it. */
function many(word, n) { return n > 1 && /[a-rt-xz]$/i.test(word) ? `${word}s` : word; }
/** How the log names things: a power by its plain name (Britain's two players are one power there). */
const logWords = { ...cardWords, name: powerName };
/** The card for what has happened since this person last looked, when a question opens for them. */
function openCard() {
  // this person has just gone back (into the phase before, or to the start of this one): the record was begun again, and nothing in it is news to them
  if (wentBack) { wentBack = false; card = null; markSeen(); return; }
  if (seenAt >= rec.lines.length) { card = null; return; }
  // from where this person last looked: what others did, and what was done with their own seats while they were away
  card = recapNow(seenAt);
  if (card) lastCard = card; else markSeen();
}
/**
 * The recap card's telling (story.mjs recapCardOf: the original's rows): the turns this person has not seen (`seen`: how
 * far into the record they have looked), or with `seen` null the turns since their own last. { turns, you, opening, from },
 * or null with nothing to tell. Only our nine powers' turns are told.
 */
function recapNow(seen) {
  const all = turnsPlayed(rec.moved, rec.steps, rec.lines, 0, 0, { key: (player) => powerOf(player) ?? player, over: !!raw?.over, now: raw?.step }).filter((t) => powerOf(t.player));
  const mine = myPlayers(), { turns, opening } = seen === null ? sinceLast(all, mine) : sinceSeen(all, mine, seen);
  const told = recapCardOf(turns, { mine, side: sideOfPlayer });
  return told.turns.some((t) => t.rows.length) ? { ...told, opening, from: turns[0].at } : null;
}
/** What has happened since this person's own last turn, as a card: for the menu, whenever it is asked for. Null with nothing to tell. */
const sinceMine = () => recapNow(null);

// The recap card over the map (the original's js/recap.js recapCard, and its look): what it cost and brought this person,
// then each power's turn as rows. A place in it can be clicked, which brings it to the middle of the map and opens its
// card, and lights up on the map while it is pointed at.
const recapBox = h('div.recap', { hidden: true });
document.getElementById('host').append(recapBox);
let wentBack = false;  // this person has just asked to go back: the recap card does not open for the record that comes of it
let recapDrawn = null; // what the card on screen was drawn from: it is left be while that stands (someone may be reading further down)
const unitCost = {};   // what each kind of unit costs, as this person's own buying questions have told it
const WHOM = { Allies: 'the Allies', Axis: 'the Axis', TrueNeutrals: 'the strict neutrals', Russians: 'Russia' };
function closeRecap() { card = null; markSeen(); board.point?.(null); render(); }
function recapCard(c) {
  const goTo = (id) => { board.centerOn(id, Math.max(board.cam.k, board.minK() * 2)); looked = id; render(); };
  const place = (name, note, more) => {
    const id = ourZone(name, names);
    return h('span.stop', id ? h('button.place', { type: 'button', on: { click: () => goTo(id), pointerenter: () => board.point?.(id), pointerleave: () => board.point?.(null), focus: () => board.point?.(id), blur: () => board.point?.(null) } }, placeName(name)) : placeName(name), note, more ? ',' : null);
  };
  const places = (list, note = () => null) => list.flatMap((name, i) => [place(name, note(name), i < list.length - 1), ' ']);
  const row = (label, ...what) => [h('dt', label), h('dd', ...what)];
  const unitsText = (units) => Object.entries(units).map(([kind, n]) => `${n}\u00a0${many(pieceName(kind), n)}`).join(', ');
  // what units cost to buy: the engine's own prices where this person has been told them, else our rules'; unknown for any kind, nothing is said
  const worth = (units) => Object.entries(units).reduce((sum, [kind, n]) => { const each = unitCost[kind] ?? R.units[UNIT[kind]]?.cost; return sum === null || each == null ? null : sum + n * each; }, 0);
  const cost = (units) => { const pus = worth(units); return `${unitsText(units)}${pus === null ? '' : ` (${pus}\u00a0PUs)`}`; };
  const andList = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
  const told = (x) => (x.whom ? row(x.label, andList(x.whom.map((w) => WHOM[w] ?? powerName(w))))
    : x.units ? row(x.label, x.label === 'Bought' ? unitsText(x.units) : cost(x.units))
      : x.pus !== undefined ? row(x.label, `${x.pus}\u00a0PUs${x.bonus ? `, and ${x.bonus} more in bonuses` : ''}`)
        : row(x.label, places(x.places, x.damage ? (name) => (x.damage[name] ? ` (${x.damage[name]} damage)` : ' (no damage)') : (name) => (x.gone?.includes(name) ? h('span.gone', ' (lost again)') : null)), x.to ? `for ${powerName(x.to)}` : null));
  const you = c.you && [c.you.land.length ? row('Lost', places(c.you.land)) : null, c.you.gained.length ? row('Gained', places(c.you.gained)) : null,
    Object.keys(c.you.units).length ? row('Units lost', cost(c.you.units)) : null].filter(Boolean);
  const title = raw?.over ? 'How it ended' : c.opening ? 'The war so far' : c.you ? 'Since your last turn' : 'The last round';
  const rounds = new Set(c.turns.map((t) => t.round)).size > 1, from = c.from;
  return h('section.recap-card', { role: 'region', 'aria-label': title },
    h('header', h('h3', title), h('button.btn.ghost.x', { type: 'button', 'aria-label': 'Close', on: { click: closeRecap } }, '×')),
    h('div.recap-body',
      you ? h('div.recap-you', h('b', 'You'), you.length ? h('dl', you) : h('p', 'You lost no land and no units.')) : null,
      c.turns.filter((t) => t.rows.length).map((t) => h('div.recap-turn', h('div.who', emblem(powerOf(t.player)), h('b', `${powerName(t.player)}${rounds ? ` · round ${t.round}` : ''}`)), h('dl', t.rows.map(told)))),
      h('div.play-actions', h('button.btn', { on: { click: () => { closeRecap(); startPlay(from); } } }, 'Show me on the map'))));
}
/** Draws the card, or puts it away: it stands while this person's own question is open (or the game has ended), and makes way for a turn being shown, a playback or a battle. */
function renderRecap() {
  const show = !!card && !play && !watching.showing && !fight.on && running && !!raw && (mineNow() || !!raw.over);
  recapBox.hidden = !show;
  const drawn = show ? `${card.from}|${card.turns.length}|${card.turns.at(-1)?.rows.length}|${!!raw.over}|${myPlayers()}` : null;
  if (drawn === recapDrawn) return;
  recapDrawn = drawn;
  clear(recapBox);
  if (show) recapBox.append(recapCard(card));
}
/** A scene of the record, as what the board draws: moves as arrows, and the places fought over. */
function drawScene(scene) {
  const zone = (name) => ourZone(name, names);
  const moves = arrowsOf(scene.moves, { owner: powerOf(scene.player), phase: scene.kind === 'noncombat' ? 'noncombat' : 'combat', zone, unit: (type) => UNIT[type] ?? null });
  const fights = new Set([...scene.battles, ...scene.took.map((t) => t.place)].map(zone).filter(Boolean));
  return { moves, fights };
}
function startPlay(from) {
  stopPlay();
  const scenes = scenesOf(rec.moved, rec.steps, rec.lines, 0, from);
  if (!scenes.length) return;
  play = { scenes, i: 0, paused: still, timer: null };
  showScene();
}
function showScene() {
  clearTimeout(play.timer);
  const scene = play.scenes[play.i], at = ourZone(scene.battles[0] ?? scene.moves[0]?.to ?? scene.took[0]?.place, names);
  if (at) board.centerOn(at);
  render();
  if (!play.paused) play.timer = setTimeout(nextScene, 1600);
}
function nextScene() { if (!play) return; if (play.i + 1 >= play.scenes.length) { stopPlay(); render(); } else { play.i++; showScene(); } }
function stopPlay() { if (play) clearTimeout(play.timer); play = null; }

// ---- the computers' turns, shown as they happen (the original's js/follow.js, and game.js nextShow): a computer plays
// a whole turn in a moment, so the page holds each on the map for a while: first the attack as it sets out, on the
// map as it was, then how it ended. The game itself does not wait.
const caption = h('section.follow', { hidden: true, 'aria-live': 'polite' });
document.getElementById('host').append(caption);
/**
 * `to`: how far into the record the turns have been taken up; `since`: from where this page has watched without a
 * gap; `snaps`: the board at each look, [{ at: the record's length then, game }]; `queue`: what is still to show;
 * `showing`: what is on the map; `view`: where the player was looking before; `skipping`: "Skip all" holds until a
 * person is to play; `fights`: battle events of computers' turns, kept back until their turn is on the map; `given`:
 * the battles among them that a turn has been given (each turn shows its own, and no one else's).
 */
const watching = { key: null, to: 0, since: 0, snaps: [], queue: [], fights: [], given: new Set(), showing: null, held: false, clock: null, view: null, skipping: false, skipped: false, toCome: null };
const isBot = (player) => !!player && holder(player).kind !== 'person';
const botPlaying = () => !!(running && raw && !raw.over && !raw.failed && isBot(raw.step?.player));
/** Where each battle the page knows of was fought and who attacked: its opening event, by the battle's id. */
const battleStarts = () => new Map(fights.events.filter((e) => e.what === 'start').map((e) => [e.battle, e]));
/**
 * Battle events newly taken in. A battle fought in a computer's turn waits for that turn to come up on the map: first
 * the attack as it sets out, then the dice, then how it ended. One fought in a person's turn, this person's own among
 * them, is thrown as it is fought, as before.
 */
function fightNews(events, first) {
  if (first || !follow.on || watching.skipping) { fight.news(events, first); return; }
  const starts = battleStarts(), now = events.filter((e) => !isBot(starts.get(e.battle)?.attacker));
  watching.fights.push(...events.filter((e) => !now.includes(e)));
  if (now.length || !watching.fights.length) fight.news(now, false);
}
/** The kept-back events of the battles that `which` picks are handed to the battle screen. True where a battle came on screen. */
function releaseFights(which = () => true) {
  const starts = battleStarts(), out = watching.fights.filter((e) => which(e.battle, starts.get(e.battle) ?? {}));
  if (!out.length) return false;
  watching.fights = watching.fights.filter((e) => !out.includes(e));
  for (const e of out) watching.given.delete(e.battle);
  fight.news(out, false);
  return !!fight.on;
}
/** After a look: the board is kept, and the computers' turns that have ended since are lined up to be shown. */
function watchNews() {
  if (!running || !raw || waking) return;
  const at = rec.lines.length;
  if (at < (raw.logNext ?? 0)) return; // this page's copy of the record is behind: the next look brings the rest
  if (watching.key !== rec.key) { // another record (another game, or a phase begun again): nothing of the past is played
    endWatch(true);
    Object.assign(watching, { key: rec.key, to: at, since: at, snaps: [], queue: [], fights: [], given: new Set(), skipping: false });
  }
  if (watching.snaps.at(-1)?.at === at) watching.snaps.at(-1).game = game;
  else { watching.snaps.push({ at, game }); if (watching.snaps.length > 24) watching.snaps.shift(); }
  const skip = watching.skipping || !follow.on;
  const zones = (places) => [...new Set(places.map((name) => ourZone(name, names)).filter(Boolean))];
  for (const t of turnsPlayed(rec.moved, rec.steps, rec.lines, 0, watching.to, { key: (player) => powerOf(player) ?? player, over: !!raw.over, now: raw.step })) {
    watching.to = t.end;
    if (skip) { watching.since = t.end; continue; }
    if (!isBot(t.player)) continue;
    const before = watching.snaps.findLast((x) => x.at <= t.at) ?? watching.snaps[0], after = watching.snaps.find((x) => x.at >= t.end) ?? watching.snaps.at(-1);
    // its battles: the ones kept back that its own players attacked in (their events came no later than its record)
    const battles = battlesOfTurn(watching.fights.map((e) => e.battle), battleStarts(), t.players, watching.given);
    const turn = { p: powerOf(t.player), r: t.round, player: t.player, players: t.players, battles, at: t.at, end: t.end, took: zones(t.took.map((x) => x.place)).map((zone) => ({ zone })) };
    for (const x of watchOf(t, { place: placeName })) {
      watching.queue.push({ stage: x.stage, turn, fights: zones(x.fights), look: zones(x.look), text: x.text, ms: x.ms, moves: x.moves, placed: x.placed, game: (x.stage === 'attack' ? before : after).game });
    }
  }
  if (!botPlaying()) watching.skipping = false;
  if (!watching.showing && watching.queue.length) { stopPlay(); watching.view ??= { ...board.cam }; watching.held = still; nextShow(); }
  else if (!watching.showing && !botPlaying()) { // nothing is on the map and none is to come: no battle is kept back, and the map is where the player left it
    releaseFights();
    if (watching.view) { backToView(); render(); }
  } else countShows();
}
/** On to the next thing to show; with nothing left, back to the game as it is, where the player was looking. */
function nextShow() {
  clearTimeout(watching.clock);
  let next = watching.queue.shift();
  // fights that do not fit in one view of the map are shown an area at a time
  if (next && !next.part && board.g) {
    watching.queue.unshift(...split(next, (id) => board.g.zones[id]?.anchor ?? [0, 0], ...board.room(160), board.W).map((x) => ({ ...x, part: true })));
    next = watching.queue.shift();
  }
  watching.showing = next ?? null;
  if (!next) { endWatch(); return; }
  render();
  board.tip?.classList.add('hidden');
  if (next.stage === 'after') releaseFights((id) => next.turn.battles.includes(id)); // a battle of this turn that was not on the map with its attack
  runClock();
  board.top = caption.offsetHeight + 12;
  board.show(next.look, Math.max(board.minK() * 2.6, 0.9), board.top);
}
/** Past everything up to the next person's turn, also what the computers have yet to play. */
function skipShows() { watching.queue = []; watching.skipping = botPlaying(); watching.skipped = true; watching.since = rec.lines.length; releaseFights(); nextShow(); }
/** The clock ran out, or "Next": after the attack as it sets out come its battles, dice and all, and then how it ended. */
function advance() {
  const x = watching.showing;
  if (x?.stage === 'attack' && !x.thrown) {
    x.thrown = true;
    if (releaseFights((id, b) => x.turn.battles.includes(id) && x.fights.includes(ourZone(b.at, names)))) { arm(); return; }
  }
  nextShow();
}
function backToView() {
  board.top = 0;
  if (watching.view) { Object.assign(board.cam, watching.view); board.applyCam(); }
  watching.view = null;
}
/** `quiet`: the game itself changed under the show; nothing is drawn here. */
function endWatch(quiet = false) {
  clearTimeout(watching.clock);
  watching.showing = null; watching.held = false;
  renderCaption();
  if (quiet) { watching.view = null; watching.skipped = false; watching.fights = []; board.top = 0; return; }
  if (botPlaying() && !watching.skipping) { board.top = 0; render(); return; } // the player is ahead of the computers: stay, the next turn is on its way
  backToView();
  // whoever watched it all need not be told it again: the card opens only for what was not on the map
  if (!watching.skipped && card && watching.since <= card.from
    && !turnsPlayed(rec.moved, rec.steps, rec.lines, 0, card.from, { key: (player) => powerOf(player) ?? player, over: !!raw?.over, now: raw?.step }).some((t) => !isBot(t.player) && !t.players.some((player) => holder(player).mine))) { card = null; markSeen(); }
  watching.skipped = false;
  releaseFights();
  render();
}
/** Each stays for as long as it takes to read. The clock waits while the page is out of sight, the player holds it, or a battle is on screen: that is watched first. */
function arm() {
  clearTimeout(watching.clock);
  const x = watching.showing;
  if (!x || watching.held || document.hidden) return;
  if (fight.on) { x.waited = true; watching.clock = setTimeout(arm, 400); return; }
  watching.clock = setTimeout(advance, x.waited ? 800 : x.ms);
}
function runClock() { arm(); renderCaption(); }
function renderCaption() {
  const x = watching.showing;
  clear(caption);
  caption.hidden = !x;
  document.querySelector('.room')?.classList.toggle('showing', !!x);
  if (!x) return;
  caption.classList.toggle('held', watching.held);
  caption.append(emblem(x.turn.p), h('div', h('b', powerName(x.turn.player)), h('p', x.text)),
    h('div.acts',
      h('button.btn.primary', { type: 'button', on: { click: advance } }, 'Next'),
      h('button.btn', { type: 'button', on: { click: () => { watching.held = !watching.held; runClock(); } } }, watching.held ? 'Resume' : 'Pause'),
      h('button.btn', { type: 'button', title: 'Skip (Esc)', on: { click: skipShows } }, 'Skip all'),
      watching.toCome = h('span.dim')),
    h('span.clock', { style: `animation-duration:${x.ms}ms` }));
  countShows();
}
/** How many turns are still to be shown after this one; more may arrive while it is on. */
function countShows() {
  if (!watching.showing || !watching.toCome) return;
  const n = new Set(watching.queue.map((x) => x.turn)).size - (watching.queue.some((x) => x.turn === watching.showing.turn) ? 1 : 0);
  watching.toCome.textContent = n > 0 ? `${plural(n, 'more turn')} to show` : '';
}
/** The panel beside it: what came of the turn, in full. */
function watchPanel() {
  const x = watching.showing, t = x.turn;
  const told = x.stage === 'after' ? words(recapOf(rec.lines.slice(t.at, t.end), rec.steps, t.at, []), cardWords) : [];
  return [
    h('div.play-head', h('h2', powerName(t.player)), h('p.turn', `The computer's turn in round ${t.r}: ${x.stage === 'attack' ? 'its attacks' : 'how it ended'}.`)),
    x.stage === 'attack' ? h('p', `${x.text.charAt(0).toUpperCase()}${x.text.slice(1)}.`) : null,
    told.length ? h('section.play-card', { 'aria-label': 'What came of the turn' }, told.map((p) => h('div.play-card-power', h('h4', p.title), h('ul', p.lines.map((line) => h('li', line)))))) : null,
    x.stage === 'after' && !told.length ? h('p.play-small', 'It attacked nothing.') : null,
    h('p.play-small', 'The game does not wait for this: when it is your turn you can skip it all (Esc).'),
    h('p.play-small', 'You can turn this off in the menu.')].filter(Boolean);
}
document.addEventListener('visibilitychange', () => { if (watching.showing) runClock(); });
// The keys (the original's, js/game.js `keys`): Esc puts away the nearest thing that is open, one thing a press; Enter
// says yes to an open how-many box; U and Ctrl+Z undo. Nothing is done while a field or a dialog has the keys.
document.addEventListener('keydown', (e) => {
  // (a how-many box takes its own keys while it has them, and marks them taken)
  if (e.defaultPrevented || e.target.closest?.('input, textarea, select, dialog') || document.querySelector('dialog[open]')) return;
  const box = dropNow() ? howMany : putNow() ? putBox : null;
  if (e.key === 'Escape') {
    if (menuWrap.querySelector('.menu')) { closeMenu(); menuBtn.focus(); }
    else if (board.carry) board.letGo();
    else if (watching.showing) skipShows();
    else if (box === howMany || (sel && target)) closeDrop(); // "not there": the units stay picked
    else if (box === putBox) closePut();
    else if (play) { stopPlay(); render(); }
    else if (card && !recapBox.hidden) closeRecap();
    else if (sel || looked) { sel = null; reach = null; target = null; drop = null; extra = {}; looked = null; render(); }
    else return;
    e.preventDefault();
  } else if (e.key === 'Enter' && !e.target.closest?.('button, a, summary')) {
    if (box) box.go(); else if (sendTarget && !acting) sendTarget(); else return; // yes to the move, or the placing, in hand
    e.preventDefault();
  } else if ((e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) || (e.key.toLowerCase() === 'u' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
    e.preventDefault();
    pressUndo();
  }
});

// ---- the screen
function render() {
  drawn = seen();
  sendTarget = null;
  // a lost connection is said over the map, whatever the panel shows (the original's banner, js/main.js)
  const lost = connectionWords({ lineDown, lookFailing: trouble?.from === 'look', gaveUp: gaveUp(), gone });
  lostBanner.hidden = !lost;
  if (lost) lostBanner.textContent = lost;
  const watched = watching.showing;
  drawGame(watched ? watched.game : game);
  drawRules();
  who.textContent = me ? `You are ${me}` : '';
  const q = raw?.question, mine = mineNow();
  let hl = { selected: null, reach: new Set(), foes: new Set() };
  // another's moves are drawn as they are made; a computer's whole turn is shown once it is over instead, where that is switched on
  const others = running && raw && !raw.over && !mine && !watched && !(follow.on && isBot(raw.step?.player)) ? scenesOf(rec.moved, rec.steps, rec.lines, 0, rec.steps.findLast((s) => s.player === raw.step?.player && s.round === raw.step?.round && /Move$/.test(s.step))?.at ?? rec.lines.length).at(-1) : null;
  const scene = watched ? null : play ? play.scenes[play.i] : others;
  if (watched) {
    const fought = new Set(watched.fights);
    hl = { selected: null, reach: new Set(), foes: new Set(), fights: fought, battles: fought,
      moves: arrowsOf(watched.moves, { owner: watched.turn.p, phase: watched.stage === 'attack' ? 'combat' : 'noncombat', zone: (name) => ourZone(name, names), unit: (type) => UNIT[type] ?? null }) };
  } else if (scene) { const drawnScene = drawScene(scene); hl = { selected: null, reach: new Set(), foes: new Set(), moves: drawnScene.moves, fights: drawnScene.fights, battles: drawnScene.fights }; }
  else if (mine && q.kind === 'move' && sel) {
    hl.selected = sel.zone;
    // nothing is an attack in the non-combat phase (a plane may stop over a sea the enemy holds; it does not fight there)
    for (const [id, e] of reach?.entries ?? []) { hl.reach.add(id); if (q.phase === 'combat' && (e.battle || e.takes.length)) hl.foes.add(id); }
  } else if (mine && q.kind === 'place' && placing) {
    // the places that take the kind picked are outlined; the one whose box is open is marked
    hl.reach = new Set([...placing.places].filter(([, p]) => (p.kinds?.[placing.type] ?? 0) > 0).map(([id]) => id));
    hl.selected = placing.put?.zone ?? null;
  }
  else if (mine && ['losses', 'retreat', 'confirm', 'pickPlace', 'pickUnits'].includes(q.kind)) hl.selected = ourZone(q.site ?? q.at, names);
  else if (mine && q.kind === 'battle') { hl.foes = new Set((q.battles ?? []).map((b) => ourZone(b.at, names)).filter(Boolean)); hl.battles = hl.foes; hl.selected = plan.at ? ourZone(plan.at, names) : null; }
  for (const id of warned) hl.foes.add(id);
  if (!scene && !watched) hl.planned = new Set([...plannedNow(), ...raidsNow()].map((name) => ourZone(name, names)).filter(Boolean)); // the battles, and the raids, the attack moves so far plan
  // one's own moves of this phase stay drawn on the map as they are made, as the original draws them: the attacks in the attack colour
  if (!scene && !watched && mine && q.kind === 'move') hl.moves = arrowsOf(q.made, { owner: powerOf(q.seat), phase: q.phase, zone: (name) => ourZone(name, names), unit: (type) => UNIT[type] ?? null });
  // the mover's own pieces on the map, and which of them are picked: outlined, and counted "3/4", as in the original
  board.setPick(!scene && !watched && mine && q.kind === 'move' ? { owner: powerOf(q.seat), zone: sel?.zone ?? null, counts: sel ? pickedOurs(linesOf(raw.board, sel.name, q.seat), sel.counts) : {} } : {});
  board.setHighlights(hl);
  // what has been placed this turn is marked on the map: "+N new" under the stack, as in the original
  // (of a computer's turn being shown: what it placed)
  const newUnits = watched ? { made: watched.placed.map((x) => ({ at: x.place, units: { [x.kind]: x.n } })), owner: watched.turn.p } : !scene && mine && q.kind === 'place' ? { made: q.made, owner: powerOf(q.seat) } : null;
  const atStake = !scene && !watched && mine ? Object.fromEntries(Object.entries(risksNow().marks).map(([name, m]) => [ourZone(name, names), { ...m, types: Object.fromEntries(Object.entries(m.types).map(([type, n]) => [UNIT[type], n]).filter(([type]) => type)), owner: powerOf(q.seat) }]).filter(([id]) => id)) : {};
  board.setRisk({ ...(newUnits ? placedMarks(newUnits.made, { zone: (name) => ourZone(name, names), unit: (type) => UNIT[type] ?? null, name: pieceName, owner: newUnits.owner }) : {}), ...atStake });

  // Built first, then put on the page: a part that throws leaves the old panel standing and says so, never a blank one.
  let parts;
  // (in a game that has ended the place clicked is told right under the result: the map is there to be looked over)
  try { parts = watched ? watchPanel() : [head(), note(), keptCard(), ...riskCards(), playBar(), raw?.over ? placeBox() : null, ...body(), beforeBox(), raw?.over ? null : placeBox(), inRoom ? roomSeatsBox() : seatsBox(), money(), odd()].filter(Boolean); }
  catch (e) { console.error(e); parts = [h('div.note.bad', { role: 'alert' }, 'This panel could not be drawn. The game is unharmed; it is tried again at the next look.')]; drawn = null; }
  // The whole panel is made anew, so what had the focus is found again: the same kind of control with the same words.
  const mark = (el) => `${el.tagName}|${el.id || el.getAttribute('aria-label') || el.textContent.slice(0, 60)}`;
  const active = document.activeElement, had = active && panel.contains(active) ? mark(active) : null;
  const nth = had ? [...panel.querySelectorAll(active.tagName)].filter((el) => mark(el) === had).indexOf(active) : -1;
  clear(panel).append(...parts);
  if (had) { const same = [...panel.querySelectorAll(active.tagName)].filter((el) => mark(el) === had); (same[nth] ?? same[0])?.focus({ preventScroll: true }); }
  // a move newly pointed at: its card, with the button that sends it, is brought into view (on a phone the panel is short, and the card is far down it)
  if (target && target !== orderShown) panel.querySelector('.order')?.scrollIntoView({ block: 'nearest' });
  orderShown = target;
  drawLog();
  try { fight.render(); } catch (e) { console.error(e); } // a scene that cannot be drawn leaves the panel, which asks the same question
  try { plan.render(); } catch (e) { console.error(e); } // nor does a card that cannot be drawn stop the moves
  try { renderRecap(); } catch (e) { console.error(e); } // the recap card over the map
  try { renderDrop(); } catch (e) { console.error(e); }  // nor the box where units were dropped: the panel asks the same
  try { renderPut(); } catch (e) { console.error(e); }   // nor the box at a place where units are put
}

/** Whether the log is folded away: kept on this device (the original's own switch, and the same one). */
const logFolded = () => longStore?.getItem('gf.feedFolded') === '1';
/**
 * The log, in our own words (story.mjs sayLine): the engine's housekeeping left out, battles, land taken, losses and
 * money marked for colour, under a heading for each step that has anything to tell. It folds away, as the original's.
 */
function drawLog() {
  const folded = logFolded(), atEnd = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 40;
  const setFold = (v) => { try { longStore?.setItem('gf.feedFolded', v ? '1' : '0'); } catch { /* it then lasts as long as the page */ } drawLog(); };
  const fold = h('button.btn.small.fold', { type: 'button', 'aria-expanded': String(!folded), on: { click: () => setFold(!folded) } }, folded ? 'Show' : 'Hide');
  // a game in a room has a chat beside its log, as the original has: two tabs, and the box to write in under the chat
  const chatting = chatShowing();
  if (chatting) markChatSeen();
  const unseen = chatting ? 0 : chatUnseen(chat, chatSeenAt, me);
  const tab = (k, label, fresh = false) => h(`button.tab${feedTab === k && !folded ? '.on' : ''}${fresh ? '.new' : ''}`, { type: 'button', 'aria-pressed': String(feedTab === k && !folded), on: { click: () => { feedTab = k; if (folded) setFold(false); else drawLog(); } } }, label);
  const rows = [h('div.play-log-head', inRoom ? [tab('log', 'Log'), tab('chat', chatLabel(chat.length, unseen), unseen > 0)] : h('b', 'Log'), fold)];
  logBox.classList.toggle('folded', folded);
  logBox.setAttribute('aria-label', chatting ? 'Chat' : 'What has happened');
  logBox.classList.toggle('chatting', chatting); // (a phone gives the chat more room than it gives the log)
  if (chatting) {
    const lines = chatLines(chat, (power) => POWERS[power]?.name ?? null);
    if (!lines.length) rows.push(h('p.dim', 'Nobody has written yet. Messages go to everyone in the game.'));
    for (const l of lines) rows.push(h('div.ln.ev.chat', h('b', `${l.who}: `), l.text));
  } else if (!folded) {
    const from = Math.max(0, rec.lines.length - 300), logSays = info.room?.file === 'standard' ? { ...logWords, bonus: ourBonus } : logWords;
    for (const turn of turnsOf(rec.lines.slice(from), rec.steps, from)) {
      // a player of the engine's that is no power of ours (the Dutch, the neutrals, "Pirates") has no heading, and its empty purse is no news
      const ours = !!powerOf(turn.player);
      const said = turn.lines.map((line) => sayLine(line, logSays)).filter((x) => x && (ours || x.kind !== 'money'));
      if (!said.length) continue;
      if (ours) rows.push(h('div.play-step', `Round ${turn.round} · ${powerName(turn.player)}${STEP[turn.kind] ? ` · ${STEP[turn.kind]}` : ''}`));
      for (const x of said) rows.push(h(`div.ln${x.sub ? '.sub' : '.ev'}${x.kind ? `.${x.kind}` : ''}`, x.text));
    }
  }
  clear(logBox).append(...rows);
  chatForm.hidden = !chatting;
  // the end of a list is kept in view while it grows, and shown when the tab is changed to
  if ((atEnd || drawnTab !== feedTab) && !folded) logBox.scrollTop = logBox.scrollHeight;
  drawnTab = feedTab;
}

// ---- chat (the original's, js/game.js renderFeed): everyone in the game's room reads it, players and watchers alike
let chat = [], feedTab = 'log', drawnTab = 'log';
const chatKey = inRoom ? `gf.chat|${net.game}` : null;
let chatSeenAt = Number(kept1(longStore, chatKey)) || 0; // the time of the last line this person has had in front of them, kept on this device
const chatShowing = () => inRoom && feedTab === 'chat' && !logFolded();
function markChatSeen() {
  const last = chat.at(-1)?.at ?? 0;
  if (last <= chatSeenAt) return;
  chatSeenAt = last;
  try { longStore?.setItem(chatKey, String(last)); } catch { /* it then lasts as long as the page */ }
}
const chatInput = h('input.input', { placeholder: 'Message everyone…', maxlength: 300, 'aria-label': 'Chat message', autocomplete: 'off' });
const chatForm = h('form.chatform.play-chatform', { hidden: true, on: { submit: (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  if (!line?.connected()) { toast('Not connected to the game just now. Try again in a moment.', 'error'); return; } // what was typed stays
  line.tell({ t: 'chat', text });
  chatInput.value = '';
} } }, chatInput, h('button.btn.small', 'Send'));
logBox.after(chatForm);
/** A word of the room's about the chat. A line from someone else that arrives while the chat is not open is said in a toast, and marks the tab. */
function chatNews(m) {
  chat = takeChat(chat, m);
  if (!chatShowing() && m.line && m.line.name !== me) toast(`${m.line.name}: ${m.line.text.length > 90 ? `${m.line.text.slice(0, 90)}…` : m.line.text}`);
  drawLog();
}

function head() {
  if (inRoom && (gone || !running || !raw)) return h('div.play-head', h('h2', gone ? 'No such game' : asleep ? `${info.room?.name ?? 'This game'} is resting` : info.room?.name ?? 'Opening the game'));
  if (!running || !raw) return h('div.play-head', h('h2', 'No game is running'), h('p.dim', 'Choose who sits where, then start.'));
  const q = raw.question, step = raw.step;
  if (raw.failed) return h('div.play-head', h('h2', 'The game has stopped'), h('p.turn', `Round ${step.round}`));
  if (raw.over) {
    const end = ending(), names = end.powers.map((id) => POWERS[id].name);
    return h('div.over', h('h2', end.text), h('p.muted', `Round ${end.round}.`),
      end.mine ? h('p', end.mine === 'won' ? 'You are on the winning side.' : 'Your side has lost.') : null,
      names.length ? h('p.play-small', `The winners: ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}.`) : h('p.play-small', 'Nobody won.'),
      h('p.play-small', `The map stays as it ended: ${CLICK} any place to look it over.`));
  }
  const seat = q?.seat ?? step.player, hold = holder(seat);
  const whose = `Round ${step.round} · ${powerName(seat)} · ${hold.open ? 'nobody yet' : holderWords(hold.kind, hold.name)}${hold.mine && hold.kind === 'person' ? ' (you)' : ''}`;
  if (!q) return h('div.play-head', h('h2', `${powerName(step.player)} is playing`), h('p.turn', whose));
  if (!hold.mine) return h('div.play-head', h('h2', hold.open ? `${powerName(seat)}'s seat is open` : hold.kind === 'person' ? `Waiting for ${hold.name}` : `${powerName(seat)} is playing`), h('p.turn', whose));
  return h('div.play-head', h('h2', q.kind === 'move' ? HEAD[q.phase] : HEAD[q.kind] ?? 'A question'), h('p.turn', whose));
}

/** What went wrong, or why the last answer was refused. */
function note() {
  if (trouble) return h('div.note.bad', { role: 'alert' }, trouble.text, gaveUp() && h('div.play-actions', h('button.btn', { on: { click: tryAgain } }, 'Try again')));
  const why = mineNow() ? refusal(raw.question) : null;
  return why ? h('div.note.bad', { role: 'alert' }, `That was refused: ${why}`) : null;
}

/** The playback's own line and buttons. */
function playBar() {
  if (!play) return null;
  const s = play.scenes[play.i];
  const took = s.took.length ? ` Took ${s.took.map((t) => placeName(t.place)).join(', ')}.` : '';
  const fought = s.battles.length ? ` Fought in ${s.battles.map(placeName).join(', ')}.` : '';
  // a battle the game still keeps blow by blow can be watched again, its dice thrown as they fell; the playback waits meanwhile
  const kept = battlesOfScenes(play.scenes, fights.events)[play.i].filter((b) => b.id && fight.can(b.id));
  const watch = (b) => { play.paused = true; clearTimeout(play.timer); fight.open(b.id, true); };
  return h('div.play-follow', { role: 'group', 'aria-label': 'Playing back the other turns' },
    h('p', h('b', `${powerName(s.player)} · ${STEP[s.kind]}`), ` (round ${s.round}, ${play.i + 1} of ${play.scenes.length})`),
    h('p.play-small', `${plural(s.moves.length, 'move')}.${fought}${took}`),
    kept.length ? h('div.play-rows', kept.map((b) => h('button.btn', { on: { click: () => watch(b) } }, `Watch the battle in ${placeName(b.place)}`))) : null,
    h('div.play-actions',
      h('button.btn.primary', { on: { click: nextScene } }, play.i + 1 >= play.scenes.length ? 'Done' : 'Next'),
      !still && h('button.btn', { 'aria-pressed': String(play.paused), on: { click: () => { play.paused = !play.paused; showScene(); } } }, play.paused ? 'Play' : 'Pause'),
      h('button.btn.ghost', { on: { click: () => { stopPlay(); render(); } } }, 'Skip')));
}

function body() {
  if (!me) return [h('h3', 'Who are you?'), h('p', 'Two people can play from two tabs or windows at this address. Each needs a name, so that the page knows whose turn it shows.'), nameBox()];
  if (acting) {
    const step = raw?.step, busy = running && raw && !raw.question && step ? `${powerName(step.player)} is playing (round ${step.round}).` : null;
    return [h('p.play-busy', acting), busy && h('p.play-small', busy)].filter(Boolean);
  }
  if (inRoom && (gone || !running || !raw)) {
    return [h('p', gone ? 'This game has been deleted.' : asleep ? 'This game is resting. It wakes when one of its players opens it, and this page then follows it.'
      : gaveUp() ? 'The game could not be reached. It is not tried again by itself.'
      : trouble ? 'The game cannot be reached just now. It is tried again by itself, a little later each time.' : 'Waking the game… this takes a few seconds when nobody has played for a while.'),
      h('div.play-actions', gaveUp() && !gone && !asleep && h('button.btn.primary', { on: { click: tryAgain } }, 'Try again'), h('a.btn', { href: '/' }, 'Home'))];
  }
  if (!running || !raw || setup) return startPanel();
  if (raw.failed && inRoom) {
    return [h('p', 'The rules program has stopped, more than once at the same place. Nothing is lost: the game is kept as it was at its last save. One of its players can have it tried again.'),
      h('div.play-actions', h('button.btn.primary.big', { on: { click: () => { wantAgain = true; trouble = null; refresh(); } } }, 'Try again'))];
  }
  if (raw.failed) {
    return [h('p', 'Something went wrong inside the rules program. Nothing is lost: carry on from the last save.'),
      h('div.play-actions', h('button.btn.primary.big', { on: { click: () => begin('/api/resume', {}, 'Carrying on from the last save…') } }, 'Carry on from the last save')),
      h('details.play-small', h('summary', 'What it said'), raw.failed)];
  }
  if (raw.over) return inRoom ? [h('div.play-actions', h('a.btn.primary.big', { href: '/' }, 'Home'))] : startPanel();
  const q = raw.question;
  if (!q) return [h('p.play-busy', 'Watch the map: its moves are drawn as it makes them.')];
  const hold = holder(q.seat);
  if (!hold.mine) {
    const card = waitCard(); // in a game's room: an open seat to take, or a player who is away, with what can be done about it
    if (card) return [card, seating && h('p.play-busy', seating)].filter(Boolean);
    if (hold.open) return [h('p', `Nobody holds ${powerName(q.seat)}'s seat. The game waits until someone takes it, under "Who sits where".`)];
    return [h('p', hold.kind === 'person' ? `${powerName(q.seat)} is ${hold.name}'s to play. The game waits for them.` : `${holderWords(hold.kind)} is answering for ${powerName(q.seat)}.`),
      hold.kind === 'person' && !inRoom && h('p.play-small', 'If they are away, the seat can be given to a computer player, or to you, under "Who sits where".')].filter(Boolean);
  }
  const made = PANELS[q.kind];
  // A panel the page knows that fails to draw says so and offers nothing: the plain answer is for a kind of question
  // the page does not know, never for one it could not draw (to a placing the plain answer is "done").
  try { return [...(made ? made(q) : unknownPanel(q)), boughtBox(q), ...history(q)]; } catch (e) { console.error(e); return made ? [h('p.play-busy', 'Catching up with the game…')] : unknownPanel(q); }
}

/** A question this page has no panel for, or could not draw: the plain answer, behind a button. */
function unknownPanel(q) {
  return [h('p', `The engine asks something this page cannot show (${q.kind}).`),
    h('div.play-actions', h('button.btn.primary.big', { on: { click: () => act(plainAnswer(q), 'Answering…') } }, 'Give the plain answer'))];
}

// ---- before a game: who sits where
function startPanel() {
  const rows = table.map((row) => h('div.play-seat',
    h('label', { for: `seat-${row.power}` }, POWERS[row.power].name),
    h('select', { id: `seat-${row.power}`, on: { change: (e) => { row.kind = e.target.value; render(); } } }, SEAT_KINDS.map((k) => h('option', { value: k.kind, selected: k.kind === row.kind }, k.kind === 'me' ? `Me (${me})` : k.label))),
    row.kind === 'other' && h('input', { type: 'text', value: row.name ?? '', placeholder: 'Their name', maxlength: 40, 'aria-label': `Who plays ${POWERS[row.power].name}`, on: { input: (e) => { row.name = e.target.value; } } })));
  const start = async () => { if (!kept || await ask('Start a new game? The last one is set aside, not deleted.', 'New game')) begin('/api/new', tableBody(table, me, research), 'Starting a new game…', true); };
  return [h('h3', 'Who sits where'), h('div.play-rows', rows),
    h('label.play-check', h('input', { type: 'checkbox', checked: research, on: { change: (e) => { research = e.target.checked; } } }), ' Research (dice for new technology)'),
    nameBox(),
    h('div.play-actions',
      h(`button.btn.big${kept ? '' : '.primary'}`, { on: { click: start } }, 'Start a new game'),
      setup ? h('button.btn.big', { on: { click: () => { setup = false; render(); } } }, 'Back to the game')
        : kept && h('button.btn.primary.big', { on: { click: () => begin('/api/resume', {}, 'Carrying on the last game…', true) } }, 'Carry on the last game')),
    h('p.play-small', 'A new game takes a few seconds to start. Two people play from two browser tabs or windows at this address, each under their own name.')];
}

let typedName = me ?? ''; // what is in the name box: kept across redraws, so typing is never lost to a look
/** This tab's name, and a way to change it. */
function nameBox() {
  const set = () => { const name = typedName.trim().slice(0, 40); if (!name || name === me) return; me = name; keep1(tabStore, 'gf.me', me); seenKey = null; qid = null; drawn = null; refresh(); };
  return h('div.play-name', h('label', { for: 'me' }, 'Your name at this table'),
    h('input', { id: 'me', type: 'text', value: typedName, maxlength: 40, on: { input: (e) => { typedName = e.target.value; }, keydown: (e) => { if (e.key === 'Enter') set(); } } }),
    h('button.btn.small', { on: { click: set } }, 'Use this name'));
}

const seatPick = {}; // what each seat's list box is set to
/**
 * In a game's room: who holds each seat, as the room shows it. A seat nobody holds can be taken; whoever made the game can
 * let a computer play for someone who is away; and they take their seats back when they return. All of it is the room's
 * doing (as in the lobby), said to it over the line.
 */
/** Says something about a seat to the room, and looks at the game again when the room has answered. */
function seatSay(msg, saying) {
  seating = saying; trouble = null; render();
  line.say(msg).catch((e) => { trouble = { from: 'act', text: e.message }; }).finally(() => { seating = null; qid = null; refresh(); });
}
/** Our own computer players, which can take a person's seat in the middle of a game (TripleA's own keep theirs from the start). */
const LEVELS = [['hard', 'Hard'], ['normal', 'Normal'], ['easy', 'Easy']];
const namesOf = (ids) => { const names = ids.map((id) => POWERS[id].name); return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]; };
/** The seats' news in a game's room (logic.mjs seatNews): what a computer keeps for this person, and the seat the game waits on. */
const seatsNow = () => (inRoom && info.room?.seats && running && raw && !raw.over && !raw.failed
  ? seatNews(info.room.seats, { order: SEAT_ROWS.map((r) => r.power), mover: powerOf(raw.question?.seat ?? raw.step?.player), isHost: !!info.room.isHost }) : { kept: [], waiting: null });
/** A computer picked from a list, and the button that seats it once the person has said yes (the original asks the same). */
function computerFor(power, label, question, msg, saying) {
  const level = seatPick[power] ?? 'hard';
  return h('span.play-give',
    h('select', { 'aria-label': `Which computer: ${label}`, on: { change: (e) => { seatPick[power] = e.target.value; } } }, LEVELS.map(([value, text]) => h('option', { value, selected: value === level }, text))),
    h('button.btn.small', { 'aria-label': label, on: { click: async () => { if (await ask(question, 'Hand over', 'Cancel')) seatSay({ ...msg, level: seatPick[power] ?? 'hard' }, saying); } } }, 'Let the computer play'));
}
/** For a player who was away: the seats the computer is keeping for them, and the way back in (the original's keptCard). */
function keptCard() {
  const { kept } = seatsNow();
  if (!kept.length) return null;
  return h('div.waiting.kept', { role: 'region', 'aria-label': 'Welcome back' },
    h('div', h('b', 'Welcome back'), h('div.muted', `The computer has been playing ${namesOf(kept)} for you while you were away.`)),
    h('button.btn.primary', { on: { click: () => seatSay({ t: 'back' }, 'Taking your seats back…') } }, `Take over ${namesOf(kept)}`));
}
/**
 * The seat the game waits on, when it is not this person's to play (the original's waitingCard): an open seat anyone
 * here may take, and the host may give to a computer; a player who is away, for whom the host may let a computer play.
 */
function waitCard() {
  const w = seatsNow().waiting;
  if (!w) return null;
  const name = POWERS[w.power].name;
  if (w.state === 'open') {
    return h('div.waiting', h('div', h('b', `Nobody holds ${name}'s seat`), h('div.muted', 'The game waits until someone takes it.')),
      h('div.seat-acts', h('button.btn.primary', { on: { click: () => seatSay({ t: 'claim', power: w.power }, `Taking ${name}'s seat…`) } }, `Play ${name}`),
        w.give ? computerFor(w.power, `Let the computer play ${name}`, handOverAsk([name], null), { t: 'bot', power: w.power }, `Seating a computer for ${name}…`) : null));
  }
  if (w.state === 'away') {
    return h('div.waiting', h('div', h('b', `${name} is ${w.name}'s to play`), h('div.muted', `${w.name} is away. The game waits: they pick up when they are back.`)),
      w.standIn ? h('div.seat-acts', computerFor(w.power, `Let the computer play ${namesOf(w.theirs)} for ${w.name}`, handOverAsk(w.theirs.map((id) => POWERS[id].name), w.name), { t: 'standIn', power: w.power }, `Letting the computer play for ${w.name}…`))
        : h('div.muted', 'Whoever made the game can let a computer play for them.'));
  }
  return null; // one who is here, or a computer: the panel's own line says so
}
function roomSeatsBox() {
  const seats = info.room?.seats;
  if (!seats || !raw || raw.over) return null;
  const say = seatSay;
  const rows = SEAT_ROWS.map(({ power }) => {
    const s = seats[power] ?? null, name = POWERS[power].name;
    const whose = !s ? 'Open' : s.bot ? `${s.name}${s.for ? `, for ${s.for}` : ''}` : `${s.name}${s.mine ? ' (you)' : ''}${s.online ? '' : ', away'}`;
    const theirs = s && !s.bot ? SEAT_ROWS.map((r) => r.power).filter((id) => seats[id] && !seats[id].bot && seats[id].player === s.player) : [];
    const control = !s ? h('span.play-acts', h('button.btn.small', { 'aria-label': `Take ${name}'s seat`, on: { click: () => say({ t: 'claim', power }, `Taking ${name}'s seat…`) } }, 'Take this seat'),
        info.room.isHost ? computerFor(power, `Let the computer play ${name}`, handOverAsk([name], null), { t: 'bot', power }, `Seating a computer for ${name}…`) : null)
      : s.bot && s.yours ? h('button.btn.small', { 'aria-label': `Take ${name} back from the computer`, on: { click: () => say({ t: 'back' }, 'Taking your seats back…') } }, 'Take it back')
        : !s.bot && !s.mine && !s.online && info.room.isHost ? computerFor(power, `Let the computer play ${namesOf(theirs)} for ${s.name}`, handOverAsk(theirs.map((id) => POWERS[id].name), s.name), { t: 'standIn', power }, `Letting the computer play for ${s.name}…`)
          : null;
    return h('div.play-seat', h('span', name), h('span.play-small', whose), control);
  });
  return h('details.play-seats', { open: seatsOpen, on: { toggle: (e) => { seatsOpen = e.target.open; } } }, h('summary', 'Who sits where'),
    seating && h('p.play-busy', seating), h('div.play-rows', rows),
    h('p.play-small', 'Whoever made the game can let one of our computer players play for someone who is away; they take their seats back when they return. TripleA\'s own computers keep their seats for the whole game.'));
}
/** During a game: who holds each seat, and giving one to someone else or to a computer player. */
function seatsBox() {
  if (!running || !raw || raw.over || raw.failed) return null;
  const rows = SEAT_ROWS.map((row) => {
    const player = row.players[0], hold = holder(player), power = POWERS[row.power].name;
    const choices = [['me', `Me (${me})`], ['our-hard', 'Our Hard computer'], ['our-normal', 'Our Normal computer'], ['our-easy', 'Our Easy computer']]
      .filter(([value]) => !(value === 'me' && hold.kind === 'person' && hold.name === me) && value !== hold.kind);
    // a choice, then a button: choosing alone changes nothing (an arrow key on a list box would otherwise hand the seat over)
    const to = seatPick[player] && choices.some(([v]) => v === seatPick[player]) ? seatPick[player] : choices[0][0];
    const give = () => giveSeat(player, to === 'me' ? { person: me } : to, `Giving ${power} to ${choices.find(([v]) => v === to)[1]}…`);
    return h('div.play-seat', h('span', power), h('span.play-small', `${holderWords(hold.kind, hold.name)}${hold.mine && hold.kind === 'person' && hold.name ? ' (you)' : ''}`),
      hold.canChange && h('span.play-give',
        h('select', { 'aria-label': `Who ${power} is to be given to`, on: { change: (e) => { seatPick[player] = e.target.value; } } }, choices.map(([value, label]) => h('option', { value, selected: value === to }, label))),
        h('button.btn.small', { 'aria-label': `Give ${power} to the one chosen`, on: { click: give } }, 'Give')));
  });
  return h('details.play-seats', { open: seatsOpen, on: { toggle: (e) => { seatsOpen = e.target.open; } } }, h('summary', 'Who sits where'),
    seating && h('p.play-busy', seating), h('div.play-rows', rows), nameBox(),
    h('p.play-small', 'A seat held by a person or by one of our computer players can change hands at any time. TripleA\'s own computers keep their seats for the whole game.'),
    h('div.play-actions', h('button.btn.ghost', { on: { click: () => { setup = true; render(); } } }, 'Set up a new game')));
}

// ---- the panels, one for each kind of question
const unitRow = (type, power, text, n, max, onChange, name = pieceName(type)) => h(`div.urow${n ? '.sel' : ''}`, pieceIcon(type, power), h('div.nm', name, h('small', text)), stepper(n, { max, onChange }));
/** A line of a stack, as a row: a kind of unit, one ship with what it carries, or the units of one kind aboard a ship. */
function lineRow(line, all, power) {
  const set = (v) => { sel.counts[line.key] = v; askReach(); };
  const n = sel.counts[line.key] ?? 0;
  if (line.ship) return unitRow(line.type, power, `carrying ${unitWords(line.holds, pieceName)}`, n, 1, set, `${pieceName(line.type)} ${line.ship}`);
  if (line.on) return unitRow(line.type, power, `${line.count} aboard ${pieceName(line.carrier)} ${line.on}`, n, line.count, set);
  const beside = all.some((l) => l.ship && l.type === line.type); // others of this kind carry something, and are listed one by one
  return unitRow(line.type, power, beside ? `${line.count} here, carrying nothing` : `${line.count} here`, n, line.count, set);
}

/** Takes back something done in this phase. A landing across the sea is several moves to the engine: they are taken back together, the newest first. */
const undoMade = (m) => act(m.legs ? m.legs.map((n) => ({ undo: n })) : { undo: m.n }, 'Taking it back…');
/** What has been done in the phase of the open question, in words, with whether each can be taken back. */
const madeNow = (q) => (q && (q.kind === 'move' || q.kind === 'place') ? madeWords(q.made, pieceName, placeName, q.kind === 'move' ? seaName : null) : []);
/** Goes back into the phase before, once the person has said yes (the keeper's `before`; the original's "Back to Combat"). */
async function goBefore() {
  const words = info.before && beforeWords(info.before.step);
  if (words && await ask(words.ask, 'Go back')) { wentBack = true; begin(() => net.back(me, true), null, words.saying); }
}
/** The way back into the phase before, where it is open: at the very start of a phase, before anything is rolled. */
function beforeBox() {
  const words = mineNow() && info.before ? beforeWords(info.before.step) : null;
  return words ? h('div.play-actions', h('button.btn', { title: 'Undo (U)', on: { click: goBefore } }, words.button)) : null;
}
/** The undo key (U, Ctrl+Z): the newest thing done in this phase is taken back, or with nothing done, the phase before is gone back into. */
function pressUndo() {
  if (acting || watching.showing || play || fight.on) return;
  const todo = undoKey({ mine: mineNow(), made: madeNow(raw?.question), before: info.before });
  if (todo?.undo) undoMade(todo.undo); else if (todo?.before) goBefore();
}
/** What has been done in this phase, with the ways to take it back. */
function history(q) {
  const out = [], made = madeNow(q), undo = undoMade;
  if (made.length) {
    out.push(h('h3', q.kind === 'place' ? 'Placed this turn' : 'Moves made in this phase'),
      h('ul.play-made', made.map((m) => h('li', h('span', m.text), m.canUndo ? h('button.btn.small', { 'aria-label': `Take back: ${m.text}`, on: { click: () => undo(m) } }, 'Take back')
        : h('span.play-small', 'A later move depends on it')))));
    if (made.at(-1).canUndo) out.push(h('div.play-actions', h('button.btn', { title: 'Undo (U)', on: { click: () => undo(made.at(-1)) } }, 'Take back the last one')));
  }
  if (lastCard && !card && !play) out.push(h('div.play-actions', h('button.btn.ghost', { on: { click: () => { card = lastCard; render(); } } }, 'What happened since my last turn')));
  if (info.back) {
    out.push(h('div.play-actions', h('button.btn', { on: { click: async () => {
      if (await ask('Start this phase again? Everything you have done in it is undone. Nothing has been rolled yet, so nothing is lost.', 'Start the phase again')) { wentBack = true; begin(() => net.back(me), null, 'Going back to the start of the phase…'); }
    } } }, 'Start this phase again')));
  }
  return out;
}

function buyPanel(q) {
  const power = powerOf(q.seat), spent = purchaseCost(q, cart, repairs), left = q.pus - spent, room = roomNote(q, cart);
  // each thing on offer: what it costs and what it does (the engine's own numbers for this power)
  const rows = q.options.map((o) => {
    const n = cart[o.unit] ?? 0;
    return unitRow(o.unit, power, optionStats(o), n, n + (o.cost > 0 ? Math.max(0, Math.floor(left / o.cost)) : 0), (v) => { if (v) cart[o.unit] = v; else delete cart[o.unit]; render(); });
  });
  const mend = (q.damaged ?? []).map((d) => {
    const n = repairs[d.id] ?? 0, each = d.costEach ?? 1;
    return unitRow(d.type, power, `${d.damage} damage in ${placeName(d.at)}, ${each} PU a point`, n, Math.min(d.damage, n + Math.max(0, Math.floor(left / each))), (v) => { if (v) repairs[d.id] = v; else delete repairs[d.id]; render(); }, `Repair the ${pieceName(d.type).toLowerCase()}`);
  });
  const nothing = !total(cart) && !total(repairs);
  const buy = async () => { if (!nothing || await ask('Buy nothing this turn?', 'Buy nothing')) act(purchaseAnswer(cart, repairs), 'Buying…'); };
  return [h('p.play-small', `You have ${q.pus} PUs. Units arrive when you place them, in the last step of your turn.`),
    mend.length ? h('h3', 'Bombing damage') : null, mend.length ? h('div.play-rows', mend) : null, h('div.play-rows', rows),
    h('div.play-sum', h('span', `${plural(total(cart), 'unit')}${total(repairs) ? ` and ${plural(total(repairs), 'repair point')}` : ''} for ${spent} PUs`), h('b', `${left} PUs left`)),
    // how many units the factories can place this turn, and a warning when more is bought (the original's capacity note)
    room ? (room.over ? h('div.note.bad', { role: 'status' }, room.text) : h('p.play-small', room.text)) : null,
    h('div.play-actions', h('button.btn', { disabled: nothing, on: { click: () => { cart = {}; repairs = {}; render(); } } }, 'Clear'),
      h('button.btn.primary.big', { on: { click: buy } }, nothing ? 'Buy nothing' : `Buy for ${spent} PUs`))].filter(Boolean);
}
/** In the steps before placing: what was bought is not on the map yet, and when it will be (the original's note). */
function boughtBox(q) {
  const list = boughtWaiting(raw, q), power = powerOf(q.seat);
  if (!list.length) return null;
  return h('div.bought', h('h3', 'Bought, not on the map yet'),
    h('div.bought-row', list.map(([type, n]) => h('span', { title: pieceName(type), role: 'img', 'aria-label': `${n} ${pieceName(type)}` }, pieceIcon(type, power), String(n)))),
    h('p', 'You choose where they go in the last step of your turn, Place units.'));
}

function movePanel(q) {
  const power = powerOf(q.seat), out = [], attack = q.phase === 'combat';
  if (!sel) {
    const stacks = Object.keys(raw.board).filter((name) => ourZone(name, names) && stackOf(raw.board, name, q.seat).length).sort((a, b) => placeName(a).localeCompare(placeName(b)));
    const help = moveHelp({ attack, touch: TOUCHY, power: powerName(q.seat), peace: atPeace(q.seat, raw.war, SEAT_ROWS.flatMap((r) => r.players), sideOfPlayer), back: /Politics$/.test(info.before?.step ?? '') });
    out.push(h(`p${help.peace ? '.at-peace' : ''}`, help.text), help.how && h('p.play-small', help.how),
      h('details.play-list', h('summary', `Your stacks (${stacks.length})`), h('div.play-rows', stacks.map((name) => h('button.btn', { on: { click: () => { const id = ourZone(name, names); goTo(id); select(id); } } }, placeName(name))))));
  } else {
    const all = linesOf(raw.board, sel.name, q.seat), loose = all.filter((l) => !l.on), aboard = all.filter((l) => l.on);
    out.push(h('h3', `From ${zoneName(sel.zone)}`), h('div.play-rows', loose.map((l) => lineRow(l, all, power))));
    if (aboard.length) out.push(h('p.play-small', `Aboard. They go where their ship goes. To land them, pick them here and ${CLICK} the land.`), h('div.play-rows', aboard.map((l) => lineRow(l, all, power))));
    const spot = target && reach?.entries.get(target);
    if (spot) out.push(orderCard(q, spot, all));
    else {
      const spots = [...(reach?.entries.values() ?? [])];
      const fights = attack ? spots.filter((e) => e.battle || e.takes.length).length : 0, boards = spots.filter((e) => e.load).length, seas = spots.filter((e) => e.landing).length;
      const stuck = (reach?.stuck ?? []).map((key) => all.find((l) => l.key === key)).filter(Boolean);
      const stay = stuck.filter((l) => !l.on).map((l) => (l.ship ? `${pieceName(l.type)} ${l.ship}` : pieceName(l.type)));
      const held = stuck.filter((l) => l.on).map((l) => `${pieceName(l.type)} aboard ${pieceName(l.carrier)} ${l.on}`);
      out.push(reach?.asking ? h('p.play-small', sel.aim ? `Working out whether they can go to ${zoneName(sel.aim.zone)}…` : 'Working out where they can go…')
        : reach?.note ? h('p.play-small', reach.note)
        : h('p.play-small', `${plural(spots.length, 'place')} in reach${fights ? `, ${fights} of them an attack` : ''}${boards ? `, ${boards} of them to board ships` : ''}${seas ? `, ${seas} of them across the sea` : ''}. ${CLICKS} one on the map or choose it below, then say yes here.`
          + (stay.length ? ` Cannot move now: ${stay.join(', ')}.` : '')
          + (held.length ? ` Nowhere to land from here now: ${held.join(', ')}.${attack ? ' While you make attack moves, units aboard land only on enemy land.' : ''}` : '')
          + (attack && all.some((l) => l.key === 'mech_infantry') ? (all.some((l) => l.key === 'armour') ? ' Mechanized infantry blitz through beside tanks: one goes with each tank you send.' : ' Mechanized infantry blitz only beside tanks.') : '')));
    }
  }
  if (sel && !target && reach && !reach.asking && reach.entries.size) {
    const ids = [...reach.entries.keys()].sort((a, b) => zoneName(a).localeCompare(zoneName(b)));
    out.push(h('details.play-list', h('summary', `Places in reach (${ids.length})`), h('div.play-rows', ids.map((id) => {
      const e = reach.entries.get(id), tag = `${attack && (e.battle || e.takes.length) ? ' (attack)' : e.load ? ' (board ships)' : ''}${e.landing ? ' (by sea)' : ''}`;
      return h('button.btn', { on: { click: () => { target = id; extra = {}; drop = null; goTo(id); render(); } } }, `${zoneName(id)}${tag}`);
    }))));
  }
  // the battles planned so far, for whoever does not point at the map: each opens its card
  const planned = attack ? plannedNow() : [];
  if (planned.length && !target) out.push(h('div.play-rows', { role: 'group', 'aria-label': 'Battles planned' }, planned.map((name) => h('button.btn', { 'aria-pressed': String(plan.at === name),
    on: { click: () => { const id = ourZone(name, names); if (id) board.bringIntoView(id); if (plan.at === name) plan.close(); else plan.look(name); render(); } } }, `Battle planned in ${placeName(name)}: ${plan.at === name ? 'hide' : 'show'} the odds`))));
  // the raids planned so far: no card and no odds, for the bombers fight nobody on the ground
  const strike = strikeWords(q, raw.strikes, raw.war, raw.board, { name: powerName, place: placeName });
  if (strike) out.push(h('div.note', strike));
  const raids = attack && !target ? raidsNow() : [];
  if (raids.length) out.push(h('p.play-small', `Bombing raid planned on ${raids.map(placeName).join(' and on ')}. The bombers bomb; they do not fight the units there.`));
  const done = () => (attack ? endPhase(q, 'End your attack moves? The battles are fought next.', 'Fight the battles', 'Ending the phase…') : endPhase(q, 'End your moves?', 'End moves', 'Ending the phase…'));
  out.push(riskLine(), h('div.play-actions',
    h(`button.btn.big${target ? '' : '.primary'}`, { on: { click: done } }, attack ? 'Done attacking' : 'Done moving'),
    sel && h('button.btn', { on: { click: () => { sel = null; reach = null; target = null; drop = null; render(); } } }, 'Clear selection')));
  out.push(h('p.play-small', attack ? 'Battles are fought when you end this phase. Only planes move in both phases: a ship that sails now stays put after the battles, though units aboard it can still land.'
    : 'Planes with nowhere to land are lost when you end this phase. You are told before that happens.'));
  return out;
}

/** The move the person has pointed at, in words, waiting for a yes. */
function orderCard(q, spot, all) {
  const going = goingTo(spot, all, sel.counts, wayNow(spot));
  if (extra.raid) { for (const l of all) if (!inRaid(spot, l)) delete going[l.key]; }
  const staying = Object.fromEntries(all.map((l) => [l.key, Math.min(sel.counts[l.key] ?? 0, l.count) - (going[l.key] ?? 0)]).filter(([, n]) => n > 0));
  const attack = q.phase === 'combat', there = zoneName(target);
  const entry = spot.group ?? Object.values(spot.parts)[0];
  const raids = attack ? raidChoices(spot.group ?? Object.values(spot.parts).find((e) => e.raid), pieceName) : [], ships = spot.load ? shipChoices(entry, pieceName) : [];
  // a raid is the bombers' alone; anything else picked stays behind, and the card says so
  const orders = ordersNow(spot, all);
  // fighters alone where they may escort: a raid of theirs is an escort for bombers another move sends
  const escort = attack && !raids.length && escortOnly(spot, all, sel.counts), escorting = extra.raid && all.some((l) => going[l.key] && spot.parts[l.key]?.escort && !spot.parts[l.key].raid);
  const what = extra.raid ? (escort ? `Escort the raid on ${there}` : `Bomb ${there}`) : dropWords(spot, there, attack).text;
  const yes = extra.raid ? (escort ? 'Send the escort' : 'Send the raid') : spot.load ? 'Board' : attack && spot.battle ? 'Attack' : spot.unload ? 'Land them' : 'Move them';
  const send = () => act(orders, sending(spot, orders, there));
  sendTarget = orders.length ? send : null;
  // a landing across the sea: its orders in words, the sea to land from where there is a choice, the sea battle that comes first
  const sea = extra.raid ? null : dropView({ spot, there, attack, lines: all, counts: sel.counts, keys: Object.keys(going), name: pieceName, word: unitWord, way: wayNow(spot), place: placeName, joins: leansHere(target) });
  const mine = stackOf(raw.board, theirZone(target, names), q.seat).length > 0;
  const choose = (label, key, choices, none) => h('label.play-pick', label, ' ',
    h('select', { on: { change: (e) => { extra = { ...extra, [key]: e.target.value || null }; render(); } } }, [[none, '']].concat(choices.map((c) => [c.label, c[key]])).map(([text, value]) => h('option', { value, selected: (extra[key] ?? '') === value }, text))));
  return h('div.note.order', { role: 'group', 'aria-label': 'The move you pointed at' },
    h('p', h('b', `${what}?`)),
    h('p', sentence(`Going: ${lineWords(all, going, pieceName)}`)),
    total(staying) ? h('p', sentence(`Staying: ${lineWords(all, staying, pieceName, true)}${spot.load ? ' (the ships there have no more room, or these cannot board)' : sea?.steps ? ' (the ships have no more room, or these cannot make a landing)' : ''}`)) : null,
    sea?.steps ? h('p.play-small', `${sea.steps.map((step, i) => (i ? step[0].toLowerCase() + step.slice(1) : step)).join(', then ')}.`) : null,
    sea?.ways ? h('label.play-pick', 'Land from: ', h('select', { on: { change: (e) => { extra = { ...extra, way: e.target.value }; render(); } } }, sea.ways.list.map((w) => h('option', { value: w.key, selected: w.key === sea.ways.on }, w.name)))) : null,
    sea?.warn ? h('p.play-small', sea.warn) : null,
    sea?.joins ? h('p', sea.joins) : null,
    raids.length ? choose('Bombers:', 'raid', raids.map((r) => ({ ...r, label: `bomb the ${r.label.toLowerCase()}` })), 'fight, do not bomb') : null,
    escort ? h('label.play-check', h('input', { type: 'checkbox', checked: !!extra.raid, on: { change: (e) => { extra = { ...extra, raid: e.target.checked ? true : null }; render(); } } }), ' Fly as escort to a bombing raid there') : null,
    escorting ? h('p.play-small', 'Escorts fight only the planes that rise to meet the raid.') : null,
    ships.length ? choose('Which ship:', 'ship', ships, 'any with room') : null,
    h('div.play-actions',
      h('button.btn.primary.big', { disabled: !orders.length, title: 'Enter', on: { click: send } }, yes),
      h('button.btn', { title: 'Esc', on: { click: () => closeDrop() } }, 'Not there'),
      mine && h('button.btn', { on: { click: () => select(target) } }, 'Select the stack there instead')));
}

/** The dice of a battle so far, a row a throw: who threw, each face, the hits in bold and counted in words. */
function diceRows(battle) {
  const rounds = roundsOf(fights.events, battle);
  if (!rounds.length) return [];
  return [h('h3', 'The battle so far'), h('ul.play-dice', rounds.slice(-8).map((r) => h('li',
    h('span.by', `${powerName(r.by)}: `), r.rolls.map((d) => h(d.hit ? 'b' : 'span', `${d.face} `)), h('span.play-small', `(${plural(r.hits, 'hit')}${r.lost && total(r.lost.killed) ? `; ${powerName(r.lost.of)} lost ${unitWords(r.lost.killed, pieceName)}` : ''})`))))];
}

/** While a battle is shown over the map its question is answered there: the panel only says so. A battle sent back to the map can be opened again. */
function onScene(q) {
  if (fight.on === q.battle) return [h('p', `The battle in ${placeName(q.site)} is on the map. Your choice is asked there.`)];
  return null;
}
const sceneButton = (q) => (fight.can(q.battle) ? [h('div.play-actions', h('button.btn', { on: { click: () => fight.open(q.battle) } }, 'Show the battle'))] : []);

function lossesPanel(q) {
  if (onScene(q)) return onScene(q);
  const power = powerOf(q.seat), choice = lossesChoice(q);
  losing ??= { killed: choice.tough.length ? {} : lossesStart(q), hit: [...choice.tough].slice(0, q.hits) };
  const answer = lossesAnswerOf(q, losing), used = answer.killed.length + (answer.damaged?.length ?? 0);
  const out = [h('p', `${plural(q.hits, 'hit')} to take in ${placeName(q.site)}.`), ...sceneButton(q), ...diceRows(q.battle)];
  if (choice.tough.length) {
    out.push(h('p.play-small', 'A ship here can take one hit and stay afloat. Tick the ships that take a hit; sinking one from fresh costs two.'));
    out.push(h('div.play-rows', choice.tough.map((id, i) => {
      const type = q.from.find((u) => u.id === id)?.type, on = losing.hit.includes(id);
      return h('label.play-check', h('input', { type: 'checkbox', checked: on, on: { change: () => { losing.hit = on ? losing.hit.filter((x) => x !== id) : [...losing.hit, id]; render(); } } }), ` ${pieceName(type)} ${i + 1} takes a hit and stays afloat`);
    })));
  }
  out.push(h('div.play-rows', Object.entries(choice.kinds).map(([type, n]) => unitRow(type, power, `${n} in the battle`, losing.killed[type] ?? 0, n, (v) => { losing.killed[type] = v; render(); }))));
  out.push(h('div.play-sum', h('span', `${used} of ${q.hits} ${q.hits === 1 ? 'hit' : 'hits'} taken`)));
  out.push(h('div.play-actions',
    h('button.btn.lose.big', { disabled: !lossesFit(q, losing), on: { click: () => act(answer, 'Taking the losses…') } }, 'Lose these'),
    h('button.btn', { on: { click: () => act({ suggested: true }, 'Taking the losses…') } }, 'Let the computer choose')));
  return out;
}

// ---- a place looked at (the original's zone card): whose it is, what it is worth, what stands there, who is there
/** What stands under a land's name when no power holds it: the original's words. */
const UNOWNED = { impassable: 'Impassable', strict: 'Strict neutral', axis: 'Pro-Axis neutral', allies: 'Pro-Allies neutral', dutch: 'Dutch' };
const seaLine = (id) => (mapZone(id)?.name ? `Sea zone ${id.replace(/^sz/, '')}` : 'Open sea');
function viewOf(id) {
  const name = theirZone(id, names), entry = name ? raw?.board?.[name] : null;
  if (!entry) return null;
  const sea = isSeaZone(id), info = mapZone(id) ?? {}, status = sea ? null : landStatus(game, id);
  return placeView({ entry, name: zoneName(id), line: sea ? seaLine(id) : status ? UNOWNED[status] : null, ...(sea || status ? { owner: null } : {}), closed: status === 'impassable',
    city: info.vc ?? null, capital: info.capital ? POWERS[info.capital]?.name ?? null : null,
    canals: sea ? [] : canals().filter((c) => c.control.includes(id)).map((c) => ({ name: c.name, side: canalHolder(game, c.id) })),
    powerName, thing: (type) => FACILITY[type]?.[1] ?? null });
}
function placeBox() {
  const v = looked && running && raw ? viewOf(looked) : null;
  if (!v) return null;
  const ours = (owner) => (POWERS[POWER[owner]] ? POWER[owner] : null);
  return h('div.zonecard', { role: 'region', 'aria-label': `About ${v.name}` },
    h('div.zt', v.sea ? null : emblem(ours(v.owner) ?? 'neutral'), h('div', h('h3', v.name), h('div.dim', v.line))),
    v.chips.length ? h('div.chips', v.chips.map((c) => h(`span.chip${c.startsWith('Victory city') ? '.vc' : ''}`, c))) : null,
    v.units.length ? h('div.play-rows', v.units.map((u) => h('div.urow', pieceIcon(u.type, ours(u.owner)), h('div.nm', pieceName(u.type), h('small', powerName(u.owner))), h('span.ct.num', String(u.n)))))
      : h('p.play-small', 'No units here.'),
    h('div.play-actions', h('button.btn.small', { on: { click: () => { looked = null; render(); } } }, 'Close')));
}
/** The words beside the pointer when it rests on a place: its name, whose it is and its worth, how many units. */
board.tipFor = (id) => {
  const v = running && raw ? viewOf(id) : null;
  if (!v) return null;
  const n = v.units.reduce((a, u) => a + u.n, 0), worth = v.chips.find((c) => c.endsWith(' PU')), city = v.chips.find((c) => c.startsWith('Victory city'));
  return [h('b', v.name), h('div.muted', [v.line, worth, city?.replace('Victory city', 'victory city')].filter(Boolean).join(' · ')), n ? h('div.dim', plural(n, 'unit')) : null];
};

function placePanel(q) {
  const power = powerOf(q.seat), kinds = kindsToPlace(q.toPlace), spots = [...placing.places.values()], n = total(q.toPlace);
  if (!kinds.includes(placing.type)) placing.type = kinds[0] ?? null;
  // a kind of unit: clicked it is picked and its places are outlined; dragged it is carried onto the map
  const row = (type) => {
    const where = spotsFor(spots, type).length, on = placing.type === type;
    return h(`div.urow.click.drag${on ? '.sel' : ''}`, { role: 'button', tabindex: '0', 'aria-pressed': String(on), 'aria-label': `${pieceName(type)}: ${q.toPlace[type]} to place`,
      on: { pointerdown: (e) => dragBought(e, type), click: () => pickKind(type), keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickKind(type); } } } },
      pieceIcon(type, power), h('div.nm', pieceName(type), h('small', placing.asking ? 'Working out where it can go…' : where ? `${plural(where, 'place')} to put it` : 'Nowhere to place it now')),
      h('span.ct.num', String(q.toPlace[type])));
  };
  const there = placing.type ? spotsFor(spots, placing.type) : [];
  const income = incomeLines(q.seat), collects = collectWords(incomeOf(raw, q.seat));
  return [
    h('p.play-small', !n ? 'Everything is placed.' : `${TOUCHY ? 'Tap a unit, then tap an outlined place' : 'Drag a unit onto an outlined place, or click it and then the place'}, and choose how many. Ships go in the sea beside a factory.`),
    kinds.length ? h('div.play-rows', kinds.map(row)) : null,
    n && placing.note ? h('p.play-small', placing.note) : null,
    // the same places by name, for the keyboard: each opens the box at its place
    n && !placing.asking && there.length ? h('details.play-list', h('summary', `Places for ${pieceName(placing.type)} (${there.length})`),
      h('div.play-rows', there.map((p) => h('button.btn', { on: { click: () => { const id = ourZone(p.at, names); board.bringIntoView(id); openPut(id); } } }, `${placeName(p.at)}: room for ${p.max}`)))) : null,
    n && spots.length ? h('div.play-rows', h('h4', 'Room this turn'), h('div.chips', spots.map((p) => h('span.chip', `${placeName(p.at)} ${p.max}`)))) : null,
    n ? h('p.todo-line', `${plural(n, 'unit')} still to place`) : null,
    income ? h('div.section.play-income', h('h3', 'Income'), income) : null,
    riskLine(),
    h('div.play-actions', h('button.btn.primary.big', { on: { click: () => endPhase(q, 'End placing, and the turn?', 'Done placing', 'Ending the turn…') } }, collects ? `Done placing: ${collects}` : 'Done placing'))];
}

function researchPanel(q) {
  const charts = q.charts ?? [], most = q.cost > 0 ? Math.floor((q.pus ?? 0) / q.cost) : 0;
  let chart = charts[0]?.name ?? null, buy = 0;
  const count = h('span.play-count', '0');
  const tokens = stepper(0, { max: most, onChange: (v) => { buy = v; count.textContent = `${v * q.cost} PUs`; } });
  return [h('p', `You have ${plural(q.tokens ?? 0, 'research token')} and ${q.pus} PUs. A token costs ${q.cost} PUs. Every token is rolled for the chart you choose; a 6 gives an advance from it.`),
    h('label.play-pick', 'Chart: ', h('select', { on: { change: (e) => { chart = e.target.value; } } }, charts.map((c) => h('option', { value: c.name }, `${c.name} (${c.advances.length} left)`)))),
    h('div.play-sum', h('span', 'Tokens to buy'), tokens, count),
    h('div.play-actions',
      h('button.btn.primary.big', { disabled: !charts.length, on: { click: () => { if (buy + (q.tokens ?? 0) > 0) act(researchAnswer(chart, buy), 'Rolling for research…'); } } }, 'Buy and roll'),
      h('button.btn', { on: { click: () => act(researchAnswer(null, 0), 'Passing…') } }, 'No research this turn'))];
}

function politicsPanel(q) {
  // who of the other side the seat is at peace with, each with the war that can be declared on it now or the word that none can
  const list = peaceList(q, raw.war, SEAT_ROWS.flatMap((r) => r.players), sideOfPlayer, powerName);
  const declare = async (a) => {
    const what = politicsWords(a, q.seat, inWords), also = alsoWords(a, q.seat, inWords).map((line) => line[0].toUpperCase() + line.slice(1));
    if (await ask([`${what}? This cannot be undone.`, also.join(' ')].filter(Boolean).join('\n\n'), what, 'Cancel', { danger: true })) act({ action: a.name }, 'Declaring…');
  };
  const button = (a) => h('button.btn', { on: { click: () => declare(a) } }, politicsWords(a, q.seat, inWords));
  return [h('p', politicsHead(list)),
    list.peace.length ? h('h3', 'At peace with') : null,
    list.peace.length ? h('div.play-rows', list.peace.map((r) => (r.action ? button(r.action) : h('p.play-small', `${r.name}: no war can be declared on it now.`)))) : null,
    list.others.length ? h('div.play-rows', list.others.map(button)) : null,
    h('div.play-actions', h('button.btn.primary.big', { on: { click: () => act({ done: true }, 'Going on…') } }, 'Go on to the moves'))].filter(Boolean);
}

/** More than one battle to fight: each with its kind and the engine's odds, to fight or to look at on its card first. */
function battlePanel(q) {
  const rows = battleChoices(q, { word: (at) => plan.word(at), place: placeName, isSea: seaName });
  const show = (b) => { const id = ourZone(b.at, names); if (id) board.bringIntoView(id); if (plan.at === b.at) plan.close(); else plan.look(b.at); render(); };
  return [h('p', `You have more than one battle to fight. Choose which comes next. ${CLICKS} a battle on the map, or here, to see both sides first.`),
    h('div.play-rows', rows.map((b) => h(`div.play-battle${plan.at === b.at ? '.on' : ''}`, h('div.nm', b.name, h('small', b.odds ? `${b.kind} · ${b.odds}` : b.kind)),
      b.card ? h('button.btn', { 'aria-pressed': String(plan.at === b.at), 'aria-label': `${plan.at === b.at ? 'Hide' : 'Show'} both sides in ${b.name}`, on: { click: () => show(b) } }, plan.at === b.at ? 'Hide' : 'Both sides') : null,
      h('button.btn.primary', { 'aria-label': `Fight in ${b.name}`, on: { click: () => fightAt(b) } }, 'Fight here'))))];
}

function retreatPanel(q) {
  if (onScene(q)) return onScene(q);
  return [h('p', q.submerge ? `Your submarines in ${placeName(q.site)} may dive and sit this battle out.` : `The battle in ${placeName(q.site)} goes on. Fight another round, or fall back.`), ...sceneButton(q), ...diceRows(q.battle),
    h('div.play-actions', retreatChoices(q, placeName).map((c) => h(`button.btn.big${c.main ? '.primary' : ''}`, { on: { click: () => act(c.answer, c.main ? 'Fighting on…' : 'Falling back…') } }, c.label)))];
}

function confirmPanel(q) {
  return [h('p', confirmWords(q, placeName, pieceName)),
    h('div.play-actions', h('button.btn.primary.big', { on: { click: () => act({ yes: true }, 'Answering…') } }, 'Yes'), h('button.btn.big', { on: { click: () => act({ yes: false }, 'Answering…') } }, 'No'))];
}

function pickPlacePanel(q) {
  return [h('p', q.text ?? 'Choose a place.'),
    h('div.play-rows', (q.places ?? []).map((name) => h('button.btn', { on: { click: () => act(pickPlaceAnswer(name), 'Answering…') } }, placeName(name)))),
    q.none ? h('div.play-actions', h('button.btn', { on: { click: () => act(pickPlaceAnswer(null), 'Answering…') } }, 'Nowhere')) : null].filter(Boolean);
}

function pickUnitsPanel(q) {
  const power = powerOf(q.seat), kinds = {};
  for (const u of q.from ?? []) kinds[u.type] = (kinds[u.type] ?? 0) + 1;
  return [h('p', q.text ?? 'Choose units.'),
    h('div.play-rows', Object.entries(kinds).map(([type, n]) => unitRow(type, power, `${n} to choose from`, picking[type] ?? 0, n, (v) => { picking[type] = v; render(); }))),
    h('div.play-actions', h('button.btn.primary.big', { on: { click: () => act(pickUnitsAnswer(q, picking), 'Answering…') } }, total(picking) ? 'Choose these' : 'Choose none'))];
}

const PANELS = { purchase: buyPanel, move: movePanel, losses: lossesPanel, place: placePanel, research: researchPanel, politics: politicsPanel, battle: battlePanel, retreat: retreatPanel,
  confirm: confirmPanel, pickPlace: pickPlacePanel, pickUnits: pickUnitsPanel };

/** Every power's money, the person's own first. */
function money() {
  if (!raw) return null;
  const mine = new Set(myPlayers().map(powerOf));
  const rows = Object.entries(POWERS).map(([id, p]) => {
    const pus = id === 'uk' ? `${game.powers.uk.pus} + ${game.powers.uk.pacific?.pus ?? 0}` : game.powers[id]?.pus ?? 0;
    const gets = (SEAT_ROWS.find((r) => r.power === id)?.players ?? []).map((player) => earns(player)).filter(Boolean);
    return h(`tr${mine.has(id) ? '.me' : ''}`, h('td', p.name), h('td', `${pus} PUs`), h('td', gets.length ? `+${gets.map((inc) => inc.total).join(' + ')}` : ''));
  });
  // this person's own powers, line by line: which bonuses each has now, whatever the step
  const own = myPlayers().map((player) => [player, earns(player)]).filter(([, inc]) => inc).map(([player, inc]) =>
    h('details.play-list.play-income', { open: incomeOpen.has(player), on: { toggle: (e) => { if (e.target.open) incomeOpen.add(player); else incomeOpen.delete(player); } } }, h('summary', `${powerName(player)}${player === 'UK_Pacific' ? ' (Pacific)' : ''}: ${inc.held ? `+${inc.total} a turn${inc.atRisk ? `, up to ${inc.atRisk} at risk` : ''}` : 'no income'}`), h('div.section', incomeLines(player))));
  return h('div.play-rows', h('table.play-money', h('thead', h('tr', h('th', ''), h('th', 'Has'), h('th', 'Collects'))), h('tbody', rows)), own);
}

/** What this map and these rules do not share: shown, never hidden. And how quick the answers have been. */
function odd() {
  const out = [];
  if (unknown.length) out.push(h('div.note', `Not shown on this map: ${unknown.join(', ')}.`));
  if (raw && missing.length) out.push(h('p.play-small', `Not in these rules, so nothing can enter: ${missing.map((id) => zoneName(id)).join(', ')}.`));
  if (asks?.count) out.push(h('p.play-small', `The engine was asked ${plural(asks.count, 'time')} where units can go and the like; the slowest answer took ${asks.slowest} ms.`));
  return out.length ? h('div.play-rows', out) : null;
}

// for looking at the page from outside: where a zone is on screen, and what the page holds
window.playPage = { board, at: (zone) => board.screenPos(zone), get state() { return { me, running, info, question: raw?.question ?? null, step: raw?.step ?? null, sel, target, reach: reach && [...reach.entries.keys()], places: placing && [...placing.places.keys()], placing: placing && { type: placing.type, put: placing.put, asking: !!placing.asking },
  acting, seating, trouble, misses, unknown, missing, asks, card, play: play && { i: play.i, of: play.scenes.length }, lines: rec.lines.length, moves: rec.moved.length, seenAt }; } };

if (inRoom) {
  // The line to the room: this person is seen to be here, and the room says when the game has moved or a seat has changed.
  line = roomSocket({
    game: net.game, token: browser.token, name: me,
    onPoke(m) {
      const war = JSON.stringify(m.war ?? null);
      if (m.room) info = { ...info, ...roomSeats(m.room), room: m.room }; // seats and who is here, without a look
      // While an answer is out its reply brings the game back, so the nudge is only remembered (see act).
      if (war !== lastWar || !raw) { lastWar = war; if (acting) missed = war; else refresh(); } else if (seen() !== drawn) render();
    },
    onChat: chatNews,
    onError: (text) => toast(text, 'error'),
    onStatus(status) {
      if (status === 'signin') location.replace(`/g/${net.game}`);
      else if (status === 'missing') { gone = true; clearTimeout(timer); render(); }
      else if (status === 'outdated') tellUpdate(); // said once, with a Reload button: nobody is reloaded in the middle of a turn
      else { lineDown = status === 'offline'; refresh(); } // open again, or down: look now, and by the clock while it is down
    },
  });
  document.addEventListener('visibilitychange', tellSeen);
}
live = true;
refresh();
