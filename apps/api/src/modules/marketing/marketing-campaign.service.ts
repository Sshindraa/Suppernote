import {
  type HouseMail,
  type HouseSnapshot,
  reviseSnapshot,
  staleInvitation,
} from '@suppernote/shared';
import {
  HOUSE_MAIL_OUTDATED,
  followFreeAnnouncement,
  versionedHouse,
} from './house/house-mail-state';
import { CardCheckError, cardIssue } from './card-check';
import { PHOTO_RIGHTS, photoAllowed, PhotoRightsError } from './photo-rights';
import { bookingOnline } from './house/house.service';
import { createHash, randomUUID } from 'node:crypto';
import {
  MarketingCampaignStatus,
  MarketingChannel,
  MarketingConversionType,
  MarketingMessageStatus,
  Prisma,
  type MarketingCampaign,
} from '@prisma/client';
import { env } from '../../env';
import { db } from '../../shared/db/client';
import {
  compileCustomerSegmentWhere,
  parseCustomerSegmentDefinition,
} from '../customers/customer-segment.service';
import type { ServiceWindow } from './fill-forecast';
import { composeMarketingEmail } from './marketing-email';
import { marketingPilot, outsideMarketingPilot } from './marketing-pilot';
import { hasServiceEnded } from './service-send-window';
import { buildMarketingUnsubscribeUrl } from './marketing-unsubscribe.service';
import { loadOptedOutCustomerIds } from './marketing-opt-out.service';
import {
  loadLegacyMarketingOptIns,
  resolveMarketingPermission,
  type MarketingChannelCode,
} from './marketing-permission.service';
import { countSmsSegments, countSmsUnits } from '../usage/messaging-usage.service';
import { SERVICE_SPLIT_HOUR } from '../companion/tonight';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import { resolveUsageTariff } from '../usage/usage-tariff.service';
import { sendEmail } from '../../shared/email';
import { logger } from '../../shared/logger/pino';
import { classifyNotificationError } from '../../shared/queue/notification-idempotency';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';
import {
  assertReplyAddressReady,
  REPLY_ADDRESS_UNVERIFIED,
  REPLY_ADDRESS_USAGE_SOURCE,
  verifiedReplyAddress,
} from './reply-address';

export const CAMPAIGN_CHANNELS = ['SMS', 'EMAIL', 'WHATSAPP'] as const;
export const MAX_CAMPAIGN_AUDIENCE = 10_000;
export const MAX_SENDS_PER_FREQUENCY_WINDOW = 3;
export const HOLDOUT_INCLUSION_REASON = 'HOLDOUT';

const ALLOWED_TEMPLATE_VARIABLES = new Set([
  'customer.firstName',
  'customer.name',
  'restaurant.name',
  'reservationLink',
  'unsubscribeUrl',
]);

export type CampaignChannelCode = (typeof CAMPAIGN_CHANNELS)[number];

export type CampaignAudienceMemberDraft = {
  customerId: string;
  inclusionReason: string;
  snapshot: Record<string, unknown>;
};

export type CampaignAudiencePreview = {
  channel: CampaignChannelCode;
  audienceVersion: number;
  candidateCount: number;
  eligibleCount: number;
  excludedByReason: Record<string, number>;
  /** False when the opt-out register key is missing: the register could not be consulted. */
  optOutRegisterChecked?: boolean;
  sample: Array<{ id: string; name: string | null; isVip: boolean; inclusionReason: string }>;
  members: CampaignAudienceMemberDraft[];
};

export type MarketingTemplateContext = {
  customer: { firstName: string; name: string };
  restaurant: { name: string; slug?: string | null };
  reservationLink: string;
  unsubscribeUrl: string;
};

export type MarketingCampaignPreview = {
  campaign: {
    id: string;
    name: string;
    objective: string;
    channel: CampaignChannelCode;
    status: string;
    subject: string | null;
    bodyTemplate: string;
    scheduledAt: Date | null;
    timezone: string;
  };
  audience: {
    captured: number;
    eligible: number;
    sampleCustomer: string | null;
  };
  stale: ReturnType<typeof staleInvitation>;
  render: {
    subject: string | null;
    body: string;
    usedFallbackCustomer: boolean;
  };
  usage: {
    category: 'SMS_SEGMENTS' | 'WHATSAPP_MESSAGES' | 'EMAIL_MESSAGES';
    unitsPerMessage: number;
    totalUnits: number;
    encoding: 'gsm7' | 'ucs2' | 'message';
  };
  costEstimate: {
    amount: string | null;
    currency: 'EUR';
    status: 'PRICED' | 'NOT_AVAILABLE';
    reason: 'PROVIDER_TARIFF_RECONCILED' | 'PROVIDER_TARIFF_NOT_RECONCILED';
    tariffId?: string;
    pricePerUnit?: string;
  };
};

export type MarketingCampaignTestPreview = {
  mode: 'DRY_RUN';
  providerContacted: false;
  recipient: 'MANAGER';
  reason: 'PROVIDER_TEST_NOT_WIRED';
  preview: MarketingCampaignPreview;
};

function normalizeChannel(value: CampaignChannelCode): MarketingChannel {
  if (!CAMPAIGN_CHANNELS.includes(value)) throw new Error('unsupported marketing channel');
  return value as MarketingChannel;
}

function normalizeText(value: string, field: string, maxLength: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new Error(`${field} must contain between 1 and ${maxLength} characters`);
  }
  return normalized;
}

export function validateMarketingTemplate(args: {
  channel: CampaignChannelCode;
  subject?: string | null;
  bodyTemplate: string;
}): { subject: string | null; bodyTemplate: string } {
  const bodyTemplate = normalizeText(
    args.bodyTemplate,
    'bodyTemplate',
    args.channel === 'EMAIL' ? 10_000 : 918,
  );
  const variables = [...bodyTemplate.matchAll(/{{\s*([a-zA-Z][a-zA-Z0-9.]*)\s*}}/g)].map(
    (match) => match[1],
  );
  for (const variable of variables) {
    if (!ALLOWED_TEMPLATE_VARIABLES.has(variable)) {
      throw new Error(`template variable is not allow-listed: ${variable}`);
    }
  }
  if (!bodyTemplate.includes('{{unsubscribeUrl}}')) {
    throw new Error('marketing template must include {{unsubscribeUrl}}');
  }

  const subject = args.subject?.trim() || null;
  if (args.channel === 'EMAIL') {
    if (!subject) throw new Error('email campaign requires a subject');
    if (subject.length > 200) throw new Error('subject must contain at most 200 characters');
  } else if (subject) {
    throw new Error('subject is only supported for email campaigns');
  }
  return { subject, bodyTemplate };
}

/**
 * Renders only variables accepted by validateTemplate. Keeping this helper
 * deterministic makes previews and provider jobs produce the same bytes.
 */
/** Même lecture que `renderMarketingTemplate` : `{{ reservationLink }}` compose aussi un lien. */
export function usesReservationLink(template: string): boolean {
  return /{{\s*reservationLink\s*}}/.test(template);
}

/** Code d'arrêt ou de refus ; le Studio nomme ce constat de la même façon. */
export const BOOKING_LINK_OFFLINE = 'LIEN_HORS_LIGNE';

/** Le bouton du message, ou une adresse de réservation Suppernote recopiée à la main. */
export function hasBookingLink(template: string): boolean {
  return usesReservationLink(template) || /suppernote\.com\/(?:book|widget)\//i.test(template);
}

/** Nom du client pour un message ; vide s'il est inconnu (« Client » est posé par un appel sans nom). */
export function templateCustomer(name: string | null | undefined) {
  const known = name?.trim().replace(/^client$/i, '') ?? '';
  return { firstName: known.split(/\s+/)[0], name: known };
}

/** Sans nom, la salutation s'en passe : « Bonjour, », jamais « Bonjour client, ». */
function withoutMissingName(template: string, { customer }: MarketingTemplateContext): string {
  if (customer.name) return template;
  const name = String.raw`{{\s*customer\.(?:firstName|name)\s*}}`;
  return template
    .replace(
      new RegExp(String.raw`^[^\S\n]*${name}[^\S\n]*,?[^\S\n]*(\S?)`, 'gm'),
      (_, next: string) => next.toUpperCase(),
    )
    .replace(new RegExp(String.raw`[^\S\n]*${name}`, 'g'), '');
}

