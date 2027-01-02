import { Prisma } from '@prisma/client';
import type { Prisma as PrismaTypes } from '@prisma/client';
import { db } from '../../shared/db/client';
import { dispatchAlert } from '../../shared/observability/alert-dispatcher';
import { redisCache } from '../../shared/redis/client';
import { checkPhoneLine } from '../../shared/health/watchtower';
import type { LineCheck } from '../../shared/health/watchtower';
import { invalidateRestaurantContextCache } from '../restaurants/restaurant.service';
import { hasUsablePhone, normalizeTasks } from '../restaurants/onboarding.service';
import { requestGreetingWarm } from '../../shared/queue/greeting-warm';
import { awaitsFirstPayment, SUBSCRIPTION_ACCESS_SELECT } from '../billing/subscription-access';

export type PhoneLinePendingReason = 'POOL_EMPTY' | 'LINE_NOT_READY' | 'LINE_CHECK_UNAVAILABLE';

export type ReservedPhoneLine = {
  phoneNumber: string;
  telnyxPhoneNumberId: string | null;
};

export type ReserveLineResult = {
  line: ReservedPhoneLine | null;
  reason: PhoneLinePendingReason | null;
  skipped: boolean;
};

type ReservationTransaction = PrismaTypes.TransactionClient;

type RestaurantReservationState = {
  phoneNumber: string;
  onboardingTasks: unknown;
  account?: Parameters<typeof awaitsFirstPayment>[0];
};

async function updatePendingStatus(
  tx: ReservationTransaction,
  restaurantId: string,
  onboardingTasks: unknown,
  reason: PhoneLinePendingReason,
): Promise<void> {
  const tasks = normalizeTasks(onboardingTasks);
  tasks.phone = {
    ...tasks.phone,
    metadata: {
      ...(tasks.phone.metadata ?? {}),
      lineStatus: { state: 'pending', reason, at: new Date().toISOString() },
    },
  };

  await tx.restaurant.update({
    where: { id: restaurantId },
    data: {
      provisioningStatus: 'LINE_PENDING',
      onboardingTasks: tasks as unknown as PrismaTypes.InputJsonValue,
    },
  });
}

