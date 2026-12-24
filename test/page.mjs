// Just enough of a page for the screens to draw themselves on, without a browser.
export class Node {}
export class El extends Node {
  constructor(tag) { super(); this.tag = tag; this.kids = []; this.on = {}; this.attrs = {}; this.style = {}; this.value = ''; this.disabled = false; this.checked = false; this.selected = false; this.hidden = false; this.classes = new Set(); this.parent = null;
    this.classList = { add: (c) => this.classes.add(c), toggle: (c, v) => { if (v) this.classes.add(c); else this.classes.delete(c); } }; }
  append(...xs) { for (const x of xs) { if (x instanceof El) x.parent = this; this.kids.push(x); } }
  after(x) { if (!this.parent) return; if (x.parent) x.parent.kids = x.parent.kids.filter((k) => k !== x); x.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, x); }
  replaceChildren(...xs) { for (const k of this.kids) k.parent = null; this.kids = []; this.append(...xs); }
  remove() { this.parent?.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; }
  get firstChild() { return this.kids[0] ?? null; }
  addEventListener(e, f) { this.on[e] = f; }
  setAttribute(k, v) { if (k === 'value') this.value = v; else if (k === 'class') v.split(' ').forEach((c) => this.classes.add(c)); else this.attrs[k] = v; }
  get all() { return [this, ...this.kids.flatMap((k) => (k instanceof El ? k.all : []))]; }
  get text() { return this.kids.map((k) => (k instanceof El ? k.text : k.data)).join(''); }
  querySelector(q) { return this.all.find((e) => e.classes.has(q.slice(1))) ?? null; }
  has(e) { return this.all.includes(e); }
}
globalThis.Node = Node;
globalThis.document = { createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), createTextNode: (data) => Object.assign(new Node(), { data }), head: new El('head') };
globalThis.location = { origin: 'https://front.example' };