export function renderMarketingTemplate(
  template: string,
  context: MarketingTemplateContext,
): string {
  const values: Record<string, string> = {
    'customer.firstName': context.customer.firstName,
    'customer.name': context.customer.name,
    'restaurant.name': context.restaurant.name,
    reservationLink: context.reservationLink,
    unsubscribeUrl: context.unsubscribeUrl,
  };
  return withoutMissingName(template, context).replace(
    /{{\s*([a-zA-Z][a-zA-Z0-9.]*)\s*}}/g,
    (_match, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`template variable has no value: ${key}`);
      return value;
    },
  );
}

export function buildMarketingReservationLink(
  slug: string | null | undefined,
  attributionToken?: string,
  targetServiceStart?: Date | null,
): string {
  // `/book/:slug` is the canonical public booking URL. The dashboard
  // middleware rewrites it to the reservation widget while preserving query
  // parameters, so the signed token reaches the API creation route.
  const base =
    process.env.DASHBOARD_URL?.trim() ||
    process.env.SITE_URL?.trim() ||
    process.env.PUBLIC_URL?.trim() ||
    'https://suppernote.com';
  const path = slug ? `/book/${encodeURIComponent(slug)}` : '/';
  const params = new URLSearchParams();
  if (attributionToken) params.set('marketingAttributionToken', attributionToken);
  // Une invitation à un service ouvre la page sur son jour et son service, pas sur aujourd'hui.
  if (slug && targetServiceStart) {
    const { date, time } = utcToZonedParts(targetServiceStart);
    params.set('date', date);
    params.set('service', time < `${SERVICE_SPLIT_HOUR}:00` ? 'midi' : 'soir');
  }
  const suffix = params.size ? `?${params}` : '';
  try {
    return `${new URL(path, base)}${suffix}`;
  } catch {
    return `${base.replace(/\/$/, '')}${path}${suffix}`;
  }
}

/**
 * Interrupteur global de sécurité du pilote : `MARKETING_RECIPIENT_ALLOWLIST` (adresses e-mail ou
 * numéros, séparés par des virgules). Renseigné, seuls ces contacts reçoivent un message marketing,
 * tous restaurants confondus ; vide ou absent, aucune restriction, sauf pendant un essai
 * (`marketing-pilot.ts`), où une liste inutilisable n'autorise personne. Contrairement à
 * `EMAIL_TEST_ALLOWLIST`, il ne touche ni les confirmations ni les alertes.
 */
export function marketingRecipientAllowlist(
  environment: NodeJS.ProcessEnv = process.env,
): Set<string> | null {
  const pilot = marketingPilot(environment);
  if (pilot !== undefined) return pilot?.recipients ?? new Set();
  const raw = environment.MARKETING_RECIPIENT_ALLOWLIST?.trim();
  if (!raw) return null;
  // Posée mais sans adresse lisible (« , ») : personne, jamais tout le monde.
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
}

/** Nom affiché = restaurant, entre guillemets : une virgule dans le nom ne casse pas l'en-tête. */
export function marketingFromHeader(restaurantName: string, address: string): string {
  return `"${restaurantName.replaceAll(/["\\\r\n]/g, '')}" <${address}>`;
}

export async function ensureCampaignMessages(
  campaignId: string,
  channel: CampaignChannelCode,
  writer: Pick<Prisma.TransactionClient, 'campaignAudienceMember' | 'campaignMessage'> = db,
): Promise<void> {
  // Le groupe témoin (HOLDOUT) ne reçoit jamais de message : il sert seulement de référence à la mesure.
  const audience =
    (await writer.campaignAudienceMember.findMany({
      where: { campaignId, inclusionReason: { not: HOLDOUT_INCLUSION_REASON } },
      select: { id: true, customerId: true },
      orderBy: { id: 'asc' },
    })) ?? [];
  if (audience.length === 0) return;
  await writer.campaignMessage.createMany({
    data: audience.map((member) => ({
      campaignId,
      audienceMemberId: member.id,
      customerId: member.customerId,
      channel: normalizeChannel(channel),
      status: MarketingMessageStatus.PENDING,
      idempotencyKey: `marketing:${campaignId}:${member.customerId}`,
    })),
    skipDuplicates: true,
  });
}

async function resolveSegmentDefinition(args: {
  restaurantId: string;
  segmentId?: string;
  definition?: unknown;
}): Promise<{
  segmentId: string | null;
  definition: ReturnType<typeof parseCustomerSegmentDefinition>;
}> {
  if (args.segmentId && args.definition !== undefined) {
    throw new Error('provide segmentId or definition, not both');
  }
  if (args.segmentId) {
    const segment = await db.customerSegment.findFirst({
      where: { id: args.segmentId, restaurantId: args.restaurantId },
      select: { id: true, definition: true },
    });
    if (!segment) throw new Error('SEGMENT_NOT_FOUND');
    return {
      segmentId: segment.id,
      definition: parseCustomerSegmentDefinition(segment.definition),
    };
  }
  if (args.definition === undefined) throw new Error('segmentId or definition is required');
  return { segmentId: null, definition: parseCustomerSegmentDefinition(args.definition) };
}

function incrementReason(target: Record<string, number>, reason: string): void {
  target[reason] = (target[reason] ?? 0) + 1;
}

