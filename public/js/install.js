// Installing the game as an app (2026-12-22: "make it installable").
// Chrome and Edge offer to install a site that qualifies; we keep that offer so the home screen and the game's
// Menu can show an "Install the game" button. The service worker (/sw.js) keeps the game's files on this
// computer, and says when a new version has arrived, so the player can reload into it at a moment of their choosing.
import { h } from './ui.js';

let offer = null;
const subs = new Set();
const ping = () => { for (const fn of subs) fn(); };

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; ping(); });
window.addEventListener('appinstalled', () => { offer = null; ping(); });

/** Whether the browser has offered to install the game (not already installed, and a browser that can). */
export const canInstall = () => !!offer;

/** Show the browser's own install question. */
export async function installGame() {
  const o = offer;
  if (!o) return;
  offer = null;
  ping();
  await o.prompt();
  const { outcome } = await o.userChoice.catch(() => ({ outcome: 'dismissed' }));
  if (outcome !== 'accepted') { offer = o; ping(); } // still installable if they said not now
}

/** Call `fn` whenever installing becomes possible or stops being so. Returns a function that stops. */
export function onInstallChange(fn) { subs.add(fn); return () => subs.delete(fn); }

/** Start the service worker, and show a notice with a Reload button once a new version has been stored. */
export function startOffline() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { type: 'module' }).catch(() => {}); // without it the game simply loads from the network
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.t === 'update') tellUpdate(); });
}

let told = false;
/** Say once that a new version is ready. Nobody is reloaded in the middle of a turn: the player picks the moment. */
export function tellUpdate() {
  if (told) return;
  told = true;
  document.getElementById('toasts')?.append(h('div.toast.update', { role: 'status' },
    h('span', 'A new version of the game is ready.'),
    h('button.btn.small', { on: { click: () => location.reload() } }, 'Reload')));
}
