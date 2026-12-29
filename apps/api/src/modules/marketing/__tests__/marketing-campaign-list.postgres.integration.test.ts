import { randomUUID } from 'node:crypto';
import { PrismaClient, type MarketingCampaignStatus } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { listMarketingCampaigns } from '../marketing-campaign.service';

vi.unmock('@prisma/client');

// Base locale jetable uniquement.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Marketing campaign list integration tests require a local database');
}

describe.skipIf(!run)('Liste des annonces par périmètre, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const restaurantId = 'liste-it-' + randomUUID();

  afterAll(async () => {
    await prisma.marketingCampaign.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
    await prisma.$disconnect();
  });

  it('rend toutes les annonces en cours, et l’historique entier page par page', async () => {
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Maison fictive',
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980001',
        phoneNumber: restaurantId,
      },
    });
    const create = (status: MarketingCampaignStatus, count: number) =>
      prisma.marketingCampaign.createMany({
        data: Array.from({ length: count }, (_, i) => ({
          restaurantId,
          name: `${status} ${i}`,
          objective: 'Test',
          channel: 'EMAIL' as const,
          status,
          bodyTemplate: 'Bonjour',
          createdByHash: 'x',
          // La même date pour toutes : l'ordre des pages doit tenir sur l'identifiant.
          createdAt: new Date('2026-01-01T00:00:00Z'),
        })),
      });
    await create('DRAFT', 3);
    await create('SENT', 25);

    const open = await listMarketingCampaigns({ restaurantId, scope: 'open' });
    expect(open.map((c) => c.status)).toEqual(['DRAFT', 'DRAFT', 'DRAFT']);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listMarketingCampaigns({
        restaurantId,
        scope: 'closed',
        limit: 10,
        cursor,
      });
      seen.push(...page.map((c) => c.id));
      cursor = page.length === 10 ? page[9]!.id : undefined;
    } while (cursor);
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });
});
