import { Worker } from 'bullmq';
import { computeForwardingStatus } from '@suppernote/shared';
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
import {
  computeOnboardingState,
  hasUsablePhone,
} from '../../../modules/restaurants/onboarding.service';
import { loadFloorStats } from '../../../modules/restaurants/onboarding-floor.service';
import { resolveAccountOwnerEmail } from '../../../modules/restaurants/account-email.service';
import {
  buildForwardingReminderEmail,
  buildReminderEmail,
  buildWelcomeEmail,
  resolveReminderAction,
  type ForwardingReminderStep,
  type ReminderKind,
} from '../../../modules/restaurants/onboarding-reminder';
import { logger } from '../../logger/pino';
import {
  claimForwardingRelance,
  forwardingRelanceSent,
  releaseForwardingRelance,
} from '../../../modules/restaurants/forwarding-relance-ledger';
import {
  scheduleDeferredOnboardingJob,
  type ForwardingReminderJobType,
} from '../../../modules/restaurants/reengagement-schedule';
import { queues } from '../queues';

export type ReengagementJobType = ReminderKind | 'welcome' | ForwardingReminderJobType;

export interface ReengagementJobData {
  restaurantId: string;
  // type : "welcome" (J0) | "stalled" (J+3 sans avancée) | "inactive" (J+7, parcours terminé sans
  // appel test validé) | "forwarding-day1|day3|day7" (relance du renvoi d'appel). Le texte d'une
  // relance dépend de l'état réel au moment de l'envoi.
  type: ReengagementJobType;
}

const MS_DAY = 24 * 60 * 60 * 1000;

/** Palier, en jours après l'ancre d'essai, de chaque relance de renvoi. */
const FORWARDING_STEP_DAYS: Record<ForwardingReminderStep, number> = {
  day1: 1,
  day3: 3,
  day7: 7,
};

/** Palier de renvoi porté par un type de job, `null` pour les autres messages du cycle de vie. */
export function forwardingStepOf(type: ReengagementJobType): ForwardingReminderStep | null {
  switch (type) {
    case 'forwarding-day1':
      return 'day1';
    case 'forwarding-day3':
      return 'day3';
    case 'forwarding-day7':
      return 'day7';
    default:
      return null;
  }
}

/**
 * Vrai dès que `now` atteint `ancre + N jours`. Un job qui a du retard part quand même : on ne
 * saute jamais un palier parce qu'il aurait dû partir plus tôt.
 */
export function forwardingReminderDue(args: {
  anchorAt: Date;
  step: ForwardingReminderStep;
  now: Date;
}): boolean {
  const dueAt = args.anchorAt.getTime() + FORWARDING_STEP_DAYS[args.step] * MS_DAY;
  return args.now.getTime() >= dueAt;
}

export type ReengagementOutcome =
  | 'sent'
  | 'skipped-verified'
  | 'not-due'
  | 'no-anchor'
  | 'forwarding-track-owns'
  | 'restaurant-not-found'
  | 'no-email'
  | 'recently-active'
  | 'already-complete'
  | 'already-sent'
  | 'waiting-number'
  | 'deferred-collision';

function hasEmailAddress(value: string | null | undefined): value is string {
  return Boolean(value && /^\S+@\S+\.\S+$/.test(value.trim()));
}

/**
 * Adresse enregistrée du gérant si elle est valide, sinon celle de la connexion du propriétaire du
 * compte (un restaurateur qui abandonne la première étape n'en a pas encore).
 */
