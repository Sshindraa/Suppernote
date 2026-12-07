/**
 * Planificateur pur des relances de renvoi d'appel : quels paliers armer, et avec quel délai.
 *
 * Aucun accès à la base, à BullMQ ou à Redis : le script de rattrapage lui passe l'ancre, l'heure
 * courante et les paliers déjà partis (lus dans `forwarding_relance_sends`). Un palier déjà envoyé
 * n'est jamais réarmé — c'est le contrat « trois relances, pas une de plus ».
 */

import {
  FORWARDING_REMINDERS,
  type ForwardingReminderJobType,
} from '../../src/modules/restaurants/forwarding-reminders.js';
import type { ForwardingRelanceStep } from '../../src/modules/restaurants/forwarding-relance-ledger.js';

const MS_DAY = 86_400_000;

/** Palier (`day1|day3|day7`) porté par chaque type de job de relance. */
export const FORWARDING_REMINDER_STEP: Record<ForwardingReminderJobType, ForwardingRelanceStep> = {
  'forwarding-day1': 'day1',
  'forwarding-day3': 'day3',
  'forwarding-day7': 'day7',
};

export interface PlannedForwardingRelance {
  type: ForwardingReminderJobType;
  delayMs: number;
}

/** Paliers à armer, dans l'ordre J+1 → J+7, en sautant ceux déjà envoyés. */
export function planForwardingRelances(args: {
  anchorAt: Date;
  now: Date;
  alreadySent: Iterable<ForwardingRelanceStep>;
}): PlannedForwardingRelance[] {
  const sent = new Set(args.alreadySent);
  const planned: PlannedForwardingRelance[] = [];
  for (const reminder of FORWARDING_REMINDERS) {
    if (sent.has(FORWARDING_REMINDER_STEP[reminder.type])) continue;
    planned.push({
      type: reminder.type,
      // Un palier dépassé part en retard (délai nul) : le worker revérifie l'échéance.
      delayMs: Math.max(0, args.anchorAt.getTime() + reminder.days * MS_DAY - args.now.getTime()),
    });
  }
  return planned;
}
