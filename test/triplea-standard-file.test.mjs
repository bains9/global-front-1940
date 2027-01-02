// Our Standard's rules file for the TripleA engine (web-host/rules/standard.mjs in the TripleA copy makes it), held
// against our own Standard: units, start, land, cities, canals and every national objective. Runs only when TRIPLEA_HOME
// (the TripleA copy) is set. What the engine makes of the file is tested in the copy itself (StandardFileTest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SETUP } from '../public/engine/board.js';
import { newGame, getRules } from '../public/engine/index.js';
import { addUnit, setWar, economyOf } from '../public/engine/state.js';
import { BONUSES } from '../public/engine/bonuses.js';
import { ORDER, sideOf } from '../public/engine/powers.js';
import { FACILITIES } from '../public/engine/units.js';
import { zone, zoneIds, landIds, seaIds, canals, isSeaZone } from '../public/engine/map.js';
import { POWER, UNIT, BASE } from '../public/play/translate.mjs';
import { bonusName } from '../public/play/logic.mjs';

const HOME = process.env.TRIPLEA_HOME;
const skip = HOME ? false : 'set TRIPLEA_HOME (the TripleA copy) to run this one';
const names = JSON.parse(fs.readFileSync(new URL('../public/play/names.json', import.meta.url), 'utf8'));
const FILE = HOME && path.join(HOME, 'game-app', 'web-host', 'src', 'main', 'resources', 'rules', 'global_1940_standard.xml');

/** The file as plain lists: { xml, attachments: [{ name, to, kind, options: [{ name, value, count }] }], of(name) }. */
let read;
function file() {
  if (read) return read;
  const xml = fs.readFileSync(FILE, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const at = (tag, k) => new RegExp(` ${k}="([^"]*)"`).exec(tag)?.[1] ?? null;
  const attachments = [...xml.matchAll(/<attachment ([^>]*)>([\s\S]*?)<\/attachment>/g)].map(([, head, body]) => ({
    name: at(` ${head}`, 'name'), to: at(` ${head}`, 'attachTo'), kind: /(\w+)"/.exec(head.slice(head.indexOf('javaClass=') + 11).replace(/^[\w.]*\./, ''))[1],
    options: [...body.matchAll(/<option ([^>]*)\/>/g)].map(([, o]) => ({ name: at(` ${o}`, 'name'), value: at(` ${o}`, 'value'), count: at(` ${o}`, 'count') })),
  }));
  const tags = (tag) => [...xml.matchAll(new RegExp(`<${tag} ([^>]*?)/?>`, 'g'))].map(([, h]) => (k) => at(` ${h}`, k));
  read = { xml, attachments, tags, of: (name) => attachments.filter((a) => a.name === name) };
  return read;
}
const value = (a, name) => a.options.find((o) => o.name === name)?.value ?? null;
const split = (v) => (v ? v.split(':') : []);
const zoneOf = (name) => { const id = names[name]; assert.ok(id, `no zone of ours for ${name}`); return id; };
const sorted = (list) => [...new Set(list)].sort();
/** Is a zone of ours on the file's board at all? */
const onBoard = () => { const here = new Set(file().tags('territory').map((t) => zoneOf(t('name')))); return (id) => here.has(id); };
const standard = () => newGame({ rules: 'standard', setup: SETUP });

test('the file is ours by name, and says nothing of the games it came from', { skip }, () => {
  const { xml } = file();
  assert.equal(/<info name="([^"]*)"/.exec(xml)[1], 'Global Front 1940 Standard');
  const seen = xml.replace(/<triplea [^>]*>/g, '').replace(/javaClass="[^"]*"/g, '');
  assert.doesNotMatch(seen, /triplea|axis\s*(?:&amp;|&|and)\s*allies|balanced/i);
});

