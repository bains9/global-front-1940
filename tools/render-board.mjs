// Render the board the way the game draws it (not the debug colours of tools/preview.mjs).
//   node tools/render-board.mjs            -> tools/out/board-world.png, board-europe.png, board-pacific.png
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { LANDS, SEAS } from '../public/engine/data/territories.js';
import { POWERS, NEUTRAL_COLORS } from '../public/engine/powers.js';

const reliefFile = new URL('./out/relief.png', import.meta.url); // written by tools/build-relief.py
const relief = fs.existsSync(reliefFile) ? `data:image/png;base64,${fs.readFileSync(reliefFile).toString('base64')}` : null;
const g = JSON.parse(fs.readFileSync(new URL('../public/data/geometry.json', import.meta.url), 'utf8'));
const W = g.width, H = g.height;
const seaIds = new Set(SEAS.map((s) => s.id));
const land = new Map(LANDS.map((l) => [l.id, l]));

export const LOOK = {
  water: '#5b8cb6',          // one colour for every sea zone and lake
  seaLine: 'rgba(22,48,74,.5)',
  coast: '#16324a',          // outline where land meets water
  border: '#24292d',         // borders between territories
  ice: '#eef2f4',
};
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const fillOf = (l) => (l?.owner ? POWERS[l.owner].color : NEUTRAL_COLORS[l?.neutral] ?? NEUTRAL_COLORS.strict);

// Miller projection used by the map build: lat -58..84 across the height, lon -169 at x=0.
const millerY = (lat) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * (lat * Math.PI / 180)));
const K = W / (2 * Math.PI);
const toXY = (lon, lat) => [((lon + 169 + 360) % 360) / 360 * W, (millerY(84) - millerY(lat)) * K];

function svg([x0, y0, x1, y1], px) {
  const parts = [];
  const landPaths = [], seaPaths = [];
  for (const [id, z] of Object.entries(g.zones)) (seaIds.has(id) ? seaPaths : landPaths).push([id, z]);
  parts.push(`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="${LOOK.water}"/>`);
  for (const [, z] of seaPaths) parts.push(`<path d="${z.path}" fill="${LOOK.water}" stroke="${LOOK.seaLine}" stroke-width="1"/>`);
  if (g.lakes) parts.push(`<path d="${g.lakes}" fill="${LOOK.water}"/>`);
  // coast: a wide dark stroke under the land fills leaves an outline only where land meets water
  for (const [, z] of landPaths) parts.push(`<path d="${z.path}" fill="none" stroke="${LOOK.coast}" stroke-width="2.4" stroke-linejoin="round"/>`);
  if (g.islets) parts.push(`<path d="${g.islets}" fill="none" stroke="${LOOK.coast}" stroke-width="2"/>`);
  for (const [id, z] of landPaths) parts.push(`<path d="${z.path}" fill="${fillOf(land.get(id))}" stroke="${LOOK.border}" stroke-width=".7" stroke-linejoin="round"/>`);
  if (g.islets) parts.push(`<path d="${g.islets}" fill="#cbbd9a"/>`);
  if (relief) parts.push(`<image href="${relief}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>`);
  if (g.lakes) parts.push(`<path d="${g.lakes}" fill="${LOOK.water}" stroke="${LOOK.coast}" stroke-width=".8"/>`);
  if (g.ice) parts.push(`<path d="${g.ice}" fill="${LOOK.ice}" stroke="#b9c6cf" stroke-width=".8"/>`);
  for (const [id, z] of seaPaths) {
    const [ax, ay] = z.anchor;
    parts.push(`<text x="${ax}" y="${ay + 3}" font-family="Arial" font-weight="700" font-size="9" fill="rgba(18,40,62,.7)" text-anchor="middle">${id.replace(/^\D+/, '')}</text>`);
  }
  for (const [id, z] of landPaths) {
    const l = land.get(id);
    if (!l) continue;
    const [ax, ay] = z.anchor;
    parts.push(`<text x="${ax}" y="${ay}" font-family="Arial" font-weight="700" font-size="6" fill="#111" stroke="rgba(255,255,255,.6)" stroke-width="1.4" paint-order="stroke" text-anchor="middle">${esc(l.name)}</text>`);
  }
  const body = parts.join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" width="${px}" height="${Math.round(px * (y1 - y0) / (x1 - x0))}">${body}</svg>`;
}

function box(lon0, lat0, lon1, lat1) {
  const [a, b] = toXY(lon0, lat0), [c, d] = toXY(lon1, lat1);
  return [a, b, c, d];
}
const out = (name, view, px) => {
  fs.writeFileSync(new URL(`./out/${name}.png`, import.meta.url), new Resvg(svg(view, px), { font: { loadSystemFonts: true } }).render().asPng());
  console.log(`tools/out/${name}.png`);
};
out('board-world', [0, 0, W, H], 2400);
out('board-europe', box(-26, 72, 52, 26), 1800);
out('board-pacific', box(95, 50, 180, -20), 1800);
