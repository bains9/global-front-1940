// Local test tool, used only on localhost through window.gf (game.js). It lets an outside player,
// such as a chatbot playing one side, take part: brief() writes a power's position as plain text,
// play() turns that player's written orders into real actions sent through the room.
//
// Orders format (one per line, ids as in the briefing):
//   BUY: 3 infantry, 2 tank                           (the UK, where it has two treasuries, writes BUY EUROPE: and
//                                                      BUY PACIFIC: instead, and each buys for its own half)
//   WAR: ussr                                         (declared at the start of combat move; the US in its turn 3
//                                                      may instead declare at the end of placement, before income)
//   COMBAT:
//   western-germany -> france: 3 infantry, 1 artillery, 1 tank
//   ATTACK: sz112, sz109                              (attack the lone submarines and transports there ...
//   IGNORE: sz110                                      ... or leave them alone; without a line, ships and planes sent to
//                                                      them attack, and a landing or ships already there leave them)
//   RETREAT: france -> western-germany when 3        (pull back once 3 or fewer attackers are left; from a landing, what
//                                                      came by sea fights on)
//   RAID: united-kingdom factory                      (a bombing raid's target: factory, airbase or navalbase; or the bombers
//   RAID: france factory 1 bomber, airbase 1 bomber 1 tactical      split among them. Fighters sent there in a line with
//                                                      bombers, or in one that says "escort", escort them:
//                                                      western-germany -> france: 2 fighter escort)
//   NONCOMBAT:
//   poland -> eastern-poland: 2 infantry             (land units moved into a friendly neutral bring it in as the phase ends)
//   PLACE:
//   germany: 3 infantry, 1 tank                       (which treasury bought a UK unit goes by where it is placed)
//   LOSSES OK                                         (planes with nowhere to land and units left to place are given up;
//                                                      without this line the turn stops there, to be put right)
import { zone, zoneName, isSeaZone, neighbors, zoneIds } from '../engine/map.js';
import { POWERS } from '../engine/powers.js';
import {
  getRules, atWar, allied, movesLeft, incomeFor, factoryOutput, powerName, attackers, canDeclareWar, landRelation, seaFights, battleBlock, kamikazesLeft,
  bonusStatus, chinaLimit, economies, economyOf, purse, placingRoom, ECONOMY_NAMES,
} from '../engine/index.js';

const unitList = (units) => {
  const by = {};
  for (const u of units) {
    const k = u.dmg ? `${u.type} (damaged)` : u.on && !u.type.match(/fighter|tactical/) ? `${u.type} (aboard)` : u.type;
    by[k] = (by[k] || 0) + 1;
  }
  return Object.entries(by).map(([t, n]) => `${n} ${t}`).join(', ');
};
const byOwner = (units) => {
  const m = new Map();
  for (const u of units) (m.get(u.owner) ?? m.set(u.owner, []).get(u.owner)).push(u);
  return [...m].map(([o, us]) => `${o}: ${unitList(us)}`).join('; ');
};
const label = (g, id) => {
  if (isSeaZone(id)) return `${id} (${zoneName(id)})`;
  const z = g.zones[id], info = zone(id);
  const own = z.owner ?? (z.neutral === 'dutch' ? 'dutch' : `neutral${z.neutral ? '-' + z.neutral : ''}`);
  const tags = [info.value ? `${info.value} PU` : '', info.capital ? 'capital' : '', info.vc ? 'victory city' : '',
    z.factory ? `${z.factory.size} factory` : ''].filter(Boolean).join(', ');
  return `${id} (${zoneName(id)}; ${own}${tags ? '; ' + tags : ''})`;
};

