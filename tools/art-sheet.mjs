// Builds a contact sheet of the placeholder art: every unit symbol in every nation colour,
// plus each at map size (28 px wide). Nation badges are drawn in code (public/js/ui.js emblem).
//   node tools/art-sheet.mjs  ->  tools/out/art-sheet.svg, tools/out/art-sheet.png
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { UNITS, TYPES } from '../public/engine/units.js';
import { POWERS, ORDER } from '../public/engine/powers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tools', 'out');

// Pull the <symbol> elements out of a sprite file, keyed by id.
function symbols(file) {
  const src = readFileSync(join(root, file), 'utf8');
  const map = new Map();
  for (const m of src.matchAll(/<symbol\b[^>]*\bid="([^"]+)"[\s\S]*?<\/symbol>/g)) map.set(m[1], m[0]);
  return map;
}

const units = symbols('public/art/units.svg');

const MARKERS = [
  ['factory-major', 'Major Factory'],
  ['factory-minor', 'Minor Factory'],
  ['airbase', 'Air Base'],
  ['navalbase', 'Naval Base'],
  ['capital', 'Capital'],
  ['vc', 'Victory City'],
];
const rows = [...TYPES.map((t) => [t, UNITS[t].name, UNITS[t].kind]), ...MARKERS.map(([t, n]) => [t, n, 'marker'])];
const missing = [
  ...rows.map(([t]) => `u-${t}`).filter((id) => !units.has(id)),
];
if (missing.length) {
  console.error('Missing symbols:', missing.join(', '));
  process.exit(1);
}

// Layout
const LABEL = 150, CELL_W = 92, CELL_H = 62, ART_W = 80, ART_H = 50;
const SMALL_COLS = ['germany', 'japan', 'uk', 'france'];
const SMALL_W = 44, SMALL_ART = 28;
const TOP = 70;
const gridW = LABEL + ORDER.length * CELL_W;
const width = gridW + 20 + SMALL_COLS.length * SMALL_W + 20;
const height = TOP + rows.length * CELL_H + 20;

const BG = { land: '#d9cbb0', air: '#cfd8df', sea: '#557ea6', marker: '#d9cbb0' };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const out = [];
out.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, Helvetica, sans-serif">`);
out.push('<defs>', ...units.values(), '</defs>');
out.push(`<rect width="${width}" height="${height}" fill="#f3eee4"/>`);
out.push(`<text x="16" y="30" font-size="20" font-weight="bold" fill="#222">Global Front 1940: placeholder art sheet</text>`);
out.push(`<text x="16" y="50" font-size="12" fill="#555">public/art/units.svg. Right-hand columns show symbols at map size (${SMALL_ART} px wide).</text>`);

// Column headers
ORDER.forEach((p, i) => {
  const x = LABEL + i * CELL_W + CELL_W / 2;
  out.push(`<text x="${x}" y="${TOP - 6}" font-size="11" text-anchor="middle" fill="#333">${esc(POWERS[p].name)}</text>`);
});
SMALL_COLS.forEach((p, i) => {
  const x = gridW + 20 + i * SMALL_W + SMALL_W / 2;
  out.push(`<text x="${x}" y="${TOP - 6}" font-size="9" text-anchor="middle" fill="#333">${esc(POWERS[p].adj)}</text>`);
});

rows.forEach(([type, name, kind], r) => {
  const y = TOP + r * CELL_H;
  out.push(`<rect x="0" y="${y}" width="${width}" height="${CELL_H}" fill="${r % 2 ? '#ece5d6' : '#f3eee4'}"/>`);
  out.push(`<text x="16" y="${y + CELL_H / 2 + 4}" font-size="13" fill="#222">${esc(name)}</text>`);
  out.push(`<text x="16" y="${y + CELL_H / 2 + 18}" font-size="9" fill="#777">u-${type}</text>`);
  ORDER.forEach((p, i) => {
    const x = LABEL + i * CELL_W;
    out.push(`<rect x="${x + 2}" y="${y + 2}" width="${CELL_W - 4}" height="${CELL_H - 4}" rx="4" fill="${BG[kind]}"/>`);
    out.push(`<use href="#u-${type}" xlink:href="#u-${type}" x="${x + (CELL_W - ART_W) / 2}" y="${y + (CELL_H - ART_H) / 2}" width="${ART_W}" height="${ART_H}" color="${POWERS[p].color}"/>`);
  });
  SMALL_COLS.forEach((p, i) => {
    const x = gridW + 20 + i * SMALL_W;
    const h = (SMALL_ART * 40) / 64;
    out.push(`<rect x="${x + 2}" y="${y + 2}" width="${SMALL_W - 4}" height="${CELL_H - 4}" rx="4" fill="${BG[kind]}"/>`);
    out.push(`<use href="#u-${type}" xlink:href="#u-${type}" x="${x + (SMALL_W - SMALL_ART) / 2}" y="${y + (CELL_H - h) / 2}" width="${SMALL_ART}" height="${h}" color="${POWERS[p].color}"/>`);
  });
});

out.push('</svg>');

mkdirSync(outDir, { recursive: true });
const svg = out.join('\n');
writeFileSync(join(outDir, 'art-sheet.svg'), svg);
const png = new Resvg(svg, {
  background: '#f3eee4',
  fitTo: { mode: 'zoom', value: Number(process.env.ZOOM ?? 1) },
  font: { loadSystemFonts: true, defaultFontFamily: 'Arial' },
}).render().asPng();
writeFileSync(join(outDir, 'art-sheet.png'), png);
console.log(`Wrote tools/out/art-sheet.svg and tools/out/art-sheet.png (${width}x${height}, ${rows.length} unit rows)`);
