// Builds the board from Natural Earth country outlines (world-atlas, public domain).
//   npm run map  →  public/engine/data/adjacency.js + public/data/geometry.json
// Reads public/engine/data/territories.js (hand-authored). See docs/plan.md, Task 1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as topojson from 'topojson-client';
import pc from 'polygon-clipping';
import { Delaunay } from 'd3-delaunay';
import polylabel from 'polylabel';
import { LANDS, SEAS, CANALS, EXTRA_ADJ, REMOVE_ADJ } from '../public/engine/data/territories.js';
import { POWERS } from '../public/engine/powers.js';
import { BURMA_ROAD } from '../public/engine/bonuses.js';
import { BORDERS } from './borders.mjs';
import { RINGS, ICE_FIELDS, SEA_LINKS, COASTS } from './seas.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

// ------------------------------------------------------------------ projection
export const W = 4000;
const LON0 = -169;
const LAT_MIN = -58, LAT_MAX = 84;
const K = W / (2 * Math.PI);
const miller = (lat) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * (lat * Math.PI) / 180));
const Y_TOP = K * miller(LAT_MAX);
const H = Math.round((Y_TOP - K * miller(LAT_MIN)) * 10) / 10;
const projY = (lat) => Y_TOP - K * miller(lat);
const lonX = (lon) => ((lon - LON0) * W) / 360; // unwrapped
function project([lon, lat], west = false) {
  let d = lon - LON0;
  if (west) d += 360;
  return [r3((d * W) / 360), r3(projY(lat))];
}
const projectWrapped = ([lon, lat]) => {
  let d = lon - LON0;
  while (d < 0) d += 360;
  while (d >= 360) d -= 360;
  return [(d * W) / 360, projY(lat)];
};
const r3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ small geometry helpers
const ringArea = (r) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return a / 2;
};
const polyArea = (p) => Math.abs(ringArea(p[0])) - p.slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
const mpArea = (mp) => mp.reduce((s, p) => s + polyArea(p), 0);
function bboxOf(mp) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of mp) for (const [x, y] of p[0]) {
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }
  return b;
}
const polyBBox = (p) => bboxOf([p]);
const bboxHit = (a, b, m = 0) => a[0] - m <= b[2] && b[0] - m <= a[2] && a[1] - m <= b[3] && b[1] - m <= a[3];
function inRing(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inPoly = (pt, p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h));
const inMP = (pt, mp) => mp.some((p) => inPoly(pt, p));
const wrapDx = (a, b) => { const d = Math.abs(a - b); return d > W / 2 ? W - d : d; };
const wdist = (a, b) => Math.hypot(wrapDx(a[0], b[0]), a[1] - b[1]);
const circle = ([cx, cy], r, n = 28) => {
  const ring = [];
  for (let i = 0; i < n; i++) ring.push([r3(cx + r * Math.cos((2 * Math.PI * i) / n)), r3(cy + r * Math.sin((2 * Math.PI * i) / n))]);
  ring.push(ring[0]);
  return [ring];
};
const safe = (label, fn) => {
  try { return fn(); } catch (e) { throw new Error(`${label}: ${e.message}`); }
};
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashStr = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

// Douglas–Peucker on an array of [x, y] (keeps both ends).
function simplifyLine(pts, tol) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      const d = L === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// ------------------------------------------------------------------ 1. countries
const topo = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/world-atlas/countries-50m.json'), 'utf8'));
{
  const { scale, translate } = topo.transform;
  const SIMPLIFY = 0.22;
  topo.arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    const ll = arc.map(([dx, dy]) => { x += dx; y += dy; return [x * scale[0] + translate[0], y * scale[1] + translate[1]]; });
    const pr = ll.map(([lon, lat]) => [lonX(lon), projY(Math.max(-89, Math.min(89, lat)))]);
    const idx = pr.map((p, i) => [...p, i]);
    const closed = ll.length > 3 && ll[0][0] === ll.at(-1)[0] && ll[0][1] === ll.at(-1)[1];
    let kept;
    if (closed) {
      // split a closed ring at its farthest point so it can't collapse
      let far = 1, fd = -1;
      for (let i = 1; i < idx.length - 1; i++) { const d = Math.hypot(idx[i][0] - idx[0][0], idx[i][1] - idx[0][1]); if (d > fd) { fd = d; far = i; } }
      kept = [...simplifyLine(idx.slice(0, far + 1), SIMPLIFY), ...simplifyLine(idx.slice(far), SIMPLIFY).slice(1)];
      if (kept.length < 4) kept = idx.length >= 4 ? [idx[0], idx[Math.floor(idx.length / 3)], idx[Math.floor((2 * idx.length) / 3)], idx.at(-1)] : idx;
    } else kept = simplifyLine(idx, SIMPLIFY);
    return kept.map((p) => ll[p[2]]);
  });
  delete topo.transform;
}
const features = topojson.feature(topo, topo.objects.countries).features;
const LAT_BOX = [[[-180, LAT_MIN], [180, LAT_MIN], [180, LAT_MAX], [-180, LAT_MAX], [-180, LAT_MIN]]];

