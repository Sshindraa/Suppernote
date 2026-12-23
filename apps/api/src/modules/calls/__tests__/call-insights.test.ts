import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../shared/db/client';
import {
  buildCallWhere,
  effectiveResultKey,
  getCallDetail,
  getCallHistory,
  getCallPerformance,
  getCallRequests,
  phoneSearchVariants,
  summarizeCalls,
} from '../call-insights';
import {
  FIXTURE_PHONES,
  makeCustomerRow,
  makeDetailCall,
  makeHistoryRow,
  makePeriodCallRow,
  makePeriodReservation,
  makeRequestRow,
} from './fixtures';

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurant: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    call: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
    message: { count: vi.fn(), findMany: vi.fn() },
    customer: { findMany: vi.fn(), findUnique: vi.fn() },
    reservation: { findMany: vi.fn() },
  },
}));

vi.mock('../../voice/call-recording.service', () => ({
  isTestCallRecordingEnabled: vi.fn(() => false),
}));

interface MockLike {
  mockImplementation: (impl: (...args: unknown[]) => unknown) => void;
  mockResolvedValue: (value: unknown) => void;
  mockResolvedValueOnce: (value: unknown) => void;
  mock: { calls: unknown[][] };
}

function mockOf(fn: unknown): MockLike {
  return fn as MockLike;
}

describe('call-insights — calculs métier purs', () => {
  it('exclut annulations, no-shows et montants absents des indicateurs confirmés', () => {
    const rows = [
      makePeriodCallRow({ reservation: makePeriodReservation({ estimatedRevenue: 100 }) }),
      makePeriodCallRow({
        reservation: makePeriodReservation({
          id: 'r2',
          status: 'CANCELLED',
          partySize: 6,
          estimatedRevenue: 200,
        }),
      }),
      makePeriodCallRow({
        reservation: makePeriodReservation({
          id: 'r3',
          status: 'NO_SHOW',
          partySize: 2,
          estimatedRevenue: 80,
        }),
      }),
      makePeriodCallRow({
        reservation: makePeriodReservation({
          id: 'r4',
          partySize: 3,
          estimatedRevenue: null,
        }),
      }),
      makePeriodCallRow({ reservation: null, outcome: 'INFO', intent: 'HOURS' }),
    ];

    const summary = summarizeCalls(rows as never);
    expect(summary).toEqual({
      callsReceived: 5,
      linkedReservations: 4,
      confirmedReservations: 2,
      confirmedCovers: 7,
      cancelledReservations: 1,
      estimatedRevenue: 100,
      estimatedRevenuePartial: true,
      missingEstimateCount: 1,
      conversionRate: 0.8,
      conversionRateAfterCancellation: 0.4,
    });
  });

  it('distingue aucun montant confirmé, montants tous absents et dénominateur nul', () => {
    const noConfirmed = summarizeCalls([
      makePeriodCallRow({
        reservation: makePeriodReservation({ status: 'CANCELLED' }),
      }),
    ] as never);
    expect(noConfirmed.confirmedReservations).toBe(0);
    expect(noConfirmed.confirmedCovers).toBe(0);
    expect(noConfirmed.cancelledReservations).toBe(1);
    expect(noConfirmed.estimatedRevenue).toBeNull();
    expect(noConfirmed.estimatedRevenuePartial).toBe(false);
    expect(noConfirmed.conversionRate).toBe(1);
    expect(noConfirmed.conversionRateAfterCancellation).toBe(0);

    const allMissing = summarizeCalls([
      makePeriodCallRow({
        reservation: makePeriodReservation({ estimatedRevenue: null }),
      }),
    ] as never);
    expect(allMissing.estimatedRevenue).toBeNull();
    expect(allMissing.estimatedRevenuePartial).toBe(true);
    expect(allMissing.missingEstimateCount).toBe(1);

    const empty = summarizeCalls([]);
    expect(empty.callsReceived).toBe(0);
    expect(empty.conversionRate).toBeNull();
    expect(empty.estimatedRevenue).toBeNull();
    expect(empty.estimatedRevenuePartial).toBe(false);
  });

  it('dérive le résultat effectif sans prendre outcome RESERVED pour une réservation réelle', () => {
    expect(effectiveResultKey({ outcome: 'RESERVED', reservation: makePeriodReservation() })).toBe(
      'RESERVED',
    );
    expect(effectiveResultKey({ outcome: 'RESERVED', reservation: null })).toBe('unknown');
    expect(effectiveResultKey({ outcome: null, reservation: null })).toBe('unknown');
    expect(effectiveResultKey({ outcome: 'MESSAGE', reservation: null })).toBe('MESSAGE');
    expect(effectiveResultKey({ outcome: 'INFO', reservation: makePeriodReservation() })).toBe(
      'RESERVED',
    );
  });

  it('ignore une réservation de test liée : ni conversion, ni couverts, ni résultat RESERVED', () => {
    const rows = [
      makePeriodCallRow({
        outcome: 'RESERVED',
        reservation: makePeriodReservation({ isTest: true, partySize: 8, estimatedRevenue: 400 }),
      }),
      makePeriodCallRow({
        outcome: 'INFO',
        intent: 'HOURS',
        reservation: makePeriodReservation({ id: 'r-real', partySize: 2, estimatedRevenue: 80 }),
      }),
    ];

    const summary = summarizeCalls(rows as never);
    expect(summary).toMatchObject({
      callsReceived: 2,
      linkedReservations: 1,
      confirmedReservations: 1,
      confirmedCovers: 2,
      cancelledReservations: 0,
      estimatedRevenue: 80,
      conversionRate: 0.5,
      conversionRateAfterCancellation: 0.5,
    });
    expect(
      effectiveResultKey({
        outcome: 'RESERVED',
        reservation: { isTest: true },
      }),
    ).toBe('unknown');
  });

  it('normalise les recherches téléphoniques partielles et internationales', () => {
    expect(phoneSearchVariants('06 39 98 10 07')).toEqual(
      expect.arrayContaining(['0639981007', '639981007', '33639981007']),
    );
    expect(phoneSearchVariants('+33 6 39 98 10 07')).toEqual(
      expect.arrayContaining(['33639981007', '0639981007']),
    );
    expect(phoneSearchVariants('0033 6 39 98 10 07')).toEqual(
      expect.arrayContaining(['33639981007', '0639981007']),
    );
    expect(phoneSearchVariants('1007')).toEqual(['1007']);
    expect(phoneSearchVariants('6')).toEqual([]);
    expect(phoneSearchVariants('Camille')).toEqual([]);
  });
});

