// Asks the odds worker for a battle's odds and remembers the answers for as long as the game stands as it did.
export class Odds {
  constructor(onAnswer) { this.onAnswer = onAnswer; this.known = new WeakMap(); this.asked = new Map(); this.n = 0; }

  /** The odds of the battle in `zone`: null when there are none, undefined while they are being worked out (onAnswer is called once they are in). */
  of(game, zone) {
    let at = this.known.get(game);
    if (!at) this.known.set(game, at = new Map());
    if (!at.has(zone)) { at.set(zone, undefined); this.ask(game, zone, at); }
    return at.get(zone);
  }

  ask(game, zone, at) {
    try {
      this.worker ??= this.start();
      const id = ++this.n;
      this.asked.set(id, { at, zone });
      this.worker.postMessage({ id, zone, game: { ...game, log: [] } });
    } catch { at.set(zone, null); }
  }

  start() {
    const w = new Worker('/js/odds-worker.js', { type: 'module' });
    w.onmessage = ({ data: { id, odds } }) => {
      const { at, zone } = this.asked.get(id);
      this.asked.delete(id);
      at.set(zone, odds);
      this.onAnswer();
    };
    w.onerror = () => { for (const { at, zone } of this.asked.values()) at.set(zone, null); this.asked.clear(); this.onAnswer(); };
    return w;
  }

  stop() { this.worker?.terminate(); this.worker = null; }
}
