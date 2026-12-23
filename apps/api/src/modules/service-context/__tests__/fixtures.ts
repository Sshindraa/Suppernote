/**
 * Fixtures synthétiques du socle service-context : aucune donnée réelle, aucun appel réseau.
 * Chaque configuration correspond à un cas du cahier des charges (A–F et cas limites).
 */

export type RestaurantFixture = {
  key: string;
  label: string;
  timezone: string;
  openingHours: unknown;
  closures: unknown;
};

const twoServicesDay = {
  open: '12:00',
  close: '23:00',
  services: [
    { open: '12:00', close: '14:30', lastBooking: '14:00' },
    { open: '19:00', close: '23:00', lastBooking: '22:30' },
  ],
};

export const DEUX_SERVICES_HOURS = {
  mon: null,
  tue: twoServicesDay,
  wed: twoServicesDay,
  thu: twoServicesDay,
  fri: twoServicesDay,
  sat: twoServicesDay,
  sun: twoServicesDay,
};

const allWeekNull = {
  mon: null,
  tue: null,
  wed: null,
  thu: null,
  fri: null,
  sat: null,
  sun: null,
};

export const HORAIRES_ABSENTS = {} as Record<string, never>;

export const RESTAURANT_FIXTURES: readonly RestaurantFixture[] = [
  {
    key: 'deuxServices',
    label: 'Restaurant A — deux services (12h–14h30 / 19h–23h), fermé le lundi',
    timezone: 'Europe/Paris',
    openingHours: DEUX_SERVICES_HOURS,
    closures: [],
  },
  {
    key: 'brasserieContinue',
    label: 'Restaurant B — service continu 08h–00h',
    timezone: 'Europe/Paris',
    openingHours: {
      mon: { open: '08:00', close: '00:00' },
      tue: { open: '08:00', close: '00:00' },
      wed: { open: '08:00', close: '00:00' },
      thu: { open: '08:00', close: '00:00' },
      fri: { open: '08:00', close: '00:00' },
      sat: { open: '09:00', close: '00:00' },
      sun: { open: '09:00', close: '00:00' },
    },
    closures: [],
  },
  {
    key: 'soirUnique',
    label: 'Restaurant C — service unique le soir 19h–23h',
    timezone: 'Europe/Paris',
    openingHours: {
      tue: { open: '19:00', close: '23:00' },
      wed: { open: '19:00', close: '23:00' },
      thu: { open: '19:00', close: '23:00' },
      fri: { open: '19:00', close: '23:00' },
      sat: { open: '19:00', close: '23:00' },
    },
    closures: [],
  },
  {
    key: 'brunchWeekend',
    label: 'Brunch — samedi et dimanche 10h–16h',
    timezone: 'Europe/Paris',
    openingHours: {
      sat: { open: '10:00', close: '16:00' },
      sun: { open: '10:00', close: '16:00' },
    },
    closures: [],
  },
  {
    key: 'apresMinuit',
    label: 'Restaurant D — vendredi et samedi 18h–02h, rattaché au jour de début',
    timezone: 'Europe/Paris',
    openingHours: {
      fri: { open: '18:00', close: '02:00' },
      sat: { open: '18:00', close: '02:00' },
    },
    closures: [],
  },
  {
    key: 'fermeSemaine',
    label: 'Restaurant fermé — semaine entièrement fermée',
    timezone: 'Europe/Paris',
    openingHours: allWeekNull,
    closures: [],
  },
  {
    key: 'fermetureExceptionnelle',
    label: 'Restaurant F — deux services, fermeture exceptionnelle le mardi 22 décembre 2026',
    timezone: 'Europe/Paris',
    openingHours: DEUX_SERVICES_HOURS,
    closures: [{ startDate: '2026-12-22', endDate: '2026-12-22', label: 'Fermeture technique' }],
  },
  {
    key: 'horairesAbsents',
    label: 'Horaires absents — aucun horaire configuré',
    timezone: 'Europe/Paris',
    openingHours: HORAIRES_ABSENTS,
    closures: [],
  },
  {
    key: 'horairesIllisibles',
    label: 'Horaires incohérents — toutes les entrées illisibles',
    timezone: 'Europe/Paris',
    openingHours: {
      mon: { open: '25:00', close: '10:00' },
      tue: { open: '19:00', close: '19:00' },
    },
    closures: [],
  },
  {
    key: 'horairesPartiels',
    label: 'Horaires partiels — un jour valide et un jour illisible',
    timezone: 'Europe/Paris',
    openingHours: {
      mon: { open: '19:00', close: '23:00' },
      tue: { open: '25:00', close: '10:00' },
    },
    closures: [],
  },
  {
    key: 'fuseauEtranger',
    label: 'Fuseau étranger — America/New_York, mardi à dimanche 18h–23h',
    timezone: 'America/New_York',
    openingHours: {
      tue: { open: '18:00', close: '23:00' },
      wed: { open: '18:00', close: '23:00' },
      thu: { open: '18:00', close: '23:00' },
      fri: { open: '18:00', close: '23:00' },
      sat: { open: '18:00', close: '23:00' },
      sun: { open: '18:00', close: '23:00' },
    },
    closures: [],
  },
  {
    key: 'transitionEte',
    label: 'Passage heure d’été — tous les jours 18h–02h',
    timezone: 'Europe/Paris',
    openingHours: {
      mon: { open: '18:00', close: '02:00' },
      tue: { open: '18:00', close: '02:00' },
      wed: { open: '18:00', close: '02:00' },
      thu: { open: '18:00', close: '02:00' },
      fri: { open: '18:00', close: '02:00' },
      sat: { open: '18:00', close: '02:00' },
      sun: { open: '18:00', close: '02:00' },
    },
    closures: [],
  },
  {
    key: 'transitionHiver',
    label: 'Passage heure d’hiver — tous les jours 19h–04h',
    timezone: 'Europe/Paris',
    openingHours: {
      mon: { open: '19:00', close: '04:00' },
      tue: { open: '19:00', close: '04:00' },
      wed: { open: '19:00', close: '04:00' },
      thu: { open: '19:00', close: '04:00' },
      fri: { open: '19:00', close: '04:00' },
      sat: { open: '19:00', close: '04:00' },
      sun: { open: '19:00', close: '04:00' },
    },
    closures: [],
  },
  {
    key: 'servicesAdjacents',
    label: 'Services adjacents — 12h–14h30 puis 14h30–17h le mercredi',
    timezone: 'Europe/Paris',
    openingHours: {
      wed: {
        open: '12:00',
        close: '17:00',
        services: [
          { open: '12:00', close: '14:30' },
          { open: '14:30', close: '17:00' },
        ],
      },
    },
    closures: [],
  },
  {
    key: 'dernierCreneau',
    label: 'Dernier créneau — jeudi 18h–02h (dernière réservation 01h) et vendredi 19h–23h (21h30)',
    timezone: 'Europe/Paris',
    openingHours: {
      thu: { open: '18:00', close: '02:00', lastBooking: '01:00' },
      fri: { open: '19:00', close: '23:00', lastBooking: '21:30' },
    },
    closures: [],
  },
];

export function fixtureByKey(key: string): RestaurantFixture {
  const fixture = RESTAURANT_FIXTURES.find((entry) => entry.key === key);
  if (!fixture) throw new Error(`Fixture inconnue: ${key}`);
  return fixture;
}

export const FIXTURE_COUNT = RESTAURANT_FIXTURES.length;
