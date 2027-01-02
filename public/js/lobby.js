// Lobby: nine seats, ruleset, start button.
import { h, emblem, toast } from './ui.js';
import { ORDER, POWERS, SIDES } from '../engine/powers.js';
import { RULESETS, OPTIONS, HOUSE_NOTE, houseRules } from '../engine/rules.js';
import { economies, economyOf } from '../engine/state.js';
import { LANDS } from '../engine/board.js';
import { me } from './net.js';
import { accountBox } from './account.js';
import { BOT_LEVELS } from '../engine/bot.js';

/** What power p starts with under these rules: "28 + 17" for a UK with two treasuries, Europe's and the Pacific's (audit D85). */
const startMoney = ({ rules }, p) => {
  const g = { rules }; // all the engine needs to know which treasuries there are
  return RULESETS[rules]?.startPus?.[p]
    ?? economies(g, p).map((e) => LANDS.filter((l) => l.owner === p && economyOf(g, p, l.id) === e).reduce((n, l) => n + (l.value || 0), 0)).join(' + ');
};

/** TripleA's own computer players, by the level a seat is given to them under (the server's names: src/war.js). */
const T_LEVELS = { 't-easy': 'TripleA Easy', 't-fast': 'TripleA Fast', 't-hard': 'TripleA Hard' };
/** The computer players a seat of this game can be given to, as [level, name]: ours, and in a game on TripleA's engine also TripleA's own, until the war starts. */
export const levelsFor = (room) => [...Object.entries(BOT_LEVELS).map(([id, l]) => [id, l.name]), ...(room?.engine === 'triplea' && !room.started ? Object.entries(T_LEVELS) : [])];

/** The host's list for seat p: give it to the computer at one of its levels, change the level (`now`), or free it. `ask` is what an open list says. */
export const botPicker = (p, name, now, act, ask = 'Computer…', levels = levelsFor(null)) => h('select.input.bot-pick', {
  'aria-label': `Computer player for ${name}`,
  on: { change: (e) => { const v = e.target.value; if (v) act(v === 'free' ? { t: 'release', power: p } : { t: 'bot', power: p, level: v }); } },
},
now ? null : h('option', { value: '' }, ask),
levels.map(([id, level]) => h('option', { value: id, selected: id === now }, now ? `Computer: ${level}` : level)),
now ? h('option', { value: 'free' }, 'Free seat') : null);

/** A game link the server doesn't know: mistyped, or the game is gone. `deleted`: it was deleted while this page was open. */
export function renderMissing(app, id, go, deleted = false) {
  const home = (e) => { e?.preventDefault(); go('/'); };
  app.append(h('div.room',
    h('header.topbar', h('a.brand', { href: '/', on: { click: home } }, 'Global Front ', h('span', '1940'))),
    h('div.lobby',
      h('div.missing',
        deleted ? [h('h1', 'This game was deleted'), h('p', 'Whoever made it has deleted it, for everybody in it.')]
          : [h('h1', 'No such game'),
            h('p', 'There is no game at this link (', h('code', id), '). It may have been deleted, or copied wrong: ask whoever sent it to copy the invite link again.')],
        h('button.btn.primary', { on: { click: home } }, 'Back to the home screen')))));
  return {};
}

