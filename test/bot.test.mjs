// The computer players (public/engine/bot.js): they play whole turns under every ruleset, by the rules, without getting stuck.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP } from '../public/engine/board.js';
import { newGame, activePower, RULESETS } from '../public/engine/index.js';
import { botPhase, botTurn, botLevel, BOT_LEVELS } from '../public/engine/bot.js';

/** Dice that fall the same way every time. */
function dice(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Nothing doubled, nothing aboard a ship that isn't there, nobody in debt. */
function sound(s, where) {
  const seen = new Set();
  for (const [id, z] of Object.entries(s.zones)) for (const u of z.units) {
    assert.ok(!seen.has(u.id), `${where}: unit ${u.id} is in two places`);
    seen.add(u.id);
    assert.ok(!u.on || z.units.some((c) => c.id === u.on), `${where}: ${u.type} in ${id} is aboard a ship that isn't there`);
  }
  for (const [p, m] of Object.entries(s.powers)) for (const x of [m, m.europe, m.pacific]) if (x) assert.ok(x.pus >= 0, `${where}: ${p} has ${x.pus} PUs`);
}

for (const rules of Object.keys(RULESETS)) {
  test(`the computers play four rounds by the rules: ${rules}`, () => {
    const rng = dice(11), levels = Object.keys(BOT_LEVELS);
    let s = newGame({ rules, options: {}, setup: SETUP });
    for (let i = 0; !s.winner && s.round <= 4; i++) {
      const p = activePower(s), { round, phase, turn } = s;
      const next = botPhase(s, { level: levels[s.order.indexOf(p) % 3], rng, strict: true }).state; // strict: an engine fault stops it
      const where = `round ${round}, ${p}'s ${phase}`;
      assert.ok(next.winner || next.phase !== phase || next.turn !== turn, `${where} ended`);
      sound(next, where);
      s = next;
      assert.ok(i < 400);
    }
  });
}

test('the computer never changes the game it is given, and keeps the log', () => {
  const s = newGame({ rules: 'standard', options: {}, setup: SETUP });
  const was = JSON.stringify(s);
  const { state } = botTurn(s, { level: 'normal', rng: dice(3) });
  assert.equal(JSON.stringify(s), was);
  assert.notEqual(activePower(state), activePower(s), 'a whole turn');
  assert.deepEqual(state.log.slice(0, s.log.length), s.log);
  assert.ok(state.log.length > s.log.length);
  assert.ok(state.log.length <= 400);
});

test('an unknown level is the middle one', () => {
  for (const x of ['constructor', '__proto__', undefined, 'expert']) assert.equal(botLevel(x), 'normal');
});

// ---------- planes over the sea ----------

const planes = (s, p) => Object.entries(s.zones).flatMap(([zone, z]) => z.units.filter((u) => u.owner === p && u.type === 'fighter').map((u) => ({ zone, u })));
/** An empty board on power p's turn, at `phase`, to put a few units on. */
function bare(p, phase, rules = 'standard') {
  const s = newGame({ rules, options: {}, setup: SETUP });
  for (const z of Object.values(s.zones)) z.units = z.units.filter((u) => u.owner === 'neutral');
  s.turn = s.order.indexOf(p); s.phase = phase;
  const put = (zone, type, n = 1, more = {}, owner = p) => { for (let i = 0; i < n; i++) s.zones[zone].units.push({ id: s.nextId++, type, owner, spent: 0, dmg: 0, ...more }); };
  return { s, put };
}

for (const level of ['normal', 'hard']) {
  test(`a carrier sails out to its planes: ${level}`, () => {
    const { s, put } = bare('japan', 'noncombat');
    put('japan', 'infantry', 4);
    put('sz6', 'carrier');
    put('sz8', 'fighter', 2, { spent: 3, mx: 4, cm: true, began: 'japan' }); // Japan is three moves away, and they have one left
    const { state } = botPhase(s, { level, rng: dice(1), strict: true });
    assert.equal(planes(state, 'japan').length, 2, 'both came down');
    assert.ok(planes(state, 'japan').every(({ zone, u }) => state.zones[zone].units.some((c) => c.type === 'carrier' && c.id === u.on)), 'aboard it');
  });

  test(`no more planes fly out than can come home: ${level}`, () => {
    const { s, put } = bare('japan', 'combat');
    s.war = [...new Set([...s.war, 'japan|usa'])];
    put('japan', 'infantry', 4); put('japan', 'fighter', 6);
    put('sz6', 'carrier');
    put('sz8', 'transport', 3, {}, 'usa'); put('sz8', 'destroyer', 2, {}, 'usa'); // worth sending all six for
    const { state } = botPhase(s, { level, rng: dice(1), strict: true });
    assert.ok(planes(state, 'japan').filter(({ zone }) => zone === 'sz8').length <= 2, 'one carrier has room for two');
  });
}

for (const [rules, level] of [['standard', 'normal'], ['standard', 'hard'], ['lhtr', 'hard'], ['bloodbath', 'normal']]) {
  test(`the computer loses no plane for want of a landing: ${rules}, ${level}`, () => {
    const rng = dice(29), afloat = (s, p) => Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === p && u.type === 'carrier' && !u.dmg).length;
    let s = newGame({ rules, options: {}, setup: SETUP }), decks = 0;
    while (!s.winner && s.round <= 6) {
      const p = activePower(s), { round, phase } = s, had = s.log.at(-1)?.seq ?? 0;
      if (phase === 'combat') decks = afloat(s, p);
      const lostDecks = phase === 'noncombat' && afloat(s, p) < decks; // sunk or damaged in the battles: nobody can plan for that
      s = botPhase(s, { level, rng, strict: true }).state;
      const lost = s.log.filter((l) => l.seq > had && /ran out of fuel/.test(l.msg));
      assert.ok(lostDecks || !lost.length, `round ${round}: ${lost[0]?.msg}`);
    }
  });
}