export async function buildAudience(args: {
  restaurantId: string;
  channel: CampaignChannelCode;
  segmentId?: string;
  definition?: unknown;
  /** Moteur de remplissage : tous les clients du restaurant, sans filtre de segment. */
  allCustomers?: boolean;
  now?: Date;
  sampleLimit?: number;
}): Promise<CampaignAudiencePreview> {
  const now = args.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new Error('now must be a valid date');
  const channel = normalizeChannel(args.channel);
  const segmentWhere = args.allCustomers
    ? {}
    : compileCustomerSegmentWhere((await resolveSegmentDefinition(args)).definition, now);
  const where: Prisma.CustomerWhereInput = {
    restaurantId: args.restaurantId,
    archivedAt: null,
    mergedIntoId: null,
    ...segmentWhere,
  };

  const candidates = ((await db.customer.findMany({
    where,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: MAX_CAMPAIGN_AUDIENCE + 1,
    select: { id: true, name: true, isVip: true, phone: true, emailNormalized: true },
  })) ?? []) as Array<{
    id: string;
    name: string | null;
    isVip: boolean;
    phone: string;
    emailNormalized: string | null;
  }>;

  if (candidates.length > MAX_CAMPAIGN_AUDIENCE) {
    throw new Error(`AUDIENCE_TOO_LARGE:${MAX_CAMPAIGN_AUDIENCE}`);
  }
  if (candidates.length === 0) {
    return {
      channel: args.channel,
      audienceVersion: 1,
      candidateCount: 0,
      eligibleCount: 0,
      excludedByReason: {},
      sample: [],
      members: [],
    };
  }

  const customerIds = candidates.map((customer) => customer.id);
  const [permissions, suppressions, frequencyWindows, legacyOptIns] = await Promise.all([
    db.marketingPermission.findMany({
      where: { restaurantId: args.restaurantId, customerId: { in: customerIds }, channel },
      select: { customerId: true, status: true, source: true },
    }),
    db.marketingSuppression.findMany({
      where: {
        restaurantId: args.restaurantId,
        customerId: { in: customerIds },
        OR: [{ channel: null }, { channel }],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
      },
      select: { customerId: true, channel: true, reason: true },
    }),
    db.marketingFrequencyWindow.findMany({
      where: {
        restaurantId: args.restaurantId,
        customerId: { in: customerIds },
        channel,
        windowStart: { lte: now },
        windowEnd: { gt: now },
      },
      select: { customerId: true, sendCount: true },
    }),
    loadLegacyMarketingOptIns({ restaurantId: args.restaurantId, customers: candidates }),
  ]);

  const optOutRegister = await loadOptedOutCustomerIds({
    restaurantId: args.restaurantId,
    channel,
    customers: candidates,
  });
  const permissionByCustomer = new Map(
    (permissions ?? []).map((permission) => [permission.customerId, permission]),
  );
  const suppressionByCustomer = new Map<string, string>();
  for (const suppression of suppressions ?? []) {
    suppressionByCustomer.set(suppression.customerId, suppression.reason);
  }
  const frequencyByCustomer = new Set(
    (frequencyWindows ?? [])
      .filter((window) => window.sendCount >= MAX_SENDS_PER_FREQUENCY_WINDOW)
      .map((window) => window.customerId),
  );

  const excludedByReason: Record<string, number> = {};
  const members: CampaignAudienceMemberDraft[] = [];
  for (const customer of candidates) {
    const hasContact =
      args.channel === 'EMAIL' ? Boolean(customer.emailNormalized) : Boolean(customer.phone);
    if (!hasContact) {
      incrementReason(excludedByReason, 'NO_CONTACT');
      continue;
    }
    const suppressionReason = suppressionByCustomer.get(customer.id);
    if (suppressionReason) {
      incrementReason(excludedByReason, `SUPPRESSED:${suppressionReason}`);
      continue;
    }
    if (optOutRegister.optedOut.has(customer.id)) {
      incrementReason(excludedByReason, 'OPTED_OUT_REGISTER');
      continue;
    }
    if (frequencyByCustomer.has(customer.id)) {
      incrementReason(excludedByReason, 'FREQUENCY_CAP');
      continue;
    }
    const permission = resolveMarketingPermission({
      channel: args.channel as MarketingChannelCode,
      channelStatus: permissionByCustomer.get(customer.id)?.status,
      legacyMarketingOptIn: legacyOptIns.has(customer.id),
    });
    if (!permission.allowed) {
      incrementReason(
        excludedByReason,
        permission.reason === 'OPTED_OUT' ? 'OPTED_OUT' : 'NO_CONSENT',
      );
      continue;
    }
    members.push({
      customerId: customer.id,
      inclusionReason:
        permission.source === 'LEGACY_CUSTOMER_CONSENT' ? 'LEGACY_CONSENT' : 'CHANNEL_OPT_IN',
      snapshot: {
        permissionSource: permission.source,
        permissionStatus: permission.status,
        capturedAt: now.toISOString(),
      },
    });
  }

  const sampleLimit = Math.min(Math.max(args.sampleLimit ?? 10, 1), 20);
  const eligibleIds = new Set(members.map((member) => member.customerId));
  return {
    channel: args.channel,
    audienceVersion: 1,
    candidateCount: candidates.length,
    eligibleCount: members.length,
    excludedByReason,
    optOutRegisterChecked: optOutRegister.checked,
    sample: candidates
      .filter((customer) => eligibleIds.has(customer.id))
      .slice(0, sampleLimit)
      .map((customer) => ({
        id: customer.id,
        name: customer.name,
        isVip: customer.isVip,
        inclusionReason:
          permissionByCustomer.get(customer.id)?.status === 'OPTED_IN'
            ? 'CHANNEL_OPT_IN'
            : 'LEGACY_CONSENT',
      })),
    members,
  };
}

export async function previewMarketingAudience(args: {
  restaurantId: string;
  channel: CampaignChannelCode;
  segmentId?: string;
  definition?: unknown;
  now?: Date;
  sampleLimit?: number;
}): Promise<Omit<CampaignAudiencePreview, 'members'>> {
  const result = await buildAudience(args);
  const { members: _members, ...preview } = result;
  return preview;
}

export async function createMarketingCampaign(args: {
  restaurantId: string;
  name: string;
  objective: string;
  channel: CampaignChannelCode;
  segmentId?: string;
  /** Audience déjà calculée (remplissage de service) : remplace le calcul par segment. */
  members?: CampaignAudienceMemberDraft[];
  targetServiceStart?: Date | null;
  targetServiceEnd?: Date | null;
  photo?: string;
  house?: (HouseMail & { logo?: string }) | HouseSnapshot;
  subject?: string | null;
  bodyTemplate: string;
  scheduledAt?: Date | null;
  timezone?: string;
  createdBy?: string;
}): Promise<MarketingCampaign> {
  const name = normalizeText(args.name, 'name', 100);
  const objective = normalizeText(args.objective, 'objective', 120);
  const timezone = normalizeText(args.timezone ?? 'Europe/Paris', 'timezone', 80);
  const scheduledAt = args.scheduledAt ?? null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime()))
    throw new Error('scheduledAt must be valid');
  const content = validateMarketingTemplate(args);
  const audience = args.members
    ? { audienceVersion: 1, members: args.members }
    : await buildAudience({
        restaurantId: args.restaurantId,
        channel: args.channel,
        segmentId: args.segmentId,
      });
  // Le témoin ne part pas : le compteur d'audience ne compte que les destinataires réels.
  const audienceCount = audience.members.filter(
    (member) => member.inclusionReason !== HOLDOUT_INCLUSION_REASON,
  ).length;
  const now = new Date();
  return db.$transaction(async (tx) => {
    const campaign = await tx.marketingCampaign.create({
      data: {
        restaurantId: args.restaurantId,
        name,
        objective,
        channel: normalizeChannel(args.channel),
        segmentId: args.segmentId,
        status: MarketingCampaignStatus.DRAFT,
        subject: content.subject,
        bodyTemplate: content.bodyTemplate,
        scheduledAt,
        timezone,
        audienceVersion: audience.audienceVersion,
        audienceCount,
        targetServiceStart: args.targetServiceStart ?? null,
        targetServiceEnd: args.targetServiceEnd ?? null,
        ...(args.photo || args.house
          ? { visual: { create: { photoDataUrl: args.photo, house: args.house } } }
          : {}),
        createdByHash: args.createdBy ? hashActor(args.createdBy) : hashActor(undefined),
      },
    });
    if (audience.members.length > 0) {
      await tx.campaignAudienceMember.createMany({
        data: audience.members.map((member) => ({
          campaignId: campaign.id,
          customerId: member.customerId,
          audienceVersion: audience.audienceVersion,
          inclusionReason: member.inclusionReason,
          snapshot: member.snapshot as Prisma.InputJsonValue,
          capturedAt: now,
        })),
      });
    }
    return campaign;
  });
}

export function hashActor(actor: string | undefined): string {
  // The actor hash is deliberately derived without storing a user id in the
  // campaign row. The API can still correlate the audit event separately.
  return createActorHash(actor);
}

function createActorHash(actor: string | undefined): string {
  // Avoid importing a second crypto helper into route code; this is SHA-256
  // over a normalized opaque actor value.
  return createHash('sha256')
    .update(actor?.trim() || 'unknown')
    .digest('hex');
}

/** Vrai seulement quand on sait que rien n'est parti ; tout autre échec reste à vérifier. */
export function messageWasNotSent(errorCode: string): boolean {
  return (
    errorCode === 'PROVIDER_REFUSED' ||
    errorCode === 'RECIPIENT_NOT_ALLOWLISTED' ||
    errorCode === 'NO_CONTACT' ||
    errorCode.startsWith('RESEND_API_ERROR:')
  );
}

export type SendOutcome = { accepted: number; toVerify: number; notSent: number };

/** « Accepté » ne veut pas dire délivré. `toVerify` = on ignore si le fournisseur l'a reçu. */
export function messageOutcome(message: {
  status: MarketingMessageStatus;
  errorCode: string | null;
  acceptedAt: Date | null;
}): keyof SendOutcome {
  const { status, errorCode, acceptedAt } = message;
  if (
    acceptedAt ||
    status === MarketingMessageStatus.ACCEPTED ||
    status === MarketingMessageStatus.SENT ||
    status === MarketingMessageStatus.DELIVERED
  ) {
    return 'accepted';
  }
  if (
    status === MarketingMessageStatus.SENDING ||
    (status === MarketingMessageStatus.FAILED && !messageWasNotSent(errorCode ?? ''))
  ) {
    return 'toVerify';
  }
  return 'notSent';
}

/** Ce qu'il est advenu des messages d'une campagne arrêtée. */
async function sendOutcome(campaignId: string): Promise<SendOutcome> {
  const messages = await db.campaignMessage.findMany({
    where: { campaignId },
    select: { status: true, errorCode: true, acceptedAt: true },
  });
  const outcome = { accepted: 0, toVerify: 0, notSent: 0 };
  for (const message of messages) outcome[messageOutcome(message)]++;
  return outcome;
}

