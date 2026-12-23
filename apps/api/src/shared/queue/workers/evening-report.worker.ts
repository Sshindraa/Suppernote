import { Worker } from 'bullmq';
import { z } from 'zod';
import { redisQueue } from '../../redis/client';
import { db } from '../../db/client';
import { sendEmail } from '../../email';
import { logger } from '../../logger/pino';
import {
  buildEmptyDayNudgeEmail,
  buildLegacyReportEmail,
  buildReportEmail,
  buildReportSummary,
  normalizeRestaurantName,
} from '../../../modules/analytics/report.service';
import { setupWorkerListeners, jobLogger } from './helper';
import type { MessagingUsageContext } from '../../../modules/usage/messaging-usage.service';
import { env } from '../../../env';
import { getBillingStatus } from '../../../modules/billing/billing.service';
import { COUNTED_RESERVATION_STATES } from '../../reservations/reservation-state';
import { utcToZonedParts } from '../../timezone/restaurant-time';
import {
  dayKeyInRestaurantTimeZone,
  normalizeRestaurantTimeZone,
  restaurantDayRange,
} from '../../timezone/restaurant-day';
import {
  acquireNotificationClaim,
  buildNotificationClaimKey,
  classifyNotificationError,
  normalizeNotificationSendResult,
  NotificationProviderRefusedError,
  recordNotificationResult,
  releaseNotificationClaim,
  type NotificationClaimStore,
  type NotificationSendResult,
} from '../notification-idempotency';

const REPORT_TIME_ZONE = 'Europe/Paris';
const EMPTY_DAY_CLAIM_TTL_SECONDS = 365 * 24 * 60 * 60;
const MANAGER_EMAIL_SCHEMA = z.string().email().max(254);

export interface EveningReportJobData {
  readonly restaurantId: string;
  readonly dayKey?: string;
  readonly idempotencyKey?: string;
}

export interface EveningReportDependencies {
  db: Pick<typeof db, 'call' | 'reservation' | 'restaurant'>;
  sendEmail: typeof sendEmail;
  redisQueue: NotificationClaimStore;
  env: Pick<
    typeof env,
    'EVENING_REPORTS_ENABLED' | 'EVENING_REPORT_COMMERCIAL_ENABLED' | 'DASHBOARD_URL'
  >;
  now: () => Date;
  log?: Pick<ReturnType<typeof jobLogger>, 'info' | 'warn'>;
}

/**
 * Preserve the scheduled occurrence date when a BullMQ job starts late. Repeat
 * jobs keep their scheduled timestamp in `opts.prevMillis`; `timestamp` is when
 * the job object was created and is not the occurrence date.
 */
export function resolveEveningReportJobData(
  data: EveningReportJobData,
  scheduledAt: number | undefined,
  commercialEnabled: boolean,
): EveningReportJobData {
  if (
    !commercialEnabled ||
    data.dayKey ||
    typeof scheduledAt !== 'number' ||
    !Number.isFinite(scheduledAt)
  ) {
    return data;
  }

  return {
    ...data,
    dayKey: utcToZonedParts(new Date(scheduledAt), REPORT_TIME_ZONE).date,
  };
}

