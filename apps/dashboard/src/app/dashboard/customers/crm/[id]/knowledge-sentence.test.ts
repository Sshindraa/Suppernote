import { describe, expect, it } from 'vitest';
import type { CustomerKnowledge } from '@/types/api';
import { knowledgeSentence } from './knowledge-sentence';

const nothing = { value: null, why: 'not_enough_visits' } as const;
const known = (over: Partial<CustomerKnowledge>): CustomerKnowledge => ({
  provenVisits: 0,
  unknownBookings: 0,
  usualPartySize: nothing,
  usualWeekday: nothing,
  usualService: nothing,
  daysBetweenVisits: nothing,
  lastSixMonths: nothing,
  season: nothing,
  ...over,
});

describe('knowledgeSentence', () => {
  it('sans preuve, ne parle ni d’habitude ni de rythme', () => {
    expect(knowledgeSentence(known({ unknownBookings: 3 }), '—')).toBe(
      'Aucune visite prouvée. Présence inconnue pour 3 réservations passées.',
    );
  });

  it('dit les habitudes établies avec leur base, et ce qui reste indéterminé', () => {
    expect(
      knowledgeSentence(
        known({
          provenVisits: 4,
          usualWeekday: { value: { day: 6, visits: 3, of: 4 } },
          daysBetweenVisits: { value: null, why: 'too_many_unknown' },
          usualPartySize: { value: { size: 2, of: 5 } },
        }),
        '12 déc. 2026',
      ),
    ).toBe(
      'Présence prouvée : 4 visites, la dernière le 12 déc. 2026. Visites surtout le samedi (3 sur 4). Rythme indéterminé : trop de présences inconnues. Réserve en général pour 2 personnes.',
    );
  });

  it('fiche simple : les faits seuls, sans interprétation', () => {
    expect(knowledgeSentence({ provenVisits: 2, unknownBookings: 1 }, '12 déc. 2026')).toBe(
      'Présence prouvée : 2 visites, la dernière le 12 déc. 2026. Présence inconnue pour 1 réservation passée.',
    );
  });
});