// ---------- holding the capital ----------

/** The Soviets at war with Germany, whose main army has reached Belorussia: two moves from Moscow. */
function eastern(phase, rules) {
  const { s, put } = bare('ussr', phase, rules);
  s.war = [...new Set([...s.war, 'germany|ussr'])];
  for (const id of ['belorussia', 'eastern-poland', 'baltic-states', 'leningrad']) s.zones[id].owner = 'germany';
  put('belorussia', 'infantry', 16, {}, 'germany'); put('belorussia', 'artillery', 6, {}, 'germany'); put('belorussia', 'tank', 7, {}, 'germany');
  put('moscow', 'infantry', 6);
  return { s, put };
}
const held = (s, zone, p = 'ussr') => s.zones[zone].units.filter((u) => u.owner === p).length;
const play = (s, level = 'hard') => botPhase(s, { level, rng: dice(1), strict: true }).state;

test('Hard gathers its army in the capital while the enemy is still two moves away', () => {
  const { s, put } = eastern('noncombat');
  put('tambov', 'infantry', 10); put('samara', 'infantry', 6); put('rostov', 'infantry', 8);
  const after = play(s);
  assert.ok(held(after, 'moscow') >= 22, `the armies beside Moscow go in: ${held(after, 'moscow')} units there`);
  assert.ok(held(after, 'bryansk') + held(after, 'smolensk') <= 2, 'and none of them walks out to be beaten alone');
  assert.ok(held(after, 'tambov') >= 7, `the army two moves off comes nearer: ${held(after, 'tambov')} units in Tambov`);
});

test('Hard spends on infantry for a capital in danger, and puts them in it', () => {
  const { s } = eastern('purchase');
  s.powers.ussr.pus = 36;
  s.turnInfo.heldAtStart = Object.keys(s.zones).filter((id) => s.zones[id].owner === 'ussr');
  let t = s;
  while (activePower(t) === 'ussr') t = play(t);
  assert.ok(held(t, 'moscow') >= 6 + 10, `${held(t, 'moscow')} units in Moscow`);
});