test('nothing that only the Balanced rules have is left in it', { skip }, () => {
  const { xml, attachments } = file();
  for (const word of ['marine', 'Vichy', 'Free_French', 'Guerilla', 'DestroyPUs', 'Army_Disband', 'Pirates', 'Balkans', 'Great_Patriotic', 'Beach_Head', 'Convoy_Lanes', 'No_Enemy_Submarines', 'Forward_Bases', 'Supply_Lines', 'isCombatTransport']) {
    assert.equal(new RegExp(`.*(?<!sub)${word}.*`, 'i').exec(xml)?.[0] ?? null, null);
  }
  // and nothing it says hangs in the air: every condition asked for is there, every condition there is asked for
  const have = new Set(attachments.map((a) => a.name));
  const asked = new Set(attachments.flatMap((a) => a.options.flatMap((o) => (
    ['conditions', 'trigger'].includes(o.name) ? split(o.value) : o.name === 'activateTrigger' ? [split(o.value)[0]] : o.name === 'playerAttachmentName' ? [o.count] : []))));
  assert.deepEqual([...asked].filter((n) => !have.has(n)), []);
  assert.deepEqual([...have].filter((n) => n.startsWith('conditionAttachment') && !asked.has(n)), []);
});

test('its units are our Standard\'s, with the same price, attack, defence, move and hits', { skip }, () => {
  const { xml, tags, of } = file(), R = getRules(standard());
  const all = tags('unit').map((t) => t('name'));
  assert.deepEqual(sorted(all.filter((n) => !BASE[n]).map((n) => UNIT[n] ?? n)), sorted(Object.keys(R.units)));
  const price = {};
  for (const [, body] of xml.matchAll(/<productionRule [^>]*>([\s\S]*?)<\/productionRule>/g)) {
    const unit = /resourceOrUnit="(\w+)"/.exec(body)[1], cost = +/<cost [^>]*quantity="(\d+)"/.exec(body)[1];
    price[unit] ??= cost; // the first rule for a unit is its price; the second, cheaper one is the shipyards' (research, which is off)
  }
  const bought = sorted([.../<productionFrontier name="production">([\s\S]*?)<\/productionFrontier>/.exec(xml)[1].matchAll(/name="buy(\w+)"/g)].map((m) => m[1].toLowerCase()));
  assert.equal(bought.length, all.length, `everything can be bought, and nothing else: ${bought}`);
  const differ = [];
  for (const a of of('unitAttachment')) {
    const ours = R.units[UNIT[a.to]];
    if (!ours) continue;
    const theirs = { cost: price[a.to], att: +(value(a, 'attack') ?? 0), def: +(value(a, 'defense') ?? 0), move: +value(a, 'movement'), hits: +(value(a, 'hitPoints') ?? 1) };
    const want = { cost: ours.cost, att: ours.att, def: ours.def, move: ours.move, hits: ours.hits ?? 1 };
    if (JSON.stringify(theirs) !== JSON.stringify(want)) differ.push(`${a.to}: ${JSON.stringify(theirs)}, ours ${JSON.stringify(want)}`);
    // the air battle before a raid: everyone hits on a 1 (audit D49)
    for (const k of ['airAttack', 'airDefense']) if (+(value(a, k) ?? 0) > 1) differ.push(`${a.to}: ${k} ${value(a, k)}, ours 1`);
  }
  assert.deepEqual(differ, []);
  assert.deepEqual({ minor: price.factory_minor, major: price.factory_major, upgrade: price.factory_upgrade, airbase: price.airfield, navalbase: price.harbour },
    Object.fromEntries(['minor', 'major', 'upgrade', 'airbase', 'navalbase'].map((k) => [k, FACILITIES[k].cost])));
  for (const [theirs, ours] of [['factory_minor', 'minor'], ['factory_major', 'major'], ['airfield', 'airbase'], ['harbour', 'navalbase']]) {
    assert.equal(+value(of('unitAttachment').find((a) => a.to === theirs), 'maxDamage'), FACILITIES[ours].maxDmg, theirs);
  }
});

