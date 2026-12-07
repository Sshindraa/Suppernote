import type { Queue } from 'bullmq';

export type OnboardingJobType = 'welcome' | 'stalled' | 'inactive';

/** Identifiant stable : un seul job par restaurant et par type de message. */
export function onboardingJobId(type: OnboardingJobType, restaurantId: string): string {
  return type === 'welcome' ? `welcome-${restaurantId}` : `reengagement-${type}-${restaurantId}`;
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
  args: { restaurantId: string; type: OnboardingJobType; delayMs: number },
): Promise<void> {
  const jobId = onboardingJobId(args.type, args.restaurantId);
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
