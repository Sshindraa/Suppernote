import { db } from '../db/client';
import { queues } from '../queue/queues';
import { redisQueue } from '../redis/client';

/**
 * Garde anti-collision des e-mails du cycle de vie.
 *
 * Invariant : jamais deux messages parmi `welcome`, `reengagement-stalled`, `reengagement-inactive`,
 * les relances de renvoi `forwarding-day1|day3|day7` et l'avis `billing trial-ending` sur le même
 * jour calendaire Europe/Paris pour un même restaurant. La porte atomique est une clé Redis
 * `SET NX` : le premier message du jour la crée, les suivants la trouvent occupée et sont reportés
 * au lendemain 09:00 Europe/Paris.
 *
 * Précédence : l'avis de fin d'essai est contractuel. Il réserve le créneau mais part toujours,
 * même si un autre message l'a déjà pris. En pratique il ne précède jamais la bienvenue : le J0 a
 * lieu à la création du restaurant, l'avis arrive à J-3 de la fin d'essai.
 */

export type LifecycleEmailKind =
  | 'welcome'
  | 'reengagement-stalled'
  | 'reengagement-inactive'
  | 'forwarding-day1'
  | 'forwarding-day3'
  | 'forwarding-day7'
  | 'billing-trial-ending';

export const LIFECYCLE_EMAIL_SLOT_TTL_SECONDS = 48 * 60 * 60;

const PARIS_TIME_ZONE = 'Europe/Paris';

function parisParts(now: Date): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: PARIS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return values;
}

/** Jour calendaire Europe/Paris au format `YYYY-MM-DD`. */
export function parisDayKey(now: Date = new Date()): string {
  const { year, month, day } = parisParts(now);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Décalage de Paris par rapport à UTC à cet instant (1 h en hiver, 2 h en été). */
function parisOffsetMs(now: Date): number {
  const { year, month, day, hour, minute, second } = parisParts(now);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - Math.floor(now.getTime() / 1000) * 1000;
}

function parisWallClock(dayKey: string, hour: number): Date {
  const [year, month, day] = dayKey.split('-').map(Number);
  const utcGuess = Date.UTC(year, month - 1, day, hour, 0, 0);
  // Deux passes couvrent le changement d'heure : le décalage ne bouge qu'à 01:00 UTC.
  const first = new Date(utcGuess - parisOffsetMs(new Date(utcGuess)));
  return new Date(utcGuess - parisOffsetMs(first));
}

/** Minuit Europe/Paris du jour de `now`. */
export function parisStartOfDay(now: Date = new Date()): Date {
  return parisWallClock(parisDayKey(now), 0);
}

/** Prochain 09:00 Europe/Paris après `now` (lendemain calendaire). */
export function nextParisMorning(now: Date = new Date()): Date {
  const [year, month, day] = parisDayKey(now).split('-').map(Number);
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  return parisWallClock(tomorrow, 9);
}

/** Réserve le créneau du jour. `false` signifie qu'un autre message l'a déjà pris. */
export async function claimLifecycleEmailSlot(args: {
  restaurantId: string;
  kind: LifecycleEmailKind;
  now?: Date;
}): Promise<boolean> {
  const key = `lifecycle-email:${args.restaurantId}:${parisDayKey(args.now)}`;
  const claimed = await redisQueue.set(
    key,
    args.kind,
    'EX',
    LIFECYCLE_EMAIL_SLOT_TTL_SECONDS,
    'NX',
  );
  return claimed === 'OK';
}

/**
 * Vrai si un avis de fin d'essai occupe déjà le jour : `usage_events` l'a enregistré depuis minuit
 * Paris, ou un job `trial-ending` est encore delayed dans la file de facturation.
 */
export async function hasBillingLifecycleConflict(
  restaurantId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const billingUsage = await db.usageEvent.findFirst({
    where: {
      restaurantId,
      sourceType: 'billing_notification',
      occurredAt: { gte: parisStartOfDay(now) },
    },
    select: { id: true },
  });
  if (billingUsage) return true;

  try {
    const delayed = await queues.billingNotifications.getDelayed();
    return delayed.some(
      (job) => job.data?.restaurantId === restaurantId && job.data?.kind === 'trial-ending',
    );
  } catch {
    // Vérification secondaire : une file indisponible ne doit pas bloquer la relance.
    return false;
  }
}
