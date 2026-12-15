import { randomUUID, randomInt } from 'node:crypto';
import Fastify, { type FastifyRequest } from 'fastify';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '../../../shared/db/client';
import { sendSms } from '../../../shared/telnyx/client';
import { rgpdRoutes } from '../rgpd.routes';
import { ConsentService } from '../consent.service';

vi.unmock('@prisma/client');
const url = vi.hoisted(() => {
  const url = process.env.RGPD_AUDIT_TEST_DATABASE_URL;
  if (!url) return;
  const target = new URL(url);
  if (
    !['localhost', '127.0.0.1'].includes(target.hostname) ||
    !/^\/sokar_rgpd_audit_[a-z0-9_]+$/.test(target.pathname)
  ) {
    throw new Error('Restaurant export tests require a dedicated local database');
  }
  return url;
});
vi.mock('../../../shared/db/client', async () => {
  const { PrismaClient } = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
  return {
    db: new PrismaClient({
      datasources: { db: { url: url ?? 'postgresql://localhost/sokar_rgpd_audit_unused' } },
    }),
  };
});
vi.mock('../../../shared/redis/client', () => ({
  redisQueue: {},
  redisCache: { eval: vi.fn().mockResolvedValue(2) },
}));
vi.mock('../../../shared/telnyx/client', () => ({ sendSms: vi.fn() }));
vi.mock('../../entitlements/entitlement.guard', () => ({
  requireCapability: () => async () => {},
}));
vi.mock('../../../plugins/clerk', () => ({
  requireOrg: () => async (request: FastifyRequest) => {
    request.restaurantId = request.headers.site as string;
    request.siteRole = request.headers.role as FastifyRequest['siteRole'];
  },
}));

describe.skipIf(!url)('export CRM et export personnel sur PostgreSQL', () => {
  const app = Fastify().register(rgpdRoutes);
  const phone = '+3363998' + String(randomInt(10000)).padStart(4, '0');
  afterAll(async () => {
    await app.close();
    await db.$disconnect();
  });

  async function fixture(label: string) {
    const { id: restaurantId } = await db.restaurant.create({
      data: {
        name: label,
        managerPhone: '',
        managerEmail: '',
        phoneNumber: randomUUID(),
        openingHours: {},
      },
    });
    const { id: customerId } = await db.customer.create({
      data: { restaurantId, phone, notes: 'note-' + label },
    });
    await db.customerPreference.create({
      data: { restaurantId, customerId, key: 'dietary', value: 'pref-' + label, source: 'MANUAL' },
    });
    await db.customerTimelineEvent.create({
      data: {
        restaurantId,
        customerId,
        eventType: 'visit',
        sourceType: 'MANUAL',
        dedupeKey: randomUUID(),
        occurredAt: new Date(),
        summaryCode: 'event-' + label,
      },
    });
    await db.reservation.create({
      data: {
        restaurantId,
        customerId,
        customerPhone: phone,
        reservedAt: new Date(),
        partySize: 2,
        customerName: label,
        specialRequests: 'resa-' + label,
      },
    });
    await db.customerConsent.create({
      data: {
        restaurantId,
        customerId,
        subjectHash: ConsentService.hashSubject(phone),
        channel: 'PHONE',
        context: 'test',
        reservationProcessing: true,
        transactionalSms: false,
        transactionalEmail: false,
        marketingOptIn: false,
        privacyPolicyVersion: 'policy-' + label,
        consentedAt: new Date(),
      },
    });
    return { restaurantId, customerId };
  }

  it('refuse les autres rôles, le mauvais site, les substitutions et le rejeu, même avec le même téléphone', async () => {
    const a = await fixture('Alpha');
    const b = await fixture('Beta');
    // Simulate inconsistent legacy rows: the customer FK alone must not grant access.
    await db.customerPreference.create({
      data: {
        restaurantId: b.restaurantId,
        customerId: a.customerId,
        key: 'allergy',
        value: 'cross-Beta',
        source: 'MANUAL',
      },
    });
    await db.reservation.create({
      data: {
        restaurantId: b.restaurantId,
        customerId: a.customerId,
        reservedAt: new Date(),
        partySize: 2,
        customerName: 'Beta',
        specialRequests: 'cross-Beta',
      },
    });
    const request = (site: typeof a, payload: Record<string, string>, role = 'OWNER') =>
      app.inject({
        method: 'POST',
        url:
          '/crm/customers/' +
          site.customerId +
          '/export' +
          ('code' in payload ? '' : '/request-verification'),
        headers: { site: site.restaurantId, role },
        payload,
      });
    for (const role of ['STAFF', 'READ_ONLY', 'MANAGER', 'ORG_MEMBER']) {
      expect((await request(a, {}, role)).statusCode).toBe(403);
      expect((await request(a, { code: '000000' }, role)).statusCode).toBe(403);
    }
    expect((await request({ ...a, customerId: b.customerId }, {})).statusCode).toBe(404);
    expect((await request(a, { subject: phone })).statusCode).toBe(400);
    expect(sendSms).not.toHaveBeenCalled();
    expect((await request(a, {})).statusCode).toBe(200);
    const code = vi.mocked(sendSms).mock.calls[0][1].match(/\d{6}/)![0];
    expect((await request(b, { code })).statusCode).toBe(400);
    const publicPost = (action: string, payload: Record<string, string>, token?: string) =>
      app.inject({
        method: 'POST',
        url: '/api/rgpd/' + action,
        headers: token ? { 'x-identity-token': token } : {},
        payload,
      });
    const subject = { subject: phone, intent: 'export' };
    expect((await publicPost('confirm-verification', { ...subject, code })).statusCode).toBe(410);
    const local = await request(a, { code });
    expect(local.statusCode).toBe(200);
    for (const prefix of ['note', 'pref', 'event', 'resa', 'policy'])
      expect(local.body).toContain(prefix + '-Alpha');
    expect(local.body).not.toContain('Beta');
    expect((await request(a, { code })).statusCode).toBe(400);
    expect((await publicPost('request-verification', subject)).statusCode).toBe(200);
    const personalCode = vi.mocked(sendSms).mock.calls[1][1].match(/\d{6}/)![0];
    const verified = await publicPost('confirm-verification', { ...subject, code: personalCode });
    const global = await publicPost(
      'export',
      { subject: phone },
      verified.json().verificationToken,
    );
    expect(global.statusCode).toBe(200);
    expect(global.body).toContain('resa-Alpha');
    expect(global.body).toContain('resa-Beta');
  });
});
