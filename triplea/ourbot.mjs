// Our own computer players in a seat of a game the TripleA engine runs.
//
// Our planner stays what it is (public/engine/bot.js): it plans one phase on our own rules engine. Here, for each
// phase, a state of ours is built from TripleA's board (ourstate.mjs), the planner plans on it, and each of its orders
// becomes an answer through the door, one a question. TripleA judges every order and rolls every die. An order it
// refuses is written down and passed over, and the rest of the plan still goes.
//
// Nothing here is random: the planner's own coin flips come from a number made of the round, the player and the phase,
// so the same position always gives the same plan.
//
// Like translate.mjs it imports none of our engine: the caller hands its own copy in.
import { toRunnable, fromOurUnit } from './ourstate.mjs';
import { theirZone, phaseOf, POWER } from '../public/play/translate.mjs';

const FACTORIES = new Set(['factory_major', 'factory_minor', 'factory_upgrade']);

/**
 * The planner's stream of numbers for a phase of a turn: the same round, player and phase, the same stream. (Not the
 * game's own name, which is new with every game; and not the count of answers, so that the wars a seat declares at its
 * politics step are the wars its attack moves are then planned with.)
 */
export function rngFor(state, phase = phaseOf(state.step)) {
  let h = 2166136261;
  for (const c of `${state.step?.round}|${state.step?.player}|${phase}`) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KIND_ORDER = { sea: 0, land: 1, air: 2 };

/**
 * The door answers for a list of our planner's orders, in order. The orders are played again on our own engine, one
 * at a time, to read the route each unit took; an order becomes one move for each route and each kind of unit on it
 * (ships, then land units, then planes: a carrier is where it is going before its planes are sent after it).
 *
 * @param game    the state of ours the orders were planned on (it is not changed)
 * @param theirs  our unit id → TripleA unit id (ourstate.mjs)
 *
 * By sea our planner gives separate orders, and so does this: a land unit boards the ship our engine put it on
 * (`ship`), a ship sails with what is aboard (the ship alone is named), and what is aboard lands.
 *
 * @returns [{ answer, ours, units, riders }]: the answer, the order of ours it came from, our ids of the units it
 *          names, and our ids of the troops that ride along aboard a ship it names
 */
export function answersFor({ engine, names }, game, actions, theirs) {
  const { applyAction, findUnit, getRules, isSeaZone } = engine;
  const R = getRules(game), kind = (u) => R.units[u.type]?.kind ?? 'land';
  const out = [];
  let s = game;
  for (const order of actions) {
    if (order.type === 'endPhase') break;
    let after;
    try { after = applyAction(s, order); } catch { continue; } // an order that does not play again is passed over
    if (order.type === 'move') out.push(...movesOf(s, after, order));
    else if (order.type === 'takeBack') takenBack(s, after);
    s = after;
  }
  return out;

  /** One order, as the moves TripleA is to be asked for. */
  function movesOf(before, after, order) {
    const group = new Set(order.units ?? []);
    const moving = [], riders = [];
    for (const id of group) {
      const [u, zid] = findUnit(before, id);
      if (!u || zid === order.to) continue;
      // troops aboard a ship of the same order ride along: TripleA takes them with the ship
      if (u.on && group.has(u.on) && kind(u) === 'land' && isSeaZone(order.to)) { riders.push(id); continue; }
      moving.push({ u, zid });
    }
    const boarding = (from) => isSeaZone(order.to) && !isSeaZone(from);
    // Our engine writes one route down for each way the order's units went, at the end of its list.
    const all = after.turnInfo.moves ?? [], routes = [];
    for (let i = all.length - 1, need = moving.length; i >= 0 && need > 0; i--) {
      routes.unshift(all[i]);
      need -= Object.values(all[i].units ?? {}).reduce((n, c) => n + c, 0);
    }
    const left = [...moving], made = [];
    for (const route of routes) {
      const chosen = [];
      for (const [type, n] of Object.entries(route.units ?? {})) {
        for (let k = 0; k < n; k++) {
          // A unit sent on from where an earlier order took it has a route that began before this order.
          const fits = (m) => m.u.type === type && route.path.includes(m.zid);
          let at = left.findIndex((m) => fits(m) && (route.path[0] === m.zid) === !m.u.cm);
          if (at < 0) at = left.findIndex(fits);
          if (at >= 0) chosen.push(left.splice(at, 1)[0]);
        }
      }
      for (const from of new Set(chosen.map((m) => m.zid))) {
        const leg = route.path.slice(route.path.lastIndexOf(from));
        for (const k of ['sea', 'land', 'air']) {
          const units = chosen.filter((m) => m.zid === from && (KIND_ORDER[kind(m.u)] ?? 1) === KIND_ORDER[k]).map((m) => m.u.id);
          if (!units.length) continue;
          if (k !== 'land' || !boarding(from)) { made.push(moveOf(order, leg, units, route.raid && k === 'air', k === 'sea' ? riders : [])); continue; }
          // boarding: each unit goes aboard the ship our engine put it on
          const ships = new Map();
          for (const id of units) { const ship = findUnit(after, id)[0]?.on ?? null; ships.set(ship, [...(ships.get(ship) ?? []), id]); }
          for (const [ship, aboard] of ships) made.push(moveOf(order, leg, aboard, false, [], ship));
        }
      }
    }
    // Whatever no route was read for still goes, by the straight way, for TripleA to judge.
    for (const from of new Set(left.map((m) => m.zid))) made.push(moveOf(order, [from, order.to], left.filter((m) => m.zid === from).map((m) => m.u.id), false, riders));
    return made.filter(Boolean);
  }
  function moveOf(order, leg, units, raid, riders = [], ship = null) {
    const [from, to, ...via] = [leg[0], leg.at(-1), ...leg.slice(1, -1)].map((id) => theirZone(id, names));
    if (!from || !to || via.some((name) => !name)) return null;
    const ids = units.map((id) => theirs[id]).filter(Boolean);
    if (!ids.length) return null;
    return { answer: { from, to, via, ids, ...(raid ? { raid: true } : {}), ...(ship && theirs[ship] ? { ship: theirs[ship] } : {}) }, ours: order, units, riders };
  }
  /** Our engine took units back to where they began: they are taken out of every move made for them. */
  function takenBack(before, after) {
    for (let i = out.length - 1; i >= 0; i--) {
      const home = out[i].units.filter((id) => findUnit(before, id)[1] !== findUnit(after, id)[1]);
      if (!home.length) continue;
      const stay = out[i].units.filter((id) => !home.includes(id));
      if (!stay.length) { out.splice(i, 1); continue; }
      out[i] = { ...out[i], units: stay, answer: { ...out[i].answer, ids: stay.map((id) => theirs[id]) } };
    }
  }
}

/**
 * @param engine  our own engine (public/engine/index.js) with `botPhase` and `BOT_LEVELS` from bot.js beside it
 * @param names   TripleA territory name → our zone id (public/play/names.json)
 * @param level   'easy', 'normal' or 'hard'
 * @returns { answer(state), planOf(state), refused }
 *   answer(state)  the answer to the question open in a state of the Java program (asked for with units=1), or null
 *                  when it has none: the caller then gives the plain one
 *   planOf(state)  for a move question: every answer of the phase in order, each with the order of ours it came from.
 *                  It changes nothing in the bot
 *   refused        every order TripleA refused, as { round, player, phase, order, reason }
 */
export function createOurBot({ engine, names, level = 'hard' }) {
  const { botPhase, economyOf } = engine;
  const refused = [];
  // The plan of the step being played: its answers still to send, and the one sent last. A question from another
  // step, round or game drops it. It is never kept anywhere else: after a restart the step is planned again from the
  // board as it then is.
  let plan = null;
  const keyOf = (state) => `${state.game}|${state.step?.round}|${state.step?.name}`;
  // What the turn's attack plan chose outright for ships that need not fight (lone submarines and troopships beside
  // them): { our zone: fight or not }. Kept for the turn. Without it, and after a restart, our engine's own rule
  // answers from the board: what was sent there attacks, what stood there already lets them be.
  let turn = null;
  const turnOf = (state) => `${state.game}|${state.step?.round}|${state.step?.player}`;
  const cfg = engine.BOT_LEVELS?.[level] ?? {};

  /** Our planner's orders for the phase a state stands at, with the state of ours they were planned on. */
  function planned(state) {
    const built = toRunnable(state, names, engine);
    return { ...built, actions: botPhase(built.game, { level, rng: rngFor(state) }).actions };
  }
  const note = (state, order, reason) => refused.push({ round: state.step?.round ?? null, player: state.step?.player ?? null, phase: plan.kind, order, reason });
  /**
   * The next answer of a plan made once for the step, and `{done: true}` after its last.
   *
   * A unit that a refused order left behind (it never boarded, its ship never sailed, it never marched) is where the
   * plan did not expect it: it is taken out of every later order, and an order with nobody left is dropped and
   * written down. The troops aboard a ship that did not sail are left behind with it.
   */
  function next(state, kind, make) {
    if (!plan || plan.kind !== kind) plan = { key: keyOf(state), kind, answers: make(state), at: 0, sent: null, behind: new Set() };
    const failed = typeof state.question.last === 'string' && state.question.last.startsWith('refused');
    if (failed && plan.sent) for (const id of [...(plan.sent.units ?? []), ...(plan.sent.riders ?? [])]) plan.behind.add(id);
    for (;;) {
      const item = plan.answers[plan.at++] ?? null;
      plan.sent = item;
      if (!item) return { done: true };
      if (!item.units) return item.answer;
      const stay = item.units.filter((id) => !plan.behind.has(id));
      if (stay.length === item.units.length) return item.answer;
      if (!stay.length) {
        for (const id of item.riders ?? []) plan.behind.add(id);
        note(state, item.answer, 'follows a refused order');
        continue;
      }
      const ids = item.answer.ids.filter((_, i) => !plan.behind.has(item.units[i]));
      plan.sent = { ...item, units: stay, answer: { ...item.answer, ids } };
      return plan.sent.answer;
    }
  }

  // ---- buying
  function purchase(state) {
    const q = state.question;
    // Asked a second time, the first cart was refused: it is not sent again, and nothing is bought.
    if (plan?.kind === 'purchase') { plan.sent = null; return { buy: {} }; }
    const { game, seat, actions } = planned(state);
    const power = engine.activePower(game);
    // The UK's two players each buy for their own half; everyone else has one treasury.
    const half = seat === 'UK_Pacific' ? 'pacific' : seat === 'British' ? 'europe' : null;
    const repair = {};
    let pus = q.pus ?? 0;
    for (const a of actions) {
      if (a.type !== 'repair' || (half && economyOf(game, power, a.zone) !== half)) continue;
      const at = theirZone(a.zone, names);
      const hit = (q.damaged ?? []).find((d) => d.at === at && FACTORIES.has(d.type));
      const points = hit ? Math.min(a.amount ?? hit.damage, hit.damage, Math.floor(pus / (hit.costEach || 1))) : 0;
      if (points < 1) continue;
      repair[hit.id] = (repair[hit.id] ?? 0) + points;
      pus -= points * (hit.costEach || 1);
    }
    const cart = actions.filter((a) => a.type === 'buy' && (!half || (a.economy ?? 'europe') === half)).at(-1)?.units ?? {};
    // In TripleA's names, at TripleA's prices: what it does not sell is left out, and what the seat cannot pay for
    // is taken off the dearest kind first.
    const price = Object.fromEntries((q.options ?? []).map((o) => [o.unit, o.cost]));
    const buy = {};
    for (const [type, n] of Object.entries(cart)) {
      const unit = fromOurUnit(type);
      if (unit && price[unit] !== undefined && n > 0) buy[unit] = n;
    }
    const cost = () => Object.entries(buy).reduce((sum, [unit, n]) => sum + n * price[unit], 0);
    while (cost() > pus) {
      const dearest = Object.keys(buy).sort((x, y) => price[y] - price[x] || (x < y ? -1 : 1))[0];
      if (--buy[dearest] < 1) delete buy[dearest];
    }
    const answer = Object.keys(repair).length ? { buy, repair } : { buy };
    plan = { key: keyOf(state), kind: 'purchase', answers: [], at: 0, sent: { answer } };
    return answer;
  }

  // ---- placing: our planner places one unit an order; an answer is one place and one kind, in the plan's order
  function placements(state) {
    const groups = new Map();
    for (const a of planned(state).actions) {
      if (a.type !== 'place') continue;
      const at = theirZone(a.zone, names), unit = fromOurUnit(a.unit);
      if (!at || !unit) continue;
      const key = `${at}|${unit}`;
      if (!groups.has(key)) groups.set(key, { answer: { at, units: { [unit]: 0 } } });
      groups.get(key).answer.units[unit]++;
    }
    return [...groups.values()];
  }

  // ---- moving: the phase is planned once, and its orders sent one a question
  function moves(state, played = true) {
    const { game, theirs, actions } = planned(state);
    if (played && game.phase === 'combat') turn = { key: turnOf(state), seaFights: Object.fromEntries(actions.filter((a) => a.type === 'seaFight').map((a) => [a.zone, !!a.attack])) };
    return answersFor({ engine, names }, game, actions, theirs);
  }

  // ---- politics: the wars our planner would declare as its attack moves begin. TripleA has them declared a step
  // earlier, so the attack moves are planned here once, for their wars alone, with the numbers they will be planned
  // with again.
  function wars(state) {
    const built = toRunnable(state, names, engine);
    built.game.phase = 'combat';
    const out = [];
    for (const a of botPhase(built.game, { level, rng: rngFor(state, 'combat') }).actions) {
      if (a.type !== 'declareWar') continue;
      const mover = POWER[built.seat];
      const action = (state.question.actions ?? []).find((x) => (x.changes ?? []).some((c) => c.to === 'War'
        && ((POWER[c.a] === mover && POWER[c.b] === a.target) || (POWER[c.b] === mover && POWER[c.a] === a.target))));
      if (action && !out.some((o) => o.answer.action === action.name)) out.push({ answer: { action: action.name } });
    }
    return out;
  }

  // ---- the battle step
  /** An answer made once: asked again because TripleA refused it, the caller's plain answer goes instead. */
  function once(state, make) {
    const q = state.question;
    if (plan?.kind === q.kind && plan.sent && typeof q.last === 'string' && q.last.startsWith('refused')) { plan.sent = null; return null; }
    const reply = make();
    plan = { key: keyOf(state), kind: q.kind, sent: reply ? { answer: reply } : null };
    return reply;
  }
  /** The first battle listed that has not just been refused (TripleA wants another fought first). */
  function battle(state) {
    const q = state.question, name = (b) => `${b.at}|${b.type}`;
    if (plan?.kind !== 'battle') plan = { key: keyOf(state), kind: 'battle', sent: null, tried: new Set() };
    if (typeof q.last === 'string' && q.last.startsWith('refused')) { if (plan.sent) plan.tried.add(`${plan.sent.answer.fight}|${plan.sent.answer.type}`); }
    else plan.tried.clear();
    const pick = (q.battles ?? []).find((b) => !plan.tried.has(name(b))) ?? q.battles?.[0];
    if (!pick) return null;
    plan.sent = { answer: { fight: pick.at, type: pick.type } };
    return plan.sent.answer;
  }
  /** Our engine's own rule for the attacker's losses, on the units TripleA offers. */
  function losses(state) {
    const q = state.question, { game, ours } = toRunnable(state, names, engine);
    const zone = names[q.site], mover = engine.activePower(game);
    if (!zone || !game.zones[zone]) return null;
    const targets = (q.from ?? []).map((u) => engine.findUnit(game, ours[u.id])[0]).filter(Boolean);
    if (targets.length !== (q.from ?? []).length) return null;
    const foes = game.zones[zone].units.filter((u) => u.owner === 'neutral' || !engine.allied(mover, u.owner));
    const hit = engine.autoCasualties(game, targets, [{ kind: 'any', n: q.hits }], { side: 'att', keepLand: !engine.isSeaZone(zone), foes });
    const taken = new Map();
    for (const id of hit) taken.set(id, (taken.get(id) ?? 0) + 1);
    const R = engine.getRules(game), back = Object.fromEntries(Object.entries(ours).map(([theirs, mine]) => [mine, theirs]));
    const killed = [], damaged = [];
    for (const [id, n] of taken) {
      const u = targets.find((x) => x.id === id), can = (R.units[u.type].hits ?? 1) - (u.dmg || 0);
      if (n >= can) killed.push(back[id]);
      if (can > 1) damaged.push(back[id]); // a hit it soaked up; named in both lists when the second sinks it
    }
    return { killed, damaged };
  }
  /** Leave a battle when the chance of winning it is below what the level stands for; never dive. */
  function retreat(state) {
    const q = state.question;
    if (q.submerge || !(q.to ?? []).length || !cfg.retreatAt) return { stay: true };
    const { game } = toRunnable(state, names, engine);
    game.phase = 'combat'; // our engine reads a battle off the attack moves that stand
    const zone = names[q.site];
    const odds = zone ? engine.battleOdds(game, zone, { rng: rngFor(state, `retreat ${q.site} ${state.answered}`), runs: 40, ms: Infinity }) : null; // a fixed number of fights, no time limit: the same battle, the same answer
    if (!odds || odds.win >= cfg.retreatAt) return { stay: true };
    const mine = (name) => (state.board[name]?.list ?? []).filter((u) => POWER[u.owner] === POWER[state.step?.player]).length;
    return { to: [...q.to].sort((a, b) => mine(b) - mine(a) || (a < b ? -1 : 1))[0] };
  }
  /**
   * Ships fire at a landing. Whether to attack lone submarines or troopships in a sea zone is our own engine's
   * rule, read off the board as it stands (TripleA asks for every such zone, and calls the battle off on a "no"):
   * units that can attack and were sent there do; a landing, and ships that were there already, let them be; and
   * what this turn's plan chose outright stands above both.
   */
  function confirm(state) {
    const q = state.question;
    if (q.about === 'bombard') return { yes: true };
    const zone = names[q.at];
    if (!zone) return { yes: false };
    const { game } = toRunnable(state, names, engine);
    game.phase = 'combat';
    if (turn?.key === turnOf(state)) game.turnInfo.seaFights = { ...turn.seaFights };
    const fight = engine.seaFights(game, engine.activePower(game)).find((f) => f.zone === zone);
    return { yes: !!fight?.attack };
  }
  const planOf = (state) => (state?.question?.kind === 'move' ? moves(state, false) : []);

  function answer(state) {
    const q = state?.question;
    if (!q) return null;
    if (plan && plan.key !== keyOf(state)) plan = null;
    if (plan?.sent && typeof q.last === 'string' && q.last.startsWith('refused')) note(state, plan.sent.answer, q.last.replace(/^refused:\s*/, ''));
    if (q.kind === 'purchase') return purchase(state);
    if (q.kind === 'place') return next(state, 'place', placements);
    if (q.kind === 'move') return next(state, q.phase === 'noncombat' ? 'noncombat' : 'combat', moves);
    if (q.kind === 'politics') return next(state, 'politics', wars);
    if (q.kind === 'battle') return battle(state);
    if (q.kind === 'losses') return once(state, () => losses(state));
    if (q.kind === 'retreat') return once(state, () => retreat(state));
    if (q.kind === 'confirm') return once(state, () => confirm(state));
    if (q.kind === 'research') return { done: true };
    return null;
  }

  return { answer, planOf, refused };
}
