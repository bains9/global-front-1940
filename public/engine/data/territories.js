// Global Front 1940 — the board. Hand-authored; the single source of truth for territories and sea zones.
// `countries`, `seed`, `synthetic`, `claim` and `vcAt` are only read by tools/build-map.mjs (the map pipeline).
//   countries: Natural Earth country names whose land forms this territory. Territories that share a country
//              (directly or through a chain) form one region; a region's land is split between their seeds.
//   seed:      [lon, lat] inside the territory's land.
//   synthetic: radius (map units) of a round island/enclave drawn at the seed, for places missing from the data.
//   extra:     more [lon, lat] anchors for a long territory that one seed can't cover.
//   carve:     [{ from, ring }]; land inside the ring of [lon, lat] points is taken out of the countries in `from`
//              ('all' for every country), for outlines that aren't a country's.
//   claim:     [[lon0, lat0, lon1, lat1], ...] boxes; seedless islands of the region inside them go to this territory.

const land = (id, name, owner, value, countries, seed, x = {}) => ({
  id, name, owner, value,
  vc: x.vc ?? null,
  capital: x.capital ?? null,
  factory: x.factory ?? null,
  airbase: !!x.airbase,
  navalbase: !!x.navalbase,
  neutral: x.neutral ?? null,
  garrison: x.garrison ?? 0,
  china: !!x.china,
  ...(x.vcAt ? { vcAt: x.vcAt } : {}),                // [lon, lat] of the victory city: its red marker on the map
  ...(x.pointCity ? { pointCity: x.pointCity, pointCityAt: x.pointCityAt } : {}), // a city that counts only for Bloodbath's points (points.js)
  ...(x.theatre ? { theatre: x.theatre } : {}),       // 'europe' | 'pacific': where a victory city counts (audit D05)
  ...(x.impassable ? { impassable: true } : {}),      // no unit may enter or pass (audit D04): the Himalayas, the Sahara, the Pripet Marshes
  countries, seed,
  ...(x.synthetic ? { synthetic: x.synthetic } : {}),
  ...(x.claim ? { claim: x.claim } : {}),
  ...(x.extra ? { extra: x.extra } : {}),
  ...(x.carve ? { carve: x.carve } : {}),
});
const strict = (garrison, x = {}) => ({ neutral: 'strict', garrison, ...x });
const proAxis = (garrison, x = {}) => ({ neutral: 'axis', garrison, ...x });
const proAllies = (garrison, x = {}) => ({ neutral: 'allies', garrison, ...x });

const SOVIET = ['Russia', 'Ukraine', 'Belarus', 'Moldova', 'Georgia', 'Armenia', 'Azerbaijan', 'Kazakhstan', 'Uzbekistan', 'Tajikistan', 'Kyrgyzstan'];
const REICH = ['Germany', 'Austria'];
const CHINA = ['China', 'Macao'];
const INDIA = ['India', 'Pakistan', 'Bangladesh', 'Nepal', 'Bhutan', 'Siachen Glacier'];
const USA = ['United States of America'];
const INDIES = ['Indonesia', 'Timor-Leste'];
const INDOCHINA = ['Myanmar', 'Thailand'];
const AEGEAN = ['Greece', 'Turkey'];

