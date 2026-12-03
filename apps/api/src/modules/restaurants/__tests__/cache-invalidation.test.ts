import { describe, it, expect, afterAll, vi } from 'vitest';
import { closeApp } from '../../../test/helpers';

// Hoist these mocks BEFORE importing helpers.ts to ensure they take effect
vi.mock('../../../lib/auth', () => ({
  auth: {
    api: {
      getSession: vi.fn().mockResolvedValue({
        user: { id: 'user-1', email: 'test@test.com' },
        session: { id: 'session-1' },
      }),
    },
  },
}));

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurant: {
      create: vi.fn(),
      update: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    agentPersonality: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    reservation: { findMany: vi.fn() },
  },
}));

vi.mock('../../../shared/redis/client', () => ({
  redisCache: {
    del: vi.fn(),
    incr: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
  },
}));

describe('Cache invalidation — PATCH /restaurants/:id', () => {
  it('PATCH /restaurants/:id devrait appeler redisCache.del pour invalider le cache', async () => {
    const { db } = await import('../../../shared/db/client');
    const { redisCache } = await import('../../../shared/redis/client');
    const { getApp } = await import('../../../test/helpers');

    const mockRestaurant = {
      id: 'test-rest-1',
      name: 'Chez Test Modifié',
      phoneNumber: 'pn-test',
      managerPhone: '+33600000000',
      managerEmail: 'new@test.fr',
      openingHours: {},
      plan: 'STARTER' as const,
    };

    vi.mocked(db.restaurant.update).mockResolvedValue(
      mockRestaurant as unknown as Awaited<ReturnType<typeof db.restaurant.update>>,
    );
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue(
      mockRestaurant as unknown as Awaited<ReturnType<typeof db.restaurant.findUniqueOrThrow>>,
    );
    vi.mocked(db.agentPersonality.findUnique).mockResolvedValue(null);
    vi.mocked(db.agentPersonality.upsert).mockResolvedValue(
      {} as unknown as Awaited<ReturnType<typeof db.agentPersonality.upsert>>,
    );

    const app = await getApp();
    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      payload: {
        name: 'Chez Test Modifié',
        managerEmail: 'new@test.fr',
        openingHours: {
          tue: {
            open: '12:00',
            close: '22:30',
            services: [
              { open: '12:00', close: '14:30' },
              { open: '19:00', close: '22:30' },
            ],
          },
        },
        plan: 'PREMIUM',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(db.restaurant.update).toHaveBeenCalledWith({
      where: { id: 'test-rest-1' },
      data: expect.objectContaining({
        openingHours: {
          tue: {
            open: '12:00',
            close: '22:30',
            services: [
              { open: '12:00', close: '14:30' },
              { open: '19:00', close: '22:30' },
            ],
          },
        },
      }),
    });
    expect(db.restaurant.update).not.toHaveBeenCalledWith({
      where: { id: 'test-rest-1' },
      data: expect.objectContaining({ plan: expect.anything() }),
    });
    expect(redisCache.del).toHaveBeenCalledWith('phone:pn-test');
  });
});

describe('Fermetures exceptionnelles — PATCH /restaurants/:id', () => {
  async function patch(payload: Record<string, unknown>) {
    const { db } = await import('../../../shared/db/client');
    const { getApp } = await import('../../../test/helpers');
    const row = { id: 'test-rest-1', phoneNumber: 'pn-test', name: 'Chez Test', openingHours: {} };
    vi.mocked(db.restaurant.update).mockResolvedValue(row as never);
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue(row as never);
    const app = await getApp();
    return await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
      payload,
    });
  }

  it('enregistre les fermetures triées et invalide les disponibilités', async () => {
    const { db } = await import('../../../shared/db/client');
    const { redisCache } = await import('../../../shared/redis/client');
    vi.mocked(db.restaurant.update).mockClear();
    vi.mocked(redisCache.incr).mockClear();
    const res = await patch({
      closures: [
        { startDate: '2099-08-10', endDate: '2099-08-20', label: ' Congés ' },
        { startDate: '2099-01-02', endDate: '2099-01-02' },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(db.restaurant.update).toHaveBeenCalledWith({
      where: { id: 'test-rest-1' },
      data: {
        closures: [
          { startDate: '2099-01-02', endDate: '2099-01-02', label: null },
          { startDate: '2099-08-10', endDate: '2099-08-20', label: 'Congés' },
        ],
      },
    });
    expect(redisCache.incr).toHaveBeenCalledWith('availability:v:test-rest-1');
  });

  it('signale les réservations actives déjà posées sur une date fermée, y compris les anciennes', async () => {
    const { db } = await import('../../../shared/db/client');
    const closures = [{ startDate: '2099-08-10', endDate: '2099-08-12', label: null }];
    vi.mocked(db.reservation.findMany).mockResolvedValue([
      { startsAt: new Date('2099-08-11T17:00:00Z') },
      { startsAt: null, reservedAt: new Date('2099-08-11T19:00:00Z') },
      { startsAt: new Date('2099-08-13T17:00:00Z') }, // hors plage
    ] as never);
    const { getApp } = await import('../../../test/helpers');
    const row = { id: 'test-rest-1', phoneNumber: 'pn-test', name: 'Chez Test', closures };
    vi.mocked(db.restaurant.update).mockResolvedValue(row as never);
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue(row as never);
    const app = await getApp();
    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
      payload: { closures: [{ startDate: '2099-08-10', endDate: '2099-08-12' }] },
    });
    expect(res.statusCode).toBe(200);
    expect(db.reservation.findMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        OR: [
          { startsAt: expect.objectContaining({ gte: expect.any(Date), lt: expect.any(Date) }) },
          {
            startsAt: null,
            reservedAt: expect.objectContaining({ gte: expect.any(Date), lt: expect.any(Date) }),
            status: { in: ['CONFIRMED', 'SEATED'] },
          },
        ],
      }),
      select: { startsAt: true, reservedAt: true },
    });
    expect(res.json().closureConflicts).toEqual([
      { startDate: '2099-08-10', endDate: '2099-08-12', count: 2 },
    ]);
  });

  it('compte une réservation après minuit avec le service de la veille', async () => {
    const { db } = await import('../../../shared/db/client');
    const { getApp } = await import('../../../test/helpers');
    // Fermer le 24 (jeudi, service 19:00-02:00) : le 25 à 00:30 compte, le 24 à 00:30 (service du 23) non.
    const row = {
      id: 'test-rest-1',
      phoneNumber: 'pn-test',
      name: 'Chez Test',
      timezone: 'UTC',
      openingHours: {
        wed: { open: '19:00', close: '02:00' },
        thu: { open: '19:00', close: '02:00' },
      },
      closures: [{ startDate: '2099-12-24', endDate: '2099-12-24', label: null }],
    };
    vi.mocked(db.reservation.findMany).mockResolvedValue([
      { startsAt: new Date('2099-12-24T00:30:00Z') },
      { startsAt: new Date('2099-12-25T00:30:00Z') },
      { startsAt: new Date('2099-12-24T20:00:00Z') },
    ] as never);
    vi.mocked(db.restaurant.update).mockResolvedValue(row as never);
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue(row as never);
    const res = await (
      await getApp()
    ).inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
      payload: { closures: [{ startDate: '2099-12-24', endDate: '2099-12-24' }] },
    });
    expect(res.json().closureConflicts).toEqual([
      { startDate: '2099-12-24', endDate: '2099-12-24', count: 2 },
    ]);
  });

  it.each([
    ['une date inexistante', [{ startDate: '2099-02-30', endDate: '2099-03-01' }]],
    ['une fin avant le début', [{ startDate: '2099-03-05', endDate: '2099-03-01' }]],
    ['une plage de plus d’un an', [{ startDate: '2099-01-01', endDate: '2100-06-01' }]],
  ])('refuse %s', async (_name, closures) => {
    const res = await patch({ closures });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
  });

  it('refuse une fermeture dans le passé', async () => {
    const res = await patch({ closures: [{ startDate: '2020-01-01', endDate: '2020-01-02' }] });
    expect(res.statusCode).toBe(400);
  });
});

afterAll(async () => {
  await closeApp();
});
