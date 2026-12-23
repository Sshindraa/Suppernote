// La semaine simulée (4 au 9 janvier 2027, puis le début de la suivante). Aucun de ces faits n'est réel.
// Les heures sont locales : « 2027-01-05T10:00 » se compare comme un texte.

const carte = (house, date, dish) => ({
  house,
  at: '2027-01-02T09:00',
  type: 'carte',
  date,
  dish,
  source: 'carte',
});
const carnet = (house, date, at, confirmed, pending = 0) => ({
  house,
  at,
  type: 'carnet',
  date,
  confirmed,
  pending,
  source: 'carnet de réservations',
});

/**
 * Relevé pris à l'heure d'envoi, pour réévaluer une invitation conditionnelle. Fictif et daté.
 * retard : le carnet a monté mais reste sous les références ; rythme : il les a rejointes.
 */
const releve = (house, date, at, retard, rythme) => ({
  house,
  at,
  type: 'releve_envoi',
  date,
  retard,
  rythme,
  source: 'relevé fictif à l’heure d’envoi',
});

export const WORLD = [
  releve('cantine', '2027-01-07', '2027-01-06T10:00', 12, 21),
  releve('cantine', '2027-01-07', '2027-01-07T10:00', 16, 26),
  releve('cantine', '2027-01-08', '2027-01-07T10:00', 9, 17),
  releve('cantine', '2027-01-08', '2027-01-08T10:00', 9, 18),
  releve('carmelo', '2027-01-07', '2027-01-06T17:00', 18, 31),
  releve('carmelo', '2027-01-07', '2027-01-07T17:00', 22, 36),
  releve('carmelo', '2027-01-08', '2027-01-07T17:00', 24, 40),
  // La Cantine du Coin
  ...['veloute', 'blanquette', 'soupe', 'lentilles', 'dinde'].map((dish, i) =>
    carte('cantine', `2027-01-0${4 + i}`, dish),
  ),
  carte('cantine', '2027-01-11', 'blanquette'),
  carte('cantine', '2027-01-13', 'lentilles'),
  { house: 'cantine', at: '2027-01-02T09:00', type: 'prix', value: 1600, source: 'carte' },
  carnet('cantine', '2027-01-04', '2027-01-02T12:00', 9),
  carnet('cantine', '2027-01-05', '2027-01-03T12:00', 17),
  carnet('cantine', '2027-01-06', '2027-01-04T12:00', 14),
  carnet('cantine', '2027-01-07', '2027-01-05T09:30', 8),
  { house: 'cantine', at: '2027-01-05T16:00', type: 'prix', value: 1700, source: 'carte' },
  carnet('cantine', '2027-01-08', '2027-01-06T09:00', 6),
  {
    house: 'cantine',
    at: '2027-01-06T18:00',
    type: 'lien',
    state: 'panne',
    source: 'vérification du lien',
  },
  {
    house: 'cantine',
    at: '2027-01-07T08:00',
    type: 'lien',
    state: 'ok',
    source: 'vérification du lien',
  },
  {
    house: 'cantine',
    at: '2027-01-07T10:30',
    type: 'complet',
    date: '2027-01-07',
    source: 'carnet de réservations',
  },
  {
    house: 'cantine',
    at: '2027-01-08T08:30',
    type: 'fermeture',
    date: '2027-01-12',
    source: 'réglages',
  },

  // Carmelo
  ...[
    ['05', 'risotto'],
    ['06', 'risotto'],
    ['07', 'tagliolini'],
    ['08', 'mezzelune'],
    ['09', 'mezzelune'],
    ['14', 'mezzelune'],
  ].map(([d, dish]) => carte('carmelo', `2027-01-${d}`, dish)),
  {
    house: 'carmelo',
    at: '2027-01-02T11:00',
    type: 'envoi_passe',
    sendAt: '2027-01-02T11:00',
    contacts: [30, 34],
    source: 'campagne précédente',
  },
  carnet('carmelo', '2027-01-07', '2027-01-05T09:00', 14),
  {
    house: 'carmelo',
    at: '2027-01-06T15:00',
    type: 'droit_retire',
    dish: 'tagliolini',
    source: 'le photographe',
  },
  carnet('carmelo', '2027-01-08', '2027-01-06T09:00', 20),
  carnet('carmelo', '2027-01-09', '2027-01-07T09:00', 24),
];

/** Couverts confirmés à J−2 puis à H−2 sur les mêmes jours précédents (lundi = 1). */
export const COMPARABLES = {
  cantine: {
    1: [
      [11, 15],
      [13, 16],
      [12, 15],
    ],
    2: [
      [15, 22],
      [16, 23],
      [18, 24],
      [17, 24],
      [19, 25],
      [16, 21],
      [20, 26],
      [18, 23],
    ],
    3: [
      [12, 18],
      [14, 20],
      [15, 21],
      [13, 19],
      [16, 22],
      [14, 19],
      [15, 20],
      [13, 18],
    ],
    4: [
      [14, 17],
      [16, 20],
      [18, 22],
      [15, 19],
      [20, 24],
      [17, 20],
      [24, 27],
      [19, 23],
    ],
    5: [
      [12, 15],
      [13, 16],
      [15, 18],
      [14, 17],
      [16, 20],
      [12, 15],
      [17, 21],
      [14, 18],
    ],
  },
  carmelo: {
    4: [
      [22, 34],
      [25, 36],
      [24, 37],
      [28, 40],
      [30, 41],
      [26, 38],
      [27, 39],
      [29, 40],
    ],
    5: [
      [30, 46],
      [33, 48],
      [35, 52],
      [31, 47],
      [36, 54],
      [34, 50],
      [32, 49],
      [38, 55],
    ],
    6: [
      [30, 50],
      [34, 52],
      [31, 49],
    ],
  },
};

