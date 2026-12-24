// The log keeps its reader's place: at the end while they follow it, on their own line while they read further up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showLines } from '../public/js/feed.js';

/** A box on the page `tall` pixels high, with lines of 20 pixels, which scrolls as a browser's does. */
class Box {
  constructor(tall) { this.clientHeight = tall; this.kids = []; this.top = 0; }
  get scrollHeight() { return Math.max(this.clientHeight, this.kids.length * 20); }
  get scrollTop() { return this.top = Math.min(this.top, this.scrollHeight - this.clientHeight); }
  set scrollTop(v) { this.top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); }
  get firstChild() { const k = this.kids[0]; return k && { remove: () => { this.kids.shift(); } }; }
  append(...xs) { this.kids.push(...xs); }
  replaceChildren(...xs) { this.kids = [...xs]; }
  get fromEnd() { return this.scrollHeight - this.scrollTop - this.clientHeight; }
  /** The line at the top of what can be seen. */
  get reading() { return this.kids[Math.floor(this.scrollTop / 20)]; }
}
const lines = (from, to) => Array.from({ length: to - from }, (_, i) => ({ key: `${from + i}`, draw: () => `line ${from + i}` }));

test('a reader at the end stays there when the box gets shorter or taller as lines come in', () => {
  const box = new Box(400);
  showLines(box, 'log', lines(0, 50));
  assert.equal(box.fromEnd, 0);
  box.clientHeight = 120; // the panel above it grew
  showLines(box, 'log', lines(0, 60));
  assert.equal(box.fromEnd, 0, 'shorter');
  box.clientHeight = 500;
  showLines(box, 'log', lines(5, 70));
  assert.equal(box.fromEnd, 0, 'taller');
  box.clientHeight = 100;
  showLines(box, 'log', lines(5, 70));
  assert.equal(box.fromEnd, 0, 'nothing new to show, but shorter again');
});

test('a reader further up stays on their line, also when the box changes size', () => {
  const box = new Box(400);
  showLines(box, 'log', lines(0, 50));
  box.scrollTop = 200;
  box.clientHeight = 120;
  showLines(box, 'log', lines(0, 60));
  assert.equal(box.reading, 'line 10');
  showLines(box, 'log', lines(5, 70)); // the oldest lines go
  assert.equal(box.reading, 'line 10');
  box.scrollTop = 99999; // back to the end: following again
  showLines(box, 'log', lines(5, 72));
  box.clientHeight = 60;
  showLines(box, 'log', lines(5, 80));
  assert.equal(box.fromEnd, 0);
});
