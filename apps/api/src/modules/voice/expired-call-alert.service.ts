import { db } from '../../shared/db/client';
import { redisCache } from '../../shared/redis/client';
import { logger } from '../../shared/logger/pino';
import { dispatchAlertEmail } from '../../shared/observability/alert-dispatcher';

const EXPIRED_CALL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const OPS_ALERT_PENDING_TTL_SECONDS = 10 * 60;
const OPS_ALERT_SENT_TTL_SECONDS = 14 * 24 * 60 * 60;
const SUSPENDED_SUBSCRIPTION_STATUSES = ['canceled', 'incomplete_expired', 'unpaid'];

export interface ExpiredCallAdminRow {
  restaurantId: string;
  restaurantName: string;
  expiredAt: string;
  transfersDuringGrace: number;
}

export type ExpiredCallOpsAlertResult =
  | 'not_due'
  | 'deduplicated'
  | 'sent'
  | 'failed'
  | 'unavailable';

function isoWeekKey(date: Date): string {
  const utcDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = (utcDate.getUTCDay() + 6) % 7;
  utcDate.setUTCDate(utcDate.getUTCDate() - weekday + 3);
  const weekYear = utcDate.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(weekYear, 0, 4));
  const firstWeekday = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstWeekday + 3);
  const week =
    1 + Math.round((utcDate.getTime() - firstThursday.getTime()) / (7 * 24 * 60 * 60 * 1000));
  return `${weekYear}-W${String(week).padStart(2, '0')}`;
}

function opsAlertKey(restaurantId: string, week: string): string {
  return `billing-suspended:ops-email:${restaurantId}:${week}`;
}

function isDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

export async function sendExpiredCallOpsAlert(
  input: { restaurantId: string; restaurantName: string; expiresAt: Date },
  now = new Date(),
): Promise<ExpiredCallOpsAlertResult> {
  if (!isDate(input.expiresAt) || !Number.isFinite(now.getTime())) return 'unavailable';
  const graceEndsAt = new Date(input.expiresAt.getTime() + EXPIRED_CALL_GRACE_MS);
  if (now.getTime() < graceEndsAt.getTime()) return 'not_due';
  if (!process.env.ALERT_EMAIL_TO?.trim()) {
    logger.warn({ restaurantId: input.restaurantId }, 'Ops email alert is not configured');
    return 'unavailable';
  }

  const week = isoWeekKey(now);
  const key = opsAlertKey(input.restaurantId, week);
  try {
    const claimed = await redisCache.set(key, 'pending', 'EX', OPS_ALERT_PENDING_TTL_SECONDS, 'NX');
    if (claimed !== 'OK') return 'deduplicated';
  } catch {
    logger.warn(
      { restaurantId: input.restaurantId },
      'Unable to claim expired-call ops email alert',
    );
    return 'unavailable';
  }

  let transfersDuringGrace: number;
  try {
    transfersDuringGrace = await db.usageEvent.count({
      where: {
        restaurantId: input.restaurantId,
        sourceType: 'expired_call_transferred',
        occurredAt: { gte: input.expiresAt, lt: graceEndsAt },
      },
    });
  } catch {
    await redisCache.del(key).catch(() => undefined);
    logger.warn({ restaurantId: input.restaurantId }, 'Unable to count expired-call transfers');
    return 'failed';
  }

  const result = await dispatchAlertEmail({
    kind: 'expired_restaurant_after_grace',
    severity: 'warning',
    summary: 'Restaurant suspendu après la période de grâce téléphonique',
    detail: [
      `Restaurant : ${input.restaurantName}`,
      `Identifiant : ${input.restaurantId}`,
      `Date d’expiration : ${input.expiresAt.toISOString()}`,
      `Transferts pendant la grâce (7 jours) : ${transfersDuringGrace}`,
      `Semaine ISO : ${week}`,
    ].join('\n'),
    sms: false,
  }).catch(() => undefined);

  if (result?.ok) {
    try {
      await redisCache.set(key, 'sent', 'EX', OPS_ALERT_SENT_TTL_SECONDS);
    } catch {
      logger.warn(
        { restaurantId: input.restaurantId },
        'Unable to persist expired-call email deduplication',
      );
    }
    return 'sent';
  }

  await redisCache.del(key).catch(() => undefined);
  logger.warn({ restaurantId: input.restaurantId }, 'Expired-call ops email was not accepted');
  return 'failed';
}

