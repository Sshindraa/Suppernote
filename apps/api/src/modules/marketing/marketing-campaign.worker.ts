import { createHash } from 'node:crypto';
import { DelayedError, UnrecoverableError, Worker, type Job } from 'bullmq';
import { MarketingCampaignStatus, MarketingMessageStatus, type PrismaClient } from '@prisma/client';
import { env } from '../../env';
import { db } from '../../shared/db/client';
import { sendEmail } from '../../shared/email';
import { sendSms } from '../../shared/telnyx/client';
import { sendWhatsApp } from '../../shared/telnyx/client';
import {
  classifyNotificationError,
  NotificationProviderRefusedError,
  normalizeNotificationSendResult,
  type NotificationSendResult,
} from '../../shared/queue/notification-idempotency';
import { redisQueue } from '../../shared/redis/client';
import { logger } from '../../shared/logger/pino';
import { setupWorkerListeners, jobLogger } from '../../shared/queue/workers/helper';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';
import type { MessagingUsageContext } from '../usage/messaging-usage.service';
import {
  buildMarketingReservationLink,
  dayWindow,
  ensureCampaignMessages,
  MAX_SENDS_PER_FREQUENCY_WINDOW,
  messageWasNotSent,
  remainingDailyEmailBudget,
  sendInMarketingSlot,
  MarketingEmailNotSubmitted,
  MARKETING_QUOTA_REACHED,
  CAMPAIGN_OUTSIDE_HOURS,
  TARGET_SERVICE_SEND_INTERRUPTED,
  BOOKING_LINK_OFFLINE,
  hasBookingLink,
  type StoppedServiceCode,
  renderMarketingTemplate,
  usesReservationLink,
  marketingFromHeader,
  marketingRecipientAllowlist,
  templateCustomer,
  withinSendHours,
} from './marketing-campaign.service';
import { composeMarketingEmail } from './marketing-email';
import { isRealRecipient, REPLY_ADDRESS_UNVERIFIED, verifiedReplyAddress } from './reply-address';
import { CARD_CHANGED, cardIssue } from './card-check';
import { PHOTO_RIGHTS, photoAllowed } from './photo-rights';
import { HOUSE_MAIL_OUTDATED, houseMailOutdated } from './house/house-mail-state';
import { takesBookings } from './house/house.service';
import { outsideMarketingPilot } from './marketing-pilot';
import { selectVipReactivation } from './vip-reactivation';
import { targetServiceTableStop } from './fill-service.service';
import { targetServiceCheck } from './service-send-window';
import {
  avoidRuleFor,
  checkRecipientEligibility,
  solicitedSinceCheck,
} from './recipient-eligibility';
import { loadOptedOutCustomerIds } from './marketing-opt-out.service';
import {
  resolveMarketingPermission,
  type MarketingChannelCode,
} from './marketing-permission.service';
import {
  buildMarketingUnsubscribeUrl,
  createMarketingUnsubscribeToken,
} from './marketing-unsubscribe.service';
import { createMarketingAttributionLink } from './marketing-attribution.service';

export type MarketingCampaignJobData = {
  campaignId: string;
  restaurantId: string;
};

type CampaignWorkerDb = Pick<
  PrismaClient,
  | 'marketingCampaign'
  | 'campaignMessage'
  | 'marketingPermission'
  | 'marketingSuppression'
  | 'marketingOptOut'
  | 'marketingFrequencyWindow'
  | 'reservation'
  | 'customerConsent'
  | 'customer'
  | 'restaurant'
  | 'restaurantReplyAddress'
  | 'connectSite'
  | 'marketingStudioDecision'
  | 'marketingPhotoRight'
  | 'marketingEmailSlot'
  | '$transaction'
> & {
  campaignAudienceMember: PrismaClient['campaignAudienceMember'];
};

/** Petit lot : la relecture reste légère et reste fraîche pendant l'envoi. */
const SEND_BATCH_SIZE = 25;
/** Autant d'échecs d'affilée chez le fournisseur ne viennent plus d'une adresse : on suspend. */
const FAILURES_BEFORE_PAUSE = 3;

export type MarketingCampaignWorkerDependencies = {
  db: CampaignWorkerDb;
  sendSms: typeof sendSms;
  sendEmail: typeof sendEmail;
  sendWhatsApp: typeof sendWhatsApp;
  createUnsubscribeToken: typeof createMarketingUnsubscribeToken;
  /** Injected in tests; production persists a signed campaign link per recipient. */
  createAttributionLink?: typeof createMarketingAttributionLink;
  sendsEnabled: boolean;
  /** Expéditeur dédié aux e-mails marketing ; `null` refuse tout envoi e-mail. */
  marketingEmailFrom: string | null;
  now: () => Date;
};

/** A provider attempt older than this is no longer safe to leave in-flight. */
export const MARKETING_MESSAGE_STALE_AFTER_MS = 15 * 60 * 1000;

function defaultDependencies(): MarketingCampaignWorkerDependencies {
  return {
    db,
    sendSms,
    sendEmail,
    sendWhatsApp,
    createUnsubscribeToken: createMarketingUnsubscribeToken,
    createAttributionLink: createMarketingAttributionLink,
    sendsEnabled: process.env.MARKETING_SENDS_ENABLED === 'true',
    marketingEmailFrom: env.MARKETING_EMAIL_FROM ?? null,
    now: () => new Date(),
  };
}

function validNow(now: Date): Date {
  if (Number.isNaN(now.getTime())) throw new Error('now must be valid');
  return now;
}

/**
 * Atomically consumes one send slot. The conditional update wins when a row
 * already exists; the unique constraint handles the first-writer race.
 */