describe('buildCallWhere', () => {
  const period = {
    from: new Date('2026-12-19T23:00:00.000Z'),
    to: new Date('2026-12-20T23:00:00.000Z'),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockOf(db.customer.findMany).mockResolvedValue([]);
  });

  it('combine période, motif, résultat effectif et filtres secondaires', async () => {
    const where = (await buildCallWhere(
      'rest-1',
      period,
      {
        motif: 'CANCEL',
        resultat: 'unknown',
        reservation: true,
        message: true,
        transcription: true,
        enregistrement: true,
      },
      undefined,
    )) as { AND: Array<Record<string, unknown>> };

    expect(where.AND).toContainEqual({ restaurantId: 'rest-1' });
    expect(where.AND).toContainEqual({
      createdAt: { gte: period.from, lt: period.to },
    });
    expect(where.AND).toContainEqual({ intent: 'CANCEL' });
    expect(where.AND).toContainEqual({
      OR: [
        { outcome: null },
        { outcome: 'RESERVED', reservation: { is: null } },
        { reservation: { is: { isTest: true } } },
      ],
    });
    expect(where.AND).toContainEqual({ reservation: { is: { isTest: false } } });
    expect(where.AND).toContainEqual({ messages: { some: { status: 'PENDING' } } });
    expect(where.AND).toContainEqual({
      AND: [{ transcript: { not: null } }, { transcript: { not: '' } }],
    });
    expect(where.AND).toContainEqual({
      AND: [
        { recordingStatus: 'AVAILABLE' },
        { OR: [{ recordingExpiresAt: null }, { recordingExpiresAt: { gt: expect.any(Date) } }] },
      ],
    });
  });

  it('mappe les résultats connus sur une réservation liée absente', async () => {
    const where = (await buildCallWhere('rest-1', period, { resultat: 'MESSAGE' }, undefined)) as {
      AND: Array<Record<string, unknown>>;
    };
    expect(where.AND).toContainEqual({
      outcome: 'MESSAGE',
      reservation: { is: null },
    });
    const reserved = (await buildCallWhere(
      'rest-1',
      period,
      { resultat: 'RESERVED' },
      undefined,
    )) as { AND: Array<Record<string, unknown>> };
    expect(reserved.AND).toContainEqual({ reservation: { is: { isTest: false } } });
  });

  it('cherche un nom de client par ses téléphones normalisés', async () => {
    mockOf(db.customer.findMany).mockResolvedValue([
      { phone: FIXTURE_PHONES.unique },
      { phone: '0612345678' },
    ] as never);

    const where = (await buildCallWhere('rest-1', period, {}, 'Camille')) as {
      AND: Array<Record<string, unknown>>;
    };
    const searchClause = where.AND.find((clause) => Array.isArray(clause.OR));
    const or = (searchClause as { OR: Array<Record<string, unknown>> }).OR;
    const exactForms = or.find(
      (clause) =>
        clause.callerPhone &&
        typeof clause.callerPhone === 'object' &&
        'in' in (clause.callerPhone as Record<string, unknown>),
    ) as { callerPhone: { in: string[] } } | undefined;
    expect(exactForms?.callerPhone.in).toEqual(
      expect.arrayContaining([FIXTURE_PHONES.unique, '+33612345678', '0612345678']),
    );
    expect(or).toContainEqual({ callerPhone: { contains: '33199000001' } });
    expect(or).toContainEqual({ callerPhone: { contains: '33612345678' } });
    expect(mockOf(db.customer.findMany).mock.calls[0][0]).toMatchObject({
      where: {
        restaurantId: 'rest-1',
        archivedAt: null,
        mergedIntoId: null,
        name: { contains: 'Camille', mode: 'insensitive' },
      },
    });
  });

  it('cherche un téléphone partiel directement dans callerPhone', async () => {
    const where = (await buildCallWhere('rest-1', period, {}, '06 39 98')) as {
      AND: Array<Record<string, unknown>>;
    };
    const or = (
      where.AND.find((clause) => Array.isArray(clause.OR)) as {
        OR: Array<{ callerPhone: { contains: string } }>;
      }
    ).OR;
    expect(or.some((clause) => clause.callerPhone.contains === '3363998')).toBe(true);
    expect(db.customer.findMany).not.toHaveBeenCalled();
  });

  it('ne renvoie aucun appel quand un nom ne correspond à aucune fiche', async () => {
    const where = (await buildCallWhere('rest-1', period, {}, 'Inconnu Total')) as {
      AND: Array<Record<string, unknown>>;
    };
    expect(where.AND).toContainEqual({ id: { in: [] } });
  });
});