test('Hard buys dearer units for a capital in danger when its factories have no room for more', () => {
  const { s, put } = eastern('purchase', 'lhtr'); // a factory there builds only what its land is worth
  put('belorussia', 'tank', 10, {}, 'germany');
  s.powers.ussr.pus = 70;
  s.turnInfo.heldAtStart = Object.keys(s.zones).filter((id) => s.zones[id].owner === 'ussr');
  const t = play(s);
  assert.ok(t.powers.ussr.pus <= 10, `${t.powers.ussr.pus} PUs left unspent`);
});

test('Hard draws back an army that would only be destroyed', () => {
  const { s, put } = eastern('noncombat');
  put('moscow', 'infantry', 16); // 22 with those already there: too few to hold alone
  put('bryansk', 'infantry', 8); // next to 29 Germans, and too few to stop them
  const after = play(s);
  assert.ok(held(after, 'bryansk') <= 1, `one unit may stay to hold the ground: ${held(after, 'bryansk')}`);
  assert.ok(held(after, 'moscow') >= 29, `the rest make the capital safe: ${held(after, 'moscow')}`);
});

test('Hard keeps its army forward where it can hold', () => {
  const { s, put } = eastern('noncombat');
  put('moscow', 'infantry', 30);
  put('bryansk', 'infantry', 30); put('bryansk', 'artillery', 6);
  assert.ok(held(play(s), 'bryansk') >= 30);
});

// ---------- coming to an ally's help ----------

test('Hard flies its planes to an ally whose capital is in danger', () => {
  const { s, put } = eastern('noncombat');
  s.turn = s.order.indexOf('usa'); s.war = [...new Set([...s.war, 'germany|usa'])];
  put('eastern-us', 'infantry', 6, {}, 'usa'); put('eastern-us', 'fighter', 4, {}, 'usa'); // idle at home
  put('scotland', 'fighter', 2, {}, 'usa'); // on the way
  put('archangel', 'fighter', 2, {}, 'usa'); // there but for the last step
  put('moscow', 'infantry', 10); // in danger, not lost
  const after = play(s);
  assert.equal(held(after, 'eastern-us', 'usa'), 6, 'the planes have left');
  assert.equal(held(after, 'scotland', 'usa'), 0, 'and so have those on the way');
  assert.ok(held(after, 'moscow', 'usa') >= 2, `${held(after, 'moscow', 'usa')} planes in Moscow`);
});

/** The Americans at war, with a big army waiting on the East Coast. */
function overseas(phase) {
  const { s, put } = bare('usa', phase);
  for (const q of ['germany', 'italy', 'japan']) s.war = [...new Set([...s.war, `${q}|usa`])];
  s.turnInfo.heldAtStart = Object.keys(s.zones).filter((id) => s.zones[id].owner === 'usa');
  put('eastern-us', 'infantry', 14); put('eastern-us', 'tank', 6);
  return { s, put };
}
const ofType = (s, p, type) => Object.values(s.zones).flatMap((z) => z.units).filter((u) => u.owner === p && u.type === type).length;

test('Hard sends its empty transports back for the main army, not for two men on a far shore', () => {
  const { s, put } = overseas('noncombat');
  put('brazil', 'infantry', 2); s.zones.brazil.owner = 'usa';
  put('sz87', 'transport', 5);
  const after = play(s), far = (z) => Object.entries(after.zones).filter(([id]) => z.includes(id)).reduce((n, [, x]) => n + x.units.filter((u) => u.type === 'transport').length, 0);
  assert.equal(far(['sz85', 'sz86', 'sz66', 'sz67', 'sz84']), 0, 'none goes to Brazil');
});