export async function reserveMarketingFrequencySlot(
  input: {
    restaurantId: string;
    customerId: string;
    channel: MarketingChannelCode;
    now: Date;
  },
  writer: Pick<PrismaClient, 'marketingFrequencyWindow'>,
): Promise<boolean> {
  const { start, end } = dayWindow(input.now);
  const where = {
    restaurantId: input.restaurantId,
    customerId: input.customerId,
    channel: input.channel,
    windowStart: start,
  };
  const updated = await writer.marketingFrequencyWindow.updateMany({
    where: { ...where, sendCount: { lt: MAX_SENDS_PER_FREQUENCY_WINDOW } },
    data: { sendCount: { increment: 1 }, windowEnd: end },
  });
  if (updated.count === 1) return true;
  try {
    await writer.marketingFrequencyWindow.create({
      data: { ...where, windowEnd: end, sendCount: 1 },
    });
    return true;
  } catch (error) {
    // Prisma's P2002 is the expected race when another worker inserted the
    // same first-day row. A conditional retry preserves the cap.
    if (
      !(error instanceof Error) ||
      !('code' in error) ||
      (error as { code?: string }).code !== 'P2002'
    ) {
      throw error;
    }
    const raced = await writer.marketingFrequencyWindow.updateMany({
      where: { ...where, sendCount: { lt: MAX_SENDS_PER_FREQUENCY_WINDOW } },
      data: { sendCount: { increment: 1 }, windowEnd: end },
    });
    return raced.count === 1;
  }
}

/**
 * Rend le créneau réservé pour un message dont on est certain qu'il n'est pas parti. Un résultat
 * incertain (délai dépassé) garde son créneau : mieux vaut un envoi de moins qu'un de trop.
 */
export async function releaseMarketingFrequencySlot(
  input: {
    restaurantId: string;
    customerId: string;
    channel: MarketingChannelCode;
    now: Date;
  },
  writer: Pick<PrismaClient, 'marketingFrequencyWindow'>,
): Promise<void> {
  await writer.marketingFrequencyWindow.updateMany({
    where: {
      restaurantId: input.restaurantId,
      customerId: input.customerId,
      channel: input.channel,
      windowStart: dayWindow(input.now).start,
      sendCount: { gt: 0 },
    },
    data: { sendCount: { decrement: 1 } },
  });
}

function hashPhone(phone: string): string {
  return createHash('sha256').update(phone.trim().toLowerCase()).digest('hex');
}

async function legacyOptedIn(
  deps: MarketingCampaignWorkerDependencies,
  restaurantId: string,
  phone: string,
): Promise<boolean> {
  const row = await deps.db.customerConsent.findFirst({
    where: { restaurantId, subjectHash: hashPhone(phone), marketingOptIn: true },
    select: { subjectHash: true },
  });
  return Boolean(row);
}

function safeErrorCode(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const normalized = raw
    .replace(/[^\s@]+@[^\s@]+/g, 'EMAIL')
    .toUpperCase()
    .replace(/[^A-Z0-9_:-]+/g, '_')
    .slice(0, 80);
  return normalized || 'PROVIDER_ERROR';
}

async function markMessage(
  deps: MarketingCampaignWorkerDependencies,
  messageId: string,
  status: MarketingMessageStatus,
  data: Record<string, unknown> = {},
): Promise<boolean> {
  const updated = await deps.db.campaignMessage.updateMany({
    where: { id: messageId, status: MarketingMessageStatus.SENDING },
    data: { status, ...data },
  });
  return updated.count === 1;
}

async function markCampaignCounter(
  deps: MarketingCampaignWorkerDependencies,
  campaignId: string,
  field: 'acceptedCount' | 'failedCount',
): Promise<void> {
  await deps.db.marketingCampaign.update({
    where: { id: campaignId },
    data: { [field]: { increment: 1 } },
  });
}

/** Le dernier incident d'un envoi ne remplace jamais le motif d'un arrêt, d'une pause ou d'une annulation. */
async function noteCampaignError(
  deps: MarketingCampaignWorkerDependencies,
  campaign: { id: string; restaurantId: string },
  lastErrorCode: string,
): Promise<void> {
  await deps.db.marketingCampaign.updateMany({
    where: {
      id: campaign.id,
      restaurantId: campaign.restaurantId,
      status: MarketingCampaignStatus.SENDING,
    },
    data: { lastErrorCode },
  });
}

/** Met la campagne en pause pour de bon. Une annulation ou un motif déjà posé ne sont pas écrasés. */
async function stopForService(
  deps: MarketingCampaignWorkerDependencies,
  campaign: { id: string; restaurantId: string },
  lastErrorCode: StoppedServiceCode,
  /** Version lue, avant le départ : une campagne modifiée depuis n'est pas arrêtée à l'aveugle. */
  updatedAt?: Date,
): Promise<number> {
  const stopped = await deps.db.marketingCampaign.updateMany({
    where: {
      id: campaign.id,
      restaurantId: campaign.restaurantId,
      updatedAt,
      status: {
        in: [
          MarketingCampaignStatus.READY,
          MarketingCampaignStatus.SCHEDULED,
          MarketingCampaignStatus.SENDING,
        ],
      },
    },
    data: { status: MarketingCampaignStatus.PAUSED, lastErrorCode },
  });
  return stopped.count;
}

/**
 * Écriture refusée parce que la campagne a changé depuis sa lecture (prix corrigé, report). Encore en
 * attente : la tâche est rejouée et relit tout. Sinon, un autre l'a prise en main.
 */
async function retryIfStillWaiting(
  deps: MarketingCampaignWorkerDependencies,
  campaign: { id: string; restaurantId: string },
): Promise<void> {
  const latest = await deps.db.marketingCampaign.findFirst({
    where: { id: campaign.id, restaurantId: campaign.restaurantId },
    select: { status: true },
  });
  if (
    latest?.status === MarketingCampaignStatus.READY ||
    latest?.status === MarketingCampaignStatus.SCHEDULED
  ) {
    throw new Error('CAMPAIGN_CHANGED');
  }
}

/**
 * A process can die after claiming a row and before persisting the provider
 * result. We do not automatically resend such a row: the provider may have
 * accepted it already. Marking it failed with an explicit review code keeps
 * the campaign resumable by an operator without creating a blind duplicate.
 */
