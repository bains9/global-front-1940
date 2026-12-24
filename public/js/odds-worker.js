// Works out a battle's odds away from the page, so the map stays smooth (engine/odds.js).
import '../engine/board.js';
import { battleOdds } from '../engine/odds.js';

self.onmessage = ({ data: { id, game, zone } }) => {
  let odds = null;
  try { odds = battleOdds(game, zone, { rng: Math.random }); } catch { /* a battle that can't be played out has no odds to show */ }
  self.postMessage({ id, odds });
};
