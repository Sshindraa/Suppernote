// Données FICTIVES au format de Connect (ConnectWorkspaceData, ConnectDesign, SiteDish). Aucun site réel n'est lu.
const plat = (name, price, description = '') => ({ name, description, price, image: '' });
const categorie = (name, ...dishes) => ({ name, image: '', dishes });
const site = (title, address, theme, accent, paper, menu) => ({
  address,
  theme,
  font: 'Classique',
  accent,
  paper,
  logo: '',
  title,
  signature: '',
  cover: [],
  action: 'Réserver',
  call: false,
  storyTitle: 'La maison',
  story: '',
  portrait: '',
  menu,
  menuUrl: '',
  gallery: [],
  groups: '',
  groupUrl: '',
  privateUrl: '',
  groupPhoto: '',
  giftTitle: '',
  access: '',
  instagram: '',
  facebook: '',
  sections: [
    'reservation',
    'maison',
    'carte',
    'photos',
    'groupes',
    'experiences',
    'cadeau',
    'horaires',
  ],
  hidden: [],
});
const copie = (x) => JSON.parse(JSON.stringify(x));

export function modifier(design, fn) {
  const d = copie(design);
  fn(d);
  return d;
}
/** Simule « Publier les modifications » : nouvelle version publiée, historique, révision. */
export function publier(connect, design) {
  const at = `2027-01-12T${String(8 + connect.history.length).padStart(2, '0')}:00:00.000Z`;
  return {
    ...connect,
    revision: connect.revision + 1,
    draft: copie(design),
    published: copie(design),
    history: [{ at, design: copie(design) }, ...connect.history].slice(0, 10),
  };
}
const maisonConnect = (restaurantId, design, brouillon = (d) => d) => ({
  restaurantId,
  revision: 4,
  published: design,
  draft: modifier(design, brouillon),
  history: [{ at: '2027-01-05T09:00:00.000Z', design: copie(design) }],
});

const JOUE = 'Joue de porc braisée, purée de céleri';
export const REMISE = maisonConnect(
  'la-remise',
  site('La Remise', 'la-remise', 'Comptoir', '#225541', '#fff5dc', [
    categorie('Entrées', plat('Velouté de potimarron', '7'), plat('Œuf mayonnaise', '5,50')),
    categorie(
      'Plats',
      plat(JOUE, '17', 'Cuisson longue, jus réduit'),
      plat('Poisson du marché', '19'),
      plat('Risotto aux champignons', '16'),
    ),
    categorie('Formules du midi', plat(JOUE, '22', 'Avec une entrée ou un dessert')),
    categorie('Desserts', plat('Crème caramel', '7')),
  ]),
  (d) => {
    d.menu.push(
      categorie(
        'La semaine prochaine',
        plat('Formule de la semaine', '21', 'Entrée, plat, dessert'),
      ),
    );
  },
);

export const COMPTOIR = maisonConnect(
  'le-comptoir',
  site('Le Comptoir des Halles', 'le-comptoir-des-halles', 'Riviera', '#124e85', '#fffae8', [
    categorie('Plats', plat(JOUE, '18,50'), plat('Andouillette, frites', '16')),
  ]),
);

export const MAISONS = {
  'la-remise': {
    id: 'la-remise',
    nom: 'La Remise',
    adresse: '8 chemin des Lavoirs, Brévalle',
    reservation: true,
    formules: ['À {jour} ?'],
    services: { midi: { debut: '12 h', fin: '14 h' }, soir: { debut: '19 h 30', fin: '22 h' } },
  },
  'le-comptoir': {
    id: 'le-comptoir',
    nom: 'Le Comptoir des Halles',
    adresse: '3 place des Halles, Brévalle',
    reservation: true,
    formules: [],
    services: {
      midi: { debut: '11 h 45', fin: '14 h 30' },
      soir: { debut: '19 h', fin: '22 h 30' },
    },
  },
};