async function failStaleMessageClaims(
  deps: MarketingCampaignWorkerDependencies,
  campaign: { id: string; restaurantId: string },
  now: Date,
): Promise<number> {
  const staleBefore = new Date(now.getTime() - MARKETING_MESSAGE_STALE_AFTER_MS);
  const result = await deps.db.campaignMessage.updateMany({
    where: {
      campaignId: campaign.id,
      status: MarketingMessageStatus.SENDING,
      updatedAt: { lt: staleBefore },
    },
    data: {
      status: MarketingMessageStatus.FAILED,
      errorCode: 'STALE_CLAIM_MANUAL_REVIEW',
    },
  });
  if (result.count > 0) {
    await deps.db.marketingCampaign.update({
      where: { id: campaign.id },
      data: { failedCount: { increment: result.count } },
    });
    await noteCampaignError(deps, campaign, 'STALE_CLAIM_MANUAL_REVIEW');
  }
  return result.count;
}

async function eligibility(
  deps: MarketingCampaignWorkerDependencies,
  args: {
    restaurantId: string;
    customer: { id: string; phone: string; emailNormalized: string | null };
    requireExplicitOptIn?: boolean;
    channel: MarketingChannelCode;
    now: Date;
  },
): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  const [permission, suppression, activeCustomer] = await Promise.all([
    deps.db.marketingPermission.findUnique({
      where: { customerId_channel: { customerId: args.customer.id, channel: args.channel } },
      select: { status: true },
    }),
    deps.db.marketingSuppression.findFirst({
      where: {
        restaurantId: args.restaurantId,
        customerId: args.customer.id,
        OR: [{ channel: null }, { channel: args.channel }],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: args.now } }] }],
      },
      select: { reason: true },
    }),
    deps.db.customer.findFirst({
      where: {
        id: args.customer.id,
        restaurantId: args.restaurantId,
        archivedAt: null,
        mergedIntoId: null,
        ...(args.channel === 'EMAIL'
          ? { emailNormalized: args.customer.emailNormalized }
          : { phone: args.customer.phone }),
      },
      select: { id: true },
    }),
  ]);
  if (!activeCustomer) return { allowed: false, reason: 'CUSTOMER_INACTIVE' };
  if (suppression) return { allowed: false, reason: `SUPPRESSED_${suppression.reason}` };
  // Last check before the provider call: an opposition survives the erasure of the customer record.
  // Without the register key nothing can be verified, so the message is not sent.
  const optOut = await loadOptedOutCustomerIds(
    {
      restaurantId: args.restaurantId,
      channel: args.channel,
      customers: [
        {
          id: args.customer.id,
          phone: args.customer.phone,
          emailNormalized: args.customer.emailNormalized,
        },
      ],
    },
    deps.db,
  );
  if (!optOut.checked) return { allowed: false, reason: 'OPT_OUT_REGISTER_UNAVAILABLE' };
  if (optOut.optedOut.has(args.customer.id))
    return { allowed: false, reason: 'OPTED_OUT_REGISTER' };
  const legacy =
    !args.requireExplicitOptIn &&
    args.channel !== 'WHATSAPP' &&
    !permission &&
    (await legacyOptedIn(deps, args.restaurantId, args.customer.phone));
  const resolved = resolveMarketingPermission({
    channel: args.channel,
    channelStatus: permission?.status,
    legacyMarketingOptIn: legacy,
  });
  if (!resolved.allowed) return { allowed: false, reason: resolved.reason };
  if (args.channel === 'EMAIL' && !args.customer.emailNormalized) {
    return { allowed: false, reason: 'NO_CONTACT' };
  }
  if (args.channel !== 'EMAIL' && !args.customer.phone) {
    return { allowed: false, reason: 'NO_CONTACT' };
  }
  const allowlist = marketingRecipientAllowlist();
  if (allowlist) {
    const contact =
      args.channel === 'EMAIL' ? args.customer.emailNormalized : args.customer.phone.trim();
    if (!contact || !allowlist.has(contact.toLowerCase())) {
      return { allowed: false, reason: 'NOT_IN_TEST_ALLOWLIST' };
    }
  }
  return { allowed: true };
}

