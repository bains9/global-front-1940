// Dice thrown on screen (2026-12-22): a roll's dice tumble across the battle, land on what the server rolled, and are
// then lined up by the units that rolled them (game.js). They act the roll out; they decide nothing. The attacker's are
// red, the defender's white. The library and the way it is driven come from a virtual tabletop of ours (dice3d.ts there); it loads
// the first time a battle opens, so the game itself opens no slower. Each device can turn them off in the menu, and one
// set to reduce motion starts with them off.
const LIB = '/vendor/dice-box-threejs.js';
const KEY = 'gf.dice3d';
const PAINT = {
  att: { background: '#b3122a', foreground: '#fff6ec', outline: '#b3122a', edge: '#7d0c1c' },
  def: { background: '#f3efe4', foreground: '#1d1a14', outline: '#f3efe4', edge: '#cdc5b0' },
};
/** Where the pips sit on each face, on a die 24 wide. The flat dice in the rows (faceoff.js) use the same. */
export const PIPS = [[], [[12, 12]], [[7, 7], [17, 17]], [[6.5, 6.5], [12, 12], [17.5, 17.5]], [[7, 7], [17, 7], [7, 17], [17, 17]],
  [[6.5, 6.5], [17.5, 6.5], [12, 12], [6.5, 17.5], [17.5, 17.5]], [[7, 6], [17, 6], [7, 12], [17, 12], [7, 18], [17, 18]]];
const LONGEST = 6000; // ms: a throw that hasn't settled by then is taken as it lies

export const dice3d = {
  get on() {
    const v = localStorage.getItem(KEY);
    return v ? v === '1' : !matchMedia('(prefers-reduced-motion: reduce)').matches;
  },
  set on(v) { localStorage.setItem(KEY, v ? '1' : '0'); },
};

let box = null, layer = null, stop = null;

/** Fetch the dice ahead of the first throw. */
export const warm = () => { if (dice3d.on) ready().catch(() => {}); };
/** End the throw that is on now: its dice count as landed. */
export const skipThrow = () => stop?.();

function ready() {
  layer ??= document.body.appendChild(Object.assign(document.createElement('div'), { id: 'dice-layer' }));
  return box ??= make().catch((e) => { box = null; layer.replaceChildren(); throw e; });
}

async function make() {
  const { default: DiceBox } = await import(LIB);
  const b = new DiceBox('#dice-layer', { sounds: false, shadows: true, theme_surface: 'green-felt', theme_material: 'glass', gravity_multiplier: 520, strength: 1, baseScale: 42 });
  await b.initialize();
  b.sets = {};
  for (const side of ['att', 'def']) b.sets[side] = await b.DiceColors.makeColorSet({ name: `gf-${side}`, ...PAINT[side], texture: 'none', material: 'none' });
  const create = b.DiceFactory.create.bind(b.DiceFactory);
  b.DiceFactory.create = (type) => { b.DiceFactory.applyColorSet(b.sets[b.side]); const die = create(type); pips(die, PAINT[b.side]); return die; };
  const vectors = b.getNotationVectors.bind(b);
  b.getNotationVectors = (...a) => aim(vectors(...a), b);
  return b;
}

// The library writes numbers on its dice; ours have pips. Each face's picture is drawn once and shared by every die of its colour.
const painted = new WeakSet();
function pips(die, { background, foreground }) {
  die.material.forEach((m, i) => {
    m.bumpMap = null;
    const face = i - 1, img = m.map?.image; // faces 1 to 6 are materials 2 to 7
    if (!PIPS[face]?.length || !img || painted.has(img)) return;
    painted.add(img);
    const c = img.getContext('2d'), k = img.width / 24;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = background;
    c.fillRect(0, 0, img.width, img.height);
    c.fillStyle = foreground;
    for (const [x, y] of PIPS[face]) { c.beginPath(); c.arc((12 + (x - 12) * 0.82) * k, (12 + (y - 12) * 0.82) * k, 1.95 * k, 0, 7); c.fill(); }
    m.map.needsUpdate = true;
  });
}

// The attacker throws from the left, the defender from the right.
function aim(throw_, b) {
  const { containerWidth: w, containerHeight: ht } = b.display, from = b.side === 'att' ? -1 : 1;
  for (const v of throw_.vectors) {
    const speed = w * (1.3 + Math.random() * 1.9), turn = (Math.random() - 0.5) * 0.9; // slow and fast ones, so they spread out
    v.pos.x = from * w * (0.72 + Math.random() * 0.16);
    v.pos.y = (Math.random() - 0.5) * ht * 1.2;
    v.velocity.x = -from * speed * Math.cos(turn);
    v.velocity.y = speed * Math.sin(turn);
  }
  return throw_;
}

const still = ({ body: d }) => d.sleepState >= 2 || (d.sleepState >= 1 && d.velocity.lengthSquared() + d.angularVelocity.lengthSquared() < 400);

/**
 * Throw one side's dice ('att' or 'def') over a part of the page (`area`, a DOMRect) to land on `values`. Resolves when
 * they lie still, or at once on skipThrow(), with where each one lies: [{ x, y, turn, size }] in page pixels. Null when
 * no dice could be thrown (turned off, a page nobody is looking at, no 3D on this device).
 */
export async function throwDice(area, side, values) {
  if (!dice3d.on || document.hidden || !values.length || area.width < 80) return null;
  skipThrow();
  let stopped = false;
  stop = () => { stopped = true; };
  const mine = stop;
  try {
    const b = await ready();
    if (stopped) return null;
    Object.assign(layer.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` });
    layer.classList.add('on');
    b.side = side;
    b.setDimensions();
    const thrown = b.roll(`${values.length}d6@${values.join(',')}`);
    await new Promise((done, failed) => {
      thrown.catch(failed);
      const start = performance.now();
      let since = 0;
      const end = () => { clearTimeout(timer); done(); }, timer = setTimeout(end, LONGEST + 500);
      const look = (now) => {
        if (stopped || now - start > LONGEST) return end();
        if (!b.diceList.length || !b.diceList.every((d) => d.body && still(d))) since = 0;
        else if (!since) since = now;
        else if (now - since > 90) return end();
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    return stopped ? null : b.diceList.map((d) => spot(d, b.camera.position.z, area));
  } catch (e) {
    console.warn('The dice could not be thrown:', e);
    return null;
  } finally {
    if (stop === mine) { stop = null; layer?.classList.remove('on'); (await box?.catch(() => null))?.clearDice(); }
  }
}

// Where a die lies on the page, how far it is turned (a square looks the same every quarter turn) and how big it looks.
function spot(die, eye, area) {
  const { position: p, quaternion: q } = die, f = eye / (eye - p.z);
  const axes = [[1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.y + q.z * q.w), 2 * (q.x * q.z - q.y * q.w)], [2 * (q.x * q.y - q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.x * q.w)]];
  const [x, y] = Math.abs(axes[0][2]) < Math.abs(axes[1][2]) ? axes[0] : axes[1]; // an edge that lies flat
  let turn = ((Math.atan2(-y, x) * 180) / Math.PI) % 90;
  if (turn > 45) turn -= 90; else if (turn < -45) turn += 90;
  die.geometry.computeBoundingBox();
  const { min, max } = die.geometry.boundingBox;
  return { x: area.left + area.width / 2 + p.x * f, y: area.top + area.height / 2 - p.y * f, turn, size: (max.x - min.x) * f };
}
