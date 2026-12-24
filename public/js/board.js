// The board: an SVG world that pans, zooms and wraps sideways. Three map skins.
import { s, h } from './ui.js';
import { ORDER, POWERS, NEUTRAL_COLORS } from '../engine/powers.js';
import { zone, isSeaZone, zoneName, canals } from '../engine/map.js';
import { capitalFor, landStatus } from '../engine/state.js';
import { getRules } from '../engine/rules.js';
import { kamikazesLeft } from '../engine/combat.js';
import { convoyRaids } from '../engine/convoy.js';
import { LANDS } from '../engine/board.js';
import { burmaRoadOpen } from '../engine/bonuses.js';
import { pieceURL } from './pieces.js';
import { edgePush, pointedAt } from './drag.js';

let geoPromise = null;
export function loadGeometry() {
  geoPromise ??= fetch('/data/geometry.json').then((r) => {
    if (!r.ok) throw new Error('Map data missing');
    return r.json();
  });
  return geoPromise;
}

// ---------- skins ----------
const mix = (a, b, t) => {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
/** Land's own colour, before a skin tints it. */
const landColor = (owner, neutral) => (owner ? POWERS[owner].land ?? POWERS[owner].color : NEUTRAL_COLORS[neutral] ?? NEUTRAL_COLORS.strict);

export const SKINS = {
  // ChatGPT's vintage terrain with its nation colours taken out (tools/build-terrain.py): water, relief, borders and
  // ice come from the picture, and each owner's colour is multiplied over the land, so the relief shows through.
  vintage: {
    // the picture has its own coasts, borders and sea lines: ours only sharpen them when zoomed in
    name: 'Vintage', terrain: '/art/terrain.webp', ocean: '#2c5668', seaLine: 'rgba(205,218,218,.2)', lake: '#2c5668', coast: 'rgba(36,46,50,.45)', islet: 'none', relief: 0, ice: '#e0e0d8', border: 'rgba(44,42,38,.5)',
    label: '#121416', halo: 'rgba(255,255,255,.6)', seaLabel: 'rgba(212,226,231,.9)',
    land: (owner, neutral) => mix(landColor(owner, neutral), '#ffffff', 0.1),
  },
  political: {
    name: 'Political', ocean: '#5b8cb6', seaLine: 'rgba(22,48,74,.5)', lake: '#5b8cb6', coast: '#16324a', islet: '#cbbd9a', relief: 1, ice: '#eef2f4', border: '#24292d',
    label: '#121416', halo: 'rgba(255,255,255,.55)', seaLabel: 'rgba(10,28,48,.92)',
    land: landColor,
  },
  parchment: {
    name: 'Parchment', ocean: '#97abb0', seaLine: 'rgba(60,72,76,.5)', lake: '#97abb0', coast: '#3d4c50', islet: '#ddd0ae', relief: 0.8, ice: '#f2eee2', border: '#4d3a28',
    label: '#33241a', halo: 'rgba(240,230,205,.75)', seaLabel: 'rgba(38,46,50,.92)',
    land: (owner, neutral) => mix(landColor(owner, neutral), '#eadfc1', 0.52),
  },
};

// Territory markers (drawMarkers): the panels' paper white for factories, dimmer for bases.
const MARK = { ink: '#ebe5d3', dim: '#b8b19b' };
// where each marker's art lies across its 64-wide symbol in art/units.svg, so the row packs the icons snugly
const MARK_SPAN = { capital: [10.6, 52.6], 'factory-major': [3, 61], 'factory-minor': [14, 50], airbase: [1, 63], navalbase: [11.2, 52.8] };

/** Written under the name of land no power holds: what it is, where that isn't plain neutral (landStatus()). */
const LAND_NOTES = { impassable: '(Impassable)', allies: '(Pro-Allies)', axis: '(Pro-Axis)', dutch: '(Dutch)' };

/** The zone under the pointer. Where small islands' click targets overlap (Guam and the Marianas), it is the one whose centre is nearest. */
function zoneUnder(target, { clientX: x, clientY: y }) {
  if (!target.classList?.contains('hit')) return target.closest?.('[data-z]')?.dataset.z ?? null;
  const off = (el) => { const r = el.getBoundingClientRect(); return Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y); };
  const under = document.elementsFromPoint(x, y).filter((el) => el.matches('circle.hit'));
  return (under.length ? under.reduce((a, b) => (off(b) < off(a) ? b : a)) : target).dataset.z;
}

/** The victory city in a territory. */
const cityOf = (id) => zone(id).vc ?? zone(id).pointCity;

/** A canal's lock, drawn along x: a pale-cased channel with a pair of gates. It keeps its screen size, so it shows at every zoom. */
const canalLock = () => [
  s('rect', { x: -13, y: -5.5, width: 26, height: 11, rx: 2, class: 'canal-bank' }), s('rect', { x: -12, y: -3, width: 24, height: 6, class: 'canal-water' }),
  s('path', { d: 'M-7 -3L-4.6 0L-7 3M4.6 -3L7 0L4.6 3', class: 'canal-gate' })];
// Where a canal's name goes, best first: [x, y] of the text from the lock, its anchor, and which way its box runs.
const CANAL_SIDES = { panama: ['below', 'left', 'right', 'above'], suez: ['right', 'left', 'above', 'below'] };
const CANAL_AT = { below: [0, 32, 'middle'], above: [0, -22, 'middle'], right: [18, 4.4, 'start'], left: [-18, 4.4, 'end'] };

/** Is this a capital in this game: a power's own, or the seat of one of its treasuries (Calcutta, where the UK has two)? */
export const isCapital = (st, id) => !!zone(id).capital || !!(st && ORDER.some((p) => capitalFor(st, p, id)));
/** The line under a sea's name: its number. */
export const seaSub = (id) => `SZ ${id.replace(/^sz/, '')}`;

/**
 * The symbols the printed map puts on its sea zones, where this game's rules use them: Map<zone, marks>, a mark being
 * { kind: 'kamikaze', left: Japan's strikes, locked: not open yet } or { kind: 'convoy', raided: the powers whose income
 * enemy ships there threaten now }.
 */
export function seaMarks(st) {
  const out = new Map();
  if (!st) return out;
  const R = getRules(st), raided = {};
  for (const p of ORDER) if (st.powers[p]) for (const r of convoyRaids(st, p)) (raided[r.zone] ??= []).push(p);
  for (const id in st.zones) {
    const z = zone(id), marks = [];
    if (z?.kamikaze && R.kamikazes) marks.push({ kind: 'kamikaze', left: kamikazesLeft(st), locked: !!R.kamikazeLocked && !st.kamikazeOpen });
    if (z?.convoy && R.convoys) marks.push({ kind: 'convoy', raided: raided[id] ?? [] });
    if (marks.length) out.set(id, marks);
  }
  return out;
}

/** What a symbol shows, in words; `adj` gives a power's adjective ("British"). */
export const markText = (m, adj) => (m.kind === 'convoy'
  ? `Convoy zone${m.raided.length ? `: enemy ships threaten ${m.raided.map(adj).join(' and ')} income` : ''}`
  : `Kamikaze zone: ${m.locked ? 'not open yet' : `${m.left || 'no'} strike${m.left === 1 ? '' : 's'} left`}`);

// Their plates, in screen pixels: how wide each is (Japan's strikes are counted beside the plane), how high, and the gap between two.
const SEA_MARK = { kamikaze: 38, convoy: 32, h: 18, gap: 3 };
const SEA_ART = { // the plane is in a dive; the ship is a freighter with its masts and funnel
  kamikaze: ['translate(12.5,9.2) rotate(180) scale(.82)', 'M0 -9.5C1.7 -9.5 2.3 -7.8 2.3 -6V-4.6L10.4 -3C11.4 -2.7 11.4 1 10.4 1.2L2 1.8L1.5 5.6L4.4 6.4C5 6.6 5 9 4.4 9.2H-4.4C-5 9 -5 6.6 -4.4 6.4L-1.5 5.6L-2 1.8L-10.4 1.2C-11.4 1 -11.4 -2.7 -10.4 -3L-2.3 -4.6V-6C-2.3 -7.8 -1.7 -9.5 0 -9.5Z'],
  convoy: ['translate(16,9.8)', 'M-12.6 .4L-9.4 1.4H9.6L12.6 .2L10.2 5.8H-10.4ZM-3.6 .6V-3.4H3.8V.6ZM-1.4 -4.2V-7.4H1.6V-4.2ZM-8.2 .6V-6H-6.9V.6ZM7 .6V-6H8.3V.6Z'],
};
/** How much room a zone's symbols need, in screen pixels: [width, height], side by side or (`tall`) one above the other. */
const marksSize = (marks, tall) => (tall ? [Math.max(...marks.map((m) => SEA_MARK[m.kind])), marks.length * (SEA_MARK.h + SEA_MARK.gap) - SEA_MARK.gap]
  : [marks.reduce((w, m) => w + SEA_MARK[m.kind] + SEA_MARK.gap, -SEA_MARK.gap), SEA_MARK.h]);
/** A zone's symbols, centred on 0,0. */
function drawSeaMarks(marks, tall) {
  const [w, h] = marksSize(marks, tall);
  let x = -w / 2, y = -h / 2;
  return marks.map((m) => {
    const wide = SEA_MARK[m.kind], [place, d] = SEA_ART[m.kind], on = m.kind === 'convoy' ? m.raided.length > 0 : m.left > 0;
    const g = s('g', { class: `sea-mk ${m.kind}${on ? ' on' : ''}`, transform: `translate(${tall ? -wide / 2 : x},${y})` },
      s('rect', { width: wide, height: SEA_MARK.h, rx: 3.5, class: 'sea-mk-plate' }), s('path', { transform: place, d, class: 'sea-mk-art' }),
      m.kind === 'kamikaze' ? s('text', { x: 29.5, y: 13.4, class: 'sea-mk-n' }, m.locked ? '–' : m.left) : '');
    if (tall) y += SEA_MARK.h + SEA_MARK.gap; else x += wide + SEA_MARK.gap;
    return g;
  });
}

