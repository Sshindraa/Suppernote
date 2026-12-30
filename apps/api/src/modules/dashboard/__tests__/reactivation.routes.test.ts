/**
 * Tests for the dashboard reactivation routes.
 *
 * Les campaigns de réactivation (VIPs dormants) sont créées par un cron
 * hebdo en status PENDING. Le gérant les voit sur le dashboard et valide
 * l'envoi (POST /:id/send) ou les ignore (POST /:id/dismiss).
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { queues } from '../../../shared/queue/queues';

const AUTH = { authorization: 'Bearer fake-token' };
const RESTAURANT_ID = 'test-rest-1';

function mockProPlan() {
  vi.mocked(db.restaurant.findUnique).mockResolvedValue({ plan: 'PRO' } as never);
}

describe('GET /dashboard/reactivation', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockProPlan();
    app = await getApp();
  });

  afterAll(async () => {
    await closeApp();
  });

  it('retourne 401 sans auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/dashboard/reactivation' });
    expect(res.statusCode).toBe(401);
  });

  it('retourne 403 pour Essential avant de lire les campagnes', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValueOnce({ plan: 'STARTER' } as never);
    const res = await app.inject({
      method: 'GET',
      url: '/dashboard/reactivation',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({
      error: 'CAPABILITY_NOT_INCLUDED',
      capability: 'reactivation.manage',
      plan: 'essential',
    });
    expect(db.reactivationCampaign.findMany).not.toHaveBeenCalled();
  });

  it('compte seulement les VIP actifs du site selon leur dernière visite, sans exposer de fiche', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      plan: 'PRO',
      onboardingDone: true,
      name: 'Le Bistrot',
    } as never);
    vi.mocked(db.marketingAutomation.findFirst).mockResolvedValueOnce(null);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    vi.mocked(db.customer.findMany).mockResolvedValueOnce(
      ids.map((id) => ({
        id,
        emailNormalized: 'vip@example.test',
        marketingPermissions: [{}],
        marketingSuppressions: [],
        campaignMessages: id === 'c' ? [{ acceptedAt: new Date() }] : [],
      })) as never,
    );
    function reservation(customerId: string, days: number, state = 'HONORED') {
      const date = new Date();
      date.setDate(date.getDate() - days);
      return { customerId, state, status: 'CONFIRMED', startsAt: date, reservedAt: date };
    }
    vi.mocked(db.reservation.findMany).mockResolvedValueOnce([
      reservation('a', 100),
      reservation('a', 2),
      reservation('b', 95),
      reservation('c', 160),
      reservation('d', 181),
      reservation('e', 120, 'NO_SHOW'),
    ] as never);
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/reactivation/overview',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      counts: { recent: 1, dormant: 2, older: 1, never: 2 },
      restaurantName: 'Le Bistrot',
      eligibleCount: 1,
      alreadyContacted: 1,
      editableEmailBody: expect.stringContaining('[Prénom]'),
      emailExample: {
        subject: expect.any(String),
        body: expect.stringContaining('Bonjour Camille'),
      },
      canManage: true,
      automationActive: false,
      onboardingDone: true,
      sendsEnabled: expect.any(Boolean),
    });
    expect(response.json().emailExample.body).not.toContain('{{');
    expect(db.customer.findMany).toHaveBeenCalledWith({
      where: { restaurantId: RESTAURANT_ID, isVip: true, archivedAt: null, mergedIntoId: null },
      select: expect.objectContaining({
        id: true,
        marketingPermissions: expect.objectContaining({
          where: { restaurantId: RESTAURANT_ID, channel: 'EMAIL', status: 'OPTED_IN' },
        }),
      }),
    });
    expect(db.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          restaurantId: RESTAURANT_ID,
          customerId: { in: ids },
          isTest: false,
        }),
      }),
    );
    expect(queues.marketingCampaign.add).not.toHaveBeenCalled();
  });

  it('signale la relance automatique et les droits en lecture seule', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      plan: 'PRO',
      name: 'Le Bistrot',
      onboardingDone: true,
    } as never);
    vi.mocked(db.marketingAutomation.findFirst).mockResolvedValueOnce({ id: 'auto' } as never);
    vi.mocked(db.customer.findMany).mockResolvedValueOnce([]);
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/reactivation/overview',
      headers: { ...AUTH, 'x-test-site-role': 'READ_ONLY' },
    });
    expect(response.json()).toMatchObject({
      canManage: false,
      automationActive: true,
      counts: { dormant: 0 },
    });
    expect(db.marketingAutomation.findFirst).toHaveBeenCalledWith({
      where: { restaurantId: RESTAURANT_ID, type: 'DORMANT', enabled: true },
      select: { id: true },
    });
    expect(db.reservation.findMany).not.toHaveBeenCalled();
  });

  it('protège aussi le bilan avant toute lecture de VIP', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValueOnce({ plan: 'STARTER' } as never);
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/reactivation/overview',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(403);
    expect(db.customer.findMany).not.toHaveBeenCalled();
  });

  it('liste les campaigns avec customerCount + customers pour PENDING', async () => {
    vi.mocked(db.reactivationCampaign.findMany).mockResolvedValue([
      {
        id: 'camp-1',
        status: 'PENDING',
        sentCount: 0,
        sentAt: null,
        createdAt: new Date('2026-07-01'),
        customerIds: ['cust-1', 'cust-2'],
      } as never,
    ]);
    vi.mocked(db.customer.findMany).mockResolvedValue([
      {
        id: 'cust-1',
        name: 'Alice',
        phone: '+336****1111',
        visitCount: 12,
        lastSeenAt: new Date('2026-05-01'),
        isVip: true,
      } as never,
      {
        id: 'cust-2',
        name: null,
        phone: '+336****2222',
        visitCount: 5,
        lastSeenAt: new Date('2026-04-01'),
        isVip: false,
      } as never,
    ]);
    // Alice a 12 réservations téléphone au compteur hérité, mais une seule visite honorée.
    vi.mocked(db.reservation.findMany).mockResolvedValue([
      {
        customerId: 'cust-1',
        state: 'HONORED',
        status: 'CONFIRMED',
        startsAt: new Date('2026-03-10T19:00:00Z'),
        reservedAt: new Date('2026-03-10T19:00:00Z'),
      },
      {
        customerId: 'cust-1',
        state: 'NO_SHOW',
        status: 'NO_SHOW',
        startsAt: new Date('2026-04-20T19:00:00Z'),
        reservedAt: new Date('2026-04-20T19:00:00Z'),
      },
    ] as never);

    const res = await app.inject({
      method: 'GET',
      url: '/dashboard/reactivation',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as Array<Record<string, unknown>>;
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      id: 'camp-1',
      status: 'PENDING',
      customerCount: 2,
    });
    const customers = body[0].customers as Array<{
      name: string;
      visitCount: number;
      lastSeenAt: string | null;
    }>;
    expect(customers[0].name).toBe('Alice');
    expect(customers[0].visitCount).toBe(1);
    expect(customers[0].lastSeenAt).toBe('2026-03-10T19:00:00.000Z');
    expect(customers[1]).toMatchObject({ visitCount: 0, lastSeenAt: null });
    // Customer sans nom → fallback "Client inconnu"
    expect(customers[1].name).toBe('Client inconnu');
  });

  it('gère une campaign avec customerIds vide (customers=[])', async () => {
    vi.mocked(db.reactivationCampaign.findMany).mockResolvedValue([
      {
        id: 'camp-empty',
        status: 'PENDING',
        sentCount: 0,
        sentAt: null,
        createdAt: new Date('2026-07-01'),
        customerIds: [],
      } as never,
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/dashboard/reactivation',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as Array<Record<string, unknown>>;
    expect(body[0].customerCount).toBe(0);
    expect(body[0].customers).toEqual([]);
  });
});

describe('POST /dashboard/reactivation/:id/send', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockProPlan();
    process.env.MARKETING_SENDS_ENABLED = 'true';
    // Midi à Paris : la route refuse la nuit.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-10T11:00:00.000Z') });
    app = await getApp();
  });

  afterAll(async () => {
    vi.useRealTimers();
    delete process.env.MARKETING_SENDS_ENABLED;
    await closeApp();
  });

  it("retourne 404 si la campaign n'existe pas", async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue(null);
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/missing/send',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(404);
  });

  it("retourne 409 si la campaign n'est pas PENDING (déjà SENT/DISMISSED)", async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      id: 'camp-1',
      restaurantId: RESTAURANT_ID,
      status: 'SENT',
      customerIds: [],
      sentCount: 3,
      sentAt: new Date(),
      createdAt: new Date(),
    } as never);
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-1/send',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(409);
    expect(queues.reactivation.add).not.toHaveBeenCalled();
  });

  it('migre puis enqueue la campagne marketing gouvernée pour une campaign PENDING', async () => {
    // Page de réservation en ligne : le message de relance porte son lien.
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      plan: 'PRO',
      slug: 'chez-test',
      publishedAt: new Date(),
      agenticOptIn: true,
      siteStatus: 'ACTIVE',
      exposureSettings: { connectPublished: true },
    } as never);
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      id: 'camp-1',
      restaurantId: RESTAURANT_ID,
      status: 'PENDING',
      customerIds: ['cust-1'],
      sentCount: 0,
      sentAt: null,
      createdAt: new Date(),
    } as never);
    vi.mocked(db.customer.findMany).mockResolvedValue([
      {
        id: 'cust-1',
        emailNormalized: 'vip@example.test',
        marketingPermissions: [{}],
        marketingSuppressions: [],
        campaignMessages: [],
      },
    ] as never);
    const date = new Date(Date.now() - 105 * 86400000);
    vi.mocked(db.reservation.findMany).mockResolvedValueOnce([
      {
        customerId: 'cust-1',
        state: 'HONORED',
        status: 'CONFIRMED',
        startsAt: date,
        reservedAt: date,
      },
    ] as never);
    vi.mocked(db.campaignMessage.count).mockResolvedValue(0);
    vi.mocked(db.marketingCampaign.create).mockResolvedValue({
      id: 'legacy-marketing-camp-1',
      channel: 'EMAIL',
      status: 'READY',
      audienceCount: 1,
    } as never);
    vi.mocked(db.reactivationCampaign.updateMany).mockResolvedValue({ count: 1 } as never);
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-1/send',
      headers: AUTH,
      payload: { subject: 'Le nouveau menu', body: 'Bonjour [Prénom] !' },
    });
    expect(res.statusCode).toBe(200);
    expect(db.marketingCampaign.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subject: 'Le nouveau menu',
          bodyTemplate:
            'Bonjour {{customer.firstName}} !\n\n{{reservationLink}}\n\n{{unsubscribeUrl}}',
        }),
      }),
    );
    expect(res.json()).toMatchObject({
      ok: true,
      campaignId: 'legacy-marketing-camp-1',
      migrated: true,
      audienceCount: 1,
    });
    expect(queues.reactivation.add).not.toHaveBeenCalled();
    expect(queues.marketingCampaign.add).toHaveBeenCalledWith(
      'send-campaign',
      { campaignId: 'legacy-marketing-camp-1', restaurantId: RESTAURANT_ID },
      { jobId: 'marketing-campaign-legacy-marketing-camp-1' },
    );
  });

  it.each([
    ['page de réservation coupée', undefined, undefined, 409, 'LIEN_HORS_LIGNE'],
    ['la nuit', '2030-01-10T21:00:00.000Z', undefined, 409, 'CAMPAIGN_OUTSIDE_HOURS'],
    ['pendant l’essai d’un autre', undefined, 'autre', 503, 'MARKETING_SENDS_DISABLED'],
  ])('ne valide rien %s', async (_, at, pilot, status, error) => {
    if (at) vi.setSystemTime(new Date(at));
    if (pilot) {
      vi.stubEnv('MARKETING_SENDS_ALL_RESTAURANTS', 'false');
      vi.stubEnv('MARKETING_PILOT_RESTAURANT_ID', pilot);
    }
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      status: 'PENDING',
      marketingCampaignId: null,
    } as never);
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-1/send',
      headers: AUTH,
    });
    vi.unstubAllEnvs();
    expect(res.statusCode).toBe(status);
    expect(res.json().error).toBe(error);
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
    expect(queues.marketingCampaign.add).not.toHaveBeenCalled();
  });

  it('bloque toute migration lorsque les envois marketing sont gelés', async () => {
    process.env.MARKETING_SENDS_ENABLED = 'false';
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      id: 'camp-frozen',
      restaurantId: RESTAURANT_ID,
      status: 'PENDING',
      marketingCampaignId: null,
    } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-frozen/send',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'MARKETING_SENDS_DISABLED' });
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
    expect(queues.marketingCampaign.add).not.toHaveBeenCalled();
  });

  it('refuse le snapshot legacy si l automation DORMANT gouverne déjà le site', async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      id: 'camp-automated',
      restaurantId: RESTAURANT_ID,
      status: 'PENDING',
      marketingCampaignId: null,
    } as never);
    vi.mocked(db.marketingAutomation.findFirst).mockResolvedValue({ id: 'automation-1' } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-automated/send',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'REACTIVATION_AUTOMATION_ACTIVE' });
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
    expect(queues.marketingCampaign.add).not.toHaveBeenCalled();
  });

  it('refuse une validation de réactivation par un membre STAFF', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-1/send',
      headers: { ...AUTH, 'x-test-site-role': 'STAFF' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'REACTIVATION_WRITE_ROLE_REQUIRED' });
  });
});

describe('POST /dashboard/reactivation/:id/dismiss', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockProPlan();
    app = await getApp();
  });

  afterAll(async () => {
    await closeApp();
  });

  it("retourne 404 si la campaign n'existe pas", async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue(null);
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/missing/dismiss',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(404);
  });

  it("retourne 409 si la campaign n'est pas PENDING", async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      id: 'camp-1',
      restaurantId: RESTAURANT_ID,
      status: 'DISMISSED',
      customerIds: [],
      sentCount: 0,
      sentAt: null,
      createdAt: new Date(),
    } as never);
    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-1/dismiss',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(409);
  });

  it('marque la campaign comme DISMISSED', async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      id: 'camp-1',
      restaurantId: RESTAURANT_ID,
      status: 'PENDING',
      customerIds: [],
      sentCount: 0,
      sentAt: null,
      createdAt: new Date(),
    } as never);
    vi.mocked(db.reactivationCampaign.update).mockResolvedValue({} as never);

    const res = await app.inject({
      method: 'POST',
      url: '/dashboard/reactivation/camp-1/dismiss',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(db.reactivationCampaign.update).toHaveBeenCalledWith({
      where: { id: 'camp-1' },
      data: { status: 'DISMISSED' },
    });
  });
});
