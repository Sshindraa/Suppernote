/**
 * Fixtures isolées de Pilotage V2 (Lot E) — données synthétiques sans PII, jamais importées par
 * le bundle de production (uniquement tests + recette navigateur via interception réseau).
 *
 * Les 7 contextes de référence reprennent les bornes et volumes clés des rapports
 * `docs/audits/2026-12-21-service-context/report-{1..7}-*.json` (enrichis des champs additifs
 * `services[].indicators` / `services[].arrivals` du Lot B), les autres jeux couvrent les états
 * particuliers (§17 du prompt). Aucune plage horaire de production n'est codée ici : ces jeux
 * sont des données de test.
 */
import type { ServiceContextResponse } from '../service-context';
import type { DecisionList, DecisionSummary } from '../decisions';
import {
  baseContext,
  closedContext,
  dinnerInProgressContext,
  iso,
  makeArrivals,
  makeIndicators,
  makeService,
  makeWindow,
} from './service-builders';
import {
  campaignSuggestion,
  impactContext,
  makeDecisionList,
  makeDecisionSummary,
  messageDecision,
  reservationDecision,
} from '../__tests__/decision-fixtures';

export const OWNER_ENTITLEMENTS = {
  capabilities: {
    'reservations.manage': true,
    'reputation.feedback': true,
    'marketing.campaigns': true,
    'floorPlan.copilot': true,
  },
};

type SlotEntry = [time: string, covers: number, arrivals?: number, pendingCovers?: number];

function slots(date: string, entries: SlotEntry[]) {
  return entries.map(([time, covers, arrivals, pendingCovers]) =>
    makeWindow(`${date}T${time}`, covers, {
      arrivals: arrivals ?? (covers > 0 ? 1 : 0),
      pendingArrivals: pendingCovers && pendingCovers > 0 ? 1 : 0,
      pendingCovers: pendingCovers ?? 0,
    }),
  );
}

function peakOf(windows: ReturnType<typeof slots>, covers: number) {
  return {
    covers,
    windows: windows
      .filter((window) => window.covers === covers)
      .map((window) => ({
        start: window.start,
        end: window.end,
        startLocal: window.startLocal,
        endLocal: window.endLocal,
        arrivals: window.arrivals,
        covers: window.covers,
      })),
    tied: windows.filter((window) => window.covers === covers).length > 1,
  };
}

export function performanceFixture(
  overrides: { callsReceived?: number; linkedReservations?: number; messagesLeft?: number } = {},
) {
  return {
    period: { key: 'today', timeZone: 'Europe/Paris' },
    summary: {
      callsReceived: overrides.callsReceived ?? 7,
      linkedReservations: overrides.linkedReservations ?? 3,
      confirmedReservations: 3,
      confirmedCovers: 10,
      cancelledReservations: 0,
      estimatedRevenue: 420,
      estimatedRevenuePartial: false,
      missingEstimateCount: 0,
      conversionRate: 0.43,
      conversionRateAfterCancellation: 0.43,
    },
    comparison: {
      available: false,
      partialPeriod: true,
      callsPct: null,
      linkedReservationsPct: null,
      conversionRatePts: null,
      estimatedRevenuePct: null,
    },
    previousSummary: null,
    series: { granularity: 'hour', points: [] },
    byIntent: [],
    byResult: [],
    heatmap: { cells: [], max: 0, totalCalls: 0 },
    activity: {
      totalDurationSec: 420,
      averageDurationSec: 60,
      transferredCalls: 1,
      messagesLeft: overrides.messagesLeft ?? 2,
      afterHoursCalls: 0,
    },
    meta: {
      allTimeCalls: 120,
      timeZone: 'Europe/Paris',
      todayKey: '2026-12-22',
      yesterdayKey: '2026-12-21',
    },
  };
}

export function recentActivityFixture() {
  return {
    reservations: [
      {
        id: 'fx-res-1',
        createdAt: '2026-12-22T17:35:00.000Z',
        partySize: 4,
        channel: 'PHONE',
        source: 'voice',
        callId: 'fx-call-1',
      },
    ],
    calls: [
      {
        id: 'fx-call-1',
        createdAt: '2026-12-22T17:33:00.000Z',
        outcome: 'RESERVED',
        intent: 'RESERVATION',
        durationSec: 48,
      },
    ],
  };
}

export function emptyRecentActivityFixture() {
  return { reservations: [], calls: [] };
}

export function statsFixture(
  overrides: {
    period?: string;
    reservations?: number;
    covers?: number;
    revenue?: number;
    calls?: number;
    callReservations?: number;
  } = {},
) {
  const reservations = overrides.reservations ?? 25;
  const calls = overrides.calls ?? 34;
  const callReservations = overrides.callReservations ?? 9;
  return {
    period: overrides.period ?? '7d',
    total_calls: calls,
    call_reservations: callReservations,
    total_reservations: reservations,
    covers: overrides.covers ?? 102,
    conversion_rate: calls > 0 ? Math.round((callReservations / calls) * 100) : 0,
    answered_rate: 90,
    estimated_revenue: overrides.revenue ?? 3060,
    revenue_recovered: 0,
    by_channel: [
      { channel: 'phone', reservations: 12, covers: 48 },
      { channel: 'website', reservations: 4, covers: 16 },
      { channel: 'google', reservations: 4, covers: 16 },
      { channel: 'ai', reservations: 2, covers: 8 },
      { channel: 'team', reservations: 3, covers: 14 },
    ],
  };
}

export function analyticsFixture(empty = false) {
  return {
    period: '7d',
    data: empty
      ? [
          { label: 'lun. 15', calls: 0, reservations: 0, covers: 0, revenue: 0 },
          { label: 'mar. 16', calls: 0, reservations: 0, covers: 0, revenue: 0 },
        ]
      : [
          { label: 'mar. 15', calls: 12, reservations: 7, covers: 18, revenue: 774 },
          { label: 'mer. 16', calls: 16, reservations: 10, covers: 26, revenue: 1118 },
          { label: 'jeu. 17', calls: 6, reservations: 8, covers: 58, revenue: 1168 },
        ],
  };
}

