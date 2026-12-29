/**
 * Attention des clients dans le temps : répartit un public commun entre plusieurs annonces à venir,
 * la plus prioritaire d'abord. C'est une simulation : rien n'est réservé, et la vérification au
 * départ reste celle du moteur d'envoi (`recipient-eligibility`).
 */
import { contactPressure, type Contact } from '../marketing-arbiter/pressure';
import type { Allocation } from './types';

export type Planned = {
  id: string;
  /** Contacts pertinents, les plus pertinents d'abord. */
  relevantIds: string[];
  sendAt: Date;
  priority: number;
};

export function allocateAttention(
  planned: Planned[],
  contacts: Contact[],
  houseGapHours?: number,
): Allocation[] {
  const ordered = [...planned].sort(
    (a, b) =>
      a.priority - b.priority ||
      a.sendAt.getTime() - b.sendAt.getTime() ||
      a.id.localeCompare(b.id),
  );
  const done: Array<{ id: string; sendAt: Date; allocated: string[] }> = [];
  return ordered.map((item) => {
    const real = contactPressure({
      eligibleIds: item.relevantIds,
      contacts,
      sendAt: item.sendAt,
      houseGapHours,
    });
    let free = real.free;
    const heldForOthers: Record<string, number> = {};
    for (const other of done) {
      const after = contactPressure({
        eligibleIds: free,
        contacts: other.allocated.map((customerId) => ({
          customerId,
          at: other.sendAt,
          kind: 'PROGRAMME' as const,
        })),
        sendAt: item.sendAt,
        houseGapHours,
      }).free;
      if (after.length < free.length) heldForOthers[other.id] = free.length - after.length;
      free = after;
    }
    done.push({ id: item.id, sendAt: item.sendAt, allocated: free });
    return {
      requestId: item.id,
      relevant: item.relevantIds.length,
      allocated: free,
      alreadyContacted: item.relevantIds.length - real.free.length,
      heldForOthers,
    };
  });
}
