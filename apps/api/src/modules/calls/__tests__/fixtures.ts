/**
 * Fixtures de test isolées pour la domotique Appels (V1).
 * Données fictives : aucun numéro réel, aucun appel, aucune écriture distante.
 */
export const FIXTURE_RESTAURANT_ID = 'rest-fixture-calls';

export const FIXTURE_PHONES = {
  unique: '+33199000001',
  other: '+33199000002',
  ambiguous: '+33199000003',
  unknown: '+33199000009',
} as const;

export function makePeriodReservation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'resa-1',
    status: 'CONFIRMED',
    partySize: 4,
    estimatedRevenue: 145.5,
    ...overrides,
  };
}

export function makePeriodCallRow(overrides: Record<string, unknown> = {}) {
  return {
    createdAt: new Date('2026-12-20T11:00:00.000Z'),
    durationSec: 90,
    intent: 'RESERVATION',
    outcome: 'RESERVED',
    reservation: null,
    ...overrides,
  };
}

export function makeHistoryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'call-1',
    createdAt: new Date('2026-12-20T11:00:00.000Z'),
    callerPhone: FIXTURE_PHONES.unique,
    durationSec: 90,
    intent: 'RESERVATION',
    outcome: 'RESERVED',
    transcript: null,
    recordingStatus: 'NOT_REQUESTED',
    recordingExpiresAt: null,
    reservation: {
      id: 'resa-1',
      status: 'CONFIRMED',
      state: 'CONFIRMED',
      reservedAt: new Date('2026-12-21T19:30:00.000Z'),
      startsAt: new Date('2026-12-21T19:30:00.000Z'),
      partySize: 4,
      estimatedRevenue: 145.5,
    },
    messages: [],
    ...overrides,
  };
}

export function makeCustomerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'customer-1',
    name: 'Client Fictif',
    phone: FIXTURE_PHONES.unique,
    isVip: true,
    ...overrides,
  };
}

export function makeRequestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'message-1',
    status: 'PENDING',
    customerName: 'Client Fictif',
    customerPhone: FIXTURE_PHONES.unique,
    content: 'Message fictif de recette — rappeler pour un anniversaire.',
    createdAt: new Date('2026-12-20T10:30:00.000Z'),
    updatedAt: new Date('2026-12-20T10:30:00.000Z'),
    callId: 'call-1',
    call: { id: 'call-1', createdAt: new Date('2026-12-20T10:25:00.000Z') },
    ...overrides,
  };
}

export function makeDetailCall(overrides: Record<string, unknown> = {}) {
  return {
    id: 'call-1',
    createdAt: new Date('2026-12-20T11:00:00.000Z'),
    callerPhone: FIXTURE_PHONES.unique,
    durationSec: 125,
    intent: 'RESERVATION',
    outcome: 'RESERVED',
    transcript: 'Bonjour, je souhaite réserver une table pour quatre personnes demain soir.',
    recordingStatus: 'AVAILABLE',
    recordingStartedAt: new Date('2026-12-20T11:00:01.000Z'),
    recordingEndedAt: new Date('2026-12-20T11:02:06.000Z'),
    recordingExpiresAt: new Date('2099-01-19T11:02:06.000Z'),
    reservation: {
      id: 'resa-1',
      status: 'CONFIRMED',
      state: 'CONFIRMED',
      reservedAt: new Date('2026-12-21T19:30:00.000Z'),
      startsAt: new Date('2026-12-21T19:30:00.000Z'),
      partySize: 4,
      estimatedRevenue: 145.5,
      confirmedRevenue: 140,
    },
    messages: [],
    ...overrides,
  };
}
