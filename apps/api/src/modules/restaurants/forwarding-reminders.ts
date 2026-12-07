/**
 * Calendrier des relances de renvoi d'appel, partagé par le worker de cycle de vie, la route de
 * PATCH d'onboarding et le script de rattrapage.
 *
 * Ce module n'importe rien volontairement : le script de rattrapage doit pouvoir lire les paliers
 * en dry-run sans charger la file BullMQ ni Redis.
 */

/** Les trois relances du renvoi d'appel, traitées par le worker de cycle de vie. */
export type ForwardingReminderJobType = 'forwarding-day1' | 'forwarding-day3' | 'forwarding-day7';

/** Paliers des relances de renvoi, en jours après l'ancre « démarrage d'essai ». */
export const FORWARDING_REMINDERS: ReadonlyArray<{
  type: ForwardingReminderJobType;
  days: number;
}> = [
  { type: 'forwarding-day1', days: 1 },
  { type: 'forwarding-day3', days: 3 },
  { type: 'forwarding-day7', days: 7 },
];
