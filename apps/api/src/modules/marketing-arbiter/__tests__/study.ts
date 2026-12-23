/**
 * Données fictives de l'étude (docs/studio/strategy/01). Des faits datés seulement : aucun verdict.
 * Les heures d'envoi, l'instant où le client réserve et les listes de contacts sont des hypothèses
 * ajoutées pour le rejeu.
 */
export type Week = number; // 1 = mardi 6 octobre 2026

export type StudyHouse = {
  id: string;
  label: string;
  service: 'midi' | 'soir';
  seats: number;
  tableSize: number;
  contacts: number;
  /** Couverts confirmés à J−2 puis à H−2, semaines 1 à 12. `null` : pas de relevé (fermé, complet). */
  j2: Array<number | null>;
  h2: Array<number | null>;
  pending: Partial<Record<Week, number>>;
  /** [jour et heure d'envoi, nombre de contacts, semaine où l'envoi devient connu] */
  sends: Array<[string, number, Week]>;
  requests: Week[];
  offerConfirmed: Week[];
  objectiveFrom?: Week;
  houseGapHours?: number;
  leadChanges: Array<[string, number]>;
  closures: string[];
  fullDays: string[];
  /** Service d'une autre date, demandé une semaine donnée. */
  extraRequest?: { week: Week; date: string };
};

export const STUDY: StudyHouse[] = [
  {
    id: 'r-a',
    label: 'Carmelo',
    service: 'soir',
    seats: 56,
    tableSize: 2,
    contacts: 86,
    j2: [38, 36, 32, 41, 44, 30, 46, 34, 40, 24, 19, null],
    h2: [41, 40, 37, 43, 47, 36, 47, 38, 43, 35, 22, null],
    pending: { 10: 2 },
    sends: [
      ['2026-10-14T10:00', 80, 2],
      ['2026-10-28T10:00', 86, 4],
      ['2026-12-09T10:00', 61, 9],
      ['2026-12-16T10:00', 86, 11],
    ],
    requests: [2, 4],
    offerConfirmed: [2, 4, 10, 11],
    leadChanges: [],
    closures: ['2026-12-24'],
    fullDays: [],
    extraRequest: { week: 12, date: '2027-01-07' },
  },
  {
    id: 'r-b',
    label: 'La Cantine du Coin',
    service: 'midi',
    seats: 36,
    tableSize: 2,
    contacts: 140,
    j2: [12, 15, 14, 17, 16, 14, 18, 15, 16, 17, 9, 6],
    h2: [23, 27, 27, 29, 27, 27, 30, 27, 29, 28, 22, 18],
    pending: {},
    sends: [
      ['2026-10-22T10:30', 140, 3],
      ['2026-10-29T10:30', 140, 4],
      ['2026-11-26T10:30', 140, 8],
    ],
    requests: [3, 4, 6, 8, 12],
    offerConfirmed: [3, 4, 6, 8, 12],
    leadChanges: [
      ['2026-12-10T12:00', 1440],
      ['2026-12-15T17:00', 30],
    ],
    closures: [],
    fullDays: [],
  },
  {
    id: 'r-c',
    label: 'La Table des Saules',
    service: 'soir',
    seats: 24,
    tableSize: 2,
    contacts: 64,
    j2: [12, 10, 14, 9, 13, 11, 8, 15, 12, 10, 6, null],
    h2: [17, 14, 20, 14, 20, 17, 12, 23, 18, 15, 13, null],
    pending: {},
    sends: [
      ['2026-10-21T10:00', 64, 3],
      ['2026-12-01T17:00', 64, 9],
    ],
    requests: [3, 9],
    offerConfirmed: [3, 9],
    objectiveFrom: 9,
    houseGapHours: 30 * 24,
    leadChanges: [],
    closures: [],
    fullDays: ['2026-12-24'],
  },
];
