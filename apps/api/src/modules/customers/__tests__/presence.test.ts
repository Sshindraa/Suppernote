import { describe, expect, it } from 'vitest';
import { computeCustomerLifecycle, summarizeLifecycleReservations } from '../customer-lifecycle';
import { loadCustomerPresence, presenceOf, type PresenceRow } from '../presence';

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

/** « Avant » : trois réservations jamais renseignées faisaient un habitué. */
describe('habitué : trois présences prouvées en 90 jours', () => {
  const read = (rows: PresenceRow[]) => {
    const stats = summarizeLifecycleReservations(rows, NOW);
    const { status } = computeCustomerLifecycle(stats.visitDates, NOW, stats.provenDates);
    return `${stats.countedDates.length} ${status}`;
  };
  const left = (days: number) => booked(days, 'HONORED');

  it.each([
    ['trois réservations jamais renseignées', [booked(60), booked(30), booked(7)], '3 books_often'],
    ['trois départs enregistrés', [left(60), left(30), left(7)], '3 regular'],
    [
      'deux départs et un « Venu »',
      [left(60), left(30), booked(7, 'CONFIRMED', 'came')],
      '3 regular',
    ],
    [
      '« déjà en sans résa » compte une fois',
      [left(60), left(30), booked(7, 'CONFIRMED', 'counted_walk_in')],
      '3 regular',
    ],
    [
      'deux départs et un « Je ne sais pas »',
      [left(60), left(30), booked(7, 'CONFIRMED', 'unknown')],
      '2 books_often',
    ],
    [
      'un seul « Je ne sais pas » ancien : pas un nouveau client',
      [booked(200, 'CONFIRMED', 'unknown')],
      '0 dormant',
    ],
    [
      'venu il y a 200 jours, réservation récente sans réponse',
      [left(200), booked(30, 'CONFIRMED', 'unknown')],
      '1 active',
    ],
  ])('%s', (_name, rows, expected) => {
    expect(read(rows)).toBe(expected);
  });

  it('ne dit « visite » que pour une venue prouvée', () => {
    const stats = summarizeLifecycleReservations([booked(200, 'CONFIRMED', 'unknown')], NOW);
    expect(computeCustomerLifecycle(stats.visitDates, NOW, stats.provenDates).reason).toBe(
      'Dernière réservation il y a 6 mois',
    );
  });
});

describe('contrat de lecture', () => {
  it('trie selon l’heure effective, même après un déplacement', async () => {
    const row = (id: string, reservedAt: Date, startsAt: Date) => ({
      id,
      customerId: 'c1',
      state: 'HONORED',
      status: 'CONFIRMED',
      reservedAt,
      startsAt,
    });
    const reader = {
      reservation: {
        findMany: async () => [
          row('deplacee', daysAgo(30), daysAgo(2)),
          row('fixe', daysAgo(10), daysAgo(10)),
        ],
      },
    };
    const found = await loadCustomerPresence('r1', ['c1'], NOW, reader as never);
    expect(found.get('c1')!.certainVisits).toEqual([daysAgo(10), daysAgo(2)]);
  });
});

describe('grands volumes', () => {
  it('lit les clients par lots : la base refuse au-delà de 32 767 réservations à la fois', async () => {
    const chunks: number[] = [];
    const reader = {
      reservation: {
        findMany: async (args: { where: { customerId: { in: string[] } } }) => {
          chunks.push(args.where.customerId.in.length);
          return [];
        },
      },
    };
    const ids = Array.from({ length: 1_200 }, (_, i) => `c${i}`);
    const found = await loadCustomerPresence('r1', ids, new Date(), reader as never);
    expect(chunks).toEqual([500, 500, 200]);
    expect(found.size).toBe(1_200);
  });
});