function isValidDayKey(dayKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  const parsed = new Date(`${dayKey}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dayKey;
}

function isValidManagerEmail(value: string | null | undefined): value is string {
  return Boolean(value && MANAGER_EMAIL_SCHEMA.safeParse(value.trim()).success);
}

function reportUsage(restaurantId: string, dayKey: string): MessagingUsageContext {
  return {
    restaurantId,
    sourceType: 'evening_report',
    sourceId: `${restaurantId}:${dayKey}`,
    metadata: { messageType: 'evening_report' },
  };
}

async function sendClaimedEmail(input: {
  data: EveningReportJobData;
  deps: EveningReportDependencies;
  log: Pick<ReturnType<typeof jobLogger>, 'info' | 'warn'>;
  claimKey: string;
  dayKey: string;
  ttlSeconds?: number;
  email: Parameters<typeof sendEmail>[0];
  beforeSend?: () => void;
}): Promise<boolean> {
  const claim = await acquireNotificationClaim(
    input.deps.redisQueue,
    input.claimKey,
    { provider: 'resend', channel: 'email' },
    input.ttlSeconds,
  );
  if (!claim.acquired || !claim.token) {
    input.log.info(
      {
        restaurantId: input.data.restaurantId,
        dayKey: input.dayKey,
      },
      'evening report skipped (duplicate claim)',
    );
    return false;
  }

  input.beforeSend?.();
  let response: void | NotificationSendResult;
  try {
    response = await input.deps.sendEmail(input.email);
  } catch (error) {
    const outcome = classifyNotificationError(error);
    if (outcome === 'failure_certain') {
      await releaseNotificationClaim(input.deps.redisQueue, input.claimKey, claim.token);
      throw new NotificationProviderRefusedError('resend', 'email');
    }

    await recordNotificationResult(
      input.deps.redisQueue,
      input.claimKey,
      claim.token,
      'unknown',
      {
        provider: 'resend',
        channel: 'email',
      },
      input.ttlSeconds,
    );
    input.log.warn(
      { restaurantId: input.data.restaurantId, outcome: 'unknown' },
      'evening report send result unknown',
    );
    return false;
  }

  const result = normalizeNotificationSendResult(response, 'resend', 'email');
  if (result.outcome === 'failure_certain') {
    await releaseNotificationClaim(input.deps.redisQueue, input.claimKey, claim.token);
    throw new NotificationProviderRefusedError(result.provider, result.channel);
  }

  await recordNotificationResult(
    input.deps.redisQueue,
    input.claimKey,
    claim.token,
    result.outcome,
    {
      provider: result.provider,
      channel: result.channel,
      ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}),
    },
    input.ttlSeconds,
  );
  if (result.outcome === 'unknown') {
    input.log.warn(
      { restaurantId: input.data.restaurantId, outcome: 'unknown' },
      'evening report send result unknown',
    );
    return false;
  }
  return true;
}

async function processLegacyEveningReport(
  data: EveningReportJobData,
  deps: EveningReportDependencies,
  log: Pick<ReturnType<typeof jobLogger>, 'info' | 'warn'>,
): Promise<void> {
  const { restaurantId } = data;
  const restaurant = await deps.db.restaurant.findUnique({ where: { id: restaurantId } });
  if (!restaurant) {
    log.warn('restaurant not found, skipping evening report');
    return;
  }
  if (!restaurant.managerEmail) {
    log.warn('restaurant manager email missing, skipping evening report');
    return;
  }
  const timeZone = normalizeRestaurantTimeZone(
    (restaurant as { timezone?: string | null }).timezone,
  );
  const resolvedDayKey = data.dayKey ?? dayKeyInRestaurantTimeZone(deps.now(), timeZone);
  if (!isValidDayKey(resolvedDayKey)) {
    throw new Error(`Invalid evening report dayKey: ${resolvedDayKey}`);
  }
  const { gte: start, lt: end } = restaurantDayRange(resolvedDayKey, timeZone);
  const label = new Date(`${resolvedDayKey}T12:00:00.000Z`).toLocaleDateString('fr-FR', {
    timeZone: 'UTC',
  });
  const [calls, reservations] = await Promise.all([
    deps.db.call.findMany({ where: { restaurantId, createdAt: { gte: start, lt: end } } }),
    deps.db.reservation.findMany({
      where: { restaurantId, isTest: false, createdAt: { gte: start, lt: end } },
    }),
  ]);

  const realReservations = reservations.filter(
    (reservation) => (reservation as { isTest?: boolean }).isTest !== true,
  );
  const reserved = realReservations.filter(
    (reservation) => reservation.state === 'CONFIRMED',
  ).length;
  const cancelled = realReservations.filter(
    (reservation) => reservation.status === 'CANCELLED',
  ).length;
  const estimatedRevenue = realReservations
    .filter((reservation) => reservation.estimatedRevenue)
    .reduce((sum, reservation) => sum + Number(reservation.estimatedRevenue), 0);
  const sourceDate = resolvedDayKey;
  const usage: MessagingUsageContext = {
    restaurantId,
    sourceType: 'evening_report',
    sourceId: `${restaurantId}:${sourceDate}`,
    metadata: { messageType: 'evening_report' },
  };

  await deps.sendEmail({
    to: restaurant.managerEmail,
    subject: `📊 Résumé Suppernote — ${label}`,
    html: buildLegacyReportEmail({
      restaurantName: restaurant.name,
      totalCalls: calls.length,
      reserved,
      cancelled,
      estimatedRevenue,
      reservations: realReservations,
    }),
    usage,
  });

  log.info(
    { totalCalls: calls.length, reserved, cancelled, dayKey: resolvedDayKey },
    'evening report sent',
  );
}

async function processCommercialEveningReport(
  data: EveningReportJobData,
  deps: EveningReportDependencies,
  log: Pick<ReturnType<typeof jobLogger>, 'info' | 'warn'>,
): Promise<void> {
  const { restaurantId } = data;
  const restaurant = await deps.db.restaurant.findUnique({ where: { id: restaurantId } });
  if (!restaurant) {
    log.warn('restaurant not found, skipping evening report');
    return;
  }

  const now = deps.now();
  const billingStatus = await getBillingStatus({ restaurantId });
  if (
    billingStatus.subscriptionStatus !== 'trialing' ||
    (billingStatus.currentPeriodEnd !== null &&
      billingStatus.currentPeriodEnd !== undefined &&
      !(new Date(billingStatus.currentPeriodEnd).getTime() > now.getTime())) ||
    restaurant.siteStatus === 'ARCHIVED' ||
    !isValidManagerEmail(restaurant.managerEmail)
  ) {
    log.info({ restaurantId }, 'evening report skipped (not trialing)');
    return;
  }

  const timeZone = normalizeRestaurantTimeZone(
    (restaurant as { timezone?: string | null }).timezone,
  );
  const dayKey = data.dayKey ?? dayKeyInRestaurantTimeZone(now, timeZone);
  if (!isValidDayKey(dayKey)) throw new Error(`Invalid evening report dayKey: ${dayKey}`);
  const { gte: start, lt: end } = restaurantDayRange(dayKey, timeZone);
  const [calls, reservations] = await Promise.all([
    deps.db.call.findMany({
      where: { restaurantId, createdAt: { gte: start, lt: end } },
      select: { outcome: true },
    }),
    deps.db.reservation.findMany({
      where: { restaurantId, isTest: false, createdAt: { gte: start, lt: end } },
      select: {
        state: true,
        partySize: true,
        confirmedRevenue: true,
        estimatedRevenue: true,
        isTest: true,
      },
    }),
  ]);

  // Preserve dashboard answered_rate semantics: any non-null outcome is counted.
  const answeredCalls = calls.filter((call) => call.outcome !== null).length;
  const realReservations = reservations.filter(
    (reservation) => (reservation as { isTest?: boolean }).isTest !== true,
  );
  const countedReservations = realReservations.filter((reservation) =>
    (COUNTED_RESERVATION_STATES as readonly string[]).includes(reservation.state),
  );
  const reserved = countedReservations.length;
  const cancelled = realReservations.filter(
    (reservation) => reservation.state === 'CANCELLED',
  ).length;
  const estimatedRevenue = countedReservations.reduce(
    (sum, reservation) =>
      sum + Number(reservation.confirmedRevenue ?? reservation.estimatedRevenue ?? 0),
    0,
  );
  const totalCouverts = countedReservations.reduce(
    (sum, reservation) => sum + reservation.partySize,
    0,
  );
  const restaurantName = normalizeRestaurantName(restaurant.name);
  const summary = buildReportSummary(answeredCalls, reserved);
  const usage = reportUsage(restaurantId, dayKey);

  if (answeredCalls === 0) {
    const subject = `${restaurantName} : ${summary}`;
    const settingsUrl = `${deps.env.DASHBOARD_URL.replace(/\/$/, '')}/dashboard/settings`;
    const claimKey = buildNotificationClaimKey('evening-report-empty', restaurantId);
    const sent = await sendClaimedEmail({
      data,
      deps,
      log,
      claimKey,
      dayKey,
      ttlSeconds: EMPTY_DAY_CLAIM_TTL_SECONDS,
      email: {
        to: restaurant.managerEmail.trim(),
        subject,
        html: buildEmptyDayNudgeEmail(settingsUrl),
        usage,
      },
    });
    if (sent) {
      log.info({ restaurantId, dayKey }, 'evening report empty-day nudge sent');
    }
    return;
  }

  const subject = `${restaurantName} : ${summary}`;
  const claimKey = buildNotificationClaimKey('evening-report', `${restaurantId}:${dayKey}`);
  const sent = await sendClaimedEmail({
    data,
    deps,
    log,
    claimKey,
    dayKey,
    email: {
      to: restaurant.managerEmail.trim(),
      subject,
      html: buildReportEmail({
        restaurantName: restaurant.name,
        answeredCalls,
        reserved,
        cancelled,
        estimatedRevenue,
        totalCouverts,
      }),
      usage,
    },
    beforeSend: () => {
      log.info(
        { restaurantId, dayKey, answeredCalls, reserved, subject },
        'evening report prepared',
      );
    },
  });
  if (sent) {
    log.info({ restaurantId, dayKey, totalCalls: answeredCalls, reserved }, 'evening report sent');
  }
}

export async function processEveningReportJob(
  data: EveningReportJobData,
  deps: EveningReportDependencies,
): Promise<void> {
  const log = deps.log ?? logger;
  if (!deps.env.EVENING_REPORTS_ENABLED) {
    log.info('evening report skipped because email reports are disabled in this environment');
    return;
  }

  if (!deps.env.EVENING_REPORT_COMMERCIAL_ENABLED) {
    await processLegacyEveningReport(data, deps, log);
    return;
  }

  await processCommercialEveningReport(data, deps, log);
}

export const eveningReportWorker = new Worker(
  'evening-report',
  (job) => {
    const data = resolveEveningReportJobData(
      job.data as EveningReportJobData,
      job.opts.prevMillis,
      env.EVENING_REPORT_COMMERCIAL_ENABLED,
    );
    return processEveningReportJob(data, {
      db,
      sendEmail,
      redisQueue,
      env,
      now: () => new Date(),
      log: jobLogger(job),
    });
  },
  { connection: redisQueue, concurrency: 3 },
);

setupWorkerListeners(eveningReportWorker);