// Ice: open water ends at a smooth, gently irregular pack-ice edge near 78-80°N. Land is never cut by it:
// coasts that reach further north (Greenland, Ellesmere, Svalbard, Franz Josef Land) stay visible on top.
const ICE_LINE = [
  [-169, 76.2], [-150, 76.0], [-130, 76.6], [-110, 77.4], [-90, 78.2], [-72, 78.4], [-60, 79.0], [-40, 80.4], [-20, 80.6],
  [0, 80.2], [20, 80.8], [40, 80.9], [60, 80.0], [80, 79.0], [100, 78.6], [120, 78.0], [140, 77.4], [160, 76.8], [191, 76.2],
];
function iceLat(lon) {
  for (let i = 1; i < ICE_LINE.length; i++) {
    const [l0, a0] = ICE_LINE[i - 1], [l1, a1] = ICE_LINE[i];
    if (lon <= l1) {
      const base = a0 + ((a1 - a0) * (lon - l0)) / (l1 - l0);
      const a = ((lon - LON0) / 360) * 2 * Math.PI;
      // a few long, incommensurate swells: irregular but smooth (whole waves around the globe so the seam joins)
      return base + 0.55 * Math.sin(a * 4 + 1.3) + 0.35 * Math.sin(a * 9 + 0.4) + 0.18 * Math.sin(a * 17 + 2.1) + 0.08 * Math.sin(a * 31 + 4.2);
    }
  }
  return ICE_LINE.at(-1)[1];
}
const ICE = (() => {
  const ring = [];
  // runs a little past both ends of the map so the copies drawn either side of the seam overlap
  for (let lon = LON0 - 4; lon <= LON0 + 364 + 1e-9; lon += 0.25) {
    const l = lon < LON0 ? lon + 360 : lon > LON0 + 360 ? lon - 360 : lon;
    ring.push([r3(lonX(lon)), r3(projY(iceLat(l)))]);
  }
  ring.push([lonX(LON0 + 364), -5], [lonX(LON0 - 4), -5], ring[0]);
  // the closed Arctic coasts (tools/seas.mjs), their corners rounded off, on every copy of the map the sheet touches
  const round = (r) => r.flatMap((p, k) => { const q = r[(k + 1) % r.length]; return [[0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]]; });
  const sheet = [[[lonX(LON0 - 4), -5], [lonX(LON0 + 364), -5], [lonX(LON0 + 364), H], [lonX(LON0 - 4), H], [lonX(LON0 - 4), -5]]];
  const fields = ICE_FIELDS.flatMap((f) => {
    const xy = round(round(f.map(([lon, lat]) => [lonX(lon), projY(lat)])));
    return [-W, 0, W].flatMap((dx) => pc.intersection([[...xy, xy[0]].map(([x, y]) => [r3(x + dx), r3(y)])], sheet));
  });
  return pc.union([ring], ...fields.map((p) => [p]));
})();
const ICE_BBOX = bboxOf(ICE);

const COUNTRY = new Map(); // name → MultiPolygon (projected)
const ALL_NAMES = [];
for (const f of features) {
  const name = f.properties.name;
  ALL_NAMES.push(name);
  if (name === 'Antarctica') continue;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const out = [];
  for (let poly of polys) {
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity;
    for (const [lon, lat] of poly[0]) { minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon); minLat = Math.min(minLat, lat); }
    // rings cut at the antimeridian (eastern Russia, Fiji): make them continuous east of 180
    if (maxLon - minLon > 180) {
      poly = poly.map((ring) => ring.map(([lon, lat]) => [lon < 0 ? lon + 360 : lon, lat]));
      minLon = Infinity; maxLon = -Infinity;
      for (const [lon] of poly[0]) { minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon); }
    }
    let parts = [poly];
    if (minLat < LAT_MIN) parts = safe(name + ' lat clip', () => pc.intersection(poly, LAT_BOX));
    const split = [];
    const seam = minLon < LON0 && maxLon > LON0 ? LON0 : minLon < LON0 + 360 && maxLon > LON0 + 360 ? LON0 + 360 : null;
    for (const p of parts) {
      if (seam !== null) {
        const boxW = [[[seam - 30, -90], [seam, -90], [seam, 90], [seam - 30, 90], [seam - 30, -90]]];
        const boxE = [[[seam, -90], [seam + 30, -90], [seam + 30, 90], [seam, 90], [seam, -90]]];
        for (const q of safe(name + ' seam W', () => pc.intersection(p, boxW))) split.push([q, seam === LON0 ? 360 : 0]);
        for (const q of safe(name + ' seam E', () => pc.intersection(p, boxE))) split.push([q, seam === LON0 ? 0 : -360]);
      } else split.push([p, maxLon <= LON0 + 1e-9 ? 360 : minLon >= LON0 + 360 - 1e-9 ? -360 : 0]);
    }
    for (const [p, shift] of split) out.push(p.map((ring) => ring.map(([lon, lat]) => project([lon + shift, lat]))));
  }
  COUNTRY.set(name, out);
}
log(`countries: ${COUNTRY.size}`);

// ------------------------------------------------------------------ 2. synthetic islands / enclaves
const landIndex = new Map(LANDS.map((l, i) => [l.id, i]));
const seedXY = LANDS.map((l) => projectWrapped(l.seed));
const SYNTH = new Map();
for (const [i, l] of LANDS.entries()) {
  if (!l.synthetic) continue;
  const c = circle(seedXY[i], l.synthetic);
  SYNTH.set(i, [c]);
  const cb = polyBBox(c);
  for (const [name, mp] of COUNTRY) if (mp.length && bboxHit(bboxOf(mp), cb)) COUNTRY.set(name, pc.difference(mp, c));
}

// Land drawn by hand: a territory with `carve` takes that ring's land out of the countries named (or all of them), for
// places whose outline isn't a country's (the Sahara, the Pripet Marshes) or that sit in another one (Corsica).
const CARVED = LANDS.map(() => []);
for (const [i, l] of LANDS.entries()) for (const { from, ring } of l.carve ?? []) {
  const xy = ring.map(projectWrapped), shape = [[[...xy, xy[0]].map(([x, y]) => [r3(x), r3(y)])]];
  const sb = bboxOf(shape);
  for (const name of from === 'all' ? [...COUNTRY.keys()] : from) {
    const mp = COUNTRY.get(name);
    if (!mp) { fail(`${l.id}: carve from unknown country "${name}"`); continue; }
    if (!mp.length || !bboxHit(bboxOf(mp), sb)) continue;
    CARVED[i].push(...safe(`${l.id} carve`, () => pc.intersection(mp, shape)));
    COUNTRY.set(name, safe(`${l.id} carve`, () => pc.difference(mp, shape)));
  }
  if (CARVED[i].length > 1) CARVED[i] = safe(`${l.id} carve join`, () => pc.union(...CARVED[i].map((p) => [p])));
}

// ------------------------------------------------------------------ 3. regions (union-find over shared countries)
const parent = LANDS.map((_, i) => i);
const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
const firstByCountry = new Map();
const used = new Set();
for (const [i, l] of LANDS.entries()) {
  for (const c of l.countries) {
    if (!COUNTRY.has(c)) { fail(`${l.id}: unknown country "${c}"`); continue; }
    used.add(c);
    if (firstByCountry.has(c)) parent[find(i)] = find(firstByCountry.get(c));
    else firstByCountry.set(c, i);
  }
}
const regions = new Map();
for (const [i, l] of LANDS.entries()) {
  if (!l.countries.length) continue;
  const r = find(i);
  if (!regions.has(r)) regions.set(r, { lands: [], countries: new Set() });
  regions.get(r).lands.push(i);
  for (const c of l.countries) if (COUNTRY.has(c)) regions.get(r).countries.add(c);
}
const unlisted = ALL_NAMES.filter((n) => !used.has(n) && n !== 'Antarctica');
log(`regions: ${regions.size}; unlisted countries (drawn as decoration only): ${unlisted.join(', ')}`);