// The territories, their owners, values, bases and land borders are the real Global 1940 ones (a printed copy of the map, matched
// 22 Dec 2026); the outlines are ours. tools/borders.mjs lists the borders, and the map build fails if ours differ.
export const LANDS = [
  // ---------------------------------------------------------------- Western Europe
  land('united-kingdom', 'United Kingdom', 'uk', 6, ['United Kingdom', 'Isle of Man'], [-1.5, 52.5], { vc: 'London', vcAt: [-0.6, 51.6], theatre: 'europe', capital: 'uk', factory: 'major', airbase: true, navalbase: true }),
  land('scotland', 'Scotland', 'uk', 2, ['United Kingdom'], [-4.2, 57.2], { airbase: true, claim: [[-8.4, 53.9, -5.3, 55.4]] }), // with Northern Ireland
  land('ireland', 'Eire', null, 0, ['Ireland'], [-8.0, 53.2], proAllies(0)),
  land('iceland', 'Iceland', 'uk', 0, ['Iceland'], [-18.5, 64.9], { airbase: true }),
  land('france', 'France', 'france', 4, ['France', 'Monaco'], [2.8, 48.0], { vc: 'Paris', vcAt: [2.35, 48.86], theatre: 'europe', capital: 'france', factory: 'major', airbase: true, extra: [[4.8, 49.0], [2.6, 46.6], [5.6, 46.4]] }),
  land('western-france', 'Normandy Bordeaux', 'france', 2, ['France'], [-1.0, 47.5], { factory: 'minor', navalbase: true, extra: [[0.2, 49.3], [2.0, 50.5], [-0.3, 45.4], [-0.7, 43.9]] }),
  land('southern-france', 'Southern France', 'france', 3, ['France'], [4.5, 44.0], { factory: 'minor', navalbase: true, extra: [[1.9, 43.9], [6.4, 44.2]] }),
  land('low-countries', 'Holland Belgium', 'germany', 3, ['Netherlands', 'Belgium', 'Luxembourg'], [5.3, 51.6]),
  land('western-germany', 'Western Germany', 'germany', 5, REICH, [7.6, 50.8], { factory: 'major', airbase: true, navalbase: true, extra: [[9.6, 53.4], [9.2, 48.9], [10.6, 47.3]] }),
  land('germany', 'Germany', 'germany', 5, REICH, [13.0, 52.6], { vc: 'Berlin', vcAt: [13.4, 52.5], theatre: 'europe', capital: 'germany', factory: 'major', extra: [[12.9, 51.2]], carve: [{ from: ['Poland'], ring: [[14.0, 53.0], [17.0, 53.2], [17.5, 53.9], [17.6, 55.0], [14.0, 54.6]] }] }), // with Pomerania
  land('southern-germany', 'Greater Southern Germany', 'germany', 4, REICH, [12.6, 48.6], { extra: [[15.0, 47.6], [12.6, 47.0]] }),
  land('poland', 'Poland', 'germany', 2, ['Poland'], [19.3, 52.0], { vc: 'Warsaw', vcAt: [21.0, 52.2], theatre: 'europe', carve: [{ from: ['Russia'], ring: [[19.4, 54.2], [23, 54.2], [23, 55.4], [19.4, 55.4]] }] }), // with East Prussia
  land('hungary', 'Slovakia Hungary', 'germany', 3, ['Hungary', 'Slovakia', 'Czechia'], [19.5, 47.6]),
  land('romania', 'Romania', 'germany', 3, ['Romania'], [25.0, 45.8]),
  land('denmark', 'Denmark', 'germany', 2, ['Denmark'], [9.2, 56.1]),
  land('norway', 'Norway', 'germany', 3, ['Norway'], [9.0, 61.0]),
  land('sweden', 'Sweden', null, 3, ['Sweden'], [15.5, 61.5], strict(6)),
  land('finland', 'Finland', null, 2, ['Finland', 'Åland'], [26.0, 63.0], proAxis(4, { carve: [{ from: ['Russia'], ring: [[28.2, 68.4], [30.6, 68.8], [32.2, 69.8], [30.9, 70.0], [28.2, 70.2]] }] })), // reaches the Barents Sea at Petsamo
  land('switzerland', 'Switzerland', null, 0, ['Switzerland', 'Liechtenstein'], [8.2, 46.8], strict(2)),
  land('spain', 'Spain', null, 2, ['Spain', 'Andorra'], [-3.7, 40.0], strict(6, { claim: [[-18.5, 27.3, -13.0, 29.6]] })),
  land('portugal', 'Portugal', null, 1, ['Portugal'], [-8.0, 39.6], strict(2)),
  land('gibraltar', 'Gibraltar', 'uk', 0, [], [-5.40, 36.20], { synthetic: 3.2, navalbase: true }),
  // ---------------------------------------------------------------- Mediterranean
  land('northern-italy', 'Northern Italy', 'italy', 4, ['Italy', 'Vatican', 'San Marino'], [10.0, 45.3], { factory: 'major', extra: [[11.6, 43.6]] }),
  land('southern-italy', 'Southern Italy', 'italy', 3, ['Italy'], [13.6, 41.9], { vc: 'Rome', vcAt: [12.6, 41.95], theatre: 'europe', capital: 'italy', factory: 'minor', airbase: true, navalbase: true, extra: [[16.0, 40.4]] }),
  land('sicily', 'Sicily', 'italy', 0, ['Italy'], [14.2, 37.5]),
  land('sardinia', 'Sardinia', 'italy', 0, ['Italy'], [9.0, 40.0], { carve: [{ from: ['France'], ring: [[8.2, 41.2], [9.9, 41.2], [9.9, 43.2], [8.2, 43.2]] }] }), // with Corsica
  land('albania', 'Albania', 'italy', 1, ['Albania', 'Macedonia'], [20.0, 41.0]),
  land('yugoslavia', 'Yugoslavia', null, 2, ['Serbia', 'Croatia', 'Slovenia', 'Bosnia and Herz.', 'Montenegro', 'Kosovo'], [19.0, 44.0], proAllies(5)),
  land('greece', 'Greece', null, 2, AEGEAN, [22.0, 39.5], proAllies(4, { extra: [[25.3, 41.2], [27.3, 41.9]], claim: [[19.0, 37.45, 28.2, 41.5], [19.0, 35.9, 28.5, 37.45], [26.3, 35.3, 28.5, 37.45]] })),
  land('crete', 'Crete', null, 0, AEGEAN, [24.9, 35.25], proAllies(0)),
  land('bulgaria', 'Bulgaria', null, 1, ['Bulgaria'], [25.3, 42.7], proAxis(4)),
  land('turkey', 'Turkey', null, 2, AEGEAN, [34.0, 39.0], strict(8, { extra: [[28.1, 41.1]] })),
  land('cyprus', 'Cyprus', 'uk', 0, ['Cyprus', 'N. Cyprus'], [33.0, 35.0]),
  land('malta', 'Malta', 'uk', 0, ['Malta'], [14.4, 35.9]),
  // ---------------------------------------------------------------- Soviet Union
  land('baltic-states', 'Baltic States', 'ussr', 1, ['Estonia', 'Latvia', 'Lithuania'], [24.5, 56.8]),
  land('vyborg', 'Vyborg', 'ussr', 0, SOVIET, [29.6, 60.9], { extra: [[30.4, 61.8]] }),
  land('karelia', 'Karelia', 'ussr', 1, SOVIET, [33.0, 64.5], { extra: [[36, 67.5], [38.6, 67.0], [40.6, 66.75], [39.2, 66.4], [32.4, 62.8]] }),
  land('leningrad', 'Novgorod', 'ussr', 2, SOVIET, [31.5, 58.8], { vc: 'Leningrad', vcAt: [30.6, 59.7], theatre: 'europe', factory: 'minor', airbase: true, navalbase: true, extra: [[30.2, 59.6], [28.8, 59.3], [35.8, 61.5], [37.0, 63.4]] }),
  land('archangel', 'Archangel', 'ussr', 1, SOVIET, [43.0, 63.5], { extra: [[37.6, 60.0], [39.8, 65.2], [41.6, 65.75], [43.6, 66], [44, 68]] }),
  land('eastern-poland', 'Eastern Poland', 'ussr', 1, SOVIET, [25.0, 52.8], { extra: [[24.6, 50.4], [24.4, 48.8], [26.0, 48.2]] }),
  land('belorussia', 'Belarus', 'ussr', 1, SOVIET, [29.0, 54.0], { extra: [[30.4, 56.2], [33.2, 57.7]] }),
  land('pripet-marshes', 'Pripet Marshes', null, 0, [], [28.3, 51.9], { impassable: true, carve: [{ from: 'all', ring: [[26.6, 51.5], [27.4, 51.2], [28.6, 51.45], [29.8, 51.2], [30.9, 51.5], [31.1, 52.1], [30.2, 52.4], [29.2, 52.3], [28.2, 52.6], [27.0, 52.3], [26.4, 52.0]] }] }),
  land('western-ukraine', 'Western Ukraine', 'ussr', 2, SOVIET, [28.6, 50.0]),
  land('bessarabia', 'Bessarabia', 'ussr', 0, SOVIET, [28.4, 47.3], { extra: [[29.4, 45.9]] }),
  land('ukraine', 'Ukraine', 'ussr', 2, SOVIET, [33.0, 48.4], { factory: 'minor', extra: [[34.2, 45.6], [31.5, 47.6]] }),
  land('smolensk', 'Smolensk', 'ussr', 1, SOVIET, [34.6, 55.4], { extra: [[37.6, 57.7], [39.8, 57.8]] }),
  land('bryansk', 'Bryansk', 'ussr', 1, SOVIET, [34.5, 52.4]),
  land('moscow', 'Russia', 'ussr', 3, SOVIET, [38.6, 55.3], { extra: [[43.4, 55.5]], vc: 'Moscow', vcAt: [37.6, 55.75], theatre: 'europe', capital: 'ussr', factory: 'major', airbase: true }),
  land('nenetsia', 'Nenetsia', 'ussr', 0, SOVIET, [54.0, 66.5]),
  land('vologda', 'Vologda', 'ussr', 1, SOVIET, [48.0, 59.4], { extra: [[43.4, 58.8], [53, 58.2]] }),
  land('tambov', 'Tambov', 'ussr', 1, SOVIET, [41.4, 51.9], { extra: [[44.6, 52.2]] }),
  land('samara', 'Samara', 'ussr', 1, SOVIET, [51.0, 53.2]),
  land('stalingrad', 'Volgograd', 'ussr', 2, SOVIET, [45.0, 49.0], { vc: 'Stalingrad', vcAt: [44.4, 48.8], theatre: 'europe', factory: 'minor' }),
  land('rostov', 'Rostov', 'ussr', 2, SOVIET, [39.8, 48.0]),
  land('caucasus', 'Caucasus', 'ussr', 2, SOVIET, [44.0, 43.2], { extra: [[46.8, 45.6]] }),
  land('urals', 'Urals', 'ussr', 1, SOVIET, [64.0, 62.0], { extra: [[67, 67.5]] }),
  land('novosibirsk', 'Novosibirsk', 'ussr', 1, SOVIET, [70.0, 55.0], { extra: [[59, 55.8], [80, 50.6], [84.2, 48.3]] }),
  land('kazakhstan', 'Kazakhstan', 'ussr', 1, SOVIET, [66.0, 47.0], { extra: [[51.4, 48.2], [54, 44.4], [74, 43], [71, 38.8]] }),
  land('turkmenistan', 'Turkmenistan', 'ussr', 0, ['Turkmenistan'], [59.0, 39.5]),
  land('timguska', 'Timguska', 'ussr', 1, SOVIET, [83.0, 54.5], { extra: [[77.5, 60.0], [86.4, 50.7]] }),
  land('evenkia', 'Evenkiyskiy', 'ussr', 1, SOVIET, [86.0, 67.0]),
  land('yenisey', 'Yenisey', 'ussr', 1, SOVIET, [94.0, 58.0], { extra: [[94.0, 52.4], [98, 70]] }),
  land('yakut-ssr', 'Yakut S.S.R.', 'ussr', 1, SOVIET, [105.0, 60.0], { extra: [[103.4, 53.6], [107.5, 70]] }),
  land('buryatia', 'Buryatia', 'ussr', 1, SOVIET, [113.0, 57.0], { extra: [[109.2, 53.2], [115, 69]] }),
  land('sakha', 'Sakha', 'ussr', 1, SOVIET, [127.0, 64.0]),
  land('siberia', 'Siberia', 'ussr', 1, SOVIET, [146.0, 64.0]),
  land('amur', 'Amur', 'ussr', 1, SOVIET, [128.0, 52.5], { extra: [[134, 46], [117.5, 51.0]], claim: [[141.0, 45.5, 145.0, 54.7]] }), // with Sakhalin
  land('soviet-far-east', 'Soviet Far East', 'ussr', 1, SOVIET, [166.0, 65.0], { extra: [[159, 56]] }),
  // ---------------------------------------------------------------- Middle East
  land('syria', 'Syria', 'france', 1, ['Syria', 'Lebanon'], [38.5, 35.0]),
  land('trans-jordan', 'Trans-Jordan', 'uk', 1, ['Jordan', 'Israel', 'Palestine'], [36.5, 31.0], { carve: [{ from: ['Egypt'], ring: [[32.32, 31.45], [32.34, 30.75], [32.45, 30.3], [32.56, 29.85], [32.55, 29.6], [32.8, 29.1], [33.3, 28.35], [33.9, 27.6], [34.5, 27.4], [35.3, 29.4], [34.8, 31.6]] }] }), // with the Sinai: the Suez Canal (its line in CANALS) is the border
  land('iraq', 'Iraq', null, 2, ['Iraq'], [44.0, 33.0], proAxis(3)),
  land('northwest-persia', 'Northwest Persia', null, 0, ['Iran'], [46.3, 36.8], proAllies(0)),
  land('persia', 'Persia', null, 2, ['Iran'], [51.8, 32.3], proAllies(2, { extra: [[51.6, 35.4]] })),
  land('eastern-persia', 'Eastern Persia', null, 0, ['Iran'], [58.3, 33.8], proAllies(0, { extra: [[55.2, 37.2]] })),
  land('afghanistan', 'Afghanistan', null, 0, ['Afghanistan'], [66.0, 34.0], strict(4)),
  land('saudi-arabia', 'Saudi Arabia', null, 2, ['Saudi Arabia', 'Kuwait', 'Qatar', 'Bahrain', 'United Arab Emirates', 'Oman', 'Yemen'], [45.0, 24.5], strict(2)),
  // ---------------------------------------------------------------- Africa
  land('morocco', 'Morocco', 'france', 1, ['Morocco'], [-6.0, 32.5], { extra: [[-9, 30.2]] }),
  land('rio-de-oro', 'Rio de Oro', null, 0, ['W. Sahara', 'Morocco'], [-12.5, 26.8], strict(0, { extra: [[-9.6, 27.7]] })),
  land('algeria', 'Algeria', 'france', 1, ['Algeria'], [2.5, 33.5]),
  land('tunisia', 'Tunisia', 'france', 1, ['Tunisia'], [9.5, 34.5]),
  land('tripolitania', 'Libya', 'italy', 1, ['Libya'], [14.0, 30.0]),
  land('cyrenaica', 'Tobruk', 'italy', 0, ['Libya'], [22.5, 30.0]),
  land('alexandria', 'Alexandria', 'uk', 0, ['Egypt'], [27.2, 28.8]),
  land('egypt', 'Egypt', 'uk', 2, ['Egypt'], [31.4, 28.0], { vc: 'Cairo', vcAt: [31.3, 30.0], theatre: 'europe', navalbase: true, extra: [[33.0, 24.0]] }),
  land('sahara', 'Sahara Desert', null, 0, [], [5.0, 23.5], { impassable: true, carve: [{ from: 'all', ring: [
    [-17.5, 24.0], [-13.0, 24.6], [-12.1, 26.1], [-8.7, 26.1], [-8.67, 27.29], [-4.0, 28.2], [1.0, 28.6], [6.0, 28.9], [8.6, 29.8], [9.4, 30.6], [10.0, 30.4], [10.6, 28.6], [13.0, 25.8], [17.0, 24.6], [21.0, 24.8], [25.0, 24.6], [29.4, 24.2],
    [30.6, 22.8], [29.6, 20.8], [25.0, 19.6], [20.0, 18.6], [15.0, 18.8], [10.0, 18.4], [5.0, 18.0], [0.0, 17.8], [-6.0, 17.6], [-12.0, 18.4], [-17.5, 18.8]] }] }),
  land('sudan', 'Anglo-Egyptian Sudan', 'uk', 1, ['Sudan', 'S. Sudan'], [30.0, 13.0]),
  land('ethiopia', 'Ethiopia', 'italy', 1, ['Ethiopia', 'Eritrea'], [39.0, 9.0]),
  land('italian-somaliland', 'Italian Somaliland', 'italy', 0, ['Somalia'], [45.5, 4.0]),
  land('somaliland', 'British Somaliland', 'uk', 0, ['Somaliland', 'Djibouti'], [45.5, 9.8]),
  land('kenya', 'Kenya', 'uk', 1, ['Kenya', 'Uganda'], [37.5, 0.5]),
  land('tanganyika', 'Tanganyika Territory', 'uk', 1, ['Tanzania'], [34.5, -6.0]),
  land('belgian-congo', 'Belgian Congo', 'uk', 1, ['Dem. Rep. Congo', 'Rwanda', 'Burundi'], [23.5, -2.5], { carve: [{ from: ['Angola'], ring: [[11.8, -5.85], [13.3, -5.85], [13.3, -4.2], [11.8, -4.2]] }] }), // with Cabinda
  land('rhodesia', 'Rhodesia', 'uk', 1, ['Zambia', 'Zimbabwe', 'Malawi'], [28.5, -15.5]),
  land('mozambique', 'Mozambique', null, 1, ['Mozambique'], [37.0, -16.0], strict(2)),
  land('angola', 'Angola', null, 1, ['Angola'], [17.5, -12.0], strict(2)),
  land('south-africa', 'Union of South Africa', 'uk', 2, ['South Africa', 'Lesotho', 'eSwatini'], [25.0, -30.0], { factory: 'minor', navalbase: true }),
  land('south-west-africa', 'South West Africa', 'uk', 1, ['Namibia', 'Botswana'], [18.5, -22.0]),
  land('madagascar', 'French Madagascar', 'france', 1, ['Madagascar', 'Comoros'], [46.8, -19.0]),
  land('french-west-africa', 'French West Africa', 'france', 1, ['Senegal', 'Mauritania', 'Mali', 'Guinea', 'Gambia', "Côte d'Ivoire", 'Burkina Faso', 'Benin', 'Togo'], [-4.0, 13.5]),
  land('niger', 'French Central Africa', 'france', 1, ['Niger'], [8.0, 15.5]),
  land('portuguese-guinea', 'Portuguese Guinea', null, 0, ['Guinea-Bissau'], [-14.9, 12.1], strict(0)),
  land('liberia', 'Liberia', null, 0, ['Liberia'], [-9.5, 6.5], strict(0)),
  land('sierra-leone', 'Sierra Leone', null, 0, ['Sierra Leone'], [-11.8, 8.5], strict(0)),
  land('gold-coast', 'Gold Coast', 'uk', 1, ['Ghana'], [-1.2, 7.5]),
  land('nigeria', 'Nigeria', 'uk', 1, ['Nigeria'], [8.0, 9.5]),
  land('french-equatorial-africa', 'French Equatorial Africa', 'france', 1, ['Chad', 'Central African Rep.', 'Congo', 'Gabon', 'Cameroon', 'Eq. Guinea'], [18.0, 8.0]),
  // ---------------------------------------------------------------- South Asia
  land('west-india', 'West India', 'uk', 2, INDIA, [73.0, 24.0]),
  land('india', 'India', 'uk', 3, INDIA, [83.0, 23.0], { vc: 'Calcutta', vcAt: [88.2, 22.8], theatre: 'pacific', factory: 'major', airbase: true, navalbase: true }),
  land('ceylon', 'Ceylon', 'uk', 0, ['Sri Lanka'], [80.7, 7.8]),
  // ---------------------------------------------------------------- China
  land('tibet', 'Himalayas', null, 0, CHINA, [82.0, 31.2], { impassable: true, extra: [[74.9, 37.2], [76.8, 35.6], [79.2, 33.4], [85.5, 29.4], [88.5, 28.6], [92.0, 28.6], [95.5, 29.0]] }),
  land('kansu', 'Kansu', 'china', 1, CHINA, [87.0, 45.0], { china: true, extra: [[95, 41.4], [101, 38.4]] }),
  land('tsinghai', 'Tsinghai', 'china', 1, CHINA, [81.0, 40.6], { china: true, extra: [[89, 38.6], [97, 36.6], [101, 35.4]] }),
  land('sikang', 'Sikang', 'china', 1, CHINA, [76.0, 38.8], { china: true, extra: [[82, 35.4], [90, 33], [98, 32], [101, 32]] }),
  land('suiyuyan', 'Suiyuyan', 'china', 1, CHINA, [105.4, 40.4], { china: true, extra: [[101, 41.4], [109.4, 38.8]] }),
  land('chahar', 'Chahar', 'china', 1, CHINA, [112.6, 41.0], { extra: [[110.0, 41.9]], china: true }),
  land('shensi', 'Shensi', 'china', 1, CHINA, [107.5, 35.0], { china: true }),
  land('hopei', 'Hopei', 'china', 1, CHINA, [112.6, 36.0], { china: true }),
  land('anhwe', 'Anhwe', 'china', 1, CHINA, [115.6, 33.0], { china: true, extra: [[115.6, 36.8], [115.8, 39.2]] }),
  land('szechwan', 'Szechwan', 'china', 1, CHINA, [103.5, 29.6], { china: true }), // China has no capital, and no victory city (audit D88)
  land('kweichow', 'Kweichow', 'china', 1, CHINA, [109.8, 30.6], { china: true }),
  land('hunan', 'Hunan', 'china', 1, CHINA, [111.6, 27.4], { china: true }),
  land('yunnan', 'Yunnan', 'china', 1, CHINA, [102.0, 25.0], { china: true, extra: [[105.6, 26.4]] }),
  land('jehol', 'Jehol', 'japan', 1, CHINA, [117.8, 41.8], { extra: [[119.4, 40.7]], china: true }),
  land('shantung', 'Shantung', 'japan', 2, CHINA, [118.4, 36.6], { china: true, extra: [[117.8, 38.2]] }),
  land('kiangsu', 'Kiangsu', 'japan', 3, CHINA, [119.6, 32.0], { vc: 'Shanghai', vcAt: [121.0, 31.2], theatre: 'pacific', china: true }),
  land('kiangsi', 'Kiangsi', 'japan', 1, CHINA, [117.2, 27.2], { china: true }),
  land('kwangsi', 'Kwangsi', 'japan', 1, CHINA, [109.0, 23.6], { china: true, extra: [[112.6, 24.8]] }),
  land('manchuria', 'Manchuria', 'japan', 3, CHINA, [126.0, 45.6], { china: true, extra: [[122.6, 42.4], [120.6, 48.4]] }),
  land('kwangtung', 'Kwangtung', 'uk', 3, [...CHINA, 'Hong Kong'], [113.6, 23.3], { vc: 'Hong Kong', vcAt: [114.1, 22.6], theatre: 'pacific', navalbase: true, extra: [[115.4, 23.6]] }),
  land('hainan', 'Hainan', 'japan', 0, CHINA, [109.7, 19.2]), // Japanese at the start, with no Chinese emblem
  land('olgiy', 'Olgiy', null, 0, ['Mongolia'], [91.0, 48.0], strict(2)),
  land('dzavhan', 'Dzavhan', null, 0, ['Mongolia'], [97.6, 49.0], strict(1)),
  land('tsagaan-olom', 'Tsagaan-Olom', null, 0, ['Mongolia'], [97.0, 45.0], strict(0)),
  land('central-mongolia', 'Central Mongolia', null, 0, ['Mongolia'], [103.5, 45.5], strict(0, { extra: [[107.2, 43.8]] })),
  land('ulaanbaatar', 'Ulaanbaatar', null, 0, ['Mongolia'], [106.0, 48.9], strict(1, { extra: [[110.5, 48.5]] })),
  land('buyant-uhaa', 'Buyant-Uhaa', null, 0, ['Mongolia'], [112.0, 45.4], strict(2, { extra: [[115.6, 47.4]] })),
  // ---------------------------------------------------------------- Japan
  land('japan', 'Japan', 'japan', 8, ['Japan'], [138.0, 36.2], { vc: 'Tokyo', vcAt: [139.6, 35.8], theatre: 'pacific', capital: 'japan', factory: 'major', airbase: true, navalbase: true, carve: [{ from: ['Russia'], ring: [[145.2, 43], [157, 49.5], [156.6, 50.75], [156.45, 50.87], [155, 51.0], [145.2, 45.5]] }] }), // with the Kurils
  land('okinawa', 'Okinawa', 'japan', 1, ['Japan'], [127.95, 26.5], { claim: [[122.5, 24.0, 130.5, 29.0]] }),
  land('iwo-jima', 'Iwo Jima', 'japan', 1, ['Japan'], [141.32, 24.78], { synthetic: 4, claim: [[139.5, 24.0, 143.5, 28.5]] }),
  land('korea', 'Korea', 'japan', 3, ['North Korea', 'South Korea'], [127.0, 39.5]),
  land('formosa', 'Formosa', 'japan', 1, ['Taiwan'], [121.0, 23.7]),
  // ---------------------------------------------------------------- South-East Asia
  land('burma', 'Burma', 'uk', 1, INDOCHINA, [95.0, 21.5], { extra: [[97, 25.8]] }),
  land('shan-state', 'Shan State', 'uk', 1, INDOCHINA, [98.6, 21.0], { extra: [[97.8, 16.6], [98.6, 12.6], [99.3, 8.4]] }),
  land('thailand', 'Siam', 'japan', 1, INDOCHINA, [101.0, 15.5]),
  land('french-indochina', 'French Indo-China', 'france', 2, ['Vietnam', 'Laos', 'Cambodia'], [105.8, 16.2]),
  land('malaya', 'Malaya', 'uk', 3, ['Malaysia', 'Singapore'], [102.0, 4.0], { navalbase: true, claim: [[104.6, 2.0, 107.2, 3.7]] }),
  land('british-borneo', 'Borneo', 'uk', 4, ['Malaysia', 'Brunei', 'Indonesia'], [114.5, 1.5]),
  land('philippines', 'Philippines', 'usa', 2, ['Philippines'], [121.0, 15.5], { vc: 'Manila', vcAt: [121.05, 14.7], theatre: 'pacific', airbase: true, navalbase: true }),
  land('sumatra', 'Sumatra', null, 4, INDIES, [101.5, -0.5], proAllies(0, { claim: [[102.5, -1.5, 105.2, 1.25]] })),
  land('java', 'Java', null, 4, INDIES, [110.0, -7.3], proAllies(0, { claim: [[114.3, -11.2, 128.5, -7.9]] })),
  land('celebes', 'Celebes', null, 3, INDIES, [120.3, -2.0], proAllies(0, { claim: [[124.0, -2.6, 129.25, 5.0]] })), // with the Moluccas
  land('dutch-new-guinea', 'Dutch New Guinea', null, 0, INDIES, [138.0, -4.0], proAllies(0, { claim: [[125.8, -4.1, 131.5, -2.6], [128.6, -8.6, 135.0, -4.0], [129.25, -2.6, 137.0, 1.2]] })),
  // ---------------------------------------------------------------- Pacific
  land('guam', 'Guam', 'usa', 0, ['Guam'], [144.78, 13.45], { airbase: true }),
  land('marianas', 'Marianas', 'japan', 0, ['N. Mariana Is.'], [145.75, 15.18]),
  land('carolines', 'Caroline Islands', 'japan', 0, ['Micronesia'], [151.88, 7.45], { airbase: true, navalbase: true, claim: [[148.0, 0.5, 164.0, 11.0]] }),
  land('palau', 'Palau Island', 'japan', 0, ['Palau', 'Micronesia'], [134.55, 7.45], { claim: [[130.0, 2.0, 148.0, 11.0]] }) /* with Yap */,
  land('marshall-islands', 'Marshall Islands', 'japan', 0, ['Marshall Is.'], [171.11, 7.12], { claim: [[160.0, 4.0, 173.0, 15.0]] }),
  land('gilberts', 'Gilbert Islands', 'uk', 0, ['Kiribati', 'Nauru'], [173.11, 1.36], { claim: [[166.0, -3.0, 177.0, 4.0]] }),
  land('wake', 'Wake Island', 'usa', 0, [], [166.63, 19.29], { synthetic: 4, airbase: true }),
  land('midway', 'Midway', 'usa', 0, [], [-177.37, 28.21], { synthetic: 4, airbase: true }),
  land('johnston', 'Johnston Island', 'usa', 0, [], [-166.5, 11.5], { synthetic: 4 }),
  land('line-islands', 'Line Islands', 'usa', 0, [], [-157.4, 1.9], { synthetic: 4 }),
  land('hawaii', 'Hawaiian Islands', 'usa', 1, USA, [-157.98, 21.47], { vc: 'Honolulu', vcAt: [-157.95, 21.45], theatre: 'pacific', airbase: true, navalbase: true, claim: [[-162.0, 18.5, -154.0, 23.0]] }),
  land('aleutians', 'Aleutian Islands', 'usa', 0, USA, [-176.6, 51.85], { claim: [[170.0, 50.5, 180.0, 54.5], [-180.0, 50.5, -164.6, 54.5]] }),
  land('samoa', 'Samoa', 'uk', 0, ['Samoa', 'American Samoa'], [-171.75, -13.93]),
  land('fiji', 'Fiji', 'uk', 0, ['Fiji', 'Tonga'], [178.0, -17.8], { claim: [[-180.0, -23.0, -173.0, -15.0]] }),
  land('new-hebrides', 'New Hebrides', 'france', 0, ['Vanuatu', 'New Caledonia'], [166.9, -15.4], { claim: [[163.0, -23.0, 169.0, -19.5]] }), // with New Caledonia
  land('solomon-islands', 'Solomon Islands', 'anzac', 0, ['Solomon Is.'], [160.0, -9.6]),
  land('new-britain', 'New Britain', 'anzac', 0, ['Papua New Guinea'], [151.0, -5.6], { claim: [[145.0, -4.0, 156.3, 1.5], [146.8, -7.2, 156.3, -4.9]] }),
  land('new-guinea', 'New Guinea', 'anzac', 0, ['Papua New Guinea'], [145.0, -6.0]),
  // ---------------------------------------------------------------- Australia & New Zealand
  land('western-australia', 'Western Australia', 'anzac', 1, ['Australia'], [121.0, -26.0]),
  land('northern-territory', 'Northern Territory', 'anzac', 1, ['Australia'], [133.0, -20.0], { extra: [[133.5, -14.5], [136.2, -17.6]] }),
  land('queensland', 'Queensland', 'anzac', 2, ['Australia'], [145.5, -22.0], { airbase: true, navalbase: true, extra: [[142.6, -13.5], [141.6, -17.6]] }),
  land('new-south-wales', 'New South Wales', 'anzac', 2, ['Australia'], [147.4, -32.6], { vc: 'Sydney', vcAt: [150.9, -33.8], theatre: 'pacific', capital: 'anzac', factory: 'minor', navalbase: true }),
  land('victoria', 'Victoria', 'anzac', 1, ['Australia'], [144.4, -37.2]),
  land('south-australia', 'South Australia', 'anzac', 1, ['Australia'], [136.0, -30.8], { claim: [[135.0, -36.3, 139.0, -32.0]] }),
  land('new-zealand', 'New Zealand', 'anzac', 2, ['New Zealand'], [175.5, -39.0], { airbase: true, navalbase: true }),
  // ---------------------------------------------------------------- North America
  land('alaska', 'Alaska', 'usa', 2, USA, [-150.0, 64.0], { pointCity: 'Juneau', pointCityAt: [-134.2, 58.45] }),
  land('eastern-us', 'Eastern United States', 'usa', 20, USA, [-77.0, 40.5], { vc: 'Washington', vcAt: [-77.2, 38.9], theatre: 'europe', capital: 'usa', factory: 'minor', airbase: true, navalbase: true, extra: [[-82.5, 33.5]] }),
  land('central-us', 'Central United States', 'usa', 12, USA, [-92.0, 40.0], { factory: 'minor', extra: [[-107.6, 47.6], [-99.5, 32.0], [-91, 32.5]] }),
  land('western-us', 'Western United States', 'usa', 10, USA, [-119.0, 38.5], { vc: 'San Francisco', vcAt: [-122.0, 37.7], theatre: 'pacific', factory: 'minor', airbase: true, navalbase: true, extra: [[-116.75, 47.4], [-107.0, 33.4]] }),
  land('northwest-territories', 'Yukon Territory', 'uk', 0, ['Canada'], [-125.0, 65.0]),
  land('british-columbia', 'British Columbia', 'uk', 1, ['Canada'], [-123.5, 54.0], { extra: [[-117.5, 50.6]] }),
  land('prairies', 'Alberta Saskatchewan Manitoba', 'uk', 1, ['Canada'], [-104.0, 54.0], { extra: [[-108.5, 50.6], [-94, 57], [-104, 64], [-96, 65], [-87, 66.5]] }), // up to the Arctic coast
  land('ontario', 'Ontario', 'uk', 2, ['Canada'], [-82.0, 47.5], { vc: 'Ottawa', vcAt: [-75.9, 45.5], theatre: 'europe', extra: [[-79.5, 44.8]] }),
  land('quebec', 'Quebec', 'uk', 2, ['Canada'], [-72.5, 49.0], { factory: 'minor', extra: [[-71.4, 46.3], [-76, 60.5], [-70.5, 56], [-65.8, 58.8], [-65.4, 59.8], [-64.5, 50.6], [-59.6, 50.8]], claim: [[-65.2, 60.33, -64.0, 60.8]] }),
  land('maritimes', 'New Brunswick Nova Scotia', 'uk', 1, ['Canada'], [-66.0, 46.5], { navalbase: true }),
  land('newfoundland', 'Newfoundland Labrador', 'uk', 0, ['Canada'], [-61.0, 53.5], { extra: [[-62.6, 57.4], [-63.2, 58.8], [-64.0, 59.8], [-57.6, 52.6]], claim: [[-60, 46.5, -52, 52]] }),
  land('greenland', 'Greenland', 'usa', 0, ['Greenland'], [-45.0, 64.0]),
  land('mexico', 'Mexico', 'usa', 2, ['Mexico'], [-105.0, 25.5], { extra: [[-103, 20.5], [-105.4, 28.8]] }),
  land('southeast-mexico', 'Southeast Mexico', 'usa', 1, ['Mexico'], [-93.5, 17.3], { extra: [[-98.6, 23.4], [-101.2, 28.2], [-97.6, 19.4]] }),
  land('central-america', 'Central America', 'usa', 1, ['Guatemala', 'Belize', 'El Salvador', 'Honduras', 'Nicaragua', 'Costa Rica', 'Panama'], [-86.0, 14.0]),
  land('west-indies', 'West Indies', 'usa', 1, ['Cuba', 'Haiti', 'Dominican Rep.', 'Puerto Rico', 'U.S. Virgin Is.', 'Jamaica', 'Bahamas', 'Cayman Is.', 'Turks and Caicos Is.', 'Trinidad and Tobago', 'Barbados', 'Grenada', 'St. Vin. and Gren.', 'Saint Lucia', 'Dominica', 'Antigua and Barb.', 'St. Kitts and Nevis', 'Montserrat', 'Anguilla', 'British Virgin Is.'], [-79.0, 22.0], { claim: [[-65.0, 10.0, -59.0, 18.8]] }),
  // ---------------------------------------------------------------- South America
  land('venezuela', 'Venezuela', null, 2, ['Venezuela'], [-66.0, 7.5], strict(2, { carve: [{ from: ['Colombia'], ring: [ // with Colombia's Caribbean coast, right up to Panama
    [-77.345, 8.61], [-77.29, 8.36], [-77.12, 8.0], [-77.05, 7.72], [-76.7, 7.5], [-76.15, 7.62], [-75.7, 7.3], [-75.2, 7.42], [-74.75, 7.18], [-74.3, 7.45],
    [-73.85, 7.3], [-73.4, 7.62], [-72.95, 7.45], [-72.35, 7.45], [-70.8, 8.5], [-70.8, 12.8], [-76.5, 12.8], [-77.2, 9.2],
  ] }] })),
  land('colombia', 'Colombia', null, 0, ['Colombia'], [-74.0, 4.0], strict(0)),
  land('ecuador', 'Ecuador', null, 0, ['Ecuador'], [-78.5, -1.5], strict(0)),
  land('peru', 'Peru', null, 0, ['Peru'], [-75.0, -10.0], strict(0)),
  land('bolivia', 'Bolivia', null, 0, ['Bolivia'], [-64.5, -17.0], strict(0)),
  land('chile', 'Chile', null, 2, ['Chile'], [-70.7, -30.0], strict(2)),
  land('paraguay', 'Paraguay', null, 0, ['Paraguay'], [-58.5, -23.5], strict(0)),
  land('uruguay', 'Uruguay', null, 0, ['Uruguay'], [-56.0, -33.0], strict(0)),
  land('argentina', 'Argentina', null, 2, ['Argentina'], [-64.0, -34.0], strict(4)),
  land('brazil', 'Brazil', null, 2, ['Brazil'], [-50.0, -12.0], proAllies(3, { pointCity: 'Rio de Janeiro', pointCityAt: [-43.3, -22.8] })),
  land('british-guiana', 'British Guiana', 'uk', 0, ['Guyana'], [-58.8, 5.5]),
  land('dutch-guiana', 'Suriname', null, 0, ['Suriname'], [-55.8, 4.0], proAllies(0)),
  land('french-guiana', 'French Guiana', 'france', 0, ['France'], [-53.0, 4.0]),
];