/** Reserves a pool line within the caller's restaurant-creation transaction. */
export async function reserveLine(
  tx: ReservationTransaction,
  restaurantId: string,
): Promise<ReserveLineResult> {
  const restaurant = (await tx.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: { phoneNumber: true, onboardingTasks: true, account: SUBSCRIPTION_ACCESS_SELECT },
  })) as RestaurantReservationState;

  if (hasUsablePhone(restaurant.phoneNumber) || awaitsFirstPayment(restaurant.account)) {
    return { line: null, reason: null, skipped: true };
  }

  // Serialize retries for the same restaurant before checking its current assignment.
  // The number selection and status transition remain a single UPDATE ... SKIP LOCKED query.
  await tx.$queryRaw<boolean[]>(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${restaurantId}, 0)) IS NULL AS locked`,
  );

  const existing = await tx.telnyxNumber.findUnique({
    where: { restaurantId },
    select: { status: true, phoneNumber: true, telnyxPhoneNumberId: true },
  });
  if (existing?.status === 'ASSIGNED') {
    return {
      line: {
        phoneNumber: existing.phoneNumber,
        telnyxPhoneNumberId: existing.telnyxPhoneNumberId,
      },
      reason: null,
      skipped: true,
    };
  }
  if (existing?.status === 'QUARANTINE') {
    return { line: null, reason: 'LINE_NOT_READY', skipped: true };
  }

  const lines = await tx.$queryRaw<ReservedPhoneLine[]>(Prisma.sql`
    UPDATE telnyx_numbers
    SET status = 'ASSIGNED', restaurant_id = ${restaurantId}, assigned_at = now(), updated_at = now()
    WHERE id = (
      SELECT id
      FROM telnyx_numbers
      WHERE status = 'FREE'
      ORDER BY created_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING phone_number AS "phoneNumber", telnyx_phone_number_id AS "telnyxPhoneNumberId"
  `);
  const line = lines[0] ?? null;

  if (line) return { line, reason: null, skipped: false };

  await updatePendingStatus(tx, restaurantId, restaurant.onboardingTasks, 'POOL_EMPTY');
  return { line: null, reason: 'POOL_EMPTY', skipped: false };
}

const LINE_CHECK_TIMEOUT_MS = 8_000;
const LOW_POOL_THRESHOLD = 2;

function withLineStatus(
  onboardingTasks: unknown,
  state: 'assigned' | 'pending',
  reason: PhoneLinePendingReason | null,
): PrismaTypes.InputJsonValue {
  const tasks = normalizeTasks(onboardingTasks);
  tasks.phone = {
    ...tasks.phone,
    metadata: {
      ...(tasks.phone.metadata ?? {}),
      lineStatus: { state, reason, at: new Date().toISOString() },
    },
  };
  return tasks as unknown as PrismaTypes.InputJsonValue;
}

async function safeDispatchAlert(payload: {
  kind: string;
  severity: 'warning' | 'critical';
  summary: string;
  detail: string;
}): Promise<void> {
  try {
    await dispatchAlert(payload);
  } catch {
    // Les alertes ne doivent jamais faire échouer l'inscription.
  }
}

async function notifyActivationFailure(
  severity: 'warning' | 'critical',
  reason: string,
): Promise<void> {
  await safeDispatchAlert({
    kind: 'phone_line_activation_failed',
    severity,
    summary: 'Une ligne téléphonique Suppernote ne peut pas être activée.',
    detail: `La vérification Telnyx a échoué : ${reason}`,
  });
}

async function checkLineWithinBudget(phoneNumberId: string): Promise<LineCheck> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<LineCheck>((resolve) => {
    timeout = setTimeout(
      () => resolve({ ok: false, indeterminate: true, reason: 'délai de vérification dépassé' }),
      LINE_CHECK_TIMEOUT_MS,
    );
  });

  try {
    return await Promise.race([checkPhoneLine(phoneNumberId, process.env.API_URL ?? ''), timedOut]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function updateRestaurantLineStatus(
  restaurantId: string,
  onboardingTasks: unknown,
  reason: PhoneLinePendingReason,
): Promise<void> {
  await db.restaurant.update({
    where: { id: restaurantId },
    data: {
      provisioningStatus: 'LINE_PENDING',
      onboardingTasks: withLineStatus(onboardingTasks, 'pending', reason),
    },
  });
}

export async function alertPhonePoolEmpty(): Promise<void> {
  await safeDispatchAlert({
    kind: 'phone_pool_empty',
    severity: 'warning',
    summary: 'Aucun numéro Suppernote libre.',
    detail: 'Les restaurants restent en attente d’une ligne ; réapprovisionnez le pool Telnyx.',
  });
}

/**
 * Émet l'alerte de niveau du pool (bas ou épuisé) dès que l'inventaire libre atteint le seuil.
 * Le niveau ne dépend pas de la vérification Telnyx : une ligne réservée puis mise en quarantaine
 * épuise le pool exactement comme une ligne activée.
 */
export async function alertPoolLevel(): Promise<void> {
  try {
    // tenant-scoping: global — seuil calculé sur l'inventaire partagé du pool Suppernote.
    const free = await db.telnyxNumber.count({ where: { status: 'FREE' } });
    if (free > LOW_POOL_THRESHOLD) return;

    // Une seule alerte par niveau et par jour : une rafale d'inscriptions ne doit pas inonder
    // le canal d'astreinte.
    const level = free === 0 ? 'empty' : 'low';
    const date = new Date().toISOString().slice(0, 10);
    const lock = await redisCache.set(`sokar:phone-pool:${level}:${date}`, '1', 'EX', 86_400, 'NX');
    if (lock !== 'OK') return;

    if (free === 0) {
      await alertPhonePoolEmpty();
      return;
    }

    await safeDispatchAlert({
      kind: 'phone_pool_low',
      severity: 'warning',
      summary: 'Le pool de numéros Suppernote est presque épuisé.',
      detail: `Numéros libres : ${free} (seuil : ${LOW_POOL_THRESHOLD}).`,
    });
  } catch {
    // Le niveau du pool est une alerte informative, pas une condition d'inscription.
  }
}

/** Verifies a reserved Telnyx line after the restaurant transaction has committed. */
export async function activateReservedLine(restaurantId: string): Promise<void> {
  try {
    const [line, restaurant] = await Promise.all([
      db.telnyxNumber.findUnique({
        where: { restaurantId },
        select: {
          id: true,
          phoneNumber: true,
          telnyxPhoneNumberId: true,
          status: true,
        },
      }),
      db.restaurant.findUnique({
        where: { id: restaurantId },
        select: { phoneNumber: true, onboardingTasks: true },
      }),
    ]);

    if (!line || line.status !== 'ASSIGNED' || !restaurant) return;
    if (hasUsablePhone(restaurant.phoneNumber)) return;

    let check: LineCheck;
    if (!line.telnyxPhoneNumberId) {
      check = { ok: false, reason: 'identifiant Telnyx manquant dans le pool' };
    } else {
      try {
        check = await checkLineWithinBudget(line.telnyxPhoneNumberId);
      } catch {
        check = {
          ok: false,
          indeterminate: true,
          reason: 'vérification Telnyx indisponible',
        };
      }
    }

    if (check.ok) {
      await db.restaurant.update({
        where: { id: restaurantId },
        data: {
          phoneNumber: line.phoneNumber,
          telnyxPhoneNumberId: line.telnyxPhoneNumberId,
          carrier: 'telnyx',
          provisioningStatus: 'PHONE_ASSIGNED',
          onboardingTasks: withLineStatus(restaurant.onboardingTasks, 'assigned', null),
        },
      });
      requestGreetingWarm();
      await Promise.allSettled([
        invalidateRestaurantContextCache(restaurant.phoneNumber),
        invalidateRestaurantContextCache(line.phoneNumber),
      ]);
      return;
    }

    if (check.indeterminate) {
      await updateRestaurantLineStatus(
        restaurantId,
        restaurant.onboardingTasks,
        'LINE_CHECK_UNAVAILABLE',
      );
      await notifyActivationFailure('warning', check.reason);
      return;
    }

    // tenant-scoping: global — quarantaine de l'actif ciblé par sa clé primaire unique.
    await db.telnyxNumber.update({
      where: { id: line.id },
      data: { status: 'QUARANTINE', quarantineReason: check.reason },
    });
    await updateRestaurantLineStatus(restaurantId, restaurant.onboardingTasks, 'LINE_NOT_READY');
    await notifyActivationFailure('critical', check.reason);
  } catch {
    await notifyActivationFailure('warning', 'erreur interne pendant la vérification de la ligne');
  }
}

/**
 * Après un encaissement : une ligne du pool pour chaque établissement actif du compte qui n'en a
 * pas. Aucun numéro n'est acheté ; un pool vide alerte et le paiement suivant réessaie.
 */
export async function assignLinesAfterPayment(restaurantId: string): Promise<void> {
  const anchor = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { accountId: true, account: SUBSCRIPTION_ACCESS_SELECT },
  });
  // Les comptes ouverts avant l'inscription autonome gardent leur attribution actuelle.
  if (!anchor?.accountId || !anchor.account?.subscriptionRequired) return;

  const [billing, sites] = await Promise.all([
    db.restaurantAccountBilling.findUnique({
      where: { accountId: anchor.accountId },
      select: { entitledSiteCount: true },
    }),
    db.restaurant.findMany({
      where: { accountId: anchor.accountId, siteStatus: 'ACTIVE' },
      select: { id: true, phoneNumber: true },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    }),
  ]);
  // Après un retour à une formule plus petite, les établissements restent : on ne dépasse pas ses droits.
  const covered =
    (billing?.entitledSiteCount ?? 1) -
    sites.filter((site) => hasUsablePhone(site.phoneNumber)).length;
  const unserved = sites.filter((site) => !hasUsablePhone(site.phoneNumber));
  for (const site of unserved.slice(0, Math.max(covered, 0))) {
    const reservation = await db.$transaction((tx: ReservationTransaction) =>
      reserveLine(tx, site.id),
    );
    if (reservation.reason === 'POOL_EMPTY') {
      await alertPhonePoolEmpty();
    } else if (reservation.line) {
      await activateReservedLine(site.id);
      await alertPoolLevel();
    }
  }
}

const LINE_RECONCILE_INTERVAL_MS = 5 * 60_000;
const LINE_RECONCILE_MIN_AGE_MS = 2 * 60_000;
const LINE_RECONCILE_MAX_ATTEMPTS = 5;
const LINE_RECONCILE_QUARANTINE_REASON = 'limite de cinq tentatives de vérification atteinte';

export async function runLineReconcilerOnce(now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - LINE_RECONCILE_MIN_AGE_MS);
  const staleLines = await db.telnyxNumber.findMany({
    where: {
      status: 'ASSIGNED',
      assignedAt: { lt: cutoff },
      restaurant: { is: { provisioningStatus: 'LINE_PENDING' } },
    },
    select: { id: true, restaurantId: true, activationAttempts: true },
    orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }],
  });

  for (const line of staleLines) {
    if (!line.restaurantId) continue;

    const attempt = line.activationAttempts + 1;
    const claimed = await db.telnyxNumber.updateMany({
      where: {
        id: line.id,
        restaurantId: line.restaurantId,
        status: 'ASSIGNED',
        activationAttempts: line.activationAttempts,
      },
      data: { activationAttempts: { increment: 1 } },
    });
    if (claimed.count !== 1) continue;

    if (attempt >= LINE_RECONCILE_MAX_ATTEMPTS) {
      // tenant-scoping: global — état de l'actif ciblé par ID et compteur atomique de tentatives.
      const quarantined = await db.telnyxNumber.updateMany({
        where: {
          id: line.id,
          status: 'ASSIGNED',
          activationAttempts: attempt,
        },
        data: { status: 'QUARANTINE', quarantineReason: LINE_RECONCILE_QUARANTINE_REASON },
      });
      if (quarantined.count !== 1) continue;

      const restaurant = await db.restaurant.findUnique({
        where: { id: line.restaurantId },
        select: { onboardingTasks: true },
      });
      if (restaurant) {
        await updateRestaurantLineStatus(
          line.restaurantId,
          restaurant.onboardingTasks,
          'LINE_NOT_READY',
        );
      }
      await notifyActivationFailure('critical', LINE_RECONCILE_QUARANTINE_REASON);
      // La ligne quitte le pool exploitable : le niveau du pool doit être alerté même quand la
      // cause est une vérification Telnyx en échec, sans passer par la branche d'inscription.
      await alertPoolLevel();
      continue;
    }

    await activateReservedLine(line.restaurantId);
  }
}

let lineReconcilerTimer: ReturnType<typeof setInterval> | null = null;

export function startLineReconciler(): void {
  if (lineReconcilerTimer) return;

  const run = (): void => {
    runLineReconcilerOnce().catch(() =>
      notifyActivationFailure('warning', 'erreur du réconciliateur de lignes téléphoniques').catch(
        () => undefined,
      ),
    );
  };

  run();
  lineReconcilerTimer = setInterval(run, LINE_RECONCILE_INTERVAL_MS);
  lineReconcilerTimer.unref?.();
}
