/**
 * « Reprendre en brouillon » une invitation arrêtée pour son service. Le gérant relit le message ;
 * rien n'est envoyé ni programmé. Le brouillon ne reprend que les personnes à qui rien n'est parti :
 * ni un message accepté, ni un résultat à vérifier. L'originale ne peut être reprise qu'une fois.
 * Il garde le service visé, même passé : le lancement attend alors un nouveau service, relu.
 */
import { reviseSnapshot, withPhoto } from '@suppernote/shared';
import { MarketingCampaignStatus, type MarketingCampaign, type Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import { versionedHouse } from './house/house-mail-state';
import {
  HOLDOUT_INCLUSION_REASON,
  RESUMED_FROM,
  STOPPED_SERVICE_CODES,
  TARGET_SERVICE_RESUMED,
  hashActor,
  messageOutcome,
  validateMarketingTemplate,
} from './marketing-campaign.service';
import { hasServiceEnded } from './service-send-window';

const SUFFIX = ' (reprise)';

/** Service encore à venir : l'en-tête garde son jour. */
function isStillAhead(
  { targetServiceStart: start, targetServiceEnd: end }: MarketingCampaign,
  timezone: string | null | undefined,
  now: Date,
) {
  return Boolean(start && end && !hasServiceEnded({ start, end }, timezone, now));
}

/** Photo et habillage tels que le brouillon les reprendra. */
function carriedVisual(
  visual: { photoDataUrl: string | null; house: Prisma.JsonValue },
  stillAhead: boolean,
) {
  const versioned = versionedHouse(visual.house);
  if (versioned) {
    // Le brouillon repris demande sa propre relecture ; ses faits suivront le nouveau service.
    const { review: _review, ...house } = versioned;
    return { photoDataUrl: visual.photoDataUrl, house: house as Prisma.JsonObject };
  }
  return {
    photoDataUrl: visual.photoDataUrl,
    // Service passé : le grand jour de l'en-tête, que le gérant ne peut pas corriger, tombe.
    house: visual.house
      ? { ...(visual.house as Prisma.JsonObject), ...(!stillAhead && { day: '' }) }
      : null,
  };
}

/** Le titre et la photo choisis à la reprise entrent dans l'habillage, sans le reste. */
function dressedForResume(
  house: Prisma.JsonObject | null,
  { headline, photo }: { headline?: string; photo?: string | null },
) {
  const versioned = versionedHouse(house);
  if (!versioned) return house && { ...house, ...(headline && { headline }) };
  const retitled = headline ? reviseSnapshot(versioned, { subject: headline }) : versioned;
  return photo === undefined ? retitled : withPhoto(retitled, !!photo);
}

/** Ce que la relecture montre avant de reprendre ; `null` sans photo ni habillage. */
export async function resumeVisual(args: { restaurantId: string; campaignId: string; now?: Date }) {
  const source = await db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
  });
  if (!source) throw new Error('CAMPAIGN_NOT_FOUND');
  const [restaurant, visual] = await Promise.all([
    db.restaurant.findUnique({ where: { id: args.restaurantId }, select: { timezone: true } }),
    db.marketingCampaignVisual.findUnique({ where: { campaignId: source.id } }),
  ]);
  return (
    visual &&
    carriedVisual(visual, isStillAhead(source, restaurant?.timezone, args.now ?? new Date()))
  );
}

export async function resumeStoppedCampaign(args: {
  restaurantId: string;
  campaignId: string;
  /** Absents : le texte approuvé est repris tel quel. */
  subject?: string | null;
  bodyTemplate?: string;
  /** Titre de l'en-tête ; absent, il est repris. */
  headline?: string;
  /** `null` retire la photo ; absente, elle est reprise. */
  photo?: string | null;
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

  const carried = visual && carriedVisual(visual, isStillAhead(source, restaurant?.timezone, now));
  const house = carried && dressedForResume(carried.house, args);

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
        targetServiceStart: source.targetServiceStart,
        targetServiceEnd: source.targetServiceEnd,
        createdByHash: hashActor(args.createdBy),
        ...(carried && {
          visual: {
            create: {
              photoDataUrl: args.photo === undefined ? carried.photoDataUrl : args.photo,
              ...(house && { house }),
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
        snapshot: {
          ...(member.snapshot as Prisma.JsonObject | null),
          [RESUMED_FROM]: source.id,
        },
        capturedAt: member.capturedAt,
      })),
    });
    return draft;
  });
}
