// Signing in with Google: is this token Google's, made for us just now, and who is it about? And the cookies that remember it.
// https://developers.google.com/identity/gsi/web/guides/verify-google-id-token

const KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const SKEW = 60; // seconds by which two clocks may differ
const RETRY = 60_000; // how often at most we go back to Google: for a key we don't know, or after it couldn't be reached

export class SignInError extends Error {}
const refuse = () => { throw new SignInError('That sign-in didn\'t work. Try again.'); };

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
export const secret = (bytes = 24) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const bytes = (b64url) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (b64url) => JSON.parse(new TextDecoder().decode(bytes(b64url)));

// ---------- Google's token ----------

let kept = { keys: [], until: 0, asked: -Infinity };
export const forgetKeys = () => { kept = { keys: [], until: 0, asked: -Infinity }; };

/** Google's public key of that name. Google changes its keys, and says with each answer how long it may be kept. */
async function keyNamed(kid, now) {
  const find = () => kept.keys.find((k) => k.kid === kid);
  if ((now >= kept.until || !find()) && now - kept.asked >= RETRY) {
    try {
      const res = await fetch(KEYS_URL);
      if (!res.ok) throw new Error(`Google's keys: ${res.status}`);
      const life = +(res.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 0);
      kept = { keys: (await res.json()).keys ?? [], until: now + Math.max(life * 1000, RETRY), asked: now };
    } catch (e) { kept.asked = now; console.error(e); }
  }
  if (now >= kept.until) throw new Error('Google\'s keys can\'t be had just now.');
  return find();
}

/** Who a token from Google is about: { sub, name, email }. Throws a SignInError unless it is genuine, ours, fresh and the answer to `nonce`. */
export async function verifyGoogle(token, { clientId, nonce, now = Date.now() }) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3 || !clientId || !nonce) refuse();
  let head, who, signature;
  try { head = json(parts[0]); who = json(parts[1]); signature = bytes(parts[2]); } catch { refuse(); }
  if (head?.alg !== 'RS256' || typeof head.kid !== 'string') refuse(); // never as the token would like it checked
  const jwk = await keyNamed(head.kid, now);
  if (!jwk) refuse();
  const how = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, how, false, ['verify']);
  if (!(await crypto.subtle.verify(how, key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`)))) refuse();
  const at = now / 1000;
  if (who.aud !== clientId || !ISSUERS.has(who.iss) || who.nonce !== nonce) refuse();
  if (!(who.exp > at - SKEW) || !(who.iat < at + 5 * SKEW) || typeof who.sub !== 'string' || !who.sub) refuse();
  return { sub: who.sub, name: String(who.name || who.email || 'Player').slice(0, 60), email: String(who.email || '').slice(0, 254) };
}

/** An account's name with us: from the number Google gives each person. (Never from the address, which can pass to somebody else.) */
export const accountId = async (sub) => (await sha256(`google:${sub}`)).slice(0, 32);

// ---------- cookies ----------

export const SESSION_DAYS = 180; // from the last visit
export const cookie = (req, name) => (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
/** A cookie that no script can read and no other website can send. */
export const setCookie = (url, name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${url.protocol === 'https:' ? '; Secure' : ''}`;
/** The session a request carries: { id: the account, secret }, not yet checked; null when there is none of the right shape. */
export function sessionOf(req) {
  const m = cookie(req, 'gf_session')?.match(/^([0-9a-f]{32})\.([0-9a-f]{48})$/);
  return m && { id: m[1], secret: m[2] };
}