/** A plain-text briefing of `p`'s position: its units with neighbours, and every enemy within two steps. */
export function brief(g, p) {
  const R = getRules(g);
  const enemies = Object.keys(POWERS).filter((q) => atWar(g, p, q));
  const peace = Object.keys(POWERS).filter((q) => q !== p && !allied(p, q) && !atWar(g, p, q));
  const inc = incomeFor(g, p), split = !!economies(g, p)[0], goals = bonusStatus(g, p);
  const where = (e) => (split && e ? ` in ${ECONOMY_NAMES[e]}` : '');
  const out = [];
  out.push(`ROUND ${g.round} - ${powerName(p, g).toUpperCase()} - phase: ${g.phase}`);
  out.push(`Treasury ${inc.parts.map((x) => `${purse(g, p, x.economy).pus} PUs${where(x.economy)}`).join(' and ')}; income at end of turn ${inc.parts
    .map((x) => `${x.total}${where(x.economy)}${x.bonus ? ` (incl. ${x.bonus} objective bonus)` : ''}`).join(' and ')}.`);
  if (split) out.push('Each treasury buys only for its own half of the empire: write BUY EUROPE: and BUY PACIFIC: lines, not a plain BUY:.');
  if (inc.convoys.most) out.push(`Enemy ships in convoy zones (${inc.convoys.raids.map((r) => r.zone).join(', ')}) may take up to ${inc.convoys.most} PUs of it as you collect.`);
  out.push(`At war with: ${enemies.join(', ') || 'nobody'}. At peace with: ${peace.join(', ') || 'nobody'}.`);
  if (R.politics && peace.length) {
    // Who a WAR line could declare on, as at the start of this power's combat move (or now, in its placement).
    const view = g.phase === 'place' ? g : { ...g, phase: 'combat', turnInfo: { ...g.turnInfo, moves: [] } };
    const why = Object.fromEntries(peace.map((q) => [q, canDeclareWar(view, p, q)]));
    const open = peace.filter((q) => !why[q]);
    const shut = [...new Set(peace.map((q) => why[q]).filter(Boolean))].map((r) => `${peace.filter((q) => why[q] === r).join(', ')}: ${r}`);
    out.push(`May declare war on: ${open.join(', ') || 'nobody'}${g.phase === 'place' && open.length ? ' (now, before collecting income)' : ''}.${shut.length ? ` Not yet: ${shut.join(' ')}` : ''}`);
    if (!enemies.length) out.push('At war with no one: no combat moves, no entering neutrals, and no sharing allied territory, carriers or bases.');
  }
  if (goals.length) {
    out.push('', 'YOUR OBJECTIVES (paid with your income while met):',
      ...goals.map((b) => `- ${b.met ? 'met' : 'not met'}, ${b.pu} PUs${b.each && !b.met ? ' each' : ''}${where(b.economy)}: ${b.text}`));
  }
  const mine = zoneIds().filter((id) => g.zones[id].units.some((u) => u.owner === p));
  out.push('', 'YOUR UNITS (zone: units | neighbours):');
  for (const id of mine) out.push(`- ${label(g, id)}: ${unitList(g.zones[id].units.filter((u) => u.owner === p))} | ${neighbors(id).join(', ')}`);
  const shared = ['purchase', 'combat'].includes(g.phase) ? seaFights(g, p) : [];
  if (shared.length) {
    out.push('', 'ENEMY SHIPS BESIDE YOURS:', ...shared.map((f) => `- ${label(g, f.zone)}: ${byOwner(g.zones[f.zone].units.filter((u) => enemies.includes(u.owner)))} - ${f.forced
      ? (f.able ? 'yours attack them unless a COMBAT line moves them out' : 'nothing of yours there can attack: a COMBAT line must move it out if it can')
      : f.attack ? `attacked, unless you write IGNORE: ${f.zone}` : `left alone${f.able ? `, unless you write ATTACK: ${f.zone}` : ''}`}`));
  }
  const strikes = kamikazesLeft(g), marked = zoneIds().filter((id) => zone(id).kamikaze).join(', ');
  if (strikes && marked && p === 'japan') out.push('', `YOUR KAMIKAZE STRIKES: ${strikes} left, used automatically against enemy warships in ${marked}.`);
  else if (strikes && marked && enemies.includes('japan')) {
    out.push('', `JAPAN'S KAMIKAZE STRIKES: ${strikes} left. Before the battles they may hit your warships (each on a 1 or 2) in ${marked}, ${R.kamikazeOn === 'entry' ? 'if they sail in' : 'if you attack Japanese units there or land from there'}.`);
  }
  const facs = zoneIds().filter((id) => g.zones[id].owner === p && g.zones[id].factory);
  const facList = (e) => facs.filter((id) => !e || economyOf(g, p, id) === e).map((id) => `${id} ${factoryOutput(g, id)}`).join(', ') || 'none';
  out.push('', p === 'china'
    ? `CHINA HAS NO FACTORIES: it buys only ${R.chinaUnits.join(' and ')}, and places as many as it likes in any Chinese territory it holds: ${zoneIds().filter((id) => zone(id).china && g.zones[id]?.owner === 'china').join(', ') || 'none left'}.`
    : `YOUR FACTORIES (place up to): ${split ? economies(g, p).map((e) => `${ECONOMY_NAMES[e].replace('the ', '')}: ${facList(e)}`).join('; ') : facList(null)}`);
  if (p === 'china') out.push(chinaLimit(g));
  // everything within two steps of your units
  const near = new Set();
  for (const id of mine) for (const a of neighbors(id)) { near.add(a); for (const b of neighbors(a)) near.add(b); }
  const foes = [], friends = [], calm = [], joinable = [], neutrals = [], dutch = [];
  // powers we could go to war with: not allied, not already at war
  const isPeace = (o) => o && o !== p && o !== 'neutral' && !allied(p, o) && !enemies.includes(o);
  for (const id of near) {
    const us = g.zones[id].units;
    if (!isSeaZone(id) && !g.zones[id].owner && !zone(id).impassable) {
      const army = us.filter((u) => u.owner === 'neutral'), rel = landRelation(g, p, id);
      const line = (none) => `- ${label(g, id)}: ${army.length ? byOwner(army) : none}`;
      if (g.zones[id].neutral !== 'dutch') (rel === 'pro' ? joinable : neutrals).push(line('no army'));
      else if (rel !== 'enemy') dutch.push(line('empty'));
      else if (!us.some((u) => enemies.includes(u.owner))) foes.push(line('empty'));
    }
    const f = us.filter((u) => enemies.includes(u.owner));
    const a = us.filter((u) => u.owner !== p && allied(p, u.owner));
    const n = us.filter((u) => isPeace(u.owner));
    if (f.length || (!isSeaZone(id) && enemies.includes(g.zones[id].owner))) foes.push(`- ${label(g, id)}: ${f.length ? byOwner(f) : 'empty'}`);
    if (a.length) friends.push(`- ${id}: ${byOwner(a)}`);
    if (n.length || (!isSeaZone(id) && isPeace(g.zones[id].owner))) calm.push(`- ${label(g, id)}: ${n.length ? byOwner(n) : 'empty'}`);
  }
  out.push('', 'ENEMY TERRITORY AND UNITS WITHIN TWO STEPS:', ...(foes.length ? foes : ['- none']));
  if (calm.length) out.push('', 'POWERS YOU ARE AT PEACE WITH, WITHIN TWO STEPS (a WAR line opens fire):', ...calm);
  // Where neutrals are closed they're just walls: the briefing leaves them out.
  if (R.neutrals) {
    if (joinable.length) out.push('', 'FRIENDLY NEUTRALS WITHIN TWO STEPS (move land units in with a NONCOMBAT line: each joins you, army and all, as that phase ends):', ...joinable);
    if (neutrals.length) out.push('', 'OTHER NEUTRALS WITHIN TWO STEPS (a COMBAT line attacks; attacking a strict one turns the other strict neutrals to the other side):', ...neutrals);
  }
  if (dutch.length) {
    const what = allied(p, 'uk') ? (R.dutchGuardians?.includes(p) ? 'friendly: land units moved in with a NONCOMBAT line take control as that phase ends' : 'friendly, but only the UK and ANZAC take control of it')
      : 'closed until you are at war with both the UK and ANZAC';
    out.push('', `DUTCH LAND WITHIN TWO STEPS (${what}):`, ...dutch);
  }
  if (friends.length) out.push('', 'ALLIED UNITS NEARBY:', ...friends);
  out.push('', `Unit costs: ${Object.entries(R.units).map(([t, u]) => `${t} ${u.cost}`).join(', ')}.`);
  return out.join('\n');
}

