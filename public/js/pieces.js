// Plastic game pieces: one grey atlas (tools/cut-pieces.py), tinted per nation in a canvas and cached.
import { POWERS } from '../engine/powers.js';

const NEUTRAL = '#c9bc98';
const SCALE = 0.75; // atlas cells are 256x192; 192x144 is sharp up to ~96 CSS px on a 2x screen
const RIM = 16;     // px of margin round each piece: a dark rim, then a thin ivory hairline outside it,
const RIM_COLOR = '#121417'; // so a piece stands out on land of its own colour, light or dark
const HAIRLINE = 'rgba(239, 230, 207, 0.9)';
let atlas = null;
let meta = null;
const cache = new Map();

export async function loadPieces() {
  const [m, img] = await Promise.all([
    fetch('/art/pieces.json').then((r) => { if (!r.ok) throw new Error('no pieces'); return r.json(); }),
    new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = '/art/pieces.webp'; }),
  ]);
  meta = m;
  atlas = img;
}

export const hasPiece = (type) => !!atlas && meta.order.includes(type);

/** The picture on `canvas` under a short address of its own. As a data: URL every piece on the map carried the
 *  whole picture as text in its `href`, 46,000 characters each and some 600 of them zoomed in on Europe. An ad
 *  blocker tests every `href` on a page against its list each time the page is restyled, so in a browser that
 *  runs one every box, drag and redraw cost a quarter second (2026-12-28: 187 ms for 500 such pictures, 2 ms
 *  with short addresses). One address is made for each piece and colour and kept as long as the page is open. */
function address(canvas) {
  const data = canvas.toDataURL('image/png');
  const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
}

/** A short address of `type` in `owner`'s colour, or null before the atlas loads. */
export function pieceURL(type, owner) {
  if (!hasPiece(type)) return null;
  const color = POWERS[owner]?.color ?? NEUTRAL;
  const key = `${type}|${color}`;
  let url = cache.get(key);
  if (url) return url;
  const i = meta.order.indexOf(type);
  const [cw, ch] = meta.cell;
  const sx = (i % meta.cols) * cw, sy = Math.floor(i / meta.cols) * ch;
  const w = Math.round(cw * SCALE), h = Math.round(ch * SCALE);
  const iw = w - 2 * RIM, ih = h - 2 * RIM; // the piece, inset so its rim fits inside the image
  const canvas = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const tint = canvas(), t = tint.getContext('2d');
  t.drawImage(atlas, sx, sy, cw, ch, RIM, RIM, iw, ih);
  t.globalCompositeOperation = 'multiply';
  t.fillStyle = color;
  t.fillRect(0, 0, w, h);
  t.globalCompositeOperation = 'destination-in';
  t.drawImage(atlas, sx, sy, cw, ch, RIM, RIM, iw, ih);
  const silhouette = (fill) => {
    const c = canvas(), r = c.getContext('2d');
    r.drawImage(tint, 0, 0);
    r.globalCompositeOperation = 'source-in';
    r.fillStyle = fill;
    r.fillRect(0, 0, w, h);
    return c;
  };
  const ring = (img, rad) => { for (let a = 0; a < 16; a++) o.drawImage(img, Math.cos(a * Math.PI / 8) * rad, Math.sin(a * Math.PI / 8) * rad); };
  const out = canvas(), o = out.getContext('2d');
  ring(silhouette(HAIRLINE), RIM * 0.95);
  ring(silhouette(RIM_COLOR), RIM * 0.6);
  o.drawImage(tint, 0, 0);
  url = address(out);
  cache.set(key, url);
  return url;
}