// ------------------------------------------------------------------ 4. split regions between their territories
const pieces = LANDS.map(() => []); // land index → [polygon]
const islets = []; // dropped land, drawn but not playable
const MAXD = 45; // seedless islands further than this from their region's land are dropped

function wobblePath(a, b, key) {
  const flip = a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
  const p = flip ? b : a, q = flip ? a : b;
  const rng = mulberry32(hashStr(key));
  const pts = [p];
  const rec = (u, v, depth) => {
    const dx = v[0] - u[0], dy = v[1] - u[1], L = Math.hypot(dx, dy);
    if (L < 2.5 || depth > 12) return;
    const off = (rng() * 2 - 1) * Math.min(L * 0.17, 11);
    const mid = [(u[0] + v[0]) / 2 - (dy / L) * off, (u[1] + v[1]) / 2 + (dx / L) * off];
    rec(u, mid, depth + 1); pts.push(mid); rec(mid, v, depth + 1);
  };
  rec(p, q, 0);
  pts.push(q);
  return flip ? pts.reverse() : pts;
}
function voronoiSplit(component, sites, wobble) {
  // sites: [{ i: landIndex, xy }]
  const bb = polyBBox(component);
  const del = Delaunay.from(sites.map((s) => s.xy));
  const vor = del.voronoi([bb[0] - 60, bb[1] - 60, bb[2] + 60, bb[3] + 60]);
  const out = [];
  for (let k = 0; k < sites.length; k++) {
    let cell = vor.cellPolygon(k);
    if (!cell) { out.push([]); continue; }
    if (wobble) {
      const ring = [];
      const si = sites[k].xy;
      for (let j = 0; j < cell.length - 1; j++) {
        const a = cell[j], b = cell[j + 1];
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const di = Math.hypot(m[0] - si[0], m[1] - si[1]);
        let nb = -1;
        for (const n of del.neighbors(k)) {
          const sn = sites[n].xy;
          if (Math.abs(Math.hypot(m[0] - sn[0], m[1] - sn[1]) - di) < 1e-6 * Math.max(1, di)) { nb = n; break; }
        }
        if (nb < 0) { ring.push(a); continue; }
        const ids = [LANDS[sites[k].i].id, LANDS[sites[nb].i].id].sort().join('|');
        const path = wobblePath(a, b, ids);
        for (let q = 0; q < path.length - 1; q++) ring.push(path[q]);
      }
      ring.push(ring[0]);
      cell = ring;
    }
    out.push(pc.intersection([cell.map(([x, y]) => [x, y])], component));
  }
  return out;
}