test('the start is our Standard\'s: every owner, unit, factory, base and treasury', { skip }, () => {
  const { tags } = file(), ours = standard(), differ = [];
  const units = {}, bases = {}, owner = {};
  for (const t of tags('unitPlacement')) {
    const id = zoneOf(t('territory')), type = t('unitType'), who = POWER[t('owner')] ?? 'neutral', n = +t('quantity');
    if (BASE[type]) (bases[id] ??= []).push(BASE[type]);
    else (units[id] ??= {})[`${who} ${UNIT[type]}`] = (units[id][`${who} ${UNIT[type]}`] ?? 0) + n;
  }
  for (const t of tags('territoryOwner')) owner[zoneOf(t('territory'))] = t('owner');
  const LEAN = { Neutral_Axis: 'axis', Neutral_Allies: 'allies', Neutral_True: 'strict', Mongolians: 'strict' };
  for (const id of zoneIds().filter(onBoard())) {
    const z = ours.zones[id], want = {};
    for (const u of z.units) want[`${u.owner} ${u.type}`] = (want[`${u.owner} ${u.type}`] ?? 0) + 1;
    const a = JSON.stringify(Object.entries(units[id] ?? {}).sort()), b = JSON.stringify(Object.entries(want).sort());
    if (a !== b) differ.push(`${id}: ${a}, ours ${b}`);
    if (isSeaZone(id) || zone(id).impassable) continue;
    const whose = POWER[owner[id]] ?? LEAN[owner[id]] ?? owner[id] ?? null, mine = z.owner ?? (zone(id).dutch ? 'Dutch' : z.neutral);
    if (whose !== mine) differ.push(`${id}: held by ${whose}, ours ${mine}`);
    const have = sorted(bases[id] ?? []), hold = sorted([z.factory?.size, z.airbase && 'air', z.navalbase && 'naval'].filter(Boolean));
    if (`${have}` !== `${hold}`) differ.push(`${id}: ${have}, ours ${hold}`);
  }
  assert.deepEqual(differ, []);
  const pus = Object.fromEntries(tags('resourceGiven').filter((t) => t('resource') === 'PUs').map((t) => [t('player'), +t('quantity')]));
  const want = Object.fromEntries(Object.entries(POWER).map(([t, p]) => [t, t === 'UK_Pacific' ? ours.powers.uk.pacific.pus : ours.powers[p].pus]));
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, pus[k]])), want);
});

test('what land is worth, capitals, convoy and kamikaze zones, canals and the UK\'s two purses are our Standard\'s', { skip }, () => {
  const { of, tags } = file(), differ = [], ours = standard(), marks = { convoy: [], kamikaze: [] };
  const owner = Object.fromEntries(tags('territoryOwner').map((t) => [zoneOf(t('territory')), t('owner')]));
  for (const a of of('territoryAttachment')) {
    const id = zoneOf(a.to), z = zone(id);
    if (isSeaZone(id)) {
      if (a.options.some((o) => o.name === 'convoyRoute' && o.value === 'true') || a.options.some((o) => o.name === 'blockadeZone' && o.value === 'true')) marks.convoy.push(id);
      if (value(a, 'kamikazeZone') === 'true') marks.kamikaze.push(id);
      continue;
    }
    if (z.impassable) continue;
    if (+(value(a, 'production') ?? 0) !== z.value) differ.push(`${id}: worth ${value(a, 'production')}, ours ${z.value}`);
    const capital = value(a, 'capital');
    if (capital && POWER[capital] !== 'uk' && POWER[capital] !== z.capital) differ.push(`${id}: capital of ${capital}, ours ${z.capital}`);
    // land the UK takes goes to the purse it belongs to (audit D85)
    const purse = owner[id] === 'UK_Pacific' || (owner[id] !== 'British' && split(value(a, 'whenCapturedByGoesTo')).join() === 'British,UK_Pacific') ? 'pacific' : 'europe';
    if (purse !== economyOf(ours, 'uk', id)) differ.push(`${id}: the UK's ${purse} purse, ours ${economyOf(ours, 'uk', id)}`);
  }
  assert.deepEqual(differ, []);
  assert.deepEqual(sorted(marks.convoy), sorted(seaIds().filter((id) => zone(id).convoy)));
  const opened = of('triggerAttachment_Japanese_Recruit_Kamikaze_Pilots_alpha').flatMap((a) => split(value(a, 'territories')).map(zoneOf));
  assert.deepEqual(sorted([...marks.kamikaze, ...opened]), sorted(seaIds().filter((id) => zone(id).kamikaze)));
  const canal = {};
  for (const a of file().attachments.filter((x) => x.kind === 'CanalAttachment')) {
    const c = canal[value(a, 'canalName')] ??= { seas: [], control: sorted(split(value(a, 'landTerritories')).map(zoneOf)), subsPass: split(value(a, 'excludedUnits')).includes('submarine') };
    c.seas = sorted([...c.seas, zoneOf(a.to)]);
  }
  assert.deepEqual(canal, Object.fromEntries(canals().map((c) => [c.name, { seas: sorted(c.seas), control: sorted(c.control), subsPass: !!c.subsPass }])));
});

