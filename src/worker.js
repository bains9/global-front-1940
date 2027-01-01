// Worker entry: creates games, signs people in and routes sockets to their GameRoom. Static files come from /public.
import { verifyGoogle, accountId, sha256, secret, cookie, setCookie, sessionOf, SignInError, SESSION_DAYS } from './auth.js';
import { mailSet, offPage } from './mail.js';
export { GameRoom } from './room.js';
export { Account } from './account.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const MOST = 4096; // characters in a request: a new game is a name, a ruleset and a few options, a sign-in Google's token of some 1,200
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(7)), (b) => ALPHABET[b % ALPHABET.length]).join('');

const ACCOUNT = 'x-gf-account'; // how a room is told whose connection it is: set here, never taken from outside
const HOUR = 3600, DAY = 24 * HOUR;

/** Something for a room, from the worker itself (room.js): these can't be asked for from outside. */
const tellRoom = (env, game, what, body, headers) => env.ROOMS.get(env.ROOMS.idFromName(game)).fetch(new Request(`https://room/${game}/${what}`, { method: 'POST', headers, body: JSON.stringify(body) }));
/** The text of a request, or null when it is too long: a page of ours never sends that much. */
async function shortText(req) {
  if (+req.headers.get('content-length') > MOST) return null;
  const text = await req.text();
  return text.length > MOST ? null : text;
}
const tooLong = () => new Response('That request is too long.', { status: 413 });
/** May this address do `what` once more? People can share one, hence a generous limit. */
const allowed = async (req, env, what = '') => !env.NEW_GAMES || (await env.NEW_GAMES.limit({ key: what + (req.headers.get('cf-connecting-ip') ?? 'unknown') })).success;

/** Does a request come from a page of our own? (A browser names the page's site on everything but a plain look-up.) */
const ours = (req, url) => [null, url.origin].includes(req.headers.get('origin'));

/** Who is signed in where this request comes from: { id, name, email }, or null. */
async function signedIn(req, url, env) {
  const s = env.ACCOUNTS && ours(req, url) ? sessionOf(req) : null;
  const who = s && await env.ACCOUNTS.getByName(s.id).visit(s.secret);
  return who ? { id: s.id, ...who } : null;
}

/** Where signing in is set up nobody plays without it (2026-12-23). Without a Google ID, as on a server for test games, everybody can. */
const mustSignIn = (env) => !!(env.GOOGLE_CLIENT_ID && env.ACCOUNTS);
const signInFirst = () => new Response('Sign in with Google to play.', { status: 401 });

/** /api/me: who is signed in and their games, or what the page needs to offer a sign-in. */
async function me(req, url, env) {
  const google = env.GOOGLE_CLIENT_ID || null, who = await signedIn(req, url, env), mail = mailSet(env);
  // A game on TripleA's engine can be made here; `invite`: only with the server's invite (a test copy, where each such game runs a Java program that costs money).
  const triplea = env.ENGINE_URL || env.ENGINE === 'container' ? { triplea: true, ...(env.ENGINE_INVITE && { invite: true }) } : {};
  const answer = (body, ...cookies) => Response.json(body, { headers: [['cache-control', 'no-store'], ...cookies.map((c) => ['set-cookie', c])] });
  if (who) {
    const account = env.ACCOUNTS.getByName(who.id);
    return answer({ google, mail, ...triplea, me: { name: who.name, email: who.email, ...(mail && { mail: await account.mailOn() }) }, games: await account.games() },
      setCookie(url, 'gf_session', cookie(req, 'gf_session'), SESSION_DAYS * DAY));
  }
  if (!google) return answer({ google, mail, ...triplea, me: null, games: [] });
  // Google puts `nonce` in the token it makes. It is the fingerprint of a number only this browser has, so the token is no use in another.
  const once = cookie(req, 'gf_once')?.match(/^[0-9a-f]{48}$/)?.[0] ?? secret();
  return answer({ google, mail, ...triplea, nonce: await sha256(once), me: null, games: [] }, setCookie(url, 'gf_once', once, 30 * DAY)); // as long as a page may stay open; using it ends it
}

