// Starting forces, summer 1940. Each row: [zone id, power, { unit type: count }].
// Every unit stands where the real Global 1940 2nd Edition setup puts it, ships by the same sea zone numbers
// (docs/rulesets/setup-comparison.md).
// tools/check-setup.mjs checks every row: the zone exists, land units stand on their own side's land,
// ships are at sea, aircraft at sea fit on that power's carriers (2 each), no zone opens with Axis and
// Allied units together, and each power's totals match the real ones.
export const SETUP = [
  // ---------------------------------------------------------------- Germany
  ['germany', 'germany', { infantry: 11, artillery: 3, aa: 3, tactical: 1, bomber: 2 }],
  ['western-germany', 'germany', { infantry: 3, artillery: 1, mech: 4, aa: 3, fighter: 2, tactical: 3 }],
  ['denmark', 'germany', { infantry: 2 }],
  ['norway', 'germany', { infantry: 3, fighter: 1 }],
  ['low-countries', 'germany', { infantry: 4, artillery: 2, tank: 3, fighter: 1 }],
  ['southern-germany', 'germany', { infantry: 6, artillery: 2, tank: 3 }],
  ['hungary', 'germany', { infantry: 2, tank: 1, fighter: 1 }],
  ['romania', 'germany', { infantry: 2, tank: 1 }],
  ['poland', 'germany', { infantry: 3, tank: 1, tactical: 1 }],
  ['sz103', 'germany', { submarine: 1 }],
  ['sz108', 'germany', { submarine: 1 }],
  ['sz113', 'germany', { battleship: 1 }], // Kattegat
  ['sz114', 'germany', { transport: 1, cruiser: 1 }], // Baltic Sea
  ['sz117', 'germany', { submarine: 1 }],
  ['sz118', 'germany', { submarine: 1 }],
  ['sz124', 'germany', { submarine: 1 }],

  // ---------------------------------------------------------------- Soviet Union
  ['moscow', 'ussr', { infantry: 1, artillery: 1, mech: 1, tank: 1, aa: 2, fighter: 1, tactical: 1 }],
  ['archangel', 'ussr', { infantry: 1 }],
  ['karelia', 'ussr', { infantry: 2 }],
  ['leningrad', 'ussr', { infantry: 6, artillery: 1, aa: 2, fighter: 1 }],
  ['vyborg', 'ussr', { infantry: 3 }],
  ['baltic-states', 'ussr', { infantry: 3 }],
  ['eastern-poland', 'ussr', { infantry: 2 }],
  ['belorussia', 'ussr', { infantry: 1 }],
  ['western-ukraine', 'ussr', { infantry: 1, artillery: 1 }],
  ['bessarabia', 'ussr', { infantry: 2 }],
  ['ukraine', 'ussr', { infantry: 3 }],
  ['caucasus', 'ussr', { infantry: 2 }],
  ['stalingrad', 'ussr', { mech: 1, tank: 1 }],
  ['amur', 'ussr', { infantry: 6 }],
  ['sakha', 'ussr', { infantry: 6, aa: 2 }],
  ['buryatia', 'ussr', { infantry: 6 }],
  ['sz115', 'ussr', { submarine: 1, cruiser: 1 }], // Gulf of Bothnia
  ['sz127', 'ussr', { submarine: 1 }], // Barents Sea

  // ---------------------------------------------------------------- Japan
  ['japan', 'japan', { infantry: 6, artillery: 2, tank: 1, aa: 3, fighter: 2, tactical: 2, bomber: 2 }],
  ['iwo-jima', 'japan', { infantry: 1 }],
  ['okinawa', 'japan', { infantry: 1, fighter: 1 }],
  ['korea', 'japan', { infantry: 4, fighter: 1 }],
  ['manchuria', 'japan', { infantry: 6, artillery: 1, mech: 1, aa: 1, fighter: 2, tactical: 2 }],
  ['jehol', 'japan', { infantry: 2, artillery: 1 }],
  ['shantung', 'japan', { infantry: 3, artillery: 1 }],
  ['kiangsu', 'japan', { infantry: 3, artillery: 1, fighter: 1, tactical: 1 }],
  ['kiangsi', 'japan', { infantry: 3, artillery: 1 }],
  ['kwangsi', 'japan', { infantry: 3, artillery: 1 }],
  ['thailand', 'japan', { infantry: 2 }],
  ['formosa', 'japan', { fighter: 1 }],
  ['palau', 'japan', { infantry: 1 }],
  ['carolines', 'japan', { infantry: 2, aa: 1 }],
  ['sz6', 'japan', { fighter: 2, tactical: 2, transport: 1, submarine: 1, destroyer: 2, cruiser: 1, carrier: 2, battleship: 1 }], // Sea of Japan
  ['sz19', 'japan', { transport: 1, submarine: 1, destroyer: 1, battleship: 1 }], // East China Sea
  ['sz20', 'japan', { transport: 1, cruiser: 1 }], // Formosa Strait
  ['sz33', 'japan', { fighter: 1, tactical: 1, destroyer: 1, carrier: 1 }],

  // ---------------------------------------------------------------- United States
  ['eastern-us', 'usa', { infantry: 1, artillery: 1, aa: 2, fighter: 1 }],
  ['central-us', 'usa', { infantry: 1, mech: 3, tank: 1, bomber: 1 }],
  ['western-us', 'usa', { infantry: 2, artillery: 1, mech: 1, aa: 2, fighter: 1 }],
  ['hawaii', 'usa', { infantry: 2, fighter: 2 }],
  ['philippines', 'usa', { infantry: 2, fighter: 1 }],
  ['sz10', 'usa', { fighter: 1, tactical: 1, transport: 1, destroyer: 1, cruiser: 1, carrier: 1, battleship: 1 }], // California Coast
  ['sz26', 'usa', { transport: 1, submarine: 1, destroyer: 1, cruiser: 1 }], // Hawaiian Waters
  ['sz35', 'usa', { submarine: 1, destroyer: 1 }], // Philippine Sea
  ['sz101', 'usa', { transport: 1, cruiser: 1 }], // American East Coast

  // ---------------------------------------------------------------- China
  ['szechwan', 'china', { infantry: 6, fighter: 1 }],
  ['yunnan', 'china', { infantry: 4 }],
  ['hunan', 'china', { infantry: 2 }],
  ['kweichow', 'china', { infantry: 2 }],
  ['shensi', 'china', { infantry: 1 }],
  ['suiyuyan', 'china', { infantry: 2 }],

  // ---------------------------------------------------------------- United Kingdom
  ['united-kingdom', 'uk', { infantry: 2, mech: 1, aa: 4, fighter: 2, bomber: 1 }],
  ['france', 'uk', { artillery: 1, tank: 1 }],
  ['scotland', 'uk', { infantry: 2, aa: 1, fighter: 1 }],
  ['quebec', 'uk', { infantry: 1, tank: 1 }],
  ['ontario', 'uk', { infantry: 1, artillery: 1 }],
  ['gibraltar', 'uk', { fighter: 1 }],
  ['malta', 'uk', { infantry: 1, aa: 1, fighter: 1 }],
  ['alexandria', 'uk', { infantry: 2, artillery: 1, tank: 1 }],
  ['egypt', 'uk', { infantry: 1, artillery: 1, mech: 1 }],
  ['sudan', 'uk', { infantry: 1 }],
  ['south-africa', 'uk', { infantry: 2 }],
  ['west-india', 'uk', { infantry: 1 }],
  ['india', 'uk', { infantry: 6, artillery: 1, aa: 3, fighter: 1, tactical: 1 }],
  ['burma', 'uk', { infantry: 2, fighter: 1 }],
  ['malaya', 'uk', { infantry: 3 }],
  ['kwangtung', 'uk', { infantry: 2 }],
  ['sz37', 'uk', { battleship: 1 }], // Gulf of Siam
  ['sz39', 'uk', { transport: 1, destroyer: 1, cruiser: 1 }], // Bay of Bengal
  ['sz71', 'uk', { destroyer: 1 }], // Cape of Good Hope
  ['sz91', 'uk', { cruiser: 1 }], // Gulf of Cadiz
  ['sz98', 'uk', { tactical: 1, transport: 1, destroyer: 1, cruiser: 1, carrier: 1 }], // Eastern Mediterranean
  ['sz106', 'uk', { transport: 1, destroyer: 1 }], // Gulf of St. Lawrence
  ['sz109', 'uk', { transport: 1, destroyer: 1 }], // Irish Sea
  ['sz110', 'uk', { cruiser: 1, battleship: 1 }], // English Channel
  ['sz111', 'uk', { destroyer: 1, cruiser: 1, battleship: 1 }], // Scottish Waters

  // ---------------------------------------------------------------- Italy
  ['southern-italy', 'italy', { infantry: 6, aa: 2, fighter: 2 }],
  ['northern-italy', 'italy', { infantry: 2, artillery: 2, tank: 1, aa: 2, bomber: 1 }],
  ['albania', 'italy', { infantry: 2, tank: 1 }],
  ['tripolitania', 'italy', { infantry: 1, artillery: 1 }],
  ['cyrenaica', 'italy', { infantry: 3, artillery: 1, mech: 1, tank: 1 }],
  ['italian-somaliland', 'italy', { infantry: 1 }],
  ['ethiopia', 'italy', { infantry: 2, artillery: 1 }],
  ['sz95', 'italy', { transport: 1, submarine: 1, destroyer: 1, cruiser: 1 }], // Tyrrhenian Sea
  ['sz96', 'italy', { transport: 1, destroyer: 1 }], // Central Mediterranean
  ['sz97', 'italy', { transport: 1, cruiser: 1, battleship: 1 }], // Adriatic Sea

  // ---------------------------------------------------------------- ANZAC
  ['new-south-wales', 'anzac', { infantry: 2, aa: 2 }],
  ['queensland', 'anzac', { infantry: 2, artillery: 1, fighter: 1 }],
  ['new-zealand', 'anzac', { infantry: 1, fighter: 2 }],
  ['malaya', 'anzac', { infantry: 1 }],
  ['egypt', 'anzac', { infantry: 2 }],
  ['sz62', 'anzac', { transport: 1, destroyer: 1 }], // Tasman Sea
  ['sz63', 'anzac', { cruiser: 1 }], // New Zealand Waters

  // ---------------------------------------------------------------- France
  ['france', 'france', { infantry: 6, artillery: 1, tank: 1, aa: 1, fighter: 1 }],
  ['united-kingdom', 'france', { infantry: 2, fighter: 1 }],
  ['western-france', 'france', { infantry: 1, artillery: 1 }],
  ['southern-france', 'france', { infantry: 1, artillery: 1 }],
  ['french-west-africa', 'france', { infantry: 1 }],
  ['morocco', 'france', { infantry: 1 }],
  ['algeria', 'france', { infantry: 1 }],
  ['tunisia', 'france', { infantry: 1 }],
  ['syria', 'france', { infantry: 1 }],
  ['sz72', 'france', { destroyer: 1 }], // Mozambique Channel
  ['sz93', 'france', { destroyer: 1, cruiser: 1 }], // Gulf of Lion
  ['sz110', 'france', { cruiser: 1 }], // English Channel
];