/** Tant que l'annonce demande encore quelque chose. */
const OPEN_STATUSES: MarketingCampaignStatus[] = [
  MarketingCampaignStatus.DRAFT,
  MarketingCampaignStatus.READY,
  MarketingCampaignStatus.SCHEDULED,
  MarketingCampaignStatus.SENDING,
  MarketingCampaignStatus.PAUSED,
];

export async function listMarketingCampaigns(args: {
  restaurantId: string;
  limit?: number;
  /** `open` : toutes les annonces en cours, sans limite utile ; `closed` : l'historique, par pages. */
  scope?: 'open' | 'closed';
  /** Dernière annonce de la page précédente. */
  cursor?: string;
}): Promise<
  Array<
    MarketingCampaign & {
      sendOutcome?: SendOutcome;
      stale?: ReturnType<typeof staleInvitation>;
    }
  >
> {
  const limit = Math.min(Math.max(args.limit ?? 50, 1), 100);
  const campaigns = await db.marketingCampaign.findMany({
    where: {
      restaurantId: args.restaurantId,
      ...(args.scope && {
        status: args.scope === 'open' ? { in: OPEN_STATUSES } : { notIn: OPEN_STATUSES },
      }),
    },
    // L'historique se pagine sur une date qui ne change pas : une réservation tardive modifie
    // `updatedAt` et ferait sauter ou répéter des lignes d'une page à l'autre.
    orderBy: [{ [args.scope ? 'createdAt' : 'updatedAt']: 'desc' }, { id: 'desc' }],
    take: args.scope === 'open' ? 500 : limit,
    ...(args.cursor && { cursor: { id: args.cursor }, skip: 1 }),
  });
  // La colonne `conversionCount` ajoute les visites honorées aux réservations et ne retire pas
  // les annulées : la liste compte comme le rapport, les réservations encore actives.
  const booked = await db.marketingConversion.groupBy({
    by: ['campaignId'],
    where: {
      campaignId: { in: campaigns.map(({ id }) => id) },
      conversionType: MarketingConversionType.RESERVATION_CREATED,
      active: true,
    },
    _count: { _all: true },
  });
  const bookedBy = new Map(booked.map((row) => [row.campaignId, row._count._all]));
  const counted = campaigns.map((campaign) => ({
    ...campaign,
    conversionCount: bookedBy.get(campaign.id) ?? 0,
  }));
  return Promise.all(
    counted.map(async (campaign) => {
      // Même règle qu'au départ : la liste ne propose pas un envoi que le serveur refuserait.
      if (
        campaign.status === MarketingCampaignStatus.DRAFT ||
        campaign.status === MarketingCampaignStatus.READY
      )
        return { ...campaign, stale: await staleMentions(campaign) };
      return (campaign.status === MarketingCampaignStatus.PAUSED &&
        (STOPPED_SERVICE_CODES as readonly (string | null)[]).includes(campaign.lastErrorCode)) ||
        campaign.lastErrorCode === TARGET_SERVICE_RESUMED
        ? { ...campaign, sendOutcome: await sendOutcome(campaign.id) }
        : campaign;
    }),
  );
}

export async function getMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<MarketingCampaign | null> {
  return db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
  });
}

/** L'habillage versionné enregistré avec la campagne ; `null` pour les autres. */
export async function readCampaignHouse(restaurantId: string, campaignId: string) {
  const visual = await db.marketingCampaignVisual.findFirst({
    where: { campaignId, campaign: { restaurantId } },
    select: { house: true },
  });
  return versionedHouse(visual?.house);
}

/** Coût estimé d'un envoi au tarif fournisseur ; `NOT_AVAILABLE` tant que le tarif n'est pas rapproché. */
export async function estimateCampaignCost(args: {
  channel: CampaignChannelCode;
  body: string;
  audienceCount: number;
  occurredAt: Date;
}): Promise<MarketingCampaignPreview['costEstimate']> {
  const unitsPerMessage = args.channel === 'SMS' ? countSmsSegments(args.body) : 1;
  const costDimension =
    args.channel === 'SMS'
      ? { category: 'SMS_SEGMENTS' as const, provider: 'telnyx', unit: 'segments' }
      : args.channel === 'EMAIL'
        ? { category: 'EMAIL_MESSAGES' as const, provider: 'resend', unit: 'messages' }
        : { category: 'WHATSAPP_MESSAGES' as const, provider: 'telnyx', unit: 'messages' };
  const tariff = await resolveUsageTariff({
    ...costDimension,
    quantity: unitsPerMessage * args.audienceCount,
    occurredAt: args.occurredAt,
  });
  return tariff.costStatus === 'PRICED'
    ? {
        amount: tariff.estimatedCostEur,
        currency: 'EUR' as const,
        status: 'PRICED' as const,
        reason: 'PROVIDER_TARIFF_RECONCILED' as const,
        ...(tariff.tariffId ? { tariffId: tariff.tariffId } : {}),
        ...(tariff.pricePerUnit ? { pricePerUnit: tariff.pricePerUnit } : {}),
      }
    : {
        amount: null,
        currency: 'EUR' as const,
        status: 'NOT_AVAILABLE' as const,
        reason: 'PROVIDER_TARIFF_NOT_RECONCILED' as const,
      };
}

/**
 * Liens aussi longs que les vrais, pour chiffrer un SMS : les jetons signés font l'essentiel de sa
 * longueur. Longueurs des jetons `v1` vérifiées par test (identifiants UUID).
 */
const ATTRIBUTION_TOKEN_LENGTH = 279;
const UNSUBSCRIBE_TOKEN_LENGTH = 242;
export function costSampleLinks(
  slug: string | null | undefined,
  targetServiceStart?: Date | null,
): {
  reservationLink: string;
  unsubscribeUrl: string;
} {
  return {
    reservationLink: buildMarketingReservationLink(
      slug,
      slug ? 'x'.repeat(ATTRIBUTION_TOKEN_LENGTH) : undefined,
      targetServiceStart,
    ),
    unsubscribeUrl: buildMarketingUnsubscribeUrl('x'.repeat(UNSUBSCRIBE_TOKEN_LENGTH)),
  };
}

function previewContext(
  customerName: string | null | undefined,
  restaurantName: string,
): {
  context: MarketingTemplateContext;
  usedFallbackCustomer: boolean;
} {
  const customer = templateCustomer(customerName);
  return {
    context: {
      customer,
      restaurant: { name: restaurantName || 'Votre restaurant' },
      reservationLink: 'https://suppernote.com/book/preview?campaignPreview=1',
      unsubscribeUrl: 'https://suppernote.com/marketing/unsubscribe?token=preview',
    },
    usedFallbackCustomer: !customer.name,
  };
}

/** Le même exemple qu'à l'écran avant l'enregistrement : jamais un vrai destinataire. */
const SAMPLE_CUSTOMER = 'Camille Martin';

