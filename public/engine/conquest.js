// Taking territory: capture, liberation, capitals, neutrals.
import { sideOf, SIDES } from './powers.js';
import { getRules } from './rules.js';
import { landIds, zoneName, zone } from './map.js';
import { activePower, addUnit, allied, log, noteLoss, powerName, capitalHeld, capitalFor, economyOf, purse, originalOwner, landRelation, unitList, countTypes } from './state.js';
import { noteCapture, politicsRecord, mongoliaLeaning } from './politics.js';

/** Land zone zid passes to `owner`. The turn's record keeps it (report.js). */
function passTo(s, zid, owner) {
  const z = s.zones[zid], from = z.owner ?? null;
  if (from !== owner) (s.turnInfo.took ??= []).push({ zone: zid, from, to: owner });
  z.owner = owner;
}

/** Power p takes land zone zid (after a won battle or a blitz). */
export function capture(s, zid, p) {
  const z = s.zones[zid];
  const prev = z.owner;
  const orig = originalOwner(s, zid);
  let owner = p;
  // Liberation: territory that belonged to an ally goes back to it, if that ally still holds its capital,
  // or if this is that capital itself. A former neutral has no original owner, so it is never liberated (D62). For the
  // UK it is the capital of the economy the territory belongs to that counts, London or Calcutta (D85).
  if (orig && orig !== p && orig !== prev && allied(p, orig)
      && (capitalHeld(s, orig, economyOf(s, orig, zid)) || capitalFor(s, orig, zid) !== undefined)) owner = orig;
  const fromEnemy = !!prev && sideOf(prev) !== sideOf(p);

  const seat = fromEnemy ? capitalFor(s, prev, zid) : undefined;
  if (seat !== undefined) {
    const from = purse(s, prev, seat), loot = from.pus;
    purse(s, p, economyOf(s, p, zid)).pus += loot; // Berlin's and Rome's to London, Tokyo's to Calcutta
    from.pus = 0;
    log(s, `${powerName(p, s)} captures ${powerName(prev, s)}'s ${seat ? 'regional ' : ''}capital ${zone(zid).vc && seat ? zone(zid).vc : zoneName(zid)} and seizes ${loot} PUs.`);
  }
  passTo(s, zid, owner);
  z.neutral = null;
  const R = getRules(s);
  const notes = [];
  // A major factory taken from the enemy drops to a minor one at once, keeping damage only up to a minor's
  // limit; liberation doesn't restore it (audit D60).
  if (fromEnemy && z.factory?.size === 'major' && R.facilities.minor) {
    const m = R.facilities.minor;
    z.factory = { ...z.factory, size: 'minor', dmg: Math.min(z.factory.dmg || 0, Math.max(m.maxDmg ?? 0, ...Object.values(m.maxDmgBy ?? {}))) };
    notes.push(`The major factory in ${zoneName(zid)} becomes a minor factory.`);
  }
  // A factory on Chinese soil is removed when China retakes the territory, or an ally liberates it (audit D61).
  if (fromEnemy && z.factory && zone(zid)?.china && (p === 'china' || owner !== p)) {
    z.factory = null;
    notes.push(`The factory in ${zoneName(zid)} is removed: China doesn't use factories.`);
  }
  // Enemy AA guns left behind change hands where the ruleset says so; other enemy units and garrisons are lost.
  if (R.captureAA) {
    for (const u of z.units) {
      if (u.type !== 'aa' || u.owner === 'neutral' || allied(owner, u.owner)) continue;
      noteLoss(s, u);
      u.owner = R.aaToNewOwner ? owner : p; // LHTR: a liberated territory's gun goes home with it
      if (R.capturedAAWaits) u.captured = true;
    }
  }
  // Fighters that met a bombing raid here are in the air: they land elsewhere when all combat is over (audit D49).
  const stays = (u) => u.owner !== 'neutral' && (allied(owner, u.owner) || u.intercept);
  for (const u of z.units) if (!stays(u)) noteLoss(s, u);
  z.units = z.units.filter(stays);
  if (!s.turnInfo.conquered.includes(zid)) s.turnInfo.conquered.push(zid);
  for (const n of notes) log(s, n);
  log(s, owner === p
    ? `${powerName(p, s)} takes ${zoneName(zid)}.`
    : `${powerName(p, s)} liberates ${zoneName(zid)} for ${powerName(owner, s)}.`);
  // Bloodbath: once the Allies take one of five islands, Japan may use its kamikaze strikes (audit D48).
  if (R.kamikazeLocked && fromEnemy && sideOf(p) === 'allies' && zone(zid)?.kamikazeIsle) s.kamikazeOpen = true;
  // An Axis capture of London or of North America lets the US (and for London, the Soviet Union) declare war (D20, D21).
  if (fromEnemy) noteCapture(s, zid, owner);

  // A liberated capital brings back its owner's other territories held by allies, whoever freed it; a regional capital
  // brings back those of its own economy (D85).
  const freed = fromEnemy ? capitalFor(s, owner, zid) : undefined;
  if (freed !== undefined) {
    for (const id of landIds()) {
      const t = s.zones[id];
      if (originalOwner(s, id) === owner && t.owner && t.owner !== owner && allied(t.owner, owner) && economyOf(s, owner, id) === freed) passTo(s, id, owner);
    }
    if (owner === 'france' && R.frenchBonus && !s.frenchBonus) rally(s, zid);
  }
}

