import { describe, expect, it } from 'vitest';
import { computeCustomerLifecycle, summarizeLifecycleReservations } from '../customer-lifecycle';
import { isCertainPresence, presenceOf, type PresenceRow } from '../presence';

const NOW = new Date('2026-12-28T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const booked = (days: number, state = 'CONFIRMED', answer?: string): PresenceRow => {
  const startsAt = daysAgo(days);
  return {
    state,
    status: state === 'NO_SHOW' ? 'NO_SHOW' : 'CONFIRMED',
    startsAt,
    reservedAt: startsAt,
    auditLog: answer ? [{ metadata: { answer, startsAt: startsAt.toISOString() } }] : [],
  };
};

describe('règle de présence', () => {
  it('distingue chaque situation', () => {
    const cases = [
      booked(1, 'HONORED'),
      booked(1, 'SEATED'),
      booked(1, 'CONFIRMED', 'came'),
      booked(1, 'CONFIRMED', 'counted_walk_in'),
      booked(1),
      booked(1, 'CONFIRMED', 'unknown'),
      booked(1, 'NO_SHOW'),
      booked(1, 'CANCELLED'),
      booked(-1),
    ];
    expect(cases.map((row) => presenceOf(row, NOW))).toEqual([
      'recorded',
      'recorded',
      'attested',
      'walk_in_counted',
      'unrecorded',
      'unknown',
      'no_show',
      'cancelled',
      'upcoming',
    ]);
  });

  it('une réponse donnée avant un déplacement ne vaut plus', () => {
    const row = booked(1, 'CONFIRMED', 'came');
    expect(presenceOf({ ...row, startsAt: daysAgo(2) }, NOW)).toBe('unrecorded');
  });
});

/**
 * Écart mesuré sur des clients fictifs : ce que la fiche dit aujourd'hui (estimation comprise) et
 * ce que la seule présence prouvée permettrait de dire. La règle stricte n'est pas appliquée.
 */
describe('écart entre visites estimées et visites certaines', () => {
  const read = (rows: PresenceRow[]) => {
    const today = summarizeLifecycleReservations(rows, NOW).visitDates;
    const certain = rows
      .filter((row) => isCertainPresence(presenceOf(row, NOW)))
      .map((row) => row.startsAt!);
    const view = (dates: Date[]) =>
      `${dates.length} ${computeCustomerLifecycle(dates, NOW).status}`;
    return [view(today), view(certain)];
  };

  it.each([
    [
      'trois réservations jamais renseignées',
      [booked(60), booked(30), booked(7)],
      '3 regular',
      '0 new',
    ],
    [
      'trois départs enregistrés',
      [booked(60, 'HONORED'), booked(30, 'HONORED'), booked(7, 'HONORED')],
      '3 regular',
      '3 regular',
    ],
    [
      'deux départs et un « Je ne sais pas »',
      [booked(60, 'HONORED'), booked(30, 'HONORED'), booked(7, 'CONFIRMED', 'unknown')],
      '2 active',
      '2 active',
    ],
    [
      'venu il y a 200 jours, réservation non renseignée le mois dernier',
      [booked(200, 'HONORED'), booked(30)],
      '2 active',
      '1 dormant',
    ],
    [
      'un « Venu » attesté et une absence',
      [booked(20, 'CONFIRMED', 'came'), booked(5, 'NO_SHOW')],
      '1 new',
      '1 new',
    ],
  ])('%s', (_name, rows, today, certain) => {
    expect(read(rows)).toEqual([today, certain]);
  });
});