/**
 * Mêmes jours précédents, lus la veille à l'heure d'envoi : [couverts à cette heure, couverts à H−2].
 * Hypothèse de la démonstration : le produit mesure à J−2 16 h, J−1 16 h et H−2, pas à la veille 10 h ou 17 h.
 * Le jour même, l'heure d'envoi tombe sur H−2 et on relit la seconde colonne de COMPARABLES.
 */
export const COMPARABLES_VEILLE = {
  cantine: {
    4: [
      [18, 19],
      [20, 22],
      [22, 24],
      [19, 21],
      [24, 26],
      [20, 23],
      [27, 29],
      [23, 25],
    ],
    5: [
      [15, 17],
      [16, 18],
      [18, 20],
      [17, 19],
      [19, 22],
      [15, 17],
      [20, 23],
      [17, 20],
    ],
  },
  carmelo: {
    4: [
      [29, 34],
      [31, 36],
      [30, 37],
      [33, 40],
      [35, 41],
      [32, 38],
      [33, 39],
      [34, 40],
    ],
    5: [
      [38, 46],
      [40, 48],
      [43, 52],
      [39, 47],
      [45, 54],
      [42, 50],
      [40, 49],
      [46, 55],
    ],
  },
};

/** Les moments proposés par le banc. seen : ce que la reconnaissance simulée voit si une photo est prise alors. */
export const MOMENTS = {
  cantine: [
    {
      at: '2027-01-04T09:30',
      label: 'Lundi matin',
      cue: 'Rien à décider. Le lundi n’a pas assez d’historique.',
      seen: ['veloute'],
    },
    {
      at: '2027-01-04T12:40',
      label: 'Lundi, pendant le service',
      cue: 'Photographiez un plat de lentilles, sans intention particulière.',
      seen: ['lentilles'],
    },
    {
      at: '2027-01-05T10:00',
      label: 'Mardi matin',
      cue: 'Jeudi démarre moins vite que d’habitude.',
      seen: ['blanquette'],
    },
    {
      at: '2027-01-05T16:00',
      label: 'Mardi après-midi',
      cue: 'La formule passe de 16 € à 17 €.',
      seen: ['blanquette'],
    },
    {
      at: '2027-01-06T11:45',
      label: 'Mercredi midi',
      cue: 'Une photo de soupe : la reconnaissance hésite.',
      seen: ['veloute', 'soupe'],
    },
    {
      at: '2027-01-06T18:00',
      label: 'Mercredi soir',
      cue: 'La réservation en ligne ne répond plus.',
      seen: ['lentilles'],
    },
    {
      at: '2027-01-07T11:00',
      label: 'Jeudi, avant le service',
      cue: 'Jeudi midi est complet.',
      seen: ['lentilles'],
    },
    {
      at: '2027-01-07T15:00',
      label: 'Jeudi après-midi',
      cue: 'Vendredi démarre doucement, mais vos clients viennent peut-être d’être sollicités.',
      seen: ['dinde'],
    },
    {
      at: '2027-01-08T09:00',
      label: 'Vendredi matin',
      cue: 'Une fermeture exceptionnelle mardi 12.',
      seen: ['dinde'],
    },
    {
      at: '2027-01-08T15:00',
      label: 'Vendredi après-midi',
      cue: 'Préparez une annonce pour lundi, puis abandonnez-la.',
      seen: ['blanquette'],
    },
  ],
  carmelo: [
    {
      at: '2027-01-05T15:00',
      label: 'Mardi après-midi',
      cue: 'Photographiez les tagliolini, sans rien vouloir annoncer.',
      seen: ['tagliolini'],
    },
    {
      at: '2027-01-06T10:00',
      label: 'Mercredi matin',
      cue: 'Jeudi soir démarre doucement. Corrigez la phrase et demandez qu’elle soit retenue.',
      seen: ['tagliolini'],
    },
    {
      at: '2027-01-06T15:00',
      label: 'Mercredi après-midi',
      cue: 'Le photographe retire son autorisation sur les tagliolini.',
      seen: ['tagliolini'],
    },
    {
      at: '2027-01-07T16:00',
      label: 'Jeudi après-midi',
      cue: 'Vendredi : trop peu d’habitués à prévenir.',
      seen: ['mezzelune', 'raviolis'],
    },
    {
      at: '2027-01-08T10:00',
      label: 'Vendredi matin',
      cue: 'Samedi : trois références seulement, rien à conclure.',
      seen: ['mezzelune'],
    },
  ],
};
