/**
 * HONORED and SEATED are proven visits. Most restaurants never close a
 * reservation in the floor plan, so a past CONFIRMED reservation that nobody
 * cancelled or marked absent is counted as a visit too: it is the best evidence
 * available, and far closer to reality than counting every phone booking.
 */
export const PAST_VISIT_STATES = new Set(['HONORED', 'SEATED', 'CONFIRMED']);

/** Whether a reservation in this state, once past, counts as a real visit. */
export function isPastVisitState(state: string): boolean {
  return PAST_VISIT_STATES.has(state);
}

/** Whether a past reservation counts as a visit: the one rule for counts, covers and spend. */
export function isCountedVisit(reservation: { state: string; status?: string | null }): boolean {
  if (reservation.status === 'CANCELLED' || reservation.status === 'NO_SHOW') return false;
  return isPastVisitState(reservation.state);
}
