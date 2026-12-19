import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { redisCache } from '../../../shared/redis/client';
import { connectPageStats } from '../connect-page-metrics';

const mget = vi.fn();
Object.assign(redisCache, { mget });
const now = new Date('2026-12-16T23:15:00Z');
const booking = {
  id: 'r1',
  createdAt: now,
  partySize: 2,
  confirmedRevenue: 89,
  estimatedRevenue: 100,
  reservationCheckMatches: [{ posCheck: { id: 'ticket', total: 90.1, refundedAmount: 10 } }],
};

describe('Performances de la page Connect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({ timezone: 'Europe/Paris' } as never);
    vi.mocked(db.reservation.findMany).mockResolvedValue([]);
    mget.mockResolvedValue([null]);
  });
  afterAll(closeApp);

  it('ne retient que les réservations Connect valides et compte une seule conversion par visite', async () => {
    vi.mocked(db.reservation.findMany).mockResolvedValue([
      { ...booking, createdAt: new Date('2026-12-16T21:15:00Z') },
      { ...booking, id: 'r2' },
      { ...booking, id: 'r3', reservationCheckMatches: [], confirmedRevenue: null },
      { ...booking, id: 'r4', reservationCheckMatches: [] },
    ] as never);
    mget.mockResolvedValue([
      '4',
      '6',
      '2026-12-16:a',
      '2026-12-16:a',
      '2026-12-17:b',
      '2026-12-15:c',
    ]);
    const stats = await connectPageStats('rest-a', 2, now);
    expect(db.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          restaurantId: 'rest-a',
          channel: 'WEB',
          source: 'connect_page',
          isTest: false,
          createdAt: { gte: new Date('2026-12-15T23:00:00Z'), lte: now },
          state: { in: ['CONFIRMED', 'SEATED', 'HONORED'] },
        },
      }),
    );
    expect(mget.mock.calls[0].slice(0, 3)).toEqual([
      'connect:views:rest-a:2026-12-17',
      'connect:views:rest-a:2026-12-16',
      'connect:attribution:rest-a:r1',
    ]);
    expect(stats).toMatchObject({
      visits: 10,
      converted: 2,
      reservations: 4,
      covers: 8,
      confirmedCents: 16910,
      estimatedCents: 10000,
      priced: 2,
      daily: [
        { date: '2026-12-17', visits: 4, reservations: 3, confirmedCents: 8900 },
        { date: '2026-12-16', visits: 6, reservations: 1, confirmedCents: 8010 },
      ],
    });
  });
  it('conserve le CA sans présenter une panne de mesure comme zéro visite', async () => {
    vi.mocked(db.reservation.findMany).mockResolvedValue([booking] as never);
    mget.mockRejectedValueOnce(new Error('redis'));
    expect(await connectPageStats('rest-a', 1, now)).toMatchObject({
      visits: null,
      converted: null,
      reservations: 1,
      confirmedCents: 8010,
    });
  });
  it('contrôle le restaurant connecté, la période et le cache', async () => {
    const app = await getApp();
    const url = '/dashboard/connect/stats';
    const headers = { authorization: 'Bearer test-token' };
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url: url + '?days=90', headers })).statusCode).toBe(400);
    const response = await app.inject({ url: url + '?days=1', headers });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({ visits: 0, converted: 0, reservations: 0 });
    expect(mget.mock.calls[0][0]).toMatch(/^connect:views:test-rest-1:/);
  });
});