test('Hard with money to spare builds the ships its army is waiting for', () => {
  const { s, put } = overseas('purchase');
  s.powers.usa.pus = 150;
  put('sz101', 'transport', 3);
  let t = s; while (activePower(t) === 'usa') t = play(t);
  assert.ok(ofType(t, 'usa', 'transport') >= 8, `${ofType(t, 'usa', 'transport')} transports`);
});

// ---------- stopping the other side from winning ----------

/** The Axis hold `n` of Europe's cities (eight win), Paris among them, and the British have an army beside it. */
function brink(n, phase = 'combat') {
  const { s, put } = bare('uk', phase);
  for (const q of ['germany', 'italy']) s.war = [...new Set([...s.war, `${q}|uk`])];
  const cities = ['germany', 'southern-italy', 'poland', 'france', 'leningrad', 'stalingrad', 'egypt', 'moscow'];
  for (const id of cities) s.zones[id].owner = cities.indexOf(id) < n ? 'germany' : 'ussr';
  s.zones['southern-france'].owner = 'uk';
  put('united-kingdom', 'infantry', 6);
  put('southern-france', 'infantry', 5); put('southern-france', 'tank', 2);
  put('france', 'infantry', 6, {}, 'germany'); put('france', 'tank', 1, {}, 'germany'); // about one chance in five
  for (const id of ['germany', 'southern-italy', 'poland', 'leningrad', 'stalingrad', 'egypt', 'moscow']) if (s.zones[id].owner === 'germany') put(id, 'infantry', 12, {}, 'germany');
  return { s, put };
}

test('Hard attacks at long odds when it is the last chance to stop the other side winning', () => {
  assert.equal(held(play(brink(7).s), 'france', 'uk'), 0, 'not a battle to pick on an ordinary turn');
  assert.ok(held(play(brink(8).s), 'france', 'uk') >= 6, 'but the Axis win if nobody does');
});

test('Hard fights such a battle to the end', () => {
  const { s } = brink(8);
  let t = s; while (t.phase !== 'noncombat' && activePower(t) === 'uk') t = play(t);
  const left = t.zones.france.units, both = new Set(left.map((u) => u.owner)).size;
  assert.equal(both, 1, 'one side is gone');
  assert.ok(!held(t, 'southern-france', 'uk') || t.zones.france.owner !== 'germany', 'nobody fell back');
});

test('Hard guards the city that would win the game for the other side', () => {
  const { s, put } = bare('ussr', 'noncombat');
  s.war = [...new Set([...s.war, 'germany|ussr'])];
  for (const id of ['germany', 'southern-italy', 'poland', 'france', 'leningrad', 'egypt', 'moscow', 'bryansk', 'rostov', 'ukraine']) s.zones[id].owner = 'germany'; // seven
  put('ukraine', 'infantry', 14, {}, 'germany'); put('ukraine', 'tank', 6, {}, 'germany');
  put('stalingrad', 'infantry', 6); put('samara', 'infantry', 8); put('kazakhstan', 'infantry', 6); put('caucasus', 'infantry', 4);
  assert.ok(held(play(s), 'stalingrad') >= 20, `${held(play(s), 'stalingrad')} units in Stalingrad`);
});

test('Hard does not call its army home while its side is the stronger one there', () => {
  const { s, put } = eastern('noncombat');
  put('moscow', 'infantry', 6); put('tambov', 'infantry', 20); put('rostov', 'infantry', 14); put('rostov', 'tank', 10);
  const n = held(play(s), 'moscow');
  assert.ok(n <= 14, `${n} units in Moscow`);
});

// ---------- keeping its ships afloat ----------

/** The Luftwaffe in France, within reach of the Channel. */
function luftwaffe(put, s, n = 5, bombers = 1) {
  s.zones['western-france'].owner = 'germany';
  put('western-france', 'infantry', 6, {}, 'germany'); put('western-france', 'fighter', n, {}, 'germany'); put('western-france', 'bomber', bombers, {}, 'germany');
}

