export type CallsPeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'custom' | 'all';
export type CallsTab = 'historique' | 'a-traiter' | 'performances';
export type CallsIntentFilter = 'RESERVATION' | 'CANCEL' | 'HOURS' | 'MENU' | 'OTHER' | 'unknown';
export type CallsResultFilter =
  | 'RESERVED'
  | 'INFO'
  | 'MESSAGE'
  | 'HANDOFF'
  | 'NO_ACTION'
  | 'ERROR'
  | 'unknown';

export type CallIntentValue = 'RESERVATION' | 'HOURS' | 'MENU' | 'CANCEL' | 'OTHER';
export type CallOutcomeValue = 'RESERVED' | 'INFO' | 'MESSAGE' | 'NO_ACTION' | 'HANDOFF' | 'ERROR';

export interface CallsSummary {
  callsReceived: number;
  linkedReservations: number;
  confirmedReservations: number;
  confirmedCovers: number;
  estimatedRevenue: number | null;
  estimatedRevenuePartial: boolean;
  missingEstimateCount: number;
  conversionRate: number | null;
}

export interface CallsHistoryItem {
  id: string;
  createdAt: string;
  dayKey: string;
  callerPhone: string | null;
  durationSec: number | null;
  intent: CallIntentValue | null;
  outcome: CallOutcomeValue | null;
  resultKey: CallOutcomeValue | 'unknown';
  hasTranscript: boolean;
  recordingStatus: string;
  recordingExpiresAt: string | null;
  recordingPlayable: boolean;
  client: { id: string; name: string | null; isVip: boolean } | null;
  clientAmbiguous: boolean;
  reservation: {
    id: string;
    status: string;
    state: string;
    reservedAt: string;
    startsAt: string | null;
    partySize: number;
    estimatedRevenue: number | null;
  } | null;
  message: {
    count: number;
    hasMessage: boolean;
    pending: boolean;
    status: 'PENDING' | 'DONE' | null;
  };
}

export interface CallsHistoryResponse {
  data: CallsHistoryItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: CallsSummary;
  period: {
    key: CallsPeriodKey;
    from: string;
    to: string;
    timeZone: string;
    dayCount: number;
  };
  meta: {
    timeZone: string;
    todayKey: string;
    yesterdayKey: string;
    allTimeCalls: number;
    recordingFilterAvailable: boolean;
  };
}

export interface CallsPerformanceSeriesPoint {
  key: string;
  label: string;
  calls: number;
  reservations: number;
  partial: boolean;
}

export interface CallsBreakdownRow {
  key: string;
  count: number;
  share: number;
}

export interface CallsPerformanceResponse {
  period: {
    key: CallsPeriodKey;
    from: string;
    to: string;
    timeZone: string;
    dayCount: number;
    todayKey: string;
  };
  summary: CallsSummary;
  comparison: {
    available: boolean;
    partialPeriod: boolean;
    callsPct: number | null;
    linkedReservationsPct: number | null;
    conversionRatePts: number | null;
    estimatedRevenuePct: number | null;
  };
  previousSummary: CallsSummary | null;
  series: {
    granularity: 'hour' | 'day' | 'week' | 'month';
    points: CallsPerformanceSeriesPoint[];
  };
  byIntent: CallsBreakdownRow[];
  byResult: CallsBreakdownRow[];
  heatmap: { cells: number[]; max: number; totalCalls: number };
  activity: {
    totalDurationSec: number | null;
    averageDurationSec: number | null;
    transferredCalls: number;
    messagesLeft: number;
    afterHoursCalls: number | null;
  };
  meta: {
    allTimeCalls: number;
    timeZone: string;
    todayKey: string;
    yesterdayKey: string;
  };
}

export interface CallsRequestItem {
  id: string;
  status: 'PENDING' | 'DONE';
  customerName: string;
  customerPhone: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
  callId: string | null;
  callCreatedAt: string | null;
  client: { id: string; name: string | null; isVip: boolean } | null;
  clientAmbiguous: boolean;
}

export interface CallsRequestsResponse {
  data: CallsRequestItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  pending: number;
  done: number;
  meta: { timeZone: string };
}

export interface CallDetailMessage {
  id: string;
  status: string;
  customerName: string;
  customerPhone: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface CallDetailResponse {
  call: {
    id: string;
    createdAt: string;
    dayKey: string;
    callerPhone: string | null;
    durationSec: number | null;
    intent: CallIntentValue | null;
    outcome: CallOutcomeValue | null;
    resultKey: CallOutcomeValue | 'unknown';
    transcript: string | null;
    recordingStatus: string;
    recordingStartedAt: string | null;
    recordingEndedAt: string | null;
    recordingExpiresAt: string | null;
    recordingPlayable: boolean;
  };
  client: {
    id: string;
    name: string | null;
    phone: string | null;
    isVip: boolean;
    notes: string | null;
    specialOccasion: string | null;
    visitSummary: {
      visits: number;
      visits365d: number;
      noShows365d: number;
      lastVisitAt: string | null;
    };
  } | null;
  clientAmbiguous: boolean;
  reservation: {
    id: string;
    status: string;
    state: string;
    reservedAt: string;
    startsAt: string | null;
    partySize: number;
    estimatedRevenue: number | null;
    confirmedRevenue: number | null;
    dateKey: string;
  } | null;
  messages: CallDetailMessage[];
  navigation: { previousId: string | null; nextId: string | null };
  meta: { timeZone: string };
}
