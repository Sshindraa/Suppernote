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
