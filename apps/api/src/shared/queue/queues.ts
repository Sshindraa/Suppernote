import { Queue } from 'bullmq';
import { redisQueue } from '../redis/client';
import { defaultReliableJobOptions, highPriorityWebhookJobOptions } from './job-options';

export const queues = {
  giftCardFinance: new Queue('gift-card-finance', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  outboxDispatcher: new Queue('outbox-dispatcher', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  outboxDelivery: new Queue('outbox-delivery', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  usageRollup: new Queue('usage-rollup', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  usageAlerts: new Queue('usage-alerts', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  analytics: new Queue('analytics', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  callRecovery: new Queue('call-recovery', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  deadLetter: new Queue('dead-letter', {
    connection: redisQueue,
    defaultJobOptions: { removeOnComplete: 5000, removeOnFail: false },
  }),
  eveningReport: new Queue('evening-report', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  onboarding: new Queue('onboarding', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  billingNotifications: new Queue('billing-notifications', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  reconciliation: new Queue('reconciliation', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  smsManager: new Queue('sms-manager', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  smsClient: new Queue('sms-client', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  telnyxWebhooks: new Queue('telnyx-webhooks', {
    connection: redisQueue,
    defaultJobOptions: highPriorityWebhookJobOptions,
  }),
  connectAnalytics: new Queue('connect-analytics', {
    connection: redisQueue,
    defaultJobOptions: {
      // Best-effort : on perd l'event si Redis tombe, c'est OK pour analytics
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  }),
  confirmationSms: new Queue('confirmation-sms', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  reactivation: new Queue('reactivation', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  marketingCampaign: new Queue('marketing-campaign', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  marketingAutomation: new Queue('marketing-automation', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  marketingProviderReconciliation: new Queue('marketing-provider-reconciliation', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  reputationFeedbackExpiry: new Queue('reputation-feedback-expiry', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  loyaltyGrantExpiry: new Queue('loyalty-grant-expiry', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  experienceSessionExpiry: new Queue('experience-session-expiry', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  eventSessionExpiry: new Queue('event-session-expiry', {
    connection: redisQueue,
    defaultJobOptions: defaultReliableJobOptions,
  }),
  googlePlacesSync: new Queue('google-places-sync', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    },
  }),
  alertEvaluation: new Queue('alert-evaluation', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'fixed', delay: 10_000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    },
  }),
  systemHealth: new Queue('system-health', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'fixed', delay: 10_000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    },
  }),
  elevenlabsSubscription: new Queue('elevenlabs-subscription', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 24,
      removeOnFail: 100,
    },
  }),
  providerBalance: new Queue('provider-balance', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 24,
      removeOnFail: 100,
    },
  }),
  openrouterCredit: new Queue('openrouter-credit', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 24,
      removeOnFail: 100,
    },
  }),
  idempotencyPurge: new Queue('idempotency-purge', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  }),
  holdCleanup: new Queue('hold-cleanup', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  }),
  waitingListCleanup: new Queue('waiting-list-cleanup', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  }),
  waitingListPromote: new Queue('waiting-list-promote', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    },
  }),
  giftCardReminder: new Queue('gift-card-reminder', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    },
  }),
  // Anonymisation RGPD (rétention 2 ans). Le scheduler est inscrit au boot,
  // mais le worker ne fait rien tant que `RGPD_ANONYMIZATION_ENABLED` est
  // `false` : l'opération est destructive et n'a jamais tourné en production.
  rgpdAnonymization: new Queue('rgpd-anonymization', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  }),
  voiceSemanticAutoEval: new Queue('voice-semantic-auto-eval', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  }),
  // Mémoire 01 — collecte des instantanés du carnet (désactivée tant que
  // SERVICE_BOOK_MEMORY_ENABLED n'est pas activé ; le worker no-op sinon).
  serviceBookMemory: new Queue('service-book-memory', {
    connection: redisQueue,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'fixed', delay: 10_000 },
      removeOnComplete: 100,
      removeOnFail: 200,
    },
  }),
};
