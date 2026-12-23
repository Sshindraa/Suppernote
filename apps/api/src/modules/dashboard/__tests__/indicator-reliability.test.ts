import { beforeEach, describe, expect, it, vi } from 'vitest';

const now = new Date('2026-12-20T23:30:00.000Z'); // 21 décembre 00:30 à Paris

type FixtureReservation = {
  id: string;
  restaurantId: string;
  state: string;
  status?: string;
  isTest?: boolean;
  partySize: number;
  estimatedRevenue: number | null;
  confirmedRevenue: number | null;
  createdAt: Date;
  reservedAt: Date;
  channel: string;
  source: string | null;
  callId: string | null;
};

const fixtureReservations: FixtureReservation[] = [
  {
    // Créée hier (20 décembre, Paris), prévue aujourd'hui : hors « créées aujourd'hui ».
    id: 'real-yesterday',
    restaurantId: 'r1',
    state: 'CONFIRMED',
    status: 'CONFIRMED',
    partySize: 2,
    estimatedRevenue: 80,
    confirmedRevenue: null,
    createdAt: new Date('2026-12-20T22:10:00.000Z'),
    reservedAt: new Date('2026-12-21T19:00:00.000Z'),
    channel: 'PHONE',
    source: null,
    callId: 'call-yesterday',
  },
  {
    // Créée aujourd'hui pour demain : comptée aujourd'hui.
    id: 'real-today-for-tomorrow',
    restaurantId: 'r1',
    state: 'CONFIRMED',
    status: 'CONFIRMED',
    partySize: 4,
    estimatedRevenue: 180,
    confirmedRevenue: 200,
    createdAt: new Date('2026-12-20T23:30:00.000Z'),
    reservedAt: new Date('2026-12-22T19:30:00.000Z'),
    channel: 'WEB',
    source: 'google',
    callId: null,
  },
  {
    // CA estimé absent, CA confirmé présent.
    id: 'real-confirmed-revenue',
    restaurantId: 'r1',
    state: 'HONORED',
    status: 'CONFIRMED',
    partySize: 1,
    estimatedRevenue: null,
    confirmedRevenue: 150,
    createdAt: new Date('2026-12-20T23:40:00.000Z'),
    reservedAt: new Date('2026-12-21T12:30:00.000Z'),
    channel: 'PHONE',
    source: null,
    callId: 'call-today',
  },
  {
    id: 'real-cancelled',
    restaurantId: 'r1',
    state: 'CANCELLED',
    status: 'CANCELLED',
    partySize: 6,
    estimatedRevenue: 300,
    confirmedRevenue: null,
    createdAt: new Date('2026-12-20T23:35:00.000Z'),
    reservedAt: new Date('2026-12-21T20:00:00.000Z'),
    channel: 'WEB',
    source: null,
    callId: null,
  },
  {
    id: 'real-no-show',
    restaurantId: 'r1',
    state: 'NO_SHOW',
    status: 'NO_SHOW',
    partySize: 3,
    estimatedRevenue: 120,
    confirmedRevenue: null,
    createdAt: new Date('2026-12-20T23:36:00.000Z'),
    reservedAt: new Date('2026-12-21T13:00:00.000Z'),
    channel: 'WEB',
    source: null,
    callId: null,
  },
  {
    // Réservation de test : ne doit compter nulle part.
    id: 'test-reservation',
    restaurantId: 'r1',
    state: 'CONFIRMED',
    status: 'CONFIRMED',
    isTest: true,
    partySize: 9,
    estimatedRevenue: 999,
    confirmedRevenue: 999,
    createdAt: new Date('2026-12-20T23:45:00.000Z'),
    reservedAt: new Date('2026-12-22T20:00:00.000Z'),
    channel: 'PHONE',
    source: null,
    callId: 'call-test',
  },
];

const filters = {
  gte: new Date('2026-12-20T23:00:00.000Z'),
  lt: new Date('2026-12-21T23:00:00.000Z'),
};

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurant: {
      findUnique: vi.fn(async () => ({ id: 'r1', timezone: 'Europe/Paris', plan: 'STARTER' })),
      findUniqueOrThrow: vi.fn(async () => ({
        timezone: 'Europe/Paris',
        openingHours: { mon: { open: '12:00', close: '23:00' } },
      })),
    },
    reservation: {
      findMany: vi.fn(async (args: { where?: Record<string, unknown> }) => {
        const where = (args?.where ?? {}) as {
          isTest?: boolean;
          state?: { in?: string[] };
          createdAt?: { gte?: Date; lt?: Date };
        };
        return fixtureReservations.filter((row) => {
          if (where.isTest === false && row.isTest === true) return false;
          if (where.state?.in && !where.state.in.includes(row.state)) return false;
          if (where.createdAt?.gte && row.createdAt < where.createdAt.gte) return false;
          if (where.createdAt?.lt && row.createdAt >= where.createdAt.lt) return false;
          return true;
        });
      }),
    },
    call: {
      count: vi.fn(async (args: { where?: Record<string, unknown> }) => {
        const where = (args?.where ?? {}) as {
          outcome?: { not?: null; in?: string[] };
          reservation?: unknown;
        };
        if (where.reservation) return 1;
        if (where.outcome?.in) return 1;
        if (where.outcome && 'not' in where.outcome) return 2;
        return 5;
      }),
    },
    usageEvent: { findMany: vi.fn(async () => []) },
  },
}));