/** Render a campaign without creating messages or contacting a provider. */
export async function previewMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<MarketingCampaignPreview> {
  const campaign = await db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
    select: {
      id: true,
      name: true,
      objective: true,
      channel: true,
      status: true,
      subject: true,
      bodyTemplate: true,
      scheduledAt: true,
      timezone: true,
      audienceCount: true,
      targetServiceStart: true,
      restaurant: { select: { name: true, slug: true } },
    },
  });
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');

  const content = validateMarketingTemplate({
    channel: campaign.channel as CampaignChannelCode,
    subject: campaign.subject,
    bodyTemplate: campaign.bodyTemplate,
  });
  const rendered = previewContext(SAMPLE_CUSTOMER, campaign.restaurant.name);
  const body = renderMarketingTemplate(content.bodyTemplate, rendered.context);
  const isSms = campaign.channel === 'SMS';
  const billedBody = renderMarketingTemplate(content.bodyTemplate, {
    ...rendered.context,
    ...costSampleLinks(campaign.restaurant.slug, campaign.targetServiceStart),
  });
  const smsUnits = isSms ? countSmsUnits(billedBody) : null;
  const unitsPerMessage = isSms ? countSmsSegments(billedBody) : 1;
  const encoding = isSms ? smsUnits!.encoding : 'message';
  // A scheduled campaign is priced against its execution window. An
  // unscheduled draft uses the preview instant and is recalculated on send.
  const costEstimate = await estimateCampaignCost({
    channel: campaign.channel as CampaignChannelCode,
    body: billedBody,
    audienceCount: campaign.audienceCount,
    occurredAt: campaign.scheduledAt ?? new Date(),
  });

  return {
    campaign: {
      id: campaign.id,
      name: campaign.name,
      objective: campaign.objective,
      channel: campaign.channel as CampaignChannelCode,
      status: campaign.status,
      subject: content.subject,
      bodyTemplate: content.bodyTemplate,
      scheduledAt: campaign.scheduledAt,
      timezone: campaign.timezone,
    },
    audience: {
      captured: campaign.audienceCount,
      eligible: campaign.audienceCount,
      sampleCustomer: SAMPLE_CUSTOMER,
    },
    render: {
      subject: content.subject,
      body,
      usedFallbackCustomer: rendered.usedFallbackCustomer,
    },
    stale: await staleMentions(campaign),
    usage: {
      category:
        campaign.channel === 'SMS'
          ? 'SMS_SEGMENTS'
          : campaign.channel === 'EMAIL'
            ? 'EMAIL_MESSAGES'
            : 'WHATSAPP_MESSAGES',
      unitsPerMessage,
      totalUnits: unitsPerMessage * campaign.audienceCount,
      encoding,
    },
    costEstimate,
  };
}

/**
 * Produce the manager test payload without contacting a provider. Keeping this
 * endpoint explicit prevents a dashboard test click from bypassing the global
 * send flag or consuming a customer frequency slot.
 */
export async function testMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<MarketingCampaignTestPreview> {
  return {
    mode: 'DRY_RUN',
    providerContacted: false,
    recipient: 'MANAGER',
    reason: 'PROVIDER_TEST_NOT_WIRED',
    preview: await previewMarketingCampaign(args),
  };
}

/** L'e-mail de l'aperçu, composé comme à l'envoi. */
async function previewMail(
  restaurantId: string,
  { campaign, render }: MarketingCampaignPreview,
): Promise<{
  restaurant: { name: string; managerEmail: string | null } | null;
  mail: ReturnType<typeof composeMarketingEmail> | null;
  photo?: string | null;
}> {
  const [restaurant, visual] = await Promise.all([
    db.restaurant.findUnique({
      where: { id: restaurantId },
      select: { name: true, managerEmail: true, formattedAddress: true },
    }),
    db.marketingCampaignVisual.findUnique({ where: { campaignId: campaign.id } }),
  ]);
  if (!restaurant) return { restaurant, mail: null };
  const links = previewContext(null, restaurant.name).context;
  return {
    restaurant,
    photo: visual?.photoDataUrl,
    mail: composeMarketingEmail({
      body: render.body,
      visual,
      restaurant,
      reservationUrl: links.reservationLink,
      unsubscribeUrl: links.unsubscribeUrl,
    }),
  };
}

/** L'e-mail que le client recevra, images comprises ; `null` hors e-mail. */
export async function previewMarketingCampaignHtml(
  restaurantId: string,
  preview: MarketingCampaignPreview,
): Promise<string | null> {
  if (preview.campaign.channel !== 'EMAIL') return null;
  const { mail } = await previewMail(restaurantId, preview);
  if (!mail) return null;
  // Un navigateur ne lit pas les pièces jointes : elles reviennent dans la page.
  return (mail.attachments ?? []).reduce(
    (html, image) =>
      html.replaceAll(
        `cid:${image.contentId}`,
        () => `data:${image.contentType};base64,${image.content}`,
      ),
    mail.html,
  );
}

const TEST_SEND_SOURCE = 'marketing_campaign_test';

/**
 * Envoie un vrai exemplaire de test à l'adresse du gérant. Aucun message de campagne n'est créé et
 * aucun client n'est touché. Même composition que l'envoi, photo et logo compris ; les liens sont ceux
 * de l'aperçu, donc sans effet.
 */
