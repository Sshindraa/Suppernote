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
import { utcToZonedParts, zonedTimeToUtc } from '../../timezone/restaurant-time';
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

function getLegacyReportDayRange(
  dayKey: string | undefined,
  now: Date,
): { start: Date; end: Date; label: string } {
  const base = dayKey ? new Date(`${dayKey}T00:00:00.000Z`) : new Date(now);
  if (Number.isNaN(base.getTime())) {
    throw new Error(`Invalid evening report dayKey: ${dayKey}`);
  }

  const start = new Date(base);
  start.setHours(0, 0, 0, 0);
  const end = new Date(base);
  end.setHours(23, 59, 59, 999);

  return { start, end, label: start.toLocaleDateString('fr-FR') };
}

function isValidDayKey(dayKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  const parsed = new Date(`${dayKey}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dayKey;
}

function nextDayKey(dayKey: string): string {
  const next = new Date(`${dayKey}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

function getCommercialReportDayRange(
  dayKey: string | undefined,
  now: Date,
): { dayKey: string; start: Date; end: Date } {
  const resolvedDayKey = dayKey ?? utcToZonedParts(now, REPORT_TIME_ZONE).date;
  if (!isValidDayKey(resolvedDayKey)) {
    throw new Error(`Invalid evening report dayKey: ${resolvedDayKey}`);
  }

  const start = zonedTimeToUtc(resolvedDayKey, '00:00', REPORT_TIME_ZONE);
  const nextStart = zonedTimeToUtc(nextDayKey(resolvedDayKey), '00:00', REPORT_TIME_ZONE);
  return {
    dayKey: resolvedDayKey,
    start,
    end: new Date(nextStart.getTime() - 1),
  };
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
  const { start, end, label } = getLegacyReportDayRange(data.dayKey, deps.now());
  const { restaurantId } = data;
  const [calls, reservations, restaurant] = await Promise.all([
    deps.db.call.findMany({ where: { restaurantId, createdAt: { gte: start, lte: end } } }),
    deps.db.reservation.findMany({ where: { restaurantId, createdAt: { gte: start, lte: end } } }),
    deps.db.restaurant.findUnique({ where: { id: restaurantId } }),
  ]);

  if (!restaurant) {
    log.warn('restaurant not found, skipping evening report');
    return;
  }
  if (!restaurant.managerEmail) {
    log.warn('restaurant manager email missing, skipping evening report');
    return;
  }

  const reserved = reservations.filter((reservation) => reservation.state === 'CONFIRMED').length;
  const cancelled = reservations.filter((reservation) => reservation.status === 'CANCELLED').length;
  const estimatedRevenue = reservations
    .filter((reservation) => reservation.estimatedRevenue)
    .reduce((sum, reservation) => sum + Number(reservation.estimatedRevenue), 0);
  const sourceDate = data.dayKey ?? start.toISOString().slice(0, 10);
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
      reservations,
    }),
    usage,
  });

  log.info(
    { totalCalls: calls.length, reserved, cancelled, dayKey: data.dayKey },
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

  const { dayKey, start, end } = getCommercialReportDayRange(data.dayKey, now);
  const [calls, reservations] = await Promise.all([
    deps.db.call.findMany({
      where: { restaurantId, createdAt: { gte: start, lte: end } },
      select: { outcome: true },
    }),
    deps.db.reservation.findMany({
      where: { restaurantId, createdAt: { gte: start, lte: end } },
      select: {
        state: true,
        partySize: true,
        confirmedRevenue: true,
        estimatedRevenue: true,
      },
    }),
  ]);

  // Preserve dashboard answered_rate semantics: any non-null outcome is counted.
  const answeredCalls = calls.filter((call) => call.outcome !== null).length;
  const countedReservations = reservations.filter((reservation) =>
    (COUNTED_RESERVATION_STATES as readonly string[]).includes(reservation.state),
  );
  const reserved = countedReservations.length;
  const cancelled = reservations.filter((reservation) => reservation.state === 'CANCELLED').length;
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