for (const [, reg] of regions) {
  const shapes = [...reg.countries].map((c) => COUNTRY.get(c)).filter((m) => m.length);
  const regionMP = shapes.length === 1 ? shapes[0] : safe('region union ' + [...reg.countries].join('+'), () => pc.union(...shapes));
  const comps = regionMP.map((poly) => ({ poly, bbox: polyBBox(poly), sites: [] }));
  for (const i of reg.lands) {
    if (LANDS[i].synthetic) {
      // a synthetic territory only takes seedless islands (via claim / nearest); its seed is the circle
      continue;
    }
    const xy = seedXY[i];
    const holding = (xy) => comps.find((c) => xy[0] >= c.bbox[0] && xy[0] <= c.bbox[2] && xy[1] >= c.bbox[1] && xy[1] <= c.bbox[3] && inPoly(xy, c.poly));
    const c = holding(xy);
    if (!c) {
      // suggest the nearest point inside the region
      let best = null, bd = Infinity;
      for (const cc of comps) for (const [x, y] of cc.poly[0]) { const d = wdist([x, y], xy); if (d < bd) { bd = d; best = cc; } }
      const lab = best ? polylabel(best.poly, 0.2) : null;
      const sug = lab ? unproject(lab) : null;
      fail(`${LANDS[i].id}: seed ${JSON.stringify(LANDS[i].seed)} is not on its land (nearest piece ${bd.toFixed(1)} units away; try ${JSON.stringify(sug)})`);
      continue;
    }
    c.sites.push({ i, xy });
    // more anchors for a long, thin territory; one in the water (or a lake) still pulls on the seed's own landmass
    for (const e of LANDS[i].extra ?? []) { const xy = projectWrapped(e); (holding(xy) ?? c).sites.push({ i, xy }); }
  }
  const assigned = []; // [{ poly, owner }]
  const pending = [];
  for (const c of comps) {
    if (c.sites.length === 0) { pending.push(c); continue; }
    if (c.sites.length === 1) { pieces[c.sites[0].i].push(c.poly); assigned.push({ poly: c.poly, owner: c.sites[0].i }); continue; }
    const area = polyArea(c.poly);
    let res = null;
    for (const wob of [true, false]) {
      try {
        const r = voronoiSplit(c.poly, c.sites, wob);
        const sum = r.reduce((s, mp) => s + mpArea(mp), 0);
        if (Math.abs(sum - area) / area < 0.002) { res = r; break; }
        warn(`voronoi ${wob ? 'with' : 'without'} wobble lost area in ${c.sites.map((s) => LANDS[s.i].id).join(',')}: ${sum.toFixed(1)} vs ${area.toFixed(1)}`);
      } catch (e) {
        warn(`voronoi ${wob ? 'with' : 'without'} wobble failed for ${c.sites.map((s) => LANDS[s.i].id).join(',')}: ${e.message}`);
      }
    }
    if (!res) { fail(`could not split ${c.sites.map((s) => LANDS[s.i].id).join(',')}`); continue; }
    const byLand = new Map(); // a territory with several anchors gets one joined piece, not one per anchor
    res.forEach((mp, k) => { const i = c.sites[k].i; byLand.set(i, byLand.has(i) ? pc.union(byLand.get(i), mp) : mp); });
    for (const [i, mp] of byLand) for (const p of mp) { pieces[i].push(p); assigned.push({ poly: p, owner: i }); }
  }
  // claims
  const rest = [];
  for (const c of pending) {
    const cx = (c.bbox[0] + c.bbox[2]) / 2, cy = (c.bbox[1] + c.bbox[3]) / 2;
    const [lon, lat] = unproject([cx, cy]);
    const claimer = reg.lands.find((i) => (LANDS[i].claim || []).some(([a, b, cc, d]) => lon >= a && lon <= cc && lat >= b && lat <= d));
    if (claimer !== undefined) { pieces[claimer].push(c.poly); assigned.push({ poly: c.poly, owner: claimer }); }
    else rest.push(c);
  }
  // synthetic members of the region take seedless islands close to them
  for (const i of reg.lands) if (LANDS[i].synthetic) assigned.push({ poly: SYNTH.get(i)[0], owner: i });
  // Prim-style: repeatedly attach the seedless island closest to already-assigned land of the region
  const sample = (poly) => { const r = poly[0]; const step = Math.max(1, Math.floor(r.length / 80)); const s = []; for (let k = 0; k < r.length; k += step) s.push(r[k]); return s; };
  const grid = new Map(); const G = MAXD;
  const gkey = (x, y) => `${Math.floor(x / G)},${Math.floor(y / G)}`;
  const addToGrid = (poly, owner) => { for (const p of sample(poly)) { const k = gkey(p[0], p[1]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([p[0], p[1], owner]); } };
  for (const a of assigned) addToGrid(a.poly, a.owner);
  const nearest = (poly) => {
    let bd = Infinity, bo = -1;
    for (const p of sample(poly)) {
      const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const wrapG of [0, -Math.round(W / G), Math.round(W / G)]) {
          const cell = grid.get(`${gx + dx + wrapG},${gy + dy}`);
          if (!cell) continue;
          for (const q of cell) { const d = wdist(p, q); if (d < bd) { bd = d; bo = q[2]; } }
        }
      }
    }
    return [bd, bo];
  };
  let open = rest.map((c) => ({ c, nd: nearest(c.poly) }));
  while (open.length) {
    open.sort((a, b) => a.nd[0] - b.nd[0]);
    const best = open.shift();
    if (best.nd[0] > MAXD) { open.unshift(best); break; }
    pieces[best.nd[1]].push(best.c.poly);
    addToGrid(best.c.poly, best.nd[1]);
    for (const o of open) if (bboxHit(o.c.bbox, best.c.bbox, MAXD) || o.c.bbox[0] < MAXD || o.c.bbox[2] > W - MAXD) {
      const nd = nearest(o.c.poly);
      if (nd[0] < o.nd[0]) o.nd = nd;
    }
  }
  for (const o of open) islets.push(o.c.poly);
}
function unproject([x, y]) {
  const lon = (x * 360) / W + LON0;
  const m = (Y_TOP - y) / K / 1.25;
  const lat = ((Math.atan(Math.exp(m)) - Math.PI / 4) / 0.4) * (180 / Math.PI);
  return [Math.round((lon > 180 ? lon - 360 : lon) * 100) / 100, Math.round(lat * 100) / 100];
}
for (const [i, s] of SYNTH) pieces[i].push(...s);
for (const [i, ps] of CARVED.entries()) {
  if (!ps.length) continue;
  pieces[i].push(...ps); // and no line where the carved land meets the rest of its territory
  pieces[i] = safe(`${LANDS[i].id} join`, () => pc.union(...pieces[i].map((p) => [p]))).map((p) => p.filter((r, k) => k === 0 || polyArea([r]) > 1));
}
for (const n of unlisted) islets.push(...(COUNTRY.get(n) || []));
log(`land split done; islets: ${islets.length}`);

// ------------------------------------------------------------------ 5. water and sea zones
const allLand = [];
for (const ps of pieces) allLand.push(...ps);
const landUnion = safe('land union', () => pc.union(...allLand.map((p) => [p])));
log(`land union: ${landUnion.length} landmasses`);
const QUICK = process.argv.includes('--lands'); // only split the land and report its borders; writes nothing
const RECT = [[[0, 0], [W, 0], [W, H], [0, H], [0, 0]]];
let water = QUICK ? [] : safe('water', () => pc.difference(RECT, landUnion, ICE));
const lakes = []; // water no sea zone covers: drawn, never sailed
// The ice as drawn: the cap minus every bit of land and islet under it (and their copies either side of the
// seam, since the cap runs past both map edges), so it can sit on top of the water without hiding coasts.
const ICE_SHAPE = QUICK ? [] : (() => {
  const under = [];
  for (const p of [...allLand, ...islets]) {
    const b = polyBBox(p);
    if (b[1] > ICE_BBOX[3]) continue;
    under.push(p);
    if (b[0] < 50) under.push(p.map((r) => r.map(([x, y]) => [x + W, y])));
    if (b[2] > W - 50) under.push(p.map((r) => r.map(([x, y]) => [x - W, y])));
  }
  return safe('ice shape', () => pc.difference(ICE, ...under.map((p) => [p])));
})();
log(`water: ${water.length} bodies`);

