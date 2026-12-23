import type {
  CallDetailResponse,
  CallsHistoryItem,
  CallsHistoryResponse,
  CallsPerformanceResponse,
  CallsRequestItem,
  CallsRequestsResponse,
  CallsSummary,
} from '../types';

export function makeSummary(overrides: Partial<CallsSummary> = {}): CallsSummary {
  return {
    callsReceived: 942,
    linkedReservations: 447,
    confirmedReservations: 394,
    confirmedCovers: 1220,
    estimatedRevenue: 51869,
    estimatedRevenuePartial: false,
    missingEstimateCount: 0,
    conversionRate: 0.4745,
    ...overrides,
  };
}

export function makeHistoryItem(overrides: Partial<CallsHistoryItem> = {}): CallsHistoryItem {
  return {
    id: 'c1',
    createdAt: '2026-12-20T11:00:00.000Z',
    dayKey: '2026-12-20',
    callerPhone: '+33199000001',
    durationSec: 90,
    intent: 'RESERVATION',
    outcome: 'RESERVED',
    resultKey: 'RESERVED',
    hasTranscript: false,
    recordingStatus: 'NOT_REQUESTED',
    recordingExpiresAt: null,
    recordingPlayable: false,
    client: { id: 'cust-1', name: 'Client Fictif', isVip: false },
    clientAmbiguous: false,
    reservation: {
      id: 'resa-1',
      status: 'CONFIRMED',
      state: 'CONFIRMED',
      reservedAt: '2026-12-21T19:30:00.000Z',
      startsAt: '2026-12-21T19:30:00.000Z',
      partySize: 4,
      estimatedRevenue: 145.5,
    },
    message: { count: 0, hasMessage: false, pending: false, status: null },
    ...overrides,
  };
}

export function makeHistoryResponse(
  overrides: Partial<CallsHistoryResponse> = {},
): CallsHistoryResponse {
  return {
    data: [
      makeHistoryItem(),
      makeHistoryItem({
        id: 'c2',
        createdAt: '2026-12-20T10:00:00.000Z',
        callerPhone: '+33199000002',
        intent: 'OTHER',
        outcome: 'MESSAGE',
        resultKey: 'MESSAGE',
        client: { id: 'cust-2', name: 'Camille Fictive', isVip: true },
        reservation: null,
        message: { count: 1, hasMessage: true, pending: true, status: 'PENDING' },
      }),
      makeHistoryItem({
        id: 'c3',
        createdAt: '2026-12-20T09:00:00.000Z',
        callerPhone: '+33199000009',
        intent: 'RESERVATION',
        outcome: 'RESERVED',
        resultKey: 'unknown',
        client: null,
        reservation: null,
      }),
    ],
    page: 1,
    limit: 25,
    total: 942,
    totalPages: 38,
    summary: makeSummary(),
    period: {
      key: 'all',
      from: '2026-07-27T22:00:00.000Z',
      to: '2026-10-31T23:00:00.000Z',
      timeZone: 'Europe/Paris',
      dayCount: 96,
    },
    meta: {
      timeZone: 'Europe/Paris',
      todayKey: '2026-12-20',
      yesterdayKey: '2026-12-19',
      allTimeCalls: 942,
      recordingFilterAvailable: true,
    },
    ...overrides,
  };
}

export function makeRequestItem(overrides: Partial<CallsRequestItem> = {}): CallsRequestItem {
  return {
    id: 'm1',
    status: 'PENDING',
    customerName: 'Client Fictif',
    customerPhone: '+33199000001',
    content: 'Message fictif de recette — rappeler pour un anniversaire.',
    createdAt: '2026-12-20T10:30:00.000Z',
    updatedAt: '2026-12-20T10:30:00.000Z',
    callId: 'c1',
    callCreatedAt: '2026-12-20T10:25:00.000Z',
    client: { id: 'cust-1', name: 'Client Fictif', isVip: false },
    clientAmbiguous: false,
    ...overrides,
  };
}

