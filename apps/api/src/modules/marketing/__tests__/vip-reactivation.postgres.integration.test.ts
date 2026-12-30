import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { migrateLegacyReactivationCampaign } from '../legacy-reactivation.service';
import { selectVipReactivation } from '../vip-reactivation';

vi.unmock('@prisma/client');

// Disposable local integration database only. No queue or provider.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('VIP integration tests require a local database');
}
describe.skipIf(!run)('Relances VIP sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const restaurantId = 'vip-it-' + randomUUID();
  const where = { restaurantId };
  const day = 86_400_000;

  afterAll(async () => {
    await prisma.reactivationCampaign.deleteMany({ where });
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.marketingPermission.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurantExposureSettings.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
    await prisma.$disconnect();
  });

  it('valide deux listes simultanées une seule fois et attend une nouvelle absence', async () => {
    const now = new Date();
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Restaurant test',
        openingHours: {},
        managerEmail: restaurantId + '@example.test',
        managerPhone: '+33600000000',
        phoneNumber: '+337' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
        // Page de réservation en ligne : le message de relance porte son lien.
        siteStatus: 'ACTIVE',
        publishedAt: now,
        agenticOptIn: true,
        exposureSettings: { create: { connectPublished: true } },
      },
    });
    const { id: customerId } = await prisma.customer.create({
      data: {
        restaurantId,
        phone: '+33600000001',
        emailNormalized: 'vip@example.test',
        isVip: true,
      },
    });
    await prisma.marketingPermission.create({
      data: {
        restaurantId,
        customerId,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
      },
    });
    const visit = (days: number) => {
      const startsAt = new Date(now.getTime() + days * day);
      return prisma.reservation.create({
        data: {
          restaurantId,
          customerId,
          startsAt,
          reservedAt: startsAt,
          customerName: 'VIP',
          partySize: 2,
          state: 'HONORED',
        },
      });
    };
    await visit(-100);
    const list = () =>
      prisma.reactivationCampaign.create({ data: { restaurantId, customerIds: [customerId] } });
    const campaigns = await Promise.all([list(), list()]);
    const results = await Promise.all(
      campaigns.map(({ id }) =>
        migrateLegacyReactivationCampaign({
          restaurantId,
          reactivationCampaignId: id,
          now,
        }),
      ),
    );
    expect(results.map((r) => r.audienceCount).sort()).toEqual([0, 1]);
    const messages = await prisma.campaignMessage.findMany({ where: { customerId } });
    expect(messages).toMatchObject([{ channel: 'EMAIL', status: 'PENDING' }]);
    const eligible = async (days: number) =>
      (
        await selectVipReactivation({
          restaurantId,
          now: new Date(now.getTime() + day * days),
        })
      ).customers;
    expect(await eligible(7)).toEqual([]);
    await prisma.campaignMessage.update({
      where: { id: messages[0].id },
      data: { status: 'DELIVERED', acceptedAt: now },
    });
    expect(await eligible(7)).toEqual([]);
    await visit(8);
    expect(await eligible(97)).toEqual([]);
    expect(await eligible(99)).toEqual([{ id: customerId }]);
  });
});
