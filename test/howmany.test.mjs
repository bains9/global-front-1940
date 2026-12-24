// The small panel where units were dropped: how many of them go (2026-12-23: "and then choose qty").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { El } from './page.mjs';
import { HowMany } from '../public/js/howmany.js';

const off = (b) => b.attrs['aria-disabled'] === 'true';
const men = (n = 4, max = 4) => ({ key: 'infantry', name: 'Infantry', n, max, icon: new El('img') });
const tanks = (n = 3, max = 3) => ({ key: 'tank', name: 'Tank', n, max, icon: new El('img') });
const open = (view = {}) => {
  const said = [];
  const box = new HowMany({ onSet: (k, n) => said.push([k, n]), onAll: () => said.push('all'), onRaid: (v) => said.push(['raid', v]), onWay: (v) => said.push(['way', v]), onGo: () => said.push('go'), onCancel: () => said.push('cancel') });
  box.show({ kind: 'attack', title: 'Attack France', order: 'Attack France with 4 infantry', rows: [men()], note: '', raid: null, ...view });
  const button = (text) => box.el.all.find((e) => e.tag === 'button' && (e.text === text || e.attrs['aria-label'] === text));
  const key = (k, target = box.el) => { const e = { key: k, target, stops: 0, preventDefault() { this.stops++; }, stopPropagation() { this.stops++; } }; box.el.on.keydown(e); return e; };
  return { box, said, button, key, field: (i = 0) => box.el.all.filter((e) => e.tag === 'input' && e.attrs.inputmode === 'numeric')[i] };
};

test('it starts at the number given, and its button says what will happen', () => {
  const { box, field, button } = open();
  assert.equal(field().value, '4');
  assert.match(box.el.text, /Attack France/);
  assert.match(box.el.text, /of 4/);
  assert.ok(button('Attack France with 4 infantry'));
  assert.equal(off(button('More')), true);
  assert.equal(off(button('Fewer')), false);
});

test('the buttons ask for one fewer, one more, or all; the numbers change in place', () => {
  const { box, said, button, field } = open();
  const fewer = button('Fewer'), input = field();
  fewer.on.click();
  assert.deepEqual(said, [['infantry', 3]]);
  box.show({ kind: 'attack', title: 'Attack France', order: 'Attack France with 3 infantry', rows: [men(3)], note: '', raid: null });
  assert.equal(button('Fewer'), fewer, 'the same button, so holding or tabbing to it is not cut off');
  assert.equal(input.value, '3');
  button('More').on.click();
  button('All').on.click();
  assert.deepEqual(said.slice(1), [['infantry', 4], 'all']);
});

test('one type goes down to one; with more types a row may go to none', () => {
  const one = open({ rows: [men(1)] });
  assert.equal(off(one.button('Fewer')), true);
  const two = open({ rows: [men(1), tanks()] });
  assert.equal(off(two.button('Fewer')), false);
});

test('a button with nothing left to do is grey and does nothing, but keeps the keyboard: the next Enter must not land on Attack', () => {
  const { said, button } = open({ rows: [men(1, 1)] });
  for (const name of ['Fewer', 'More', 'All']) {
    assert.equal(off(button(name)), true, name);
    assert.equal(button(name).disabled, false, `${name} can still hold the focus`);
    button(name).on.click();
  }
  assert.deepEqual(said, []);
});

test('a number can be typed', () => {
  const { said, field } = open();
  field().value = '2';
  field().on.input();
  field().value = '';
  field().on.input();
  assert.deepEqual(said, [['infantry', 2]], 'an emptied field is somebody still typing');
});

test('Enter sends them, Escape calls it off, arrows count; Enter on Cancel is Cancel', () => {
  const { said, key, button, field } = open({ rows: [men(2)] });
  assert.equal(key('Enter', field()).stops, 2, 'the page below hears nothing of it');
  key('Escape', field());
  key('ArrowUp', field());
  key('ArrowDown', field());
  assert.deepEqual(said, ['go', 'cancel', ['infantry', 3], ['infantry', 1]]);
  assert.equal(key('Enter', button('Cancel')).stops, 0, 'the button does its own work');
  assert.equal(said.length, 4);
});

test('Enter on one of the panel\'s other buttons presses that button, and sends nobody', () => {
  const { said, button, key } = open({ rows: [men(3), tanks(1)] });
  for (const name of ['Fewer', 'More', 'All', 'Cancel']) {
    const e = key('Enter', button(name));
    assert.deepEqual(said, [], name);
    assert.equal(e.stops, 0, 'left to the browser, which clicks the button');
  }
});