// Sea zones carry the real board's numbers. name is the sea's name, or '' for open ocean. `convoy` marks the real board's
// convoy symbol and `kamikaze` its kamikaze symbol. Where each zone lies is in tools/seas.mjs.
const sea = (n, name = '', marks = {}) => ({ id: `sz${n}`, name, ...marks });
const CONVOY = { convoy: true }, KAMIKAZE = { kamikaze: true };
export const SEAS = [
  sea(1, 'Gulf of Alaska', CONVOY),
  sea(2, 'Eastern Bering Sea'),
  sea(3, 'Western Bering Sea'),
  sea(4),
  sea(5, 'Sea of Okhotsk'),
  sea(6, 'Sea of Japan', { ...CONVOY, ...KAMIKAZE }),
  sea(7), sea(8, 'Aleutian Waters'), sea(9),
  sea(10, 'California Coast', CONVOY),
  sea(11), sea(12), sea(13), sea(14), sea(15), sea(16),
  sea(17, 'Iwo Jima Waters', KAMIKAZE),
  sea(18),
  sea(19, 'East China Sea', { ...CONVOY, ...KAMIKAZE }),
  sea(20, 'Formosa Strait', { ...CONVOY, ...KAMIKAZE }),
  sea(21),
  sea(22, 'Marianas Waters', KAMIKAZE),
  sea(23), sea(24),
  sea(25, 'Midway Waters'),
  sea(26, 'Hawaiian Waters', CONVOY),
  sea(27), sea(28), sea(29), sea(30), sea(31), sea(32), sea(33), sea(34),
  sea(35, 'Philippine Sea', { ...CONVOY, ...KAMIKAZE }),
  sea(36, 'Gulf of Tonkin', CONVOY),
  sea(37, 'Gulf of Siam', CONVOY),
  sea(38, 'Andaman Sea'),
  sea(39, 'Bay of Bengal', CONVOY),
  sea(40),
  sea(41, 'Sumatra Waters', CONVOY),
  sea(42, 'Java Sea', CONVOY),
  sea(43, 'Borneo Waters', CONVOY),
  sea(44, 'Celebes Sea', CONVOY),
  sea(45, 'Arafura Sea'),
  sea(46, 'New Guinea Waters'),
  sea(47, 'Bismarck Sea'),
  sea(48),
  sea(49, 'Solomon Sea'),
  sea(50), sea(51), sea(52), sea(53),
  sea(54, 'Coral Sea', CONVOY),
  sea(55, 'Timor Sea'),
  sea(56), sea(57), sea(58), sea(59), sea(60),
  sea(61, 'Great Australian Bight'),
  sea(62, 'Tasman Sea', CONVOY),
  sea(63, 'New Zealand Waters', CONVOY),
  sea(64, 'Gulf of Panama'),
  sea(65), sea(66, 'Cape Horn'), sea(67), sea(68), sea(69),
  sea(70, 'Angola Coast', CONVOY),
  sea(71, 'Cape of Good Hope', CONVOY),
  sea(72, 'Mozambique Channel', CONVOY),
  sea(73), sea(74), sea(75),
  sea(76, 'Gulf of Aden'),
  sea(77), sea(78),
  sea(79, 'Malabar Coast'),
  sea(80, 'Persian Gulf', CONVOY),
  sea(81, 'Red Sea'),
  sea(82, 'Gulf of Guinea', CONVOY),
  sea(83), sea(84),
  sea(85, 'Brazil Coast', CONVOY),
  sea(86), sea(87),
  sea(88, 'Guiana Coast'),
  sea(89, 'Caribbean Sea', CONVOY),
  sea(90),
  sea(91, 'Gulf of Cadiz'),
  sea(92, 'Alboran Sea'),
  sea(93, 'Gulf of Lion', CONVOY),
  sea(94, 'Algerian Coast'),
  sea(95, 'Tyrrhenian Sea'),
  sea(96, 'Central Mediterranean'),
  sea(97, 'Adriatic Sea', CONVOY),
  sea(98, 'Eastern Mediterranean', CONVOY),
  sea(99, 'Aegean Sea', CONVOY),
  sea(100, 'Black Sea'),
  sea(101, 'American East Coast', CONVOY),
  sea(102), sea(103), sea(104),
  sea(105, 'Bay of Biscay', CONVOY),
  sea(106, 'Gulf of St. Lawrence', CONVOY),
  sea(107), sea(108),
  sea(109, 'Irish Sea', CONVOY),
  sea(110, 'English Channel'),
  sea(111, 'Scottish Waters'),
  sea(112, 'North Sea'),
  sea(113, 'Kattegat'),
  sea(114, 'Baltic Sea'),
  sea(115, 'Gulf of Bothnia'),
  sea(116, 'Labrador Coast'),
  sea(117), sea(118),
  sea(119, 'Hebrides', CONVOY),
  sea(120, 'Hudson Bay'),
  sea(121, 'Labrador Sea'),
  sea(122),
  sea(123, 'Iceland Waters'),
  sea(124),
  sea(125, 'Norwegian Sea', CONVOY),
  sea(126, 'North Cape'),
  sea(127, 'Barents Sea'),
  sea(128, 'Caspian Sea'),
];