test('the victory cities and what each side needs are our Standard\'s', { skip }, () => {
  const { of } = file(), R = getRules(standard());
  const held = (name) => { const o = of(name)[0].options.find((x) => x.name === 'alliedOwnershipTerritories'); return { zones: sorted(split(o.value).map(zoneOf)), count: +o.count }; };
  const cities = (half) => sorted(landIds().filter((id) => zone(id).vc && zone(id).theatre === half));
  assert.deepEqual(held('conditionAttachmentAxisVictory1'), { zones: cities('europe'), count: R.vcTheatres.europe });
  assert.deepEqual(held('conditionAttachmentAxisVictory2'), { zones: cities('pacific'), count: R.vcTheatres.pacific });
  const capitals = (side) => sorted(landIds().filter((id) => zone(id).capital && sideOf(zone(id).capital) === side));
  assert.deepEqual(held('conditionAttachmentAxisVictory3'), { zones: capitals('axis'), count: 1 });
  assert.deepEqual(held('conditionAttachmentAlliedVictory2'), { zones: capitals('axis'), count: 3 });
});

test('the options a host may switch can be switched, and research starts off', { skip }, () => {
  const { tags } = file(), props = Object.fromEntries(tags('property').map((t) => [t('name'), { value: t('value'), editable: t('editable') }]));
  assert.deepEqual(props['National Objectives'], { value: 'true', editable: 'true' });
  assert.deepEqual(props['Scramble Rules In Effect'], { value: 'true', editable: 'true' });
  assert.deepEqual(props['Tech Development'], { value: 'false', editable: 'true' });
});

// ---------- national objectives ----------
// Each as { pu, each, once, need, places, side, war, peace }: how many of `places` it needs (or pays for each of them),
// which of them an ally may hold instead (`side`), which enemies it must be at war with (any one, or all: "a+b"), and
// whom it must be at peace with. Ours are found by trying our own rule on made-up states; the file's are read from it.