const GAME = /^[a-z0-9]{7}$/;
/** POST /api/auth/google: { credential, token, games }: the token Google gave the page, then the browser's own key and the games it knows. */
async function signIn(req, url, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.ACCOUNTS) return new Response('Signing in isn\'t set up here.', { status: 404 });
  if (!(await allowed(req, env, 'sign-in '))) return new Response('Too many sign-ins at once: wait a minute and try again.', { status: 429 });
  const text = await shortText(req);
  if (text === null) return tooLong();
  let body = null, who;
  try { body = JSON.parse(text); } catch { /* not ours */ }
  const once = cookie(req, 'gf_once');
  try {
    who = await verifyGoogle(body?.credential, { clientId: env.GOOGLE_CLIENT_ID, nonce: once && await sha256(once) });
  } catch (e) {
    if (e instanceof SignInError) return new Response(e.message, { status: 401 });
    console.error(e);
    return new Response('Google can\'t be reached just now. Try again in a minute.', { status: 503 });
  }
  const id = await accountId(who.sub), session = await env.ACCOUNTS.getByName(id).signIn({ name: who.name, email: who.email });
  // The seats this browser holds are the account's from now on, in the games it hasn't opened since too. The sign-in stands without that.
  const known = Array.isArray(body.games) ? [...new Set(body.games)].filter((g) => typeof g === 'string' && GAME.test(g)).slice(0, 8) : [];
  await Promise.all(known.map((g) => tellRoom(env, g, 'bring', { token: body.token }, { [ACCOUNT]: id }).catch((e) => console.error(e))));
  return Response.json({ ok: true }, { headers: [
    ['set-cookie', setCookie(url, 'gf_session', `${id}.${session}`, SESSION_DAYS * DAY)], ['set-cookie', setCookie(url, 'gf_once', '', 0)]] });
}

async function signOut(req, url, env) {
  const s = sessionOf(req);
  // Its pages still open somewhere lose their connection, and get another one only as whoever is signed in there then.
  const games = s && env.ACCOUNTS ? await env.ACCOUNTS.getByName(s.id).signOut(s.secret) : [];
  await Promise.all(games.map((g) => tellRoom(env, g, 'part', {}, { [ACCOUNT]: s.id }).catch((e) => console.error(e))));
  return Response.json({ ok: true }, { headers: { 'set-cookie': setCookie(url, 'gf_session', '', 0) } });
}

const HOME = ['localhost', '127.0.0.1', '[::1]']; // the server on one's own computer, which has no https

/** POST /api/emails: { on }: the tick box for the "it's your turn" emails. */
async function setMail(req, url, env) {
  if (!ours(req, url)) return new Response('Not from here.', { status: 403 });
  const who = await signedIn(req, url, env);
  if (!who) return signInFirst();
  const text = await shortText(req);
  let on;
  try { ({ on } = JSON.parse(text)); } catch { /* not ours */ }
  if (typeof on !== 'boolean') return new Response('On or off?', { status: 400 });
  await env.ACCOUNTS.getByName(who.id).setMail(on);
  return Response.json({ ok: true });
}

/**
 * /api/emails/off?u=<account>.<key>: the link in those emails. Opening it only shows a button, because mail scanners open links
 * by themselves; the button, and the "Unsubscribe" of mail programs, POST here. The key says who it is: nobody has to be signed in.
 */
async function mailOff(req, url, env) {
  const [, id, key] = url.searchParams.get('u')?.match(/^([0-9a-f]{32})\.([0-9a-f]{48})$/) ?? [], account = id && env.ACCOUNTS?.getByName(id);
  if (!account || !(await account.isMailKey(key))) return offPage(404, 'This link doesn\'t work', 'It may have been cut short. You can also switch turn emails off on the game\'s home page.', '<a href="/">Go to the home page</a>');
  if (req.method !== 'POST') return offPage(200, 'Switch turn emails off?', 'You won\'t get any more emails when it\'s your turn, in any of your games.', '<form method="post"><button>Switch them off</button></form>');
  await account.setMail(false);
  return offPage(200, 'Turn emails are off', 'You can switch them on again on the game\'s home page.', '<a href="/">Go to the home page</a>');
}