export async function sendMarketingCampaignTest(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<{ sentTo: string }> {
  const preview = await previewMarketingCampaign(args);
  const { campaign, render } = preview;
  if (campaign.channel !== 'EMAIL') throw new Error('CAMPAIGN_CHANNEL_NOT_OPEN');
  if (outsideMarketingPilot(args.restaurantId, 'EMAIL')) throw new Error('CAMPAIGN_TEST_FAILED');
  const from = env.MARKETING_EMAIL_FROM;
  if (!from) throw new Error('CAMPAIGN_TEST_FAILED');
  const { restaurant, mail, photo } = await previewMail(args.restaurantId, preview);
  if (!(await photoAllowed(db, args.restaurantId, photo))) throw new PhotoRightsError();
  const to = normalizeCustomerEmail(restaurant?.managerEmail ?? '');
  if (!restaurant || !to) throw new Error('CAMPAIGN_TEST_NO_RECIPIENT');
  const allowlist = marketingRecipientAllowlist();
  if (allowlist && !allowlist.has(to.toLowerCase())) throw new Error('CAMPAIGN_TEST_FAILED');
  // Le test montre ce que le client recevra, réponse comprise ; avant confirmation, celle du gérant.
  const replyTo = (await verifiedReplyAddress(args.restaurantId)) ?? to;
  const sourceId = randomUUID();
  const result = await sendInMarketingSlot({ key: sourceId, now: new Date() }, () =>
    sendEmail({
      to,
      subject: `[Test] ${render.subject ?? restaurant.name}`,
      ...mail!,
      from: marketingFromHeader(restaurant.name, from),
      replyTo,
      usage: {
        restaurantId: args.restaurantId,
        sourceType: TEST_SEND_SOURCE,
        sourceId,
        metadata: { messageType: 'marketing_campaign_test', campaignId: args.campaignId },
      },
    }),
  ).catch((error: Error) => {
    if (error.message !== MARKETING_QUOTA_REACHED) throw error;
    throw new Error('CAMPAIGN_TEST_BUDGET_EXCEEDED');
  });
  if (result && result.outcome !== 'success') throw new Error('CAMPAIGN_TEST_FAILED');
  return { sentTo: to };
}

/** Posé sur chaque destinataire d'un brouillon repris : la campagne d'origine. Cette liste ne se recalcule pas. */
export const RESUMED_FROM = 'resumedFromCampaignId';

export type MarketingCampaignUpdateInput = {
  name?: string;
  objective?: string;
  channel?: CampaignChannelCode;
  segmentId?: string;
  subject?: string | null;
  bodyTemplate?: string;
  scheduledAt?: Date | null;
  timezone?: string;
  /** Nouveau service annoncé ; exige `contentReviewed`, le gérant ayant relu le message pour lui. */
  targetService?: ServiceWindow;
  contentReviewed?: boolean;
};

/**
 * Update a draft campaign while preserving the audience snapshot contract.
 * READY campaigns may change copy and scheduling metadata, but changing their
 * channel or segment would invalidate already-created message rows and is
 * rejected explicitly.
 */
export async function updateMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
  changes: MarketingCampaignUpdateInput;
}): Promise<MarketingCampaign> {
  const campaign = await getMarketingCampaign(args);
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (
    campaign.status !== MarketingCampaignStatus.DRAFT &&
    campaign.status !== MarketingCampaignStatus.READY
  ) {
    throw new Error('CAMPAIGN_NOT_EDITABLE');
  }

  const nextChannel = args.changes.channel ?? (campaign.channel as CampaignChannelCode);
  const channelChanged = nextChannel !== campaign.channel;
  const segmentChanged =
    args.changes.segmentId !== undefined && args.changes.segmentId !== campaign.segmentId;
  if (campaign.status !== MarketingCampaignStatus.DRAFT && (channelChanged || segmentChanged)) {
    throw new Error('CAMPAIGN_AUDIENCE_FROZEN');
  }
  // Campagne de remplissage : audience calculée par canal, sans segment pour la recalculer.
  if (channelChanged && !campaign.segmentId && !args.changes.segmentId) {
    throw new Error('CAMPAIGN_AUDIENCE_FROZEN');
  }
  // L'accord et les coordonnées dépendent du canal : en changer recalcule aussi l'audience.
  const audienceChanged = segmentChanged || channelChanged;
  if (audienceChanged) {
    // La liste d'une reprise écarte les personnes déjà ou peut-être jointes : la refaire les ramènerait.
    const member = await db.campaignAudienceMember.findFirst({
      where: { campaignId: campaign.id },
      select: { snapshot: true },
    });
    if ((member?.snapshot as Prisma.JsonObject | null)?.[RESUMED_FROM]) {
      throw new Error('CAMPAIGN_AUDIENCE_FROZEN');
    }
  }
  const { targetService } = args.changes;
  if (targetService) {
    if (!args.changes.contentReviewed) throw new Error('CAMPAIGN_REVIEW_REQUIRED');
    assertServiceAhead(targetService, await restaurantTimezone(args.restaurantId), new Date());
  }
  const nextSegmentId = args.changes.segmentId ?? campaign.segmentId ?? undefined;
  const nextBody = args.changes.bodyTemplate ?? campaign.bodyTemplate;
  const nextSubject = args.changes.subject === undefined ? campaign.subject : args.changes.subject;
  const content = validateMarketingTemplate({
    channel: nextChannel,
    subject: nextSubject,
    bodyTemplate: nextBody,
  });
  const nextName =
    args.changes.name === undefined ? campaign.name : normalizeText(args.changes.name, 'name', 100);
  const nextObjective =
    args.changes.objective === undefined
      ? campaign.objective
      : normalizeText(args.changes.objective, 'objective', 120);
  const nextTimezone =
    args.changes.timezone === undefined
      ? campaign.timezone
      : normalizeText(args.changes.timezone, 'timezone', 80);
  const nextScheduledAt =
    args.changes.scheduledAt === undefined ? campaign.scheduledAt : args.changes.scheduledAt;
  if (nextScheduledAt && Number.isNaN(nextScheduledAt.getTime())) {
    throw new Error('scheduledAt must be valid');
  }

  let audience: CampaignAudiencePreview | null = null;
  if (audienceChanged) {
    audience = await buildAudience({
      restaurantId: args.restaurantId,
      channel: nextChannel,
      segmentId: nextSegmentId,
    });
  }

  const now = new Date();
  const rewritten =
    nextChannel !== campaign.channel ||
    content.subject !== campaign.subject ||
    content.bodyTemplate !== campaign.bodyTemplate;
  return db.$transaction(async (tx) => {
    if (rewritten) {
      const visual = await tx.marketingCampaignVisual.findUnique({
        where: { campaignId: campaign.id },
        select: { house: true },
      });
      const followed =
        versionedHouse(visual?.house)?.occasion === 'annonce' &&
        followFreeAnnouncement(visual!.house, {
          channel: nextChannel,
          subject: content.subject,
          bodyTemplate: content.bodyTemplate,
        });
      if (followed) {
        await tx.marketingCampaignVisual.update({
          where: { campaignId: campaign.id },
          data: { house: followed },
        });
      }
    }
    if (targetService) {
      // Le grand jour de l'en-tête suit le service : le gérant ne peut pas le corriger lui-même.
      const visual = await tx.marketingCampaignVisual.findUnique({
        where: { campaignId: campaign.id },
        select: { house: true },
      });
      const versioned = versionedHouse(visual?.house);
      if (versioned) {
        // Les faits affichés suivent le service ; la relecture ne vaut plus.
        const { date, time } = utcToZonedParts(targetService.start, 'Europe/Paris');
        await tx.marketingCampaignVisual.update({
          where: { campaignId: campaign.id },
          data: {
            house: reviseSnapshot(versioned, { date, meal: time === '00:00' ? 'midi' : 'soir' }),
          },
        });
      } else if (visual?.house) {
        const day = targetService.start.toLocaleDateString('fr-FR', {
          weekday: 'long',
          timeZone: 'Europe/Paris',
        });
        await tx.marketingCampaignVisual.update({
          where: { campaignId: campaign.id },
          data: { house: { ...(visual.house as Prisma.JsonObject), day } },
        });
      }
    }
    if (audience) {
      await tx.campaignAudienceMember.deleteMany({ where: { campaignId: campaign.id } });
      if (audience.members.length > 0) {
        await tx.campaignAudienceMember.createMany({
          data: audience.members.map((member) => ({
            campaignId: campaign.id,
            customerId: member.customerId,
            audienceVersion: campaign.audienceVersion + 1,
            inclusionReason: member.inclusionReason,
            snapshot: member.snapshot as Prisma.InputJsonValue,
            capturedAt: now,
          })),
        });
      }
    }
    return tx.marketingCampaign.update({
      where: { id: campaign.id },
      data: {
        name: nextName,
        objective: nextObjective,
        channel: normalizeChannel(nextChannel),
        subject: content.subject,
        bodyTemplate: content.bodyTemplate,
        scheduledAt: nextScheduledAt,
        timezone: nextTimezone,
        ...(targetService && {
          targetServiceStart: targetService.start,
          targetServiceEnd: targetService.end,
        }),
        ...(audienceChanged
          ? {
              segmentId: nextSegmentId,
              audienceVersion: campaign.audienceVersion + 1,
              audienceCount: audience?.eligibleCount ?? 0,
            }
          : {}),
        lastErrorCode: null,
      },
    });
  });
}

/**
 * Arrêts d'une invitation visant un service. Rien ne les reprend : les messages restants ne partiront
 * jamais et ne réservent plus de budget. `FULL` = aucune table à réserver trouvée pour 2 personnes.
 */
export const TARGET_SERVICE_FULL = 'TARGET_SERVICE_FULL';
export const TARGET_SERVICE_ENDED = 'TARGET_SERVICE_ENDED';
export const TARGET_SERVICE_CLOSED = 'TARGET_SERVICE_CLOSED';
export const TARGET_SERVICE_BOOKING_CLOSED = 'TARGET_SERVICE_BOOKING_CLOSED';
export const TARGET_SERVICE_SEND_INTERRUPTED = 'TARGET_SERVICE_SEND_INTERRUPTED';
export const TARGET_SERVICE_NO_FLOOR_PLAN = 'TARGET_SERVICE_NO_FLOOR_PLAN';
/** Le gérant a repris l'invitation arrêtée dans un nouveau brouillon (`campaign-resume.service.ts`). */
export const TARGET_SERVICE_RESUMED = 'TARGET_SERVICE_RESUMED';
/** L'heure d'envoi est passée avant ou pendant le départ : le reste attend le gérant, jamais le lendemain. */
export const CAMPAIGN_OUTSIDE_HOURS = 'CAMPAIGN_OUTSIDE_HOURS';
export const CAMPAIGN_STALE_DATE = 'CAMPAIGN_STALE_DATE';
export const STOPPED_SERVICE_CODES = [
  TARGET_SERVICE_FULL,
  TARGET_SERVICE_ENDED,
  TARGET_SERVICE_CLOSED,
  TARGET_SERVICE_BOOKING_CLOSED,
  TARGET_SERVICE_SEND_INTERRUPTED,
  TARGET_SERVICE_NO_FLOOR_PLAN,
  TARGET_SERVICE_RESUMED,
  CAMPAIGN_OUTSIDE_HOURS,
  HOUSE_MAIL_OUTDATED,
  BOOKING_LINK_OFFLINE,
  REPLY_ADDRESS_UNVERIFIED,
  PHOTO_RIGHTS,
  'MARKETING_DAILY_BUDGET_EXCEEDED',
] as const;
export type StoppedServiceCode = (typeof STOPPED_SERVICE_CODES)[number];

/** Jour UTC, comme les plafonds par destinataire. */
export function dayWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

