import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { DelayedError } from 'bullmq';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeAbandonedCampaign,
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';
import { env } from '../../../env';
import { resumeStoppedCampaign } from '../campaign-resume.service';
import { getMarketingCampaignReport } from '../marketing-report.service';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Aucune file, fournisseur simulé.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Marketing send failure integration tests require a local database');
}

const NOW = new Date('2030-03-11T09:00:00Z'); // lundi 11 mars 2030, 10 h à Paris
const accepted = (to: string) => ({
  outcome: 'success',
  provider: 'resend',
  channel: 'email',
  providerMessageId: to,
});
/** Les erreurs telles que `sendEmail` les lève pour une réponse d'erreur de Resend. */
const resend = (statusCode: number | null, name: string, message: string) => () => {
  throw new Error(`Resend API error: ${message}`, { cause: { statusCode, name, message } });
};
const badAddress = resend(422, 'validation_error', 'Invalid `to` field');
const quota = resend(429, 'daily_quota_exceeded', 'You have reached your daily email quota');
const timeout = () => {
  throw new Error('resend.emails.send timed out');
};

describe.skipIf(!run)('Pannes à l’envoi, reprise et compteurs, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  let restaurantId: string;
  /** Adresses pour lesquelles le fournisseur a été appelé. */
  let calls: string[];
  let provider: (to: string, call: number) => unknown;
  let serial = 0;

  const deps: MarketingCampaignWorkerDependencies = {
    db: prisma,
    sendEmail: (async ({ to }: { to: string }) => {
      calls.push(to);
      return provider(to, calls.length) ?? accepted(to);
    }) as never,
    sendSms: vi.fn() as never,
    sendWhatsApp: vi.fn() as never,
    createUnsubscribeToken: async () => 'jeton',
    sendsEnabled: true,
    marketingEmailFrom: 'invitations@recette.localhost',
    now: () => new Date(),
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    // Le quota du jour est commun, et ses places restent prises après le nettoyage des campagnes.
    env.MARKETING_EMAIL_DAILY_BUDGET = 1_000_000;
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'o'.repeat(40));
    calls = [];
    provider = () => undefined;
    restaurantId = 'panne-it-' + randomUUID();
    created.push(restaurantId);
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Maison fictive',
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980000',
        phoneNumber: restaurantId,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.marketingFrequencyWindow.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  async function campaign(count: number) {
    const members = [];
    for (let i = 0; i < count; i++) {
      const { id } = await prisma.customer.create({
        data: {
          restaurantId,
          phone: `+3363996${String(serial).padStart(4, '0')}`,
          emailNormalized: `p${serial++}@recette.localhost`,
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
        status: 'READY',
        subject: 'Invitation',
        bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
        createdByHash: 'x',
        audienceCount: count,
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

  const job = (campaignId: string) => ({
    id: campaignId,
    data: { campaignId, restaurantId },
    moveToDelayed: vi.fn(),
    finishedOn: 1,
  });
  const send = (campaignId: string) => processMarketingCampaignJob(job(campaignId) as never, deps);

  /** État lisible : statut, motif, compteurs de la campagne et du rapport. */
  async function state(campaignId: string) {
    const row = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: campaignId } });
    const { delivery, audience } = await getMarketingCampaignReport({ restaurantId, campaignId });
    return {
      status: row.status,
      reason: row.lastErrorCode,
      accepted: row.acceptedCount,
      failed: row.failedCount,
      pending: delivery.pending,
      excluded: audience.excludedBeforeSend,
    };
  }

  /** Reprend puis envoie avec un fournisseur rétabli ; rend les adresses appelées à la reprise. */
  async function resumeAndSend(campaignId: string) {
    const draft = await resumeStoppedCampaign({ restaurantId, campaignId });
    await prisma.marketingCampaign.update({ where: { id: draft.id }, data: { status: 'READY' } });
    provider = () => undefined;
    const before = calls.length;
    await send(draft.id);
    return calls.slice(before);
  }

  it('une adresse refusée : les autres partent, rien à reprendre', async () => {
    const id = await campaign(5);
    provider = (_to, call) => (call === 2 ? badAddress() : undefined);

    await send(id);

    expect(calls).toHaveLength(5);
    expect(await state(id)).toMatchObject({
      status: 'FAILED',
      accepted: 4,
      failed: 1,
      pending: 0,
    });
    await expect(resumeStoppedCampaign({ restaurantId, campaignId: id })).rejects.toThrow(
      'CAMPAIGN_NOT_RESUMABLE',
    );
  });

  it.each([
    ['un refus définitif du fournisseur (quota)', quota, 8],
    ['un résultat inconnu (délai dépassé)', timeout, 5],
  ])(
    '%s répété : suspendue après trois échecs, reprise sans doublon',
    async (_cas, failure, resumable) => {
      const id = await campaign(8);
      provider = () => failure();

      await send(id);

      expect(calls).toHaveLength(3);
      expect(await state(id)).toMatchObject({
        status: 'PAUSED',
        reason: 'TARGET_SERVICE_SEND_INTERRUPTED',
        accepted: 0,
        failed: 3,
        pending: 5,
      });
      const first = [...calls];
      const again = await resumeAndSend(id);
      expect(again).toHaveLength(resumable);
      // Un refus certain est repris ; un résultat inconnu ne l'est jamais.
      expect(again.filter((to) => first.includes(to))).toHaveLength(resumable - 5);
    },
  );

  it('registre des désinscriptions illisible : rien ne part, suspendue, reprise complète', async () => {
    const id = await campaign(3);
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', '');

    await expect(send(id)).rejects.toThrow('OPT_OUT_REGISTER_UNAVAILABLE');
    await closeAbandonedCampaign(job(id) as never, prisma); // la file n'a plus d'essai

    expect(calls).toHaveLength(0);
    expect(await state(id)).toMatchObject({ status: 'PAUSED', failed: 0, pending: 3, excluded: 0 });
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'o'.repeat(40));
    expect(await resumeAndSend(id)).toHaveLength(3);
  });

  it('heure d’envoi passée pendant le départ : suspendue, le reste se reprend', async () => {
    const id = await campaign(4);
    provider = () => {
      vi.setSystemTime(new Date('2030-03-11T21:30:00Z'));
    };

    await send(id);

    expect(await state(id)).toMatchObject({
      status: 'PAUSED',
      reason: 'CAMPAIGN_OUTSIDE_HOURS',
      accepted: 1,
      pending: 3,
    });
    vi.setSystemTime(new Date(NOW.getTime() + 86_400_000));
    const first = calls[0];
    const again = await resumeAndSend(id);
    expect(again).toHaveLength(3);
    expect(again).not.toContain(first);
  });

  it('processus arrêté après avoir réservé un message : la campagne finit par se clore', async () => {
    const id = await campaign(2);
    const members = await prisma.campaignAudienceMember.findMany({ where: { campaignId: id } });
    await prisma.marketingCampaign.update({ where: { id }, data: { status: 'SENDING' } });
    await prisma.campaignMessage.create({
      data: {
        campaignId: id,
        audienceMemberId: members[0]!.id,
        customerId: members[0]!.customerId,
        channel: 'EMAIL',
        status: 'SENDING',
        idempotencyKey: randomUUID(),
        updatedAt: new Date(), // l'horloge simulée, pas celle du moteur
      },
    });
    const replayed = job(id);

    await expect(
      processMarketingCampaignJob(replayed as never, deps, 'verrou'),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(replayed.moveToDelayed).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(1);

    vi.setSystemTime(new Date(replayed.moveToDelayed.mock.calls[0]![0] as number));
    await processMarketingCampaignJob(replayed as never, deps, 'verrou');

    expect(calls).toHaveLength(1);
    expect(await state(id)).toMatchObject({
      status: 'FAILED',
      reason: 'STALE_CLAIM_MANUAL_REVIEW',
      accepted: 1,
      failed: 1,
      pending: 0,
    });
  });
});
