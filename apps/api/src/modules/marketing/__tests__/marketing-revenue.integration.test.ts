import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@prisma/client');

// Base locale jetable uniquement.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Revenue integration tests require a local database');
}

describe.skipIf(!run)('Revenu attribué sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const restaurantId = randomUUID();
  const where = { restaurantId };
  const when = new Date('2000-01-10T19:00:00.000Z');
  const campaigns: string[] = [];
  let report: typeof import('../marketing-report.service');

  beforeAll(async () => {
    report = await import('../marketing-report.service');
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Restaurant test',
        openingHours: {},
        managerEmail: restaurantId + '@example.test',
        managerPhone: '+33600000000',
        phoneNumber: '+337' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
      },
    });
    const customer = await prisma.customer.create({
      data: { restaurantId, phone: '+33600000001' },
    });
    const reservation = async (isTest = false) =>
      prisma.reservation.create({
        data: {
          restaurantId,
          startsAt: when,
          reservedAt: when,
          customerName: 'Fictif',
          customerPhone: '+33600000000',
          partySize: 2,
          isTest,
        },
      });
    // Deux tables partagent un ticket de 100 € ; une réservation d'essai a le sien.
    const [a, b, essai] = [await reservation(), await reservation(), await reservation(true)];
    const connection = await prisma.posConnection.create({
      data: {
        restaurantId,
        provider: 'fictif',
        externalLocationId: restaurantId,
        credentialReference: 'fictif',
      },
    });
    const ticket = async (externalId: string, total: number, reservationIds: string[]) => {
      const check = await prisma.posCheck.create({
        data: {
          restaurantId,
          connectionId: connection.id,
          externalId,
          rawPayloadHash: externalId,
          openedAt: when,
          closedAt: when,
          subtotal: total,
          tax: 0,
          total,
          currency: 'EUR',
        },
      });
      for (const reservationId of reservationIds) {
        await prisma.reservationCheckMatch.create({
          data: {
            restaurantId,
            reservationId,
            posCheckId: check.id,
            status: 'MATCHED',
            method: 'test',
            confidence: 1,
          },
        });
      }
    };
    await ticket('partage', 100, [a.id, b.id]);
    await ticket('essai', 999, [essai.id]);
    for (const [name, reservations] of [
      ['une', [a.id, essai.id]],
      ['deux', [a.id, b.id]],
    ] as const) {
      const campaign = await prisma.marketingCampaign.create({
        data: {
          restaurantId,
          name,
          objective: 'essai',
          channel: 'EMAIL',
          bodyTemplate: 'Bonjour',
          createdByHash: 'essai',
        },
      });
      campaigns.push(campaign.id);
      for (const reservationId of reservations) {
        await prisma.marketingConversion.create({
          data: {
            campaignId: campaign.id,
            customerId: customer.id,
            reservationId,
            conversionType: 'RESERVATION_HONORED',
            conversionKey: randomUUID(),
            attributedAt: when,
          },
        });
      }
    }
  });

  afterAll(async () => {
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.reservationCheckMatch.deleteMany({ where });
    await prisma.posCheck.deleteMany({ where });
    await prisma.posConnection.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
    await prisma.$disconnect();
  });

  it('compte un ticket partagé une seule fois dans le total de toutes les campagnes', async () => {
    for (const campaignId of campaigns) {
      const { attribution } = await report.getMarketingCampaignReport({ restaurantId, campaignId });
      expect(attribution.revenueCoverage.amount).toBe(100);
    }
    expect(await report.getMarketingRevenueSummary({ restaurantId })).toEqual({
      visits: 2,
      pricedVisits: 2,
      amount: 100,
      collectedAmount: 100,
      status: 'COMPLETE',
    });
  });
});