async function resolveRecipient(restaurant: {
  managerEmail: string | null;
  accountId: string | null;
}): Promise<string | null> {
  if (hasEmailAddress(restaurant.managerEmail)) return restaurant.managerEmail.trim();
  return resolveAccountOwnerEmail(restaurant.accountId);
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
async function deferToNextMorning(
  data: ReengagementJobData,
  now: Date,
  anchorAt?: Date | null,
): Promise<void> {
  const at = nextParisMorning(now);
  try {
    await scheduleDeferredOnboardingJob(queues.onboarding, {
      restaurantId: data.restaurantId,
      type: data.type,
      at,
      now,
      anchorAt,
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
    const recipient = await resolveRecipient(restaurant);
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

  // Statut du renvoi d'appel : déclaratif tant que le gérant n'a rien vérifié, `verifie` ensuite.
  // On ne réécrit pas la règle ici, `computeForwardingStatus` fait foi (paquet partagé).
  const forwardingStatus = computeForwardingStatus({
    configuredAt: restaurant.forwardingConfiguredAt ?? null,
    verifiedAt: restaurant.forwardingVerifiedAt ?? null,
  });

  // ─── Relances du renvoi d'appel. Ce chemin passe avant `stalled`/`inactive` : il ne dépend pas
  // de l'état du parcours et ne doit pas être filtré par « récemment actif ». Tout est évalué à
  // l'exécution du job : un palier dépassé part en retard, un renvoi vérifié ne part jamais.
  const forwardingStep = forwardingStepOf(data.type);
  if (forwardingStep) {
    if (forwardingStatus === 'verifie') return 'skipped-verified';

    // Ancre « démarrage d'essai » : fin du parcours, sinon mise en service. Sans ancre, on ne sait
    // pas depuis quand relancer.
    const anchorAt = restaurant.onboardingCompletedAt ?? restaurant.onboardingActivatedAt;
    if (!anchorAt) return 'no-anchor';
    if (!forwardingReminderDue({ anchorAt, step: forwardingStep, now })) return 'not-due';

    if (!hasUsablePhone(restaurant.phoneNumber)) return 'waiting-number';

    const recipient = await resolveRecipient(restaurant);
    if (!recipient) return 'no-email';

    // Un palier déjà parti ne repart jamais, même si le PATCH d'onboarding a réarmé les trois
    // jobs avec une nouvelle ancre. Lecture avant la réservation du créneau quotidien : un rejeu
    // ne doit pas consommer le quota d'e-mail du jour.
    if (await forwardingRelanceSent(restaurant.id, forwardingStep)) return 'already-sent';

    // L'avis de fin d'essai du jour est contractuel : la relance attend le lendemain.
    if (await hasBillingLifecycleConflict(restaurant.id, now)) {
      await deferToNextMorning(data, now, anchorAt);
      return 'deferred-collision';
    }
    if (
      !(await claimLifecycleEmailSlot({
        restaurantId: restaurant.id,
        kind: `forwarding-${forwardingStep}`,
        now,
      }))
    ) {
      await deferToNextMorning(data, now, anchorAt);
      return 'deferred-collision';
    }

    const email = buildForwardingReminderEmail({
      step: forwardingStep,
      restaurantName: restaurant.name,
      assistantPhoneNumber: restaurant.phoneNumber,
      dashboardUrl: dashboardUrl(),
    });
    const usageContext: MessagingUsageContext = {
      restaurantId: restaurant.id,
      sourceType: 'onboarding_forwarding_reminder',
      sourceId: `${restaurant.id}:${data.type}:${jobId}`,
      metadata: {
        messageType: 'onboarding_forwarding_reminder',
        forwardingStep: forwardingStep,
      },
    };
    // Réservation juste avant l'envoi : deux jobs du même palier ne peuvent pas partir ensemble.
    if (
      !(await claimForwardingRelance({
        restaurantId: restaurant.id,
        step: forwardingStep,
        anchorAt,
      }))
    ) {
      return 'already-sent';
    }
    try {
      await sendEmail({
        to: recipient,
        subject: email.subject,
        html: email.html,
        usage: usageContext,
      });
    } catch (err) {
      // L'e-mail n'est pas parti : on libère le marqueur pour que le retry BullMQ puisse envoyer.
      await releaseForwardingRelance({ restaurantId: restaurant.id, step: forwardingStep });
      throw err;
    }
    return 'sent';
  }

  // Le rappel « testez votre assistant » est supplanté par la piste renvoi tant que le renvoi
  // n'est pas vérifié : sinon deux e-mails disent la même chose.
  if (data.type === 'inactive' && forwardingStatus !== 'verifie') {
    return 'forwarding-track-owns';
  }

  // Le restaurateur est revenu de lui-même : on ne le relance pas.
  if (
    restaurant.onboardingLastSeenAt &&
    Date.now() - new Date(restaurant.onboardingLastSeenAt).getTime() < MS_DAY
  ) {
    return 'recently-active';
  }

  // Ici seuls `stalled` et `inactive` subsistent : `welcome` et les relances de renvoi ont déjà
  // répondu plus haut.
  const reminderKind: ReminderKind = data.type === 'inactive' ? 'inactive' : 'stalled';

  const floorStats = await loadFloorStats(db, restaurant.id);
  const state = computeOnboardingState({ ...restaurant, floorStats });
  const action = resolveReminderAction(state, restaurant.phoneNumber);
  if (action.kind === 'waiting-number') return 'waiting-number';

  // Parcours terminé : "stalled" n'a plus d'objet ; "inactive" ne vaut que sans appel test validé.
  if (action.kind === 'complete' && (reminderKind !== 'inactive' || restaurant.firstCallAt)) {
    return 'already-complete';
  }

  // Un restaurateur bloqué à la première étape n'a pas encore enregistré d'adresse : on prend celle
  // de sa connexion.
  const recipient = await resolveRecipient(restaurant);
  if (!recipient) return 'no-email';

  // L'avis de fin d'essai du jour est contractuel : la relance attend le lendemain.
  if (await hasBillingLifecycleConflict(restaurant.id, now)) {
    await deferToNextMorning(data, now);
    return 'deferred-collision';
  }
  if (
    !(await claimLifecycleEmailSlot({
      restaurantId: restaurant.id,
      kind: `reengagement-${reminderKind}`,
      now,
    }))
  ) {
    await deferToNextMorning(data, now);
    return 'deferred-collision';
  }

  const email = buildReminderEmail({
    kind: reminderKind,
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