// Straits and canals: a ship may pass between the two seas only if its side controls every listed territory
// at the start of the turn. `line`: where a canal is drawn, from sea to sea (longitude, latitude).
export const CANALS = [
  { id: 'suez', name: 'Suez Canal', seas: ['sz98', 'sz81'], control: ['egypt', 'trans-jordan'],
    line: [[32.32, 31.45], [32.34, 30.75], [32.45, 30.3], [32.56, 29.85]] },
  { id: 'panama', name: 'Panama Canal', seas: ['sz89', 'sz64'], control: ['central-america'],
    line: [[-79.98, 9.6], [-79.9, 9.25], [-79.7, 9.08], [-79.5, 8.75]] },
  { id: 'turkish-straits', name: 'Turkish Straits', seas: ['sz99', 'sz100'], control: ['turkey'] },
  { id: 'danish-straits', name: 'Danish Straits', seas: ['sz112', 'sz113'], control: ['denmark'] },
  { id: 'gibraltar', name: 'Strait of Gibraltar', seas: ['sz91', 'sz92'], control: ['gibraltar'], subsPass: true }, // any power's subs pass (audit D02)
];

// Links the raster pass can't see, and links it finds that the board shouldn't have.
export const EXTRA_ADJ = [];

export const REMOVE_ADJ = [['sz121', 'newfoundland']]; // a fjord at the very tip of Labrador, on the line between 116 and 121
