// A game room's way to its Java program (TripleA's engine with our web host): the four things the keeper of saves
// (keeper.js) needs of an engine. There are two ways. On one's own computer it is the engine house (triplea/house.mjs),
// reached at ENGINE_URL with ENGINE_KEY. On a server it is the room's own container (Cloudflare Containers), where the
// server's settings say ENGINE=container and give the GameRoom one.
import { doorCall, Refused } from './keeper.js';

const GAME = /^[a-z0-9]{7}$/;

/**
 * @param url  where the engine house is;  @param key  what it asks for with every call, if anything
 * @param id   the game
 */
export function houseEngine({ url, key = null, id, fetcher = fetch, log = () => {} }) {
  const base = `${url.replace(/\/+$/, '')}/games/${id}`, headers = key ? { authorization: `Bearer ${key}` } : {};
  const opts = (timeout) => ({ timeout, fetcher, headers, log });
  return {
    /** One of the door's calls. */
    call: (method, p, body, timeout = 30_000) => doorCall(`${base}/door`, method, p, body, opts(timeout)),
    /** `{ ok, started }` while the game's program is there; null when it is not, or the house cannot be reached. */
    async health() {
      try { const h = await doorCall(base, 'GET', '/health', undefined, opts(4000)); return h.up ? { ok: true, started: !!h.started } : null; } catch { return null; }
    },
    /** Makes sure the game's program is running. Starting one takes a few seconds. */
    up: async () => { await doorCall(base, 'POST', '/up', {}, opts(100_000)); },
    /** Puts the game's program away. Its save is the room's. */
    down: async () => { await doorCall(base, 'POST', '/down', {}, opts(30_000)).catch(() => {}); },
  };
}

/**
 * The room's own container as its engine: the Java program in an image (triplea/image/), started by the room when the
 * game is played and put away by Cloudflare when nothing has been asked of it for `idleMs`. Nothing but its room can
 * reach it, and it has no way out to the internet. Its disk goes with it: the game is the save in the room.
 * @param container  the room's `ctx.container`
 * @param size       the instance size, where the room names the image itself (the `durable_object` policy)
 */
export function containerEngine({ container, size = 'standard-1', idleMs = 600_000, startMs = 90_000, log = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  const PORT = 8080, base = `http://localhost:${PORT}`; // `localhost`: the name the Java door takes calls under, whatever it is bound to
  const fetcher = (url, init) => container.getTcpPort(PORT).fetch(url, init);
  const cannot = () => new Refused(502, 'The rules program could not be started. Try again in a minute.');
  const LEAST = 30_000; // the shortest keep said for a container found running: time for the page that woke the room to ask for its game
  let timed = false; // the whole idle time has been said in this life of the room, for the container now running
  const answers = async () => { try { return await doorCall(base, 'GET', '/health', undefined, { timeout: 2000, fetcher }); } catch { return null; } };
  /** Cloudflare keeps the container for this long after the last call. It has to be said again whenever the room comes to life. */
  const keepFor = async () => { if (!timed) { await container.setInactivityTimeout(idleMs); timed = true; } };
  return {
    /** One of the door's calls. */
    async call(method, p, body, timeout = 30_000) {
      if (!container.running) throw new Refused(409, 'The engine is not running.');
      const out = await doorCall(base, method, p, body, { timeout, fetcher, log });
      // The game has used its program, so Cloudflare keeps it the whole idle time from here. A look or an ask comes
      // straight to this call, with no "are you there" before it, so it is said here too (once in a room's life).
      if (!timed) await keepFor().catch((e) => log(`the container's idle time could not be said: ${e?.message ?? e}`));
      return out;
    },
    /** `{ ok, started }` while the program inside answers; null when the container is not running, or nothing in it listens yet. */
    async health() {
      if (!container.running) return null;
      const h = await answers();
      if (!h) return null;
      await keepFor();
      return { ok: true, started: !!h.started };
    },
    /** Makes sure the container is running and its program answers. A cold start takes some seconds. */
    async up() {
      if (!container.running) {
        timed = false;
        try { container.start({ enableInternet: false, ...(container.images?.engine && { image: container.images.engine, instance: size }) }); }
        catch (e) { log(`the container could not be started: ${e?.message ?? e}`); throw cannot(); }
      }
      for (const t0 = Date.now(); ;) {
        if (await answers()) break;
        // It failed to start, or stopped: Cloudflare says so by itself. There is nothing to wait for; the next try starts another.
        if (!container.running) { log('the container stopped before its program answered'); throw cannot(); }
        if (Date.now() - t0 > startMs) {
          // Running, and nothing in it listens. It is not kept: it would be paid for, and found running, and waited on
          // in vain, at every try after this one. The next try starts a fresh one.
          log('the container is running, but its program does not answer: it is destroyed');
          await container.destroy().catch((e) => log(`the container could not be destroyed: ${e?.message ?? e}`));
          timed = false;
          throw cannot();
        }
        await sleep(250);
      }
      await keepFor();
    },
    /**
     * For a room that has just come back to life: Cloudflare forgets the idle time when a room leaves memory, and stops
     * a running container as soon as a room that has not said it rests again. So it is said before anything else.
     * What woke the room may need no program at all (a turn email, a page that only looks), so it says the time that is
     * left of the ten minutes, not ten more: the game using its program says the whole time again (health, up).
     * @param used  when the game last used its program (ms), where the room knows
     */
    async keep(used = null) {
      if (!container.running) return;
      const left = used > 0 ? Math.min(idleMs, Math.max(LEAST, idleMs - (now() - used))) : idleMs;
      // The room holds everything back while this is said, so it does not wait long for an answer: the next call says it again.
      try { await Promise.race([container.setInactivityTimeout(left).then(() => { timed = left === idleMs; }), sleep(2000)]); }
      catch (e) { log(`the container's idle time could not be said: ${e?.message ?? e}`); }
    },
    /** Stops the program and destroys the container. */
    async down() {
      if (!container.running) return;
      await doorCall(base, 'POST', '/stop', {}, { timeout: 5000, fetcher }).catch(() => {});
      await container.destroy().catch((e) => log(`the container could not be destroyed: ${e?.message ?? e}`));
      timed = false;
    },
  };
}

/**
 * The engine for a game, where this server has one; null where it has not (then no TripleA game can be made).
 * @param ctx  the game room's own context: where the server's settings give the GameRoom a container, it is there
 */
export function engineFor(env, id, ctx = null) {
  if (!GAME.test(String(id))) return null;
  const log = (...a) => console.log(...a);
  if (env.ENGINE_URL) return houseEngine({ url: env.ENGINE_URL, key: env.ENGINE_KEY || null, id, log });
  if (env.ENGINE === 'container' && ctx?.container) return containerEngine({ container: ctx.container, size: env.ENGINE_SIZE || 'standard-1', log });
  return null;
}
