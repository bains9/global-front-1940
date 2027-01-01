// Account: one Durable Object for each person who signs in. Holds their name and address, their sessions and their games, and
// writes to them when it is their turn.
import { DurableObject } from 'cloudflare:workers';
import { sha256, secret, SESSION_DAYS } from './auth.js';
import { mailSet, turnMail } from './mail.js';

const DAY = 86_400_000;
const MOST_SESSIONS = 20, MOST_GAMES = 40;
const MOST_MAILS = 20; // in a day, whatever happens
const PASSING = ['E_RATE_LIMIT_EXCEEDED', 'E_DAILY_LIMIT_EXCEEDED', 'E_DELIVERY_FAILED', 'E_INTERNAL_SERVER_ERROR']; // failures worth another try

export class Account extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Any cookie of the right shape asks for an account, so one that nobody has must leave nothing behind: its tables come with the first sign-in.
    this.made = this.rows('SELECT name FROM sqlite_master WHERE type = ? AND name = ?', 'table', 'profile').length > 0;
  }
  rows(q, ...args) { return this.sql.exec(q, ...args).toArray(); }

  /** Signed in: keep who it is and open a session. Returns its secret, of which only a fingerprint stays here. */
  async signIn({ name, email }) {
    const s = secret(), print = await sha256(s), now = Date.now();
    this.sql.exec('CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, email TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions (print TEXT PRIMARY KEY, seen INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)');
    this.made = true;
    this.sql.exec('INSERT OR REPLACE INTO profile (id, name, email) VALUES (1, ?, ?)', name, email);
    this.sql.exec('DELETE FROM sessions WHERE seen < ?', now - SESSION_DAYS * DAY);
    this.sql.exec('INSERT INTO sessions (print, seen) VALUES (?, ?)', print, now);
    this.sql.exec('DELETE FROM sessions WHERE print NOT IN (SELECT print FROM sessions ORDER BY seen DESC, rowid DESC LIMIT ?)', MOST_SESSIONS);
    return s;
  }

  /** Whose session this is ({ name, email }), or null when it is not one, or has run out. */
  async visit(s) {
    if (!this.made) return null;
    const print = await sha256(s), now = Date.now(), row = this.rows('SELECT seen FROM sessions WHERE print = ?', print)[0];
    if (!row || row.seen < now - SESSION_DAYS * DAY) return null;
    if (row.seen < now - DAY) this.sql.exec('UPDATE sessions SET seen = ? WHERE print = ?', now, print); // once a day is enough
    const { name, email } = this.rows('SELECT name, email FROM profile')[0];
    return { name, email };
  }

  /** End a session. Returns the ids of the games whose rooms must hear of it; none when it was no session. */
  async signOut(s) {
    if (!(await this.visit(s))) return [];
    this.sql.exec('DELETE FROM sessions WHERE print = ?', await sha256(s));
    return this.rows('SELECT id FROM games ORDER BY at DESC LIMIT ?', MOST_GAMES).map((g) => g.id);
  }

  /** The games this person plays in or hosts, the last opened first. The rooms keep this up to date (room.js). */
  async games() {
    return this.made ? this.rows('SELECT id, name FROM games ORDER BY at DESC LIMIT ?', MOST_GAMES).map(({ id, name }) => ({ id, name })) : [];
  }
  async noteGame({ id, name }) {
    if (this.made) this.sql.exec('INSERT OR REPLACE INTO games (id, name, at) VALUES (?, ?, ?)', id, name, Date.now());
  }
  async dropGame(id) {
    if (this.made) this.sql.exec('DELETE FROM games WHERE id = ?', id);
  }

  // ---- "it's your turn" emails ----
  /** { key, off }: the key of the link that switches the emails off, and whether they are. They are on until somebody does. */
  mailbox() {
    this.sql.exec('CREATE TABLE IF NOT EXISTS mail (id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT NOT NULL, off INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS mailed (at INTEGER NOT NULL)');
    this.sql.exec('INSERT OR IGNORE INTO mail (id, key, off) VALUES (1, ?, 0)', secret());
    return this.rows('SELECT key, off FROM mail')[0];
  }
  async mailOn() { return this.made && !this.mailbox().off; }
  async setMail(on) {
    if (!this.made) return;
    this.mailbox();
    this.sql.exec('UPDATE mail SET off = ?', on ? 0 : 1);
  }
  /** Is this the key of the link in this person's emails? */
  async isMailKey(key) { return this.made && this.mailbox().key === key; }

  /** Write that it is their turn (room.js decides when). `id`: this account's own. Returns 'sent', 'no' when there is nothing to send, or 'again' when it may work later. */
  async yourTurn(id, turn) {
    if (!this.made || !mailSet(this.env)) return 'no';
    const { key, off } = this.mailbox(), now = Date.now();
    this.sql.exec('DELETE FROM mailed WHERE at < ?', now - DAY);
    // What became of it is written down each time (never the address): Cloudflare's send says nothing of delivery, and
    // without a line here nobody could tell an email that was not asked for from one that was handed over and lost.
    if (off) { console.log('No turn email: they are switched off for this account.'); return 'no'; }
    if (this.rows('SELECT COUNT(*) AS n FROM mailed')[0].n >= MOST_MAILS) { console.log('No turn email: twenty have gone to this account in a day.'); return 'no'; }
    this.sql.exec('INSERT INTO mailed (at) VALUES (?)', now);
    try {
      const taken = await this.env.EMAIL.send(turnMail({ ...turn, from: this.env.MAIL_FROM, site: this.env.SITE, to: this.rows('SELECT email FROM profile')[0].email, off: `${id}.${key}` }));
      console.log(`A turn email was handed to Cloudflare: ${taken?.messageId ?? 'it gave no id'}`);
      return 'sent';
    } catch (e) {
      console.error(`A turn email wasn't sent: ${e.code ?? e.name}`); // not the message, which can name the address
      return PASSING.includes(e.code) ? 'again' : 'no';
    }
  }
}
