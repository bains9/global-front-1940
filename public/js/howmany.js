// The small panel where units were dropped: how many of them go (2026-12-23: "and then choose qty").
// It only shows what the game screen gives it and passes on what is asked for. It changes in place, so a number being typed
// or a button being tabbed to isn't lost when the counts change.
import { h, clear } from './ui.js';

/** Greyed out, but still able to hold the keyboard focus: a button switched off under somebody's finger would drop it. */
const grey = (b, yes) => b.setAttribute('aria-disabled', String(!!yes));

export class HowMany {
  /** `on`: onSet(key, n), onAll(), onRaid(yes), onWay(key), onGo(), onCancel(). */
  constructor(on) {
    this.on = on;
    this.el = h('section.howmany', { role: 'dialog', tabindex: '-1', hidden: true, on: { keydown: (e) => this.key(e) } });
  }

  hide() { this.el.hidden = true; this.view = this.parts = null; clear(this.el); }

  /**
   * `view`: { kind: 'attack' or 'move', title, against: who defends the place, order: the words on the button ('' while nobody is
   * chosen), rows: [{ key, name, icon, n, max }], note, warn: what the order still needs, behind: who it leaves on the transport,
   * raid: { on, text } or null, steps: the orders of a landing
   * across the sea in words, or null, ways: { on, list: [{ key, name }] }: the seas it could land from, or null with no choice }.
   */
  show(view) {
    const made = JSON.stringify([view.rows.map((r) => r.key), !!view.raid, !!view.steps, view.ways?.list]);
    if (!this.parts || this.made !== made) this.build(view);
    this.made = made;
    this.view = view;
    const { title, against, note, warn, behind, all, go, raid, rows, steps, way } = this.parts, least = this.least();
    this.el.hidden = false;
    this.el.setAttribute('aria-label', view.title);
    this.el.classList.toggle('attack', view.kind === 'attack');
    title.replaceChildren(document.createTextNode(view.title));
    for (const [el, text] of [[against, view.against], [note, view.note], [warn, view.warn], [behind, view.behind]]) { el.replaceChildren(document.createTextNode(text || '')); el.hidden = !text; }
    for (const [i, r] of view.rows.entries()) {
      const at = rows[i];
      if (at.field.value !== String(r.n)) at.field.value = String(r.n);
      at.of.replaceChildren(document.createTextNode(`of ${r.max}`));
      grey(at.fewer, r.n <= least);
      grey(at.more, r.n >= r.max);
    }
    grey(all, this.full());
    if (raid) raid.checked = view.raid.on;
    steps?.replaceChildren(...view.steps.map((x) => h('li', x)));
    if (way) way.value = view.ways.on;
    go.disabled = !view.order;
    go.replaceChildren(document.createTextNode(view.order || 'Choose how many'));
  }

  full() { return this.view.rows.every((r) => r.n === r.max); }
  least() { return this.view.rows.length > 1 ? 0 : 1; }

  build(view) {
    const rowOf = (key) => this.view.rows.find((r) => r.key === key), step = (key, by) => { const r = rowOf(key), n = r.n + by; if (n >= this.least() && n <= r.max) this.on.onSet(key, n); };
    const rows = view.rows.map((r) => {
      const field = h('input', { type: 'text', inputmode: 'numeric', maxlength: '3', autocomplete: 'off', 'aria-label': `How many: ${r.name}`, value: String(r.n), on: {
        input: () => { const n = parseInt(field.value, 10); if (n >= 0) this.on.onSet(r.key, n); },
        blur: () => { if (this.view) field.value = String(rowOf(r.key)?.n ?? ''); },
        focus: () => field.select?.(),
      } });
      const fewer = h('button', { type: 'button', 'aria-label': 'Fewer', on: { click: () => step(r.key, -1) } }, '−');
      const more = h('button', { type: 'button', 'aria-label': 'More', on: { click: () => step(r.key, 1) } }, '+');
      const of = h('span.of');
      return { key: r.key, field, fewer, more, of, el: h('div.hm-row', r.icon, h('span.hm-name', r.name), h('div.stepper', fewer, field, more), of) };
    });
    const title = h('h3'), against = h('p.against'), note = h('p.dim'), warn = h('p.hm-warn'), behind = h('p.hm-behind'), all = h('button.btn', { type: 'button', on: { click: () => { if (!this.full()) this.on.onAll(); } } }, 'All');
    const raid = view.raid ? h('input', { type: 'checkbox', on: { change: (e) => this.on.onRaid(e.target.checked) } }) : null;
    const steps = view.steps ? h('ol.hm-steps') : null;
    const way = view.ways ? h('select.input', { on: { change: (e) => this.on.onWay(e.target.value) } }, view.ways.list.map((w) => h('option', { value: w.key }, w.name))) : null;
    const go = h('button.btn.primary', { type: 'button', on: { click: () => this.go() } });
    this.cancel = h('button.btn', { type: 'button', on: { click: () => this.on.onCancel() } }, 'Cancel');
    this.parts = { title, against, note, warn, behind, all, go, raid, rows, steps, way };
    clear(this.el).append(title, against,
      h('div.hm-body', h('div.hm-rows', rows.map((r) => r.el)), ...(steps ? [steps] : []), ...(way ? [h('label.hm-way', 'Land from', way)] : []), note,
        ...(raid ? [h('label.check', raid, view.raid.text)] : [])),
      warn, behind, h('div.hm-acts', all, this.cancel), go);
  }

  /** On a computer a number is ready to be typed over, the first or that of row `key`; on a touch screen that would bring the keyboard up. */
  focus(touch, key) {
    const to = touch ? this.el : (this.parts?.rows.find((r) => r.key === key) ?? this.parts?.rows[0])?.field;
    to?.focus?.({ preventScroll: true });
  }

  go() { if (this.view?.order) this.on.onGo(); }

  key(e) {
    if (!this.view) return;
    const { all, rows, way } = this.parts, others = [this.cancel, all, way, ...rows.flatMap((r) => [r.fewer, r.more])];
    if (e.key === 'Enter' && others.includes(e.target)) return; // Enter presses the button it is on
    const at = this.parts.rows.findIndex((r) => r.field === e.target), row = this.view.rows[at], by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (e.key === 'Enter') this.go();
    else if (e.key === 'Escape') this.on.onCancel();
    else if (by && row) { if (row.n + by >= this.least() && row.n + by <= row.max) this.on.onSet(row.key, row.n + by); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