/**
 * POST /api/games/<id>/mine, /delete or /forget: { token }: the "Remove" button under Your games (2026-12-24). `mine`: what
 * removing the game would mean for whoever asks. `delete`: the end of the game for everybody, if they made it. `forget`: only off
 * their own list; the game, and any seat of theirs in it, stays.
 */
async function removeGame(req, url, env, id, what) {
  if (!ours(req, url)) return new Response('Not from here.', { status: 403 });
  const who = await signedIn(req, url, env);
  if (!who && mustSignIn(env)) return signInFirst();
  const text = await shortText(req);
  if (text === null) return tooLong();
  if (what === 'forget') {
    if (who) await env.ACCOUNTS.getByName(who.id).dropGame(id);
    return Response.json({ ok: true });
  }
  let token;
  try { token = JSON.parse(text)?.token; } catch { /* not ours */ }
  return tellRoom(env, id, what, { token }, who ? { [ACCOUNT]: who.id } : {});
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Without https Google signs nobody in and the game can't be installed, so nobody stays there. (308: the same request again, over there.)
    if (url.protocol === 'http:' && !HOME.includes(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url, 308);
    }
    if (url.pathname === '/api/me') return me(req, url, env);
    if (url.pathname === '/api/emails' && req.method === 'POST') return setMail(req, url, env);
    if (url.pathname === '/api/emails/off') return mailOff(req, url, env);
    if (url.pathname.startsWith('/api/auth/') && req.method === 'POST') {
      if (!ours(req, url)) return new Response('Not from here.', { status: 403 });
      if (url.pathname === '/api/auth/google') return signIn(req, url, env);
      if (url.pathname === '/api/auth/out') return signOut(req, url, env);
    }
    if (url.pathname === '/api/games' && req.method === 'POST') {
      if (!(await allowed(req, env))) return new Response('Too many new games at once: wait a minute and try again.', { status: 429 });
      const who = await signedIn(req, url, env);
      if (!who && mustSignIn(env)) return signInFirst();
      const text = await shortText(req);
      if (text === null) return tooLong();
      let body;
      try { body = JSON.parse(text) ?? {}; } catch { body = {}; }
      const id = newId();
      // Where the server asks for an invite, a game on TripleA's engine is made only with it. Without, the game is an ordinary one.
      const invited = !env.ENGINE_INVITE || (typeof body.invite === 'string' && body.invite === env.ENGINE_INVITE);
      const r = await tellRoom(env, id, 'init', { id, name: body.name, rules: body.rules, options: body.options, engine: invited ? body.engine : undefined, token: body.token, account: who?.id });
      if (!r.ok) return new Response('Could not create game', { status: 500 });
      return Response.json({ id });
    }
    const remove = req.method === 'POST' && url.pathname.match(/^\/api\/games\/([a-z0-9]{7})\/(mine|delete|forget)$/);
    if (remove) return removeGame(req, url, env, remove[1], remove[2]);
    // which deployed version this is: a page asks as it opens, so it never starts with an older one's files (/sw.js)
    if (url.pathname === '/api/version') return new Response(env.VERSION?.id ?? '', { headers: { 'cache-control': 'no-store' } });
    // `t/...`: the play page of a game on TripleA's engine (war.js)
    const m = url.pathname.match(/^\/api\/games\/([a-z0-9]{7})\/(ws|info|t\/(?:game|answer|ask|back))$/);
    if (m) {
      if (req.method === 'POST' && !ours(req, url)) return new Response('Not from here.', { status: 403 });
      const who = await signedIn(req, url, env);
      if (!who && mustSignIn(env)) return signInFirst();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1])), headers = new Headers(req.headers);
      headers.delete(ACCOUNT);
      if (who) headers.set(ACCOUNT, who.id);
      return stub.fetch(new Request(new Request(`https://room/${m[1]}/${m[2]}${url.search}`, req), { headers }));
    }
    return env.ASSETS.fetch(req);
  },
};