/** All land held by `holder`, a land unit of p's on every one of them, p at war with `foes` only. */
function state(p, holder, foes) {
  const s = standard();
  for (const id of zoneIds()) s.zones[id].units = [];
  for (const id of landIds()) { s.zones[id].owner = holder; s.zones[id].neutral = null; addUnit(s, id, 'infantry', p); }
  s.war = [];
  for (const q of foes) setWar(s, p, q);
  return s;
}
function oursOf(p) {
  const lands = landIds().filter(onBoard()); // the file has no Yukon and no Sahara
  const enemies = ORDER.filter((q) => sideOf(q) !== sideOf(p)), friend = ORDER.find((q) => q !== p && sideOf(q) === sideOf(p));
  return BONUSES.standard[p].map((b) => {
    const met = (s) => Number(b.test(s)), whole = met(state(p, p, enemies)) > 0, foes = whole ? enemies : [];
    assert.ok(met(state(p, p, foes)), `never met: ${b.text}`);
    const lose = (s, id) => { const z = s.zones[id], was = [z.owner, z.units]; z.owner = enemies[0]; z.units = []; return () => { [z.owner, z.units] = was; }; };
    const least = (ids) => { const s = state(p, p, foes); return ids.filter((id) => { const back = lose(s, id); if (met(s)) return false; back(); return true; }); };
    const s = state(p, p, foes), full = met(s);
    const some = b.each ? lands.filter((id) => { const back = lose(s, id), n = met(s); back(); return n < full; }) : least(lands);
    const places = b.each ? some : [...some, ...least([...lands].reverse())];
    const side = places.filter((id) => { const t = state(p, p, foes); t.zones[id].owner = friend; return met(t) === full; });
    const single = enemies.filter((q) => met(state(p, p, [q])));
    const peace = whole ? [] : enemies.filter((q) => !met(state(p, p, [q])));
    const always = whole && met(state(p, p, [])) > 0;
    const all = single.length || !whole ? null : enemies.filter((q) => !met(state(p, p, enemies.filter((e) => e !== q))));
    return { pu: b.pu, each: !!b.each, once: !!b.once, need: b.each ? null : some.length, places: sorted(places), side: sorted(side),
      war: !whole || always ? '' : all ? all.join('+') : sorted(single).join(), peace: peace.join(), economy: b.economy ?? null };
  });
}
function theirsOf(player) {
  const { attachments, of, tags } = file();
  const original = (who) => tags('territoryOwner').filter((t) => t('owner') === who).map((t) => t('territory'));
  const tree = (a) => [a, ...a.options.filter((o) => ['conditions', 'trigger'].includes(o.name)).flatMap((o) => split(o.value)).flatMap((n) => of(n).flatMap(tree))];
  const pays = (a) => (a.kind === 'RulesAttachment' ? value(a, 'objectiveValue') : value(a, 'resource') === 'PUs' && value(a, 'resourceCount'));
  return attachments.filter((a) => a.to === player && pays(a)).map((a) => {
    const one = { name: a.name, pu: +pays(a), each: false, once: value(a, 'uses') === '1', need: 0, places: [], side: [], war: '', peace: '', economy: player === 'UK_Pacific' ? 'pacific' : player === 'British' ? 'europe' : null };
    for (const c of tree(a)) {
      for (const o of c.options) {
        const m = /^(allied|direct)(Ownership|Presence)Territories$/.exec(o.name);
        if (m) {
          const zones = (o.value === 'original' ? original(c.to) : split(o.value)).map(zoneOf), fresh = zones.filter((z) => !one.places.includes(z));
          one.places.push(...fresh);
          if (o.count === 'each') one.each = true;
          // an inverted "none of these" needs every one of them; so does a list with no number
          else one.need += fresh.length && (value(c, 'invert') === 'true' || !o.count ? fresh.length : Math.min(fresh.length, +o.count));
          if (m[1] === 'allied' || m[2] === 'Presence' || value(c, 'players')) one.side.push(...zones);
        }
        if (o.name === 'atWarPlayers') {
          const who = sorted(split(o.value).map((t) => POWER[t]));
          if (o.count === '0') one.peace = who.join(); else one.war = +o.count > 1 ? ORDER.filter((q) => who.includes(q)).join('+') : who.join();
        }
        if (o.name === 'relationship' && /:anyWar$/.test(o.value)) one.war = POWER[split(o.value)[1]];
      }
    }
    return { ...one, need: one.each ? null : one.need, places: sorted(one.places), side: sorted(one.side) };
  });
}
const byKey = (list) => list.map(({ name, ...o }) => JSON.stringify(o)).sort();

for (const p of ORDER) {
  test(`${p}'s national objectives are our Standard's: amounts, places, who must hold them, and the wars they need`, { skip }, () => {
    const players = Object.keys(POWER).filter((t) => POWER[t] === p);
    let ours = oursOf(p);
    // Italy is at war from the first turn to the last, so the file need not ask it
    if (p === 'italy') ours = ours.map((o) => ({ ...o, war: '' }));
    assert.deepEqual(byKey(players.flatMap(theirsOf)), byKey(ours));
  });
}

test('each bonus the file pays is told on the page in the words our Standard has for that very one', { skip }, () => {
  let told = 0;
  for (const p of ORDER) {
    const ours = oursOf(p).map((o) => (p === 'italy' ? { ...o, war: '' } : o));
    for (const player of Object.keys(POWER).filter((t) => POWER[t] === p)) {
      for (const one of theirsOf(player)) {
        const at = BONUSES.standard[p].findIndex((b) => b.text === bonusName(one.name, true));
        assert.ok(at >= 0, `${one.name} has no words of ours`);
        const { name, ...rest } = one;
        assert.deepEqual(rest, ours[at], name);
        told++;
      }
    }
  }
  assert.equal(told, 27);
});
