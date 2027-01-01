import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../env';
import { sendEmail } from '../../../shared/email';
import {
  dayWindow,
  sendInMarketingSlot,
  sendMarketingCampaignTest,
} from '../marketing-campaign.service';
import {
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';
import { requestReplyAddress } from '../reply-address.service';

vi.unmock('@prisma/client');
vi.mock('../../../shared/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../shared/email')>()),
  sendEmail: vi.fn(),
}));

// Base jetable DÉDIÉE : le plafond est commun à toute la plateforme, ces essais le comptent à l'unité et
// vident la table des places. Aucun e-mail ne part, le fournisseur est simulé.
const url = process.env.MARKETING_QUOTA_TEST_DATABASE_URL;
if (url) {
  if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
    throw new Error('Marketing quota tests require a local database');
  }
  if (process.env.DATABASE_URL !== url) {
    throw new Error('DATABASE_URL must be the dedicated marketing quota database');
  }
}

const NOW = new Date('2030-03-11T09:00:00Z'); // lundi 11 mars 2030, 10 h à Paris
const DAY = dayWindow(NOW).start;

describe.skipIf(!url)('Plafond des e-mails marketing, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  const budget = env.MARKETING_EMAIL_DAILY_BUDGET;
  const from = env.MARKETING_EMAIL_FROM;
  /** Appels reçus par le fournisseur simulé. */
  let calls: number;
  let answer: () => unknown;

  const provider = async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    calls++;
    return answer();
  };

  const deps: MarketingCampaignWorkerDependencies = {
    db: prisma,
    sendEmail: provider as never,
    sendSms: vi.fn() as never,
    sendWhatsApp: vi.fn() as never,
    createUnsubscribeToken: async () => 'jeton',
    sendsEnabled: true,
    marketingEmailFrom: 'invitations@recette.localhost',
    now: () => new Date(),
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    env.MARKETING_EMAIL_DAILY_BUDGET = 40;
    env.MARKETING_EMAIL_FROM = 'news@recette.localhost';
    vi.stubEnv('MARKETING_SENDS_ENABLED', 'true');
    vi.stubEnv('MARKETING_SENDS_ALL_RESTAURANTS', 'true');
    vi.stubEnv('MARKETING_RECIPIENT_ALLOWLIST', '');
    vi.stubEnv('MARKETING_PILOT_ENABLED', '');
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'o'.repeat(40));
    calls = 0;
    answer = () => ({ outcome: 'success', provider: 'resend', channel: 'email' });
    vi.mocked(sendEmail)
      .mockReset()
      .mockImplementation(provider as never);
    await prisma.marketingEmailSlot.deleteMany();
  });

  afterEach(async () => {
    await cleanup();
    env.MARKETING_EMAIL_DAILY_BUDGET = budget;
    env.MARKETING_EMAIL_FROM = from;
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  afterAll(() => prisma.$disconnect());

  async function cleanup() {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.marketingFrequencyWindow.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.marketingEmailSlot.deleteMany();
  }

  /** `count` places déjà prises aujourd'hui. */
  const take = (count: number) =>
    prisma.marketingEmailSlot.createMany({
      data: Array.from({ length: count }, () => ({ key: randomUUID(), day: DAY })),
    });
  const taken = () => prisma.marketingEmailSlot.count({ where: { day: DAY } });

  async function restaurant() {
    const id = 'quota-it-' + randomUUID();
    created.push(id);
    await prisma.restaurant.create({
      data: {
        id,
        slug: id,
        name: 'Maison fictive',
        openingHours: {},
        managerEmail: 'gerant@maison-essai.fr',
        managerPhone: '+33639980000',
        phoneNumber: id,
      },
    });
    return id;
  }

  async function campaign(restaurantId: string, recipients: number, status: 'DRAFT' | 'READY') {
    const members = [];
    for (let i = 0; i < recipients; i++) {
      const { id } = await prisma.customer.create({
        data: {
          restaurantId,
          phone: `+3363997${String(i).padStart(4, '0')}`,
          emailNormalized: `q${i}-${randomUUID()}@recette.localhost`,
          name: 'Fictif',
        },
      });
      await prisma.marketingPermission.create({
        data: {
          restaurantId,
          customerId: id,
          channel: 'EMAIL',
          status: 'OPTED_IN',
          source: 'INTEGRATION_TEST',
          consentedAt: new Date('2028-01-01'),
        },
      });
      members.push(id);
    }
    const { id } = await prisma.marketingCampaign.create({
      data: {
        restaurantId,
        name: 'Invitation',
        objective: 'Test',
        channel: 'EMAIL',
        status,
        subject: 'Invitation',
        bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
        createdByHash: 'x',
        audienceCount: recipients,
        audienceMembers: {
          create: members.map((customerId) => ({
            customerId,
            audienceVersion: 1,
            inclusionReason: 'CHANNEL_OPT_IN',
            capturedAt: NOW,
            snapshot: {},
          })),
        },
      },
    });
    return id;
  }

  const link = (restaurantId: string) =>
    requestReplyAddress({
      restaurantId,
      email: 'reponses@maison-essai.fr',
      checkAddress: async () => null,
    });
  const managerTest = (restaurantId: string, campaignId: string) =>
    sendMarketingCampaignTest({ restaurantId, campaignId });
  const work = (restaurantId: string, campaignId: string) =>
    processMarketingCampaignJob(
      {
        id: campaignId,
        data: { campaignId, restaurantId },
        moveToDelayed: vi.fn(),
        finishedOn: 1,
      } as never,
      deps,
    );

  it('témoin : à 39 sur 40, un test part, le lien suivant est refusé sans rien écrire', async () => {
    const a = await restaurant();
    const id = await campaign(a, 1, 'DRAFT');
    await take(39);

    await managerTest(a, id);
    await expect(link(a)).rejects.toThrow('REPLY_ADDRESS_BUDGET_EXCEEDED');

    expect(calls).toBe(1);
    expect(await taken()).toBe(40);
    const row = await prisma.restaurantReplyAddress.findUniqueOrThrow({
      where: { restaurantId: a },
    });
    expect(row).toMatchObject({ sentAt: null, pendingEmail: null, sentCount: 0 });
  });

  it.each(['deux tests', 'test et lien', 'deux liens de maisons distinctes'])(
    'à 39 sur 40, %s en même temps : un seul part',
    async (label) => {
      const [a, b] = [await restaurant(), await restaurant()];
      const id = await campaign(a, 1, 'DRAFT');
      await take(39);

      const both = {
        'deux tests': () => [managerTest(a, id), managerTest(a, id)],
        'test et lien': () => [managerTest(a, id), link(a)],
        'deux liens de maisons distinctes': () => [link(a), link(b)],
      }[label]!();
      const results = await Promise.allSettled(both);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({
        reason: { message: expect.stringContaining('BUDGET_EXCEEDED') },
      });
      expect(calls).toBe(1);
      expect(await taken()).toBe(40);
    },
  );

  it('vingt demandes en même temps pour cinq places : cinq appels au fournisseur', async () => {
    await take(35);

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        sendInMarketingSlot({ key: randomUUID(), now: new Date() }, provider),
      ),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(calls).toBe(5);
    expect(await taken()).toBe(40);
  });

  it('réponse incertaine : la place reste prise, même pour un autre processus', async () => {
    const key = randomUUID();
    const lost = async () => {
      throw new Error('resend.emails.send timed out');
    };
    await expect(sendInMarketingSlot({ key, now: new Date() }, lost)).rejects.toThrow('timed out');

    // Redémarrage : une connexion neuve lit la place, et la même tentative ne repart pas.
    const restarted = new PrismaClient();
    try {
      expect(await restarted.marketingEmailSlot.count({ where: { key } })).toBe(1);
      await expect(
        sendInMarketingSlot({ key, now: new Date(), client: restarted }, provider),
      ).rejects.toThrow('PROVIDER_RESULT_UNKNOWN');
    } finally {
      await restarted.$disconnect();
    }
    expect(calls).toBe(0);
  });

  it.each([
    ['refus 422', { statusCode: 422, name: 'validation_error' }, 0],
    ['quota 429', { statusCode: 429, name: 'daily_quota_exceeded' }, 0],
    ['panne 500', { statusCode: 500, name: 'application_error' }, 1],
    ['réseau coupé', { statusCode: null, name: 'application_error' }, 1],
  ])('%s chez le fournisseur : %s place gardée', async (_, cause, kept) => {
    const refused = async () => {
      throw new Error('Resend API error: refused', { cause });
    };
    await expect(
      sendInMarketingSlot({ key: randomUUID(), now: new Date() }, refused),
    ).rejects.toThrow('Resend API error');
    expect(await taken()).toBe(kept);
  });

  it('campagne : le plafond atteint en route suspend, le reste attend sans être consommé', async () => {
    const a = await restaurant();
    const id = await campaign(a, 5, 'READY');
    await take(37);

    await work(a, id);

    expect(calls).toBe(3);
    expect(await taken()).toBe(40);
    expect(await prisma.marketingCampaign.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'PAUSED',
      lastErrorCode: 'MARKETING_DAILY_BUDGET_EXCEEDED',
      acceptedCount: 3,
      failedCount: 0,
    });
    expect(
      await prisma.campaignMessage.count({ where: { campaignId: id, status: 'PENDING' } }),
    ).toBe(2);
    const windows = await prisma.marketingFrequencyWindow.aggregate({
      where: { restaurantId: a },
      _sum: { sendCount: true },
    });
    expect(windows._sum.sendCount).toBe(3);
  });

  it('deux campagnes en même temps pour quatre places : quatre appels', async () => {
    const [a, b] = [await restaurant(), await restaurant()];
    const ids = [await campaign(a, 5, 'READY'), await campaign(b, 5, 'READY')];
    await take(36);

    await Promise.all([work(a, ids[0]!), work(b, ids[1]!)]);

    expect(calls).toBe(4);
    expect(await taken()).toBe(40);
  });
});