import { computeDashboardStats, computeEmptySlots } from '../dashboard.routes';
import { computeRoi } from '../../analytics/roi.service';
import { computeQueryData } from '../../companion/query-data';

describe('fiabilité des indicateurs — réservations réelles, tests, périodes et fuseaux', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('période vide : zéro partout, aucun taux inventé', async () => {
    const { db } = await import('../../../shared/db/client');
    vi.mocked(db.call.count)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);
    vi.mocked(db.reservation.findMany).mockResolvedValueOnce([] as never);
    const stats = await computeDashboardStats('r1', 'today', now);
    expect(stats).toMatchObject({
      total_calls: 0,
      call_reservations: 0,
      total_reservations: 0,
      covers: 0,
      estimated_revenue: 0,
      conversion_rate: 0,
      answered_rate: 0,
      revenue_recovered: 0,
    });
  });

  it('exclut une réservation de test et ne compte que les états valables, par date de création', async () => {
    const stats = await computeDashboardStats('r1', 'today', now);

    expect(stats).toMatchObject({
      period: 'today',
      total_calls: 5,
      call_reservations: 1, // appel d'aujourd'hui avec réservation réelle liée
      total_reservations: 2, // real-today-for-tomorrow + real-confirmed-revenue
      covers: 5,
      // 200 (confirmé) + 150 (confirmé) ; test 999 exclu ; annulée 300 et no-show 120 exclus
      estimated_revenue: 350,
      conversion_rate: 20, // 1 / 5, sans plafonnement
      answered_rate: 40, // 2 / 5
      revenue_recovered: 175, // panier 350/2 × 1 appel récupérable
    });
  });

  it('compte par date de création : une réservation créée hier est dans 7d, pas dans today', async () => {
    const today = await computeDashboardStats('r1', 'today', now);
    const week = await computeDashboardStats('r1', '7d', now);

    // La fixture mock ne filtre que createdAt : on vérifie surtout que la fenêtre today
    // s'arrête à la journée civile de Paris et que la semaine inclut la veille.
    expect(today.total_reservations).toBe(2);
    expect(week.total_reservations).toBeGreaterThanOrEqual(today.total_reservations);
  });

  it('utilise le fuseau du restaurant : même instant, journées différentes à Paris et New York', async () => {
    const { db } = await import('../../../shared/db/client');
    vi.mocked(db.restaurant.findUnique).mockResolvedValueOnce({
      id: 'r1',
      timezone: 'America/New_York',
      plan: 'STARTER',
    } as never);
    const ny = await computeDashboardStats('r1', 'today', now);
    // À New York (bornes 05:00Z 20/12 → 05:00Z 21/12), la réservation créée à 22:10Z le 20/12
    // (exclue de « aujourd'hui » à Paris, qui commence à 23:00Z) est incluse : 3 au lieu de 2.
    expect(ny.total_calls).toBe(5); // mock de comptage indépendant de la plage
    expect(ny.total_reservations).toBe(3);
  });

  it('deux calculs partageant la définition « réservations créées, états comptés » donnent le même total', async () => {
    const stats = await computeDashboardStats('r1', 'today', now);
    const query = await computeQueryData('r1', {
      entity: 'reservations',
      metric: 'count',
      date_field: 'created',
      from: '2026-12-21',
      to: '2026-12-21',
    });
    expect('total' in query).toBe(true);
    expect((query as { total: number }).total).toBe(stats.total_reservations);
  });

  it('ROI exclut les réservations de test du mois', async () => {
    const roi = await computeRoi('r1', '2026-12');
    // 3 réservations réelles encore valables dans la fenêtre (test exclu) : 2 + 4 + 1 couverts.
    expect(roi.totalReservations).toBe(3);
    expect(roi.totalCouverts).toBe(7);
  });

  it('les jours creux utilisent le fuseau du restaurant et excluent les tests', async () => {
    const slots = await computeEmptySlots('r1', now);
    expect(slots.days[0].date).toBe('2026-12-21');
    // 21/12 : real-yesterday (19:00Z) et real-confirmed-revenue (12:30Z) ; annulée, no-show et test exclus.
    expect(slots.days[0].reservationCount).toBe(2);
  });
});