describe('getCallHistory', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockOf(db.restaurant.findUnique).mockResolvedValue({ timezone: 'Europe/Paris' } as never);
    mockOf(db.customer.findMany).mockResolvedValue([
      makeCustomerRow(),
      makeCustomerRow({
        id: 'customer-2a',
        name: 'Doublon A',
        phone: FIXTURE_PHONES.ambiguous,
        isVip: false,
      }),
      makeCustomerRow({
        id: 'customer-2b',
        name: 'Doublon B',
        phone: FIXTURE_PHONES.ambiguous,
        isVip: false,
      }),
    ] as never);
  });

  it('pagine côté serveur, trie de façon stable et calcule les indicateurs sur toute la période', async () => {
    const row1 = makeHistoryRow({
      transcript: 'Paroles fictives du client.',
      recordingStatus: 'AVAILABLE',
      recordingExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });
    const row2 = makeHistoryRow({
      id: 'call-2',
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
      callerPhone: FIXTURE_PHONES.ambiguous,
      intent: 'OTHER',
      outcome: 'MESSAGE',
      reservation: null,
      messages: [
        { id: 'm2', status: 'DONE', createdAt: new Date('2026-12-20T10:01:00.000Z') },
        { id: 'm1', status: 'PENDING', createdAt: new Date('2026-12-20T10:02:00.000Z') },
      ],
    });
    const row3 = makeHistoryRow({
      id: 'call-3',
      createdAt: new Date('2026-12-20T09:00:00.000Z'),
      callerPhone: FIXTURE_PHONES.unknown,
      outcome: 'RESERVED',
      reservation: null,
    });

    mockOf(db.call.count).mockImplementation((input) => {
      const args = input as { where?: { AND?: unknown[] } };
      return Promise.resolve(args.where && Array.isArray(args.where.AND) ? 3 : 12);
    });
    mockOf(db.call.findMany).mockImplementation((input) => {
      const args = input as {
        select?: { id?: boolean };
        skip?: number;
      };
      if (args.select && Object.hasOwn(args.select, 'id')) {
        return Promise.resolve(args.skip === 2 ? [row3] : [row1, row2]);
      }
      return Promise.resolve([
        makePeriodCallRow({ reservation: makePeriodReservation() }),
        makePeriodCallRow({ reservation: null, outcome: 'MESSAGE' }),
        makePeriodCallRow({ reservation: null, outcome: 'RESERVED' }),
      ]);
    });

    const query = {
      periodInput: { periode: 'custom' as const, du: '2026-12-20', au: '2026-12-20' },
      page: 1,
      limit: 2,
      filters: { motif: 'RESERVATION' as const },
    };
    const page1 = await getCallHistory('rest-1', query);

    expect(page1.total).toBe(3);
    expect(page1.totalPages).toBe(2);
    expect(page1.data).toHaveLength(2);
    expect(page1.summary.callsReceived).toBe(3);
    expect(page1.summary.confirmedCovers).toBe(4);
    expect(page1.meta.allTimeCalls).toBe(12);
    expect(page1.meta.recordingFilterAvailable).toBe(false);

    expect(page1.data[0]).toMatchObject({
      id: 'call-1',
      resultKey: 'RESERVED',
      hasTranscript: true,
      recordingPlayable: true,
      client: { id: 'customer-1', name: 'Client Fictif', isVip: true },
      clientAmbiguous: false,
      message: { count: 0, hasMessage: false, pending: false, status: null },
    });
    expect(page1.data[0]).not.toHaveProperty('transcript');
    expect(page1.data[1]).toMatchObject({
      id: 'call-2',
      resultKey: 'MESSAGE',
      client: null,
      clientAmbiguous: true,
      recordingPlayable: false,
      message: { count: 2, hasMessage: true, pending: true, status: 'PENDING' },
    });

    const historyArgs = mockOf(db.call.findMany)
      .mock.calls.map(
        (call) =>
          call[0] as {
            select?: { id?: boolean };
            orderBy?: unknown;
            skip?: number;
            take?: number;
            where?: unknown;
          },
      )
      .find((args) => args.select && Object.hasOwn(args.select, 'id'));
    expect(historyArgs).toMatchObject({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 0,
      take: 2,
    });
    expect(historyArgs?.where).toEqual({
      restaurantId: 'rest-1',
      AND: expect.arrayContaining([
        { restaurantId: 'rest-1' },
        { createdAt: { gte: expect.any(Date), lt: expect.any(Date) } },
        { intent: 'RESERVATION' },
      ]),
    });

    const page2 = await getCallHistory('rest-1', { ...query, page: 2 });
    expect(page2.data).toHaveLength(1);
    expect(page2.data[0]).toMatchObject({ id: 'call-3', resultKey: 'unknown', client: null });
    expect(page2.data[0].clientAmbiguous).toBe(false);
    expect(page2.summary.callsReceived).toBe(3);
    const page2Args = mockOf(db.call.findMany)
      .mock.calls.map(
        (call) => call[0] as { select?: { id?: boolean }; skip?: number; take?: number },
      )
      .filter((args) => args.select && Object.hasOwn(args.select, 'id'))
      .at(-1);
    expect(page2Args).toMatchObject({ skip: 2, take: 2 });
  });

  it('renvoie un historique vide avec un dénominateur nul sans NaN', async () => {
    mockOf(db.call.count).mockResolvedValue(0);
    mockOf(db.call.findMany).mockImplementation((input) => {
      const args = input as { select?: { id?: boolean } };
      return Promise.resolve(args.select && Object.hasOwn(args.select, 'id') ? [] : []);
    });

    const result = await getCallHistory('rest-1', {
      periodInput: { periode: 'all' },
      page: 1,
      limit: 25,
      filters: {},
    });
    expect(result.data).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.totalPages).toBe(0);
    expect(result.summary.callsReceived).toBe(0);
    expect(result.summary.conversionRate).toBeNull();
    expect(result.summary.estimatedRevenue).toBeNull();
    expect(result.meta.allTimeCalls).toBe(0);
  });
});

