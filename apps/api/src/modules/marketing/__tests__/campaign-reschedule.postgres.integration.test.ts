import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../env';
import { rescheduleMarketingCampaign } from '../campaign-reschedule.service';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Aucune file : la tâche est un témoin.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Marketing reschedule integration tests require a local database');
}

const DAY = 86_400_000;
const NOW = new Date('2030-03-11T09:00:00Z');
const PLANNED = new Date('2030-03-12T09:00:00Z');
const LATER = new Date('2030-03-20T09:00:00Z');

describe.skipIf(!run)('Report d’une annonce programmée, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  let restaurantId: string;
  let campaignId: string;
  const ensureJob = vi.fn(async () => undefined);

  beforeEach(async () => {
    // Le budget du jour est commun à tous les restaurants : les autres suites le consomment.
    env.MARKETING_EMAIL_DAILY_BUDGET = 1_000_000;
    ensureJob.mockClear();
    restaurantId = 'report-it-' + randomUUID();
    created.push(restaurantId);
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Maison fictive',
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980002',
        phoneNumber: restaurantId,
      },
    });
    const email = `${restaurantId}@recette.localhost`;
    const customer = await prisma.customer.create({
      data: { restaurantId, phone: `+336${Date.now() % 100_000_000}`, emailNormalized: email },
    });
    await prisma.marketingPermission.create({
      data: {
        restaurantId,
        customerId: customer.id,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
        consentedAt: new Date('2028-01-01'),
      },
    });
    ({ id: campaignId } = await prisma.marketingCampaign.create({
      data: {
        restaurantId,
        name: 'Invitation',
        objective: 'Test',
        channel: 'EMAIL',
        status: 'SCHEDULED',
        subject: 'Invitation',
        bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
        createdByHash: 'x',
        audienceCount: 1,
        scheduledAt: PLANNED,
        audienceMembers: {
          create: {
            customerId: customer.id,
            audienceVersion: 1,
            inclusionReason: 'CHANNEL_OPT_IN',
            capturedAt: NOW,
            snapshot: {},
          },
        },
      },
    }));
  });

  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  const row = () => prisma.marketingCampaign.findUniqueOrThrow({ where: { id: campaignId } });
  const move = async (scheduledAt: Date, over: { updatedAt?: Date; dryRun?: boolean } = {}) =>
    rescheduleMarketingCampaign({
      restaurantId,
      campaignId,
      scheduledAt,
      updatedAt: (await row()).updatedAt,
      ensureJob,
      now: NOW,
      ...over,
    });

  it('la prévision n’écrit rien ; le report change la seule date, et se rejoue sans effet', async () => {
    const before = await row();

    await expect(move(LATER, { dryRun: true })).resolves.toEqual({
      changed: false,
      forecast: { captured: 1, expected: 1, takenByOthers: 0 },
    });
    expect((await row()).updatedAt).toEqual(before.updatedAt);
    expect(ensureJob).not.toHaveBeenCalled();

    await expect(move(LATER)).resolves.toMatchObject({ changed: true });
    expect(await row()).toMatchObject({ status: 'SCHEDULED', scheduledAt: LATER });
    await expect(move(LATER)).resolves.toEqual({ changed: false, forecast: null });
  });

  it('refuse une date plus proche, une version dépassée et une annonce déjà partie', async () => {
    await expect(move(new Date(PLANNED.getTime() - DAY / 24))).rejects.toThrow(
      'CAMPAIGN_RESCHEDULE_EARLIER',
    );
    await expect(move(LATER, { updatedAt: new Date(0) })).rejects.toThrow('CAMPAIGN_CHANGED');
    expect((await row()).scheduledAt).toEqual(PLANNED);

    await prisma.marketingCampaign.update({
      where: { id: campaignId },
      data: { status: 'SENDING' },
    });
    await expect(move(LATER)).rejects.toThrow('CAMPAIGN_NOT_SCHEDULED');
  });

  it('si la tâche ne peut pas être assurée, la date ne change pas', async () => {
    ensureJob.mockRejectedValueOnce(new Error('file indisponible'));

    await expect(move(LATER)).rejects.toThrow('file indisponible');
    expect((await row()).scheduledAt).toEqual(PLANNED);
  });
});
