import { describe, expect, it } from 'vitest';
import { planForwardingRelances } from './plan';

const ANCHOR = new Date('2026-12-01T10:00:00.000Z');
const NOW = new Date('2026-12-07T10:00:00.000Z'); // J+6 après l'ancre

describe('planForwardingRelances', () => {
  it('arme les trois paliers quand rien n’est parti', () => {
    const plan = planForwardingRelances({ anchorAt: ANCHOR, now: NOW, alreadySent: [] });

    expect(plan.map((item) => item.type)).toEqual([
      'forwarding-day1',
      'forwarding-day3',
      'forwarding-day7',
    ]);
    // J+1 et J+3 sont dépassés : envoi immédiat ; J+7 part dans un jour.
    expect(plan.map((item) => item.delayMs)).toEqual([0, 0, 86_400_000]);
  });

  it('ne réarme aucun palier quand les trois sont déjà partis', () => {
    const plan = planForwardingRelances({
      anchorAt: ANCHOR,
      now: NOW,
      alreadySent: ['day1', 'day3', 'day7'],
    });

    expect(plan).toEqual([]);
  });

  it('ne réarme pas un palier déjà parti, mais garde les suivants', () => {
    const plan = planForwardingRelances({
      anchorAt: ANCHOR,
      now: NOW,
      alreadySent: ['day1'],
    });

    expect(plan.map((item) => item.type)).toEqual(['forwarding-day3', 'forwarding-day7']);
  });
});