describe('getCallPerformance', () => {
  const now = new Date('2026-12-20T10:30:00.000Z');
  const currentRows = [
    makePeriodCallRow({
      createdAt: new Date('2026-12-20T09:00:00.000Z'),
      durationSec: 120,
      intent: 'RESERVATION',
      outcome: 'RESERVED',
      reservation: makePeriodReservation({ estimatedRevenue: 145.5 }),
    }),
    makePeriodCallRow({
      createdAt: new Date('2026-12-20T08:00:00.000Z'),
      durationSec: 60,
      intent: 'HOURS',
      outcome: 'INFO',
      reservation: null,
    }),
    makePeriodCallRow({
      createdAt: new Date('2026-12-20T05:00:00.000Z'),
      durationSec: 30,
      intent: 'OTHER',
      outcome: 'HANDOFF',
      reservation: null,
    }),
    makePeriodCallRow({
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
      durationSec: 45,
      intent: 'OTHER',
      outcome: 'MESSAGE',
      reservation: null,
    }),
  ];

  beforeEach(() => {
    vi.resetAllMocks();
    mockOf(db.restaurant.findUnique).mockResolvedValue({
      timezone: 'Europe/Paris',
      openingHours: { sun: { open: '09:00', close: '23:00' } },
    } as never);
    mockOf(db.call.count).mockResolvedValue(942);
    mockOf(db.message.count).mockResolvedValue(2);
  });

  it('compare à durée écoulée égale, marque le point en cours et agrège séries, heatmap et activité', async () => {
    const currentPeriodFrom = new Date('2026-12-19T23:00:00.000Z');
    const previousFrom = new Date('2026-12-18T23:00:00.000Z');
    const previousRows = [
      makePeriodCallRow({
        createdAt: new Date('2026-12-19T08:00:00.000Z'),
        durationSec: 100,
        reservation: makePeriodReservation({ partySize: 2, estimatedRevenue: 80 }),
      }),
      makePeriodCallRow({
        createdAt: new Date('2026-12-19T09:00:00.000Z'),
        durationSec: 80,
        reservation: null,
        outcome: 'INFO',
      }),
    ];
    mockOf(db.call.findMany).mockImplementation((input) => {
      const args = input as { where?: { createdAt?: { gte?: Date; lt?: Date } } };
      const gte = args.where?.createdAt?.gte?.getTime();
      if (gte === currentPeriodFrom.getTime()) return Promise.resolve(currentRows);
      if (gte === previousFrom.getTime()) return Promise.resolve(previousRows);
      return Promise.resolve([]);
    });

    const result = await getCallPerformance('rest-1', { periode: 'today' }, now);

    expect(result.summary.callsReceived).toBe(4);
    expect(result.summary.conversionRate).toBe(0.25);
    expect(result.summary.estimatedRevenue).toBe(145.5);
    expect(result.comparison.available).toBe(true);
    expect(result.comparison.partialPeriod).toBe(true);
    expect(result.comparison.callsPct).toBeCloseTo(100);
    expect(result.comparison.linkedReservationsPct).toBeCloseTo(0);
    expect(result.comparison.conversionRatePts).toBeCloseTo(-25);
    expect(result.comparison.estimatedRevenuePct).toBeCloseTo(81.875);
    expect(result.previousSummary?.callsReceived).toBe(2);

    const previousCall = mockOf(db.call.findMany)
      .mock.calls.map((call) => call[0] as { where?: { createdAt?: { gte?: Date; lt?: Date } } })
      .find((args) => args.where?.createdAt?.gte?.getTime() === previousFrom.getTime());
    expect(previousCall?.where?.createdAt?.lt?.toISOString()).toBe('2026-12-19T10:30:00.000Z');

    expect(result.series.granularity).toBe('hour');
    expect(result.series.points.length).toBe(12);
    expect(result.series.points.at(-1)?.partial).toBe(true);
    expect(result.series.points[0]?.partial).toBe(false);
    expect(result.series.points.reduce((sum, point) => sum + point.calls, 0)).toBe(4);
    expect(result.series.points.reduce((sum, point) => sum + point.reservations, 0)).toBe(1);

    expect(result.byIntent.find((row) => row.key === 'OTHER')?.count).toBe(2);
    expect(result.byResult.find((row) => row.key === 'RESERVED')?.count).toBe(1);
    expect(result.byResult.find((row) => row.key === 'MESSAGE')?.count).toBe(1);
    expect(result.heatmap.cells.reduce((sum, count) => sum + count, 0)).toBe(4);
    expect(result.heatmap.max).toBe(1);
    expect(result.activity).toEqual({
      totalDurationSec: 255,
      averageDurationSec: 64,
      transferredCalls: 1,
      messagesLeft: 2,
      afterHoursCalls: 1,
    });
  });

  it('ne produit aucune variation si la période précédente est vide ou le dénominateur nul', async () => {
    const currentPeriodFrom = new Date('2026-12-19T23:00:00.000Z');
    mockOf(db.call.findMany).mockImplementation((input) => {
      const args = input as { where?: { createdAt?: { gte?: Date } } };
      return Promise.resolve(
        args.where?.createdAt?.gte?.getTime() === currentPeriodFrom.getTime() ? currentRows : [],
      );
    });

    const emptyPrevious = await getCallPerformance('rest-1', { periode: 'today' }, now);
    expect(emptyPrevious.comparison.available).toBe(false);
    expect(emptyPrevious.comparison.callsPct).toBeNull();
    expect(emptyPrevious.comparison.linkedReservationsPct).toBeNull();
    expect(emptyPrevious.comparison.conversionRatePts).toBeNull();
    expect(emptyPrevious.comparison.estimatedRevenuePct).toBeNull();

    mockOf(db.call.findMany).mockImplementation((input) => {
      const args = input as { where?: { createdAt?: { gte?: Date } } };
      const gte = args.where?.createdAt?.gte?.getTime();
      return Promise.resolve(
        gte === currentPeriodFrom.getTime()
          ? []
          : [
              makePeriodCallRow({
                createdAt: new Date('2026-12-19T08:00:00.000Z'),
                reservation: makePeriodReservation(),
              }),
            ],
      );
    });
    const zeroDenominator = await getCallPerformance('rest-1', { periode: 'today' }, now);
    expect(zeroDenominator.summary.callsReceived).toBe(0);
    expect(zeroDenominator.summary.conversionRate).toBeNull();
    expect(zeroDenominator.comparison.callsPct).toBeCloseTo(-100);
    expect(zeroDenominator.comparison.conversionRatePts).toBeNull();
  });

  it('annule la variation de CA lorsque l’estimation courante ou précédente est partielle', async () => {
    const currentPeriodFrom = new Date('2026-12-19T23:00:00.000Z');
    const previousFrom = new Date('2026-12-18T23:00:00.000Z');
    mockOf(db.call.findMany).mockImplementation((input) => {
      const args = input as { where?: { createdAt?: { gte?: Date } } };
      const gte = args.where?.createdAt?.gte?.getTime();
      if (gte === currentPeriodFrom.getTime()) {
        return Promise.resolve([
          makePeriodCallRow({
            createdAt: new Date('2026-12-20T09:00:00.000Z'),
            reservation: makePeriodReservation({ estimatedRevenue: 100 }),
          }),
          makePeriodCallRow({
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
            reservation: makePeriodReservation({
              id: 'r2',
              partySize: 2,
              estimatedRevenue: null,
            }),
          }),
        ]);
      }
      if (gte === previousFrom.getTime()) {
        return Promise.resolve([
          makePeriodCallRow({
            createdAt: new Date('2026-12-19T08:00:00.000Z'),
            reservation: makePeriodReservation({ estimatedRevenue: 90 }),
          }),
        ]);
      }
      return Promise.resolve([]);
    });

    const result = await getCallPerformance('rest-1', { periode: 'today' }, now);
    expect(result.summary.estimatedRevenuePartial).toBe(true);
    expect(result.comparison.available).toBe(true);
    expect(result.comparison.estimatedRevenuePct).toBeNull();
  });

  it('renvoie un état vide sans dégrader les séries et sans appel hors horaires si les horaires manquent', async () => {
    mockOf(db.restaurant.findUnique).mockResolvedValue({
      timezone: 'Europe/Paris',
      openingHours: null,
    } as never);
    mockOf(db.call.count).mockResolvedValue(0);
    mockOf(db.call.findMany).mockResolvedValue([]);
    mockOf(db.message.count).mockResolvedValue(0);

    const result = await getCallPerformance('rest-1', { periode: 'all' }, now);
    expect(result.summary.callsReceived).toBe(0);
    expect(result.series.points.every((point) => point.calls === 0)).toBe(true);
    expect(result.heatmap.totalCalls).toBe(0);
    expect(result.activity.afterHoursCalls).toBeNull();
    expect(result.activity.messagesLeft).toBe(0);
    expect(result.meta.allTimeCalls).toBe(0);
  });
});

