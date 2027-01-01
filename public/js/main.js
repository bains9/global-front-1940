// Router: "/" is the home screen, "/g/<id>" is a game room (lobby, then the game). Whoever isn't signed in gets the first screen instead.
import '../engine/board.js';
import { h, clear } from './ui.js';
import { renderHome, renderSignIn } from './home.js';
import { inviteCode } from './invite.js';
import { whoAmI, needsSignIn, onAccountChange } from './account.js';
import { Room, rememberGame } from './net.js';
import { renderLobby, renderMissing } from './lobby.js';
import { GameScreen } from './game.js';
import { loadPieces } from './pieces.js';
import { startOffline, tellUpdate } from './install.js';

const app = document.getElementById('app');
let current = null;
let turn = 0; // which visit to a screen this is: an answer for an earlier one comes too late
let who = null; // what the server last said about this visitor
let asked = whoAmI(); // asked while the pieces load, so that the first screen needn't wait for it

export function go(path) {
  history.pushState(null, '', path);
  route();
}

async function route() {
  const mine = ++turn;
  current?.destroy?.();
  current = null;
  clear(app);
  const m = location.pathname.match(/^\/g\/([a-z0-9]{7})/);
  let news = null;
  if (!who?.me) {
    news = who = await (asked ?? whoAmI());
    asked = null;
    if (mine !== turn) return;
    if (needsSignIn(who)) { current = renderSignIn(app, who, { game: !!m, again: route }); return; }
  }
  // a game on TripleA's engine is offered where the server has one, and, where it asks for an invite, to whoever came with it
  if (!m) { current = renderHome(app, go, news, !!who?.triplea && (!who.invite || !!inviteCode())); return; }
  const room = new Room(m[1]);
  let screen = null;
  let mode = null;
  const draw = () => {
    if (room.status === 'signin') { who = null; route(); return; } // signed out since, here or in another tab
    if (room.status === 'missing' && mode !== 'missing') {
      screen?.destroy?.();
      clear(app);
      mode = 'missing';
      screen = renderMissing(app, room.id, go, room.deleted);
      return;
    }
    if (!room.room) return;
    rememberGame(room.id, room.room.name);
    // A game on TripleA's engine is played on a page of its own, which talks to this same room.
    if (room.room.engine === 'triplea' && room.room.started) { location.replace(`/play/?g=${room.id}`); return; }
    const want = room.room.started ? 'game' : 'lobby';
    if (want !== mode) {
      screen?.destroy?.();
      clear(app);
      mode = want;
      screen = want === 'game' ? new GameScreen(app, room, go) : renderLobby(app, room, go);
    }
    if (room.outdated) tellUpdate();
    try {
      screen.update?.();
    } catch (e) {
      if (!room.outdated) throw e;
      location.reload(); // the game has moved to a board this old page can't draw, so there is nothing to interrupt
    }
    document.title = [screen.notice, room.room.name, 'Global Front 1940'].filter(Boolean).join(' · ');
  };
  const offline = h('div.offline', { role: 'status', hidden: true }, 'Connection lost. Reconnecting…');
  document.body.append(offline);
  const off = room.on((kind) => {
    offline.hidden = room.status !== 'offline';
    if (kind === 'state' || kind === 'status' || kind === 'chat') draw();
  });
  current = { destroy() { off(); offline.remove(); screen?.destroy?.(); room.close(); } };
}

window.addEventListener('popstate', route);
onAccountChange(() => location.reload());
startOffline();
await loadPieces().catch(() => {}); // flat icons stand in if the atlas is missing
route();
