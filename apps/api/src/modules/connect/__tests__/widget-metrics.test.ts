import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { redisCache } from '../../../shared/redis/client';
import { convertWidgetVisit, openWidgetVisit, widgetStats } from '../widget-metrics';
import { ConfirmInputSchema } from '../connect.types';

const transaction = {
  incr: vi.fn().mockReturnThis(),
  expire: vi.fn().mockReturnThis(),
  set: vi.fn().mockReturnThis(),
  exec: vi.fn().mockResolvedValue([[null, 1]]),
};
const mget = vi.fn();
const getdel = vi.fn();
Object.assign(redisCache, { multi: vi.fn(() => transaction), mget, getdel });

describe('Résultats du formulaire public', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({ timezone: 'Europe/Paris' } as never);
    vi.mocked(db.reservation.findMany).mockResolvedValue([]);
    mget.mockResolvedValue([null, null]);
  });
  afterAll(closeApp);

  it('attribue une seule conversion au restaurant et au jour de la visite', async () => {
    const token = await openWidgetVisit('rest-a', 'Europe/Paris');
    expect(token).toBeTruthy();
    expect(transaction.set).toHaveBeenCalledWith(
      'widget:visit:rest-a:' + token,
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      'EX',
      86400,
    );
    getdel.mockResolvedValueOnce('2026-12-16').mockResolvedValueOnce(null);
    await convertWidgetVisit('rest-a', token!);
    await convertWidgetVisit('rest-a', token!);
    expect(getdel).toHaveBeenCalledWith('widget:visit:rest-a:' + token);
    expect(transaction.incr).toHaveBeenCalledTimes(2);
    expect(transaction.incr).toHaveBeenLastCalledWith('widget:stats:rest-a:2026-12-16:converted');
    expect(ConfirmInputSchema.shape.widgetVisit.parse('invalide')).toBeUndefined();
  });

  it('filtre par date locale et sépare les estimations des tickets nets sans doublons', async () => {
    const now = new Date('2026-12-16T23:15:00Z');
    mget.mockResolvedValue([12, 3, 8, 2]);
    const booking = {
      partySize: 2,
      source: 'qr_code',
      qrSupport: 'vitrine',
      confirmedRevenue: 89,
      estimatedRevenue: 100,
      reservationCheckMatches: [{ posCheck: { id: 'ticket', total: 90.1, refundedAmount: 10 } }],
    };
    vi.mocked(db.reservation.findMany).mockResolvedValue([
      booking,
      { ...booking, qrSupport: 'flyer' },
      { ...booking, source: 'restaurant_website', reservationCheckMatches: [] },
      { ...booking, source: 'web', reservationCheckMatches: [], confirmedRevenue: null },
    ] as never);
    expect(await widgetStats('rest-a', 2, now)).toEqual({
      traffic: { visits: 20, converted: 5 },
      reservations: 4,
      covers: 8,
      sources: { qr: 2, website: 1, other: 1 },
      confirmedCents: 16910,
      estimatedCents: 10000,
      priced: 2,
      qrBySupport: {
        vitrine: { reservations: 1, covers: 2, confirmedCents: 8010, estimatedCents: 0, priced: 1 },
        flyer: { reservations: 1, covers: 2, confirmedCents: 0, estimatedCents: 0, priced: 0 },
      },
    });
    expect(mget.mock.calls[0][0]).toBe('widget:stats:rest-a:2026-12-17');
    expect(db.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          restaurantId: 'rest-a',
          channel: 'WEB',
          isTest: false,
          createdAt: { gte: new Date('2026-12-15T23:00:00Z'), lte: now },
        }),
      }),
    );
  });

  it('sépare le CA par support, les estimations et les anciens QR sans support', async () => {
    const qr = {
      source: 'qr_code',
      partySize: 2,
      confirmedRevenue: 39.95,
      estimatedRevenue: 85,
      reservationCheckMatches: [],
    };
    vi.mocked(db.reservation.findMany).mockResolvedValue([
      { ...qr, qrSupport: 'addition' },
      { ...qr, qrSupport: 'addition', confirmedRevenue: null },
      { ...qr, qrSupport: 'partenaire', confirmedRevenue: 55 },
      { ...qr, qrSupport: null },
      { ...qr, qrSupport: 'menu' },
      { ...qr, source: 'web', qrSupport: 'vitrine' },
    ] as never);
    const res = await widgetStats('rest-a', 7);
    expect(res?.sources.qr).toBe(5);
    expect(res?.qrBySupport).toEqual({
      addition: {
        reservations: 2,
        covers: 4,
        confirmedCents: 3995,
        estimatedCents: 8500,
        priced: 1,
      },
      menu: {
        reservations: 1,
        covers: 2,
        confirmedCents: 3995,
        estimatedCents: 0,
        priced: 1,
      },
      general: { reservations: 2, covers: 4, confirmedCents: 9495, estimatedCents: 0, priced: 2 },
    });
  });

  it('conserve les réservations quand la mesure des visites est indisponible', async () => {
    mget.mockRejectedValueOnce(new Error('redis'));
    expect(await widgetStats('rest-a', 1)).toMatchObject({ traffic: null, reservations: 0 });
  });

  it('renvoie uniquement un jeton sur une page publiée et tolère une panne de mesure', async () => {
    const app = await getApp();
    const req = { method: 'POST' as const, url: '/public/r/rest-a/visit', payload: {} };
    vi.mocked(db.restaurant.findUnique).mockResolvedValueOnce(null);
    expect((await app.inject(req)).statusCode).toBe(404);
    expect(transaction.incr).not.toHaveBeenCalled();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      id: 'rest-a',
      slug: 'rest-a',
      name: 'Restaurant',
      city: 'Paris',
      country: 'FR',
      publishedAt: new Date(),
      agenticOptIn: true,
      exposureSettings: { connectPublished: true },
      images: [],
      cuisineType: [],
      ambiance: [],
      dietary: [],
      openingHours: {},
    } as never);
    const response = await app.inject(req);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ token: expect.any(String) });
    expect(response.headers['cache-control']).toBe('no-store');
    transaction.exec.mockRejectedValueOnce(new Error('redis'));
    expect((await app.inject(req)).json()).toEqual({ token: null });
  });

  it('réserve les résultats au restaurant connecté et contrôle la période', async () => {
    const app = await getApp();
    const url = '/dashboard/widget/stats';
    const headers = { authorization: 'Bearer test-token' };
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url: url + '?days=90', headers })).statusCode).toBe(400);
    const response = await app.inject({ url, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ traffic: { visits: 0, converted: 0 } });
    expect(mget.mock.calls[0][0]).toMatch(/^widget:stats:test-rest-1:/);
    expect(mget.mock.calls[0]).toHaveLength(14);
  });
});
