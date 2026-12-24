// "Your games" on the home page: a link to each, and a button that takes it away (2026-12-24). Whoever made a game deletes
// it for everybody; anyone else only takes it off their own list. Which of the two it is, the game's room says when asked.
import { h, ask as askFirst, toast } from './ui.js';
import { me, recentGames, forgetGame } from './net.js';
import { mergeGames } from './account.js';

const names = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);

/** What to ask before `name` goes. `is`: what the server says of it: { host, others, plays }. */
export function question(name, { host, others, plays }) {
  if (host) return { yes: 'Delete game', danger: true, text: `Delete "${name}"?\n\n${others.length
    ? `${names(others)} ${others.length > 1 ? 'are' : 'is'} in it too: it goes for everybody, and that can't be undone.` : 'The whole game goes, and that can\'t be undone.'}` };
  return { yes: 'Remove from my list', danger: false, text: `Remove "${name}" from your list?\n\n${others.length ? 'The game goes on for the others' : 'The game itself stays'}, and its link brings it back.${plays.length
    ? `\n\nYou still play ${names(plays)} in it, so the others will still wait for your turns.` : ''}` };
}

/** The list. `go`: open a page of the game; `ask` and `reload` are the page's own, but for tests. */
export function yourGames(go, { ask = askFirst, reload = () => location.reload() } = {}) {
  const el = h('div.section');
  let mine = []; // the account's games; the ones this browser remembers come after them
  const busy = new Set();

  function draw() {
    const games = mergeGames(mine, recentGames());
    el.hidden = !games.length;
    el.replaceChildren(h('h2', 'Your games'), h('div.recent', games.map((g) => h('div.game-row',
      h('a', { href: `/g/${g.id}`, on: { click: (e) => { e.preventDefault(); go(`/g/${g.id}`); } } }, h('span', g.name || g.id), h('span.dim', g.id)),
      h('button.btn.ghost', { type: 'button', 'aria-label': `Remove ${g.name || g.id}`, on: { click: () => remove(g) } }, 'Remove')))));
  }

  const tell = (id, what) => fetch(`/api/games/${id}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: me.token }) });
  function off(id) {
    mine = mine.filter((g) => g.id !== id);
    forgetGame(id);
    draw();
  }

  async function remove({ id, name }) {
    if (busy.has(id)) return;
    busy.add(id);
    try {
      let r = await tell(id, 'mine'), what = 'forget', done = 'That game was already gone.';
      if (r.ok) {
        const is = await r.json(), q = question(name || id, is);
        if (!(await ask(q.text, q.yes, 'Cancel', { danger: q.danger }))) return;
        if (is.host) what = 'delete';
        done = is.host ? 'Game deleted.' : 'Removed from your list.';
      }
      if (r.ok || r.status === 404) r = await tell(id, what);
      if (r.status === 401) { reload(); return; } // signed out since, in another tab
      if (!r.ok && r.status !== 404) { toast(await r.text(), 'error'); return; } // 404: somebody was quicker
      off(id);
      toast(done);
    } catch { toast('The server can\'t be reached. Try again in a moment.', 'error'); } finally { busy.delete(id); }
  }

  return { el, show(games) { mine = games; draw(); } };
}
