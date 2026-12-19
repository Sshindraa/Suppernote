import { Worker } from 'bullmq';
import { redisQueue } from '../../redis/client';
import { db } from '../../db/client';
import { selectVipReactivation } from '../../../modules/marketing/vip-reactivation';
import { setupWorkerListeners, jobLogger } from './helper';

/**
 * Worker pour la réactivation des VIPs dormants.
 *
 * Canal : e-mail uniquement, une fois par absence après validation.
 *
 * Jobs :
 * 1. { kind: 'scan' } — Cron hebdo (lundi 10h). Pour chaque restaurant, scanne
 *    les VIPs dont la dernière visite honorée date de 90 à 180 jours, crée une campaign PENDING.
 * 2. { kind: 'send', campaignId } — legacy payload conservé pour drainer les
 *    jobs déjà présents. Il ne contacte plus le provider : la route dashboard
 *    migre d'abord vers MarketingCampaign, puis la file marketing gouvernée
 *    applique consentement, suppression, fréquence et désinscription.
 */

interface ReactivationJobData {
  kind: 'scan' | 'send';
  campaignId?: string;
}

export const reactivationWorker = new Worker(
  'reactivation',
  async (job) => {
    const log = jobLogger(job);
    const data = job.data as ReactivationJobData;

    if (data.kind === 'scan') {
      const now = new Date();

      const restaurants = await db.restaurant.findMany({
        select: { id: true },
        where: {
          onboardingDone: true,
          customers: { some: { isVip: true, archivedAt: null, mergedIntoId: null } },
        },
      });
      const automatedRestaurants = new Set(
        (
          (await db.marketingAutomation.findMany({
            where: { enabled: true, type: 'DORMANT' },
            select: { restaurantId: true },
          })) ?? []
        ).map((automation) => automation.restaurantId),
      );

      let campaignsCreated = 0;

      for (const restaurant of restaurants) {
        // Once the governed DORMANT automation is enabled, it owns dormant
        // customer selection. Keeping the legacy scan idle avoids creating a
        // second snapshot for the same restaurant during the transition.
        if (automatedRestaurants.has(restaurant.id)) continue;
        // Éviter de créer une campaign si une PENDING existe déjà
        const existing = await db.reactivationCampaign.findFirst({
          where: {
            restaurantId: restaurant.id,
            status: 'PENDING',
          },
        });
        if (existing) continue;
        const { customers } = await selectVipReactivation({ restaurantId: restaurant.id, now });
        if (!customers.length) continue;
        const dormantVips = customers.map((customer) => customer.id);

        await db.reactivationCampaign.create({
          data: {
            restaurantId: restaurant.id,
            customerIds: dormantVips,
          },
        });
        campaignsCreated++;
        log.info(
          { restaurantId: restaurant.id, vipCount: dormantVips.length },
          'reactivation campaign created',
        );
      }

      log.info({ campaignsCreated }, 'reactivation scan complete');
      return { campaignsCreated };
    }

    if (data.kind === 'send' && data.campaignId) {
      const campaign = await db.reactivationCampaign.findUniqueOrThrow({
        where: { id: data.campaignId },
        select: {
          id: true,
          status: true,
          marketingCampaignId: true,
        },
      });

      if (campaign.marketingCampaignId) {
        log.warn(
          { campaignId: campaign.id, marketingCampaignId: campaign.marketingCampaignId },
          'legacy reactivation job already migrated; governed campaign owns delivery',
        );
        return { migrated: true, marketingCampaignId: campaign.marketingCampaignId };
      }
      log.error(
        { campaignId: campaign.id, status: campaign.status },
        'legacy reactivation send blocked: migration required before provider access',
      );
      return { migrated: false, blocked: 'MIGRATION_REQUIRED' };
    }
  },
  { connection: redisQueue, concurrency: 3 },
);

setupWorkerListeners(reactivationWorker);
