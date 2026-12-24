// Telling a player it is their turn: the browser tab's title, a banner over the map, and a chime for those who want one.

/**
 * Where the turn stands for whoever is at this page. `was` is what the last call returned, null as the page opens.
 * `banner`: a turn of theirs has just begun. `sound`: and somebody else had the turn before it.
 */
export function turnNews(was, game, mine) {
  const power = game.order[game.turn], key = `${game.round}:${game.turn}`, yours = !game.winner && mine.includes(power);
  const banner = yours && !!was && was.key !== key;
  return { key, power, yours, banner, sound: banner && !was.yours };
}

export const sound = {
  get on() { return localStorage.getItem('gf.sound') === '1'; },
  set on(v) { localStorage.setItem('gf.sound', v ? '1' : '0'); },
};

// Browsers let a page make a sound only after its first click or key, so the audio is readied then.
let audio = null;
const ready = () => { if (sound.on && !audio) audio = new AudioContext(); };
globalThis.addEventListener?.('pointerdown', ready);
globalThis.addEventListener?.('keydown', ready);

/** Two soft notes, a fourth apart. Silent when the player hasn't asked for it, or hasn't touched the page yet. */
export function chime() {
  ready();
  if (!audio) return;
  audio.resume();
  [[392, 0], [523.25, 0.16]].forEach(([pitch, wait]) => {
    const note = audio.createOscillator(), level = audio.createGain(), at = audio.currentTime + wait;
    note.type = 'triangle';
    note.frequency.value = pitch;
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(0.22, at + 0.02);
    level.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
    note.connect(level).connect(audio.destination);
    note.start(at);
    note.stop(at + 0.75);
  });
}