/**
 * Apply written orders for the active power through the room. Returns a report line per order.
 * pace (ms) slows the moves and battle rolls down so someone watching can follow them.
 */
export async function play(gf, text, { pace = 0 } = {}) {
  const report = [];
  const wait = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : null);
  const g0 = () => gf.room.game;
  const p = gf.active;
  const act = async (a, what) => {
    try { await gf.room.act(a); report.push(`ok: ${what}`); return true; } catch (e) { report.push(`REFUSED: ${what} - ${e.message.replace(/^TAKEBACK:/, '')}`); return false; }
  };
  // The end of a phase that would lose planes or units: only when the orders accept that.
  const lossesOk = /^[\s*•-]*LOSSES OK\s*$/im.test(text);
  const endOf = async (what) => {
    try { await gf.room.act({ type: 'endPhase', confirm: lossesOk }); report.push(`ok: ${what}`); return true; } catch (e) {
      report.push(`STOPPED: ${what} - ${e.message.replace(/^(CRASH|UNPLACED|TAKEBACK):/, '')} Send orders that put it right, or the line LOSSES OK.`);
      return false;
    }
  };
  const parseUnits = (s) => Object.fromEntries(s.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = x.match(/^(\d+)\s+([a-z-]+?)s?$/i);
    return m ? [m[2].toLowerCase(), +m[1]] : [x, 0];
  }));
  const sections = { BUY: [], 'BUY EUROPE': [], 'BUY PACIFIC': [], WAR: [], COMBAT: [], ATTACK: [], IGNORE: [], RETREAT: [], RAID: [], NONCOMBAT: [], PLACE: [] };
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[\s*•-]+/, '').trim();
    if (!line) continue;
    const m = line.match(/^(BUY EUROPE|BUY PACIFIC|BUY|WAR|COMBAT|ATTACK|IGNORE|RETREAT|RAID|NONCOMBAT|NON-COMBAT|PLACE)(?: EUROPE| PACIFIC)?\s*:?\s*(.*)$/i);
    if (m) { cur = m[1].toUpperCase().replace('-', ''); if (m[2]) sections[cur].push(m[2]); continue; }
    if (cur && !/^LOSSES OK$/i.test(line)) sections[cur].push(line);
  }
  // Zones named under RAID: bombers sent there in combat move fly a bombing raid, not a land attack.
  const raidZones = new Set(sections.RAID.map((r) => r.match(/^([a-z0-9-]+)/i)?.[1]).filter(Boolean));
  const moveLine = async (line, combat = false) => {
    const m = line.match(/^([a-z0-9-]+)\s*->\s*([a-z0-9-]+)\s*:\s*(.+)$/i);
    if (!m) { report.push(`SKIPPED (format): ${line}`); return; }
    const [, from, to, list] = m;
    const want = parseUnits(list.replace(/\s*\bescort(s|ing)?\b/gi, '')), ids = [];
    // Fighters escort when they fly with bombers or the line says so; alone they attack the units there.
    const types = Object.keys(want), escort = types.some((t) => t === 'bomber' || t === 'tactical') || /\bescort/i.test(list);
    const raid = combat && raidZones.has(to) && types.every((t) => t === 'bomber' || t === 'tactical' || (t === 'fighter' && escort));
    for (const [type, n] of Object.entries(want)) {
      // Cargo on a transport has used its own move but can still be unloaded onto a beach.
      const canGo = (u) => movesLeft(g0(), u, from) > 0 || (u.on && isSeaZone(from) && getRules(g0()).units[u.type].kind === 'land');
      // Cargo: a transport lands everything in one place, so skip any that already unloaded somewhere else,
      // and take from transports already landing here, then from the emptiest, keeping full ones for later lines.
      const here = g0().zones[from]?.units || [];
      const ship = (u) => (u.on ? here.find((x) => x.id === u.on) : null);
      const load = (u) => (u.on ? here.filter((x) => x.on === u.on).length : 0);
      const pool = here.filter((u) => u.owner === p && u.type === type && canGo(u) && !(ship(u)?.unloadTo && ship(u).unloadTo !== to))
        .sort((a, b) => (ship(b)?.unloadTo === to) - (ship(a)?.unloadTo === to) || load(a) - load(b)
          || movesLeft(g0(), b, from) - movesLeft(g0(), a, from));
      if (pool.length < n) { report.push(`SHORT: only ${pool.length} ${type} can move from ${from}`); }
      ids.push(...pool.slice(0, n).map((u) => u.id));
    }
    if (ids.length) { await act({ type: 'move', units: ids, to, ...(raid ? { raid: true } : {}) }, raid ? `${line} (bombing raid)` : line); await wait(pace / 2); }
  };
  const held = []; // combat orders that belong in non-combat
  const g = g0();
  if (g.phase === 'purchase') {
    const split = !!economies(g, p)[0];
    if (split && sections.BUY.length) { // the UK's units are Europe's or the Pacific's (audit D85), and only the player can say which
      report.push(`STOPPED: still in purchase; ${powerName(p, g)} has two treasuries, so write BUY EUROPE: and BUY PACIFIC: instead of BUY:.`);
      return report;
    }
    for (const e of economies(g, p)) {
      const list = e ? sections[`BUY ${e.toUpperCase()}`] : [...sections.BUY, ...sections['BUY EUROPE'], ...sections['BUY PACIFIC']];
      const units = parseUnits(list.join(',')), n = Object.entries(units).reduce((a, [t, c]) => a + (getRules(g).units[t] ? c : 0), 0);
      const room = placingRoom(g, p, e), waiting = Object.values(purse(g, p, e).unplaced).reduce((a, c) => a + c, 0);
      if (list.length && n + waiting > room && getRules(g).unplaced !== 'keep' && !lossesOk) {
        report.push(`STOPPED: still in purchase; ${n + waiting} units to place, but the factories${e ? ` in ${ECONOMY_NAMES[e]}` : ''} can take only ${room} this turn. Send a smaller purchase, or the line LOSSES OK.`);
        return report;
      }
      if (list.length && !await act({ type: 'buy', units, ...(e ? { economy: e } : {}) }, `buy ${list.join(', ')}${e ? ` in ${ECONOMY_NAMES[e]}` : ''}`)) {
        report.push('STOPPED: still in purchase; send corrected orders.');
        return report;
      }
    }
    if (g0().phase === 'purchase') await act({ type: 'endPhase', confirm: true }, 'end purchase');
  }
  if (g0().phase === 'combat') {
    for (const w of sections.WAR) for (const q of w.split(',').map((x) => x.trim()).filter(Boolean)) {
      if (atWar(g0(), p, q)) continue;
      // The US in its turn 3 may declare only at the end of placement: the order waits for it.
      if (canDeclareWar(g0(), p, q) && !canDeclareWar({ ...g0(), phase: 'place' }, p, q)) {
        report.push(`HELD: war on ${q} - declared at the end of placement, before collecting income`);
        continue;
      }
      await act({ type: 'declareWar', target: q }, `war on ${q}`);
    }
    // Half an attack is not the attack that was ordered: if any combat order is refused or short, or the moves can't
    // stand together when the phase ends (audit D28-D36), take back the combat moves made here (the server's undo)
    // and stop before a battle, so the player can re-plan.
    const mark = report.length;
    let done = 0;
    for (const line of sections.COMBAT) {
      // Friendly neutrals and friendly Dutch land aren't attacked: land units move in during non-combat (audit D65, D87).
      const to = line.match(/->\s*([a-z0-9-]+)/i)?.[1], z = g0().zones[to];
      if (z && !isSeaZone(to) && !z.owner && ['pro', 'friendly'].includes(landRelation(g0(), p, to))) {
        held.push(line);
        report.push(`HELD: ${line} - ${zoneName(to)} is friendly, so this move is made in non-combat`);
        continue;
      }
      const n = report.length;
      await moveLine(line, true);
      if (report.slice(n).some((l) => l.startsWith('ok: '))) done++;
    }
    for (const order of ['ATTACK', 'IGNORE']) for (const zone of sections[order].join(',').split(',').map((x) => x.trim()).filter(Boolean)) {
      if (await act({ type: 'seaFight', zone, attack: order === 'ATTACK' }, `${order.toLowerCase()} the lone submarines and transports in ${zone}`)) done++;
    }
    const wrong = () => report.slice(mark).some((l) => /^(REFUSED|SHORT)/.test(l));
    if (!wrong()) await act({ type: 'endPhase' }, 'end combat move');
    if (wrong()) {
      for (let i = 0; i < done; i++) await act({ type: 'undo' }, 'take back a combat move');
      report.push('STOPPED: a combat order was refused or short, so no attack was made; the combat moves were taken back. Send corrected combat orders (plus the rest of the turn).');
      return report;
    }
  }
  if (g0().phase === 'battle') {
    const retreats = {};
    for (const r of sections.RETREAT) { const m = r.match(/^([a-z0-9-]+)\s*->\s*([a-z0-9-]+)\s+when\s+(\d+)/i); if (m) retreats[m[1]] = { to: m[2], at: +m[3] }; }
    const raids = {};
    for (const r of sections.RAID) {
      const m = r.match(/^([a-z0-9-]+)\s+(factory|airbase|navalbase)/i);
      if (!m) continue;
      // "france factory 1 bomber, airbase 1 bomber 1 tactical": each group goes for the facility named before it
      const targets = {};
      let at = null;
      for (const [, facility, n, type] of r.slice(m[1].length).toLowerCase().matchAll(/(factory|airbase|navalbase)|(\d+)\s+(bomber|tactical)s?/g)) {
        if (facility) at = targets[facility] ??= {}; else if (at) at[type] = +n;
      }
      raids[m[1]] = Object.values(targets).some((t) => Object.keys(t).length) ? { targets } : { target: m[2] };
    }
    for (let guard = 0; guard < 200; guard++) {
      const open = Object.entries(g0().battles).filter(([, b]) => b.status !== 'done');
      if (!open.length) break;
      // the first battle the rules allow now: raids, then landings with their sea battles, then the rest (audit D47)
      const [id, b] = open.find(([, x]) => !battleBlock(g0(), x)) ?? open[0];
      const before = JSON.stringify(b);
      if (b.pending) await act({ type: 'battle', id, step: 'casualties', ids: 'auto' }, `casualties in ${b.zone}`);
      else if (b.kind === 'raid') {
        // bombers lost in the air battle leave a split that no longer fits: the rest all go for its first target
        if (!await act({ type: 'battle', id, step: 'fire', ...raids[b.zone] }, `raid ${b.zone}`)) await act({ type: 'battle', id, step: 'fire', target: Object.keys(raids[b.zone]?.targets ?? {})[0] }, `raid ${b.zone}, all at one target`);
      } else {
        const left = attackers(g0(), b).length;
        const r = retreats[b.zone];
        if (r && b.status === 'decide' && left <= r.at) {
          // once only: refused, or out of a landing whose seaborne units fight on, the battle goes on
          delete retreats[b.zone];
          await act({ type: 'battle', id, step: 'retreat', to: r.to }, `retreat from ${b.zone} to ${r.to}`);
          if (g0().battles[id].status !== 'done') continue;
        } else await act({ type: 'battle', id, step: 'fire' }, `fire in ${b.zone}`);
      }
      if (JSON.stringify(g0().battles[id]) === before) { report.push(`STUCK on battle ${id}`); break; }
      await wait(g0().battles[id].status === 'done' ? pace * 1.6 : pace); // linger on a result
    }
    for (const [id, b] of Object.entries(g0().battles)) report.push(`battle ${b.zone}: ${b.result ?? b.status}`);
    await act({ type: 'endPhase', confirm: true }, 'end battles');
  }
  if (g0().phase === 'noncombat') {
    for (const line of [...held, ...sections.NONCOMBAT]) await moveLine(line);
    if (!await endOf('end non-combat move')) return report;
  }
  if (g0().phase === 'place') {
    for (const line of sections.PLACE) {
      const m = line.match(/^([a-z0-9-]+)\s*:\s*(.+)$/i);
      if (!m) { report.push(`SKIPPED (format): ${line}`); continue; }
      for (const [type, n] of Object.entries(parseUnits(m[2]))) for (let i = 0; i < n; i++) await act({ type: 'place', unit: type, zone: m[1] }, `place ${type} in ${m[1]}`);
    }
    // The US in its turn 3 may declare war here, before collecting income: WAR targets still open now are declared.
    for (const w of sections.WAR) for (const q of w.split(',').map((x) => x.trim()).filter(Boolean)) {
      if (!atWar(g0(), p, q) && !canDeclareWar(g0(), p, q)) await act({ type: 'declareWar', target: q }, `war on ${q} (before collecting income)`);
    }
    if (!await endOf('end turn')) return report;
  }
  report.push(`now: ${gf.active} ${g0().phase}`);
  // a compact summary: drop the ok lines for repeated fire steps
  return report.filter((l, i, a) => !(l.startsWith('ok: fire') && a[i + 1]?.startsWith('ok: fire')));
}