async function sendOne(
  deps: MarketingCampaignWorkerDependencies,
  campaign: {
    id: string;
    restaurantId: string;
    channel: MarketingChannelCode;
    subject: string | null;
    bodyTemplate: string;
    targetServiceStart?: Date | null;
    visual?: { photoDataUrl: string | null; house: unknown } | null;
    restaurant: {
      name: string;
      slug: string | null;
      managerEmail: string;
      formattedAddress?: string | null;
    };
  },
  message: {
    id: string;
    customerId: string;
    customer: { id: string; name: string | null; phone: string; emailNormalized: string | null };
  },
  now: Date,
  replyAddress: string | null,
): Promise<{ result: NotificationSendResult; renderedBody: string }> {
  let attributionToken: string | undefined;
  if (usesReservationLink(campaign.bodyTemplate) && campaign.restaurant.slug) {
    const createAttributionLink = deps.createAttributionLink ?? createMarketingAttributionLink;
    const attribution = await createAttributionLink({
      restaurantId: campaign.restaurantId,
      campaignId: campaign.id,
      customerId: message.customer.id,
      issuedAt: now,
    });
    attributionToken = attribution.token;
  }
  const unsubscribeToken = await deps.createUnsubscribeToken({
    restaurantId: campaign.restaurantId,
    customerId: message.customer.id,
    channel: campaign.channel,
    issuedAt: now,
  });
  const context = {
    customer: templateCustomer(message.customer.name),
    restaurant: { name: campaign.restaurant.name, slug: campaign.restaurant.slug },
    reservationLink: buildMarketingReservationLink(
      campaign.restaurant.slug,
      attributionToken,
      campaign.targetServiceStart,
    ),
    unsubscribeUrl: buildMarketingUnsubscribeUrl(unsubscribeToken),
  };
  const rendered = renderMarketingTemplate(campaign.bodyTemplate, context);
  const usage: MessagingUsageContext = {
    restaurantId: campaign.restaurantId,
    sourceType: 'marketing_campaign',
    sourceId: message.id,
    metadata: { messageType: 'marketing_campaign', campaignId: campaign.id },
  };

  if (campaign.channel === 'SMS') {
    return {
      result: normalizeNotificationSendResult(
        await deps.sendSms(message.customer.phone, rendered, usage),
        'telnyx',
        'sms',
      ),
      renderedBody: rendered,
    };
  }
  if (campaign.channel === 'EMAIL') {
    if (!message.customer.emailNormalized) throw new Error('NO_CONTACT');
    // Garde-fou : sans expéditeur dédié, sendEmail retomberait sur EMAIL_FROM.
    if (!deps.marketingEmailFrom) throw new Error('MARKETING_EMAIL_FROM_MISSING');
    const { emailNormalized: to } = message.customer;
    const from = marketingFromHeader(campaign.restaurant.name, deps.marketingEmailFrom);
    return {
      result: normalizeNotificationSendResult(
        await sendInMarketingSlot(
          { key: message.id, now: validNow(deps.now()), campaignMessage: true, client: deps.db },
          () =>
            deps.sendEmail({
              to,
              subject: campaign.subject ?? campaign.restaurant.name,
              ...composeMarketingEmail({
                body: rendered,
                visual: campaign.visual,
                restaurant: campaign.restaurant,
                reservationUrl: context.reservationLink,
                unsubscribeUrl: context.unsubscribeUrl,
              }),
              from,
              // Sans adresse confirmée, seuls des destinataires fictifs arrivent jusqu'ici.
              replyTo: replyAddress ?? normalizeCustomerEmail(campaign.restaurant.managerEmail),
              // Désinscription en un clic (RFC 8058) : Gmail et Outlook affichent un bouton natif.
              headers: {
                'List-Unsubscribe': `<${context.unsubscribeUrl}>`,
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
              },
              usage,
            }),
        ),
        'resend',
        'email',
      ),
      renderedBody: rendered,
    };
  }
  if (process.env.MARKETING_WHATSAPP_ENABLED !== 'true') {
    throw new Error('WHATSAPP_MARKETING_DISABLED');
  }
  return {
    result: normalizeNotificationSendResult(
      await deps.sendWhatsApp(message.customer.phone, rendered, usage),
      'telnyx',
      'whatsapp',
    ),
    renderedBody: rendered,
  };
}

/**
 * Réserve un message. Le verrou du restaurant rend la règle des sept jours sûre entre deux campagnes
 * qui partent en même temps : la seconde voit le message réservé par la première.
 */
