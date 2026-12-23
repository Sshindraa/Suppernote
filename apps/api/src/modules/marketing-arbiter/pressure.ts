/** Plafond expérimental : une invitation commerciale par contact sur 168 heures réelles glissantes. */

export const PILOT_GAP_HOURS = 168;

export type Contact = {
  customerId: string;
  /** `null` : envoi approuvé dont l'heure n'est pas connue. */
  at: Date | null;
  kind: 'ENVOYE' | 'PROGRAMME' | 'BROUILLON';
};

export function contactPressure(args: {
  eligibleIds: string[];
  contacts: Contact[];
  sendAt: Date;
  houseGapHours?: number;
  /** Contacts dont l'identité ne permet pas de recouper les canaux. */
  unreliableIds?: string[];
}) {
  // Une règle de maison ne peut que durcir le plafond.
  const gap = Math.max(PILOT_GAP_HOURS, args.houseGapHours ?? 0) * 3600_000;
  const unreliable = new Set(args.unreliableIds);
  const byCustomer = new Map<string, Array<Date | null>>();
  for (const contact of args.contacts) {
    if (contact.kind === 'BROUILLON') continue;
    byCustomer.set(contact.customerId, [...(byCustomer.get(contact.customerId) ?? []), contact.at]);
  }
  const free: string[] = [];
  let protectedCount = 0;
  let uncertain = 0;
  let freeAgain = 0;
  let freeSince = 0;
  for (const id of args.eligibleIds) {
    const times = byCustomer.get(id) ?? [];
    const close = times.filter(
      (at) => at !== null && Math.abs(at.getTime() - args.sendAt.getTime()) < gap,
    ) as Date[];
    if (close.length > 0) {
      protectedCount++;
      const until = Math.max(...close.map((at) => at.getTime())) + gap;
      freeAgain = freeAgain === 0 ? until : Math.min(freeAgain, until);
    } else if (times.includes(null) || unreliable.has(id)) uncertain++;
    else {
      free.push(id);
      for (const at of times) {
        if (at && at <= args.sendAt) freeSince = Math.max(freeSince, at.getTime() + gap);
      }
    }
  }
  return {
    free,
    protected: protectedCount,
    uncertain,
    freeAgainAt: freeAgain === 0 ? null : new Date(freeAgain),
    freeSince: freeSince === 0 ? null : new Date(freeSince),
  };
}