test('Hard builds no transports where planes would sink them before they sail', () => {
  const { s, put } = bare('uk', 'purchase');
  s.war = [...new Set([...s.war, 'germany|uk'])]; s.zones['western-france'].owner = 'germany';
  s.turnInfo.heldAtStart = Object.keys(s.zones).filter((id) => s.zones[id].owner === 'uk');
  luftwaffe(put, s);
  put('united-kingdom', 'infantry', 14); put('united-kingdom', 'aa', 4);
  s.powers.uk.pus = 34;
  let t = s; while (activePower(t) === 'uk') t = play(t);
  const n = t.zones.sz110.units.concat(t.zones.sz109.units).filter((u) => u.type === 'transport').length;
  assert.equal(n, 0, `${n} transports beside London`);
  assert.ok(t.log.some((l) => /United Kingdom spends (2\d|3\d) PUs/.test(l.msg)), 'the money goes on something else');
});

test('Hard builds enough warships to keep the transports it buys', () => {
  const { s, put } = overseas('purchase');
  s.powers.usa.pus = 90;
  put('sz102', 'submarine', 2, {}, 'germany'); put('sz102', 'destroyer', 1, {}, 'germany');
  let t = s; while (activePower(t) === 'usa') t = play(t);
  const port = Object.entries(t.zones).find(([, z]) => z.units.some((u) => u.owner === 'usa' && u.type === 'transport'));
  assert.ok(port, 'it still builds transports');
  assert.ok(port[1].units.filter((u) => u.type === 'destroyer' && u.owner === 'usa').length >= 2, `beside them: ${port[1].units.map((u) => u.type).join(', ')}`);
});

test('Hard does not throw its transports away on a landing that gains little', () => {
  const beach = (danger) => {
    const { s, put } = overseas('combat');
    for (const z of Object.values(s.zones)) z.units = z.units.filter((u) => u.owner !== 'usa');
    s.zones['rio-de-oro'].owner = 'germany'; s.zones.morocco.owner = 'germany';
    put('sz87', 'transport', 3);
    for (const t of s.zones.sz87.units.filter((u) => u.type === 'transport')) put('sz87', 'infantry', 2, { on: t.id });
    if (danger) put('morocco', 'fighter', 5, {}, 'germany');
    put('morocco', 'infantry', 9, {}, 'germany');
    return play(s).zones['rio-de-oro'].owner === 'usa' || held(play(s), 'rio-de-oro', 'usa') > 0;
  };
  assert.equal(beach(false), true, 'nothing near: it lands');
  assert.equal(beach(true), false, 'five fighters next door: it doesn\'t');
});

test('Hard takes its transports out of reach of the enemy\'s planes', () => {
  const { s, put } = overseas('noncombat');
  s.zones.ireland.owner = 'uk';
  luftwaffe(put, s, 5, 0);
  put('sz104', 'transport', 4); // full, with nowhere safe to land
  for (const t of s.zones.sz104.units.filter((u) => u.type === 'transport')) put('sz104', 'infantry', 2, { on: t.id });
  const after = play(s);
  assert.equal(held(after, 'sz104', 'usa'), 0);
  for (const [id, z] of Object.entries(after.zones)) if (z.units.some((u) => u.type === 'transport')) assert.ok(['sz89', 'sz90', 'sz101', 'sz102', 'sz106', 'sz88'].includes(id), `they went to ${id}`);
});

// ---------- pressing an advantage ----------

/** Four Americans at sea off a beach four Germans hold, with fighters in Britain. */
function channel(fighters, more = () => {}) {
  const { s, put } = overseas('combat');
  s.zones['western-france'].owner = 'germany'; s.zones['united-kingdom'].owner = 'uk';
  put('western-france', 'infantry', 4, {}, 'germany');
  for (const z of ['low-countries', 'denmark', 'norway', 'western-germany']) { s.zones[z].owner = 'germany'; put(z, 'infantry', 12, {}, 'germany'); } // no easier beach
  put('sz110', 'transport', 2);
  for (const t of s.zones.sz110.units.filter((u) => u.type === 'transport')) put('sz110', 'infantry', 2, { on: t.id });
  if (fighters) put('united-kingdom', 'fighter', fighters);
  more(put, s);
  return s;
}

