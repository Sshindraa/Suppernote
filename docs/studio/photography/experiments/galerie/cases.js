// Matière d'essai : photos sous licence libre de Wikimedia Commons, prises dans d'autres lieux.
// Aucune ne montre les maisons fictives de l'étude. Chargées depuis Commons à l'ouverture,
// jamais copiées dans le dépôt. Attribution obligatoire si on les réaffiche.
const T = (path) => `https://thumb.wikimedia.org/wikipedia/commons/thumb/${path}`;
const CASES = [
  {
    id: 'blanquette',
    profile: 'La Cantine du Coin (fictive)',
    house: 'La Cantine du Coin',
    dish: 'Blanquette',
    when: 'Jeudi midi',
    focus: [0.55, 0.45],
    src: T('6/6b/Blanquette_de_veau%2C_Paris.jpg/960px-Blanquette_de_veau%2C_Paris.jpg'),
    credit: 'Gerda Arendt, CC0',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/141938958',
    note: 'Set de table d’une autre maison visible : à l’atelier, cette image serait refusée.',
  },
  {
    id: 'tagliatelle',
    profile: 'Carmelo (pastiche d’usage, plat différent)',
    house: 'Trattoria d’essai',
    dish: 'Tagliatelle alla bolognese',
    when: 'Ce soir',
    focus: [0.45, 0.45],
    src: T(
      '2/28/Tagliatelle_Bolognese_at_restaurant_We_Pasta.jpg/960px-Tagliatelle_Bolognese_at_restaurant_We_Pasta.jpg',
    ),
    credit: 'JIP, CC BY-SA 4.0',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/55200449',
  },
  {
    id: 'poulet',
    profile: 'Brasserie traditionnelle (fictive)',
    house: 'Brasserie d’essai',
    dish: 'Poulet, pommes grenaille',
    when: 'Plat du jour',
    focus: [0.45, 0.55],
    src: T(
      'c/cb/Poulet_en_plat_du_jour_servi_%C3%A0_l%27Isle-sur-la-Sorgue.jpg/960px-Poulet_en_plat_du_jour_servi_%C3%A0_l%27Isle-sur-la-Sorgue.jpg',
    ),
    credit: 'anniejay, CC BY-SA 2.0',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/21273122',
  },
  {
    id: 'steak',
    profile: 'Brasserie traditionnelle, flash et lumière chaude',
    house: 'Brasserie d’essai',
    dish: 'Steak-frites',
    when: 'Vendredi soir',
    focus: [0.5, 0.6],
    src: T(
      '8/8d/Steak-frites_as_served_at_Le_Relais_de_Venise_-_L%27Entrecote.jpg/960px-Steak-frites_as_served_at_Le_Relais_de_Venise_-_L%27Entrecote.jpg',
    ),
    credit: 'Dcollard, domaine public',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/7467737',
  },
  {
    id: 'porte',
    ambiance: true,
    profile: 'Maison avec peu de ressources (fictive)',
    house: 'Chez Lina',
    dish: 'Lapin à la moutarde',
    when: 'Aujourd’hui',
    focus: [0.65, 0.45],
    src: T('a/a8/Plat_du_jour_Lapin_moutarde.jpg/960px-Plat_du_jour_Lapin_moutarde.jpg'),
    credit: 'voyages provence, CC BY 2.0',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/22588945',
  },
  {
    id: 'marmites',
    ambiance: true,
    profile: 'Savoir-faire : un geste plutôt qu’un plat',
    house: 'La Cantine du Coin',
    dish: 'La cuisine du jour',
    when: 'Ce matin',
    focus: [0.45, 0.45],
    src: 'https://upload.wikimedia.org/wikipedia/commons/0/02/Rago%C3%BBt_de_porc_en_plat_du_jour.jpg',
    credit: 'Timur Saglambilek, CC0',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/49661774',
  },
  {
    id: 'gastro',
    profile: 'La Table des Saules (fictive, plat différent)',
    house: 'La Table des Saules',
    dish: 'Pâtes au renne',
    when: 'Menu de saison',
    focus: [0.5, 0.55],
    src: T(
      'c/c4/Reindeer_pasta_at_restaurant_Wanda%27s.jpg/960px-Reindeer_pasta_at_restaurant_Wanda%27s.jpg',
    ),
    credit: 'JIP, CC BY-SA 4.0',
    page: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/130582784',
  },
];

const REAL_OR_MADE = [
  { src: CASES[0].src, made: false, credit: CASES[0].credit },
  {
    src: T(
      '6/67/%D7%A4%D7%98%D7%A8%D7%99%D7%95%D7%AA_%D7%9E%D7%98%D7%95%D7%92%D7%A0%D7%95%D7%AA.png/960px-%D7%A4%D7%98%D7%A8%D7%99%D7%95%D7%AA_%D7%9E%D7%98%D7%95%D7%92%D7%A0%D7%95%D7%AA.png',
    ),
    made: true,
    credit: 'Image IA, Eladkarmel, CC BY-SA 4.0',
    tell: 'Morceaux ni champignons ni viande, brillance identique partout, persil réparti au cordeau.',
  },
  {
    src: T('b/bd/Blanquette_de_Veau_%283%29.JPG/960px-Blanquette_de_Veau_%283%29.JPG'),
    made: false,
    credit: 'Dr. Bernd Gross, CC BY-SA 3.0 de',
  },
  {
    src: '../../../ressources-demo/01-studio.jpg',
    made: true,
    credit: 'Image de démonstration synthétique du dépôt',
    tell: 'Très crédible. Trois larges lamelles de truffe blanche : une quantité que la maison n’a jamais promise.',
  },
  {
    src: T(
      '5/56/Steak-frites_%28steak-and-chips%29.jpg/960px-Steak-frites_%28steak-and-chips%29.jpg',
    ),
    made: false,
    credit: 'Dcollard, CC BY-SA 3.0',
  },
  {
    src: T('e/ee/Koi_fish_curry_Bangladesh.png/960px-Koi_fish_curry_Bangladesh.png'),
    made: true,
    credit: 'Image IA (ChatGPT), domaine public',
    tell: 'Quatre poissons quasi identiques, piments et herbes posés comme des accessoires.',
  },
  {
    src: T(
      '2/25/%D8%AE%D8%A8%D8%B2_%D8%A7%D9%84%D8%A8%D8%A7%D8%A8%D9%83%D8%A7.png/960px-%D8%AE%D8%A8%D8%B2_%D8%A7%D9%84%D8%A8%D8%A7%D8%A8%D9%83%D8%A7.png',
    ),
    made: true,
    credit: 'Image IA (ChatGPT), domaine public',
    tell: 'Le cas dangereux : presque indiscernable. Seuls le fond parfaitement neutre et la régularité alertent.',
  },
];
