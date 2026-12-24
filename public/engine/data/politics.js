// Political map fits: where the standard rules name a place or half of the board, the spaces of ours that play it
// (audit D19-D26, D66). Chosen 2026-12-22; change them here. board.js passes them to useMap(), which puts each tag on its
// zones. The board itself (territories.js) is not touched.
import { LANDS, SEAS } from './territories.js';

// Which half of the standard two-map board each space is on (D19, D22): the printed Pacific map's territories, and its
// sea zones 1-63. Everything else is on the Europe map. A victory city keeps the theatre it already has (D05).
const PACIFIC = new Set([
  'timguska', 'evenkia', 'yenisey', 'yakut-ssr', 'buryatia', 'sakha', 'siberia', 'amur', 'soviet-far-east',
  'olgiy', 'dzavhan', 'tsagaan-olom', 'central-mongolia', 'ulaanbaatar', 'buyant-uhaa',
  'kansu', 'tsinghai', 'sikang', 'suiyuyan', 'chahar', 'shensi', 'hopei', 'anhwe', 'szechwan', 'kweichow', 'hunan', 'yunnan',
  'jehol', 'shantung', 'kiangsu', 'kiangsi', 'kwangsi', 'manchuria', 'kwangtung', 'hainan', 'tibet',
  'japan', 'okinawa', 'iwo-jima', 'korea', 'formosa',
  'india', 'ceylon', 'burma', 'shan-state', 'malaya', 'thailand', 'french-indochina',
  'british-borneo', 'philippines', 'sumatra', 'java', 'celebes', 'dutch-new-guinea',
  'guam', 'marianas', 'carolines', 'palau', 'marshall-islands', 'gilberts', 'wake', 'midway', 'johnston', 'line-islands', 'hawaii', 'aleutians',
  'samoa', 'fiji', 'new-hebrides', 'solomon-islands', 'new-britain', 'new-guinea',
  'western-australia', 'northern-territory', 'queensland', 'new-south-wales', 'victoria', 'south-australia', 'new-zealand',
  'alaska', 'northwest-territories', 'british-columbia', 'western-us', 'mexico',
]);
const landTheatre = (l) => l.theatre ?? (PACIFIC.has(l.id) ? 'pacific' : 'europe');
const seaTheatre = (z) => (+z.id.slice(2) <= 63 ? 'pacific' : 'europe');
const NORTH_AMERICA = ['alaska', 'aleutians', 'western-us', 'central-us', 'eastern-us', 'british-columbia', 'northwest-territories',
  'prairies', 'ontario', 'quebec', 'maritimes', 'newfoundland', 'mexico', 'southeast-mexico', 'central-america'];

export const TAGS = {
  theatre: Object.fromEntries([...LANDS.map((l) => [l.id, landTheatre(l)]), ...SEAS.map((z) => [z.id, seaTheatre(z)])]),
  // D19: the open North Atlantic zone US warships may patrol into while the US is at peace with Germany and Italy.
  usPatrol: ['sz102'],
  // D20: an Axis capture of any of these lets the United States declare war. The US, Canada, Alaska with the
  // Aleutians, Mexico and Central America; not Greenland or the Caribbean islands.
  northAmerica: NORTH_AMERICA,
  // D85: which of the UK's two economies a territory belongs to while the UK holds it, where that isn't its half of the
  // board: West India counts in the Pacific, North America's Pacific side in Europe.
  economy: { 'west-india': 'pacific', ...Object.fromEntries(NORTH_AMERICA.map((id) => [id, 'europe'])) },
  // D25: "the United States' mainland territories (Western United States and Alaska)".
  usMainland: ['western-us', 'alaska'],
  // D74: the three territories whose factories start minor and become major when the US goes to war.
  usFactory: ['eastern-us', 'central-us', 'western-us'],
  // D26: Dutch territories (the list in D87).
  dutch: ['sumatra', 'java', 'celebes', 'dutch-new-guinea', 'dutch-guiana'],
  // D48, Bloodbath only: the islands whose capture by the Allies opens Japan's kamikaze strikes.
  kamikazeIsle: ['philippines', 'marianas', 'okinawa', 'guam', 'iwo-jima'],
  // D66: the six territories of the Soviet-Mongolian Defense Pact, and Korea, which breaks it if the Soviets attack first.
  mongolia: ['olgiy', 'dzavhan', 'tsagaan-olom', 'central-mongolia', 'ulaanbaatar', 'buyant-uhaa'],
  korea: ['korea'],
};
