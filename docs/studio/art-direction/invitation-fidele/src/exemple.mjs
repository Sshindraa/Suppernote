// La maison et l'offre fictives de l'essai.
export const MAISON = {
  id: 'la-remise',
  formules: ['À {jour} ?'],
  nom: 'La Remise',
  adresse: '8 chemin des Lavoirs, Brévalle',
  reservation: true,
  services: { midi: { debut: '12 h', fin: '14 h' }, soir: { debut: '19 h 30', fin: '22 h' } },
};
export const OFFRE = {
  date: '2027-01-12',
  service: 'midi',
  plat: 'Joue de porc braisée, purée de céleri',
  type: 'plat',
  libelle: 'Plat du jour',
  prixCents: 1700,
  prixConfirme: true,
};