export function renderLobby(app, room, go) {
  const nameOf = (p) => RULESETS[room.room.rules]?.powerNames?.[p]?.name ?? POWERS[p].name;
  const codeOf = (p) => RULESETS[room.room.rules]?.powerNames?.[p]?.code ?? POWERS[p].code;
  const root = h('div.room',
    h('header.topbar',
      h('a.brand', { href: '/', on: { click: (e) => { e.preventDefault(); go('/'); } } }, 'Global Front ', h('span', '1940'))),
    h('div.lobby'));
  app.append(root);
  const body = root.querySelector('.lobby');

  // Every message from the server comes through update(). A part of the page is drawn again only when what it shows has
  // changed, so a name being typed, an open list or a click half made is left alone while others claim their seats.
  const drawn = new Map();
  const part = (el, shows, draw) => {
    const now = JSON.stringify(shows);
    if (drawn.get(el) === now) return;
    drawn.set(el, now);
    el.replaceChildren(...[draw()].flat().filter(Boolean));
  };

  const act = (msg, el = settings) => room.send(msg).catch((e) => {
    toast(e.message, 'error');
    drawn.delete(el); // a choice that didn't get through goes back to what the game has
    update();
  });

  function drawSeat(p) {
    const el = cards[p], seat = room.room.seats[p];
    const mine = seat?.mine;
    let btn;
    const computer = () => botPicker(p, nameOf(p), seat?.bot, (msg) => act(msg, el), undefined, levelsFor(room.room));
    if (!seat) {
      const claim = h('button.btn.primary', { on: { click: () => act({ t: 'claim', power: p }) } }, 'Claim');
      btn = room.room.isHost ? h('div.seat-acts', computer(), claim) : claim;
    } else if (seat.bot) btn = room.room.isHost ? computer() : null;
    else if (mine) btn = h('button.btn', { on: { click: () => act({ t: 'release', power: p }) } }, 'Release');
    else if (room.room.isHost) btn = h('button.btn.ghost.danger', { on: { click: () => act({ t: 'release', power: p }) } }, 'Free seat');
    el.classList.toggle('taken', !!seat);
    return [
      emblem(p, 'em', codeOf(p)),
      h('div.who',
        h('b', nameOf(p)),
        seat
          ? h('small', h('span', { class: `dot${seat.online ? ' on' : ''}` }), h(`span.claimed${mine ? '.me' : ''}${seat.bot ? '.bot' : ''}`, mine ? `You (${seat.name})` : seat.name))
          : h('small', room.room.engine === 'triplea' ? 'Open' : `Open · starts with ${startMoney(room.room, p)} PUs`)),
      btn || h('span')];
  }

  const cards = Object.fromEntries(ORDER.map((p) => [p, h('div.seat', { style: `--pc:${POWERS[p].color}` })]));
  const head = h('div'), foot = h('div', { style: 'display:contents' }), settings = h('div');
  const nameIn = h('input.input', { value: me.name, maxlength: 24, style: 'max-width:220px', 'aria-label': 'Your name' });
  nameIn.addEventListener('change', () => { me.name = nameIn.value.trim() || 'Commander'; act({ t: 'name', name: me.name }); });
  body.append(
    h('div.lobby-head', head, inviteBox()),
    accountBox({ done: () => location.reload() }),
    h('div.seat-cols',
      ['axis', 'allies'].map((side) => h('div.seat-col', { style: `--c:var(--${side})` },
        h('h2', side === 'axis' ? 'Axis' : 'Allies'),
        h('div.seats', ORDER.filter((p) => SIDES[side].includes(p)).map((p) => cards[p]))))),
    h('div.lobby-foot', h('label.field', h('span', 'Your name'), nameIn), foot),
    settings);

  function inviteBox() {
    const link = `${location.origin}/g/${room.id}`;
    return h('div.invite', h('code', link),
      h('button.btn', { on: { click: () => navigator.clipboard.writeText(link).then(() => toast('Invite link copied.')) } }, 'Copy invite link'));
  }

  function update() {
    const r = room.room;
    const filled = ORDER.filter((p) => r.seats[p]).length;
    const mine = ORDER.filter((p) => r.seats[p]?.mine);
    const bots = ORDER.filter((p) => r.seats[p]?.bot).length, people = filled - bots;
    const house = houseRules(r.rules, r.options); // audit D94
    const triplea = r.engine === 'triplea', theirs = triplea && r.file !== 'standard'; // a game on TripleA's engine from before it had our Standard plays TripleA's own rules file: our rulesets and options are not its
    const plays = RULESETS[r.rules]?.name ?? r.rules;
    part(head, [r.name, r.rules, r.engine, r.file, filled, bots, mine.length, house], () => [
      h('h1', r.name), h('p', `${theirs ? 'TripleA\'s engine (trial)' : triplea ? `${plays} on TripleA's engine (trial)` : plays} · ${filled} of 9 nations claimed${bots ? ` · ${bots} by the computer` : ''}${mine.length ? ` · you hold ${mine.length}` : ''}`),
      house.length && !theirs ? h('p', `House rules: ${house.join(', ')}.`) : null]);
    for (const p of ORDER) part(cards[p], [r.seats[p], r.rules, r.engine, r.isHost], () => drawSeat(p));
    part(foot, [r.isHost, filled < 9, !people, starting], () => [
      h('div.grow.muted', r.isHost
        ? (filled < 9 ? 'Every nation needs a player. One person can hold several (e.g. all of the Axis), and the computer can play the rest.'
          : !people ? 'At least one nation needs a person to play it.' : 'All nations claimed. Ready when you are.')
        : 'The host starts the game once every nation is claimed.'),
      r.isHost && people && filled < 9 ? fillPicker() : null,
      r.isHost ? h('button.btn.primary.big', { disabled: starting || filled < 9 || !people, on: { click: start } }, starting ? 'Starting…' : 'Start the war') : null]);
    part(settings, [r.isHost, r.rules, r.engine, r.file, r.options], () => (theirs
      ? h('p.dim', 'This game is played on TripleA\'s engine: it judges every move and rolls the dice. It plays TripleA\'s own 1940 rules (its "Balanced" file), with research off. Our computer players and TripleA\'s own can both take seats. Starting takes a few seconds.')
      : [r.isHost ? hostSettings(r, triplea) : h('p.dim', 'Ruleset: ', RULESETS[r.rules]?.blurb ?? ''),
        triplea ? h('p.dim', 'TripleA\'s engine judges every move and rolls the dice. Our computer players and TripleA\'s own can both take seats. Starting takes a few seconds.') : null]));
  }

  /** The war is started once: a game on TripleA's engine takes a few seconds, and a second click must not ask again. */
  let starting = false;
  const start = () => {
    if (starting) return;
    starting = true;
    update();
    act({ t: 'start' }).finally(() => { starting = false; update(); });
  };

  /** One choice for all the seats nobody has taken. */
  const fillPicker = () => h('select.input.bot-pick', {
    'aria-label': 'Let the computer play the open nations',
    on: { change: ({ target: { value: level } }) => (level ? Promise.all(ORDER.filter((p) => !room.room.seats[p]).map((power) => act({ t: 'bot', power, level }, foot))) : null) },
  }, h('option', { value: '' }, 'Computers for the rest…'), levelsFor(room.room).map(([id, level]) => h('option', { value: id }, level)));

  /** `fixed`: the ruleset cannot be changed, only its options (a game on TripleA's engine, which plays Standard alone so far). */
  function hostSettings(r, fixed = false) {
    const sel = h('select.input', { on: { change: (e) => act({ t: 'settings', rules: e.target.value }) } },
      Object.values(RULESETS).map((x) => h('option', { value: x.id, selected: x.id === r.rules }, x.name)));
    const opt = (key) => h('label.check', h('input', {
      type: 'checkbox', checked: r.options?.[key] ?? OPTIONS[key].default ?? true,
      on: { change: (e) => act({ t: 'settings', options: { ...r.options, [key]: e.target.checked } }) },
    }), OPTIONS[key].label);
    // a choice of a few: Bloodbath's length
    const pick = (key) => h('select.input', { 'aria-label': OPTIONS[key].label, on: { change: (e) => act({ t: 'settings', options: { ...r.options, [key]: +e.target.value } }) } },
      Object.entries(OPTIONS[key].choices).map(([v, text]) => h('option', { value: v, selected: +v === (r.options?.[key] ?? OPTIONS[key].default) }, text)));
    const picks = (RULESETS[r.rules]?.hostOptions ?? []).filter((k) => OPTIONS[k].type === 'choice');
    // Only the on/off options this ruleset allows (LHTR has no bonuses or scramble).
    const opts = (RULESETS[r.rules]?.hostOptions ?? []).filter((k) => OPTIONS[k].type === 'bool');
    return h('div.lobby-settings',
      fixed ? h('div.field', h('span', 'Ruleset'), h('b', RULESETS[r.rules]?.name ?? r.rules), h('small.dim', RULESETS[r.rules]?.blurb ?? ''))
        : h('label.field', h('span', 'Ruleset'), sel, h('small.dim', RULESETS[r.rules]?.blurb ?? '')),
      ...picks.map((k) => h('label.field', h('span', OPTIONS[k].label), pick(k))),
      opts.length ? h('div.field', h('span', 'Options'), ...opts.map(opt), opts.some((k) => OPTIONS[k].off) ? h('small.dim', HOUSE_NOTE) : null) : null);
  }

  return { update, destroy() {} };
}