/** Verrou du budget e-mail, tenu jusqu'à la fin de la transaction et commun à tous les restaurants. */
export async function lockDailyEmailBudget(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('marketing_email_daily_budget'))`;
}

/**
 * Reste du budget e-mail du jour d'envoi `sendAt` (UTC), lu sous verrou de transaction. Il retire les
 * places déjà prises ce jour-là (`sendInMarketingSlot`), les envois en cours ou suspendus, les campagnes
 * programmées pour ce jour et les automatisations prêtes (elles partent à la même passe).
 * `excludeCampaignId` retire la campagne qui se contrôle elle-même. Une campagne READY manuelle ne
 * réserve rien. Pendant un essai, ce que les autres restaurants gardent en attente ne part pas, donc ne
 * réserve rien ; leurs places prises restent comptées, le quota du fournisseur est commun.
 */
export async function remainingDailyEmailBudget(
  tx: Prisma.TransactionClient,
  sendAt: Date,
  excludeCampaignId?: string,
): Promise<number> {
  await lockDailyEmailBudget(tx);
  return countRemainingDailyEmailBudget(tx, sendAt, excludeCampaignId);
}

/** Même calcul, sans verrou : pour un chemin de lecture (aperçu, suggestions), jamais pour décider d'un envoi. */
export function readRemainingDailyEmailBudget(now: Date): Promise<number> {
  return countRemainingDailyEmailBudget(db, now);
}

async function countRemainingDailyEmailBudget(
  tx: Prisma.TransactionClient,
  sendAt: Date,
  excludeCampaignId?: string,
): Promise<number> {
  const { start, end } = dayWindow(sendAt);
  const pilot = marketingPilot();
  // Un envoi arrêté attend un geste du gérant, qui repassera ce contrôle : il ne réserve rien.
  const notHeld = {
    OR: [{ lastErrorCode: null }, { lastErrorCode: { notIn: [...STOPPED_SERVICE_CODES] } }],
  };
  const [taken, awaitingSend] = await Promise.all([
    tx.marketingEmailSlot.count({ where: { day: start } }),
    tx.campaignMessage.count({
      where: {
        channel: MarketingChannel.EMAIL,
        campaignId: excludeCampaignId ? { not: excludeCampaignId } : undefined,
        status: { in: [MarketingMessageStatus.PENDING, MarketingMessageStatus.SENDING] },
        campaign: {
          ...(pilot && { restaurantId: pilot.restaurantId }),
          OR: [
            { status: MarketingCampaignStatus.SENDING },
            { status: MarketingCampaignStatus.PAUSED, ...notHeld },
            { status: MarketingCampaignStatus.SCHEDULED, scheduledAt: { gte: start, lt: end } },
            { status: MarketingCampaignStatus.READY, automationDispatches: { some: {} } },
            {
              status: MarketingCampaignStatus.READY,
              legacyReactivation: { isNot: null },
              ...notHeld,
            },
          ],
        },
      },
    }),
  ]);
  return Math.max(env.MARKETING_EMAIL_DAILY_BUDGET - taken - awaitingSend, 0);
}

export const MARKETING_QUOTA_REACHED = 'MARKETING_DAILY_BUDGET_EXCEEDED';

/** Rien n'a été soumis au fournisseur : aucune place n'est consommée. */
export class MarketingEmailNotSubmitted extends Error {
  readonly notificationResult = 'failure_certain' as const;
}

/**
 * Seul chemin d'un e-mail marketing vers le fournisseur. La place est écrite sous le verrou commun
 * AVANT l'appel, donc deux demandes simultanées ne voient jamais la même. Elle n'est rendue que sur un
 * refus certain ; réponse perdue, panne ou redémarrage la gardent.
 */
export async function sendInMarketingSlot<T>(
  slot: {
    /** Une tentative = une clé : déjà prise, elle ne repart pas. */
    key: string;
    now: Date;
    /** Admis au lancement de sa campagne : seules les places prises l'arrêtent, pas les envois prévus. */
    campaignMessage?: boolean;
    client?: Pick<typeof db, '$transaction' | 'marketingEmailSlot'>;
  },
  send: () => Promise<T>,
): Promise<T> {
  const client = slot.client ?? db;
  const day = dayWindow(slot.now).start;
  const verdict = await client
    .$transaction(async (tx) => {
      await lockDailyEmailBudget(tx);
      const room = slot.campaignMessage
        ? env.MARKETING_EMAIL_DAILY_BUDGET - (await tx.marketingEmailSlot.count({ where: { day } }))
        : await countRemainingDailyEmailBudget(tx, slot.now);
      if (room < 1) return 'FULL';
      const { count } = await tx.marketingEmailSlot.createMany({
        data: [{ key: slot.key, day }],
        skipDuplicates: true,
      });
      return count === 1 ? 'TAKEN' : 'DUPLICATE';
    })
    .catch((cause: unknown) => {
      throw new MarketingEmailNotSubmitted('MARKETING_EMAIL_SLOT_UNAVAILABLE', { cause });
    });
  if (verdict === 'FULL') throw new MarketingEmailNotSubmitted(MARKETING_QUOTA_REACHED);
  // Déjà soumise une fois : on ignore ce qu'elle est devenue.
  if (verdict === 'DUPLICATE') throw new Error('PROVIDER_RESULT_UNKNOWN');

  // Un retrait en échec garde la place : un envoi de moins vaut mieux qu'un de trop.
  const release = () =>
    client.marketingEmailSlot
      .deleteMany({ where: { key: slot.key } })
      .catch((err: unknown) => logger.warn({ err }, 'marketing email slot not released'));
  try {
    const result = await send();
    if ((result as { outcome?: string } | undefined)?.outcome === 'failure_certain')
      await release();
    return result;
  } catch (error) {
    if (classifyNotificationError(error) === 'failure_certain') await release();
    throw error;
  }
}

/** Refuse un lancement dont l'audience dépasse le reste du budget du jour d'envoi. */
export async function assertDailyEmailBudget(
  tx: Prisma.TransactionClient,
  audienceCount: number,
  sendAt: Date,
  excludeCampaignId?: string,
): Promise<void> {
  if (audienceCount > (await remainingDailyEmailBudget(tx, sendAt, excludeCampaignId))) {
    throw new Error('MARKETING_DAILY_BUDGET_EXCEEDED');
  }
}

export async function prepareMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
  /** Version que le gérant a sous les yeux : une écriture faite ailleurs depuis refuse l'envoi. */
  expectedUpdatedAt?: Date;
}): Promise<MarketingCampaign> {
  const campaign = await getMarketingCampaign(args);
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (campaign.status !== MarketingCampaignStatus.DRAFT) {
    throw new Error('CAMPAIGN_NOT_DRAFT');
  }
  if (campaign.audienceCount < 1) throw new Error('AUDIENCE_EMPTY');
  return db.$transaction(async (tx) => {
    if (args.expectedUpdatedAt) {
      // La ligne reste verrouillée jusqu'à la préparation : aucune écriture ne s'intercale.
      const current = await tx.marketingCampaign.updateMany({
        where: {
          id: campaign.id,
          restaurantId: args.restaurantId,
          status: MarketingCampaignStatus.DRAFT,
          updatedAt: args.expectedUpdatedAt,
        },
        data: { lastErrorCode: null },
      });
      if (!current.count) throw new Error('CAMPAIGN_CHANGED');
    }
    await ensureCampaignMessages(campaign.id, campaign.channel, tx);
    return tx.marketingCampaign.update({
      where: { id: campaign.id },
      data: { status: MarketingCampaignStatus.READY, lastErrorCode: null },
    });
  });
}

export const SEND_HOURS = { start: 8, end: 20 } as const;

/**
 * Vrai entre 8 h et 20 h, à la fois à l'heure de la campagne et à celle du restaurant : ses clients ne
 * reçoivent rien la nuit. Un fuseau illisible ne prouve rien, donc n'autorise rien.
 */
export function withinSendHours(
  campaignTimezone: string | null | undefined,
  restaurantTimezone: string | null | undefined,
  at: Date,
): boolean {
  return [campaignTimezone, restaurantTimezone].every((timezone) => {
    try {
      const { time } = utcToZonedParts(at, timezone || 'Europe/Paris');
      const hour = Number(time.slice(0, 2));
      return hour >= SEND_HOURS.start && hour < SEND_HOURS.end;
    } catch {
      return false;
    }
  });
}

/**
 * Contrôles communs à « envoyer » et « programmer » pour une campagne lancée à la main. Un brouillon est
 * accepté et préparé dans la même transaction : refusé, il reste un brouillon modifiable.
 * shortcut: e-mail seulement, les liens signés rendent les SMS trop longs ; rouvrir le SMS avec des
 * liens courts et l'accord du fournisseur.
 */
async function restaurantTimezone(restaurantId: string): Promise<string | undefined> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  return restaurant?.timezone;
}

function assertServiceAhead(target: ServiceWindow, timezone: string | undefined, at: Date): void {
  if (hasServiceEnded(target, timezone, at)) throw new Error(TARGET_SERVICE_ENDED);
}

/** Mentions du message qui contredisent le service annoncé : tant qu'il en reste, rien ne part. */
async function staleMentions(campaign: {
  id: string;
  subject: string | null;
  bodyTemplate: string;
  targetServiceStart: Date | null;
}): Promise<ReturnType<typeof staleInvitation>> {
  if (!campaign.targetServiceStart) return [];
  const { date, time } = utcToZonedParts(campaign.targetServiceStart, 'Europe/Paris');
  const visual = await db.marketingCampaignVisual.findUnique({
    where: { campaignId: campaign.id },
    select: { house: true },
  });
  return staleInvitation(
    {
      subject: campaign.subject,
      body: campaign.bodyTemplate,
      headline: (visual?.house as { headline?: string } | null | undefined)?.headline,
    },
    { date, service: time === '00:00' ? 'midi' : 'soir' },
  );
}

/** « Maintenir » : retenu seulement si c'est bien l'écart que le gérant vient de lire. */
export async function keepCardIssue(args: {
  restaurantId: string;
  campaignId: string;
  circumstances: string;
  actor: string | undefined;
}): Promise<void> {
  const campaign = await db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
    include: { visual: { select: { house: true } } },
  });
  const issue = campaign && (await cardIssue(db, campaign));
  if (!issue || issue.decision.circumstances !== args.circumstances) return;
  const { kind, subject, circumstances } = issue.decision;
  const key = { campaignId: args.campaignId, kind, subject };
  const value = { circumstances, decidedByHash: hashActor(args.actor), decidedAt: new Date() };
  await db.marketingStudioDecision.upsert({
    where: { campaignId_kind_subject: key },
    create: { ...key, ...value },
    update: value,
  });
}

export async function assertCampaignCanLaunch(
  campaign: MarketingCampaign,
  sendAt: Date,
): Promise<void> {
  if (campaign.status === MarketingCampaignStatus.DRAFT && campaign.audienceCount < 1) {
    throw new Error('AUDIENCE_EMPTY');
  }
  if (campaign.channel === MarketingChannel.SMS || campaign.channel === MarketingChannel.WHATSAPP) {
    throw new Error('CAMPAIGN_CHANNEL_NOT_OPEN');
  }
  const timezone = await restaurantTimezone(campaign.restaurantId);
  const { targetServiceStart: start, targetServiceEnd: end } = campaign;
  if (start && end) assertServiceAhead({ start, end }, timezone, sendAt);
  // Un service visé est jugé avec ses créneaux (`targetServiceCheck`) ; sans lui, la page suffit.
  else if (hasBookingLink(campaign.bodyTemplate) && !(await bookingOnline(campaign.restaurantId))) {
    throw new Error(BOOKING_LINK_OFFLINE);
  }
  if ((await staleMentions(campaign)).length > 0) throw new Error(CAMPAIGN_STALE_DATE);
  if (!withinSendHours(campaign.timezone, timezone, sendAt)) {
    throw new Error(CAMPAIGN_OUTSIDE_HOURS);
  }
  const visual = await db.marketingCampaignVisual.findUnique({
    where: { campaignId: campaign.id },
    select: { house: true, photoDataUrl: true },
  });
  const issue = await cardIssue(db, { ...campaign, visual });
  if (issue) throw new CardCheckError(issue);
  if (!(await photoAllowed(db, campaign.restaurantId, visual?.photoDataUrl))) {
    throw new PhotoRightsError();
  }
  // En dernier : on ne demande de confirmer une adresse que pour un envoi qui partirait.
  await assertReplyAddressReady(campaign);
}

export async function scheduleMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
  scheduledAt: Date;
}): Promise<MarketingCampaign> {
  const scheduledAt = args.scheduledAt;
  if (Number.isNaN(scheduledAt.getTime())) throw new Error('scheduledAt must be valid');
  if (scheduledAt.getTime() <= Date.now()) throw new Error('scheduledAt must be in the future');
  const campaign = await getMarketingCampaign(args);
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (
    campaign.status !== MarketingCampaignStatus.READY &&
    campaign.status !== MarketingCampaignStatus.DRAFT
  ) {
    throw new Error('CAMPAIGN_NOT_READY');
  }
  await assertCampaignCanLaunch(campaign, scheduledAt);
  return db.$transaction(async (tx) => {
    if (campaign.channel === MarketingChannel.EMAIL) {
      await assertDailyEmailBudget(tx, campaign.audienceCount, scheduledAt);
    }
    if (campaign.status === MarketingCampaignStatus.DRAFT) {
      await ensureCampaignMessages(campaign.id, campaign.channel, tx);
    }
    return tx.marketingCampaign.update({
      where: { id: campaign.id },
      data: { status: MarketingCampaignStatus.SCHEDULED, scheduledAt, lastErrorCode: null },
    });
  });
}

/** Retire une programmation : la campagne redevient prête, donc modifiable. */
export async function unscheduleMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<MarketingCampaign> {
  const released = await db.marketingCampaign.updateMany({
    where: {
      id: args.campaignId,
      restaurantId: args.restaurantId,
      status: MarketingCampaignStatus.SCHEDULED,
    },
    data: { status: MarketingCampaignStatus.READY, scheduledAt: null },
  });
  const campaign = await getMarketingCampaign(args);
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (released.count !== 1) throw new Error('CAMPAIGN_NOT_SCHEDULED');
  return campaign;
}

/** Atomically claims a READY/SCHEDULED campaign for a worker. */
export async function startMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
  now?: Date;
}): Promise<MarketingCampaign> {
  const now = args.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new Error('now must be valid');
  const campaign = await getMarketingCampaign(args);
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (
    campaign.status !== MarketingCampaignStatus.DRAFT &&
    campaign.status !== MarketingCampaignStatus.READY &&
    campaign.status !== MarketingCampaignStatus.SCHEDULED
  ) {
    if (campaign.status === MarketingCampaignStatus.SENDING) {
      throw new Error('CAMPAIGN_ALREADY_RUNNING');
    }
    throw new Error('CAMPAIGN_NOT_READY');
  }
  if (campaign.status === MarketingCampaignStatus.SCHEDULED && campaign.scheduledAt) {
    if (campaign.scheduledAt.getTime() > now.getTime()) {
      throw new Error('CAMPAIGN_NOT_DUE');
    }
  }
  await assertCampaignCanLaunch(campaign, now);
  // Le lancement repasse le contrôle pour le jour réel d'envoi, sans compter ses propres messages.
  await db.$transaction(async (tx) => {
    if (campaign.channel === MarketingChannel.EMAIL) {
      await assertDailyEmailBudget(tx, campaign.audienceCount, now, campaign.id);
    }
    if (campaign.status === MarketingCampaignStatus.DRAFT) {
      await ensureCampaignMessages(campaign.id, campaign.channel, tx);
    }
    const claimed = await tx.marketingCampaign.updateMany({
      where: {
        id: campaign.id,
        restaurantId: args.restaurantId,
        // Statut lu plus haut : deux lancements simultanés ne passent pas tous les deux.
        status: campaign.status,
      },
      data: {
        status: MarketingCampaignStatus.SENDING,
        startedAt: now,
        completedAt: null,
        lastErrorCode: null,
      },
    });
    if (claimed.count !== 1) throw new Error('CAMPAIGN_ALREADY_RUNNING');
  });
  const updated = await getMarketingCampaign(args);
  if (!updated) throw new Error('CAMPAIGN_NOT_FOUND');
  return updated;
}

export async function cancelMarketingCampaign(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<MarketingCampaign> {
  const campaign = await getMarketingCampaign(args);
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');
  if (
    campaign.status === MarketingCampaignStatus.SENT ||
    campaign.status === MarketingCampaignStatus.CANCELLED
  ) {
    throw new Error('CAMPAIGN_NOT_CANCELLABLE');
  }
  return db.marketingCampaign.update({
    where: { id: campaign.id },
    data: { status: MarketingCampaignStatus.CANCELLED, completedAt: new Date() },
  });
}