/** A victory city's red marker, as on the printed map: a square for a capital, a dot for any other city. `r` is half its width. */
const cityMark = (capital, x, y, r) => (capital
  ? s('rect', { x: x - r, y: y - r, width: r * 2, height: r * 2, class: 'city-mk' })
  : s('circle', { cx: x, cy: y, r: r * 1.1, class: 'city-mk' }));
// Where a city's name can sit around its marker, best first: the text's own place, and its box ([x, y] from the marker, for a name w wide).
const CITY_SIDES = {
  right: { x: 9, y: 4.6, anchor: 'start', box: () => [9, -7] },
  left: { x: -9, y: 4.6, anchor: 'end', box: (w) => [-9 - w, -7] },
  below: { x: 0, y: 18, anchor: 'middle', box: (w) => [-w / 2, 7] },
  above: { x: 0, y: -9, anchor: 'middle', box: (w) => [-w / 2, -20] },
};

// ---------- static mini map for the home screen ----------
export async function miniMap(el) {
  const g = await loadGeometry();
  const sk = SKINS.political;
  const x0 = (69 / 360) * g.width;
  const svg = s('svg', { viewBox: `0 0 ${g.width} ${g.height}`, preserveAspectRatio: 'xMidYMid slice' });
  const world = s('g', { transform: `translate(${-x0},0)` });
  for (const off of [0, g.width]) {
    const copy = s('g', { transform: `translate(${off},0)` });
    copy.append(s('rect', { width: g.width, height: g.height, fill: sk.ocean }));
    const coast = s('g', { fill: 'none', stroke: sk.coast, 'stroke-width': 2.4, 'stroke-linejoin': 'round' });
    const lands = s('g');
    for (const [id, z] of Object.entries(g.zones)) {
      const sea = isSeaZone(id);
      const l = sea ? null : LANDS.find((x) => x.id === id);
      if (sea) copy.append(s('path', { d: z.path, fill: sk.ocean, stroke: sk.seaLine, 'stroke-width': 0.8 }));
      else {
        coast.append(s('path', { d: z.path }));
        lands.append(s('path', { d: z.path, fill: sk.land(l?.owner, l?.impassable ? 'impassable' : l?.neutral), stroke: sk.border, 'stroke-width': 0.7 }));
      }
    }
    if (g.islets) coast.append(s('path', { d: g.islets, 'stroke-width': 2 }));
    if (g.islets) lands.append(s('path', { d: g.islets, fill: sk.islet, 'fill-rule': 'evenodd' }));
    copy.append(coast, lands, s('image', { href: '/art/relief.webp', width: g.width, height: g.height, preserveAspectRatio: 'none' }));
    if (g.lakes) copy.append(s('path', { d: g.lakes, fill: sk.lake }));
    if (g.ice) copy.append(s('path', { d: g.ice, fill: sk.ice }));
    world.append(copy);
  }
  svg.append(world);
  el.append(svg);
}

// Places the map can jump to: the territories and sea zones that must all be in view (none: the whole world).
export const REGIONS = {
  World: [],
  Europe: ['ireland', 'gibraltar', 'norway', 'moscow', 'caucasus', 'crete'],
  Africa: ['french-west-africa', 'tunisia', 'syria', 'ethiopia', 'south-africa'],
  Asia: ['west-india', 'kansu', 'manchuria', 'japan', 'philippines', 'malaya'],
  Pacific: ['japan', 'philippines', 'queensland', 'new-zealand', 'hawaii'],
  America: ['alaska', 'western-us', 'quebec', 'eastern-us', 'central-america'],
};

// ---------- the interactive board ----------
const MAX_K = 4.5; // deepest zoom; past this the terrain image (1 px per map unit) turns blocky

/** Is a point on the screen well inside a map of this size, and not at its very edge? */
export const inView = (at, { width, height }) => !!at && at.x > width * 0.08 && at.x < width * 0.92 && at.y > height * 0.1 && at.y < height * 0.9;

export class Board {
  /** `onGrab(zone, piece, touch)`: a press is being dragged; it gives what to carry (see `lift`), or null when the map moves instead. */
  constructor(container, { onClick, onHover, onGrab } = {}) {
    this.el = h('div.board');
    container.append(this.el);
    this.onClick = onClick;
    this.onHover = onHover;
    this.onGrab = onGrab;
    this.skin = localStorage.getItem('gf.skin') in SKINS ? localStorage.getItem('gf.skin') : 'vintage';
    this.cam = { k: 0.4, tx: 0, ty: 0 };
    this.ready = loadGeometry().then((g) => this.build(g));
    this.tip = h('div.tip.hidden');
    this.el.append(this.tip,
      h('div.regions', { role: 'group', 'aria-label': 'Jump to' },
        Object.entries(REGIONS).map(([name, zones]) => h('button', { title: `Show ${name}`, on: { click: () => this.show(zones) } }, name))),
      h('div.zoom-ctl',
        h('button', { title: 'Zoom in', 'aria-label': 'Zoom in', on: { click: () => this.zoomBy(1.4) } }, '+'),
        h('button', { title: 'Zoom out', 'aria-label': 'Zoom out', on: { click: () => this.zoomBy(1 / 1.4) } }, '−')));
    this.ro = new ResizeObserver(() => this.fit(false));
    this.ro.observe(this.el);
  }

  destroy() { this.ro.disconnect(); }

  build(g) {
    this.g = g;
    this.W = g.width; this.H = g.height;
    const svg = s('svg', { class: 'map' });
    const defs = s('defs');
    svg.append(defs);
    this.cameraG = s('g');
    svg.append(this.cameraG);
    const world = s('g', { class: 'world' });
    this.oceanRect = s('rect', { width: this.W, height: this.H });
    // a skin's picture of the whole world (water, relief, borders), under everything; loaded only if the skin has one
    const terrain = s('image', { x: 0, y: 0, width: this.W, height: this.H, class: 'terrain', preserveAspectRatio: 'none', 'pointer-events': 'none' });
    world.append(this.oceanRect, terrain);
    // Zones that cross the wrap reach past the map's edge on both sides. Each copy of the world shows only its own
    // width of them: painted by both copies, Alaska would get its colour twice.
    defs.append(s('clipPath', { id: 'one-world' }, s('rect', { width: this.W, height: this.H })));
    const own = { 'clip-path': 'url(#one-world)' };
    const seas = s('g', own), coast = s('g', { ...own, class: 'coast', fill: 'none', 'pointer-events': 'none', 'stroke-width': 2.4, 'stroke-linejoin': 'round' });
    const lands = s('g', { ...own, class: 'lands' }), labels = s('g', { class: 'labels' });
    for (const [id, z] of Object.entries(g.zones)) {
      const sea = isSeaZone(id);
      if (!sea) coast.append(s('path', { d: z.path })); // a wide stroke under the fills shows only where land meets water
      (sea ? seas : lands).append(s('path', { d: z.path, class: `z ${sea ? 'sea' : 'land'}`, 'data-z': id }));
      if (z.hit) lands.append(s('circle', { cx: z.anchor[0], cy: z.anchor[1], r: z.hit, fill: 'transparent', 'data-z': id, class: 'hit' }));
    }
    world.append(seas);
    // terrain shading (tools/build-relief.py) over the nation colours; water stays one flat colour
    const relief = s('image', { x: 0, y: 0, width: this.W, height: this.H, class: 'relief', preserveAspectRatio: 'none', 'pointer-events': 'none' });
    // small islands too minor to play: drawn as land, not clickable
    if (g.islets) coast.append(s('path', { d: g.islets, 'stroke-width': 2 }));
    const islets = g.islets ? s('path', { d: g.islets, class: 'islet', 'fill-rule': 'evenodd', 'pointer-events': 'none' }) : '';
    world.append(coast, lands, islets, relief);
    if (g.lakes) world.append(s('path', { d: g.lakes, class: 'lake', 'pointer-events': 'none' }));
    if (g.ice) world.append(s('path', { d: g.ice, class: 'ice', 'pointer-events': 'none' }));
    // The Burma Road: a red line on a pale casing, with a black stop in each territory it links (broken while the Axis hold one of them)
    if (g.road) {
      world.append(s('g', { class: 'road', 'pointer-events': 'none' },
        s('path', { d: g.road.path, class: 'road-case' }), s('path', { d: g.road.path, class: 'road-line' }),
        g.road.stops.map(([x, y]) => s('circle', { cx: x, cy: y, class: 'road-stop' })),
        s('text', { class: 'road-n' })));
    }
    // The canals: the channel at its real length, and the lock over the middle of it
    for (const c of g.canals ?? []) {
      const [[x0, y0], [x1, y1]] = [c.line[0], c.line.at(-1)], d = 'M' + c.line.map((p) => p.join(' ')).join('L');
      c.mid = [(x0 + x1) / 2, (y0 + y1) / 2];
      const turn = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
      world.append(s('g', { class: 'canal', 'data-canal': c.id, 'pointer-events': 'none' },
        s('path', { d, class: 'canal-case' }), s('path', { d, class: 'canal-line' }),
        s('g', { style: `transform: translate(${c.mid[0]}px, ${c.mid[1]}px) scale(calc(1.35 * var(--k1, 1))) rotate(${turn}deg)` }, canalLock()),
        s('g', { class: 'canal-at', style: `transform: translate(${c.mid[0]}px, ${c.mid[1]}px) scale(var(--k1, 1))` }, s('text', { class: 'road-n canal-n' }))));
    }
    // places in reach, and the one under units being dragged: on the land, so names and pieces stay clear of their colour
    world.append(s('g', { class: 'reaches', 'pointer-events': 'none' }), s('g', { class: 'aim', 'pointer-events': 'none' }), labels);
    for (const [id, z] of Object.entries(g.zones)) {
      const [x, y] = z.anchor;
      // Labels hold a fixed screen size (CSS scales them by --k1 = 1/zoom); placeLabels() hides any that collide.
      const zz = zone(id);
      if (isSeaZone(id)) {
        const num = id.replace(/^sz/, '');
        if (zz.name && zz.name !== id) {
          labels.append(s('text', { x, y, class: 'lbl sea-name', 'data-l': id }, zz.name,
            s('tspan', { x, dy: '1.25em', class: 'sea-sub' }, `SZ ${num}`)));
        } else labels.append(s('text', { x, y: y + 3, class: 'lbl sea-n', 'data-l': id }, num));
      } else {
        // the second line is what the land is, where no power holds it: placeLabels() fills it in
        labels.append(s('text', { x, y, dy: '-0.5em', class: 'lbl name', 'data-l': id }, zz.name, s('tspan', { x, dy: '1.1em', class: 'land-note' })));
      }
    }
    // victory cities: placeLabels() puts each marker and name where there's room
    const cities = s('g', { class: 'cities', 'pointer-events': 'none' });
    for (const id of Object.keys(g.cities ?? {})) {
      cities.append(s('g', { 'data-c': id, style: 'display: none' }, cityMark(!!zone(id).capital, 0, 0, 4.6), s('text', { class: 'city-n' }, cityOf(id))));
    }
    // the symbols of convoy and kamikaze zones: placeLabels() draws and places them
    const seaG = s('g', { class: 'sea-marks', 'pointer-events': 'none' }, Object.keys(g.zones).filter((id) => zone(id).convoy || zone(id).kamikaze)
      .map((id) => s('g', { 'data-m': id, style: 'display: none' })));
    this.markersG = s('g', { class: 'markers', 'pointer-events': 'none' });
    this.movesG = s('g', { class: 'moves', 'pointer-events': 'none' });
    this.unitsG = s('g', { class: 'units', 'pointer-events': 'none' });
    this.overG = s('g', { class: 'over', 'pointer-events': 'none' });
    world.append(seaG, this.markersG, cities, this.movesG, this.unitsG, this.overG, s('g', { class: 'risks', 'pointer-events': 'none' }));

    // two copies side by side make the world wrap
    this.copies = [world, world.cloneNode(true)];
    this.copies[1].setAttribute('transform', `translate(${this.W},0)`);
    this.cameraG.append(...this.copies);
    this.zoneEls = {};
    for (const c of this.copies) for (const el of c.querySelectorAll('[data-z]')) (this.zoneEls[el.dataset.z] ??= []).push(el);
    this.shapes = Object.fromEntries([...world.querySelectorAll('path[data-z]')].map((el) => [el.dataset.z, el]));
    this.layer = (cls) => this.copies.map((c) => c.querySelector(`g.${cls}`));

    this.svg = svg;
    this.el.prepend(svg);
    this.bindInput();
    this.fit(true);
    this.applySkin();
  }