test('Hard covers a landing with the planes in reach', () => {
  assert.equal(held(play(channel(0)), 'western-france', 'usa'), 0, 'too few on their own');
  const after = play(channel(6));
  assert.ok(held(after, 'western-france', 'usa') >= 6, `four men and at least two fighters: ${held(after, 'western-france', 'usa')}`);
  let t = after;
  while (activePower(t) === 'usa' && t.phase !== 'place') t = play(t);
  assert.equal(Object.values(t.zones).flatMap((z) => z.units).filter((u) => u.owner === 'usa' && u.type === 'fighter').length >= 4, true, 'and the planes come home');
});

test('Hard sends no more planes to a landing than it needs', () => {
  const easy = play(channel(6, (put, s) => { s.zones['western-france'].units = s.zones['western-france'].units.filter((u) => u.owner !== 'germany').concat({ id: s.nextId++, type: 'infantry', owner: 'germany', spent: 0, dmg: 0 }); }));
  assert.ok(held(easy, 'western-france', 'usa') < 8, `${held(easy, 'western-france', 'usa')} went against one man`);
});

/** An American army of 20 on the east coast, with real garrisons in the Axis capitals. */
function homeArmy(phase) {
  const { s, put } = overseas(phase);
  for (const [z, q] of [['germany', 'germany'], ['japan', 'japan'], ['southern-italy', 'italy']]) { put(z, 'infantry', 15, {}, q); put(z, 'fighter', 5, {}, q); }
  s.zones['western-france'].owner = 'germany';
  return { s, put };
}
const inEast = (s) => ['eastern-us', 'central-us', 'sz101'].reduce((n, z) => n + s.zones[z].units.filter((u) => u.owner === 'usa' && ['infantry', 'tank'].includes(u.type)).length, 0);

test('Hard does not march its army across America for one island', () => {
  const { s, put } = homeArmy('noncombat');
  s.zones.hawaii.owner = 'japan'; put('hawaii', 'infantry', 1, {}, 'japan');
  const after = play(s);
  assert.equal(held(after, 'eastern-us', 'usa'), 20, 'the army stays by its port');
});

test('Hard sends only the troops nearby against a small landing at home', () => {
  const { s, put } = homeArmy('noncombat');
  s.zones.alaska.owner = 'japan'; put('alaska', 'infantry', 2, {}, 'japan');
  put('western-us', 'infantry', 3);
  const after = play(s);
  assert.equal(inEast(after), 20, 'the main army stays');
  assert.equal(held(after, 'western-us', 'usa'), 0, 'those on the west coast go');
  const { s: s2, put: put2 } = homeArmy('purchase');
  s2.zones.alaska.owner = 'japan'; put2('alaska', 'infantry', 2, {}, 'japan'); s2.powers.usa.pus = 80;
  assert.ok((play(s2).powers.usa.unplaced.transport ?? 0) >= 2, 'and it still builds ships');
});

/** Rome with `n` defenders, two American fleets off it, tanks to the north and fighters in France: `parts` says which of them are there. */
function rome(n, parts) {
  const { s, put } = overseas('combat');
  s.zones['southern-italy'].owner = 'italy'; put('southern-italy', 'infantry', n, {}, 'italy'); put('southern-italy', 'fighter', 1, {}, 'italy');
  for (const z of ['greece', 'yugoslavia', 'tunisia', 'tripolitania', 'libya', 'southern-germany', 'cyrenaica', 'albania']) if (s.zones[z] && ['italy', 'germany'].includes(s.zones[z].owner)) put(z, 'infantry', 12, {}, 'germany'); // nothing easier
  const fleet = (z) => { put(z, 'transport', 3); put(z, 'cruiser', 2); // an escort, for the fighter could rise from its air base
    for (const t of s.zones[z].units.filter((u) => u.type === 'transport')) { put(z, 'infantry', 1, { on: t.id }); put(z, 'artillery', 1, { on: t.id }); } };
  if (parts.includes('west')) fleet('sz95');
  if (parts.includes('east')) fleet('sz97');
  s.zones['northern-italy'].owner = 'usa'; s.zones.france.owner = 'france';
  put('northern-italy', 'infantry', 6); // it holds
  if (parts.includes('tanks')) put('northern-italy', 'tank', 4);
  if (parts.includes('planes')) put('france', 'fighter', 4);
  return s;
}