async function claimUnlessSolicited(
  deps: MarketingCampaignWorkerDependencies,
  args: {
    restaurantId: string;
    campaignId: string;
    messageId: string;
    customerIds: string[];
  },
): Promise<'CLAIMED' | 'SOLICITED' | 'LOST'> {
  return deps.db.$transaction(async (tx) => {
    const key = `marketing-send:${args.restaurantId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const solicited = await solicitedSinceCheck(tx, { ...args, sendAt: validNow(deps.now()) });
    const claimed = await tx.campaignMessage.updateMany({
      where: { id: args.messageId, status: MarketingMessageStatus.PENDING },
      data: solicited
        ? { status: MarketingMessageStatus.CANCELLED, errorCode: 'SOLICITED' }
        : { status: MarketingMessageStatus.SENDING },
    });
    if (claimed.count !== 1) return 'LOST';
    return solicited ? 'SOLICITED' : 'CLAIMED';
  });
}

/** Processes a campaign in bounded batches and is safe to replay. */
export async function processMarketingCampaignJob(
  job: Job<MarketingCampaignJobData>,
  dependencies: MarketingCampaignWorkerDependencies = defaultDependencies(),
  token?: string,
): Promise<{ processed: number; accepted: number; failed: number }> {
  const log = jobLogger(job);
  if (!dependencies.sendsEnabled) throw new Error('MARKETING_SENDS_DISABLED');
  const now = validNow(dependencies.now());
  const campaign = await dependencies.db.marketingCampaign.findFirst({
    where: { id: job.data.campaignId, restaurantId: job.data.restaurantId },
    include: {
      legacyReactivation: { select: { createdAt: true } },
      segment: { select: { systemKey: true } },
      audienceMembers: { take: 1, select: { snapshot: true } },
      visual: { select: { photoDataUrl: true, house: true } },
      restaurant: {
        select: {
          name: true,
          slug: true,
          managerEmail: true,
          formattedAddress: true,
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
  if (!campaign) return { processed: 0, accepted: 0, failed: 0 };
  // Une campagne en pause ne reprend pas seule : une tâche rejouée n'a rien à faire.
  if (
    campaign.status === MarketingCampaignStatus.CANCELLED ||
    campaign.status === MarketingCampaignStatus.SENT ||
    campaign.status === MarketingCampaignStatus.PAUSED
  ) {
    return { processed: 0, accepted: 0, failed: 0 };
  }
  if (
    campaign.status !== MarketingCampaignStatus.READY &&
    campaign.status !== MarketingCampaignStatus.SCHEDULED &&
    campaign.status !== MarketingCampaignStatus.SENDING
  ) {
    throw new Error('CAMPAIGN_NOT_READY');
  }

  // Old queued SMS approvals cannot be reused as approval for an email.
  const vipList = campaign.legacyReactivation;
  if (vipList && campaign.channel !== 'EMAIL') {
    await dependencies.db.marketingCampaign.updateMany({
      where: { id: campaign.id, restaurantId: campaign.restaurantId, status: campaign.status },
      data: {
        status: MarketingCampaignStatus.CANCELLED,
        lastErrorCode: 'REACTIVATION_EMAIL_ONLY',
        completedAt: now,
      },
    });
    return { processed: 0, accepted: 0, failed: 0 };
  }

  // En cours d'envoi, `updatedAt` bouge à chaque message : la version ne protège que l'avant-départ.
  const version =
    campaign.status === MarketingCampaignStatus.SENDING ? undefined : campaign.updatedAt;
  const target =
    campaign.targetServiceStart && campaign.targetServiceEnd
      ? { start: campaign.targetServiceStart, end: campaign.targetServiceEnd }
      : null;
  const hasLink = hasBookingLink(campaign.bodyTemplate);
  let deadLink = !target && hasLink && !takesBookings(campaign.restaurant);
  let service = target ? targetServiceCheck(target, campaign.restaurant, hasLink) : null;
  const stopped = service?.stop(now) ?? null;
  if (stopped) {
    const failed = await failStaleMessageClaims(dependencies, campaign, now);
    if (!(await stopForService(dependencies, campaign, stopped, version))) {
      await retryIfStillWaiting(dependencies, campaign);
    }
    log.warn({ campaignId: campaign.id, reason: stopped }, 'marketing campaign stopped');
    return { processed: 0, accepted: 0, failed };
  }

  // Tâche en avance sur l'heure choisie : on la repousse, sans la consommer.
  if (
    campaign.status === MarketingCampaignStatus.SCHEDULED &&
    campaign.scheduledAt &&
    campaign.scheduledAt > now
  ) {
    if (!token) throw new Error('CAMPAIGN_NOT_DUE');
    await job.moveToDelayed(campaign.scheduledAt.getTime(), token);
    throw new DelayedError();
  }

  // Relue avant chaque client, pour qu'un retrait arrête l'envoi aussitôt. Les destinataires fictifs
  // (essais, tests) ne l'exigent pas.
  let replyAddress: string | null = null;
  let replyMissing = false;
  let photoRevoked = false;
  // Essai d'un autre établissement, ou heure d'envoi passée : rien n'est appelé, annulé ni consommé.
  const stopReason = (): StoppedServiceCode | null => {
    const at = validNow(dependencies.now());
    if (outsideMarketingPilot(campaign.restaurantId, campaign.channel)) {
      return TARGET_SERVICE_SEND_INTERRUPTED;
    }
    const ended = service?.stop(at);
    if (ended) return ended;
    if (deadLink) return BOOKING_LINK_OFFLINE;
    if (replyMissing) return REPLY_ADDRESS_UNVERIFIED;
    if (photoRevoked) return PHOTO_RIGHTS;
    // Avant le premier message, pas message par message : la campagne s'arrête entière.
    if (houseMailOutdated(campaign.visual?.house, campaign.bodyTemplate, at)) {
      return HOUSE_MAIL_OUTDATED;
    }
    return withinSendHours(campaign.timezone, campaign.restaurant.timezone, at)
      ? null
      : CAMPAIGN_OUTSIDE_HOURS;
  };
  const hold = async (reason: StoppedServiceCode, readAt?: Date): Promise<void> => {
    if (vipList) {
      // Une relance VIP se relance depuis sa page, avec son accord explicite : elle redevient prête.
      const { count } = await dependencies.db.marketingCampaign.updateMany({
        where: {
          id: campaign.id,
          restaurantId: campaign.restaurantId,
          updatedAt: readAt,
          status: { in: [MarketingCampaignStatus.READY, MarketingCampaignStatus.SENDING] },
        },
        data: { status: MarketingCampaignStatus.READY, lastErrorCode: reason },
      });
      if (!count && readAt) await retryIfStillWaiting(dependencies, campaign);
    } else if (!(await stopForService(dependencies, campaign, reason, readAt)) && readAt) {
      await retryIfStillWaiting(dependencies, campaign);
    }
    log.warn({ campaignId: campaign.id, reason }, 'marketing campaign stopped');
  };
  const held = stopReason();
  if (held) {
    await hold(held, version);
    return { processed: 0, accepted: 0, failed: 0 };
  }

  // Programmation refusée par une tentative précédente : redevenue « prête », elle attend le gérant.
  if (
    campaign.status === MarketingCampaignStatus.READY &&
    !vipList &&
    (campaign.lastErrorCode === CARD_CHANGED ||
      campaign.lastErrorCode === PHOTO_RIGHTS ||
      campaign.lastErrorCode === 'MARKETING_DAILY_BUDGET_EXCEEDED' ||
      campaign.lastErrorCode === 'MARKETING_EMAIL_FROM_MISSING')
  ) {
    return { processed: 0, accepted: 0, failed: 0 };
  }

  // Au départ, la carte et le droit à la photo sont relus. Un écart nouveau retient l'annonce avant
  // le premier message : elle redevient prête, sa date gardée, et rien ne repart sans le gérant.
  if (campaign.status !== MarketingCampaignStatus.SENDING) {
    const { restaurantId, visual } = campaign;
    const held = (await cardIssue(dependencies.db, campaign))
      ? CARD_CHANGED
      : (await photoAllowed(dependencies.db, restaurantId, visual?.photoDataUrl))
        ? null
        : PHOTO_RIGHTS;
    if (held) {
      const { count } = await dependencies.db.marketingCampaign.updateMany({
        where: {
          id: campaign.id,
          restaurantId: campaign.restaurantId,
          status: campaign.status,
          updatedAt: version,
        },
        data: { status: MarketingCampaignStatus.READY, lastErrorCode: held },
      });
      if (!count) await retryIfStillWaiting(dependencies, campaign);
      log.warn({ campaignId: campaign.id, reason: held }, 'marketing campaign held');
      return { processed: 0, accepted: 0, failed: 0 };
    }
  }

  if (campaign.channel === 'EMAIL' && !dependencies.marketingEmailFrom) {
    // Refus avant tout appel fournisseur : la campagne redevient prête, sans destinataire consommé.
    await dependencies.db.marketingCampaign.updateMany({
      where: {
        id: campaign.id,
        restaurantId: campaign.restaurantId,
        status: { in: [MarketingCampaignStatus.SENDING, MarketingCampaignStatus.SCHEDULED] },
      },
      data: {
        status: MarketingCampaignStatus.READY,
        lastErrorCode: 'MARKETING_EMAIL_FROM_MISSING',
      },
    });
    throw new UnrecoverableError('MARKETING_EMAIL_FROM_MISSING');
  }

  if (campaign.status !== MarketingCampaignStatus.SENDING) {
    const claim = {
      where: {
        id: campaign.id,
        restaurantId: job.data.restaurantId,
        status: { in: [MarketingCampaignStatus.READY, MarketingCampaignStatus.SCHEDULED] },
        // Réservée seulement si rien n'a changé depuis la lecture : c'est ce texte qui partira.
        updatedAt: campaign.updatedAt,
      },
      data: { status: MarketingCampaignStatus.SENDING, startedAt: now, lastErrorCode: null },
    };
    if (
      (campaign.status === MarketingCampaignStatus.SCHEDULED || vipList) &&
      campaign.channel === 'EMAIL'
    ) {
      // Une programmation repasse le contrôle pour le jour réel d'envoi : elle peut partir après sa
      // date. Refusée, elle redevient prête, sans destinataire consommé.
      const verdict = await dependencies.db.$transaction(async (tx) => {
        if (campaign.audienceCount > (await remainingDailyEmailBudget(tx, now, campaign.id))) {
          return 'BUDGET_EXCEEDED';
        }
        const claimed = await tx.marketingCampaign.updateMany({
          ...claim,
          where: { ...claim.where, restaurantId: job.data.restaurantId },
        });
        return claimed.count === 1 ? 'CLAIMED' : 'LOST';
      });
      if (verdict === 'BUDGET_EXCEEDED') {
        const refused = await dependencies.db.marketingCampaign.updateMany({
          where: {
            id: campaign.id,
            restaurantId: job.data.restaurantId,
            status: campaign.status,
            updatedAt: campaign.updatedAt,
          },
          data: {
            status: MarketingCampaignStatus.READY,
            lastErrorCode: 'MARKETING_DAILY_BUDGET_EXCEEDED',
          },
        });
        if (!refused.count) await retryIfStillWaiting(dependencies, campaign);
        // Sans relance : la campagne est redevenue prête, une relance l'enverrait sans ce contrôle.
        throw new UnrecoverableError('MARKETING_DAILY_BUDGET_EXCEEDED');
      }
      if (verdict === 'LOST') {
        await retryIfStillWaiting(dependencies, campaign);
        return { processed: 0, accepted: 0, failed: 0 };
      }
    } else {
      const claimed = await dependencies.db.marketingCampaign.updateMany({
        ...claim,
        where: { ...claim.where, restaurantId: job.data.restaurantId },
      });
      if (claimed.count !== 1) {
        await retryIfStillWaiting(dependencies, campaign);
        return { processed: 0, accepted: 0, failed: 0 };
      }
    }
  }

  await ensureCampaignMessages(campaign.id, campaign.channel, dependencies.db);
  const { selectionGoal: goal, segmentKey } = (campaign.audienceMembers?.[0]?.snapshot ?? {}) as {
    selectionGoal?: unknown;
    segmentKey?: string;
  };
  // La même règle qu'à la préparation, propre à l'objectif de la campagne.
  const avoid = avoidRuleFor({
    goal,
    objective: campaign.objective,
    vipReactivation: Boolean(vipList),
    segmentKey: campaign.segment?.systemKey ?? segmentKey,
    fill: !goal && Boolean(target) && !campaign.segmentId,
  });
  // Réservations, doublons et invitations récentes relus au départ. Une lecture en échec lève :
  // rien ne part.
  const recheck = (customerIds: string[]) => {
    const at = validNow(dependencies.now());
    return checkRecipientEligibility({
      restaurantId: campaign.restaurantId,
      channel: campaign.channel,
      customerIds,
      sendAt: at,
      moment: 'SEND',
      campaignId: campaign.id,
      targetServiceStart: campaign.targetServiceStart,
      avoid,
      now: at,
    });
  };
  let processed = 0;
  let accepted = 0;
  let failuresInARow = 0;
  let failed = await failStaleMessageClaims(dependencies, campaign, now);
  // L'heure est relue avant chaque destinataire ; la disponibilité, elle, une fois par lot.
  let halted = false;
  const haltIfDue = async (): Promise<boolean> => {
    const reason = stopReason();
    if (!reason) return false;
    halted = true;
    await hold(reason);
    return true;
  };
  while (!halted) {
    const latest = await dependencies.db.marketingCampaign.findFirst({
      where: { id: campaign.id, restaurantId: campaign.restaurantId },
      select: { status: true },
    });
    if (
      !latest ||
      latest.status === MarketingCampaignStatus.CANCELLED ||
      latest.status === MarketingCampaignStatus.PAUSED ||
      latest.status === MarketingCampaignStatus.FAILED ||
      latest.status === MarketingCampaignStatus.SENT
    ) {
      break;
    }
    const messages = await dependencies.db.campaignMessage.findMany({
      where: { campaignId: campaign.id, status: MarketingMessageStatus.PENDING },
      orderBy: { id: 'asc' },
      take: SEND_BATCH_SIZE,
      include: {
        customer: { select: { id: true, name: true, phone: true, emailNormalized: true } },
      },
    });
    if (messages.length === 0) break;
    // Avant chaque lot, horaires et fermetures sont relus : une fermeture saisie pendant l'envoi
    // arrête le lot suivant. Une lecture en échec n'autorise rien.
    if (target || hasLink) {
      const restaurant = await dependencies.db.restaurant.findUnique({
        where: { id: campaign.restaurantId },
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
      });
      if (restaurant && target) service = targetServiceCheck(target, restaurant, hasLink);
      else if (restaurant) deadLink = !takesBookings(restaurant);
    }
    if (await haltIfDue()) break;
    // Puis les tables : plus rien à réserver pour ce service = la campagne s'arrête, sans envoi.
    const nothingToBook =
      service &&
      (await targetServiceTableStop({
        restaurantId: campaign.restaurantId,
        slots: service.slots,
        minLeadTimeMinutes: service.leadMinutes,
        online: hasLink,
        now: validNow(dependencies.now()),
      }));
    if (nothingToBook) {
      await dependencies.db.marketingCampaign.updateMany({
        where: {
          id: campaign.id,
          restaurantId: campaign.restaurantId,
          status: MarketingCampaignStatus.SENDING,
        },
        data: { status: MarketingCampaignStatus.PAUSED, lastErrorCode: nothingToBook },
      });
      log.warn({ campaignId: campaign.id, reason: nothingToBook }, 'marketing campaign stopped');
      break;
    }
    const verdict = await recheck(messages.map((message) => message.customer.id));
    for (const message of messages) {
      const current = await dependencies.db.marketingCampaign.findFirst({
        where: { id: campaign.id, restaurantId: campaign.restaurantId },
        select: { status: true },
      });
      if (
        !current ||
        current.status === MarketingCampaignStatus.CANCELLED ||
        current.status === MarketingCampaignStatus.PAUSED
      ) {
        break;
      }
      if (campaign.channel === 'EMAIL') {
        replyAddress = await verifiedReplyAddress(campaign.restaurantId, dependencies.db);
        replyMissing = !replyAddress && isRealRecipient(message.customer.emailNormalized);
      }
      // Un retrait fait ailleurs pendant l'envoi arrête le reste avant le message suivant.
      const { restaurantId, visual } = campaign;
      photoRevoked = !(await photoAllowed(dependencies.db, restaurantId, visual?.photoDataUrl));
      if (await haltIfDue()) break;
      const currentCustomer = message.customer;
      // Relue pour cette personne, avant de réserver son message : une réservation prise, déplacée ou
      // rétablie pendant l'envoi l'écarte.
      const latestCheck = await recheck([currentCustomer.id]);
      const claim = await claimUnlessSolicited(dependencies, {
        restaurantId: campaign.restaurantId,
        campaignId: campaign.id,
        messageId: message.id,
        customerIds: verdict.sameAddress.get(currentCustomer.id) ?? [currentCustomer.id],
      });
      if (claim === 'LOST') continue;
      processed++;
      if (claim === 'SOLICITED') continue;
      // Le créneau de pression commerciale n'est consommé que par un message qui part.
      const releaseSlot = () =>
        releaseMarketingFrequencySlot(
          {
            restaurantId: campaign.restaurantId,
            customerId: currentCustomer.id,
            channel: campaign.channel,
            now,
          },
          dependencies.db,
        ).catch((releaseError) => {
          log.warn(
            { campaignId: campaign.id, messageId: message.id, err: safeErrorCode(releaseError) },
            'marketing frequency slot not released',
          );
        });
      let reserved = false;
      try {
        if (vipList) {
          const { customers } = await selectVipReactivation(
            {
              restaurantId: campaign.restaurantId,
              ids: [currentCustomer.id],
              currentCampaignId: campaign.id,
              selectedAt: vipList.createdAt,
              now: dependencies.now(),
            },
            dependencies.db,
          );
          if (!customers.length) {
            await markMessage(dependencies, message.id, MarketingMessageStatus.CANCELLED, {
              errorCode: 'REACTIVATION_NO_LONGER_ELIGIBLE',
            });
            continue;
          }
        }
        const allowed = await eligibility(dependencies, {
          requireExplicitOptIn: Boolean(vipList),
          restaurantId: campaign.restaurantId,
          customer: currentCustomer,
          channel: campaign.channel,
          now,
        });
        if (!allowed.allowed) {
          // Registre illisible : on ne sait pas, donc on suspend au lieu d'écarter la personne.
          if (allowed.reason === 'OPT_OUT_REGISTER_UNAVAILABLE') throw new Error(allowed.reason);
          await markMessage(dependencies, message.id, MarketingMessageStatus.CANCELLED, {
            errorCode: allowed.reason,
          });
          continue;
        }
        const refusal =
          verdict.refused.get(currentCustomer.id) ?? latestCheck.refused.get(currentCustomer.id);
        if (refusal) {
          await markMessage(dependencies, message.id, MarketingMessageStatus.CANCELLED, {
            errorCode: refusal,
          });
          continue;
        }
        reserved = await reserveMarketingFrequencySlot(
          {
            restaurantId: campaign.restaurantId,
            customerId: currentCustomer.id,
            channel: campaign.channel,
            now,
          },
          dependencies.db,
        );
        if (!reserved) {
          await markMessage(dependencies, message.id, MarketingMessageStatus.CANCELLED, {
            errorCode: 'FREQUENCY_CAP',
          });
          continue;
        }
        // Consent can change between the first eligibility query and the
        // frequency slot reservation. Check it once more immediately before
        // making the external provider call.
        const stillAllowed = await eligibility(dependencies, {
          requireExplicitOptIn: Boolean(vipList),
          restaurantId: campaign.restaurantId,
          customer: currentCustomer,
          channel: campaign.channel,
          now,
        });
        if (!stillAllowed.allowed) {
          if (stillAllowed.reason === 'OPT_OUT_REGISTER_UNAVAILABLE') {
            throw new Error(stillAllowed.reason);
          }
          await markMessage(dependencies, message.id, MarketingMessageStatus.CANCELLED, {
            errorCode: stillAllowed.reason,
          });
          continue;
        }
        const beforeProvider = await dependencies.db.marketingCampaign.findFirst({
          where: { id: campaign.id, restaurantId: campaign.restaurantId },
          select: { status: true },
        });
        if (!beforeProvider || beforeProvider.status === MarketingCampaignStatus.CANCELLED) {
          await markMessage(dependencies, message.id, MarketingMessageStatus.CANCELLED, {
            errorCode: 'CAMPAIGN_CANCELLED',
          });
          await releaseSlot();
          continue;
        }
        if (
          beforeProvider.status === MarketingCampaignStatus.PAUSED ||
          beforeProvider.status === MarketingCampaignStatus.FAILED ||
          beforeProvider.status === MarketingCampaignStatus.SENT
        ) {
          await markMessage(dependencies, message.id, MarketingMessageStatus.PENDING, {
            errorCode: null,
          });
          await releaseSlot();
          continue;
        }
        // Dernier contrôle, au plus près de l'appel fournisseur. Un appel déjà parti n'est pas rappelé.
        if (await haltIfDue()) {
          await markMessage(dependencies, message.id, MarketingMessageStatus.PENDING, {
            errorCode: null,
          });
          processed--;
          await releaseSlot();
          break;
        }
      } catch (error) {
        // Rien n'est parti : le message reste à envoyer, la campagne s'arrête là.
        await markMessage(dependencies, message.id, MarketingMessageStatus.PENDING, {
          errorCode: null,
        });
        if (reserved) await releaseSlot();
        throw error;
      }
      try {
        const sent = await sendOne(dependencies, campaign, message, now, replyAddress);
        const result = sent.result;
        if (result.outcome !== 'success') {
          throw new Error(
            result.outcome === 'unknown'
              ? 'PROVIDER_RESULT_UNKNOWN'
              : (result.reason ?? 'PROVIDER_REFUSED'),
          );
        }
        const transitioned = await markMessage(
          dependencies,
          message.id,
          MarketingMessageStatus.ACCEPTED,
          {
            provider: result.provider,
            providerMessageId: result.providerMessageId ?? null,
            renderedBody: sent.renderedBody,
            acceptedAt: now,
            sentAt: now,
          },
        );
        if (transitioned) {
          await markCampaignCounter(dependencies, campaign.id, 'acceptedCount');
          accepted++;
        }
        failuresInARow = 0;
      } catch (error) {
        // Aucune place prise : le fournisseur n'a rien reçu, le message reste à envoyer.
        if (error instanceof MarketingEmailNotSubmitted) {
          await markMessage(dependencies, message.id, MarketingMessageStatus.PENDING, {
            errorCode: null,
          });
          processed--;
          await releaseSlot();
          if (error.message !== MARKETING_QUOTA_REACHED) throw error;
          halted = true;
          await hold(MARKETING_QUOTA_REACHED);
          break;
        }
        // Réponse perdue ou panne du fournisseur : l'e-mail est peut-être parti, donc jamais « non envoyé ».
        const cause = error instanceof Error ? error.cause : undefined;
        const errorCode =
          error instanceof NotificationProviderRefusedError
            ? 'PROVIDER_REFUSED' // notre limiteur de débit : le fournisseur n'a pas été appelé
            : cause && classifyNotificationError(cause) === 'unknown'
              ? 'PROVIDER_RESULT_UNKNOWN'
              : safeErrorCode(error);
        const transitioned = await markMessage(
          dependencies,
          message.id,
          MarketingMessageStatus.FAILED,
          {
            errorCode,
          },
        );
        if (transitioned) {
          await noteCampaignError(dependencies, campaign, errorCode);
          await markCampaignCounter(dependencies, campaign.id, 'failedCount');
          failed++;
          if (messageWasNotSent(errorCode)) await releaseSlot();
        }
        log.warn(
          { campaignId: campaign.id, messageId: message.id, errorCode },
          'marketing message failed',
        );
        // Quota, clé refusée, fournisseur en panne : on s'arrête avant de consommer toute la liste.
        if (++failuresInARow === FAILURES_BEFORE_PAUSE) {
          halted = true;
          await hold(TARGET_SERVICE_SEND_INTERRUPTED);
          break;
        }
      }
    }
  }

  const [pending, sending] = await Promise.all([
    dependencies.db.campaignMessage.count({
      where: { campaignId: campaign.id, status: MarketingMessageStatus.PENDING },
    }),
    dependencies.db.campaignMessage.count({
      where: { campaignId: campaign.id, status: MarketingMessageStatus.SENDING },
    }),
  ]);
  if (pending === 0 && sending > 0 && token) {
    // Réservé par un processus arrêté (redéploiement) : revenir quand il sera « à vérifier ».
    await job.moveToDelayed(
      validNow(dependencies.now()).getTime() + MARKETING_MESSAGE_STALE_AFTER_MS + 1000,
      token,
    );
    throw new DelayedError();
  }
  if (pending === 0 && sending === 0) {
    // Seule une campagne encore en envoi se termine : annulation et pause restent.
    await dependencies.db.marketingCampaign.updateMany({
      where: {
        id: campaign.id,
        restaurantId: campaign.restaurantId,
        status: MarketingCampaignStatus.SENDING,
      },
      data: {
        status: failed > 0 ? MarketingCampaignStatus.FAILED : MarketingCampaignStatus.SENT,
        completedAt: validNow(dependencies.now()), // la fin de l'envoi, pas son départ
      },
    });
  }
  return { processed, accepted, failed };
}

/**
 * Plus aucune tentative ne viendra (lecture en panne, tâche bloquée) : la campagne est suspendue au
 * lieu de rester « Envoi en cours ». Une annulation est gardée et rien n'est renvoyé.
 */
export async function closeAbandonedCampaign(
  job: Pick<Job<MarketingCampaignJobData>, 'data' | 'finishedOn'> | undefined,
  database: Pick<CampaignWorkerDb, 'marketingCampaign'> = db,
): Promise<void> {
  if (!job?.finishedOn) return;
  const unfinished = {
    id: job.data.campaignId,
    restaurantId: job.data.restaurantId,
    status: { in: [MarketingCampaignStatus.SCHEDULED, MarketingCampaignStatus.SENDING] },
  };
  const campaign = await database.marketingCampaign.findFirst({
    where: unfinished,
    select: { legacyReactivation: { select: { id: true } } },
  });
  if (!campaign) return;
  await database.marketingCampaign.updateMany({
    where: unfinished,
    data: {
      // Une relance VIP se relance depuis sa page, avec son accord explicite : elle redevient prête.
      status: campaign.legacyReactivation
        ? MarketingCampaignStatus.READY
        : MarketingCampaignStatus.PAUSED,
      lastErrorCode: TARGET_SERVICE_SEND_INTERRUPTED,
    },
  });
}

export const marketingCampaignWorker = new Worker(
  'marketing-campaign',
  (job, token) =>
    processMarketingCampaignJob(job as Job<MarketingCampaignJobData>, undefined, token),
  { connection: redisQueue, concurrency: 2 },
);

setupWorkerListeners(marketingCampaignWorker);
marketingCampaignWorker.on('failed', (job) => {
  closeAbandonedCampaign(job as Job<MarketingCampaignJobData> | undefined).catch((err) => {
    logger.error({ err, campaignId: job?.data.campaignId }, 'abandoned campaign left in sending');
  });
});
