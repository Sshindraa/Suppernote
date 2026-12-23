// Ce que Suppernote saurait de la maison. TOUT EST SIMULÉ : carte, service, envois et reconnaissance.
export const HOURS = 'de 12 h à 14 h';
export const CARTE = [
  {
    id: 'blanquette',
    name: 'Blanquette de volaille',
    note: 'Avec un riz pilaf.',
    days: ['mardi', 'jeudi'],
  },
  { id: 'poule', name: 'Poule au pot', note: 'Bouillon et légumes d’hiver.', days: ['mardi'] },
  { id: 'tarte', name: 'Tarte aux pommes', note: '', days: [] }, // plus à la carte
];
export const dishById = (id) => CARTE.find((d) => d.id === id);
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MORNING = { day: 'mardi', beforeService: true };

/** seen : ce que la reconnaissance simulée propose (1 = sûr, 2 = hésitation, 0 = rien). */
export const CASES = {
  sur: { label: 'Plat reconnu, avant le service', seen: ['blanquette'], ...MORNING },
  doute: { label: 'Hésitation entre deux plats', seen: ['blanquette', 'poule'], ...MORNING },
  inconnu: { label: 'Plat non reconnu', seen: [], ...MORNING },
  apres: {
    label: 'Après le service du midi',
    seen: ['blanquette'],
    day: 'mardi',
    beforeService: false,
  },
  complet: { label: 'Service complet', seen: ['poule'], ...MORNING, full: true },
  deja: {
    label: 'Invitation envoyée il y a 3 jours',
    seen: ['blanquette'],
    ...MORNING,
    sentDaysAgo: 3,
  },
  absent: { label: 'Plat qui n’est plus à la carte', seen: ['tarte'], ...MORNING },
};

/** Qu'est-ce qu'on peut utilement faire de cette photo, à ce moment-là ? */
export function suggest(dishId, moment) {
  const dish = dishById(dishId);
  if (!dish) return { action: 'rien', reason: 'salle' };
  const today = DAYS.indexOf(moment.day);
  const servedToday = dish.days.includes(moment.day) && moment.beforeService && !moment.full;
  const next = servedToday
    ? 'Ce midi'
    : DAYS.slice(today + 1)
        .filter((d) => dish.days.includes(d))
        .map((d) => `${d[0].toUpperCase()}${d.slice(1)} midi`)[0];
  if (!next)
    return {
      action: 'rien',
      reason: !dish.days.includes(moment.day) ? 'absent' : moment.full ? 'complet' : 'termine',
    };
  const proposal = { action: 'inviter', when: next, hours: HOURS, note: dish.note };
  // Pilote : une invitation par contact sur sept jours.
  return (moment.sentDaysAgo ?? 999) < 7
    ? { action: 'rien', reason: 'deja', override: proposal }
    : proposal;
}

export const REASONS = {
  salle:
    'Une photo de la maison servira pour une information ou une ambiance, pas pour annoncer un plat.',
  absent: 'Ce plat n’est pas à la carte cette semaine.',
  complet: 'Le service de ce midi est complet, et ce plat n’est pas prévu ensuite.',
  termine: 'Le service est passé, et ce plat n’est pas prévu ensuite.',
  deja: 'Une invitation est partie il y a trois jours. En envoyer une autre lasserait vos clients.',
};