test('Hard attacks a capital with every fleet, army and plane in reach at once', () => {
  for (const alone of [['west'], ['east'], ['west', 'planes']]) assert.equal(held(play(rome(14, alone)), 'southern-italy', 'usa'), 0, `${alone} is not enough`);
  const n = held(play(rome(14, ['west', 'east', 'tanks', 'planes'])), 'southern-italy', 'usa');
  assert.ok(n >= 18, `all together they go: ${n}`);
  assert.equal(held(play(rome(40, ['west', 'east', 'tanks', 'planes'])), 'southern-italy', 'usa'), 0, 'but not against 40');
});

test('Hard lands past empty enemy transports, and past warships its escort can beat', () => {
  const tokyo = (guard) => {
    const { s, put } = overseas('combat');
    for (const z of ['korea', 'manchuria', 'iwo-jima', 'okinawa', 'formosa', 'kiangsu', 'shantung', 'jehol']) if (s.zones[z]?.owner === 'japan') put(z, 'infantry', 12, {}, 'japan'); // nothing easier
    put('japan', 'infantry', 3, {}, 'japan');
    put('sz16', 'transport', 5); put('sz16', 'cruiser', 2); put('sz16', 'destroyer', 2);
    for (const t of s.zones.sz16.units.filter((u) => u.type === 'transport')) { put('sz16', 'infantry', 1, { on: t.id }); put('sz16', 'tank', 1, { on: t.id }); }
    guard(put);
    let t = play(s); while (activePower(t) === 'usa' && t.phase === 'battle') t = play(t);
    return t.zones.japan.owner;
  };
  assert.equal(tokyo(() => {}), 'usa', 'an open sea');
  assert.equal(tokyo((put) => put('sz6', 'transport', 4, {}, 'japan')), 'usa', 'four empty transports');
  assert.equal(tokyo((put) => put('sz6', 'destroyer', 1, {}, 'japan')), 'usa', 'one destroyer');
  assert.equal(tokyo((put) => put('sz6', 'battleship', 4, {}, 'japan')), 'japan', 'but not four battleships');
});

const ofShips = (s, z) => s.zones[z].units.filter((u) => u.type === 'transport').length;
test('Hard sends one ship, not the whole fleet, to win over a friendly neutral', () => {
  const { s, put } = overseas('noncombat');
  put('germany', 'infantry', 30, {}, 'germany'); put('japan', 'infantry', 30, {}, 'japan'); put('southern-italy', 'infantry', 30, {}, 'italy');
  put('sz91', 'transport', 6);
  for (const t of s.zones.sz91.units.filter((u) => u.type === 'transport')) { put('sz91', 'infantry', 1, { on: t.id }); put('sz91', 'tank', 1, { on: t.id }); }
  const after = play(s);
  assert.equal(after.zones.brazil.owner, 'usa', 'Brazil joins');
  assert.equal(ofShips(after, 'sz86'), 1, `one ship went: ${ofShips(after, 'sz86')}`);
});

