// Who is signed in, and the box that offers "Sign in with Google". Everybody has to sign in (2026-12-23; home.js draws the
// first screen), except on a server without a Google ID, such as one for test games: there the seats stay with the browser.
// Google gives this page a token; our server checks it (src/auth.js) and remembers the browser in a cookie no script can read.
import { h, toast } from './ui.js';
import { me, recentGames } from './net.js';

const GOOGLE = 'https://accounts.google.com/gsi/client'; // Google asks for its script to be loaded from here, never from a copy
let library = null;
function loadGoogle() {
  return (library ??= new Promise((ok, no) => {
    const tag = h('script', { src: GOOGLE, on: { load: ok, error: () => { library = null; tag.remove(); no(new Error('unreachable')); } } });
    document.head.append(tag);
  }));
}

/** What the server says about this visitor: { google, nonce, me, games }. `offline`: it couldn't be asked. */
export async function whoAmI() {
  try {
    const r = await fetch('/api/me', { signal: AbortSignal.timeout(10_000) });
    if (r.ok) return await r.json();
  } catch { /* the game's own files still open without the server */ }
  return { google: null, me: null, games: [], offline: true };
}
/** Is the first screen all there is for this visitor? */
export const needsSignIn = (who) => !who.me && !!(who.google || who.offline);

const CHANGED = 'gf.account'; // when somebody last signed in or out in this browser
/** Call `f` when somebody signs in or out in another tab: a game open here without a seat isn't told by the server. */
export function onAccountChange(f) {
  const heard = (e) => { if (e.key === CHANGED) f(); };
  globalThis.addEventListener('storage', heard);
  return () => globalThis.removeEventListener('storage', heard);
}

/** The account's games, then the ones only this browser remembers. */
export const mergeGames = (mine, here) => [...mine, ...here.filter((g) => !mine.some((m) => m.id === g.id))];

/**
 * The box: an offer to sign in, or who is signed in. `why`: what signing in is good for. `who`: what the server has just said,
 * when the page has asked already. `show(who)`: called each time it is drawn. `done()`: called after someone has signed in or
 * out, instead of drawing it again.
 */
export function accountBox({ why = 'Sign in to play.', who: known = null, show = () => {}, done = null }) {
  const box = h('div.account', { hidden: true });

  async function draw() {
    const who = await (known ?? whoAmI()); // `show` is never called before the page has its box
    known = null;
    box.hidden = !who.me && !who.google;
    if (who.me) signedIn(who.me); else if (who.google) offer(who);
    show(who);
  }

  function offer(who) {
    const spot = h('div.google');
    box.replaceChildren(h('p', why), spot);
    loadGoogle().then(() => {
      const google = globalThis.google.accounts.id;
      google.initialize({ client_id: who.google, nonce: who.nonce, callback: signIn });
      google.renderButton(spot, { theme: 'filled_black', size: 'large', text: 'signin_with' });
    }).catch(() => spot.replaceChildren(h('p', 'Google\'s sign-in can\'t be reached just now.'), h('button.btn', { type: 'button', on: { click: draw } }, 'Try again')));
  }

  function signedIn({ name, email, mail }) {
    box.replaceChildren(h('p', 'Signed in as ', h('b', name), email ? h('small', email) : null),
      h('button.btn', { type: 'button', on: { click: signOut } }, 'Sign out'),
      ...(mail === undefined ? [] : [h('label.check', h('input', { type: 'checkbox', checked: mail, on: { change: turnEmails } }), 'Email me when it\'s my turn')])); // not where the server sends none
  }
  async function turnEmails({ target }) {
    const on = target.checked;
    if (!(await post('/api/emails', { on }))) target.checked = !on;
  }

  async function post(path, body) {
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) return true;
      toast(await r.text(), 'error');
    } catch { toast('The server can\'t be reached. Try again in a moment.', 'error'); }
    return false;
  }
  const tellTabs = () => localStorage.setItem(CHANGED, String(Date.now()));
  async function signIn({ credential }) {
    // With the games this browser knows: the seats it holds in them go to the account.
    if (await post('/api/auth/google', { credential, token: me.token, games: recentGames().map((g) => g.id) })) {
      tellTabs();
      if (done) { done(); return; }
    }
    await draw(); // after a failure too: the server asks a new question, and only its answer will do
  }
  async function signOut() {
    if (await post('/api/auth/out', {})) { tellTabs(); if (done) done(); else await draw(); }
  }

  draw();
  return box;
}