export function makeRequestsResponse(
  overrides: Partial<CallsRequestsResponse> = {},
): CallsRequestsResponse {
  const data = overrides.data ?? [makeRequestItem()];
  const pending = overrides.pending ?? data.filter((item) => item.status === 'PENDING').length;
  const done = overrides.done ?? data.filter((item) => item.status === 'DONE').length;
  return {
    data,
    page: 1,
    limit: 20,
    total: data.length,
    totalPages: data.length > 0 ? 1 : 0,
    pending,
    done,
    meta: { timeZone: 'Europe/Paris' },
    ...overrides,
  };
}

export function makeDetailResponse(
  overrides: Partial<CallDetailResponse> = {},
): CallDetailResponse {
  const base: CallDetailResponse = {
    call: {
      id: 'c1',
      createdAt: '2026-12-20T11:00:00.000Z',
      dayKey: '2026-12-20',
      callerPhone: '+33199000001',
      durationSec: 125,
      intent: 'RESERVATION',
      outcome: 'RESERVED',
      resultKey: 'RESERVED',
      transcript: 'Bonjour, je souhaite réserver une table pour quatre personnes demain soir.',
      recordingStatus: 'NOT_REQUESTED',
      recordingStartedAt: null,
      recordingEndedAt: null,
      recordingExpiresAt: null,
      recordingPlayable: false,
    },
    client: {
      id: 'cust-1',
      name: 'Client Fictif',
      phone: '+33199000001',
      isVip: true,
      notes: null,
      specialOccasion: null,
      visitSummary: {
        visits: 4,
        visits365d: 4,
        noShows365d: 0,
        lastVisitAt: '2026-12-01T19:00:00.000Z',
      },
    },
    clientAmbiguous: false,
    reservation: {
      id: 'resa-1',
      status: 'CONFIRMED',
      state: 'CONFIRMED',
      reservedAt: '2026-12-21T19:30:00.000Z',
      startsAt: '2026-12-21T19:30:00.000Z',
      partySize: 4,
      estimatedRevenue: 145.5,
      confirmedRevenue: null,
      dateKey: '2026-12-21',
    },
    messages: [],
    navigation: { previousId: null, nextId: 'c2' },
    meta: { timeZone: 'Europe/Paris' },
  };
  return { ...base, ...overrides };
}

export function makePerformanceResponse(
  overrides: Partial<CallsPerformanceResponse> = {},
): CallsPerformanceResponse {
  return {
    period: {
      key: 'all',
      from: '2026-07-27T22:00:00.000Z',
      to: '2026-10-31T23:00:00.000Z',
      timeZone: 'Europe/Paris',
      dayCount: 96,
      todayKey: '2026-12-20',
    },
    summary: makeSummary({ conversionRate: 0.4745 }),
    comparison: {
      available: true,
      partialPeriod: true,
      callsPct: 12.3,
      linkedReservationsPct: -4.1,
      conversionRatePts: 2.4,
      estimatedRevenuePct: 8.2,
    },
    previousSummary: makeSummary({ callsReceived: 800 }),
    series: {
      granularity: 'week',
      points: [
        { key: '2026-10-19', label: '19 oct.', calls: 40, reservations: 18, partial: false },
        { key: '2026-10-26', label: '26 oct.', calls: 30, reservations: 12, partial: true },
      ],
    },
    byIntent: [
      { key: 'RESERVATION', count: 478, share: 0.5 },
      { key: 'unknown', count: 40, share: 0.04 },
    ],
    byResult: [
      { key: 'RESERVED', count: 447, share: 0.47 },
      { key: 'MESSAGE', count: 225, share: 0.24 },
    ],
    heatmap: { cells: new Array(168).fill(0), max: 0, totalCalls: 0 },
    activity: {
      totalDurationSec: 119751,
      averageDurationSec: 127,
      transferredCalls: 0,
      messagesLeft: 0,
      afterHoursCalls: 243,
    },
    meta: {
      allTimeCalls: 942,
      timeZone: 'Europe/Paris',
      todayKey: '2026-12-20',
      yesterdayKey: '2026-12-19',
    },
    ...overrides,
  };
}