/**
 * Paris is free for the first time: France gets R.frenchBonus PUs' worth of its own units there at once, free (audit D86).
 * It isn't France's turn, so the rule chooses for it (docs/spec.md): infantry, the most defence for the money. They have
 * no moves this turn.
 */
function rally(s, zid) {
  const R = getRules(s), { name, cost, move } = R.units.infantry, n = Math.floor(R.frenchBonus / cost);
  s.frenchBonus = true;
  for (let i = 0; i < n; i++) addUnit(s, zid, 'infantry', 'france', { mx: move, spent: move });
  log(s, `${zoneName(zid)} is free: France raises ${n} ${name} there.`);
}

/** Can unit u take territory under this ruleset? */
export function canCapture(s, u) {
  const R = getRules(s);
  return R.capturers ? R.capturers.includes(u.type) : R.units[u.type]?.kind === 'land';
}

// ---------- neutrals ----------

/**
 * Power p attacks neutral territory zid: its units move in, or set out to land there. A strict neutral joins the other
 * side at once, and so do all the other strict neutrals, whether or not the attack succeeds. No one owns it until it is
 * taken: if it beats the attack off, the other side may move in as into any friendly neutral, and gets what is left of
 * its army (audit D64). A neutral that already leans the other way stays as it is, and attacking one starts no war (D27).
 * Mongolia never turns to the Axis unless the Soviet Union attacks it (D66): otherwise it stays strict.
 */
export function attackNeutral(s, zid, p) {
  if (s.zones[zid].neutral !== 'strict') return;
  const other = otherSide(sideOf(p));
  const mongoliaStays = getRules(s).mongoliaPact && other === 'axis' && !(p === 'ussr' && zone(zid).mongolia);
  const strict = landIds().filter((id) => !s.zones[id].owner && s.zones[id].neutral === 'strict');
  const turned = strict.filter((id) => !(mongoliaStays && zone(id).mongolia));
  if (!turned.length) return;
  for (const id of turned) s.zones[id].neutral = other;
  log(s, `${powerName(p, s)} invades neutral ${zoneName(zid)}; the other strict neutrals now lean to the ${other === 'axis' ? 'Axis' : 'Allies'}${
    turned.length < strict.length ? ', except Mongolia' : ''}.`);
}

/** Neutral territory zid becomes power p's without a fight, army and all. It has no original owner (D62). Returns the army. */
export function joinPower(s, zid, p) {
  const z = s.zones[zid];
  const army = z.units.filter((u) => u.owner === 'neutral');
  for (const u of army) u.owner = p;
  passTo(s, zid, p);
  z.neutral = null;
  return army;
}

/**
 * The territories power p has moved land units into that become its own when non-combat ends: friendly neutrals (D65),
 * and for the UK and ANZAC, Dutch land no one holds (D87).
 */
export function joining(s, p) {
  const guardian = !!getRules(s).dutchGuardians?.includes(p);
  const open = (id) => (s.zones[id].neutral === 'dutch' ? guardian : landRelation(s, p, id) === 'pro');
  return landIds().filter((id) => !s.zones[id].owner && open(id) && s.zones[id].units.some((u) => u.owner === p && canCapture(s, u)));
}

/** The end of p's non-combat move: the territories it is joining become its own. */
export function settleJoins(s, p) {
  const R = getRules(s);
  for (const id of joining(s, p)) {
    if (s.zones[id].neutral === 'dutch') {
      joinPower(s, id, p);
      log(s, `${powerName(p, s)} takes control of ${zoneName(id)}.`);
      continue;
    }
    const list = unitList(s, countTypes(joinPower(s, id, p)));
    log(s, `${zoneName(id)} joins ${powerName(p, s)}${list ? `, with its army: ${list}` : ''}.`);
  }
}

/**
 * The end of Japan's combat: if it attacked Soviet land beside Mongolia this turn, every Mongolian territory that is
 * still strict or leans to the Allies joins the Soviet Union, army and all, whatever stood between the two powers before
 * (audit D66). Called as every power's combat ends; only Japan's attack sets it off.
 */
export function settleMongolia(s) {
  const zid = s.turnInfo.pactAttack;
  if (!zid || politicsRecord(s).sovietAttack) return;
  const lands = mongoliaLeaning(s, 'strict', 'allies');
  if (!lands.length) return;
  const army = lands.flatMap((id) => joinPower(s, id, 'ussr')).length;
  log(s, `${powerName(activePower(s), s)} attacked ${zoneName(zid)}, so by its pact Mongolia joins the Soviet Union${army ? `, with its army: ${army} Infantry` : ''}.`);
}

export const otherSide = (side) => (side === 'axis' ? 'allies' : 'axis');
export const sidePowers = (side) => SIDES[side];