// Each sea zone is the water inside its ring (tools/seas.mjs) that no earlier ring took.
const LAND_AT = new Map(LANDS.map((l, i) => [l.id, i]));
const vkey = ([x, y]) => `${Math.round(x * 20)},${Math.round(y * 20)}`;
const MOUTHS = []; // the points found, for the coast count further down
/** Where two lands' shared border runs out into the sea: the end nearest [lon, lat]. */
function borderMouth(pair, near) {
  const [a, b] = pair.split('|').map((id) => LAND_AT.get(id));
  if (a === undefined || b === undefined) { fail(`seas.mjs: unknown border ${pair}`); return near; }
  const onCoast = ([x, y]) => landUnion.some((p) => p.some((r) => {
    for (let i = 1; i < r.length; i++) {
      const [x0, y0] = r[i - 1], [x1, y1] = r[i];
      if (Math.min(x0, x1) - 0.2 > x || Math.max(x0, x1) + 0.2 < x || Math.min(y0, y1) - 0.2 > y || Math.max(y0, y1) + 0.2 < y) continue;
      const L = Math.hypot(x1 - x0, y1 - y0) || 1, t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / (L * L)));
      if (Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0)) < 0.15) return true;
    }
    return false;
  }));
  const keys = new Set(pieces[a].flatMap((p) => p.flatMap((r) => r.map(vkey))));
  const shared = pieces[b].flatMap((p) => p.flatMap((r) => r.filter((v) => keys.has(vkey(v))))).sort((u, v) => wdist(u, near) - wdist(v, near));
  const best = shared.find(onCoast);
  if (!best) { fail(`seas.mjs: ${pair} do not meet on a coast`); return near; }
  if (wdist(best, near) > 60) warn(`seas.mjs: ${pair} meet ${wdist(best, near).toFixed(0)} units from where the sea line expects them (${unproject(best)})`);
  MOUTHS.push(best);
  return best;
}
const seaPieces = SEAS.map(() => []);
if (!QUICK) {
  const seaIndex = new Map(SEAS.map((s, k) => [s.id, k]));
  let open = water;
  for (const [n, ring] of RINGS) {
    const k = seaIndex.get(`sz${n}`);
    if (k === undefined) { fail(`seas.mjs: no sea sz${n}`); continue; }
    const xy = ring.map((p) => {
      if (p.length === 2) return [lonX(p[0]), projY(p[1])];
      const m = borderMouth(p[0], projectWrapped([p[1], p[2]]));
      // put the mouth on the same copy of the map as the rest of the ring
      const near = lonX(ring.find((q) => q.length === 2)[0]);
      return [m[0] + W * Math.round((near - m[0]) / W), m[1]];
    });
    const shape = [-W, 0, W].flatMap((dx) => safe(`sz${n} ring`, () => pc.intersection([[...xy, xy[0]].map(([x, y]) => [r3(x + dx), r3(Math.min(y, H))])], RECT)));
    if (!shape.length) { fail(`sz${n}: its ring is off the map`); continue; }
    seaPieces[k].push(...safe(`sz${n}`, () => pc.intersection(open, shape)));
    open = safe(`sz${n} rest`, () => pc.difference(open, shape));
  }
  // what no ring covers is closed water; say so when it is big enough to have been a mistake
  for (const p of open) {
    lakes.push(p);
    if (polyArea(p) > 60) { const [x, y] = polylabel(p, 1); warn(`no sea zone covers ${Math.round(polyArea(p))} sq units of water near ${unproject([x, y])}`); }
  }
}
log('sea zones split');
if (process.argv.includes('--dump')) {
  fs.mkdirSync(path.join(ROOT, 'tools/out'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'tools/out/water.json'), JSON.stringify({ W, H, water, land: landUnion }));
  log('dumped tools/out/water.json');
}

// ------------------------------------------------------------------ 6. geometry.json
const ZONES = [
  ...LANDS.map((l, i) => ({ id: l.id, land: true, mp: pieces[i], i })),
  ...(QUICK ? [] : SEAS.map((s, k) => ({ id: s.id, land: false, mp: seaPieces[k], k }))),
];
const fmt = (v) => { const s = (Math.round(v * 10) / 10).toFixed(1); return s.endsWith('.0') ? s.slice(0, -2) : s; };
function toPath(mp) {
  let d = '';
  for (const poly of mp) for (const ring of poly) {
    const pts = [];
    for (const [x, y] of ring) {
      const p = [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
      const last = pts.at(-1);
      if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
    }
    if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
    if (pts.length < 3) continue;
    d += 'M' + pts.map(([x, y]) => fmt(x) + ' ' + fmt(y)).join('L') + 'Z';
  }
  return d;
}
// A zone cut in two by the seam is drawn whole on both sides (its west part moved east and joined on, plus a
// copy of that one map-width west), so no outline runs down the seam where the board wraps.
function seamless(mp) {
  const bbs = mp.map(polyBBox);
  if (!bbs.some((b) => b[0] < 0.01) || !bbs.some((b) => b[2] > W - 0.01)) return mp;
  const shift = (p, dx) => p.map((r) => r.map(([x, y]) => [x + dx, y]));
  const joined = safe('seam join', () => pc.union(...mp.map((p, i) => [bbs[i][0] < 0.01 ? shift(p, W) : p])));
  return [...joined, ...joined.map((p) => shift(p, -W))];
}
// A fleet is drawn on its zone's centre, and a small island's garrison hangs in a tag below the island: the centre
// moves to the roomiest spot clear of those tags, in a zone where there is one.
const TAG = { side: 62, up: 40, down: 66 }; // map units between a zone's centre and an island it would cover
function clearOf(poly, spot, islands) {
  const free = ([x, y]) => islands.every(([ix, iy]) => Math.abs(x - ix) > TAG.side || y < iy - TAG.up || y > iy + TAG.down);
  if (free(spot)) return spot;
  const edges = poly.flatMap((r) => r.slice(1).map((b, i) => [r[i], b]));
  const room = ([x, y]) => Math.min(...edges.map(([[ax, ay], [bx, by]]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  }));
  const [x0, y0, x1, y1] = polyBBox(poly);
  let best = null, most = 22; // no closer than this to the zone's edge
  for (let x = x0; x < x1; x += 6) for (let y = y0; y < y1; y += 6) {
    if (!free([x, y]) || !inPoly([x, y], poly)) continue;
    const r = room([x, y]);
    if (r > most) { most = r; best = [x, y]; }
  }
  return best ?? spot;
}
const geometry = { width: W, height: H, zones: {}, ice: toPath(ICE_SHAPE), lakes: toPath(lakes), islets: toPath(islets) };
const tinyIslands = []; // where the islands too small to hold their garrison are (lands come before seas in ZONES)
for (const z of ZONES) {
  if (!z.mp.length) { fail(`${z.id}: no geometry`); continue; }
  const largest = z.mp.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));
  let lab = polylabel(largest, 0.5);
  const area = polyArea(largest);
  z.area = mpArea(z.mp);
  if (!z.land) lab = clearOf(largest, lab, tinyIslands);
  geometry.zones[z.id] = { path: toPath(seamless(z.mp)), anchor: [Math.round(lab[0] * 10) / 10, Math.round(lab[1] * 10) / 10], hit: z.land && area < 70 ? 9 : 0 };
  if (geometry.zones[z.id].hit) tinyIslands.push(geometry.zones[z.id].anchor);
}

