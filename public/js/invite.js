// The invite a server may ask for before a game on TripleA's engine can be made there (a test copy, where each such game
// runs a Java program that costs money). Nothing here needs the page.

const INVITE = /^[A-Za-z0-9_-]{16,64}$/;
let invited = null; // the invite, for this visit: a browser that keeps nothing still has it until the page is closed
/**
 * The invite a server may ask for before a game on TripleA's engine can be made there (a test copy). It comes in with a
 * link, is kept for next time and taken out of the address; otherwise it is the one kept from before.
 * The link carries it after the `#` (`/#invite=…`): that part of an address is the browser's own and is never sent, so
 * the invite is in no server's record of requests. `?invite=…` is still read, for a link made before 29 December.
 */
export function inviteCode(loc = location, store = localStorage, hist = history) {
  const got = new URLSearchParams(String(loc.hash ?? '').replace(/^#/, '')).get('invite') ?? new URLSearchParams(loc.search).get('invite');
  if (got && INVITE.test(got)) {
    invited = got;
    try { store.setItem('gf.invite', got); } catch { /* it lasts as long as the page */ }
    try { hist.replaceState(null, '', loc.pathname); } catch { /* the address keeps it: no harm */ }
  } else {
    try { invited = store.getItem('gf.invite') ?? invited; } catch { /* as above */ }
  }
  return invited;
}
