// The nine powers, in turn order. `code` is the short label on the nation's badge (ui.js emblem):
// a plain colour disc with letters, never a flag, roundel or other real wartime insignia.
// `land`, where there is one, is the colour of its territories: Soviet land covers so much of the map that it takes a
// softer red than the units standing on it.
export const ORDER = ['germany', 'ussr', 'japan', 'usa', 'china', 'uk', 'italy', 'anzac', 'france'];

export const POWERS = {
  germany: { name: 'Germany',        adj: 'German',   code: 'GER', side: 'axis',   color: '#6b7077', dark: '#3c3f44' },
  ussr:    { name: 'Soviet Union',   adj: 'Soviet',   code: 'SOV', side: 'allies', color: '#a8302a', dark: '#5e1613', land: '#b66359' },
  japan:   { name: 'Japan',          adj: 'Japanese', code: 'JPN', side: 'axis',   color: '#e3a33a', dark: '#8a5b12' },
  usa:     { name: 'United States',  adj: 'American', code: 'USA', side: 'allies', color: '#4f7d3b', dark: '#2a4620' },
  china:   { name: 'China',          adj: 'Chinese',  code: 'CHN', side: 'allies', color: '#7d5f9e', dark: '#43305a' },
  uk:      { name: 'United Kingdom', adj: 'British',  code: 'UK', side: 'allies', color: '#b49558', dark: '#64502a' },
  italy:   { name: 'Italy',          adj: 'Italian',  code: 'ITA', side: 'axis',   color: '#7c5a3c', dark: '#43301e' },
  anzac:   { name: 'ANZAC',          adj: 'ANZAC',    code: 'ANZ', side: 'allies', color: '#5f8c8c', dark: '#2f4d4d' },
  france:  { name: 'France',         adj: 'French',   code: 'FRA', side: 'allies', color: '#3d6eb4', dark: '#1e3a63' },
};

// Colours for territories no power owns. Dutch land is friendly to the Allies, like a neutral that leans to them.
export const NEUTRAL_COLORS = { strict: '#d9cbb0', axis: '#d79a8b', allies: '#a3c1cf', dutch: '#a3c1cf', impassable: '#a9a69d' };

export const SIDES = { axis: ['germany', 'japan', 'italy'], allies: ['ussr', 'usa', 'china', 'uk', 'anzac', 'france'] };

export const sideOf = (p) => POWERS[p]?.side ?? null;
