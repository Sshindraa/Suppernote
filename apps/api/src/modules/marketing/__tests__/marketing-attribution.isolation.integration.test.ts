import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@prisma/client');

// Base locale jetable uniquement, avec deux établissements fictifs.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Isolation integration tests require a local database');
}

describe.skipIf(!run)('Isolation des établissements dans l’attribution (PostgreSQL)', () => {
  const prisma = new PrismaClient();
  const ids = [randomUUID(), randomUUID()];
  const [maison, voisin] = ids;
  const when = new Date('2000-01-10T19:00:00.000Z');
  let campaignId = '';
  let customerId = '';
  let voisinCustomerId = '';
  let voisinCampaignId = '';
  let ownReservationId = '';
  let foreignReservationId = '';
  let attribution: typeof import('../marketing-attribution.service');
  let report: typeof import('../marketing-report.service');

  const reservation = async (restaurantId: string, confirmedRevenue: number) =>
    (
      await prisma.reservation.create({
        data: {
          restaurantId,
          startsAt: when,
          reservedAt: when,
          customerName: 'Fictif',
          customerPhone: '+33600000000',
          partySize: 2,
          confirmedRevenue,
        },
      })
    ).id;
  const convert = (restaurantId: string, reservationId: string) =>
    attribution.recordMarketingConversion({
      restaurantId,
      campaignId,
      customerId,
      reservationId,
      conversionType: 'RESERVATION_HONORED',
      attributedAt: when,
    });
  const rapport = (restaurantId: string) =>
    report.getMarketingCampaignReport({ restaurantId, campaignId });

  beforeAll(async () => {
    vi.stubEnv('MARKETING_ATTRIBUTION_SECRET', 'fictif-'.repeat(8));
    attribution = await import('../marketing-attribution.service');
    report = await import('../marketing-report.service');
    for (const id of ids) {
      await prisma.restaurant.create({
        data: {
          id,
          slug: id,
          name: 'Restaurant test',
          openingHours: {},
          managerEmail: id + '@example.test',
          managerPhone: '+33600000000',
          phoneNumber: '+337' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
        },
      });
    }
    const campaign = (restaurantId: string) =>
      prisma.marketingCampaign.create({
        data: {
          restaurantId,
          name: 'Essai',
          objective: 'essai',
          channel: 'EMAIL',
          bodyTemplate: 'Bonjour',
          createdByHash: 'essai',
        },
      });
    const customer = (restaurantId: string) =>
      prisma.customer.create({ data: { restaurantId, phone: '+33600000001' } });
    campaignId = (await campaign(maison)).id;
    voisinCampaignId = (await campaign(voisin)).id;
    customerId = (await customer(maison)).id;
    voisinCustomerId = (await customer(voisin)).id;
    ownReservationId = await reservation(maison, 40);
    foreignReservationId = await reservation(voisin, 777);
  });

  afterAll(async () => {
    const where = { restaurantId: { in: ids } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it('refuse la réservation d’un autre établissement sans rien écrire', async () => {
    await expect(convert(maison, foreignReservationId)).rejects.toThrow('RESERVATION_NOT_FOUND');
    expect(await prisma.marketingConversion.count({ where: { campaignId } })).toBe(0);
    const campaign = await prisma.marketingCampaign.findUniqueOrThrow({
      where: { id: campaignId },
    });
    expect(campaign.conversionCount).toBe(0);
  });

  it('refuse à un établissement la campagne ou le client d’un autre', async () => {
    await expect(convert(voisin, foreignReservationId)).rejects.toThrow('CAMPAIGN_NOT_FOUND');
    await expect(rapport(voisin)).rejects.toThrow('CAMPAIGN_NOT_FOUND');
    await expect(
      attribution.createMarketingAttributionLink({
        restaurantId: voisin,
        campaignId,
        customerId: voisinCustomerId,
      }),
    ).rejects.toThrow('CAMPAIGN_NOT_FOUND');
    await expect(
      attribution.createMarketingAttributionLink({
        restaurantId: voisin,
        campaignId: voisinCampaignId,
        customerId,
      }),
    ).rejects.toThrow('CUSTOMER_NOT_FOUND');
  });

  it('écarte du rapport une ligne historique incohérente', async () => {
    await convert(maison, ownReservationId);
    await prisma.marketingConversion.create({
      data: {
        campaignId,
        customerId,
        reservationId: foreignReservationId,
        conversionType: 'RESERVATION_HONORED',
        conversionKey: randomUUID(),
        attributedAt: when,
      },
    });
    const { attribution: totals } = await rapport(maison);
    expect(totals).toMatchObject({
      visitsHonored: 1,
      activeConversions: 1,
      confirmedRevenue: 40,
    });
  });
});
