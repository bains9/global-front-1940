// The plastic pieces' pictures (2026-12-28): each one under a short address of its own. Before, a piece carried
// its whole picture as text in its href, 46,000 characters, and the map holds some 600 of them when zoomed in on
// Europe. A browser with an ad blocker reads every href on the page each time the page is restyled: a quarter
// second for every box, drag and redraw.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';

// Just enough of a browser to tint a piece: a sheet that loads, and canvases that each give a picture of their own.
const made = []; // the pictures the canvases were asked for, as bytes, in order
let canvases = 0;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ cell: [256, 192], cols: 2, order: ['infantry', 'tank'] }) });
globalThis.Image = class { set src(_) { queueMicrotask(() => this.onload()); } };
globalThis.document = { createElement: () => {
  const n = ++canvases;
  return { getContext: () => ({ drawImage() {}, fillRect() {} }), toDataURL: (type) => {
    const bytes = Buffer.concat([Buffer.from(`picture ${n} as ${type}, with bytes a text can't hold: \u0000\u00ff\u0089PNG`, 'latin1'), Buffer.alloc(34000, n)]); // the size of a real one
    made.push(bytes);
    return `data:${type};base64,${bytes.toString('base64')}`;
  } };
} };

const { loadPieces, pieceURL } = await import('../public/js/pieces.js');
before(loadPieces);

test('a piece has one short address for each nation\'s colour, not its whole picture as text', () => {
  const german = pieceURL('infantry', 'germany');
  assert.ok(german.length < 200, `short: ${german.length} characters`);
  assert.equal(pieceURL('infantry', 'germany'), german, 'the same address every time');
  assert.equal(made.length, 1, 'and the picture made once');
  assert.notEqual(pieceURL('infantry', 'ussr'), german, 'another colour is another picture');
  assert.notEqual(pieceURL('tank', 'germany'), german, 'and so is another piece');
});

test('the address leads to the picture the canvas drew, as a PNG', async () => {
  const from = made.length, picture = resolveObjectURL(pieceURL('tank', 'japan'));
  assert.ok(picture, 'something is kept under the address');
  assert.equal(picture.type, 'image/png');
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), made[from]);
});
