/**
 * « Reprendre en brouillon » une invitation arrêtée pour son service. Le gérant relit le message ;
 * rien n'est envoyé ni programmé. Le brouillon ne reprend que les personnes à qui rien n'est parti :
 * ni un message accepté, ni un résultat à vérifier. L'originale ne peut être reprise qu'une fois.
 */
import { MarketingCampaignStatus, type MarketingCampaign, type Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import {
  HOLDOUT_INCLUSION_REASON,
  STOPPED_SERVICE_CODES,
  TARGET_SERVICE_RESUMED,
  hashActor,
  messageOutcome,
  validateMarketingTemplate,
} from './marketing-campaign.service';
import { hasServiceEnded } from './service-send-window';

const SUFFIX = ' (reprise)';

export async function resumeStoppedCampaign(args: {
  restaurantId: string;
  campaignId: string;
  /** Absents : le texte approuvé est repris tel quel. */
  subject?: string | null;
  bodyTemplate?: string;
  createdBy?: string;
  now?: Date;
}): Promise<MarketingCampaign> {
  const now = args.now ?? new Date();
  const source = await db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
  });
  if (!source) throw new Error('CAMPAIGN_NOT_FOUND');
  const reason = source.lastErrorCode;
  if (
    source.status !== MarketingCampaignStatus.PAUSED ||
    !(STOPPED_SERVICE_CODES as readonly (string | null)[]).includes(reason)
  ) {
    throw new Error('CAMPAIGN_NOT_RESUMABLE');
  }
  const content = validateMarketingTemplate({
    channel: source.channel,
    subject: args.subject === undefined ? source.subject : args.subject,
    bodyTemplate: args.bodyTemplate ?? source.bodyTemplate,
  });

  const [members, messages, restaurant, visual] = await Promise.all([
    db.campaignAudienceMember.findMany({ where: { campaignId: source.id } }),
    db.campaignMessage.findMany({
      where: { campaignId: source.id },
      select: { customerId: true, status: true, errorCode: true, acceptedAt: true },
    }),
    db.restaurant.findUnique({
      where: { id: args.restaurantId },
      select: { timezone: true },
    }),
    db.marketingCampaignVisual.findUnique({ where: { campaignId: source.id } }),
  ]);
  const reached = new Set(
    messages
      .filter((message) => messageOutcome(message) !== 'notSent')
      .map((message) => message.customerId),
  );
  const kept = members.filter((member) => !reached.has(member.customerId));
  const audienceCount = kept.filter(
    (member) => member.inclusionReason !== HOLDOUT_INCLUSION_REASON,
  ).length;
  if (audienceCount === 0) throw new Error('AUDIENCE_EMPTY');

  // Service encore à venir : le brouillon le vise toujours, avec les mêmes protections.
  const { targetServiceStart: start, targetServiceEnd: end } = source;
  const stillAhead = start && end && !hasServiceEnded({ start, end }, restaurant?.timezone, now);

  return db.$transaction(async (tx) => {
    const claimed = await tx.marketingCampaign.updateMany({
      where: {
        id: source.id,
        restaurantId: args.restaurantId,
        status: MarketingCampaignStatus.PAUSED,
        lastErrorCode: reason,
      },
      data: {
        status: MarketingCampaignStatus.CANCELLED,
        lastErrorCode: TARGET_SERVICE_RESUMED,
        completedAt: now,
      },
    });
    if (claimed.count !== 1) throw new Error('CAMPAIGN_NOT_RESUMABLE');
    const draft = await tx.marketingCampaign.create({
      data: {
        restaurantId: args.restaurantId,
        name: source.name.endsWith(SUFFIX)
          ? source.name
          : source.name.slice(0, 100 - SUFFIX.length) + SUFFIX,
        objective: source.objective,
        channel: source.channel,
        segmentId: source.segmentId,
        eventId: source.eventId,
        status: MarketingCampaignStatus.DRAFT,
        subject: content.subject,
        bodyTemplate: content.bodyTemplate,
        timezone: source.timezone,
        audienceCount,
        targetServiceStart: stillAhead ? start : null,
        targetServiceEnd: stillAhead ? end : null,
        createdByHash: hashActor(args.createdBy),
        ...(visual && {
          visual: {
            create: {
              photoDataUrl: visual.photoDataUrl,
              // Service passé : le grand jour de l'en-tête, que le gérant ne peut pas corriger, tombe.
              ...(visual.house
                ? {
                    house: {
                      ...(visual.house as Prisma.JsonObject),
                      ...(!stillAhead && { day: '' }),
                    },
                  }
                : {}),
            },
          },
        }),
      },
    });
    await tx.campaignAudienceMember.createMany({
      data: kept.map((member) => ({
        campaignId: draft.id,
        customerId: member.customerId,
        audienceVersion: draft.audienceVersion,
        inclusionReason: member.inclusionReason,
        snapshot: member.snapshot as Prisma.InputJsonValue,
        capturedAt: member.capturedAt,
      })),
    });
    return draft;
  });
}