// Victory cities: where each one's red marker goes.
const zoneMP = Object.fromEntries(ZONES.map((z) => [z.id, z.mp]));
const r1 = (xy) => xy.map((v) => Math.round(v * 10) / 10);
geometry.cities = {};
for (const l of LANDS) {
  const name = l.vc ?? l.pointCity, spot = l.vcAt ?? l.pointCityAt; // Rio and Juneau count only for Bloodbath's points
  if (!name) continue;
  const at = spot && projectWrapped(spot);
  if (!at || !inMP(at, zoneMP[l.id])) { fail(`${name} is not on ${l.name}`); continue; }
  geometry.cities[l.id] = r1(at);
}
// The Burma Road: a stop in each territory it links (BURMA_ROAD in bonuses.js), and the bends between them.
const ROAD = [
  { stop: 'india', at: [90.2, 24.2] }, { at: [92.2, 24.7] }, { at: [94.0, 24.4] }, { at: [95.6, 24.9] },
  { stop: 'burma', at: [97.0, 24.4] }, { at: [98.6, 25.2] }, { at: [100.6, 24.8] },
  { stop: 'yunnan', at: [102.7, 25.2] }, { at: [103.3, 26.6] }, { at: [104.6, 27.6] },
  { stop: 'szechwan', at: [106.0, 30.3] },
];
{
  const pts = ROAD.map((p) => projectWrapped(p.at)), curve = [];
  for (const [i, p] of ROAD.entries()) if (p.stop && !inMP(pts[i], zoneMP[p.stop])) fail(`the Burma Road's ${p.stop} stop is not in ${p.stop}`);
  if (ROAD.filter((p) => p.stop).map((p) => p.stop).join() !== BURMA_ROAD.join()) fail('the Burma Road stops differ from BURMA_ROAD');
  // a smooth line through every point (Catmull-Rom)
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b, c, d] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
    for (let t = 0; t < 1; t += 0.125) {
      curve.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)));
    }
  }
  curve.push(pts.at(-1));
  for (const xy of curve) if (!BURMA_ROAD.some((id) => inMP(xy, zoneMP[id]))) { fail(`the Burma Road leaves its territories near ${unproject(xy).map((v) => v.toFixed(1))}`); break; }
  geometry.road = { path: 'M' + curve.map((xy) => r1(xy).join(' ')).join('L'), stops: ROAD.map((p, i) => p.stop && r1(pts[i])).filter(Boolean),
    // where the road's name may go: points along it, clear of the stops
    label: ROAD.map((p, i) => !p.stop && r1(pts[i])).filter(Boolean) };
}

// The canals: a channel from one sea to the other, across land.
geometry.canals = CANALS.filter((c) => c.line).map((c) => {
  const line = c.line.map(projectWrapped), ends = [line[0], line.at(-1)];
  for (const [i, sz] of c.seas.entries()) if (!inMP(ends[i], zoneMP[sz])) fail(`the ${c.name} does not reach ${sz}`);
  for (const xy of line.slice(1, -1)) if (!c.control.some((id) => inMP(xy, zoneMP[id]))) fail(`the ${c.name} leaves its land near ${unproject(xy).map((v) => v.toFixed(2))}`);
  return { id: c.id, line: line.map(r1) };
});

// ------------------------------------------------------------------ 7. adjacency by rasterising
const S = 2; // pixels per map unit
const GW = W * S, GH = Math.ceil(H * S);
function rasterize(mp, id, grid) {
  const edges = [];
  for (const poly of mp) for (const ring of poly) {
    for (let j = 0; j < ring.length - 1; j++) {
      let [x0, y0] = ring[j], [x1, y1] = ring[j + 1];
      x0 *= S; y0 *= S; x1 *= S; y1 *= S;
      if (y0 === y1) continue;
      if (y0 > y1) { [x0, y0, x1, y1] = [x1, y1, x0, y0]; }
      edges.push([y0, y1, x0, (x1 - x0) / (y1 - y0)]);
    }
  }
  if (!edges.length) return 0;
  edges.sort((a, b) => a[0] - b[0]);
  let count = 0, e = 0;
  const active = [];
  const yStart = Math.max(0, Math.floor(edges[0][0])), yEnd = Math.min(GH - 1, Math.ceil(Math.max(...edges.map((x) => x[1]))));
  for (let row = yStart; row <= yEnd; row++) {
    const yc = row + 0.5;
    while (e < edges.length && edges[e][0] <= yc) active.push(edges[e++]);
    const xs = [];
    for (let a = active.length - 1; a >= 0; a--) {
      const ed = active[a];
      if (ed[1] <= yc) { active.splice(a, 1); continue; }
      if (ed[0] <= yc) xs.push(ed[2] + (yc - ed[0]) * ed[3]);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5)), to = Math.min(GW - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
      const base = row * GW;
      for (let px = from; px <= to; px++) { grid[base + px] = id; count++; }
    }
  }
  return count;
}
const zoneGrid = new Int16Array(GW * GH).fill(-1);
const pixelCount = ZONES.map((z) => rasterize(z.mp, ZONES.indexOf(z), zoneGrid));
const lmGrid = new Int32Array(GW * GH).fill(-1);
landUnion.forEach((poly, k) => rasterize([poly], k, lmGrid));
log('rasterised');

