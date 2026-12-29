/**
 * Reporter une annonce programmée sans jamais la déprogrammer : une seule écriture en base. La tâche
 * déjà en file se réveille à l'ancienne heure, voit la nouvelle date et se repousse elle-même. Tout
 * refus laisse donc la programmation initiale intacte.
 */
import { MarketingCampaignStatus as Status, MarketingChannel } from '@prisma/client';
import { db } from '../../shared/db/client';
import { PILOT_GAP_HOURS } from '../marketing-arbiter/pressure';
import {
  HOLDOUT_INCLUSION_REASON,
  assertCampaignCanLaunch,
  assertDailyEmailBudget,
  usesReservationLink,
} from './marketing-campaign.service';
import { avoidRuleFor, checkRecipientEligibility } from './recipient-eligibility';
import { targetServiceCheck } from './service-send-window';

/** Prévision, pas promesse : les destinataires sont revérifiés au départ. */
export type RescheduleForecast = {
  captured: number;
  expected: number;
  /** Déjà prévus par une autre annonce programmée dans les sept jours qui précèdent. */
  takenByOthers: number;
};

export async function rescheduleMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
  scheduledAt: Date;
  /** La version que le gérant a relue. */
  updatedAt: Date;
  /** Calculer la prévision et les refus sans rien écrire. */
  dryRun?: boolean;
  /** Garantit qu'une tâche existe avant d'écrire : sans elle, rien ne change. */
  ensureJob: () => Promise<void>;
  now?: Date;
}): Promise<{ changed: boolean; forecast: RescheduleForecast | null }> {
  const { restaurantId, campaignId, scheduledAt } = args;
  const now = args.now ?? new Date();
  const campaign = await db.marketingCampaign.findFirst({
    where: { id: campaignId, restaurantId },
    include: {
      segment: { select: { systemKey: true } },
      audienceMembers: {
        where: { inclusionReason: { not: HOLDOUT_INCLUSION_REASON } },
        select: { customerId: true, snapshot: true },
      },
      restaurant: {
        select: {
          slug: true,
          timezone: true,
          openingHours: true,
          closures: true,
          siteStatus: true,
          publishedAt: true,
          agenticOptIn: true,
          exposureSettings: { select: { minLeadTimeMinutes: true, connectPublished: true } },
        },
      },
    },
  });
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (campaign.status !== Status.SCHEDULED || !campaign.scheduledAt) {
    throw new Error('CAMPAIGN_NOT_SCHEDULED');
  }
  // Rejouer la même demande ne change rien.
  if (campaign.scheduledAt.getTime() === scheduledAt.getTime()) {
    if (!args.dryRun) await args.ensureJob();
    return { changed: false, forecast: null };
  }
  if (campaign.updatedAt.getTime() !== args.updatedAt.getTime()) {
    throw new Error('CAMPAIGN_CHANGED');
  }
  // Seulement vers plus tard : avancer exigerait de toucher à la file, avec un instant sans garantie.
  if (scheduledAt <= campaign.scheduledAt || scheduledAt <= now) {
    throw new Error('CAMPAIGN_RESCHEDULE_EARLIER');
  }
  await assertCampaignCanLaunch(campaign, scheduledAt);
  const { targetServiceStart: start, targetServiceEnd: end } = campaign;
  if (start && end) {
    const stop = targetServiceCheck(
      { start, end },
      campaign.restaurant,
      usesReservationLink(campaign.bodyTemplate),
    ).stop(scheduledAt);
    if (stop) throw new Error(stop);
  }

  const { selectionGoal: goal, segmentKey } = (campaign.audienceMembers[0]?.snapshot ?? {}) as {
    selectionGoal?: unknown;
    segmentKey?: string;
  };
  const eligibility = await checkRecipientEligibility({
    restaurantId,
    channel: campaign.channel,
    customerIds: campaign.audienceMembers.map((m) => m.customerId),
    sendAt: scheduledAt,
    moment: 'SEND',
    campaignId,
    targetServiceStart: start,
    avoid: avoidRuleFor({
      goal,
      objective: campaign.objective,
      segmentKey: campaign.segment?.systemKey ?? segmentKey,
      fill: !goal && Boolean(start) && !campaign.segmentId,
    }),
    now,
  });
  const taken = await db.campaignAudienceMember.findMany({
    where: {
      customerId: { in: eligibility.eligible },
      inclusionReason: { not: HOLDOUT_INCLUSION_REASON },
      campaign: {
        restaurantId,
        id: { not: campaignId },
        status: Status.SCHEDULED,
        scheduledAt: {
          gt: new Date(scheduledAt.getTime() - PILOT_GAP_HOURS * 3_600_000),
          lte: scheduledAt,
        },
      },
    },
    select: { customerId: true },
    distinct: ['customerId'],
  });
  const forecast = {
    captured: campaign.audienceMembers.length,
    expected: eligibility.eligible.length - taken.length,
    takenByOthers: taken.length,
  };
  if (args.dryRun) return { changed: false, forecast };
  if (forecast.expected < 1) throw new Error('AUDIENCE_EMPTY');

  await args.ensureJob();
  await db.$transaction(async (tx) => {
    if (campaign.channel === MarketingChannel.EMAIL) {
      await assertDailyEmailBudget(tx, campaign.audienceCount, scheduledAt, campaign.id);
    }
    const { count } = await tx.marketingCampaign.updateMany({
      where: { id: campaignId, restaurantId, status: Status.SCHEDULED, updatedAt: args.updatedAt },
      data: { scheduledAt, lastErrorCode: null },
    });
    if (count !== 1) throw new Error('CAMPAIGN_CHANGED');
  });
  return { changed: true, forecast };
}
