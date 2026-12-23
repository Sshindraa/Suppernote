import type {
  ArrivalWindow,
  IndicatorCounts,
  ServiceArrivals,
  ServiceContextResponse,
  ServiceDay,
  ServiceIndicators,
  ServiceStatus,
  ServiceSummary,
} from '../service-context';

/** Fixtures synthétiques des tests Pilotage V2 (aucune donnée réelle, aucun appel réseau). */

export const PARIS = 'Europe/Paris';

/** Instant ISO d'une heure murale de décembre à Paris (UTC+1). */
export function iso(localDateTime: string): string {
  return new Date(`${localDateTime}:00+01:00`).toISOString();
}

export function makeWindow(
  startLocal: string,
  covers: number,
  options: { arrivals?: number; pendingArrivals?: number; pendingCovers?: number } = {},
): ArrivalWindow {
  const arrivals = options.arrivals ?? (covers > 0 ? 1 : 0);
  const pendingCovers = options.pendingCovers ?? 0;
  const pendingArrivals = options.pendingArrivals ?? (pendingCovers > 0 ? 1 : 0);
  const [date, time] = startLocal.split('T');
  const [hours, minutes] = time.split(':').map(Number);
  const endMinutes = hours * 60 + minutes + 30;
  const endTime = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}:${String(
    endMinutes % 60,
  ).padStart(2, '0')}`;
  const endDate =
    endMinutes >= 24 * 60
      ? new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
      : date;
  return {
    start: iso(startLocal),
    end: iso(`${endDate}T${endTime}`),
    startLocal,
    endLocal: `${endDate}T${endTime}`,
    arrivals,
    covers,
    pendingArrivals,
    pendingCovers,
  };
}

export function makeArrivals(
  windows: ArrivalWindow[],
  overrides: Partial<ServiceArrivals> = {},
): ServiceArrivals {
  const maxCovers = windows.reduce((max, window) => Math.max(max, window.covers), 0);
  const peakWindows = windows
    .filter((window) => window.covers === maxCovers && maxCovers > 0)
    .map((window) => ({
      start: window.start,
      end: window.end,
      startLocal: window.startLocal,
      endLocal: window.endLocal,
      arrivals: window.arrivals,
      covers: window.covers,
    }));
  const remaining = windows.reduce(
    (sum, window) => ({
      arrivals: sum.arrivals + window.arrivals,
      covers: sum.covers + window.covers,
      pendingArrivals: sum.pendingArrivals + window.pendingArrivals,
      pendingCovers: sum.pendingCovers + window.pendingCovers,
    }),
    { arrivals: 0, covers: 0, pendingArrivals: 0, pendingCovers: 0 },
  );
  return {
    windowMinutes: 30,
    windows,
    firstWindow: windows[0] ?? null,
    peak:
      peakWindows.length > 0
        ? { covers: maxCovers, windows: peakWindows, tied: peakWindows.length > 1 }
        : null,
    nextArrival: null,
    nextPendingArrival: null,
    remaining,
    nextTwoHours: {
      from: iso('2026-12-22T10:00'),
      to: iso('2026-12-22T12:00'),
      arrivals: 0,
      covers: 0,
      pendingArrivals: 0,
      pendingCovers: 0,
    },
    ...overrides,
  };
}

function counts(covers: number, reservations = covers > 0 ? 1 : 0): IndicatorCounts {
  return { reservations, covers };
}

export function makeIndicators(
  input: {
    confirmedForService?: number;
    stillExpected?: number;
    seated?: number;
    honored?: number;
    awaitingHumanValidation?: number;
    awaitingCardGuarantee?: number;
    otherPending?: number;
    expired?: number;
    failed?: number;
    conditionsUnavailable?: boolean;
  } = {},
): ServiceIndicators {
  const confirmedForService = input.confirmedForService ?? 0;
  const seated = input.seated ?? 0;
  const honored = input.honored ?? 0;
  const stillExpected = input.stillExpected ?? Math.max(0, confirmedForService - seated - honored);
  const human = input.awaitingHumanValidation ?? 0;
  const card = input.awaitingCardGuarantee ?? 0;
  const other = input.otherPending ?? 0;
  const expired = input.expired ?? 0;
  const failed = input.failed ?? 0;
  const pending = human + card + other;
  return {
    categories: {
      confirmedAwaiting: counts(stillExpected),
      awaitingHumanValidation: counts(human),
      awaitingCardGuarantee: counts(card),
      otherPending: counts(other),
      seated: counts(seated),
      honored: counts(honored),
      cancelled: counts(0, 0),
      noShow: counts(0, 0),
      failed: counts(failed),
      expired: counts(expired),
    },
    totals: {
      reservations: (confirmedForService > 0 ? 1 : 0) + (pending > 0 ? 1 : 0),
      covers: confirmedForService + pending,
      confirmedForService: counts(confirmedForService),
      pending: counts(pending),
      walkInSeated: counts(0, 0),
    },
    covers: {
      confirmedForService,
      stillExpected,
      seated,
      honored,
      alreadyWelcomed: seated + honored,
      pending,
      walkInSeated: 0,
      installedNow: seated,
    },
    reservations: {
      total: (confirmedForService > 0 ? 1 : 0) + (pending > 0 ? 1 : 0),
      confirmedForService: confirmedForService > 0 ? 1 : 0,
      stillExpected: stillExpected > 0 ? 1 : 0,
      seated: seated > 0 ? 1 : 0,
      honored: honored > 0 ? 1 : 0,
      pending: pending > 0 ? 1 : 0,
      walkInSeated: 0,
    },
    walkIns: counts(0, 0),
    conditionsUnavailable: input.conditionsUnavailable ?? false,
    balanced: true,
  };
}

export function makeService(input: {
  id: string;
  operatingDate?: string;
  index?: number;
  startLocal: string;
  endLocal: string;
  status?: ServiceStatus;
  crossesMidnight?: boolean;
  lastBookingTime?: string | null;
  arrivals?: ServiceArrivals;
  indicators?: ServiceIndicators;
  /** Simule une API qui n'expose pas encore les champs additifs (indicateurs indisponibles). */
  withoutDetails?: boolean;
}): ServiceDay {
  const [startDate, startTime] = input.startLocal.split('T');
  const [endDate, endTime] = input.endLocal.split('T');
  const crossesMidnight = input.crossesMidnight ?? startDate !== endDate;
  const durationMinutes = Math.round(
    (Date.parse(iso(input.endLocal)) - Date.parse(iso(input.startLocal))) / 60_000,
  );
  const summary: ServiceSummary = {
    id: input.id,
    operatingDate: input.operatingDate ?? startDate,
    index: input.index ?? 0,
    start: iso(input.startLocal),
    end: iso(input.endLocal),
    startLocal: input.startLocal,
    endLocal: input.endLocal,
    openingTime: startTime,
    closingTime: endTime,
    lastBookingTime: input.lastBookingTime ?? null,
    lastBookingAt: input.lastBookingTime
      ? iso(`${input.startLocal.slice(0, 10)}T${input.lastBookingTime}`)
      : null,
    crossesMidnight,
    durationMinutes,
    status: input.status ?? 'UPCOMING',
  };
  if (input.withoutDetails) return summary;
  return {
    ...summary,
    indicators: input.indicators ?? makeIndicators(),
    arrivals: input.arrivals ?? makeArrivals([]),
  };
}

export function baseContext(
  overrides: Partial<ServiceContextResponse> = {},
): ServiceContextResponse {
  const lunch = makeService({
    id: 'svc:2026-12-22:0',
    index: 0,
    startLocal: '2026-12-22T12:00',
    endLocal: '2026-12-22T14:30',
    status: 'UPCOMING',
    lastBookingTime: '14:00',
    indicators: makeIndicators({ confirmedForService: 12 }),
    arrivals: makeArrivals([
      makeWindow('2026-12-22T12:00', 6, { arrivals: 2 }),
      makeWindow('2026-12-22T12:30', 6, { arrivals: 1 }),
    ]),
  });
  const dinner = makeService({
    id: 'svc:2026-12-22:1',
    index: 1,
    startLocal: '2026-12-22T19:00',
    endLocal: '2026-12-22T23:00',
    status: 'UPCOMING',
    lastBookingTime: '22:30',
    indicators: makeIndicators({ confirmedForService: 11 }),
    arrivals: makeArrivals([
      makeWindow('2026-12-22T19:00', 7, { arrivals: 2 }),
      makeWindow('2026-12-22T19:30', 4, { arrivals: 1 }),
    ]),
  });
  const services = [lunch, dinner];
  return {
    generatedAt: iso('2026-12-22T10:00'),
    timeZone: PARIS,
    civilDate: '2026-12-22',
    civilTime: '10:00',
    weekday: 2,
    operatingDate: '2026-12-22',
    consultedDate: '2026-12-22',
    operationalContext: 'BEFORE_FIRST_SERVICE',
    hoursStatus: 'CONFIGURED',
    services,
    currentService: null,
    nextService: lunch,
    previousService: null,
    nextTransition: null,
    selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: lunch.id },
    service: lunch,
    unassigned: {
      date: '2026-12-22',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
    reliability: { level: 'COMPLETE', issues: [], seatingTracking: 'MANUAL_NOT_LIVE' },
    ...overrides,
  };
}

/** Journée avec le dîner en cours (20:15), fenêtres réelles type Carmelo 2026-11-13. */
export function dinnerInProgressContext(): ServiceContextResponse {
  const windows = [
    makeWindow('2026-11-13T19:00', 6, { arrivals: 2 }),
    makeWindow('2026-11-13T19:30', 12, { arrivals: 3 }),
    makeWindow('2026-11-13T20:00', 17, { arrivals: 4 }),
    makeWindow('2026-11-13T20:30', 10, { arrivals: 3, pendingCovers: 4, pendingArrivals: 1 }),
    makeWindow('2026-11-13T21:00', 2, { arrivals: 1 }),
  ];
  const dinner = makeService({
    id: 'svc:2026-11-13:1',
    index: 1,
    startLocal: '2026-11-13T18:15',
    endLocal: '2026-11-13T22:45',
    status: 'IN_PROGRESS',
    lastBookingTime: '22:15',
    indicators: makeIndicators({
      confirmedForService: 47,
      stillExpected: 47,
      awaitingHumanValidation: 4,
    }),
    arrivals: makeArrivals(windows, {
      firstWindow: windows[0],
      peak: {
        covers: 17,
        windows: [
          {
            start: windows[2].start,
            end: windows[2].end,
            startLocal: windows[2].startLocal,
            endLocal: windows[2].endLocal,
            arrivals: 4,
            covers: 17,
          },
        ],
        tied: false,
      },
      nextArrival: {
        at: iso('2026-11-13T20:30'),
        localDateTime: '2026-11-13T20:30',
        arrivals: 3,
        covers: 10,
      },
      remaining: { arrivals: 4, covers: 12, pendingArrivals: 1, pendingCovers: 4 },
    }),
  });
  const lunch = makeService({
    id: 'svc:2026-11-13:0',
    index: 0,
    operatingDate: '2026-11-13',
    startLocal: '2026-11-13T11:45',
    endLocal: '2026-11-13T14:00',
    status: 'PAST',
    indicators: makeIndicators({ confirmedForService: 17 }),
    arrivals: makeArrivals([makeWindow('2026-11-13T12:00', 17, { arrivals: 4 })]),
  });
  return baseContext({
    generatedAt: iso('2026-11-13T20:15'),
    civilDate: '2026-11-13',
    civilTime: '20:15',
    operatingDate: '2026-11-13',
    consultedDate: '2026-11-13',
    operationalContext: 'SERVICE_IN_PROGRESS',
    weekday: 5,
    services: [lunch, dinner],
    currentService: dinner,
    nextService: null,
    previousService: lunch,
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: dinner.id },
    service: dinner,
  });
}

export function closedContext(
  overrides: Partial<ServiceContextResponse> = {},
): ServiceContextResponse {
  const nextDay = makeService({
    id: 'svc:2026-12-23:0',
    operatingDate: '2026-12-23',
    startLocal: '2026-12-23T12:00',
    endLocal: '2026-12-23T14:30',
    status: 'UPCOMING',
  });
  return baseContext({
    operationalContext: 'CLOSED_DAY',
    services: [],
    nextService: nextDay,
    service: null,
    selection: { mode: 'AUTO', reason: 'NO_SERVICE', serviceId: null },
    ...overrides,
  });
}