  // ---------- camera ----------
  // the map always fills the board's height (it wraps sideways, so width never runs out)
  minK() { const r = this.el.getBoundingClientRect(); return Math.max(r.width / this.W, r.height / this.H); }
  fit(initial) {
    if (!this.g) return;
    const r = this.el.getBoundingClientRect();
    if (!r.width) return;
    if (initial) {
      this.cam.k = Math.max(this.minK(), r.width / (this.W * 0.62));
      const lon = -100, x0 = ((lon + 169) / 360) * this.W;
      this.cam.tx = -x0 * this.cam.k;
      this.cam.ty = -(this.H * 0.12) * this.cam.k;
    } else if (this.size) { // the middle of the view stays put when the board changes size
      const f = Math.max(this.cam.k, this.minK()) / this.cam.k;
      this.cam.tx = r.width / 2 - (this.size.w / 2 - this.cam.tx) * f;
      this.cam.ty = r.height / 2 - (this.size.h / 2 - this.cam.ty) * f;
    }
    this.size = { w: r.width, h: r.height };
    this.cam.k = Math.max(this.cam.k, this.minK());
    this.applyCam();
  }
  applyCam() {
    const r = this.el.getBoundingClientRect();
    const { k } = this.cam;
    const span = this.W * k;
    this.cam.tx = ((this.cam.tx % span) + span) % span - span; // keep the left edge inside copy 0
    const hh = this.H * k;
    this.cam.ty = hh <= r.height ? (r.height - hh) / 2 : Math.min(this.top ?? 0, Math.max(r.height - hh, this.cam.ty)); // `top`: pixels something else covers, so the map may slide down behind it
    this.cameraG.setAttribute('transform', `translate(${this.cam.tx},${this.cam.ty}) scale(${k})`);
    // stacks hold their screen size, then grow gently once the plastic pieces show (30 px at 1.8x, ~47 px at 4.5x)
    const grow = k > 1.8 ? Math.sqrt(k / 1.8) : 1;
    this.svg.style.setProperty('--ik', String(grow / k));
    this.onCam?.();
    this.svg.style.setProperty('--k1', String(1 / k));
    const lod = k < 1.0 ? 0 : k < 1.8 ? 1 : 2;
    const names = lod >= 1;
    if (lod !== this.lod) { this.lod = lod; this.svg.dataset.lod = lod; if (this.state) this.drawMarkers(); this.drawUnits(); }
    if (lod !== this.labelsAt?.lod || names !== this.labelsAt?.names) { this.labelsAt = { lod, names }; this.labelLod(); }
    // labels keep their screen size while the map scales, so who fits changes with zoom (not with panning)
    if (Math.abs(k - (this.placedAt ?? 0)) > 0.02 * k) this.queueLabels();
  }
  queueLabels() {
    if (this.labelRaf) return;
    this.labelRaf = requestAnimationFrame(() => { this.labelRaf = 0; this.placeLabels(); });
  }
  zoomAt(px, py, f) {
    const k0 = this.cam.k;
    const k1 = Math.min(MAX_K, Math.max(this.minK(), k0 * f));
    this.cam.tx = px - ((px - this.cam.tx) / k0) * k1;
    this.cam.ty = py - ((py - this.cam.ty) / k0) * k1;
    this.cam.k = k1;
    this.applyCam();
  }
  zoomBy(f) { const r = this.el.getBoundingClientRect(); this.zoomAt(r.width / 2, r.height / 2, f); }
  /** Where on the map's box each piece of the player to move is drawn: { zone, x, y }. */
  ownPieces() {
    const r = this.el.getBoundingClientRect();
    return [...this.el.querySelectorAll('.pc.own, .pc-disc.own')].map((el) => {
      const b = el.getBoundingClientRect();
      return { zone: el.closest('[data-z]')?.dataset.z, x: b.x + b.width / 2 - r.x, y: b.y + b.height / 2 - r.y };
    });
  }
  /** Move the map to a place only if it isn't in view already. */
  bringIntoView(id) { if (!inView(this.screenPos(id), this.el.getBoundingClientRect())) this.centerOn(id); }
  centerOn(id, k) {
    const z = this.g?.zones[id];
    if (!z) return;
    const r = this.el.getBoundingClientRect();
    if (k) this.cam.k = Math.max(this.minK(), k);
    this.cam.tx = r.width / 2 - z.anchor[0] * this.cam.k;
    this.cam.ty = r.height / 2 - z.anchor[1] * this.cam.k;
    this.applyCam();
  }

  /** Where a zone's anchor is on screen, in pixels from the map's corner: the copy of the world nearest the middle. */
  screenPos(id) {
    const z = this.g?.zones[id];
    return z ? this.toScreen(z.anchor) : null;
  }
  /** The same for any place on the map; `toMap` is the way back, from a point in the window. */
  toScreen([mx, my]) {
    const { k, tx, ty } = this.cam, span = this.W * k, mid = this.el.clientWidth / 2;
    let x = mx * k + tx;
    while (x + span / 2 < mid) x += span;
    while (x - span / 2 > mid) x -= span;
    return { x, y: my * k + ty };
  }
  toMap(clientX, clientY) {
    const r = this.el.getBoundingClientRect(), { k, tx, ty } = this.cam;
    return [(clientX - r.left - tx) / k, (clientY - r.top - ty) / k];
  }

  /** Light one zone up while its name is pointed at in the side panel; null puts it out. */
  point(id) {
    for (const el of this.zoneEls?.[this.pointed] ?? []) el.classList.remove('hl');
    this.pointed = id;
    for (const el of this.zoneEls?.[id] ?? []) el.classList.add('hl');
  }