test('a landing shows its steps, and the way over can be changed', () => {
  const land = { steps: ['Load onto 1 transport in Baltic Sea', 'Sail to Kattegat', 'Land in Norway'], ways: { on: 'sz113', list: [{ key: 'sz113', name: 'Kattegat' }, { key: 'sz112', name: 'North Sea' }] } };
  const { box, said } = open({ title: 'Attack Norway by sea', ...land });
  const items = () => box.el.all.filter((e) => e.tag === 'li').map((e) => e.text);
  assert.deepEqual(items(), land.steps);
  const select = box.el.all.find((e) => e.tag === 'select');
  assert.deepEqual(select.kids.map((o) => o.text), ['Kattegat', 'North Sea']);
  select.on.change({ target: { value: 'sz112' } });
  assert.deepEqual(said, [['way', 'sz112']]);
  box.show({ kind: 'attack', title: 'Attack Norway by sea', order: 'Attack Norway with 2 infantry', rows: [men(2)], note: '', raid: null, steps: ['Load onto 1 transport in Baltic Sea', 'Sail to North Sea', 'Land in Norway'], ways: { ...land.ways, on: 'sz112' } });
  assert.equal(box.el.all.find((e) => e.tag === 'select'), select, 'the same control');
  assert.equal(select.value, 'sz112');
  assert.equal(items()[1], 'Sail to North Sea');
});

test('what an order still needs stands apart from the small print, and goes when it is met', () => {
  const { box } = open({ note: 'Only 2 fit.', warn: 'Send warships too.' }), line = () => box.el.all.find((e) => e.classes.has('hm-warn'));
  assert.equal(line().text, 'Send warships too.');
  assert.equal(line().hidden, false);
  box.show({ kind: 'attack', title: 'Attack France', order: 'Attack France with 4 infantry', rows: [men()], note: '', raid: null });
  assert.equal(line().hidden, true);
});

test('what grows can scroll; the title, what is still needed and the buttons always stay in sight', () => {
  const { box, button } = open({ steps: ['Load', 'Sail', 'Land'], note: 'Only 2 fit.', warn: 'Send warships too.', ways: { on: 'a', list: [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }] } });
  const by = (c) => box.el.all.find((e) => e.classes.has(c)), body = by('hm-body');
  for (const c of ['hm-rows', 'hm-steps', 'hm-way', 'dim']) assert.ok(body.has(by(c)), c);
  for (const e of [by('hm-warn'), button('Cancel'), button('Attack France with 4 infantry'), box.el.all.find((x) => x.tag === 'h3')]) assert.equal(body.has(e), false);
});

test('with one way over there is nothing to choose, and without a landing no steps', () => {
  const one = open({ steps: ['Sail to Kattegat', 'Land in Norway'], ways: null });
  assert.equal(one.box.el.all.some((e) => e.tag === 'select'), false);
  assert.equal(open().box.el.all.some((e) => e.tag === 'li'), false);
});

test('with nobody chosen there is nothing to send', () => {
  const { said, key, button } = open({ rows: [men(0), tanks(0)], order: '' });
  assert.equal(button('Choose how many').disabled, true);
  key('Enter');
  assert.deepEqual(said, []);
});

test('it says who defends the place, and leaves the line out where nobody has to be fought', () => {
  const { box } = open({ against: 'Against 5 infantry' });
  const line = box.el.all.find((e) => e.text === 'Against 5 infantry');
  assert.equal(line.hidden, false);
  const quiet = open().box;
  assert.equal(quiet.el.all.filter((e) => e.classes.has('against')).every((e) => e.hidden), true);
});

test('it names the units that stay behind, and offers a bombing raid only where there is one', () => {
  const plain = open({ note: 'Can\'t go there: artillery.' });
  assert.match(plain.box.el.text, /Can't go there: artillery/);
  assert.equal(plain.box.el.all.some((e) => e.attrs.type === 'checkbox'), false);
  const raid = open({ raid: { on: false, text: 'Bomb the factory instead' } });
  const box = raid.box.el.all.find((e) => e.attrs.type === 'checkbox');
  box.checked = true;
  box.on.change({ target: box });
  assert.deepEqual(raid.said, [['raid', true]]);
});