describe('getCallRequests', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockOf(db.restaurant.findUnique).mockResolvedValue({ timezone: 'Europe/Paris' } as never);
    mockOf(db.customer.findMany).mockResolvedValue([
      makeCustomerRow(),
      makeCustomerRow({
        id: 'customer-2a',
        phone: FIXTURE_PHONES.ambiguous,
        isVip: false,
      }),
      makeCustomerRow({
        id: 'customer-2b',
        phone: FIXTURE_PHONES.ambiguous,
        isVip: false,
      }),
    ] as never);
    mockOf(db.message.count).mockImplementation((input) => {
      const args = input as { where?: { status?: string } };
      return Promise.resolve(args.where?.status === 'PENDING' ? 3 : 5);
    });
  });

  it('pagine les demandes et expose des totaux indépendants de la page', async () => {
    mockOf(db.message.findMany).mockResolvedValue([
      makeRequestRow(),
      makeRequestRow({
        id: 'message-2',
        customerName: 'Client Ambigu',
        customerPhone: FIXTURE_PHONES.ambiguous,
      }),
    ] as never);

    const result = await getCallRequests('rest-1', { statut: 'pending', page: 1, limit: 2 });
    expect(result.total).toBe(3);
    expect(result.totalPages).toBe(2);
    expect(result.pending).toBe(3);
    expect(result.done).toBe(5);
    expect(result.data).toHaveLength(2);
    expect(result.data[0]).toMatchObject({
      id: 'message-1',
      status: 'PENDING',
      callId: 'call-1',
      client: { id: 'customer-1' },
      clientAmbiguous: false,
    });
    expect(result.data[1]).toMatchObject({ id: 'message-2', client: null, clientAmbiguous: true });
    expect(mockOf(db.message.findMany).mock.calls[0][0]).toMatchObject({
      where: { restaurantId: 'rest-1', status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      skip: 0,
      take: 2,
    });

    await getCallRequests('rest-1', { statut: 'done', page: 2, limit: 2 });
    expect(mockOf(db.message.findMany).mock.calls[1][0]).toMatchObject({
      where: { restaurantId: 'rest-1', status: 'DONE' },
      skip: 2,
      take: 2,
    });
  });

  it('ne crée aucune demande humaine à partir des seuls outcomes MESSAGE', async () => {
    mockOf(db.message.count).mockResolvedValue(0);
    mockOf(db.message.findMany).mockResolvedValue([]);
    const result = await getCallRequests('rest-1', { statut: 'pending', page: 1, limit: 20 });
    expect(result.data).toEqual([]);
    expect(result.pending).toBe(0);
    expect(result.done).toBe(0);
    expect(result.total).toBe(0);
    expect(result.totalPages).toBe(0);
  });
});

