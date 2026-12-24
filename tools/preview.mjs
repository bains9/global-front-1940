// Renders the generated board for a visual check.
//   npm run preview  →  tools/out/preview.svg, preview.png (full map, 4000 px) and 2× crops of Europe, East Asia/Pacific, the Americas.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { LANDS, SEAS } from '../public/engine/data/territories.js';
import { POWERS, NEUTRAL_COLORS } from '../public/engine/powers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools/out');
fs.mkdirSync(OUT, { recursive: true });
const geo = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geometry.json'), 'utf8'));
let SETUP = [];
try { ({ SETUP } = await import('../public/engine/data/setup.js')); } catch { /* no setup yet */ }
const { width: W, height: H } = geo;
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// The board's look (matches the Political skin in public/js/board.js and tools/render-board.mjs):
// one water colour for every sea zone and lake, thin sea-zone lines, owner-coloured land with a dark coast.
const LOOK = {
  water: '#5b8cb6', seaLine: 'rgba(22,48,74,.5)', coast: '#16324a', border: '#24292d', ice: '#eef2f4', islet: '#cbbd9a',
};
const fillOf = (l) => (l.owner ? POWERS[l.owner].color : NEUTRAL_COLORS[l.neutral]);
const star = (x, y, r) => {
  const p = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    p.push(`${(x + rr * Math.cos(a)).toFixed(1)},${(y + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${p.join(' ')}" fill="#ffd21f" stroke="#5a4500" stroke-width="0.35"/>`;
};

function mapLayer() {
  const s = [];
  s.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${LOOK.water}"/>`);
  for (const sea of SEAS) {
    const z = geo.zones[sea.id];
    if (z) s.push(`<path d="${z.path}" fill="${LOOK.water}" stroke="${LOOK.seaLine}" stroke-width="1" stroke-linejoin="round"/>`);
  }
  // a wide dark stroke under the land fills shows only where land meets water
  for (const l of LANDS) if (geo.zones[l.id]) s.push(`<path d="${geo.zones[l.id].path}" fill="none" stroke="${LOOK.coast}" stroke-width="2.4" stroke-linejoin="round"/>`);
  s.push(`<path d="${geo.islets}" fill="none" stroke="${LOOK.coast}" stroke-width="2" stroke-linejoin="round"/>`);
  for (const l of LANDS) {
    const z = geo.zones[l.id];
    if (!z) continue;
    s.push(`<path d="${z.path}" fill="${fillOf(l)}" stroke="${LOOK.border}" stroke-width="0.7" stroke-linejoin="round" fill-rule="evenodd"/>`);
  }
  s.push(`<path d="${geo.islets}" fill="${LOOK.islet}" fill-rule="evenodd"/>`);
  s.push(`<path d="${geo.lakes}" fill="${LOOK.water}" stroke="${LOOK.coast}" stroke-width="0.8" fill-rule="evenodd"/>`);
  s.push(`<path d="${geo.ice}" fill="${LOOK.ice}" fill-rule="evenodd"/>`);
  // labels
  for (const sea of SEAS) {
    const z = geo.zones[sea.id];
    if (!z) continue;
    const [x, y] = z.anchor;
    s.push(`<text x="${x}" y="${y + 2}" font-size="6" text-anchor="middle" fill="rgba(18,40,62,.7)" font-weight="bold" font-family="Arial">${sea.id.slice(2)}</text>`);
  }
  for (const l of LANDS) {
    const z = geo.zones[l.id];
    if (!z) continue;
    const [x, y] = z.anchor;
    if (z.hit) s.push(`<circle cx="${x}" cy="${y}" r="${z.hit}" fill="none" stroke="#ffffff" stroke-width="0.3" stroke-dasharray="1 1"/>`);
    const dark = l.owner && ['ussr', 'germany', 'italy', 'china', 'france', 'usa', 'anzac'].includes(l.owner);
    const col = dark ? '#f4f1ea' : '#1d1d1d';
    s.push(`<text x="${x}" y="${y - 0.5}" font-size="3.6" text-anchor="middle" fill="${col}" font-family="Arial">${esc(l.name)}</text>`);
    s.push(`<text x="${x}" y="${y + 3.8}" font-size="3.6" text-anchor="middle" fill="${col}" font-family="Arial" font-weight="bold">${l.value}${l.factory ? (l.factory === 'major' ? ' ■' : ' □') : ''}</text>`);
    if (l.vc) s.push(star(x, y - 6.5, 2.6));
  }
  // setup markers (small unit counts)
  for (const [zone, power, units] of SETUP) {
    const z = geo.zones[zone];
    if (!z) continue;
    const n = Object.values(units).reduce((a, b) => a + b, 0);
    const [x, y] = z.anchor;
    s.push(`<circle cx="${x + 7}" cy="${y + 6}" r="2.6" fill="${POWERS[power].color}" stroke="#000" stroke-width="0.3"/><text x="${x + 7}" y="${y + 7.2}" font-size="3" text-anchor="middle" fill="#fff" font-family="Arial">${n}</text>`);
  }
  return s.join('\n');
}

const body = mapLayer();
const svg = (vx, vy, vw, vh) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">
<defs><g id="map">${body}</g></defs>
<use xlink:href="#map" x="0"/><use xlink:href="#map" x="${-W}"/><use xlink:href="#map" x="${W}"/>
</svg>`;
fs.writeFileSync(path.join(OUT, 'preview.svg'), svg(0, 0, W, H));

const xOf = (lon) => (((lon + 169) % 360) + 360) % 360 / 360 * W;
const K = W / (2 * Math.PI);
const yTop = K * 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * (84 * Math.PI) / 180));
const yOf = (lat) => yTop - K * 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * (lat * Math.PI) / 180));
const crop = (lon0, lat1, lon1, lat0) => {
  const x0 = xOf(lon0);
  let x1 = xOf(lon1);
  if (x1 <= x0) x1 += W;
  return [x0, yOf(lat1), x1 - x0, yOf(lat0) - yOf(lat1)];
};
const renders = {
  preview: [[0, 0, W, H], 1],
  'preview-europe': [crop(-25, 72, 52, 28), 2],
  'preview-asia-pacific': [crop(88, 60, -150, -50), 2],
  'preview-americas': [crop(-170, 75, -30, -58), 2],
  'preview-africa-mideast': [crop(-20, 42, 80, -38), 2],
};
for (const [name, [[vx, vy, vw, vh], scale]] of Object.entries(renders)) {
  if (only.length && !only.some((o) => name.includes(o))) continue;
  const r = new Resvg(svg(vx, vy, vw, vh), {
    fitTo: { mode: 'width', value: Math.round(vw * scale) },
    font: { loadSystemFonts: true, defaultFontFamily: 'Arial' },
  });
  fs.writeFileSync(path.join(OUT, name + '.png'), r.render().asPng());
  console.log('wrote', path.join(OUT, name + '.png'));
}