// Two zones either side of a border mouth brush the far shore for a pixel or two; those contacts don't make a coast.
const mouthGrid = new Uint8Array(GW * GH);
for (const [mx, my] of MOUTHS) for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
  const y = Math.round(my * S) + dy;
  if (dx * dx + dy * dy <= 64 && y >= 0 && y < GH) mouthGrid[y * GW + ((Math.round(mx * S) + dx + GW) % GW)] = 1;
}
const pairs = new Map(); // key a*N+b (a<b) → [all, sameLandmass]
const NZ = ZONES.length;
const bump = (a, b, same, x, y) => {
  const key = a < b ? a * NZ + b : b * NZ + a;
  let v = pairs.get(key);
  if (mouthGrid[y * GW + x] && ZONES[a].land !== ZONES[b].land) return;
  if (!v) pairs.set(key, (v = [0, 0, x, y, x, y])); // counts, then the first and last contact
  v[0]++; if (same) v[1]++;
  v[4] = x; v[5] = y;
};
for (let y = 0; y < GH; y++) {
  const base = y * GW;
  for (let x = 0; x < GW; x++) {
    const i = base + x, a = zoneGrid[i];
    if (a < 0) continue;
    const r = x + 1 < GW ? i + 1 : base;
    const b = zoneGrid[r];
    if (b >= 0 && b !== a) bump(a, b, lmGrid[i] === lmGrid[r] && lmGrid[i] >= 0, x, y);
    if (y + 1 < GH) {
      const dn = i + GW, c = zoneGrid[dn];
      if (c >= 0 && c !== a) bump(a, c, lmGrid[i] === lmGrid[dn] && lmGrid[i] >= 0, x, y);
    }
  }
}
const adj = ZONES.map(() => new Set());
const coastal = new Set();
for (const [key, [all, same]] of pairs) {
  const a = Math.floor(key / NZ), b = key % NZ;
  const za = ZONES[a], zb = ZONES[b];
  let ok;
  if (za.land && zb.land) ok = same >= 3;
  else if (!za.land && !zb.land) ok = all >= 3;
  else { ok = all >= 4 || Math.min(pixelCount[a], pixelCount[b]) < 60; if (ok) coastal.add(za.land ? a : b); }
  if (ok) { adj[a].add(b); adj[b].add(a); }
}
// islands too small to have touched the sea on that grid: the nearest sea within 6 units
for (const [a, z] of ZONES.entries()) {
  if (!z.land || [...adj[a]].some((b) => !ZONES[b].land) || pixelCount[a] >= 16) continue;
  const pts = z.mp.flatMap((p) => p[0].map(([x, y]) => [Math.round(x * S), Math.round(y * S)]));
  for (let R = 1; R <= 6 * S && ![...adj[a]].some((b) => !ZONES[b].land); R++) {
    for (const [cx, cy] of pts) for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R * R || cy + dy < 0 || cy + dy >= GH) continue;
      const b = zoneGrid[(cy + dy) * GW + ((cx + dx + GW) % GW)];
      if (b >= 0 && !ZONES[b].land) { adj[a].add(b); adj[b].add(a); coastal.add(a); }
    }
  }
}
const zi = new Map(ZONES.map((z, i) => [z.id, i]));
const link = (a, b, why) => {
  if (!zi.has(a) || !zi.has(b)) { fail(`${why}: unknown zone ${zi.has(a) ? b : a}`); return; }
  adj[zi.get(a)].add(zi.get(b)); adj[zi.get(b)].add(zi.get(a));
};
for (const [a, b] of EXTRA_ADJ) link(a, b, 'EXTRA_ADJ');
for (const c of QUICK ? [] : CANALS) link(c.seas[0], c.seas[1], `canal ${c.id}`);
for (const [a, b] of REMOVE_ADJ) {
  if (QUICK && (SEAS.some((s) => s.id === a || s.id === b))) continue;
  if (!zi.has(a) || !zi.has(b)) { fail(`REMOVE_ADJ: unknown zone ${a}/${b}`); continue; }
  adj[zi.get(a)].delete(zi.get(b)); adj[zi.get(b)].delete(zi.get(a));
}
const ADJ = {};
for (const [i, z] of ZONES.entries()) ADJ[z.id] = [...adj[i]].map((j) => ZONES[j].id).sort();