  /** How much of the map `show` can have in view at most: [width, height], on the map's own scale. */
  room(top = 0) { const r = this.el.getBoundingClientRect(), k = this.minK(); return [(r.width - 90) / k, (r.height - top - 110) / k]; }
  /** Are all of these zones in view? */
  sees(ids) { const r = this.el.getBoundingClientRect(); return ids.every((id) => inView(this.screenPos(id), r)); }
  /** Fit these zones in view, no closer than `most` and clear of the `top` pixels something else covers, or the whole world when there are none. Zones past the map's edge are taken round it (Hawaii lies east of Japan). */
  show(ids, most = MAX_K, top = 0) {
    if (!this.g) return;
    const r = this.el.getBoundingClientRect();
    if (!ids.length) { this.zoomBy(this.minK() / this.cam.k); return; }
    const pts = ids.map((id) => this.g.zones[id].anchor), x0 = pts[0][0];
    const xs = pts.map(([x]) => (x < x0 - this.W / 2 ? x + this.W : x > x0 + this.W / 2 ? x - this.W : x)), ys = pts.map(([, y]) => y);
    const [l, rt, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    this.cam.k = Math.min(most, Math.max(this.minK(), Math.min((r.width - 90) / (rt - l), (r.height - top - 110) / (b - t))));
    this.cam.tx = r.width / 2 - ((l + rt) / 2) * this.cam.k;
    this.cam.ty = (r.height + top) / 2 - ((t + b) / 2) * this.cam.k;
    this.applyCam();
  }

  bindInput() {
    const el = this.el;
    const pts = new Map();
    let drag = null;
    const hideTip = () => { clearTimeout(this.tipTimer); this.tip.classList.add('hidden'); };
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      hideTip();
      const r = el.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
      if (this.carry) this.carryTo(this.carry.x, this.carry.y);
    }, { passive: false });
    // Units being carried are let go without a drop: Escape, a second finger, a release the page never saw.
    this.letGo = () => {
      if (!this.carry) return;
      const { cancel } = this.carry;
      this.setDown();
      if (drag) drag.over = true; // the rest of this press does nothing
      cancel?.();
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.zoom-ctl, .regions')) return;
      hideTip();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture(e.pointerId);
      this.letGo();
      const pc = e.target.closest?.('[data-u], .pc-disc'), touch = e.pointerType === 'touch';
      drag = { x: e.clientX, y: e.clientY, tx: this.cam.tx, ty: this.cam.ty, moved: 0, target: e.target, pinch: null, touch, main: e.button === 0,
        // a unit piece, or a whole stack drawn as one disc: a finger has to travel further to drag one, so a tap that slips still picks it
        piece: pc ? { type: pc.dataset.u ?? null, owner: pc.dataset.o } : null, slop: pc && touch ? 10 : 4 };
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        drag.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: this.cam.k };
        drag.moved = 99; // two fingers are never a click, however still they are held
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (drag && e.pointerType === 'mouse' && !e.buttons) { // the release never reached the map: stop dragging it along
        this.letGo();
        pts.clear(); drag = null;
        el.classList.remove('dragging');
      }
      if (drag && pts.has(e.pointerId)) {
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 2 && drag.pinch) {
          const [a, b] = [...pts.values()];
          const r = el.getBoundingClientRect();
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          this.zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, (drag.pinch.k * d / drag.pinch.d) / this.cam.k);
          drag.moved = 99;
          return;
        }
        if (this.carry) { this.carryTo(e.clientX, e.clientY); return; }
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
        if (drag.over) return;
        if (drag.moved > drag.slop) {
          // the first step of a drag settles it: units come along, or the map moves
          if (!drag.pans && !drag.pinch && drag.main) {
            const what = this.onGrab?.(zoneUnder(drag.target, { clientX: drag.x, clientY: drag.y }), drag.piece, drag.touch);
            if (what) { this.lift(what, drag, e); return; }
          }
          drag.pans = true;
          el.classList.add('dragging');
          this.cam.tx = drag.tx + dx; this.cam.ty = drag.ty + dy;
          this.applyCam();
          this.tip.classList.add('hidden');
        }
        return;
      }
      const z = zoneUnder(e.target, e);
      const at = { clientX: e.clientX, clientY: e.clientY };
      if (z !== this.hoverZ) {
        this.hoverZ = z; this.onHover?.(z);
        hideTip();
        if (z) this.tipTimer = setTimeout(() => { if (this.hoverZ === z) this.showTip(z, this.tipAt); }, 300);
      } else if (z && !this.tip.classList.contains('hidden')) this.showTip(z, at);
      this.tipAt = at;
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (!drag) return;
      el.classList.remove('dragging');
      if (this.carry) {
        const { zone: z, drop } = this.carry;
        if (e.type === 'pointerup') { drag.over = true; this.setDown(); drop(z, e); } else this.letGo();
      } else if (drag.moved <= drag.slop && pts.size === 0) {
        const z = zoneUnder(drag.target, e);
        const pc = drag.target.closest?.('[data-u]'); // a unit piece: its type and owner ride along with the territory
        this.onClick?.(z, e, pc ? { type: pc.dataset.u, owner: pc.dataset.o } : null);
      }
      if (pts.size === 0) drag = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', () => { hideTip(); this.hoverZ = null; this.onHover?.(null); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!this.carry && !drag?.touch) this.onClick?.(null, e); }); // a finger held still is about to drag
  }

  // ---------- units carried across the map ----------
  /**
   * Pick units up: a copy of them follows the pointer until they are dropped. `what` is the game's (game.js, grab):
   * `ghost`, the copy; `aim(zone)`, what dropping there would do, { kind: 'attack' | 'move' | 'no', text }, or null for
   * nothing; `drop(zone, e)`; and `cancel()`.
   */
  lift(what, from, e) {
    const tag = h('div.carry-tag'), el = h(`div.carry${from.touch ? '.touch' : ''}`, what.ghost, tag);
    this.carry = { ...what, el, tag, x0: from.x, y0: from.y, zone: undefined };
    this.tip.classList.add('hidden');
    this.el.append(el);
    this.el.classList.add('carrying');
    this.carryTo(e.clientX, e.clientY);
    const slide = () => { // held near the edge, the map moves along; not at the edge they were picked up beside
      const c = this.carry;
      if (c?.el !== el) return;
      const r = this.el.getBoundingClientRect(), push = edgePush(c.x - r.left, c.y - r.top, r.width, r.height);
      const [dx, dy] = [push[0] * (c.x - c.x0) < 0 ? push[0] : 0, push[1] * (c.y - c.y0) < 0 ? push[1] : 0];
      if (dx || dy) { this.cam.tx += dx; this.cam.ty += dy; this.applyCam(); this.carryTo(c.x, c.y); }
      requestAnimationFrame(slide);
    };
    requestAnimationFrame(slide);
  }
  /** Units dragged onto the map from the panel beside it: the same as `lift`, but the press isn't the map's own, so it is followed here to its end. */
  bring(what, e) {
    const id = e.pointerId, on = (x) => x.pointerId === id;
    const end = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); document.body.classList.remove('bringing'); };
    const move = (x) => { if (!on(x)) return; if (this.carry?.what !== what) end(); else this.carryTo(x.clientX, x.clientY); };
    const up = (x) => {
      if (!on(x)) return;
      end();
      if (this.carry?.what !== what) return; // let go with Escape
      const { zone: z } = this.carry;
      if (x.type === 'pointerup' && z) { this.setDown(); what.drop(z, x); } else this.letGo();
    };
    this.lift({ ...what, what }, { x: e.clientX, y: e.clientY, touch: false }, e);
    document.body.classList.add('bringing');
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  /** The copy goes to the pointer; the place under it is marked, and the tag beside it says what dropping there does. */
  carryTo(x, y) {
    const c = this.carry, r = this.el.getBoundingClientRect(), at = [x - r.left, y - r.top];
    c.x = x; c.y = y;
    c.el.style.transform = `translate(${at[0]}px, ${at[1]}px)`;
    c.el.classList.toggle('left', at[0] > r.width / 2);
    c.el.classList.toggle('low', at[1] < 130);
    // everything there down to the ground: units may stand partly over a neighbour, and the map's own buttons over anything
    const all = document.elementsFromPoint(x, y).filter((el) => this.svg.contains(el)), floor = all.findIndex((el) => el.matches('path.z'));
    const under = floor < 0 ? all : all.slice(0, floor + 1);
    const zones = [...new Set(under.map((el, i) => (i ? el.closest('[data-z]')?.dataset.z : zoneUnder(el, { clientX: x, clientY: y }))).filter(Boolean))];
    const z = pointedAt(zones, (id) => c.aim(id)?.kind !== 'no');
    if (z === c.zone) return;
    c.zone = z;
    const say = z ? c.aim(z) : null;
    c.tag.textContent = say?.text ?? '';
    c.tag.hidden = !say?.text;
    c.el.dataset.kind = say?.kind ?? '';
    this.aimAt(say ? z : null, say?.kind);
  }
  setDown() {
    this.carry?.el.remove();
    this.carry = null;
    this.el.classList.remove('carrying');
    this.aimAt(null);
  }
  /** Mark the place units would go: an 'attack', a plain 'move', or 'no' for one they can't. */
  aimAt(id, kind) {
    const z = this.g?.zones[id], g = s('g');
    if (z) g.append(s('path', { d: z.path, class: `aim-at ${kind}` }), z.hit ? s('circle', { cx: z.anchor[0], cy: z.anchor[1], r: z.hit, class: `aim-at ${kind}` }) : '');
    for (const [i, layer] of this.layer('aim').entries()) layer.replaceChildren(i ? g.cloneNode(true) : g);
  }

  showTip(id, e) {
    const r = this.el.getBoundingClientRect();
    const info = this.tipFor?.(id);
    if (!info) { this.tip.classList.add('hidden'); return; }
    this.tip.replaceChildren(...info.filter(Boolean));
    this.tip.classList.remove('hidden');
    const x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    this.tip.style.left = `${Math.min(x, r.width - 270)}px`;
    this.tip.style.top = `${Math.min(y, r.height - 90)}px`;
  }

  // ---------- skin + ownership ----------
  setSkin(name) {
    if (!SKINS[name]) return;
    this.skin = name;
    localStorage.setItem('gf.skin', name);
    this.applySkin();
  }
  applySkin() {
    if (!this.g) return;
    const sk = SKINS[this.skin];
    this.svg.dataset.skin = this.skin;
    // images load only once a skin shows them
    const show = (img, href, on) => {
      if (on && img.getAttribute('href') !== href) img.setAttribute('href', href);
      img.style.display = on ? '' : 'none';
    };
    for (const c of this.copies) {
      c.querySelector('rect').setAttribute('fill', sk.ocean);
      show(c.querySelector('.terrain'), sk.terrain, !!sk.terrain);
      // over a terrain picture the owner's colour is multiplied in, so the picture's relief shows through it
      c.querySelector('.lands').style.mixBlendMode = sk.terrain ? 'multiply' : '';
      c.querySelectorAll('.ice').forEach((x) => x.setAttribute('fill', sk.ice));
      c.querySelectorAll('.lake').forEach((x) => { x.setAttribute('fill', sk.lake); x.setAttribute('stroke', sk.coast); x.setAttribute('stroke-width', 0.8); });
      c.querySelector('.coast')?.setAttribute('stroke', sk.coast);
      const relief = c.querySelector('.relief');
      if (relief) { show(relief, '/art/relief.webp', sk.relief > 0); relief.setAttribute('opacity', sk.relief); }
      c.querySelector('.islet')?.setAttribute('fill', sk.islet);
    }
    for (const [id, els] of Object.entries(this.zoneEls)) for (const el of els) {
      if (el.tagName === 'circle') continue;
      if (isSeaZone(id)) { el.setAttribute('fill', sk.terrain ? 'transparent' : sk.ocean); el.setAttribute('stroke', sk.seaLine); el.setAttribute('stroke-width', 1); }
      else { el.setAttribute('stroke', sk.border); el.setAttribute('stroke-width', 0.7); }
    }
    for (const c of this.copies) for (const t of c.querySelectorAll('text.lbl')) {
      const sea = t.classList.contains('sea-n') || t.classList.contains('sea-name');
      t.setAttribute('fill', sea ? sk.seaLabel : sk.label);
      t.setAttribute('stroke', sea ? 'none' : sk.halo); // halo width is in the CSS, at a fixed screen size
    }
    this.colorLand();
  }
  colorLand() {
    if (!this.g || !this.state) return;
    const sk = SKINS[this.skin];
    for (const [id, els] of Object.entries(this.zoneEls)) {
      if (isSeaZone(id)) continue;
      const z = this.state.zones[id];
      if (!z) continue;
      const fill = sk.land(z.owner, landStatus(this.state, id));
      for (const el of els) if (el.tagName === 'path') el.setAttribute('fill', fill);
    }
  }
  labelLod() { this.placeLabels(); }

  /**
   * Decide which labels show at this zoom. Greedy by priority (capitals, victory cities, value, the Burma Road, named seas):
   * a label is dropped if it would overlap one already placed, and ordinary labels also give way to other
   * territories' unit stacks. Boxes are in map units; label sizes match the CSS (12/14 px land, 12 px seas).
   * Convoy and kamikaze symbols go by their sea's label, or wherever else in the zone there is room.
   */
  placeLabels() {
    if (!this.copies || !this.g) return;
    const k = this.cam.k, lod = this.lod ?? 0;
    this.placedAt = k;
    const show = new Map(), cities = {}, canalAt = {}; // show: each name's zone, and how: 'one' line, 'two', or 'under' its units
    const marks = seaMarks(this.state), markAt = {}, mk = lod ? 1 : 0.8; // smaller at the widest zoom
    let road = null;
    const boxes = [], stacks = [];
    const hit = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
    const step = (id) => (this.fleetStep?.[id] ?? [0, 0]).map((v) => v * ik); // a fleet that stepped aside takes its name along
    const free = (b) => !boxes.some((x) => hit(x, b)) && !stacks.some((t) => hit(t.b, b));
    const st = this.state, ik = (k > 1.8 ? Math.sqrt(k / 1.8) : 1) / k;
    const counts = (id) => !!zone(id).vc || !!(st && getRules(st).victoryPoints); // Rio and Juneau are cities only where points are counted
    const note = (id) => (st && LAND_NOTES[landStatus(st, id)]) || '';
    // a territory's name above its marker row, and with its second line
    const nameBox = (id, px, lines) => {
      const [x, y] = this.g.zones[id].anchor, w = Math.max(zone(id).name.length, lines > 1 ? note(id).length : 0) * px * 0.5;
      return [x - w / 2, y - (this.labelLift?.[id] ?? 6) * ik - px * (0.85 + (lines - 1) * 1.1), w, px * (1 + (lines - 1) * 1.1)];
    };
    // or, where there's no room up there, under its own units, as long as that is still its own land: over a neighbour it would name the wrong place
    const under = (id, px) => {
      const foot = this.stackFoot?.[id];
      if (!foot) return [];
      const [x, y] = this.g.zones[id].anchor, w = zone(id).name.length * px * 0.5, top = y + foot * ik;
      if (!this.shapes[id].isPointInFill(new DOMPoint(x, top + px * 0.5))) return [];
      return [['under', [x - w / 2, top, w, px * 1.1]]];
    };
    const placeCanals = () => {
      for (const c of this.g.canals ?? []) {
        const w = canals().find((x) => x.id === c.id).name.length * 6.2, [cx, cy] = c.mid;
        for (const side of CANAL_SIDES[c.id]) {
          const [dx, dy, anchor] = CANAL_AT[side], left = anchor === 'middle' ? dx - w / 2 : anchor === 'end' ? dx - w : dx;
          const b = [cx + left / k, cy + (dy - 11) / k, w / k, 14 / k];
          if (!free(b)) continue;
          boxes.push(b); canalAt[c.id] = { dx, dy, anchor };
          break;
        }
      }
    };
    // A sea's label and its symbols. They go above the label, else under it (or under its fleet), else beside either, else
    // anywhere in the zone. In a tight zone they stand one above the other, then the label gives way, then they may overlap the
    // zone's edge, and last of all they shrink.
    const placeSea = (id, b, okay) => {
      const m = marks.get(id), label = okay(b), own = stacks.find((t) => t.id === id)?.b;
      const isIn = (x, y) => this.shapes[id].isPointInFill(new DOMPoint(x, y));
      const find = () => {
        const cx = b[0] + b[2] / 2, my = b[1] + b[3] / 2, foot = own ? own[1] + own[3] : b[1] + b[3], pad = 3 / k;
        for (const size of [mk, mk * 0.8]) for (const loose of [false, true]) for (const named of label ? [true, false] : [false]) for (const tall of m.length > 1 ? [false, true] : [false]) {
          const [w, h] = marksSize(m, tall).map((v) => (v * size) / k);
          const beside = (a) => [[a[0] + a[2] + pad + w / 2, a[1] + a[3] / 2], [a[0] - pad - w / 2, a[1] + a[3] / 2]];
          for (const [x, y] of [[cx, b[1] - pad - h / 2], [cx, foot + pad + h / 2], ...beside(b), ...(own ? beside(own) : []), [cx, my], ...this.innerSpots(id)]) {
            const box = [x - w / 2, y - h / 2, w, h], wide = [box[0] - pad, box[1] - pad, w + 2 * pad, h + 2 * pad];
            if (boxes.some((q) => hit(q, box)) || stacks.some((q) => hit(q.b, wide)) || (named && hit(b, box))) continue;
            if (loose ? isIn(x, y) : [[0, 0], [w, 0], [0, h], [w, h]].every(([dx, dy]) => isIn(box[0] + dx, box[1] + dy))) return { x, y, box, tall, named, size };
          }
        }
        return null;
      };
      const at = m && find();
      if (at) { boxes.push(at.box); markAt[id] = at; }
      if (label && (!at || at.named)) { boxes.push(b); show.set(id, 'one'); }
    };
    for (const c of this.g.canals ?? []) boxes.push([c.mid[0] - 13 / k, c.mid[1] - 15 / k, 26 / k, 30 / k]); // the locks always show
    if (!lod) {
      // The widest zoom: every name that fits across its own land and clear of the stacks, most valuable first, then the seas.
      for (const [id, z] of Object.entries(this.g.zones)) {
        const owners = new Set((st?.zones[id]?.units || []).map((u) => u.owner)).size;
        const [dx, dy] = step(id);
        if (owners) stacks.push({ id, b: [z.anchor[0] + dx - owners * 10.5 * ik, z.anchor[1] + dy + ((isSeaZone(id) ? 0 : z.hit ? 17 : 10) - 10) * ik, owners * 21 * ik, 20 * ik] });
      }
      for (const p of this.plates || []) { const [ax, ay] = this.g.zones[p.id].anchor; stacks.push({ id: p.id, b: [ax + p.x0 * ik, ay + p.top * ik, (p.x1 - p.x0) * ik, p.h * ik] }); }
      const px = 11 / k, ids = Object.keys(this.g.zones);
      this.spans ??= Object.fromEntries(ids.map((id) => [id, this.shapes[id].getBBox().width]));
      for (const id of ids) {
        if (!zone(id).impassable) continue;
        const b = nameBox(id, px, 2);
        if (b[2] < this.spans[id] * 0.8 && free(b)) { boxes.push(b); show.set(id, 'two'); }
      }
      placeCanals();
      const lands = ids.filter((id) => !isSeaZone(id) && !zone(id).impassable)
        .sort((a, b) => (zone(b).value || 0) - (zone(a).value || 0) || this.spans[b] - this.spans[a]);
      for (const id of lands) {
        for (const [how, b] of [['one', nameBox(id, px, 1)], ...under(id, px)]) {
          if (b[2] > this.spans[id] * 1.1 || !free(b)) continue;
          boxes.push(b); show.set(id, how);
          break;
        }
      }
      for (const id of ids.filter(isSeaZone).sort((a, b) => marks.has(b) - marks.has(a))) {
        const info = zone(id), [x, y] = this.g.zones[id].anchor.map((v, i) => v + step(id)[i]), named = info.name && info.name !== id, fs = px;
        const w = (named ? Math.max(info.name.length, seaSub(id).length) : id.length - 2) * fs * 0.54, top = this.fleetTop?.[id];
        const b = [x - w / 2, top === undefined ? y - fs : y - top * ik - fs * (named ? 2.5 : 1.35), w, fs * (named ? 2.3 : 1.2)];
        placeSea(id, b, () => w < this.spans[id] * 0.9 && free(b));
      }
    }
    if (lod >= 1) {
      const px = (lod === 2 ? 14 : 12) / k, spx = 12 / k;
      // other territories' stacks are obstacles
      const big = lod === 2, iconW = big ? 36 : 26, iconH = iconW * (big ? 0.75 : 0.625), cellW = iconW + (big ? 13 : 14);
      for (const [id, z] of Object.entries(this.g.zones)) {
        const n = new Set((st?.zones[id]?.units || []).map((u) => `${u.owner}|${u.type}`)).size;
        if (!n) continue;
        const per = n <= 3 ? n : n === 4 ? 2 : 3, rows = Math.ceil(n / per);
        const w = per * cellW * ik, hgt = rows * (iconH + 2) * ik;
        const top = isSeaZone(id) ? -hgt / 2 : (z.hit ? 13 : 6) * ik;
        stacks.push({ id, b: [z.anchor[0] + step(id)[0] - w / 2, z.anchor[1] + step(id)[1] + top, w, hgt] });
      }
      // so are their marker plates
      for (const p of this.plates || []) {
        const [ax, ay] = this.g.zones[p.id].anchor;
        stacks.push({ id: p.id, b: [ax + p.x0 * ik, ay + p.top * ik, (p.x1 - p.x0) * ik, p.h * ik] });
      }
      const cands = [];
      for (const [id, z] of Object.entries(this.g.zones)) {
        const [x, y] = z.anchor.map((v, i) => v + step(id)[i]), info = zone(id);
        if (isSeaZone(id)) {
          const named = info.name && info.name !== id;
          const wide = named ? Math.max(info.name.length, seaSub(id).length) : id.length - 2;
          const fs = named ? spx : 13 / k, top = this.fleetTop?.[id];
          const by = top === undefined ? y - fs : y - top * ik - fs * (named ? 2.5 : 1.35); // above the fleet, if there is one
          cands.push({ id, sea: true, pri: marks.has(id) ? 6 : named ? 5 : 1, at: [['one', [x - wide * fs * 0.27, by, wide * fs * 0.54, fs * (named ? 2.3 : 1.2)]]] });
        } else {
          // A territory too small to see (Hong Kong, Malta, the islands) is known only by its name: it always shows.
          const pri = (id === this.hl?.selected ? 5000 : 0) + (z.hit ? 2000 : 0) + (info.capital ? 1000 : 0) + (info.vc ? 500 : 0) + (info.impassable ? 200 : 0) + (info.value || 0) * 10 + 10;
          // with its second line if that fits, else its name alone, else its name under its units
          cands.push({ id, pri, at: [...(note(id) ? [['two', nameBox(id, px, 2)]] : []), ['one', nameBox(id, px, 1)], ...under(id, px)] });
        }
      }
      // A victory city sits at its real place if its marker and name fit there, on whichever side is free. Where they
      // don't (crowded Europe), they go on a line of their own above the territory's name. The city always shows.
      const placeCity = (id) => {
        const text = cityOf(id), w = text.length * 6.6, [cx, cy] = this.g.cities[id];
        if (free([cx - 6 / k, cy - 6 / k, 12 / k, 12 / k])) {
          for (const [side, at] of Object.entries(CITY_SIDES)) {
            const [bx, by] = at.box(w), b = [cx + bx / k, cy + by / k, w / k, 13 / k];
            if (!free(b)) continue;
            boxes.push(b, [cx - 6 / k, cy - 6 / k, 12 / k, 12 / k]);
            return { x: cx, y: cy, side };
          }
        }
        const [ax, ay] = this.g.zones[id].anchor, lift = this.labelLift?.[id] ?? 6, plate = this.plates?.find((p) => p.id === id);
        const line = (x, y) => ({ x, y, side: 'right', b: [x - 7 / k, y - 7 / k, (w + 18) / k, 14 / k] }); // the marker, then the name to its right
        const row = ay - (lift - 12) * ik; // level with the territory's marker row
        const spots = [line(ax - w / 2 / k, ay - lift * ik - px * 1.45 - 7 / k),
          ...(plate ? [line(ax + plate.x1 * ik + 11 / k, row), line(ax + plate.x0 * ik - (w + 15) / k, row)] : [])];
        const at = spots.find((p) => free(p.b)) ?? spots[0];
        boxes.push(at.b);
        return at;
      };
      const placeRoad = () => {
        const w = this.roadText.length * 6.2;
        for (const [x, y] of this.g.road.label) {
          for (const dy of [-10, 20]) {
            const b = [x - w / 2 / k, y + (dy - 11) / k, w / k, 13 / k];
            if (free(b)) { boxes.push(b); return { x, y: y + dy / k }; }
          }
        }
        return null;
      };
      for (const id of Object.keys(this.g.cities ?? {})) if (counts(id)) cands.push({ city: id, pri: 450 });
      if (this.g.road) cands.push({ road: true, pri: 8 });
      cands.push({ canals: true, pri: 440 });
      cands.sort((a, b) => b.pri - a.pri);
      for (const c of cands) {
        if (c.city) { cities[c.city] = placeCity(c.city); continue; }
        if (c.road) { road = placeRoad(); continue; }
        if (c.canals) { placeCanals(); continue; }
        if (c.sea) { // its name is over open water, so it gives way to every other stack
          placeSea(c.id, c.at[0][1], (b) => !boxes.some((x) => hit(x, b)) && (c.id === this.hl?.selected || !stacks.some((t) => t.id !== c.id && hit(t.b, b))));
          continue;
        }
        for (const [how, b] of c.at) {
          if (boxes.some((x) => hit(x, b))) continue;
          if (c.id !== this.hl?.selected && !this.g.zones[c.id].hit && stacks.some((t) => t.id !== c.id && hit(t.b, b))) continue;
          boxes.push(b); show.set(c.id, how);
          break;
        }
      }
    }
    for (const c of this.copies) {
      for (const t of c.querySelectorAll('text.lbl[data-l]')) {
        const id = t.dataset.l;
        t.style.display = show.has(id) ? '' : 'none';
        if (isSeaZone(id) || !show.has(id)) continue;
        const how = show.get(id), two = how === 'two';
        t.setAttribute('dy', two ? '-1.6em' : how === 'under' ? '0.9em' : '-0.5em'); // a second line takes the name's place, above the marker row
        t.lastChild.textContent = two ? note(id) : '';
        t.lastChild.style.display = two ? '' : 'none';
        // names sit just above their row, which grows with --ik as you zoom in, so the lift does too
        t.style.transform = `translateY(calc(var(--ik, 1) * ${how === 'under' ? this.stackFoot[id] : -(this.labelLift[id] ?? 6)}px))`;
      }
      for (const el of c.querySelectorAll('[data-m]')) {
        const id = el.dataset.m, at = markAt[id];
        el.style.display = at ? '' : 'none';
        if (!at) continue;
        el.style.transform = `translate(${at.x}px, ${at.y}px) scale(calc(${at.size} * var(--k1, 1)))`;
        const key = JSON.stringify([marks.get(id), at.tall]);
        if (el.dataset.key !== key) { el.dataset.key = key; el.replaceChildren(...drawSeaMarks(marks.get(id), at.tall)); }
      }
      for (const el of c.querySelectorAll('[data-canal]')) {
        const at = canalAt[el.dataset.canal], t = el.querySelector('.canal-n');
        t.style.display = at ? '' : 'none';
        if (!at) continue;
        t.setAttribute('x', at.dx); t.setAttribute('y', at.dy); t.style.textAnchor = at.anchor;
        t.textContent = canals().find((x) => x.id === el.dataset.canal).name;
      }
      for (const m of c.querySelectorAll('[data-c]')) {
        const at = cities[m.dataset.c]; // none when zoomed out: the plates carry the red marker then (drawMarkers)
        m.style.display = at ? '' : 'none';
        if (!at) continue;
        const { x, y, anchor } = CITY_SIDES[at.side], t = m.lastChild, square = isCapital(st, m.dataset.c);
        if (square !== (m.firstChild.tagName === 'rect')) m.firstChild.replaceWith(cityMark(square, 0, 0, 4.6));
        m.style.transform = `translate(${at.x}px, ${at.y}px) scale(var(--k1, 1))`;
        t.setAttribute('x', x); t.setAttribute('y', y); t.setAttribute('text-anchor', anchor);
      }
      const rn = c.querySelector('.road-n');
      if (rn) { rn.style.display = road ? '' : 'none'; if (road) { rn.setAttribute('x', road.x); rn.setAttribute('y', road.y); } }
    }
  }

  /** Places inside a sea zone where its symbols could go, nearest its middle first. */
  innerSpots(id) {
    this.inner ??= {};
    return this.inner[id] ??= (() => {
      const b = this.shapes[id].getBBox(), [ax, ay] = this.g.zones[id].anchor, out = [], n = 14;
      for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) out.push([b.x + (b.width * i) / n, b.y + (b.height * j) / n]);
      return out.filter(([x, y]) => this.shapes[id].isPointInFill(new DOMPoint(x, y))).sort((p, q) => Math.hypot(p[0] - ax, p[1] - ay) - Math.hypot(q[0] - ax, q[1] - ay));
    })();
  }

  // ---------- state ----------
  render(state) {
    this.state = state;
    if (!this.g) return;
    this.colorLand();
    this.drawRoad();
    this.drawMarkers();
    this.drawUnits();
    this.drawOverlay();
    this.queueLabels(); // stacks moved, so labels may fit differently
  }

  /** The Burma Road is whole while the Allies hold every territory on it, broken once the Axis take one. */
  drawRoad() {
    const open = burmaRoadOpen(this.state);
    this.roadText = open ? 'Burma Road' : 'Burma Road (cut)';
    for (const g of this.layer('road')) {
      if (!g) continue;
      g.classList.toggle('cut', !open);
      g.querySelector('.road-n').textContent = this.roadText;
    }
  }

  /**
   * Territory markers, one row just above the anchor: [victory city][capital] value [factory][air base][naval base].
   * The icons sit on a dark plate so they read on any owner's colour, and like the unit stacks the row keeps its size
   * on screen (scaled by --ik). Zoomed out only capitals, victory cities and factories show; zoomed in, the value and
   * the bases join them, and a victory city's red marker moves off the row to stand with its name (placeLabels).
   * Each territory's name sits just above its row (labelLift, in the row's own px).
   */
  drawMarkers() {
    const st = this.state, lod = this.lod ?? 0;
    const g = s('g');
    this.labelLift = {};
    this.plates = []; // each row's box, which labels keep clear of
    for (const [id, z] of Object.entries(this.g.zones)) {
      if (isSeaZone(id)) continue;
      const info = zone(id), zs = st.zones[id];
      const items = [];
      const capital = isCapital(st, id) && !!zs.owner;
      if ((info.vc || (info.pointCity && getRules(st).victoryPoints)) && lod === 0) items.push({ city: true, w: 11 });
      if (capital) items.push({ sym: 'capital', h: 18, color: mix(POWERS[zs.owner].color, '#ffffff', 0.3) }); // lifted to read on the plate
      if (lod >= 1 && info.value) items.push({ text: String(info.value) });
      if (zs.factory) items.push({ sym: zs.factory.size === 'major' ? 'factory-major' : 'factory-minor', h: 18, color: MARK.ink });
      if (lod >= 1 && zs.airbase) items.push({ sym: 'airbase', h: 15, color: MARK.dim });
      if (lod >= 1 && zs.navalbase) items.push({ sym: 'navalbase', h: 15, color: MARK.dim });
      if (!items.length) { this.labelLift[id] = info.impassable ? -8 : 6; continue; } // impassable land holds nothing: its two lines sit in the middle
      const [ax, ay] = z.anchor;
      const row = s('g', { class: 'mk', style: `transform: translate(${ax}px, ${ay}px) scale(var(--ik, 1))` });
      g.append(row);
      if (items.length === 1 && items[0].text) {
        // only a value: plain figures, no plate
        row.append(s('text', { x: 0, y: -5, class: 'lbl mk-val bare', 'font-size': 13 }, items[0].text));
        this.labelLift[id] = 18;
        this.plates.push({ id, x0: -7, x1: 7, top: -17, h: 14 });
        continue;
      }
      for (const it of items) it.w ??= it.text ? 7.6 * it.text.length + 1 : ((MARK_SPAN[it.sym][1] - MARK_SPAN[it.sym][0]) * it.h) / 40;
      const pad = 5, gap = 3, top = -23, h = 21, cy = top + h / 2;
      const w = items.reduce((a, it) => a + it.w, 0) + gap * (items.length - 1) + pad * 2;
      // a capital's plate carries a gold rim
      row.append(s('rect', { x: -w / 2, y: top, width: w, height: h, rx: 3.5, class: `mk-plate${capital ? ' capital' : ''}` }));
      let cx = -w / 2 + pad;
      for (const it of items) {
        if (it.text) row.append(s('text', { x: cx + it.w / 2, y: cy + 4.6, class: 'lbl mk-val', 'font-size': 13 }, it.text));
        else if (it.city) row.append(cityMark(capital, cx + it.w / 2, cy, 5));
        else row.append(s('use', { href: `/art/units.svg#u-${it.sym}`, x: cx - (MARK_SPAN[it.sym][0] * it.h) / 40, y: cy - it.h / 2, width: it.h * 1.6, height: it.h, style: `color:${it.color}` }));
        cx += it.w + gap;
      }
      this.labelLift[id] = -top + 4;
      this.plates.push({ id, x0: -w / 2, x1: w / 2, top, h });
    }
    for (const [i, layer] of this.layer('markers').entries()) layer.replaceChildren(i ? g.cloneNode(true) : g);
  }

  /** The size on screen of a zone's stack at this zoom: [half its width, its top, its bottom] from the zone's centre, with an island's tag round it. */
  stackBox(id) {
    const units = this.state.zones[id]?.units || [], sea = isSeaZone(id), tag = !sea && !!this.g.zones[id].hit;
    if (this.lod === 0) {
      const n = new Set(units.map((u) => u.owner)).size;
      return tag ? [n * 10.5 + 1, -1, 28] : [n * 10.5, sea ? -10 : 0, sea ? 10 : 20];
    }
    const big = this.lod === 2 && !!pieceURL('infantry', 'germany'), iconW = big ? 36 : 26, iconH = iconW * (big ? 0.75 : 0.625), cellW = iconW + (big ? 13 : 14);
    const n = new Set(units.map((u) => `${u.owner}|${u.type}`)).size, per = n <= 3 ? n : n === 4 ? 2 : 3, tall = Math.ceil(n / per) * (iconH + 2);
    return tag ? [(per * cellW) / 2 + 3, 3, 15 + tall] : [(per * cellW) / 2, sea ? -tall / 2 : 6, (sea ? tall / 2 : 6 + tall)];
  }

  /**
   * How far each fleet steps aside so an island's tag doesn't cover it (the Carolines, Guam, Malta): { zone: [dx, dy] } on
   * screen. Stacks crowd most at the lowest zoom that draws them this size, so it is worked out there. A fleet takes the
   * shortest step that leaves it in its own sea; if none does, it stays put.
   */
  clearFleets() {
    const k = Math.max(this.minK(), [0, 1, 1.8][this.lod ?? 0]), at = (id) => this.g.zones[id].anchor.map((v) => v * k);
    const full = (id) => this.state.zones[id]?.units?.length;
    const tags = Object.keys(this.g.zones).filter((id) => !isSeaZone(id) && this.g.zones[id].hit && full(id))
      .map((id) => { const [x, y] = at(id), [w, t, b] = this.stackBox(id); return [x - w, x + w, y + t, y + b]; });
    const out = {};
    for (const id of Object.keys(this.g.zones)) {
      if (!isSeaZone(id) || !full(id)) continue;
      const [x, y] = at(id), [w, t, b] = this.stackBox(id), gap = 5;
      const covered = ([dx, dy]) => tags.filter(([l, r, tt, bb]) => x + dx - w < r + gap - 1 && x + dx + w > l - gap + 1 && y + dy + t < bb + gap - 1 && y + dy + b > tt - gap + 1);
      const over = covered([0, 0]);
      if (!over.length) continue;
      const steps = over.flatMap(([l, r, tt, bb]) => [[r + gap + w - x, 0], [l - gap - w - x, 0], [0, bb + gap - t - y], [0, tt - gap - b - y]])
        .sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
      const step = steps.find((p) => !covered(p).length && this.shapes[id].isPointInFill(new DOMPoint((x + p[0]) / k, (y + p[1]) / k)));
      if (step) out[id] = step;
    }
    return out;
  }

  // Unit stacks keep a fixed size on screen (each stack is scaled by --ik = 1/zoom), so zooming in
  // gives territories more room around them instead of spilling stacks into the neighbours.
  drawUnits() {
    if (!this.state || !this.copies) return;
    const st = this.state;
    const g = s('g');
    this.fleetTop = {}; // how far each fleet reaches above its zone's centre: the zone's name and number sit on top of it
    this.fleetStep = this.clearFleets();
    const plates = s('g'); // the warnings of units about to be lost, over everything else on the map
    this.stackFoot = {}; // how far each land stack reaches below its territory's centre: a name with no room above goes under it
    const big = this.lod === 2 && !!pieceURL('infantry', 'germany'); // plastic pieces when zoomed in
    const iconW = big ? 36 : 26, iconH = iconW * (big ? 0.75 : 0.625);
    const gap = big ? 5 : 6;
    for (const [id, z] of Object.entries(this.g.zones)) {
      const units = st.zones[id]?.units || [], risk = this.risk?.[id];
      if (!units.length && !risk) continue;
      const [ax, ay] = z.anchor;
      const sea = isSeaZone(id);
      // a land stack hangs below the name and value; a sea stack sits on the zone's centre
      const [dx, dy] = this.fleetStep[id] ?? [0, 0];
      const zg = s('g', { class: 'stack', style: `transform: translate(${ax}px, ${ay}px) scale(var(--ik, 1)) translate(${dx}px, ${dy}px)` });
      g.append(zg);
      // A territory too small to hold its stack (Hong Kong, Malta, the Pacific islands) has it hang over the
      // water, so the stack sits in a tag that points up at the territory: otherwise it reads as units at sea.
      const tag = !sea && !!z.hit;
      const tagColor = POWERS[st.zones[id]?.owner]?.color ?? '#cdbf9c';
      // A stack belongs to its territory: clicks on it (or on its tag, out over the water) select that territory.
      zg.dataset.z = id;
      const marked = (o) => (risk?.owner ? o === risk.owner : o === this.pick?.owner), cls = risk?.level === 'new' ? ' new' : ' risk';
      const warn = (foot) => {
        if (!risk) return;
        const w = 14 + 6.3 * risk.label.length, pg = s('g', { class: `stack risk-mk ${risk.level}`, style: zg.getAttribute('style') });
        pg.dataset.z = id;
        pg.append(s('rect', { x: -w / 2, y: foot, width: w, height: 19, rx: 4 }), s('text', { x: 0, y: foot + 13.8, class: 'lbl', 'font-size': 13 }, risk.label));
        plates.append(pg);
        if (this.stackFoot[id] !== undefined) this.stackFoot[id] += 22; // a name under the stack goes under the warning
      };
      if (!units.length) { warn(sea ? 13 : 24); continue; }
      if (this.lod === 0) {
        // zoomed out: one disc per owner with its unit count; a click picks like a click on the territory
        const owners = new Map();
        for (const u of units) owners.set(u.owner, (owners.get(u.owner) || 0) + 1);
        if (tag) zg.append(calloutTag(owners.size * 21 + 2, 22, 6, tagColor));
        else if (sea) this.fleetTop[id] = 10;
        else this.stackFoot[id] = 21;
        let i = 0;
        for (const [o, n] of owners) {
          const x = (i++ - (owners.size - 1) / 2) * 21, y = sea ? 0 : tag ? 17 : 10;
          zg.append(s('circle', { cx: x, cy: y, r: 9, class: `pc-disc${o === this.pick?.owner ? ' own' : ''}${risk && marked(o) ? cls : ''}`, 'data-o': o, fill: POWERS[o]?.color ?? '#bbb', stroke: '#101214', 'stroke-width': 1.6 }),
            s('text', { x, y: y + 3.9, class: 'lbl', 'font-size': 11, fill: '#fff', stroke: 'rgba(0,0,0,.6)', 'stroke-width': 2 }, n));
        }
        warn(sea ? 13 : tag ? 31 : 24);
        continue;
      }
      const pick = this.pick?.zone === id ? this.pick.counts || {} : {};
      const by = new Map();
      for (const u of units) {
        const key = `${u.owner}|${u.type}`;
        by.set(key, (by.get(key) || 0) + 1);
      }
      const entries = [...by.entries()];
      const perRow = entries.length <= 3 ? entries.length : entries.length === 4 ? 2 : 3;
      const cellW = iconW + gap + 8; // room for the count badge's overhang
      const rows = Math.ceil(entries.length / perRow);
      const top = sea ? -(rows * (iconH + 2)) / 2 : tag ? 13 : 6;
      if (sea) this.fleetTop[id] = -top;
      else if (!tag) this.stackFoot[id] = top + rows * (iconH + 2) + 2;
      if (tag) zg.append(calloutTag(perRow * cellW - gap + 6, rows * (iconH + 2) + 5, top - 3, tagColor));
      entries.forEach(([key, n], i) => {
        const [owner, type] = key.split('|');
        const col = i % perRow, row = Math.floor(i / perRow);
        const inRow = Math.min(perRow, entries.length - row * perRow);
        const x = -(inRow * cellW) / 2 + col * cellW;
        const y = top + row * (iconH + 2);
        // One piece: a unit type and its count. The mover's pieces can be clicked to pick them for a move;
        // picked ones wear a gold outline and count picked out of total ("3/4").
        const own = owner === this.pick?.owner, picked = own ? pick[type] || 0 : 0;
        const pc = s('g', { class: `pc${own ? ' own' : ''}${marked(owner) && risk?.types[type] ? cls : ''}${picked ? ' picked' : ''}` });
        pc.dataset.u = type; pc.dataset.o = owner;
        // count on a small dark-slate badge at the icon's lower right
        const label = picked ? `${picked}/${n}` : String(n), bw = 5 + 6.6 * label.length, bh = 14;
        // a "3/4" badge grows leftwards over its icon, keeping the plain badge's right edge so pieces don't collide
        const bx = x + iconW + (5 + 6.6 * String(n).length) * 0.65 - bw, by = y + iconH - bh * 0.8;
        // the click target: the icon and its badge with a little margin, so a click between an icon's strokes still lands
        const hx = x - 3, hy = y - 3;
        pc.append(s('rect', { x: hx, y: hy, width: Math.max(x + iconW, bx + bw) + 3 - hx, height: Math.max(y + iconH, by + bh) + 3 - hy, rx: 4, class: 'pc-hit' }));
        if (big) pc.append(s('image', { href: pieceURL(type, owner), x, y, width: iconW, height: iconH }));
        else pc.append(s('use', { href: `/art/units.svg#u-${type}`, x, y, width: iconW, height: iconH, style: `color:${POWERS[owner]?.color ?? '#c9bc98'}` }));
        pc.append(s('rect', { x: bx, y: by, width: bw, height: bh, rx: 3, class: 'ct-badge' }),
          s('text', { x: bx + bw / 2, y: by + bh - 3.4, class: 'lbl ct', 'font-size': 12 }, label));
        zg.append(pc);
      });
      warn(top + rows * (iconH + 2) + (tag ? 7 : 4));
    }
    for (const [name, now] of [['units', g], ['risks', plates]]) for (const [i, layer] of this.layer(name).entries()) layer.replaceChildren(i ? now.cloneNode(true) : now);
    for (const c of this.copies) for (const t of c.querySelectorAll('.lbl.sea-name, .lbl.sea-n')) {
      const up = this.fleetTop[t.dataset.l], own = t.classList.contains('sea-name') ? 19 : 7; // the label's own drop below its baseline
      const [dx, dy] = this.fleetStep[t.dataset.l] ?? [0, 0];
      t.style.transform = up === undefined ? '' : `translate(calc(var(--ik, 1) * ${dx}px), calc(var(--ik, 1) * ${dy - up}px - var(--k1, 1) * ${own}px))`;
    }
  }

  /**
   * Who is picking units to move, and what's picked: { owner, zone, counts: { type: n } }. The owner's pieces
   * can be clicked; the picked ones in `zone` are outlined. Pass {} when nobody is moving.
   */
  setPick(pick) {
    const key = JSON.stringify(pick || {});
    if (key === this.pickKey) return;
    this.pickKey = key; this.pick = pick || {};
    this.drawUnits();
  }

  /** Units about to be lost or left behind (atrisk.js, riskMarks): outlined in red, with a plate under them saying so. New units (placing.js, newMarks) the same way in green. */
  setRisk(risk) {
    const key = JSON.stringify(risk ?? {});
    if (key === (this.riskKey ?? '{}')) return;
    this.riskKey = key; this.risk = risk;
    this.drawUnits();
  }

  /** Highlights: { selected, reach: Set, foes: Set (the places in reach to attack), battles: Set (open), fights: Set (every battle this turn), planned: Set, moves: [{ owner, phase, path, units }] } */
  setHighlights(hl) {
    const sel = hl?.selected !== this.hl?.selected;
    this.hl = hl; this.drawOverlay();
    if (sel) this.queueLabels(); // the selected territory's name always shows
  }
  drawOverlay() {
    if (!this.copies) return;
    const hl = this.hl || {};
    const g = s('g'), ground = s('g');
    for (const id of hl.reach || []) {
      const z = this.g.zones[id], cls = `reach${hl.foes?.has(id) ? ' foe' : ''}`;
      if (z) ground.append(s('path', { d: z.path, class: cls }));
      if (z?.hit) ground.append(s('circle', { cx: z.anchor[0], cy: z.anchor[1], r: z.hit, class: cls }));
    }
    for (const [i, layer] of this.layer('reaches').entries()) layer.replaceChildren(i ? ground.cloneNode(true) : ground);
    // A battle badge: crossed blades on a dark disc, at a fixed screen size. Sea badges sit above the fleet.
    const badge = (id, cls) => {
      const z = this.g.zones[id];
      if (!z) return;
      const lift = isSeaZone(id) ? -26 : -2, [dx, dy] = this.fleetStep?.[id] ?? [0, 0];
      g.append(s('g', { class: `battle-mk ${cls}`, style: `transform: translate(${z.anchor[0]}px, ${z.anchor[1]}px) scale(var(--ik, 1)) translate(${dx}px, ${dy + lift}px)` },
        s('circle', { r: 13, class: 'bm-disc' }),
        s('path', { d: BLADES, class: 'bm-blades' })));
    };
    for (const id of hl.planned || []) if (!hl.battles?.has(id)) badge(id, 'planned');
    for (const id of hl.battles || []) badge(id, 'open');
    if (hl.selected && this.g.zones[hl.selected]) {
      const z = this.g.zones[hl.selected];
      g.append(s('path', { d: z.path, class: 'selz' }));
      if (z.hit) g.append(s('circle', { cx: z.anchor[0], cy: z.anchor[1], r: z.hit, class: 'selz' }));
    }
    for (const [i, layer] of this.layer('over').entries()) layer.replaceChildren(i ? g.cloneNode(true) : g);
    this.drawMoves(hl.moves || [], new Set([...(hl.fights || []), ...(hl.planned || [])]), new Set([...(hl.battles || []), ...(hl.planned || [])]));
  }

  /**
   * This turn's moves as curved arrows along their routes. Bright colours read on any nation's land:
   * red-orange for a move into a battle, gold for other combat moves, pale and dashed for non-combat.
   * The dot where an arrow starts carries the mover's own colour.
   */
  drawMoves(moves, fights = new Set(), badges = new Set()) {
    const g = s('g');
    const W = this.W;
    for (const m of moves) {
      // anchors along the route, unwrapped so a route over the date line doesn't jump across the world
      const pts = [];
      for (const id of m.path) {
        const z = this.g.zones[id];
        if (!z) continue;
        let [x, y] = z.anchor;
        if (pts.length) { const px = pts.at(-1)[0]; while (x - px > W / 2) x -= W; while (px - x > W / 2) x += W; }
        pts.push([x, y]);
      }
      if (pts.length < 2) continue;
      const { d, end, from } = curveThrough(pts);
      const kind = m.phase === 'noncombat' ? 'nc' : fights.has(m.path.at(-1)) || m.raid ? 'attack' : 'advance';
      const deg = Math.atan2(end[1] - from[1], end[0] - from[0]) * 180 / Math.PI;
      const arrow = s('g', { class: `mv ${kind}` },
        s('path', { d, class: 'mv-case' }),
        s('path', { d, class: 'mv-line' }),
        // a mark in each land the route goes through: what a blitz takes on its way
        m.path.slice(1, -1).map((id, i) => (isSeaZone(id) || m.path.length !== pts.length ? null : s('circle', { class: 'mv-via', r: 3.6, style: `transform: translate(${pts[i + 1][0]}px, ${pts[i + 1][1]}px) scale(var(--ik, 1))` }))),
        s('circle', { class: 'mv-dot', fill: POWERS[m.owner]?.color ?? '#c9bc98', style: `transform: translate(${pts[0][0]}px, ${pts[0][1]}px) scale(var(--ik, 1))`, r: 4.6 }),
        // into a land battle the head stops at the badge's rim instead of hiding under it
        s('path', { class: 'mv-head', d: 'M2 0 L-13 -8.5 L-9.5 0 L-13 8.5 Z', style: `transform: translate(${end[0]}px, ${end[1]}px) rotate(${deg}deg) scale(var(--ik, 1)) translate(${badges.has(m.path.at(-1)) && !isSeaZone(m.path.at(-1)) ? -15 : 0}px, 0px)` }));
      g.append(arrow);
      // a route that runs off one edge of the world also shows coming in from the other
      const xs = pts.map((p) => p[0]);
      if (Math.max(...xs) > W) g.append(s('g', { transform: `translate(${-W},0)` }, arrow.cloneNode(true)));
      if (Math.min(...xs) < 0) g.append(s('g', { transform: `translate(${W},0)` }, arrow.cloneNode(true)));
    }
    for (const [i, layer] of this.layer('moves').entries()) layer.replaceChildren(i ? g.cloneNode(true) : g);
  }
}

