// App icons for installing the game (manifest.webmanifest, index.html), drawn from the favicon's mark:
// a "GF" stencil on a brass plate with clipped corners, on the dark board colour (2026-12-22, picked from
// ChatGPT's concepts). Run: node tools/build-icons.mjs
//   icon-192.png, icon-512.png   the favicon as it is (rounded tile)
//   icon-maskable-512.png        a full tile with the mark inside the safe circle, for systems that crop icons
//   apple-touch-icon.png (180)   a full tile, which phones round off themselves
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const art = (p) => new URL(`../public/art/${p}`, import.meta.url);
const favicon = readFileSync(art('favicon.svg'), 'utf8');
const tile = favicon.match(/<rect [^>]*fill="([^"]+)"/)[1];
const mark = favicon.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect [^>]*\/>/, '');

/** The mark on a full tile, scaled about the centre (the maskable safe zone is a circle of 40% of the size). */
const fullTile = (scale) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${tile}"/>`
  + `<g transform="translate(16 16) scale(${scale}) translate(-16 -16)">${mark}</g></svg>`;

const png = (svg, size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
const out = [
  ['icon-192.png', favicon, 192],
  ['icon-512.png', favicon, 512],
  ['icon-maskable-512.png', fullTile(0.72), 512], // the plate's corners stay inside the safe circle
  ['apple-touch-icon.png', fullTile(0.9), 180],
];
for (const [name, svg, size] of out) {
  writeFileSync(art(name), png(svg, size));
  console.log(`public/art/${name}  ${size}x${size}`);
}
