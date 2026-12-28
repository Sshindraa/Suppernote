import { isCertainPresence, presenceOf, type PresenceRow } from './presence';

/**
 * Whether a past reservation counts as a visit: the one rule for counts, covers and spend.
 * Proven presence plus the historical estimate (never recorded); a staff « Je ne sais pas »
 * is neither. See `presence.ts` to tell the two apart.
 */
export function isCountedVisit(reservation: PresenceRow, now = new Date()): boolean {
  const presence = presenceOf(reservation, now);
  return isCertainPresence(presence) || presence === 'unrecorded';
}

/**
 * L'estimation d'avant la règle de présence, « Je ne sais pas » compris : sert à la récence
 * (ancienneté, réactivation, nom connu), pour qu'un ancien client ne redevienne pas nouveau.
 * Ne prouve rien et ne se compte pas comme visite.
 */
export function isHistoricalVisit(reservation: PresenceRow, now = new Date()): boolean {
  return presenceOf(reservation, now) === 'unknown' || isCountedVisit(reservation, now);
}
