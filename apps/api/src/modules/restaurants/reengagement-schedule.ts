import type { Queue } from 'bullmq';
import { parisDayKey } from '../../shared/email/lifecycle-guard';
import { FORWARDING_REMINDERS, type ForwardingReminderJobType } from './forwarding-reminders';

export { FORWARDING_REMINDERS, type ForwardingReminderJobType };

export type OnboardingJobType = 'welcome' | 'stalled' | 'inactive' | ForwardingReminderJobType;

function isForwardingType(type: OnboardingJobType): type is ForwardingReminderJobType {
  return type === 'forwarding-day1' || type === 'forwarding-day3' || type === 'forwarding-day7';
}

/**
 * Identifiant stable : un seul job par restaurant et par type de message.
 *
 * Les relances de renvoi portent en plus le jour Europe/Paris de l'ancre d'essai : un
 * `PATCH /restaurant/onboarding` qui déplace l'ancre crée ainsi un job distinct au lieu de
 * réutiliser (et donc d'écraser) la planification d'une ancre précédente. Sans ancre connue, on
 * garde l'identifiant historique — jamais d'exception.
 */
export function onboardingJobId(
  type: OnboardingJobType,
  restaurantId: string,
  anchorAt?: Date | null,
): string {
  const base =
    type === 'welcome' ? `welcome-${restaurantId}` : `reengagement-${type}-${restaurantId}`;
  if (!isForwardingType(type) || !anchorAt) return base;
  return `${base}-${parisDayKey(anchorAt)}`;
}

/**
 * Identifiant du job de report : distinct du job qui l'a créé (suffixe du jour cible), pour que
 * BullMQ ne l'ignore pas comme un doublon du jobId stable encore actif ou en mémoire.
 */
export function deferredOnboardingJobId(
  type: OnboardingJobType,
  restaurantId: string,
  at: Date,
  anchorAt?: Date | null,
): string {
  return `${onboardingJobId(type, restaurantId, anchorAt)}-deferred-${parisDayKey(at)}`;
}

type OnboardingQueue = Pick<Queue, 'add' | 'getJob'>;

/**
 * Réarme un job d'onboarding en supprimant l'ancien avant de le recréer.
 *
 * BullMQ ignore un `add` dont le `jobId` existe déjà — y compris terminé, puisque
 * `removeOnComplete: 1000` le conserve. Sans ce `remove`, une nouvelle interaction ne repousse pas
 * la relance : le commentaire historique « timer remis à chaque interaction » était faux.
 */
export async function scheduleOnboardingJob(
  queue: OnboardingQueue,
  args: {
    restaurantId: string;
    type: OnboardingJobType;
    delayMs: number;
    anchorAt?: Date | null;
  },
): Promise<void> {
  const jobId = onboardingJobId(args.type, args.restaurantId, args.anchorAt);
  try {
    const existing = await queue.getJob(jobId);
    if (existing) await existing.remove();
  } catch {
    // Le job a pu être purgé ou être en cours : l'`add` ci-dessous garde l'idempotence du jobId.
  }
  await queue.add(
    jobId,
    { restaurantId: args.restaurantId, type: args.type },
    { delay: args.delayMs, jobId },
  );
}

type DeferQueue = Pick<Queue, 'add'>;

/**
 * Crée le report d'un message de cycle de vie pour le lendemain 09:00 Europe/Paris.
 *
 * `scheduleOnboardingJob` ne convient pas ici : le job courant est *actif*, son `remove()` échoue
 * et l'`add()` avec le même `jobId` est ignoré par BullMQ — le message était donc perdu. Ici
 * aucun `remove` : le job courant se termine normalement et un job distinct (suffixe du jour
 * cible) porte le report. Deux collisions le même jour ne créent qu'un seul report.
 */
export async function scheduleDeferredOnboardingJob(
  queue: DeferQueue,
  args: {
    restaurantId: string;
    type: OnboardingJobType;
    at: Date;
    now?: Date;
    anchorAt?: Date | null;
  },
): Promise<string> {
  const jobId = deferredOnboardingJobId(args.type, args.restaurantId, args.at, args.anchorAt);
  const delay = Math.max(0, args.at.getTime() - (args.now ?? new Date()).getTime());
  await queue.add(jobId, { restaurantId: args.restaurantId, type: args.type }, { delay, jobId });
  return jobId;
}
