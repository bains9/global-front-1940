// The nations' colours on each map skin (review of 22 December: Soviet land was the loudest thing on the board, and hid its own units).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORDER, POWERS } from '../public/engine/powers.js';
import { SKINS } from '../public/js/board.js';

const linear = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const light = (hex) => { const [r, g, b] = linear(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG contrast: 1 is no difference at all. */
const contrast = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
/** OKLab, where distance is how different two colours look, and distance from grey is how strong one is. */
const oklab = (hex) => {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const apart = (a, b) => { const [p, q] = [oklab(a), oklab(b)]; return Math.hypot(...p.map((x, i) => x - q[i])); };
const strength = (hex) => Math.hypot(...oklab(hex).slice(1));
const others = ORDER.filter((p) => p !== 'ussr');

for (const skin of Object.values(SKINS)) {
  const land = (p) => skin.land(p, null);

  test(`${skin.name}: Soviet units stand out on Soviet land`, () => {
    assert.ok(contrast(land('ussr'), POWERS.ussr.color) >= 1.5, contrast(land('ussr'), POWERS.ussr.color).toFixed(2));
  });

  test(`${skin.name}: Soviet land is not the loudest on the map, big as it is`, () => {
    const louder = others.filter((p) => strength(land(p)) > strength(land('ussr')));
    assert.ok(louder.length >= 2, `only ${louder.join() || 'nobody'} is stronger`);
  });

  test(`${skin.name}: Soviet land looks less like any other nation's than the closest two others look like each other`, () => {
    const closest = Math.min(...others.flatMap((p, i) => others.slice(i + 1).map((q) => apart(land(p), land(q)))));
    const beside = { ...Object.fromEntries(others.map((p) => [p, land(p)])), 'pro-Axis Finland': skin.land(null, 'axis') };
    for (const [who, c] of Object.entries(beside)) assert.ok(apart(land('ussr'), c) > closest, `${who}: ${apart(land('ussr'), c).toFixed(3)} against ${closest.toFixed(3)}`);
  });
}