describe('getCallDetail', () => {
  const now = new Date('2026-12-20T12:00:00.000Z');

  beforeEach(() => {
    vi.resetAllMocks();
    mockOf(db.restaurant.findUnique).mockResolvedValue({
      timezone: 'Europe/Paris',
      crmSensitiveNoteRoles: 'OWNER',
    } as never);
    mockOf(db.customer.findMany).mockResolvedValue([makeCustomerRow()] as never);
    mockOf(db.customer.findUnique).mockResolvedValue({
      phone: FIXTURE_PHONES.unique,
      isVip: true,
      notes: 'Note fictive sensible',
      specialOccasion: 'Anniversaire fictif',
    } as never);
    mockOf(db.reservation.findMany).mockResolvedValue([
      {
        state: 'HONORED',
        status: 'CONFIRMED',
        startsAt: new Date('2026-11-20T19:00:00.000Z'),
        reservedAt: new Date('2026-11-20T19:00:00.000Z'),
      },
      {
        state: 'HONORED',
        status: 'CONFIRMED',
        startsAt: new Date('2026-12-01T19:00:00.000Z'),
        reservedAt: new Date('2026-12-01T19:00:00.000Z'),
      },
    ] as never);
  });

  it('retourne le détail complet sans clé de stockage ni télémétrie technique', async () => {
    mockOf(db.call.findFirst).mockResolvedValue(makeDetailCall() as never);

    const detail = await getCallDetail('rest-1', 'call-1', { siteRole: 'OWNER', now });
    expect(detail).not.toBeNull();
    expect(detail?.call).toMatchObject({
      id: 'call-1',
      resultKey: 'RESERVED',
      recordingPlayable: true,
      transcript: 'Bonjour, je souhaite réserver une table pour quatre personnes demain soir.',
    });
    expect(detail?.call).not.toHaveProperty('recordingStorageKey');
    expect(detail?.reservation).toMatchObject({
      id: 'resa-1',
      status: 'CONFIRMED',
      partySize: 4,
      estimatedRevenue: 145.5,
      confirmedRevenue: 140,
      dateKey: '2026-12-21',
    });
    expect(detail?.client).toMatchObject({
      id: 'customer-1',
      isVip: true,
      notes: 'Note fictive sensible',
      visitSummary: { visits: 2, lastVisitAt: '2026-12-01T19:00:00.000Z' },
    });
    expect(mockOf(db.call.findFirst).mock.calls[0][0]).toMatchObject({
      where: { id: 'call-1', restaurantId: 'rest-1' },
    });
  });

  it('masque les notes sensibles aux rôles qui ne peuvent pas les lire', async () => {
    mockOf(db.call.findFirst).mockResolvedValue(makeDetailCall() as never);
    const detail = await getCallDetail('rest-1', 'call-1', { siteRole: 'READ_ONLY', now });
    expect(detail?.client?.notes).toBeNull();
    expect(detail?.client?.specialOccasion).toBeNull();
  });

  it('retourne null si l’appel n’appartient pas au restaurant', async () => {
    mockOf(db.call.findFirst).mockResolvedValue(null as never);
    const detail = await getCallDetail('rest-1', 'call-other', { now });
    expect(detail).toBeNull();
  });

  it('signale une identité ambiguë sans choisir de fiche arbitrairement', async () => {
    mockOf(db.call.findFirst).mockResolvedValue(
      makeDetailCall({ callerPhone: FIXTURE_PHONES.ambiguous }) as never,
    );
    mockOf(db.customer.findMany).mockResolvedValue([
      makeCustomerRow({ id: 'a', phone: FIXTURE_PHONES.ambiguous, name: 'Fiche A' }),
      makeCustomerRow({ id: 'b', phone: FIXTURE_PHONES.ambiguous, name: 'Fiche B' }),
    ] as never);

    const detail = await getCallDetail('rest-1', 'call-1', { now });
    expect(detail?.client).toBeNull();
    expect(detail?.clientAmbiguous).toBe(true);
  });

  it('marque un enregistrement expiré comme non écoutable', async () => {
    mockOf(db.call.findFirst).mockResolvedValue(
      makeDetailCall({
        recordingStatus: 'AVAILABLE',
        recordingExpiresAt: new Date('2026-12-19T12:00:00.000Z'),
      }) as never,
    );
    const detail = await getCallDetail('rest-1', 'call-1', { now });
    expect(detail?.call.recordingPlayable).toBe(false);
  });

  it('calcule les voisins dans le contexte filtré sans franchir la période', async () => {
    mockOf(db.call.findFirst).mockImplementation((input) => {
      const args = input as {
        where?: { id?: string; AND?: unknown[] };
        orderBy?: Array<{ createdAt?: string }>;
      };
      if (args.where?.id === 'call-1' && !args.where.AND) {
        return Promise.resolve(makeDetailCall() as never);
      }
      if (args.where?.AND && args.orderBy?.[0]?.createdAt === 'asc')
        return Promise.resolve({ id: 'prev' });
      if (args.where?.AND && args.orderBy?.[0]?.createdAt === 'desc')
        return Promise.resolve({ id: 'next' });
      return Promise.resolve(null);
    });

    const detail = await getCallDetail('rest-1', 'call-1', {
      now,
      context: {
        periodInput: { periode: 'today' },
        filters: { motif: 'RESERVATION' },
        q: 'Camille',
      },
    });
    expect(detail?.navigation).toEqual({ previousId: 'prev', nextId: 'next' });
    const neighborCall = mockOf(db.call.findFirst)
      .mock.calls.map((call) => call[0] as { where?: { AND?: unknown[] }; orderBy?: unknown })
      .find((args) => args.where?.AND);
    expect(neighborCall?.where?.AND).toHaveLength(2);
  });
});
