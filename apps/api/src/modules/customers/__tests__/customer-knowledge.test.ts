import { describe, expect, it } from 'vitest';
import { describeCustomer, loadRecordingRate } from '../customer-knowledge';
import type { CustomerPresence } from '../presence';

const NOW = new Date('2026-12-28T12:00:00.000Z');
/** Un samedi soir, `weeks` semaines avant le 26 décembre 2026. */
const saturday = (weeks: number) =>
  new Date(Date.parse('2026-12-26T19:30:00Z') - weeks * 7 * 86_400_000);
const weeks = (...list: number[]) => list.map(saturday);

const client = (over: Partial<CustomerPresence>): CustomerPresence => ({
  certainVisits: [],
  estimatedVisits: [],
  unknownAnswers: [],
  noShows: [],
  upcoming: [],
  bookings: [],
  ...over,
});
const describeIn = (over: Partial<CustomerPresence>) =>
  describeCustomer(client(over), 'Europe/Paris', NOW);

describe('ce qu’on peut affirmer d’un client', () => {
  it('compte une présence une fois, garde l’inconnu à part, donne les habitudes prouvées', () => {
    const known = describeIn({
      certainVisits: weeks(1, 3, 5, 1),
      estimatedVisits: weeks(3),
      unknownAnswers: weeks(7),
      upcoming: [new Date('2027-01-09T19:30:00Z'), new Date('2027-01-02T19:30:00Z')],
      // Six couverts réservés : jamais six clients, seulement la taille du groupe.
      bookings: weeks(1, 3, 5, 7).map((at) => ({ at, partySize: 6 })),
    });
    expect(known).toMatchObject({
      provenVisits: 3,
      unknownBookings: 1,
      completeness: 'partial',
      lastProvenVisitAt: saturday(1),
      firstBookingAt: saturday(7),
      nextBookingAt: new Date('2027-01-02T19:30:00Z'),
      usualPartySize: { value: { size: 6, of: 4 } },
      usualWeekday: { value: { day: 6, visits: 3, of: 3 } },
      // Deux choix seulement : trois dîners ne suffisent pas à écarter le hasard.
      usualService: { value: null, why: 'not_enough_visits' },
      daysBetweenVisits: { value: null, why: 'not_enough_visits' },
    });
  });

  it('sans preuve, tout est indéterminé et rien ne devient une visite ou une absence', () => {
    const known = describeIn({ estimatedVisits: weeks(1, 2, 3, 4, 5) });
    expect(known).toMatchObject({
      provenVisits: 0,
      noShows: 0,
      completeness: 'none',
      lastProvenVisitAt: null,
      usualWeekday: { value: null, why: 'not_enough_visits' },
      daysBetweenVisits: { value: null, why: 'not_enough_visits' },
      lastSixMonths: { value: null },
      season: { value: null },
    });
  });

  it('ne mesure un écart qu’entre deux visites sans réservation inconnue entre elles', () => {
    const fortnightly = weeks(1, 3, 5, 7, 9);
    expect(describeIn({ certainVisits: fortnightly }).daysBetweenVisits).toEqual({
      value: { days: 14, gaps: 4 },
    });
    // Le trou de 8 semaines contient une réservation inconnue : il ne compte pas.
    expect(
      describeIn({ certainVisits: [...fortnightly, ...weeks(17)], estimatedVisits: weeks(13) })
        .daysBetweenVisits,
    ).toEqual({ value: { days: 14, gaps: 4 } });
    expect(
      describeIn({ certainVisits: weeks(2, 10, 18, 26), estimatedVisits: weeks(6, 14) })
        .daysBetweenVisits,
    ).toEqual({ value: null, why: 'too_many_unknown' });
  });

  it('refuse « un client du soir » si les réservations inconnues sont surtout au déjeuner', () => {
    const lunches = [2, 4, 6, 8].map((w) => new Date(saturday(w).getTime() - 7 * 3_600_000));
    const dinners = weeks(1, 3, 5, 7, 9, 11);
    expect(describeIn({ certainVisits: dinners }).usualService).toEqual({
      value: { service: 'soir', visits: 6, of: 6 },
    });
    expect(describeIn({ certainVisits: dinners, estimatedVisits: lunches }).usualService).toEqual({
      value: null,
      why: 'too_many_unknown',
    });
  });

  it('donne deux décomptes semestriels, sans verdict, sur un an entièrement renseigné', () => {
    const older = weeks(27, 55);
    const recent = weeks(1, 3, 5);
    expect(describeIn({ certainVisits: [...older, ...recent] }).lastSixMonths).toEqual({
      value: { recent: 3, previous: 1 },
    });
    expect(describeIn({ certainVisits: recent }).lastSixMonths).toEqual({
      value: null,
      why: 'history_too_short',
    });
    expect(
      describeIn({ certainVisits: [...older, ...recent], estimatedVisits: weeks(30) })
        .lastSixMonths,
    ).toEqual({ value: null, why: 'too_many_unknown' });
  });

  it('une saison demande beaucoup de visites et deux années distinctes', () => {
    const july = (year: number, days: number[]) =>
      days.map((day) => new Date(Date.UTC(year, 6, day, 18)));
    const ten = [1, 4, 8, 11, 15];
    expect(describeIn({ certainVisits: [...july(2025, ten), ...july(2026, ten)] }).season).toEqual({
      value: { season: 'ete', visits: 10, of: 10 },
    });
    expect(describeIn({ certainVisits: july(2025, [...ten, 18, 20, 22, 24, 27]) }).season).toEqual({
      value: null,
      why: 'no_pattern',
    });
  });

  it('mesure ce que l’établissement note réellement', async () => {
    const row = (state: string) => ({
      state,
      status: 'CONFIRMED',
      startsAt: saturday(1),
      reservedAt: saturday(1),
      auditLog: [],
    });
    const reader = (rows: unknown[]) => ({ reservation: { findMany: async () => rows } }) as never;
    const rows = ['SEATED', 'NO_SHOW', 'CONFIRMED', 'CONFIRMED', 'CANCELLED'].map(row);
    expect(await loadRecordingRate('r1', saturday(10), NOW, reader(rows))).toBe(0.5);
    expect(await loadRecordingRate('r1', saturday(10), NOW, reader([]))).toBeNull();
  });
});
