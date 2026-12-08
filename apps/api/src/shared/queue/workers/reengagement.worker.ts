import { Worker } from 'bullmq';
import { redisQueue } from '../../redis/client';
import { db } from '../../db/client';
import { sendEmail } from '../../email';
import {
  claimLifecycleEmailSlot,
  hasBillingLifecycleConflict,
  nextParisMorning,
} from '../../email/lifecycle-guard';
import { setupWorkerListeners, jobLogger } from './helper';
import type { MessagingUsageContext } from '../../../modules/usage/messaging-usage.service';
import { computeOnboardingState } from '../../../modules/restaurants/onboarding.service';
import { loadFloorStats } from '../../../modules/restaurants/onboarding-floor.service';
import { resolveAccountOwnerEmail } from '../../../modules/restaurants/account-email.service';
import {
  buildReminderEmail,
  buildWelcomeEmail,
  resolveReminderAction,
  type ReminderKind,
} from '../../../modules/restaurants/onboarding-reminder';
import { logger } from '../../logger/pino';
import { scheduleDeferredOnboardingJob } from '../../../modules/restaurants/reengagement-schedule';
import { queues } from '../queues';

export type ReengagementJobType = ReminderKind | 'welcome';

export interface ReengagementJobData {
  restaurantId: string;
  // type : "welcome" (J0) | "stalled" (J+3 sans avancée) | "inactive" (J+7, parcours terminé sans
  // appel test validé). Le texte d'une relance dépend de l'état réel au moment de l'envoi.
  type: ReengagementJobType;
}

const MS_DAY = 24 * 60 * 60 * 1000;

export type ReengagementOutcome =
  | 'sent'
  | 'restaurant-not-found'
  | 'no-email'
  | 'recently-active'
  | 'already-complete'
  | 'waiting-number'
  | 'deferred-collision';

function hasEmailAddress(value: string | null | undefined): value is string {
  return Boolean(value && /^\S+@\S+\.\S+$/.test(value.trim()));
}

function dashboardUrl(): string {
  return process.env.DASHBOARD_URL ?? 'https://suppernote.com';
}

/**
 * Reporte le même message au lendemain 09:00 Europe/Paris via un job au jobId distinct
 * (`…-deferred-<jour>`). Le job courant, actif, ne peut pas être supprimé ni réutiliser son
 * jobId : `remove()` échoue et `add()` serait ignoré par BullMQ, ce qui perdait le message.
 *
 * Un échec de création n'est jamais avalé : il est journalisé (restaurant + type) puis relancé
 * à BullMQ, qui réessaiera le job courant au lieu de laisser le message disparaître.
 */
async function deferToNextMorning(data: ReengagementJobData, now: Date): Promise<void> {
  const at = nextParisMorning(now);
  try {
    await scheduleDeferredOnboardingJob(queues.onboarding, {
      restaurantId: data.restaurantId,
      type: data.type,
      at,
      now,
    });
  } catch (err) {
    logger.error(
      { err, restaurantId: data.restaurantId, type: data.type, deferredTo: at.toISOString() },
      'onboarding lifecycle e-mail deferral failed',
    );
    throw err;
  }
}

/**
 * Envoie la relance si elle a encore un sens. Aucune adresse ni numéro ne sont journalisés : le
 * résultat est un simple code.
 */
export async function processReengagement(
  data: ReengagementJobData,
  jobId: string,
  now: Date = new Date(),
): Promise<ReengagementOutcome> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: data.restaurantId },
    include: { personality: true, exposureSettings: true, images: true },
  });
  if (!restaurant) return 'restaurant-not-found';

  if (data.type === 'welcome') {
    // À la création, `managerEmail` est vide : l'adresse de connexion du propriétaire est le seul
    // destinataire possible. Dès qu'une adresse de gérant existe, elle reste prioritaire (QA staging).
    const recipient = hasEmailAddress(restaurant.managerEmail)
      ? restaurant.managerEmail.trim()
      : await resolveAccountOwnerEmail(restaurant.accountId);
    // Pas de filtre « récemment actif » : la bienvenue accompagne la création, elle ne relance pas.
    if (!recipient) return 'no-email';
    if (!(await claimLifecycleEmailSlot({ restaurantId: restaurant.id, kind: 'welcome', now }))) {
      await deferToNextMorning(data, now);
      return 'deferred-collision';
    }

    const email = buildWelcomeEmail({
      restaurantName: restaurant.name,
      dashboardUrl: dashboardUrl(),
    });
    const usageContext: MessagingUsageContext = {
      restaurantId: restaurant.id,
      sourceType: 'welcome',
      sourceId: `${restaurant.id}:welcome`,
      metadata: { messageType: 'welcome' },
    };
    await sendEmail({
      to: recipient,
      subject: email.subject,
      html: email.html,
      usage: usageContext,
    });
    return 'sent';
  }

  // Le restaurateur est revenu de lui-même : on ne le relance pas.
  if (
    restaurant.onboardingLastSeenAt &&
    Date.now() - new Date(restaurant.onboardingLastSeenAt).getTime() < MS_DAY
  ) {
    return 'recently-active';
  }

  const floorStats = await loadFloorStats(db, restaurant.id);
  const state = computeOnboardingState({ ...restaurant, floorStats });
  const action = resolveReminderAction(state, restaurant.phoneNumber);
  if (action.kind === 'waiting-number') return 'waiting-number';

  // Parcours terminé : "stalled" n'a plus d'objet ; "inactive" ne vaut que sans appel test validé.
  if (action.kind === 'complete' && (data.type !== 'inactive' || restaurant.firstCallAt)) {
    return 'already-complete';
  }

  // Un restaurateur bloqué à la première étape n'a pas encore enregistré d'adresse : on prend celle
  // de sa connexion.
  const recipient = hasEmailAddress(restaurant.managerEmail)
    ? restaurant.managerEmail.trim()
    : await resolveAccountOwnerEmail(restaurant.accountId);
  if (!recipient) return 'no-email';

  // L'avis de fin d'essai du jour est contractuel : la relance attend le lendemain.
  if (await hasBillingLifecycleConflict(restaurant.id, now)) {
    await deferToNextMorning(data, now);
    return 'deferred-collision';
  }
  if (
    !(await claimLifecycleEmailSlot({
      restaurantId: restaurant.id,
      kind: `reengagement-${data.type}`,
      now,
    }))
  ) {
    await deferToNextMorning(data, now);
    return 'deferred-collision';
  }

  const email = buildReminderEmail({
    kind: data.type,
    action,
    restaurantName: restaurant.name,
    assistantPhoneNumber: restaurant.phoneNumber,
    dashboardUrl: dashboardUrl(),
  });
  if (!email) return 'already-complete';

  const usageContext: MessagingUsageContext = {
    restaurantId: data.restaurantId,
    sourceType: 'onboarding_reengagement',
    sourceId: `${data.restaurantId}:${data.type}:${jobId}`,
    metadata: { messageType: 'onboarding_reengagement', reengagementType: data.type },
  };

  await sendEmail({
    to: recipient,
    subject: email.subject,
    html: email.html,
    usage: usageContext,
  });
  return 'sent';
}

export const reengagementWorker = new Worker(
  'onboarding',
  async (job) => {
    const log = jobLogger(job);
    const data = job.data as ReengagementJobData;
    const outcome = await processReengagement(data, String(job.id ?? 'manual'));
    log.info({ type: data.type, outcome }, 'reengagement processed');
  },
  { connection: redisQueue },
);

setupWorkerListeners(reengagementWorker);