export async function resetExpiredCallOpsAlert(
  restaurantId: string,
  now = new Date(),
): Promise<void> {
  try {
    await redisCache.del(opsAlertKey(restaurantId, isoWeekKey(now)));
  } catch {
    logger.warn({ restaurantId }, 'Unable to reset expired-call ops email alert');
  }
}

export async function getExpiredCallAdminRows(now = new Date()): Promise<ExpiredCallAdminRow[]> {
  const cutoff = new Date(now.getTime() - EXPIRED_CALL_GRACE_MS);
  const billingWhere = {
    stripeSubscriptionId: { not: null },
    subscriptionStatus: { in: SUSPENDED_SUBSCRIPTION_STATUSES },
    subscriptionCurrentPeriodEnd: { not: null, lte: cutoff },
  };

  const [siteBillings, accountBillings] = await Promise.all([
    db.restaurantBilling.findMany({
      where: billingWhere,
      select: {
        subscriptionCurrentPeriodEnd: true,
        restaurant: { select: { id: true, name: true, siteStatus: true } },
      },
    }),
    db.restaurantAccountBilling.findMany({
      where: billingWhere,
      select: {
        subscriptionCurrentPeriodEnd: true,
        account: {
          select: {
            restaurants: {
              where: { siteStatus: 'ACTIVE' },
              select: { id: true, name: true, siteStatus: true },
            },
          },
        },
      },
    }),
  ]);

  const candidates = new Map<string, { restaurantName: string; expiresAt: Date }>();
  for (const billing of siteBillings) {
    const restaurant = billing.restaurant;
    if (restaurant.siteStatus !== 'ACTIVE' || !isDate(billing.subscriptionCurrentPeriodEnd))
      continue;
    candidates.set(restaurant.id, {
      restaurantName: restaurant.name,
      expiresAt: billing.subscriptionCurrentPeriodEnd,
    });
  }
  for (const billing of accountBillings) {
    if (!isDate(billing.subscriptionCurrentPeriodEnd)) continue;
    for (const restaurant of billing.account.restaurants) {
      if (restaurant.siteStatus !== 'ACTIVE') continue;
      candidates.set(restaurant.id, {
        restaurantName: restaurant.name,
        expiresAt: billing.subscriptionCurrentPeriodEnd,
      });
    }
  }

  const candidateRows = [...candidates.entries()];
  if (candidateRows.length === 0) return [];
  const transferEvents = await db.usageEvent.findMany({
    where: {
      sourceType: 'expired_call_transferred',
      OR: candidateRows.map(([restaurantId, candidate]) => ({
        restaurantId,
        occurredAt: {
          gte: candidate.expiresAt,
          lt: new Date(candidate.expiresAt.getTime() + EXPIRED_CALL_GRACE_MS),
        },
      })),
    },
    select: { restaurantId: true },
  });
  const transferCounts = new Map<string, number>();
  for (const event of transferEvents) {
    transferCounts.set(event.restaurantId, (transferCounts.get(event.restaurantId) ?? 0) + 1);
  }

  return candidateRows
    .map(([restaurantId, candidate]) => ({
      restaurantId,
      restaurantName: candidate.restaurantName,
      expiredAt: candidate.expiresAt.toISOString(),
      transfersDuringGrace: transferCounts.get(restaurantId) ?? 0,
    }))
    .sort((left, right) => left.expiredAt.localeCompare(right.expiredAt));
}