// Crossed blades for the battle badge (hilts at the bottom), drawn on a 24-unit disc.
 /** A rounded plate with a pointer at its top centre, drawn behind a stack (in the stack's scaled space). */
function calloutTag(w, hgt, y0, color) {
  const x0 = -w / 2, x1 = w / 2, y1 = y0 + hgt, r = 4;
  const d = `M${x0 + r} ${y0} L-5 ${y0} L0 ${y0 - 7} L5 ${y0} L${x1 - r} ${y0} Q${x1} ${y0} ${x1} ${y0 + r} L${x1} ${y1 - r} Q${x1} ${y1} ${x1 - r} ${y1}`
    + ` L${x0 + r} ${y1} Q${x0} ${y1} ${x0} ${y1 - r} L${x0} ${y0 + r} Q${x0} ${y0} ${x0 + r} ${y0} Z`;
  return s('path', { d, class: 'callout', style: `stroke:${color}` });
}

const BLADES = 'M-7.2 -7.2 L7 7 M1.8 5.8 L5.8 1.8 M7.2 -7.2 L-7 7 M-5.8 1.8 L-1.8 5.8';

/** A smooth path through route points: a gentle arc for one step, a Catmull-Rom curve for longer routes. */
function curveThrough(pts) {
  if (pts.length === 2) {
    const [[x1, y1], [x2, y2]] = pts;
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len, ny = dx / len;            // perpendicular; bow the arc upward (or left when vertical)
    if (ny > 0.15 || (Math.abs(ny) <= 0.15 && nx > 0)) { nx = -nx; ny = -ny; }
    const c = [(x1 + x2) / 2 + nx * len * 0.22, (y1 + y2) / 2 + ny * len * 0.22];
    return { d: `M${x1} ${y1} Q${c[0]} ${c[1]} ${x2} ${y2}`, end: [x2, y2], from: c };
  }
  let d = `M${pts[0][0]} ${pts[0][1]}`, c2 = pts[0];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p2[0]} ${p2[1]}`;
  }
  const end = pts.at(-1);
  return { d, end, from: Math.hypot(end[0] - c2[0], end[1] - c2[1]) > 0.5 ? c2 : pts.at(-2) };
}

export { zoneName };
