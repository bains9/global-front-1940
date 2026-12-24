// The "it's your turn" email: its words and looks. When one is sent is up to the room (room.js), and to whom and whether at
// all to the account (account.js). Cloudflare's Email Sending takes it from there; the local server only pretends to send.

/** Are the emails set up here? Without a sender's address nothing is sent, and no page speaks of them. */
export const mailSet = (env) => !!(env.EMAIL && env.MAIL_FROM && env.SITE);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll('&#60;', '&lt;').replaceAll('&#62;', '&gt;').replaceAll('&#38;', '&amp;');
const oneLine = (s) => String(s).replace(/[\s\p{Cc}]+/gu, ' ').trim();

/**
 * To `to`, whose turn it is: `power` in round `round` of game `id`. `after`: the nation that moved last, null when the war has
 * just begun. `off`: the account's own key for the link that switches these emails off.
 */
export function turnMail({ from, site, to, off, id, name, power, round, after }) {
  const game = oneLine(name), link = `${site}/g/${id}`, stop = `${site}/api/emails/off?u=${off}`;
  const news = after ? `${after} has finished its turn.` : 'The war has begun.';
  const why = 'You get this because you play in this game and weren\'t at its page. This address takes no replies.';
  const headers = { 'Auto-Submitted': 'auto-generated' };
  if (stop.startsWith('https:')) Object.assign(headers, { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  return {
    to, from: { email: from, name: 'Global Front 1940' }, headers,
    subject: `Your turn: ${power} in ${game}`,
    text: `It's your turn.\n\n${game}\nYou play: ${power}\nRound ${round}\n\n${news}\n\nOpen the game:\n${link}\n\n--\n${why}\nSwitch turn emails off:\n${stop}\n`,
    html: `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(`Your turn: ${power}`)}</title></head>
<body style="margin:0;padding:0;background:#ece8dc;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ece8dc;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#1b2125;">
<tr><td style="background:#181e22;padding:16px 28px;color:#ebe5d3;font-size:17px;font-weight:bold;letter-spacing:.04em;">GLOBAL FRONT <span style="color:#c9a75a;">1940</span></td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 6px;font-size:26px;line-height:1.2;">Your turn: ${esc(power)}</h1>
<p style="margin:0 0 20px;font-size:16px;line-height:1.5;color:#4a5257;overflow-wrap:anywhere;">${esc(game)} &middot; Round ${round}</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5;">${esc(news)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#c9a75a;border-radius:4px;"><a href="${esc(link)}" style="display:inline-block;padding:13px 26px;font-size:16px;font-weight:bold;color:#181e22;text-decoration:none;">Open the game</a></td></tr></table>
</td></tr>
<tr><td style="padding:16px 28px 24px;border-top:1px solid #e2ddcf;font-size:13px;line-height:1.5;color:#5d656a;">${esc(why)} <a href="${esc(stop)}" style="color:#5d656a;">Switch turn emails off</a></td></tr>
</table></td></tr></table></body></html>
`,
  };
}

/** The page behind the link that switches the emails off. `done`: they are off now; without it there is the button to do so. */
export const offPage = (status, title, text, ...rest) => new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Global Front 1940</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:start;gap:16px;padding:24px;box-sizing:border-box;background:#181e22;color:#ebe5d3;font:17px/1.5 Arial,Helvetica,sans-serif}h1{margin:0;font-size:30px;line-height:1.2}p,form{margin:0;max-width:44ch}p{color:#b8b19b}button{font:bold 16px Arial,Helvetica,sans-serif;padding:12px 24px;border:0;border-radius:4px;background:#c9a75a;color:#181e22;cursor:pointer}a{color:#c9a75a}</style></head>
<body><h1>${esc(title)}</h1><p>${esc(text)}</p>${rest.join('')}</body></html>
`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