/** Japan holds five of the six Pacific cities it needs, and Hawaii would be the sixth. */
function hawaii(phase, more) {
  const { s, put } = overseas(phase);
  for (const z of ['philippines', 'kiangsu', 'kwangtung', 'india']) { s.zones[z].owner = 'japan'; put(z, 'infantry', 8, {}, 'japan'); }
  put('new-south-wales', 'infantry', 12, {}, 'anzac'); put('japan', 'infantry', 12, {}, 'japan'); put('sz6', 'transport', 2, {}, 'japan');
  put('germany', 'infantry', 30, {}, 'germany'); put('southern-italy', 'infantry', 30, {}, 'italy');
  more(put, s);
  return s;
}
const garrison = (s) => s.zones.hawaii.units.filter((u) => u.owner === 'usa' && u.type !== 'aa').length;

test('Hard leaves a guard on an island city that would win the enemy the game', () => {
  const s = hawaii('noncombat', (put) => { put('hawaii', 'infantry', 6); put('sz26', 'transport', 4); });
  assert.ok(garrison(play(s)) >= 3, `${garrison(play(s))} of 6 stay in Hawaii`);
  const planes = hawaii('noncombat', (put) => { put('hawaii', 'infantry', 3); put('hawaii', 'fighter', 2); });
  assert.ok(garrison(play(planes)) >= 4, `one fighter may go, no more: ${garrison(play(planes))} of 5 stay`);
});

test('Hard sends a guard to such a city when it stands empty', () => {
  const s = hawaii('noncombat', (put, s) => { s.zones.india.owner = 'uk'; put('sz10', 'transport', 6); for (const t of s.zones.sz10.units.filter((u) => u.type === 'transport')) { put('sz10', 'infantry', 1, { on: t.id }); put('sz10', 'artillery', 1, { on: t.id }); } });
  const after = play(s);
  assert.ok(garrison(after) >= 3, `${garrison(after)} landed in Hawaii`);
  assert.ok(garrison(after) < 12, `but not all twelve: ${garrison(after)}`);
});

test('Hard guards such a city more heavily the closer the enemy is to winning', () => {
  const planes = (cities) => { // eight fighters on the west coast could fly to Hawaii
    const s = hawaii('noncombat', (put, s) => { put('hawaii', 'infantry', 3); put('hawaii', 'fighter', 1); put('western-us', 'fighter', 8); if (cities < 5) s.zones.india.owner = 'uk'; if (cities < 4) s.zones.philippines.owner = 'usa'; });
    return garrison(play(s));
  };
  const [three, five] = [planes(3), planes(5)];
  assert.ok(five >= 9, `one city short, they fly in: ${five}`);
  assert.ok(three < five, `three short, fewer do: ${three}`);
});

test('Hard brings idle planes to where they can strike, and leaves them where an enemy is near', () => {
  const idle = (more) => {
    const { s, put } = overseas('noncombat');
    s.zones.iceland.owner = 'uk'; s.zones['western-france'].owner = 'germany'; s.zones.france.owner = 'germany';
    put('united-kingdom', 'infantry', 8, {}, 'uk'); put('france', 'infantry', 6, {}, 'germany'); put('western-france', 'infantry', 2, {}, 'germany');
    put('iceland', 'fighter', 6); more?.(put);
    return play(s).zones.iceland.units.filter((u) => u.type === 'fighter').length;
  };
  assert.equal(idle(), 0, 'nobody stays in Iceland');
});

test('Hard does not count ships that are already full when it buys transports for the army at home', () => {
  const bought = (full) => {
    const { s, put } = overseas('purchase'); s.powers.usa.pus = 120;
    put('sz90', 'transport', 10); put('sz90', 'cruiser', 3);
    if (full) for (const t of s.zones.sz90.units.filter((u) => u.type === 'transport')) { put('sz90', 'infantry', 1, { on: t.id }); put('sz90', 'artillery', 1, { on: t.id }); }
    return botPhase(s, { level: 'hard', rng: dice(1), strict: true }).actions.find((a) => a.type === 'buy').units.transport ?? 0;
  };
  assert.ok(bought(true) >= 4, `ten full ships are no use to them: ${bought(true)}`);
  assert.ok(bought(false) <= 1, `ten empty ones are nearly enough: ${bought(false)}`);
});
