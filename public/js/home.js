// The first screen, for whoever isn't signed in, and home: create a game (ruleset + options) or join one by code.
import { h, toast } from './ui.js';
import { RULESETS, OPTIONS, HOUSE_NOTE } from '../engine/rules.js';
import { inviteCode } from './invite.js';
import { me } from './net.js';
import { miniMap } from './board.js';
import { accountBox } from './account.js';
import { yourGames } from './yourgames.js';
import { canInstall, installGame, onInstallChange } from './install.js';

/** The map and the title, beside whatever a visitor can do here. */
const front = (...side) => {
  const map = h('div.hero-map');
  miniMap(map).catch(() => {});
  return h('div.home',
    h('section.home-hero', map,
      h('div.title',
        h('h1', 'Global Front ', h('span', '1940')),
        h('p', 'Nine powers, one world at war. Claim a nation, send friends the link, and take your turns whenever you\'re online.'))),
    h('section.home-side', side));
};

/**
 * The first screen (2026-12-23): sign in, and nothing else. `who`: what the server said. `game`: they came by the link to
 * a game, and go on to it. `again()`: open the page afresh, now that someone is signed in or the server may be back.
 */
export function renderSignIn(app, who, { game = false, again }) {
  app.append(front(h('div.signin', who.offline
    ? [h('h2', 'The server can\'t be reached'),
      h('p', 'The game needs a connection to open. Check yours, or try again in a moment.'),
      h('button.btn.primary', { type: 'button', on: { click: () => again() } }, 'Try again')]
    : [h('h2', 'Sign in to play'),
      accountBox({ who, done: again, why: game
        ? 'This link opens a game. Sign in and you go straight to it.'
        : 'Your seats and games stay with your Google account, on every device you play on.' }),
      h('small', `We keep your name, your email address and the list of your games${who.mail ? ', and email you when it\'s your turn, unless you switch that off' : ''}. We never see your password.`)])));
  const back = () => again();
  if (who.offline) globalThis.addEventListener?.('online', back);
  return { destroy() { globalThis.removeEventListener?.('online', back); } };
}

/** `who`: what the server has just said about this visitor, if it was asked. `triplea`: a game on TripleA's engine can be made here. */
export function renderHome(app, go, who = null, triplea = false) {
  const nameIn = h('input.input', { name: 'name', value: me.name, maxlength: 24, placeholder: 'What should others call you?', required: true });
  const titleIn = h('input.input', { name: 'title', maxlength: 60, placeholder: 'e.g. Friday night war' });
  const rules = h('div.rulesets', Object.values(RULESETS).map((r, i) => h('label.ruleset',
    h('input', { type: 'radio', name: 'rules', value: r.id, checked: i === 0 }),
    h('span', h('b', r.name), h('small', r.blurb)))));
  // Where the server has TripleA's engine, a game can be made on it. Such a game plays our Standard, with Standard's own
  // options: the list of rulesets is put away while the box is ticked.
  const engineIn = triplea ? h('input', { type: 'checkbox', name: 'engine' }) : null;
  // Only the on/off options the chosen ruleset allows are offered (LHTR has no bonuses or scramble).
  const optBox = h('div.ruleset-opts');
  const checks = {};
  const showOptions = () => {
    const r = (!engineIn?.checked && RULESETS[rules.querySelector('input[name=rules]:checked')?.value]) || RULESETS.standard;
    optBox.replaceChildren(...r.hostOptions.filter((k) => OPTIONS[k].type === 'choice').map((k) => {
      checks[k] ??= h('select.input', Object.entries(OPTIONS[k].choices).map(([v, text]) => h('option', { value: v, selected: +v === OPTIONS[k].default }, text)));
      return h('label.field', h('span', OPTIONS[k].label), checks[k]);
    }), ...r.hostOptions.filter((k) => OPTIONS[k].type === 'bool').map((k) => {
      checks[k] ??= h('input', { type: 'checkbox', checked: OPTIONS[k].default ?? true });
      return h('label.check', checks[k], OPTIONS[k].label);
    }), r.hostOptions.some((k) => OPTIONS[k].off) ? h('small.dim', HOUSE_NOTE) : '');
  };
  rules.addEventListener('change', showOptions);
  const rulesField = h('div.field', h('span', 'Ruleset'), rules);
  engineIn?.addEventListener('change', () => { rulesField.style.display = engineIn.checked ? 'none' : ''; showOptions(); }); // (`hidden` loses to the field's own display)
  const createBtn = h('button.btn.primary.big', { type: 'submit' }, 'Create game');

  const form = h('form', {
    on: {
      submit: async (e) => {
        e.preventDefault();
        const name = nameIn.value.trim();
        if (!name) { nameIn.focus(); return; }
        me.name = name;
        createBtn.disabled = true;
        createBtn.textContent = 'Creating…';
        try {
          const r = await fetch('/api/games', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              name: titleIn.value.trim() || `${name}'s war`,
              rules: form.querySelector('input[name=rules]:checked').value,
              options: Object.fromEntries([...optBox.querySelectorAll('input, select')].map((el) => [Object.keys(checks).find((k) => checks[k] === el), el.matches('select') ? +el.value : el.checked])),
              token: me.token,
              ...(engineIn?.checked && { engine: 'triplea', invite: inviteCode() ?? undefined }),
            }),
          });
          if (r.status === 401) { location.reload(); return; } // signed out since, in another tab
          if (!r.ok) throw new Error(await r.text());
          const { id } = await r.json();
          go(`/g/${id}`);
        } catch (err) {
          toast(`Couldn't create the game: ${err.message}`, 'error');
          createBtn.disabled = false;
          createBtn.textContent = 'Create game';
        }
      },
    },
  },
  h('label.field', h('span', 'Your name'), nameIn),
  h('label.field', h('span', 'Game title'), titleIn),
  engineIn && h('label.check', engineIn, 'Play on TripleA\'s engine (trial)'),
  engineIn && h('small.dim', 'TripleA judges every move and rolls the dice. Such a game plays our Standard 1940 rules; the other rulesets come later.'),
  rulesField,
  optBox,
  createBtn);
  showOptions();

  const code = h('input.input', { placeholder: 'Game code or link', 'aria-label': 'Game code or link' });
  const join = h('form.join', {
    on: {
      submit: (e) => {
        e.preventDefault();
        const m = code.value.trim().match(/([a-z0-9]{7})\s*$/i);
        if (!m) { toast('That doesn\'t look like a game code.', 'error'); return; }
        if (nameIn.value.trim()) me.name = nameIn.value.trim();
        go(`/g/${m[1].toLowerCase()}`);
      },
    },
  }, code, h('button.btn', { type: 'submit' }, 'Join'));

  const joining = h('div.section', h('h2', 'Join a game'), join);
  // Your games: the account's, once the server has said who is signed in, and the ones this browser remembers.
  const games = yourGames(go), recent = games.el;
  games.show([]);
  const account = accountBox({ who, done: () => location.reload(), show: (now) => {
    games.show(now.games);
    (now.me ? account : joining).after(recent); // someone who signs in has mostly come back for a game
  } });
  // Offered only where the browser can install the game, and not once it's installed.
  const install = h('div.install', h('button.btn', { type: 'button', on: { click: () => installGame() } }, 'Install the game'),
    h('small', 'Opens in its own window, with the map kept on this computer so it starts quickly.'));
  const showInstall = () => { install.hidden = !canInstall(); };
  showInstall();
  const offInstall = onInstallChange(showInstall);
  app.append(front(account, h('div.section', h('h2', 'New game'), form), joining, recent, install));
  return { destroy() { offInstall(); } };
}