// ——— 7 contextes de référence (rapports d'audit 2026-12-21) ————————————————————————————

function lunchBeforeService(): ServiceContextResponse {
  const date = '2026-12-22';
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'UPCOMING',
    lastBookingTime: '14:00',
    indicators: makeIndicators({
      confirmedForService: 13,
      stillExpected: 13,
      awaitingHumanValidation: 2,
    }),
    arrivals: makeArrivals(
      slots(date, [
        ['12:00', 2, 1],
        ['12:30', 4, 1],
        ['13:00', 3, 1, 2],
        ['13:30', 4, 1],
      ]),
      {
        nextArrival: {
          at: iso('2026-12-22T12:00'),
          localDateTime: '2026-12-22T12:00',
          arrivals: 1,
          covers: 2,
        },
        remaining: { arrivals: 2, covers: 6, pendingArrivals: 1, pendingCovers: 2 },
      },
    ),
  });
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'UPCOMING',
    lastBookingTime: '22:30',
    indicators: makeIndicators(),
    arrivals: makeArrivals([]),
  });
  return baseContext({
    generatedAt: iso('2026-12-22T10:30'),
    civilDate: '2026-12-22',
    civilTime: '10:30',
    weekday: 2,
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'BEFORE_FIRST_SERVICE',
    services: [lunch, dinner],
    currentService: null,
    nextService: lunch,
    previousService: null,
    nextTransition: {
      type: 'SERVICE_START',
      at: iso('2026-12-22T12:00'),
      localDateTime: '2026-12-22T12:00',
      serviceId: lunch.id,
    },
    selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: lunch.id },
    service: lunch,
    unassigned: {
      date: '2026-12-22',
      reason: 'OUTSIDE_OPENING_HOURS',
      reservations: 1,
      covers: 2,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function betweenServices(): ServiceContextResponse {
  const date = '2026-12-22';
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'PAST',
    lastBookingTime: '14:00',
    indicators: makeIndicators({ confirmedForService: 16, stillExpected: 0 }),
    arrivals: makeArrivals(
      slots(date, [
        ['12:00', 6, 2],
        ['12:30', 4, 1],
        ['13:30', 6, 2],
      ]),
    ),
  });
  const dinnerWindows = slots(date, [
    ['19:00', 2, 1],
    ['19:30', 4, 1],
    ['20:00', 0, 0, 2],
    ['20:30', 0, 0],
    ['21:00', 2, 1, 4],
    ['21:30', 6, 1],
  ]);
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'UPCOMING',
    lastBookingTime: '22:30',
    indicators: makeIndicators({
      confirmedForService: 14,
      stillExpected: 14,
      awaitingHumanValidation: 2,
      awaitingCardGuarantee: 4,
    }),
    arrivals: makeArrivals(dinnerWindows, {
      peak: peakOf(dinnerWindows, 6),
      nextArrival: {
        at: iso('2026-12-22T19:00'),
        localDateTime: '2026-12-22T19:00',
        arrivals: 1,
        covers: 2,
      },
      remaining: { arrivals: 4, covers: 14, pendingArrivals: 2, pendingCovers: 6 },
    }),
  });
  return baseContext({
    generatedAt: iso('2026-12-22T17:30'),
    civilDate: '2026-12-22',
    civilTime: '17:30',
    weekday: 2,
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'BETWEEN_SERVICES',
    services: [lunch, dinner],
    currentService: null,
    nextService: dinner,
    previousService: lunch,
    nextTransition: {
      type: 'SERVICE_START',
      at: iso('2026-12-22T19:00'),
      localDateTime: '2026-12-22T19:00',
      serviceId: dinner.id,
    },
    selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: dinner.id },
    service: dinner,
    unassigned: {
      date: '2026-12-22',
      reason: 'OUTSIDE_OPENING_HOURS',
      reservations: 1,
      covers: 2,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function dinnerInProgress(): ServiceContextResponse {
  const date = '2026-12-22';
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'PAST',
    indicators: makeIndicators({ confirmedForService: 16, stillExpected: 0 }),
    arrivals: makeArrivals(
      slots(date, [
        ['12:00', 6, 2],
        ['12:30', 4, 1],
        ['13:30', 6, 2],
      ]),
    ),
  });
  const windows = slots(date, [
    ['19:00', 9, 3],
    ['19:30', 6, 2],
    ['20:00', 2, 1],
    ['20:30', 0, 0],
    ['21:00', 2, 1, 4],
    ['21:30', 4, 1],
  ]);
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'IN_PROGRESS',
    lastBookingTime: '22:30',
    indicators: makeIndicators({
      confirmedForService: 23,
      stillExpected: 14,
      seated: 6,
      honored: 3,
      awaitingHumanValidation: 4,
    }),
    arrivals: makeArrivals(windows, {
      peak: peakOf(windows, 9),
      nextArrival: {
        at: iso('2026-12-22T21:00'),
        localDateTime: '2026-12-22T21:00',
        arrivals: 1,
        covers: 2,
      },
      remaining: { arrivals: 4, covers: 14, pendingArrivals: 1, pendingCovers: 4 },
    }),
  });
  const nextDay = makeService({
    id: 'svc:2026-12-23:0',
    index: 0,
    operatingDate: '2026-12-23',
    startLocal: '2026-12-23T12:00',
    endLocal: '2026-12-23T14:30',
    status: 'UPCOMING',
  });
  return baseContext({
    generatedAt: iso('2026-12-22T20:15'),
    civilDate: '2026-12-22',
    civilTime: '20:15',
    weekday: 2,
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'SERVICE_IN_PROGRESS',
    services: [lunch, dinner],
    currentService: dinner,
    nextService: nextDay,
    previousService: lunch,
    nextTransition: {
      type: 'SERVICE_END',
      at: iso('2026-12-22T23:00'),
      localDateTime: '2026-12-22T23:00',
      serviceId: dinner.id,
    },
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: dinner.id },
    service: dinner,
    unassigned: {
      date: '2026-12-22',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

/** Journée avec le déjeuner en cours (12:45), dîner encore à venir — même posture Accompagner. */
function lunchInProgress(): ServiceContextResponse {
  const date = '2026-12-22';
  const windows = slots(date, [
    ['12:00', 9, 3],
    ['12:30', 6, 2],
    ['13:00', 2, 1],
    ['13:30', 0, 0, 4],
    ['14:00', 6, 2],
  ]);
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'IN_PROGRESS',
    lastBookingTime: '14:00',
    indicators: makeIndicators({
      confirmedForService: 23,
      stillExpected: 14,
      seated: 6,
      honored: 3,
      awaitingHumanValidation: 4,
    }),
    arrivals: makeArrivals(windows, {
      peak: peakOf(windows, 9),
      nextArrival: {
        at: iso('2026-12-22T14:00'),
        localDateTime: '2026-12-22T14:00',
        arrivals: 1,
        covers: 2,
      },
      remaining: { arrivals: 2, covers: 2, pendingArrivals: 1, pendingCovers: 4 },
    }),
  });
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'UPCOMING',
    lastBookingTime: '22:30',
    indicators: makeIndicators({ confirmedForService: 11 }),
    arrivals: makeArrivals(
      slots(date, [
        ['19:00', 7, 2],
        ['19:30', 4, 1],
      ]),
    ),
  });
  return baseContext({
    generatedAt: iso('2026-12-22T12:45'),
    civilDate: '2026-12-22',
    civilTime: '12:45',
    weekday: 2,
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'SERVICE_IN_PROGRESS',
    services: [lunch, dinner],
    currentService: lunch,
    nextService: dinner,
    previousService: null,
    nextTransition: {
      type: 'SERVICE_END',
      at: iso('2026-12-22T14:30'),
      localDateTime: '2026-12-22T14:30',
      serviceId: lunch.id,
    },
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: lunch.id },
    service: lunch,
    unassigned: {
      date,
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function continuousBrasserie(): ServiceContextResponse {
  const date = '2026-12-23';
  const windows = slots(date, [
    ['08:30', 2, 1],
    ['12:00', 2, 1],
    ['12:30', 4, 1],
    ['13:00', 2, 1],
    ['19:30', 4, 1],
    ['20:00', 0, 0, 2],
  ]);
  const service = makeService({
    id: 'svc:2026-12-23:0',
    index: 0,
    startLocal: '2026-12-23T08:00',
    endLocal: '2026-12-24T00:00',
    status: 'IN_PROGRESS',
    lastBookingTime: '23:30',
    indicators: makeIndicators({
      confirmedForService: 14,
      stillExpected: 6,
      seated: 6,
      honored: 2,
      awaitingHumanValidation: 2,
    }),
    arrivals: makeArrivals(windows, {
      peak: peakOf(windows, 4),
      nextArrival: {
        at: iso('2026-12-23T13:00'),
        localDateTime: '2026-12-23T13:00',
        arrivals: 1,
        covers: 2,
      },
      remaining: { arrivals: 2, covers: 6, pendingArrivals: 1, pendingCovers: 2 },
    }),
  });
  const nextDay = makeService({
    id: 'svc:2026-12-24:0',
    index: 0,
    operatingDate: '2026-12-24',
    startLocal: '2026-12-24T08:00',
    endLocal: '2026-12-25T00:00',
    status: 'UPCOMING',
  });
  return baseContext({
    generatedAt: iso('2026-12-23T12:30'),
    civilDate: '2026-12-23',
    civilTime: '12:30',
    weekday: 3,
    operatingDate: '2026-12-23',
    consultedDate: '2026-12-23',
    operationalContext: 'SERVICE_IN_PROGRESS',
    services: [service],
    currentService: service,
    nextService: nextDay,
    previousService: null,
    nextTransition: {
      type: 'SERVICE_END',
      at: iso('2026-12-23T23:00'),
      localDateTime: '2026-12-24T00:00',
      serviceId: service.id,
    },
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: service.id },
    service,
    unassigned: {
      date: '2026-12-23',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function afterMidnightService(): ServiceContextResponse {
  const windows = slots('2026-12-18', [
    ['22:00', 2, 1],
    ['23:30', 2, 1],
  ]).concat(
    slots('2026-12-19', [
      ['00:00', 4, 1],
      ['00:30', 2, 1],
      ['01:00', 2, 1, 2],
    ]),
  );
  const service = makeService({
    id: 'svc:2026-12-18:0',
    index: 0,
    operatingDate: '2026-12-18',
    startLocal: '2026-12-18T18:00',
    endLocal: '2026-12-19T02:00',
    status: 'IN_PROGRESS',
    lastBookingTime: '01:30',
    indicators: makeIndicators({
      confirmedForService: 12,
      stillExpected: 4,
      seated: 6,
      honored: 2,
      awaitingCardGuarantee: 2,
    }),
    arrivals: makeArrivals(windows, {
      peak: peakOf(windows, 4),
      nextArrival: {
        at: iso('2026-12-18T23:45'),
        localDateTime: '2026-12-19T00:45',
        arrivals: 1,
        covers: 2,
      },
      remaining: { arrivals: 2, covers: 4, pendingArrivals: 1, pendingCovers: 2 },
    }),
  });
  const nextDay = makeService({
    id: 'svc:2026-12-19:0',
    index: 0,
    operatingDate: '2026-12-19',
    startLocal: '2026-12-19T18:00',
    endLocal: '2026-12-19T23:00',
    status: 'UPCOMING',
  });
  return baseContext({
    generatedAt: iso('2026-12-18T23:30'),
    civilDate: '2026-12-19',
    civilTime: '00:30',
    weekday: 6,
    operatingDate: '2026-12-18',
    consultedDate: '2026-12-18',
    operationalContext: 'SERVICE_IN_PROGRESS',
    hoursStatus: 'CONFIGURED',
    services: [service],
    currentService: service,
    nextService: nextDay,
    previousService: null,
    nextTransition: {
      type: 'SERVICE_END',
      at: iso('2026-12-18T23:00'),
      localDateTime: '2026-12-19T02:00',
      serviceId: service.id,
    },
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: service.id },
    service,
    unassigned: {
      date: '2026-12-18',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function closedDay(): ServiceContextResponse {
  const nextDay = makeService({
    id: 'svc:2026-12-23:0',
    index: 0,
    operatingDate: '2026-12-23',
    startLocal: '2026-12-23T12:00',
    endLocal: '2026-12-23T14:30',
    status: 'UPCOMING',
    lastBookingTime: '14:00',
  });
  return closedContext({
    generatedAt: iso('2026-12-22T12:00'),
    civilDate: '2026-12-22',
    civilTime: '12:00',
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    nextService: nextDay,
    nextTransition: {
      type: 'SERVICE_START',
      at: iso('2026-12-23T12:00'),
      localDateTime: '2026-12-23T12:00',
      serviceId: nextDay.id,
    },
    unassigned: {
      date: '2026-12-22',
      reason: 'CLOSED_DAY',
      reservations: 1,
      covers: 4,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function hoursUnknown(): ServiceContextResponse {
  return baseContext({
    generatedAt: iso('2026-12-22T19:00'),
    civilDate: '2026-12-22',
    civilTime: '19:00',
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'HOURS_UNKNOWN',
    hoursStatus: 'MISSING',
    services: [],
    currentService: null,
    nextService: null,
    previousService: null,
    nextTransition: null,
    selection: { mode: 'AUTO', reason: 'NO_SERVICE', serviceId: null },
    service: null,
    unassigned: {
      date: '2026-12-22',
      reason: 'HOURS_UNKNOWN',
      reservations: 2,
      covers: 6,
      pending: { reservations: 1, covers: 4 },
    },
    reliability: {
      level: 'UNKNOWN',
      issues: [
        {
          code: 'OPENING_HOURS_MISSING',
          message:
            'Horaires d’ouverture non configurés : les services ne peuvent pas être déterminés.',
        },
      ],
      seatingTracking: 'MANUAL_NOT_LIVE',
    },
  });
}

// ——— États particuliers ————————————————————————————————————————————————————————————————

function veryBusyDay(): ServiceContextResponse {
  const date = '2026-12-22';
  const lunchWindows = slots(date, [
    ['12:00', 24, 6],
    ['12:30', 34, 8],
    ['13:00', 32, 7],
    ['13:30', 28, 6],
    ['14:00', 22, 5],
  ]);
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'PAST',
    indicators: makeIndicators({ confirmedForService: 140, stillExpected: 0 }),
    arrivals: makeArrivals(lunchWindows, { peak: peakOf(lunchWindows, 34) }),
  });
  const dinnerWindows = slots(date, [
    ['19:00', 40, 10],
    ['19:30', 48, 12],
    ['20:00', 36, 9],
    ['20:30', 30, 8, 20],
    ['21:00', 28, 7],
    ['21:30', 26, 6],
    ['22:00', 22, 5],
    ['22:30', 20, 5],
  ]);
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'IN_PROGRESS',
    lastBookingTime: '22:30',
    indicators: makeIndicators({
      confirmedForService: 250,
      stillExpected: 126,
      seated: 64,
      honored: 60,
      awaitingHumanValidation: 12,
      awaitingCardGuarantee: 8,
    }),
    arrivals: makeArrivals(dinnerWindows, {
      peak: peakOf(dinnerWindows, 48),
      nextArrival: {
        at: iso('2026-12-22T20:30'),
        localDateTime: '2026-12-22T20:30',
        arrivals: 8,
        covers: 30,
      },
      remaining: { arrivals: 40, covers: 146, pendingArrivals: 4, pendingCovers: 20 },
    }),
  });
  const nextDay = makeService({
    id: 'svc:2026-12-23:0',
    index: 0,
    operatingDate: '2026-12-23',
    startLocal: '2026-12-23T12:00',
    endLocal: '2026-12-23T14:30',
    status: 'UPCOMING',
  });
  return baseContext({
    generatedAt: iso('2026-12-22T20:00'),
    civilDate: '2026-12-22',
    civilTime: '20:00',
    weekday: 2,
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'SERVICE_IN_PROGRESS',
    services: [lunch, dinner],
    currentService: dinner,
    nextService: nextDay,
    previousService: lunch,
    nextTransition: {
      type: 'SERVICE_END',
      at: iso('2026-12-22T23:00'),
      localDateTime: '2026-12-22T23:00',
      serviceId: dinner.id,
    },
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: dinner.id },
    service: dinner,
    unassigned: {
      date: '2026-12-22',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function singleReservation(): ServiceContextResponse {
  const service = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'UPCOMING',
    indicators: makeIndicators({ confirmedForService: 1, stillExpected: 1 }),
    arrivals: makeArrivals(slots('2026-12-22', [['19:00', 1, 1]])),
  });
  return baseContext({
    generatedAt: iso('2026-12-22T18:30'),
    civilDate: '2026-12-22',
    civilTime: '18:30',
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'BEFORE_FIRST_SERVICE',
    services: [service],
    currentService: null,
    nextService: service,
    previousService: null,
    nextTransition: {
      type: 'SERVICE_START',
      at: iso('2026-12-22T19:00'),
      localDateTime: '2026-12-22T19:00',
      serviceId: service.id,
    },
    selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: service.id },
    service,
    unassigned: {
      date: '2026-12-22',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function noReservation(): ServiceContextResponse {
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'UPCOMING',
    indicators: makeIndicators(),
    arrivals: makeArrivals([]),
  });
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'UPCOMING',
    indicators: makeIndicators(),
    arrivals: makeArrivals([]),
  });
  return baseContext({
    generatedAt: iso('2026-12-22T09:00'),
    civilDate: '2026-12-22',
    civilTime: '09:00',
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'BEFORE_FIRST_SERVICE',
    services: [lunch, dinner],
    currentService: null,
    nextService: lunch,
    previousService: null,
    nextTransition: {
      type: 'SERVICE_START',
      at: iso('2026-12-22T12:00'),
      localDateTime: '2026-12-22T12:00',
      serviceId: lunch.id,
    },
    selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: lunch.id },
    service: lunch,
    unassigned: {
      date: '2026-12-22',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function completeDay(): ServiceContextResponse {
  const date = '2026-11-13';
  const lunch = makeService({
    id: 'svc:2026-11-13:0',
    index: 0,
    startLocal: '2026-11-13T11:45',
    endLocal: '2026-11-13T14:00',
    status: 'PAST',
    lastBookingTime: '13:30',
    indicators: makeIndicators({
      confirmedForService: 58,
      stillExpected: 0,
      seated: 30,
      honored: 28,
    }),
    arrivals: makeArrivals(
      slots(date, [
        ['11:45', 10, 3],
        ['12:15', 14, 4],
        ['12:45', 16, 4],
        ['13:15', 10, 3],
        ['13:45', 8, 2],
      ]),
      { peak: peakOf(slots(date, [['12:45', 16, 4]]), 16) },
    ),
  });
  const dinner = makeService({
    id: 'svc:2026-11-13:1',
    index: 1,
    startLocal: '2026-11-13T18:15',
    endLocal: '2026-11-13T22:45',
    status: 'PAST',
    lastBookingTime: '22:15',
    indicators: makeIndicators({
      confirmedForService: 47,
      stillExpected: 0,
      seated: 26,
      honored: 21,
      awaitingHumanValidation: 4,
    }),
    arrivals: makeArrivals(
      slots(date, [
        ['18:15', 6, 2],
        ['18:45', 10, 3],
        ['19:15', 12, 3],
        ['19:45', 10, 3],
        ['20:15', 7, 2],
        ['20:45', 2, 1, 4],
      ]),
      { peak: peakOf(slots(date, [['19:15', 12, 3]]), 12) },
    ),
  });
  const nextDay = makeService({
    id: 'svc:2026-11-14:0',
    index: 0,
    operatingDate: '2026-11-14',
    startLocal: '2026-11-14T11:45',
    endLocal: '2026-11-14T14:00',
    status: 'UPCOMING',
  });
  return baseContext({
    generatedAt: iso('2026-11-13T23:30'),
    civilDate: '2026-11-13',
    civilTime: '23:30',
    weekday: 5,
    operatingDate: '2026-11-13',
    consultedDate: '2026-11-13',
    operationalContext: 'AFTER_LAST_SERVICE',
    services: [lunch, dinner],
    currentService: null,
    nextService: nextDay,
    previousService: dinner,
    nextTransition: {
      type: 'SERVICE_START',
      at: iso('2026-11-14T11:45'),
      localDateTime: '2026-11-14T11:45',
      serviceId: nextDay.id,
    },
    selection: { mode: 'AUTO', reason: 'LAST_SERVICE', serviceId: dinner.id },
    service: dinner,
    unassigned: {
      date: '2026-11-13',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}

function partialData(): ServiceContextResponse {
  const base = dinnerInProgress();
  const lunchWithoutDetails = makeService({
    id: base.services[0].id,
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'PAST',
    withoutDetails: true,
  });
  return {
    ...base,
    services: [lunchWithoutDetails, base.services[1]],
    reliability: {
      level: 'PARTIAL',
      issues: [
        {
          code: 'CONFIRMATION_CONDITIONS_UNAVAILABLE',
          message: 'Les conditions de confirmation n’ont pas pu être lues pour certaines demandes.',
        },
      ],
      seatingTracking: 'MANUAL_NOT_LIVE',
    },
  };
}

function indicatorsUnavailable(): ServiceContextResponse {
  const base = noReservation();
  return {
    ...base,
    services: base.services.map((service) =>
      makeService({
        id: service.id,
        operatingDate: service.operatingDate,
        index: service.index,
        startLocal: service.startLocal,
        endLocal: service.endLocal,
        status: service.status,
        lastBookingTime: service.lastBookingTime,
        withoutDetails: true,
      }),
    ),
    service: base.service
      ? makeService({
          id: base.service.id,
          operatingDate: base.service.operatingDate,
          index: base.service.index,
          startLocal: base.service.startLocal,
          endLocal: base.service.endLocal,
          status: base.service.status,
          lastBookingTime: base.service.lastBookingTime,
          withoutDetails: true,
        })
      : null,
    nextService: null,
  };
}

function partialHours(): ServiceContextResponse {
  const base = lunchBeforeService();
  return {
    ...base,
    hoursStatus: 'PARTIAL',
    reliability: {
      level: 'PARTIAL',
      issues: [
        {
          code: 'OPENING_HOURS_PARTIAL',
          message: 'Une partie des horaires d’ouverture n’a pas pu être lue.',
        },
      ],
      seatingTracking: 'MANUAL_NOT_LIVE',
    },
  };
}

function newRestaurant(): ServiceContextResponse {
  const base = hoursUnknown();
  return {
    ...base,
    unassigned: {
      date: '2026-12-22',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  };
}

// ——— Décisions et empreinte ——————————————————————————————————————————————————————————————

function awaitingHumanValidationSummary(): DecisionSummary {
  return makeDecisionSummary({
    generatedAt: iso('2026-12-21T19:45'),
    actionRequiredCount: 1,
    priorities: [
      reservationDecision({
        reason:
          'Validation manuelle demandée à la création ; la réservation est toujours en attente.',
        context: {
          partySize: 8,
          channel: 'PHONE',
          reservedAt: iso('2026-12-21T14:00'),
          awaitingCardGuarantee: false,
          callId: null,
        },
      }),
    ],
    sources: [
      { key: 'calls', availability: 'empty', actionRequiredCount: 0, reason: null, partial: false },
      {
        key: 'reservations',
        availability: 'available',
        actionRequiredCount: 1,
        reason: null,
        partial: false,
      },
      {
        key: 'reputation',
        availability: 'empty',
        actionRequiredCount: 0,
        reason: null,
        partial: false,
      },
      {
        key: 'marketing',
        availability: 'disabled',
        actionRequiredCount: null,
        reason: 'capability_not_included',
        partial: false,
      },
      {
        key: 'floor_plan',
        availability: 'empty',
        actionRequiredCount: 0,
        reason: null,
        partial: false,
      },
    ],
  });
}

function awaitingCardContext(): ServiceContextResponse {
  const base = impactContext();
  return {
    ...base,
    services: base.services.map((service) =>
      service.status === 'IN_PROGRESS'
        ? {
            ...service,
            indicators: makeIndicators({
              confirmedForService: 34,
              stillExpected: 34,
              awaitingCardGuarantee: 8,
            }),
          }
        : service,
    ),
    service: base.service
      ? {
          ...base.service,
          indicators: makeIndicators({
            confirmedForService: 34,
            stillExpected: 34,
            awaitingCardGuarantee: 8,
          }),
        }
      : null,
  };
}

function expiredGuaranteeContext(): ServiceContextResponse {
  const base = dinnerInProgressContext();
  const indicators = makeIndicators({
    confirmedForService: 47,
    stillExpected: 47,
    expired: 2,
    failed: 1,
  });
  // Une empreinte expirée ou échouée n'attend plus : aucune fenêtre ne porte d'attente.
  const settled = (service: ServiceContextResponse['services'][number]) => ({
    ...service,
    indicators,
    arrivals: service.arrivals && {
      ...service.arrivals,
      windows: service.arrivals.windows.map((window) => ({
        ...window,
        pendingArrivals: 0,
        pendingCovers: 0,
      })),
    },
  });
  return {
    ...base,
    services: base.services.map((service) =>
      service.status === 'IN_PROGRESS' ? settled(service) : service,
    ),
    service: base.service ? settled(base.service) : null,
  };
}

// ——— Jeux complets (contexte + décisions + activité + santé) ————————————————————————————

export type PilotageRouteError = { status: number; body: Record<string, unknown> };

export type PilotageScenarioFixture = {
  id: string;
  label: string;
  description: string;
  role?: 'OWNER' | 'MANAGER' | 'STAFF' | 'READ_ONLY';
  routes: Record<string, unknown>;
  errors?: Record<string, PilotageRouteError>;
  delaysMs?: Record<string, number>;
};

function fullScenario(input: {
  id: string;
  label: string;
  description: string;
  context: ServiceContextResponse;
  summary?: DecisionSummary;
  requiredList?: DecisionList;
  suggestionsList?: DecisionList;
  performance?: unknown;
  recent?: unknown;
  stats?: unknown;
  analytics?: unknown;
  role?: 'OWNER' | 'MANAGER' | 'STAFF' | 'READ_ONLY';
  errors?: Record<string, PilotageRouteError>;
  delaysMs?: Record<string, number>;
  entitlements?: unknown;
}): PilotageScenarioFixture {
  return {
    id: input.id,
    label: input.label,
    description: input.description,
    role: input.role,
    routes: {
      'dashboard/service-context': input.context,
      'decisions/summary': input.summary ?? makeDecisionSummary(),
      'decisions?category=ACTION_REQUIRED&limit=10': input.requiredList ?? makeDecisionList([]),
      'decisions?category=SUGGESTION&limit=3': input.suggestionsList ?? makeDecisionList([]),
      'calls/performance?periode=today': input.performance ?? performanceFixture(),
      'dashboard/recent-activity?limit=10': input.recent ?? recentActivityFixture(),
      'dashboard/stats?period=7d': input.stats ?? statsFixture(),
      'dashboard/analytics?period=7d': input.analytics ?? analyticsFixture(),
      entitlements: input.entitlements ?? OWNER_ENTITLEMENTS,
    },
    errors: input.errors,
    delaysMs: input.delaysMs,
  };
}

/** Les 7 contextes de référence + les états particuliers, prêts pour tests et recette navigateur. */
export function buildPilotageScenarios(): Record<string, PilotageScenarioFixture> {
  const scenarios: PilotageScenarioFixture[] = [
    fullScenario({
      id: 'avant-dejeuner',
      label: 'Carmelo avant déjeuner — Préparer',
      description: 'Rapport 1 : 13 couverts réservés aujourd’hui, premier service 12:00–14:30.',
      context: lunchBeforeService(),
    }),
    fullScenario({
      id: 'avant-diner',
      label: 'Carmelo avant dîner — Anticiper',
      description:
        'Rapport 2 : bilan du déjeuner, 14 couverts réservés pour le dîner de 19:00–23:00.',
      context: betweenServices(),
    }),
    fullScenario({
      id: 'pendant-dejeuner',
      label: 'Carmelo pendant déjeuner — Accompagner',
      description: 'Déjeuner en cours à 12:45, 14 couverts encore attendus, dîner à venir.',
      context: lunchInProgress(),
      summary: makeDecisionSummary({
        actionRequiredCount: 1,
        priorities: [
          reservationDecision({
            title: 'Réservation à valider (4 pers.)',
            serviceAt: iso('2026-12-22T13:30'),
            dueAt: iso('2026-12-22T13:30'),
            expiresAt: iso('2026-12-22T13:30'),
            context: { partySize: 4, channel: 'PHONE', awaitingCardGuarantee: false },
          }),
        ],
      }),
    }),
    fullScenario({
      id: 'pendant-diner',
      label: 'Carmelo pendant dîner — Accompagner',
      description: 'Rapport 3 : service en cours, 14 couverts encore attendus.',
      context: dinnerInProgress(),
      summary: makeDecisionSummary({
        actionRequiredCount: 2,
        priorities: [
          reservationDecision({
            title: 'Réservation à valider (4 pers.)',
            serviceAt: iso('2026-12-22T21:00'),
            dueAt: iso('2026-12-22T21:00'),
            expiresAt: iso('2026-12-22T21:00'),
            context: { partySize: 4, channel: 'PHONE', awaitingCardGuarantee: false },
          }),
          messageDecision(),
        ],
      }),
      suggestionsList: makeDecisionList([
        campaignSuggestion({
          title: 'Campagne prête : Remplir le service de mardi',
          reason:
            'Campagne préparée pour un service à venir ; elle peut être envoyée ou planifiée si le restaurant le décide.',
        }),
      ]),
    }),
    fullScenario({
      id: 'brasserie-continue',
      label: 'Brasserie continue — Accompagner',
      description: 'Rapport 4 : un seul service continu 08:00–24:00, 6 couverts encore attendus.',
      context: continuousBrasserie(),
    }),
    fullScenario({
      id: 'apres-minuit',
      label: 'Service 02h–00h30 après minuit — Accompagner',
      description:
        'Rapport 5 : service du 18/12 en cours à 00:30 le 19/12, 4 couverts encore attendus.',
      context: afterMidnightService(),
    }),
    fullScenario({
      id: 'restaurant-ferme',
      label: 'Restaurant fermé — Comprendre',
      description: 'Rapport 6 : journée fermée, prochaine ouverture demain à 12:00.',
      context: closedDay(),
      performance: performanceFixture({ callsReceived: 2, linkedReservations: 1, messagesLeft: 1 }),
    }),
    fullScenario({
      id: 'sans-horaires-fiables',
      label: 'Sans horaires fiables — Horaires indisponibles',
      description: 'Rapport 7 : horaires absents (HOURS_UNKNOWN), 6 couverts hors horaires.',
      context: hoursUnknown(),
      performance: performanceFixture({ callsReceived: 0, linkedReservations: 0, messagesLeft: 0 }),
      recent: emptyRecentActivityFixture(),
      stats: statsFixture({
        reservations: 0,
        covers: 0,
        revenue: 0,
        calls: 0,
        callReservations: 0,
      }),
      analytics: analyticsFixture(true),
    }),
    fullScenario({
      id: 'horaires-partiels',
      label: 'Horaires partiels — données partielles',
      description: 'Horaires PARTIAL + avertissement de fiabilité + action Vérifier les horaires.',
      context: partialHours(),
    }),
    fullScenario({
      id: 'tres-charge',
      label: 'Journée exceptionnellement chargée',
      description: '250 couverts confirmés le soir, fenêtres jusqu’à 48 couverts (agrégation +N).',
      context: veryBusyDay(),
    }),
    fullScenario({
      id: 'une-seule-reservation',
      label: 'Une seule réservation',
      description: 'Un service, un couvert réservé à 19:00.',
      context: singleReservation(),
    }),
    fullScenario({
      id: 'aucune-reservation',
      label: 'Aucune réservation',
      description: 'Deux services, aucun couvert réservé, aucune arrivée.',
      context: noReservation(),
      performance: performanceFixture({ callsReceived: 0, linkedReservations: 0, messagesLeft: 0 }),
      recent: emptyRecentActivityFixture(),
    }),
    fullScenario({
      id: 'journee-complete',
      label: 'Journée complète terminée — Comprendre',
      description: '105 couverts réservés (58 déjeuner + 47 dîner), prochain service demain.',
      context: completeDay(),
      performance: performanceFixture({ callsReceived: 7, linkedReservations: 3, messagesLeft: 2 }),
    }),
    fullScenario({
      id: 'donnees-partielles',
      label: 'Données partielles',
      description: 'Indicateurs du déjeuner absents, fiabilité PARTIAL, service en cours intact.',
      context: partialData(),
    }),
    fullScenario({
      id: 'indicateurs-indisponibles',
      label: 'Indicateurs indisponibles',
      description:
        'Contexte sans indicateurs (API additive absente) et statistiques en erreur 503.',
      context: indicatorsUnavailable(),
      errors: {
        'dashboard/stats?period=7d': {
          status: 503,
          body: {
            message: 'Le service des statistiques est momentanément indisponible.',
            code: 'STATS_UNAVAILABLE',
          },
        },
      },
    }),
    fullScenario({
      id: 'aucune-activite',
      label: 'Aucune activité',
      description: 'Aucun appel, aucune activité récente, statistiques à zéro.',
      context: noReservation(),
      performance: performanceFixture({ callsReceived: 0, linkedReservations: 0, messagesLeft: 0 }),
      recent: emptyRecentActivityFixture(),
      stats: statsFixture({
        reservations: 0,
        covers: 0,
        revenue: 0,
        calls: 0,
        callReservations: 0,
      }),
      analytics: analyticsFixture(true),
    }),
    fullScenario({
      id: 'nouveau-restaurant',
      label: 'Restaurant nouvellement créé',
      description: 'Horaires non configurés, aucune réservation, aucune activité, aucune décision.',
      context: newRestaurant(),
      performance: performanceFixture({ callsReceived: 0, linkedReservations: 0, messagesLeft: 0 }),
      recent: emptyRecentActivityFixture(),
      stats: statsFixture({
        reservations: 0,
        covers: 0,
        revenue: 0,
        calls: 0,
        callReservations: 0,
      }),
      analytics: analyticsFixture(true),
    }),
    fullScenario({
      id: 'aucune-decision',
      label: 'Aucune décision',
      description: 'Synthèse complète sans aucune intervention : la zone attention est absente.',
      context: dinnerInProgress(),
      summary: makeDecisionSummary(),
    }),
    fullScenario({
      id: 'demande-validation-humaine',
      label: 'Demande en attente de validation humaine',
      description: 'Décision reservations/manual_validation sans empreinte requise.',
      context: impactContext(),
      summary: awaitingHumanValidationSummary(),
    }),
    fullScenario({
      id: 'demande-empreinte',
      label: 'Demande en attente d’empreinte',
      description:
        '4 couverts en attente d’empreinte bancaire, aucune décision actionnable avant l’empreinte.',
      context: awaitingCardContext(),
      summary: makeDecisionSummary(),
    }),
    fullScenario({
      id: 'empreinte-validee',
      label: 'Empreinte validée, validation humaine attendue',
      description: 'Décision manual_validation avec empreinte enregistrée (guaranteeSatisfied).',
      context: impactContext(),
      summary: makeDecisionSummary({
        actionRequiredCount: 1,
        priorities: [reservationDecision()],
      }),
    }),
    fullScenario({
      id: 'empreinte-expiree-echouee',
      label: 'Empreinte expirée ou échouée',
      description: '2 couverts avec empreinte expirée, 1 avec empreinte échouée, aucune décision.',
      context: expiredGuaranteeContext(),
      summary: makeDecisionSummary(),
    }),
    fullScenario({
      id: 'erreur-decisions',
      label: 'Erreur de chargement des décisions',
      description:
        'GET /decisions/summary répond 503 : erreur explicite + Réessayer, jamais un faux vide.',
      context: dinnerInProgress(),
      errors: {
        'decisions/summary': {
          status: 503,
          body: {
            message: 'Le moteur de décisions est momentanément indisponible.',
            code: 'DECISIONS_UNAVAILABLE',
          },
        },
      },
    }),
    fullScenario({
      id: 'abonnement',
      label: 'Fonctionnalité non incluse dans l’abonnement',
      description: 'Décisions hors formule (CAPABILITY_NOT_INCLUDED) : FeatureLockCard calme.',
      context: dinnerInProgress(),
      errors: {
        'decisions/summary': {
          status: 403,
          body: {
            error: 'CAPABILITY_NOT_INCLUDED',
            message: 'Le centre de décisions n’est pas inclus dans votre formule.',
          },
        },
      },
    }),
    fullScenario({
      id: 'staff',
      label: 'Rôle STAFF',
      description:
        'Équipe de service : contexte et décisions refusés (403), aucune action, aucun faux vide.',
      context: dinnerInProgress(),
      role: 'STAFF',
      errors: {
        'dashboard/service-context': {
          status: 403,
          body: {
            error: 'SERVICE_CONTEXT_FORBIDDEN',
            message: 'Le contexte du jour est réservé aux responsables de l’établissement.',
          },
        },
        'decisions/summary': {
          status: 403,
          body: {
            error: 'DECISIONS_FORBIDDEN',
            message: 'Le centre de décisions est réservé aux responsables de l’établissement.',
          },
        },
        'calls/performance?periode=today': {
          status: 403,
          body: { error: 'ROLE_FORBIDDEN', message: 'Action non autorisée pour ce rôle.' },
        },
        'dashboard/recent-activity?limit=10': {
          status: 403,
          body: { error: 'ROLE_FORBIDDEN', message: 'Action non autorisée pour ce rôle.' },
        },
        'dashboard/stats?period=7d': {
          status: 403,
          body: { error: 'ROLE_FORBIDDEN', message: 'Action non autorisée pour ce rôle.' },
        },
        'dashboard/analytics?period=7d': {
          status: 403,
          body: { error: 'ROLE_FORBIDDEN', message: 'Action non autorisée pour ce rôle.' },
        },
      },
    }),
    fullScenario({
      id: 'read-only',
      label: 'Rôle READ_ONLY',
      description:
        'Lecture seule : contexte et décisions refusés (403), activité et santé visibles, aucune action.',
      context: dinnerInProgress(),
      role: 'READ_ONLY',
      errors: {
        'dashboard/service-context': {
          status: 403,
          body: {
            error: 'SERVICE_CONTEXT_FORBIDDEN',
            message: 'Le contexte du jour est réservé aux responsables de l’établissement.',
          },
        },
        'decisions/summary': {
          status: 403,
          body: {
            error: 'DECISIONS_FORBIDDEN',
            message: 'Le centre de décisions est réservé aux responsables de l’établissement.',
          },
        },
      },
    }),
    fullScenario({
      id: 'connexion-lente',
      label: 'Connexion lente',
      description: 'Réponses retardées de 1800 ms : squelettes stables, aucun spinner plein écran.',
      context: dinnerInProgress(),
      delaysMs: {
        'dashboard/service-context': 1800,
        'decisions/summary': 1800,
        'calls/performance?periode=today': 1800,
        'dashboard/recent-activity?limit=10': 1800,
        'dashboard/stats?period=7d': 1800,
        'dashboard/analytics?period=7d': 1800,
      },
    }),
  ];
  return Object.fromEntries(scenarios.map((scenario) => [scenario.id, scenario]));
}

export const PILOTAGE_SCENARIO_IDS = [
  'avant-dejeuner',
  'avant-diner',
  'pendant-dejeuner',
  'pendant-diner',
  'brasserie-continue',
  'apres-minuit',
  'restaurant-ferme',
  'sans-horaires-fiables',
  'horaires-partiels',
  'tres-charge',
  'une-seule-reservation',
  'aucune-reservation',
  'journee-complete',
  'donnees-partielles',
  'indicateurs-indisponibles',
  'aucune-activite',
  'nouveau-restaurant',
  'aucune-decision',
  'demande-validation-humaine',
  'demande-empreinte',
  'empreinte-validee',
  'empreinte-expiree-echouee',
  'erreur-decisions',
  'abonnement',
  'staff',
  'read-only',
  'connexion-lente',
] as const;