// ------------------------------------------------------------------ 8. self-checks
{ // land borders match the real board (tools/borders.mjs)
  const key = (a, b) => [a, b].sort().join(' - '), want = new Set(BORDERS.map(([a, b]) => key(a, b)));
  const open = new Set(LANDS.filter((l) => !l.impassable).map((l) => l.id)), got = new Set();
  for (const a of open) for (const b of ADJ[a]) if (open.has(b)) got.add(key(a, b));
  for (const k of want) if (!got.has(k)) fail(`missing border: ${k}`);
  for (const k of got) if (!want.has(k)) { const [a, b] = k.split(' - ').map((x) => zi.get(x)); const v = pairs.get(Math.min(a, b) * NZ + Math.max(a, b)); fail(`extra border: ${k} (${v?.[1]} px, ${v && [unproject([v[2] / S, v[3] / S]), unproject([v[4] / S, v[5] / S])].join(' to ')})`); }
  for (const [a, b] of BORDERS) for (const x of [a, b]) if (!open.has(x)) fail(`borders.mjs: no territory ${x}`);
  if (QUICK) { for (const w of warnings) console.log('WARN', w); for (const e of errors) console.log('FAIL', e); log(`${errors.length} failed`); fs.mkdirSync(path.join(ROOT, 'tools/out'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'tools/out/lands.json'), JSON.stringify({ w: W, h: H, lands: LANDS.map((l) => ({ id: l.id, owner: l.owner, neutral: l.neutral, path: geometry.zones[l.id]?.path, anchor: geometry.zones[l.id]?.anchor, seeds: [l.seed, ...(l.extra ?? [])].map(projectWrapped) })) })); process.exit(errors.length ? 1 : 0); }
}
{ // so do the sea links and coasts (tools/seas.mjs)
  const key = (a, b) => `${a} - ${b}`, seas = new Set(SEAS.map((s) => s.id)), num = (id) => +id.slice(2);
  const closed = new Set(LANDS.filter((l) => l.impassable).map((l) => l.id));
  const px = (a, b) => { const [x, y] = [zi.get(a), zi.get(b)], v = pairs.get(Math.min(x, y) * NZ + Math.max(x, y)); return v ? `${v[0]} px, ${unproject([v[2] / S, v[3] / S])} to ${unproject([v[4] / S, v[5] / S])}` : '0 px'; };
  const want = new Set(SEA_LINKS.map(([a, b]) => key(a, b))), got = new Set();
  for (const a of seas) for (const b of ADJ[a]) if (seas.has(b) && num(a) < num(b)) got.add(key(a, b));
  for (const k of want) if (!got.has(k)) fail(`missing sea link: ${k}`);
  for (const k of got) if (!want.has(k)) fail(`extra sea link: ${k} (${px(...k.split(' - '))})`);
  for (const s of seas) {
    const w = new Set(COASTS[s] ?? []), g = new Set(ADJ[s].filter((id) => !seas.has(id) && !closed.has(id)));
    for (const l of w) if (!g.has(l)) fail(`missing coast: ${s} - ${l} (${zi.has(l) ? px(s, l) : 'no such land'})`);
    for (const l of g) if (!w.has(l)) fail(`extra coast: ${s} - ${l} (${px(s, l)})`);
  }
}
for (const [i, z] of ZONES.entries()) {
  if (!geometry.zones[z.id]) continue;
  if (z.land && !inMP(seedXY[z.i], z.mp) && !LANDS[z.i].synthetic) fail(`${z.id}: seed not inside its own zone`);
  if (!ADJ[z.id].length) fail(`${z.id}: no neighbours`);
  const landN = ADJ[z.id].filter((n) => ZONES[zi.get(n)].land).length;
  const seaN = ADJ[z.id].length - landN;
  if (z.land && landN === 0 && seaN === 0) fail(`${z.id}: isolated`);
  if (z.land && landN === 0 && seaN === 0) fail(`island ${z.id} has no sea neighbour`);
  if (z.land && coastal.has(i) && seaN === 0) fail(`${z.id}: coastal but no sea neighbour`);
  if (!z.land) {
    const big = z.mp.filter((p) => polyArea(p) > 150);
    if (big.length > 1) {
      // pieces cut by the seam are fine
      const bbs = big.map(polyBBox);
      const seamOnly = big.length === 2 && bbs.some((b) => b[0] < 1) && bbs.some((b) => b[2] > W - 1);
      if (!seamOnly) warn(`${z.id} (${SEAS[z.k].name}) has ${big.length} separate pieces: ` + big.map((p) => { const b = polyBBox(p); return `${Math.round(polyArea(p))}u² @ ${unproject([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]).map((v) => v.toFixed(1))}`; }).join('; '));
    }
  }
}
for (const a of Object.keys(ADJ)) for (const b of ADJ[a]) if (!ADJ[b].includes(a)) fail(`asymmetric ${a}-${b}`);
if (SEAS.length) {
  const seen = new Set([ZONES[0].id]);
  const q = [ZONES[0].id];
  while (q.length) for (const n of ADJ[q.shift()]) if (!seen.has(n)) { seen.add(n); q.push(n); }
  const lost = ZONES.filter((z) => !seen.has(z.id)).map((z) => z.id);
  if (lost.length) fail(`graph not connected; unreachable: ${lost.join(', ')}`);
}
const TARGET = { germany: 30, ussr: 37, japan: 26, usa: 52, china: 12, uk: 45, italy: 10, anzac: 10, france: 19 }; // the real incomes
const totals = {};
for (const l of LANDS) if (l.owner) totals[l.owner] = (totals[l.owner] || 0) + l.value;
for (const [p, v] of Object.entries(TARGET)) if (totals[p] !== v) fail(`${p} income ${totals[p]} (target ${v})`);
for (const l of LANDS) {
  if (l.owner && !POWERS[l.owner]) fail(`${l.id}: unknown owner ${l.owner}`);
  if (!l.owner && !l.neutral && !l.impassable) fail(`${l.id}: no owner and not neutral`);
  if (l.owner && l.neutral) fail(`${l.id}: owned and neutral`);
}
const vcs = LANDS.filter((l) => l.vc);
if (vcs.length !== 19) fail(`${vcs.length} victory cities (want 19)`);
const caps = LANDS.filter((l) => l.capital);
if (caps.length !== 8 || new Set(caps.map((l) => l.capital)).size !== 8) fail(`capitals: ${caps.map((l) => l.capital).join(',')}`);
for (const l of caps) if (l.owner !== l.capital) fail(`${l.id}: capital of ${l.capital} but owned by ${l.owner}`);
const ids = [...LANDS.map((l) => l.id), ...SEAS.map((s) => s.id)];
if (new Set(ids).size !== ids.length) fail('duplicate zone ids');
const has = (a, b) => ADJ[a]?.includes(b);
const spot = [
  ['germany', 'poland'], ['low-countries', 'france'], ['alaska', 'british-columbia'], ['alaska', 'northwest-territories'],
  ['eastern-us', 'central-us'], ['alexandria', 'cyrenaica'], ['manchuria', 'korea'],
];
for (const [a, b] of spot) if (!b || !has(a, b)) fail(`spot check: ${a} – ${b} not adjacent`);
for (const c of CANALS) {
  if (!has(c.seas[0], c.seas[1])) fail(`canal ${c.id}: seas not adjacent`);
  for (const l of c.control) if (!landIndex.has(l)) fail(`canal ${c.id}: unknown control ${l}`);
  for (const l of c.control) for (const s of c.seas) if (!has(l, s)) warn(`canal ${c.id}: ${l} does not touch ${s}`);
}
// islands that are land-adjacent to something only through EXTRA_ADJ are fine; report island land links for review
const islandish = LANDS.filter((l, i) => pieces[i].length && pieces[i].every((p) => polyArea(p) < 4000)).map((l) => l.id);

// ------------------------------------------------------------------ 9. write
const json = JSON.stringify(geometry);
fs.mkdirSync(path.join(ROOT, 'public/data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'public/data/geometry.json'), json);
const adjSrc = '// Generated by tools/build-map.mjs — do not edit. Symmetric; includes canal sea pairs.\nexport const ADJ = {\n' +
  Object.entries(ADJ).map(([k, v]) => `  '${k}': [${v.map((x) => `'${x}'`).join(', ')}],`).join('\n') + '\n};\n';
fs.writeFileSync(path.join(ROOT, 'public/engine/data/adjacency.js'), adjSrc);

console.log(`\nlands ${LANDS.length}, seas ${SEAS.length}, geometry.json ${(json.length / 1e6).toFixed(2)} MB`);
console.log('income:', Object.entries(totals).map(([p, v]) => `${p} ${v}`).join(', '));
console.log(`factories ${LANDS.filter((l) => l.factory).length} (major ${LANDS.filter((l) => l.factory === 'major').length}), airbases ${LANDS.filter((l) => l.airbase).length}, navalbases ${LANDS.filter((l) => l.navalbase).length}`);
if (process.argv.includes('--verbose')) {
  for (const z of ZONES) console.log(z.id.padEnd(26), 'area', Math.round(z.area || 0), 'px', pixelCount[zi.get(z.id)], 'adj', ADJ[z.id].join(' '));
  console.log('small (island-like) lands:', islandish.join(' '));
}
for (const w of warnings) console.log('WARN', w);
for (const e of errors) console.log('FAIL', e);
if (errors.length) { console.log(`\n${errors.length} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
