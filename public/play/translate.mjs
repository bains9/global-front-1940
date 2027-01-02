// Turns the TripleA engine's own state (the Java program's GET /state) into a game state our Board can draw,
// and our names back into TripleA's. Fixed tables only: no rules live here.
//
// It imports nothing, so that the page and the tests can each hand it their own copy of our engine's helpers
// (a module loaded under two addresses would be two modules).

/** TripleA's players → our powers. The two British players are one power of ours with two treasuries. */
export const POWER = { Germans: 'germany', Russians: 'ussr', Japanese: 'japan', Americans: 'usa', Chinese: 'china', British: 'uk', UK_Pacific: 'uk', Italians: 'italy', ANZAC: 'anzac', French: 'france' };
/** TripleA's unit types → ours. A marine (the Balanced rules' own piece) is drawn as infantry. */
export const UNIT = { infantry: 'infantry', artillery: 'artillery', mech_infantry: 'mech', armour: 'tank', aaGun: 'aa', fighter: 'fighter', tactical_bomber: 'tactical', bomber: 'bomber', submarine: 'submarine', destroyer: 'destroyer', cruiser: 'cruiser', carrier: 'carrier', battleship: 'battleship', transport: 'transport', marine: 'infantry' };
/** TripleA keeps factories and bases as units. */
export const BASE = { factory_major: 'major', factory_minor: 'minor', factory_upgrade: 'major', airfield: 'air', harbour: 'naval' };

const UNIT_BACK = Object.fromEntries(Object.entries(UNIT).filter(([theirs]) => theirs !== 'marine').map(([theirs, ours]) => [ours, theirs]));
const POWER_BACK = { germany: 'Germans', ussr: 'Russians', japan: 'Japanese', usa: 'Americans', china: 'Chinese', uk: 'British', italy: 'Italians', anzac: 'ANZAC', france: 'French' };

export const ourUnit = (theirs) => UNIT[theirs] ?? null;
export const theirUnit = (ours) => UNIT_BACK[ours] ?? null;
/** The UK's European player; its Pacific one is `UK_Pacific`. */
export const theirPower = (ours) => POWER_BACK[ours] ?? null;
export const ourZone = (name, names) => names[name] ?? null;

const backs = new WeakMap();
export function theirZone(id, names) {
  let back = backs.get(names);
  if (!back) { back = Object.fromEntries(Object.entries(names).map(([name, zone]) => [zone, name])); backs.set(names, back); }
  return back[id] ?? null;
}

/** Which of our five phases a TripleA step is, or null for a step that is none of them (research, politics, end of turn). */
export function phaseOf(step) {
  if (!step) return null;
  if (step.phase === 'purchase') return 'purchase';
  if (step.phase === 'move') return /NonCombat/i.test(step.name ?? '') ? 'noncombat' : 'combat';
  if (step.phase === 'battle') return 'battle';
  // Britain's own place step runs under a delegate of its own name in the 1940 file ("placeNoAirCheck")
  if (step.phase === 'place' || step.phase === 'placeNoAirCheck') return 'place';
  return null;
}

/**
 * @param state   the Java program's state: { board, pus, step }
 * @param names   TripleA territory name → our zone id (triplea/names.json)
 * @param engine  { newGame, addUnit, seatCarriers, isSeaZone } from our own engine
 * @returns { game, unknown, missing }: a state Board.render can draw; every territory or piece name that has no match
 *          (each once); and the zones of ours that this state has no territory for (the rules file does not have them)
 */
export function toOurs(state, names, { newGame, addUnit, seatCarriers, setWar, isSeaZone }) {
  // what the host has switched off, by the engine's own options: our computer players reckon with it
  const has = (name) => state.options?.[name] ?? true;
  const game = newGame({ rules: 'standard', options: { bonuses: has('National Objectives'), scramble: has('Scramble Rules In Effect') }, setup: [] });
  const unknown = new Set(), seen = new Set();
  for (const [name, theirs] of Object.entries(state.board ?? {})) {
    const id = names[name];
    if (!id || !game.zones[id]) { unknown.add(`territory ${name}`); continue; }
    seen.add(id);
    const zone = game.zones[id], sea = isSeaZone(id);
    if (!sea) {
      const owner = POWER[theirs.owner];
      // Land nobody can enter (the Himalayas, which TripleA gives to China) stays as our own map has it; so does a neutral's land.
      const impassable = zone.owner === null && zone.neutral === null;
      if (owner && !impassable) { zone.owner = owner; zone.neutral = null; }
      zone.factory = null; zone.airbase = null; zone.navalbase = null;
    }
    zone.units = [];
    for (const [owner, types] of Object.entries(theirs.units ?? {})) {
      const who = POWER[owner] ?? 'neutral';
      for (const [type, n] of Object.entries(types)) {
        const base = BASE[type];
        if (base) {
          if (sea) continue;
          // what bombing has done to it: the engine tells the damage there by kind
          const dmg = theirs.damage?.[type] ?? 0;
          if (base === 'air') zone.airbase = { dmg }; else if (base === 'naval') zone.navalbase = { dmg }; else zone.factory = { size: base, dmg };
          continue;
        }
        const ours = UNIT[type];
        if (!ours) { unknown.add(`piece ${type}`); continue; }
        for (let i = 0; i < n; i++) addUnit(game, id, ours, who);
      }
    }
  }
  seatCarriers(game);
  for (const [name, pus] of Object.entries(state.pus ?? {})) {
    const power = POWER[name];
    if (!power || !game.powers[power]) continue;
    if (name === 'UK_Pacific') { if (game.powers.uk.pacific) game.powers.uk.pacific.pus = pus; } else game.powers[power].pus = pus;
  }
  // Who is at war, and the strikes Japan has left: the map's sea symbols hang on both (js/board.js seaMarks). An engine
  // that does not say leaves those of a new game.
  if (state.war) {
    game.war = [];
    for (const [a, b] of state.war) if (POWER[a] && POWER[b] && POWER[a] !== POWER[b]) setWar(game, POWER[a], POWER[b]);
  }
  if (state.strikes) game.kamikazes = state.strikes.Japanese?.left ?? 0;
  game.round = state.step?.round ?? 1;
  const turn = game.order.indexOf(POWER[state.step?.player]);
  if (turn >= 0) game.turn = turn;
  game.phase = phaseOf(state.step) ?? 'purchase';
  return { game, unknown: [...unknown], missing: Object.keys(game.zones).filter((id) => !seen.has(id)) };
}
