import { describe, expect, it } from 'vitest';
import {
  resolveConfirmationConditions,
  type ConfirmationConditions,
} from '../../reservations/reservation-confirmation-conditions';
import {
  categorizeReservation,
  computeServiceIndicators,
  type IndicatorRow,
} from '../service-indicators';

const NOW = new Date('2026-12-21T18:00:00.000Z');

function row(
  id: string,
  state: string,
  partySize: number,
  source: string | null = null,
): IndicatorRow {
  return { id, state, partySize, reservedAt: NOW, source };
}

const conditions = new Map<string, ConfirmationConditions>([
  [
    'p-manual',
    resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true },
      payments: [],
      now: NOW,
    }),
  ],
  [
    'p-card',
    resolveConfirmationConditions({
      auditMetadata: {},
      payments: [
        {
          status: 'REQUIRES_PAYMENT_METHOD',
          expiresAt: null,
          policySnapshot: { type: 'CARD_GUARANTEE' },
        },
      ],
      now: NOW,
    }),
  ],
  [
    'p-double-satisfied',
    resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
      payments: [
        {
          status: 'AUTHORIZED',
          expiresAt: null,
          policySnapshot: { type: 'CARD_GUARANTEE' },
        },
      ],
      now: NOW,
    }),
  ],
  [
    'p-double-awaiting',
    resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
      payments: [
        {
          status: 'REQUIRES_PAYMENT_METHOD',
          expiresAt: null,
          policySnapshot: { type: 'CARD_GUARANTEE' },
        },
      ],
      now: NOW,
    }),
  ],
]);

const ROWS: IndicatorRow[] = [
  row('c-1', 'CONFIRMED', 2),
  row('c-2', 'CONFIRMED', 4),
  row('p-manual', 'PENDING', 2),
  row('p-card', 'PENDING', 4),
  row('p-double-satisfied', 'PENDING', 2),
  row('p-double-awaiting', 'PENDING', 6),
  row('p-orphan', 'PENDING', 3),
  row('s-1', 'SEATED', 4),
  row('s-walkin', 'SEATED', 2, 'WALK_IN'),
  row('h-1', 'HONORED', 5),
  row('x-cancelled', 'CANCELLED', 2),
  row('x-noshow', 'NO_SHOW', 3),
  row('x-failed', 'FAILED', 2),
  row('x-expired', 'EXPIRED', 4),
];

describe('computeServiceIndicators', () => {
  it('classe chaque réservation dans une seule catégorie, sans double comptage', () => {
    const indicators = computeServiceIndicators({ rows: ROWS, conditions });

    expect(indicators.categories).toEqual({
      confirmedAwaiting: { reservations: 2, covers: 6 },
      awaitingHumanValidation: { reservations: 2, covers: 4 },
      awaitingCardGuarantee: { reservations: 2, covers: 10 },
      otherPending: { reservations: 1, covers: 3 },
      seated: { reservations: 2, covers: 6 },
      honored: { reservations: 1, covers: 5 },
      cancelled: { reservations: 1, covers: 2 },
      noShow: { reservations: 1, covers: 3 },
      failed: { reservations: 1, covers: 2 },
      expired: { reservations: 1, covers: 4 },
    });
    expect(indicators.totals.reservations).toBe(14);
    expect(indicators.totals.covers).toBe(45);
    expect(indicators.balanced).toBe(true);
    expect(indicators.conditionsUnavailable).toBe(false);
  });

  it('sépare les couverts confirmés du service, encore attendus, installés et accueillis', () => {
    const indicators = computeServiceIndicators({ rows: ROWS, conditions });
    expect(indicators.covers).toEqual({
      confirmedForService: 15,
      stillExpected: 6,
      seated: 4,
      honored: 5,
      alreadyWelcomed: 9,
      pending: 17,
      walkInSeated: 2,
      installedNow: 6,
    });
    expect(indicators.reservations).toEqual({
      total: 14,
      confirmedForService: 4,
      stillExpected: 2,
      seated: 1,
      honored: 1,
      pending: 5,
      walkInSeated: 1,
    });
    expect(indicators.walkIns).toEqual({ reservations: 1, covers: 2 });
    expect(indicators.totals.confirmedForService).toEqual({ reservations: 4, covers: 15 });
    expect(indicators.totals.pending).toEqual({ reservations: 5, covers: 17 });
    expect(indicators.totals.walkInSeated).toEqual({ reservations: 1, covers: 2 });
  });

  it('une réservation CONFIRMED → SEATED → HONORED reste dans les couverts confirmés du service', () => {
    for (const state of ['CONFIRMED', 'SEATED', 'HONORED']) {
      const indicators = computeServiceIndicators({ rows: [row('r', state, 4)], conditions });
      expect(indicators.covers.confirmedForService, state).toBe(4);
      expect(indicators.covers.stillExpected, state).toBe(state === 'CONFIRMED' ? 4 : 0);
      expect(indicators.covers.installedNow, state).toBe(state === 'SEATED' ? 4 : 0);
      expect(indicators.balanced).toBe(true);
    }
  });

  it('double condition : empreinte attendue d’abord, validation humaine après l’empreinte', () => {
    const before = categorizeReservation({ id: 'p-double-awaiting', state: 'PENDING' }, conditions);
    const after = categorizeReservation({ id: 'p-double-satisfied', state: 'PENDING' }, conditions);
    expect(before).toBe('awaitingCardGuarantee');
    expect(after).toBe('awaitingHumanValidation');
  });

  it('conditions indisponibles (erreur partielle) : les PENDING restent comptés mais non classés', () => {
    const indicators = computeServiceIndicators({
      rows: [row('p-manual', 'PENDING', 2), row('c-1', 'CONFIRMED', 4)],
      conditionsUnavailable: true,
    });
    expect(indicators.categories.awaitingHumanValidation).toEqual({ reservations: 0, covers: 0 });
    expect(indicators.categories.otherPending).toEqual({ reservations: 1, covers: 2 });
    expect(indicators.reservations.pending).toBe(1);
    expect(indicators.covers.confirmedForService).toBe(4);
    expect(indicators.conditionsUnavailable).toBe(true);
    expect(indicators.balanced).toBe(true);
  });

  it('sans réservation : tous les compteurs à zéro et partition valide', () => {
    const indicators = computeServiceIndicators({ rows: [], conditions });
    expect(indicators.totals.reservations).toBe(0);
    expect(indicators.covers.confirmedForService).toBe(0);
    expect(indicators.balanced).toBe(true);
  });
});
