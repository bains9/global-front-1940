// Small DOM helpers shared by every screen.
import { POWERS } from '../engine/powers.js';
import { pieceURL } from './pieces.js';

/** h('div.cls#id', {attrs, on: {click}}, ...children) */
export function h(sel, props, ...kids) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { kids.unshift(props); props = {}; }
  const [tag, ...rest] = sel.split(/(?=[.#])/);
  const el = document.createElement(tag || 'div');
  for (const r of rest) r[0] === '.' ? el.classList.add(r.slice(1)) : (el.id = r.slice(1));
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

/** A unit/facility as a plastic piece in the owner's colour (flat sprite until the pieces load). */
export function unitIcon(type, owner, cls = 'ico') {
  const url = pieceURL(type, owner);
  if (url) return h(`img.${cls}.piece`, { src: url, alt: '', draggable: false });
  return flatIcon(type, owner, cls);
}
/** The flat silhouette from units.svg, tinted with the owner's colour. */
export function flatIcon(type, owner, cls = 'ico') {
  const color = POWERS[owner]?.color ?? '#b9ad8f';
  const svg = s('svg', { class: cls, viewBox: '0 0 64 40', style: `color:${color}`, 'aria-hidden': 'true' });
  svg.append(s('use', { href: `/art/units.svg#u-${type}` }));
  return svg;
}
/** A nation's badge: its colour as a disc with its short code. Deliberately no flags, roundels or
 *  other real wartime insignia (PRODUCT.md). `code` overrides the default, e.g. 'CW' under Bloodbath. */
export function emblem(power, cls = 'em', code = POWERS[power]?.code ?? '') {
  const fill = POWERS[power]?.color ?? '#a39b88';
  const ink = inkOn(fill);
  const size = code.length > 2 ? 13.5 : 15;
  return s('svg', { class: cls, viewBox: '0 0 40 40', 'aria-hidden': 'true' },
    s('circle', { cx: 20, cy: 20, r: 18.5, fill, stroke: 'rgba(0,0,0,.55)', 'stroke-width': 1.5 }),
    s('circle', { cx: 20, cy: 20, r: 15.2, fill: 'none', stroke: ink, 'stroke-opacity': 0.35, 'stroke-width': 1 }),
    code ? s('text', { x: 20, y: 20.5, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: ink, 'font-size': size, class: 'em-code' }, code) : null);
}
/** Dark or light text, whichever reads better on `hex`. */
function inkOn(hex) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(hex.slice(1), 16);
  const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  const dark = 0.012, light = 0.86; // luminance of #1b1e22 and #f3efe4
  return (L + 0.05) / (dark + 0.05) >= (light + 0.05) / (L + 0.05) ? '#1b1e22' : '#f3efe4';
}

export function toast(msg, kind = '') {
  const box = document.getElementById('toasts');
  const el = h(`div.toast${kind ? '.' + kind : ''}`, msg);
  box.append(el);
  setTimeout(() => el.remove(), { error: 5200, lost: 9000 }[kind] ?? 3200);
}

/**
 * Ask a yes-or-no question in the game's own dialog (Escape or a click outside means no). Resolves to true or false.
 * `danger`: a yes loses something, so its button is red and the other one is the one in focus.
 * The browser's confirm() would stop the page, live updates included, until it's answered.
 */
export function ask(text, yes = 'Yes', no = 'Cancel', { danger = false } = {}) {
  const [title, ...more] = text.split('\n\n');
  return new Promise((done) => {
    const box = h(`dialog.ask${danger ? '.danger' : ''}`, { 'aria-labelledby': 'ask-q', on: {
      close: () => { box.remove(); done(box.returnValue === 'yes'); },
      click: (e) => { if (e.target === box) box.close(''); },
    } }, h('form', { method: 'dialog' },
      h('p.ask-q', { id: 'ask-q' }, title), more.map((x) => h('p.dim', x)),
      h('div.actions', h('button.btn', { value: '', autofocus: danger }, no), h(`button.btn.${danger ? 'lose' : 'primary'}`, { value: 'yes', autofocus: !danger }, yes))));
    document.body.append(box);
    box.showModal();
  });
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

export function stepper(value, { min = 0, max = 99, onChange }) {
  const out = h('output', String(value));
  const minus = h('button', { type: 'button', 'aria-label': 'Fewer', disabled: value <= min, on: { click: () => onChange(Math.max(min, value - 1)) } }, '−');
  const plus = h('button', { type: 'button', 'aria-label': 'More', disabled: value >= max, on: { click: () => onChange(Math.min(max, value + 1)) } }, '+');
  return h('div.stepper', minus, out, plus);
}

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
