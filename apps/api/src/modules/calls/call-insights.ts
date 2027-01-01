import type { CallIntent, CallOutcome, Prisma } from '@prisma/client';
import { normalizeOpeningHours } from '@suppernote/shared';
import { db } from '../../shared/db/client';
import { normalizeTimeZone, resolveCallsPeriod, type CallsPeriodInput } from './call-period';
import { isWithinOpeningHours } from './call-stats';
import { canViewSensitiveNotes } from '../customers/customer-privacy';
import { summarizeLifecycleReservations, summarizeVisits } from '../customers/customer-lifecycle';
import { attendanceSelect } from '../customers/presence';
import {
  customerPhoneLookupValues,
  normalizeCustomerPhone,
} from '../customers/customer-crm.service';
import { isTestCallRecordingEnabled } from '../voice/call-recording.service';
import { hasPhone } from '../customers/has-phone';

export type CallsIntentFilter = CallIntent | 'unknown';
export type CallsResultFilter = CallOutcome | 'unknown';
export type EffectiveResultKey = CallOutcome | 'unknown';

export interface CallsFilters {
  motif?: CallsIntentFilter;
  resultat?: CallsResultFilter;
  reservation?: boolean;
  message?: boolean;
  transcription?: boolean;
  enregistrement?: boolean;
}

export interface CallsListParams {
  periodInput: CallsPeriodInput;
  page: number;
  limit: number;
  filters: CallsFilters;
  q?: string;
}

interface ClientLite {
  id: string;
  name: string | null;
  phone: string | null;
  isVip: boolean;
}

interface UniqueClientMatch {
  client: ClientLite | null;
  ambiguous: boolean;
}

interface PeriodReservationRow {
  id: string;
  status: string;
  state?: string;
  partySize: number;
  estimatedRevenue: { toString(): string } | number | null;
  isTest?: boolean;
}

interface PeriodCallRow {
  createdAt: Date;
  durationSec: number | null;
  intent: CallIntent | null;
  outcome: CallOutcome | null;
  reservation: PeriodReservationRow | null;
}

export interface CallsSummary {
  callsReceived: number;
  linkedReservations: number;
  confirmedReservations: number;
  confirmedCovers: number;
  cancelledReservations: number;
  estimatedRevenue: number | null;
  estimatedRevenuePartial: boolean;
  missingEstimateCount: number;
  /** Conversion brute : appels de la période ayant une réservation réelle liée / appels reçus. */
  conversionRate: number | null;
  /** Conversion après annulation : réservations encore valables liées / appels reçus. */
  conversionRateAfterCancellation: number | null;
}

const PERIOD_ROW_SELECT = {
  createdAt: true,
  durationSec: true,
  intent: true,
  outcome: true,
  reservation: {
    select: {
      id: true,
      status: true,
      state: true,
      partySize: true,
      estimatedRevenue: true,
      isTest: true,
    },
  },
} satisfies Prisma.CallSelect;

const CALL_LIST_SELECT = {
  id: true,
  createdAt: true,
  callerPhone: true,
  durationSec: true,
  intent: true,
  outcome: true,
  transcript: true,
  recordingStatus: true,
  recordingExpiresAt: true,
  reservation: {
    select: {
      id: true,
      status: true,
      state: true,
      reservedAt: true,
      startsAt: true,
      partySize: true,
      estimatedRevenue: true,
      isTest: true,
    },
  },
  messages: {
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, createdAt: true },
  },
} satisfies Prisma.CallSelect;

const CALL_DETAIL_SELECT = {
  id: true,
  createdAt: true,
  callerPhone: true,
  durationSec: true,
  intent: true,
  outcome: true,
  transcript: true,
  recordingStatus: true,
  recordingStartedAt: true,
  recordingEndedAt: true,
  recordingExpiresAt: true,
  reservation: {
    select: {
      id: true,
      status: true,
      state: true,
      reservedAt: true,
      startsAt: true,
      partySize: true,
      estimatedRevenue: true,
      confirmedRevenue: true,
      isTest: true,
    },
  },
  messages: {
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      customerName: true,
      customerPhone: true,
      content: true,
      createdAt: true,
      updatedAt: true,
    },
  },
} satisfies Prisma.CallSelect;

const REQUEST_SELECT = {
  id: true,
  status: true,
  customerName: true,
  customerPhone: true,
  content: true,
  createdAt: true,
  updatedAt: true,
  callId: true,
  call: { select: { id: true, createdAt: true } },
} satisfies Prisma.MessageSelect;

const INTENT_KEYS: CallsIntentFilter[] = [
  'RESERVATION',
  'HOURS',
  'MENU',
  'CANCEL',
  'OTHER',
  'unknown',
];
const RESULT_KEYS: EffectiveResultKey[] = [
  'RESERVED',
  'INFO',
  'MESSAGE',
  'HANDOFF',
  'NO_ACTION',
  'ERROR',
  'unknown',
];

function toNumber(value: { toString(): string } | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numeric = typeof value === 'number' ? value : Number(value.toString());
  return Number.isFinite(numeric) ? numeric : null;
}

function isRecordingPlayable(
  status: string,
  expiresAt: Date | null | undefined,
  now: Date,
): boolean {
  return status === 'AVAILABLE' && (!expiresAt || expiresAt.getTime() > now.getTime());
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

const COUNTED_RESERVATION_STATES = ['CONFIRMED', 'SEATED', 'HONORED'] as const;

function reservationIsCounted(reservation: {
  status?: string | null;
  state?: string | null;
}): boolean {
  const value = reservation.state ?? reservation.status;
  return (
    typeof value === 'string' && (COUNTED_RESERVATION_STATES as readonly string[]).includes(value)
  );
}

function reservationIsCancelled(reservation: {
  status?: string | null;
  state?: string | null;
}): boolean {
  return reservation.state === 'CANCELLED' || reservation.status === 'CANCELLED';
}

export function effectiveResultKey(input: {
  outcome: CallOutcome | null;
  reservation: { isTest?: boolean } | Record<string, unknown> | null;
}): EffectiveResultKey {
  const isTest =
    input.reservation !== null &&
    typeof input.reservation === 'object' &&
    (input.reservation as { isTest?: boolean }).isTest === true;
  if (input.reservation && !isTest) return 'RESERVED';
  if (!input.outcome || input.outcome === 'RESERVED') return 'unknown';
  return input.outcome;
}

export function summarizeCalls(rows: PeriodCallRow[]): CallsSummary {
  const totalCalls = rows.length;
  // Une réservation de test liée à un appel n'est pas une réservation réelle.
  const linked = rows.filter((row) => row.reservation !== null && row.reservation.isTest !== true);
  const confirmed = linked
    .map((row) => row.reservation)
    .filter((reservation): reservation is PeriodReservationRow =>
      Boolean(reservation && reservationIsCounted(reservation)),
    );
  const cancelled = linked.filter(
    (row) => row.reservation !== null && reservationIsCancelled(row.reservation),
  ).length;

  const amounts = confirmed
    .map((reservation) => toNumber(reservation.estimatedRevenue))
    .filter((amount): amount is number => amount !== null);
  const missingEstimateCount = confirmed.length - amounts.length;
  const estimatedRevenue =
    amounts.length > 0 ? amounts.reduce((sum, amount) => sum + amount, 0) : null;

  return {
    callsReceived: totalCalls,
    linkedReservations: linked.length,
    confirmedReservations: confirmed.length,
    confirmedCovers: confirmed.reduce((sum, reservation) => sum + reservation.partySize, 0),
    cancelledReservations: cancelled,
    estimatedRevenue,
    estimatedRevenuePartial: missingEstimateCount > 0,
    missingEstimateCount,
    conversionRate: totalCalls > 0 ? linked.length / totalCalls : null,
    conversionRateAfterCancellation: totalCalls > 0 ? confirmed.length / totalCalls : null,
  };
}

/** Variantes de chiffres acceptées pour une saisie téléphonique (partielle ou internationale). */
export function phoneSearchVariants(query: string): string[] {
  const digits = query.replace(/\D/g, '');
  if (digits.length < 2) return [];
  const withoutInternationalPrefix = digits.replace(/^00/, '');
  const variants = new Set<string>([digits, withoutInternationalPrefix.replace(/^0+/, '')]);
  if (withoutInternationalPrefix.startsWith('0')) {
    variants.add(`33${withoutInternationalPrefix.slice(1)}`);
  }
  if (withoutInternationalPrefix.startsWith('33') && withoutInternationalPrefix.length >= 11) {
    variants.add(`0${withoutInternationalPrefix.slice(2)}`);
  }
  return [...variants].filter((variant) => variant.length >= 2);
}

function canonicalPhoneKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = normalizeCustomerPhone(value);
  if (normalized) return normalized;
  const digits = value.replace(/\D/g, '');
  return digits || null;
}

async function loadUniqueClientsByPhone(
  restaurantId: string,
  phones: Array<string | null | undefined>,
): Promise<Map<string, UniqueClientMatch>> {
  const lookupValues = new Set<string>();
  for (const phone of phones) {
    if (!phone) continue;
    for (const value of customerPhoneLookupValues(phone)) lookupValues.add(value);
  }

  const customers =
    lookupValues.size > 0
      ? await db.customer.findMany({
          where: {
            restaurantId,
            archivedAt: null,
            mergedIntoId: null,
            phone: { in: [...lookupValues] },
          },
          select: { id: true, name: true, phone: true, isVip: true },
        })
      : [];

  const byCanonical = new Map<string, ClientLite[]>();
  for (const customer of customers) {
    const key = canonicalPhoneKey(customer.phone);
    if (!key) continue;
    const list = byCanonical.get(key) ?? [];
    if (!list.some((item) => item.id === customer.id)) list.push(customer);
    byCanonical.set(key, list);
  }

  const result = new Map<string, UniqueClientMatch>();
  for (const phone of phones) {
    const key = canonicalPhoneKey(phone);
    if (!key || result.has(key)) continue;
    const candidates = byCanonical.get(key) ?? [];
    result.set(
      key,
      candidates.length === 1
        ? { client: candidates[0], ambiguous: false }
        : { client: null, ambiguous: candidates.length > 1 },
    );
  }
  return result;
}

function matchForPhone(
  matches: Map<string, UniqueClientMatch>,
  phone: string | null | undefined,
): UniqueClientMatch {
  const key = canonicalPhoneKey(phone);
  if (!key) return { client: null, ambiguous: false };
  return matches.get(key) ?? { client: null, ambiguous: false };
}

/**
 * Construit le filtre Prisma commun à l'historique, aux voisins du détail et
 * aux indicateurs filtrés. Les résultats « inconnus » couvrent les appels sans
 * issue ainsi que les outcomes RESERVED sans réservation réellement liée.
 */
export async function buildCallWhere(
  restaurantId: string,
  period: { from: Date; to: Date },
  filters: CallsFilters,
  q?: string,
): Promise<Prisma.CallWhereInput> {
  const and: Prisma.CallWhereInput[] = [
    { restaurantId },
    { createdAt: { gte: period.from, lt: period.to } },
  ];

  if (filters.motif) {
    and.push(filters.motif === 'unknown' ? { intent: null } : { intent: filters.motif });
  }

  if (filters.resultat) {
    switch (filters.resultat) {
      case 'RESERVED':
        and.push({ reservation: { is: { isTest: false } } });
        break;
      case 'INFO':
      case 'HANDOFF':
      case 'NO_ACTION':
      case 'ERROR':
      case 'MESSAGE':
        and.push({ outcome: filters.resultat, reservation: { is: null } });
        break;
      case 'unknown':
        and.push({
          OR: [
            { outcome: null },
            { outcome: 'RESERVED', reservation: { is: null } },
            { reservation: { is: { isTest: true } } },
          ],
        });
        break;
    }
  }

  if (filters.reservation) and.push({ reservation: { is: { isTest: false } } });
  if (filters.message) and.push({ messages: { some: { status: 'PENDING' } } });
  if (filters.transcription) {
    and.push({
      AND: [{ transcript: { not: null } }, { transcript: { not: '' } }],
    });
  }
  if (filters.enregistrement) {
    and.push({
      AND: [
        { recordingStatus: 'AVAILABLE' },
        {
          OR: [{ recordingExpiresAt: null }, { recordingExpiresAt: { gt: new Date() } }],
        },
      ],
    });
  }

  const rawQuery = q?.trim();
  if (rawQuery) {
    const or: Prisma.CallWhereInput[] = [];
    const phoneLike = !/\p{L}/u.test(rawQuery);
    if (phoneLike) {
      for (const variant of phoneSearchVariants(rawQuery)) {
        or.push({ callerPhone: { contains: variant } });
      }
    } else {
      const customers = await db.customer.findMany({
        where: {
          restaurantId,
          archivedAt: null,
          mergedIntoId: null,
          name: { contains: rawQuery, mode: 'insensitive' },
          phone: { not: null },
        },
        select: { phone: true },
      });
      const exactForms = new Set<string>();
      const digitForms = new Set<string>();
      for (const customer of customers.filter(hasPhone)) {
        for (const form of customerPhoneLookupValues(customer.phone)) exactForms.add(form);
        const normalized = normalizeCustomerPhone(customer.phone);
        if (normalized) digitForms.add(normalized.replace(/\D/g, ''));
      }
      if (exactForms.size > 0) or.push({ callerPhone: { in: [...exactForms] } });
      for (const digits of digitForms) {
        if (digits.length >= 8) or.push({ callerPhone: { contains: digits } });
      }
    }
    and.push(or.length > 0 ? { OR: or } : { id: { in: [] } });
  }

  return { AND: and };
}

async function loadPeriodRows(
  restaurantId: string,
  period: { from: Date; to: Date },
): Promise<PeriodCallRow[]> {
  return db.call.findMany({
    where: { restaurantId, createdAt: { gte: period.from, lt: period.to } },
    select: PERIOD_ROW_SELECT,
  });
}

async function allTimeCallCount(restaurantId: string): Promise<number> {
  return db.call.count({ where: { restaurantId } });
}

async function earliestCall(restaurantId: string): Promise<Date | null> {
  const first = await db.call.findFirst({
    where: { restaurantId },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true },
  });
  return first?.createdAt ?? null;
}

async function latestCall(restaurantId: string): Promise<Date | null> {
  const last = await db.call.findFirst({
    where: { restaurantId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return last?.createdAt ?? null;
}

async function restaurantTimeZone(restaurantId: string): Promise<string> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  return normalizeTimeZone(restaurant?.timezone);
}

export async function getCallHistory(restaurantId: string, params: CallsListParams) {
  const timeZone = await restaurantTimeZone(restaurantId);
  const [allTimeCalls, earliest, latest] = await Promise.all([
    allTimeCallCount(restaurantId),
    params.periodInput.periode === 'all' ? earliestCall(restaurantId) : Promise.resolve(null),
    params.periodInput.periode === 'all' ? latestCall(restaurantId) : Promise.resolve(null),
  ]);
  const period = resolveCallsPeriod(params.periodInput, {
    timeZone,
    earliestCallAt: earliest,
    latestCallAt: latest,
  });
  const where = await buildCallWhere(restaurantId, period, params.filters, params.q);

  const [rows, total, periodRows] = await Promise.all([
    db.call.findMany({
      where: { ...where, restaurantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      select: CALL_LIST_SELECT,
    }),
    db.call.count({ where: { ...where, restaurantId } }),
    loadPeriodRows(restaurantId, period),
  ]);

  const summary = summarizeCalls(periodRows);
  const now = new Date();
  const clientMatches = await loadUniqueClientsByPhone(
    restaurantId,
    rows.map((row) => row.callerPhone),
  );

  const data = rows.map((row) => {
    const match = matchForPhone(clientMatches, row.callerPhone);
    const pending = row.messages.some((message) => message.status === 'PENDING');
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      dayKey: dayKeyFor(row.createdAt, timeZone),
      callerPhone: row.callerPhone,
      durationSec: row.durationSec,
      intent: row.intent,
      outcome: row.outcome,
      resultKey: effectiveResultKey({ outcome: row.outcome, reservation: row.reservation }),
      hasTranscript: Boolean(row.transcript?.trim()),
      recordingStatus: row.recordingStatus,
      recordingExpiresAt: iso(row.recordingExpiresAt),
      recordingPlayable: isRecordingPlayable(row.recordingStatus, row.recordingExpiresAt, now),
      client: match.client
        ? { id: match.client.id, name: match.client.name, isVip: match.client.isVip }
        : null,
      clientAmbiguous: match.ambiguous,
      reservation: row.reservation
        ? {
            id: row.reservation.id,
            status: row.reservation.status,
            state: row.reservation.state,
            reservedAt: row.reservation.reservedAt.toISOString(),
            startsAt: iso(row.reservation.startsAt),
            partySize: row.reservation.partySize,
            estimatedRevenue: toNumber(row.reservation.estimatedRevenue),
          }
        : null,
      message: {
        count: row.messages.length,
        hasMessage: row.messages.length > 0,
        pending,
        status: pending ? 'PENDING' : row.messages.length > 0 ? 'DONE' : null,
      },
    };
  });

  const totalPages = Math.ceil(total / params.limit);
  return {
    data,
    page: params.page,
    limit: params.limit,
    total,
    totalPages,
    summary,
    period: {
      key: period.key,
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      timeZone: period.timeZone,
      dayCount: period.dayCount,
    },
    meta: {
      timeZone: period.timeZone,
      todayKey: period.todayKey,
      yesterdayKey: period.yesterdayKey,
      allTimeCalls,
      recordingFilterAvailable: isTestCallRecordingEnabled(restaurantId),
    },
  };
}

function dayKeyFor(date: Date, timeZone: string): string {
  // Import local pour éviter d'exporter tous les formateurs internes de call-period.
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function pctDelta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

function comparisonFor(
  current: CallsSummary,
  previous: CallsSummary | null,
  partialPeriod: boolean,
) {
  if (!previous || previous.callsReceived === 0) {
    return {
      available: false,
      partialPeriod,
      callsPct: null as number | null,
      linkedReservationsPct: null as number | null,
      conversionRatePts: null as number | null,
      estimatedRevenuePct: null as number | null,
    };
  }
  return {
    available: true,
    partialPeriod,
    callsPct: pctDelta(current.callsReceived, previous.callsReceived),
    linkedReservationsPct: pctDelta(current.linkedReservations, previous.linkedReservations),
    conversionRatePts:
      current.conversionRate !== null && previous.conversionRate !== null
        ? (current.conversionRate - previous.conversionRate) * 100
        : null,
    estimatedRevenuePct:
      current.estimatedRevenuePartial || previous.estimatedRevenuePartial
        ? null
        : pctDelta(current.estimatedRevenue, previous.estimatedRevenue),
  };
}

type SeriesGranularity = 'hour' | 'day' | 'week' | 'month';

interface SeriesBucket {
  key: string;
  label: string;
  calls: number;
  reservations: number;
  partial: boolean;
}

function hourInZone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Number(parts.find((part) => part.type === 'hour')?.value ?? '0') % 24;
}

function dayKeyParts(dayKey: string): [number, number, number] {
  const [year, month, day] = dayKey.split('-').map(Number);
  return [year, month, day];
}

function weekdayMondayIndex(dayKey: string): number {
  const [year, month, day] = dayKeyParts(dayKey);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (weekday + 6) % 7;
}

function mondayOfDayKey(dayKey: string): string {
  const [year, month, day] = dayKeyParts(dayKey);
  const date = new Date(Date.UTC(year, month - 1, day));
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

function dateKeyAsUtcNoon(dayKey: string): Date {
  return new Date(`${dayKey}T12:00:00.000Z`);
}

function formatBucketLabel(
  key: string,
  granularity: SeriesGranularity,
  period: { dayCount: number; todayKey: string },
  hour?: number,
): string {
  const dayKey = key.includes('T') ? key.slice(0, 10) : key;
  const date = dateKeyAsUtcNoon(dayKey);
  const sameYear = dayKey.slice(0, 4) === period.todayKey.slice(0, 4);
  switch (granularity) {
    case 'hour': {
      const hourLabel = `${String(hour ?? 0).padStart(2, '0')}h`;
      if (period.dayCount <= 1) return hourLabel;
      return `${new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'UTC',
        weekday: 'short',
        day: 'numeric',
      }).format(date)} ${hourLabel}`;
    }
    case 'day': {
      if (period.dayCount <= 14) {
        return new Intl.DateTimeFormat('fr-FR', {
          timeZone: 'UTC',
          weekday: 'short',
          day: 'numeric',
        }).format(date);
      }
      return new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
        ...(sameYear ? {} : { year: '2-digit' }),
      }).format(date);
    }
    case 'week':
    case 'month': {
      const options: Intl.DateTimeFormatOptions = {
        timeZone: 'UTC',
        month: 'short',
        ...(sameYear ? {} : { year: '2-digit' }),
      };
      if (granularity === 'week') options.day = 'numeric';
      return new Intl.DateTimeFormat('fr-FR', options).format(date);
    }
  }
}

function bucketKeyForInstant(date: Date, timeZone: string, granularity: SeriesGranularity): string {
  const dayKey = dayKeyFor(date, timeZone);
  switch (granularity) {
    case 'hour':
      return `${dayKey}T${String(hourInZone(date, timeZone)).padStart(2, '0')}`;
    case 'day':
      return dayKey;
    case 'week':
      return mondayOfDayKey(dayKey);
    case 'month':
      return `${dayKey.slice(0, 7)}-01`;
  }
}

function startsOfBuckets(
  from: Date,
  to: Date,
  timeZone: string,
  granularity: SeriesGranularity,
): Array<{ key: string; hour?: number }> {
  const startDay = dayKeyFor(from, timeZone);
  const endExclusiveDay = dayKeyFor(to, timeZone);
  const buckets: Array<{ key: string; hour?: number }> = [];

  if (granularity === 'hour') {
    const seen = new Set<string>();
    for (let cursor = from.getTime(); cursor < to.getTime(); cursor += 3_600_000) {
      const point = new Date(cursor);
      const hour = hourInZone(point, timeZone);
      const key = `${dayKeyFor(point, timeZone)}T${String(hour).padStart(2, '0')}`;
      if (!seen.has(key)) {
        seen.add(key);
        buckets.push({ key, hour });
      }
    }
    return buckets;
  }

  if (granularity === 'day') {
    for (let day = startDay; day < endExclusiveDay; day = addDaysKey(day, 1)) {
      buckets.push({ key: day });
    }
    return buckets;
  }

  if (granularity === 'week') {
    for (let week = mondayOfDayKey(startDay); week < endExclusiveDay; week = addDaysKey(week, 7)) {
      buckets.push({ key: week });
    }
    return buckets;
  }

  let month = `${startDay.slice(0, 7)}-01`;
  while (month < endExclusiveDay) {
    buckets.push({ key: month });
    const [year, monthNumber] = month.split('-').map(Number);
    const next = new Date(Date.UTC(year, monthNumber, 1));
    month = next.toISOString().slice(0, 10);
  }
  return buckets;
}

function addDaysKey(dayKey: string, days: number): string {
  const [year, month, day] = dayKeyParts(dayKey);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function pickGranularity(dayCount: number): SeriesGranularity {
  if (dayCount <= 2) return 'hour';
  if (dayCount <= 60) return 'day';
  if (dayCount <= 180) return 'week';
  return 'month';
}

function buildSeries(
  rows: PeriodCallRow[],
  period: { from: Date; to: Date; dayCount: number; todayKey: string; timeZone: string },
  now: Date,
): { granularity: SeriesGranularity; points: SeriesBucket[] } {
  const granularity = pickGranularity(period.dayCount);
  const currentPeriod = period.to.getTime() > now.getTime();
  // En granularité horaire, les heures futures ne sont pas dessinées ; en jour/semaine/mois,
  // la dernière période (jour, semaine ou mois en cours) reste affichée et signalée partielle.
  const bucketEnd =
    granularity === 'hour' && currentPeriod
      ? new Date(Math.max(period.from.getTime(), now.getTime()))
      : period.to;
  const points = startsOfBuckets(period.from, bucketEnd, period.timeZone, granularity).map(
    ({ key, hour }) => ({
      key,
      label: formatBucketLabel(key, granularity, period, hour),
      calls: 0,
      reservations: 0,
      partial: false,
    }),
  );
  if (currentPeriod && points.length > 0) {
    points[points.length - 1].partial = true;
  }
  const byKey = new Map(points.map((point) => [point.key, point]));

  for (const row of rows) {
    const key = bucketKeyForInstant(row.createdAt, period.timeZone, granularity);
    // Pour une clé horaire, le bucket de série contient « dayKeyThour ».
    const bucket = byKey.get(key);
    if (!bucket) continue;
    bucket.calls += 1;
    if (row.reservation) bucket.reservations += 1;
  }
  return { granularity, points };
}

function buildBreakdowns(rows: PeriodCallRow[]) {
  const total = rows.length;
  const intents = new Map<CallsIntentFilter, number>(INTENT_KEYS.map((key) => [key, 0]));
  const results = new Map<EffectiveResultKey, number>(RESULT_KEYS.map((key) => [key, 0]));
  for (const row of rows) {
    if (row.intent) intents.set(row.intent, (intents.get(row.intent) ?? 0) + 1);
    else intents.set('unknown', (intents.get('unknown') ?? 0) + 1);
    const resultKey = effectiveResultKey({ outcome: row.outcome, reservation: row.reservation });
    results.set(resultKey, (results.get(resultKey) ?? 0) + 1);
  }
  const toRows = <K extends string>(map: Map<K, number>) =>
    [...map.entries()].map(([key, count]) => ({
      key,
      count,
      share: total > 0 ? count / total : 0,
    }));
  return { byIntent: toRows(intents), byResult: toRows(results) };
}

function buildHeatmap(rows: PeriodCallRow[], timeZone: string) {
  const cells = Array.from({ length: 7 * 24 }, () => 0);
  let max = 0;
  for (const row of rows) {
    const dayKey = dayKeyFor(row.createdAt, timeZone);
    const weekday = weekdayMondayIndex(dayKey);
    const hour = hourInZone(row.createdAt, timeZone);
    const index = weekday * 24 + hour;
    cells[index] += 1;
    if (cells[index] > max) max = cells[index];
  }
  return { cells, max, totalCalls: rows.length };
}

export async function getCallPerformance(
  restaurantId: string,
  periodInput: CallsPeriodInput,
  now: Date = new Date(),
) {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true, openingHours: true },
  });
  const timeZone = normalizeTimeZone(restaurant?.timezone);
  const [allTimeCalls, earliest, latest] = await Promise.all([
    allTimeCallCount(restaurantId),
    periodInput.periode === 'all' ? earliestCall(restaurantId) : Promise.resolve(null),
    periodInput.periode === 'all' ? latestCall(restaurantId) : Promise.resolve(null),
  ]);
  const period = resolveCallsPeriod(periodInput, {
    timeZone,
    now,
    earliestCallAt: earliest,
    latestCallAt: latest,
  });

  const partialPeriod = period.to.getTime() > now.getTime();
  // Un jour en cours ne doit pas se comparer à une journée complète : la période de référence
  // conserve la même durée écoulée (glissée d'une période), pour éviter une fausse chute.
  const previousComparisonRange = (() => {
    if (!period.previousFrom || !period.previousTo) return null;
    if (!partialPeriod) return { from: period.previousFrom, to: period.previousTo };
    const elapsed = Math.max(
      0,
      Math.min(now.getTime(), period.to.getTime()) - period.from.getTime(),
    );
    return { from: period.previousFrom, to: new Date(period.previousFrom.getTime() + elapsed) };
  })();

  const [currentRows, previousRows, messagesLeft] = await Promise.all([
    loadPeriodRows(restaurantId, period),
    previousComparisonRange
      ? loadPeriodRows(restaurantId, previousComparisonRange)
      : Promise.resolve(null),
    db.message.count({
      where: {
        restaurantId,
        call: { is: { restaurantId, createdAt: { gte: period.from, lt: period.to } } },
      },
    }),
  ]);

  const summary = summarizeCalls(currentRows);
  const previousSummary = previousRows ? summarizeCalls(previousRows) : null;
  const breakdowns = buildBreakdowns(currentRows);
  const series = buildSeries(
    currentRows,
    {
      from: period.from,
      to: period.to,
      dayCount: period.dayCount,
      todayKey: period.todayKey,
      timeZone: period.timeZone,
    },
    now,
  );
  const heatmap = buildHeatmap(currentRows, period.timeZone);

  const durations = currentRows
    .map((row) => row.durationSec)
    .filter((duration): duration is number => duration !== null);
  const totalDurationSec =
    durations.length > 0 ? durations.reduce((sum, duration) => sum + duration, 0) : null;
  const openingHours = normalizeOpeningHours(restaurant?.openingHours);
  const afterHoursCalls =
    openingHours.length > 0
      ? currentRows.filter(
          (row) => !isWithinOpeningHours(row.createdAt, restaurant?.openingHours, timeZone),
        ).length
      : null;

  return {
    period: {
      key: period.key,
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      timeZone: period.timeZone,
      dayCount: period.dayCount,
      todayKey: period.todayKey,
    },
    summary,
    comparison: comparisonFor(summary, previousSummary, partialPeriod),
    previousSummary,
    series,
    byIntent: breakdowns.byIntent,
    byResult: breakdowns.byResult,
    heatmap,
    activity: {
      totalDurationSec,
      averageDurationSec:
        totalDurationSec !== null && durations.length > 0
          ? Math.round(totalDurationSec / durations.length)
          : null,
      transferredCalls: currentRows.filter((row) => row.outcome === 'HANDOFF').length,
      messagesLeft,
      afterHoursCalls,
    },
    meta: {
      allTimeCalls,
      timeZone: period.timeZone,
      todayKey: period.todayKey,
      yesterdayKey: period.yesterdayKey,
    },
  };
}

export interface RequestListParams {
  statut: 'pending' | 'done';
  page: number;
  limit: number;
}

export async function getCallRequests(restaurantId: string, params: RequestListParams) {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  const timeZone = normalizeTimeZone(restaurant?.timezone);
  const status = params.statut === 'pending' ? 'PENDING' : 'DONE';

  const [pending, done, rows] = await Promise.all([
    db.message.count({ where: { restaurantId, status: 'PENDING' } }),
    db.message.count({ where: { restaurantId, status: 'DONE' } }),
    db.message.findMany({
      where: { restaurantId, status },
      orderBy: { createdAt: 'desc' },
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      select: REQUEST_SELECT,
    }),
  ]);

  const total = params.statut === 'pending' ? pending : done;
  const matches = await loadUniqueClientsByPhone(
    restaurantId,
    rows.map((row) => row.customerPhone),
  );
  const data = rows.map((row) => {
    const match = matchForPhone(matches, row.customerPhone);
    return {
      id: row.id,
      status: row.status,
      customerName: row.customerName,
      customerPhone: row.customerPhone,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      callId: row.callId,
      callCreatedAt: iso(row.call?.createdAt),
      client: match.client
        ? { id: match.client.id, name: match.client.name, isVip: match.client.isVip }
        : null,
      clientAmbiguous: match.ambiguous,
    };
  });

  return {
    data,
    page: params.page,
    limit: params.limit,
    total,
    totalPages: Math.ceil(total / params.limit),
    pending,
    done,
    meta: { timeZone },
  };
}

export interface DetailContext {
  periodInput: CallsPeriodInput;
  filters: CallsFilters;
  q?: string;
}

export async function getCallDetail(
  restaurantId: string,
  callId: string,
  options: { siteRole?: string; now?: Date; context?: DetailContext } = {},
) {
  const now = options.now ?? new Date();
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true, crmSensitiveNoteRoles: true },
  });
  const timeZone = normalizeTimeZone(restaurant?.timezone);

  const call = await db.call.findFirst({
    where: { id: callId, restaurantId },
    select: CALL_DETAIL_SELECT,
  });
  if (!call) return null;

  const matches = await loadUniqueClientsByPhone(restaurantId, [call.callerPhone]);
  const match = matchForPhone(matches, call.callerPhone);
  let client: {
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
  } | null = null;

  if (match.client) {
    const [details, reservations] = await Promise.all([
      db.customer.findUnique({
        where: { id: match.client.id, restaurantId },
        select: { phone: true, isVip: true, notes: true, specialOccasion: true },
      }),
      db.reservation.findMany({
        where: { restaurantId, customerId: match.client.id },
        select: {
          state: true,
          status: true,
          startsAt: true,
          reservedAt: true,
          auditLog: attendanceSelect,
        },
      }),
    ]);
    const canViewNotes = canViewSensitiveNotes(options.siteRole, restaurant?.crmSensitiveNoteRoles);
    const visits = summarizeVisits(
      summarizeLifecycleReservations(
        reservations.map((reservation) => ({
          state: reservation.state,
          status: reservation.status,
          startsAt: reservation.startsAt,
          reservedAt: reservation.reservedAt,
        })),
        now,
      ),
      now,
    );
    client = {
      id: match.client.id,
      name: match.client.name,
      phone: details?.phone ?? match.client.phone,
      isVip: details?.isVip ?? match.client.isVip,
      notes: canViewNotes ? (details?.notes ?? null) : null,
      specialOccasion: canViewNotes ? (details?.specialOccasion ?? null) : null,
      visitSummary: {
        visits: visits.visits,
        visits365d: visits.visits365d,
        noShows365d: visits.noShows365d,
        lastVisitAt: iso(visits.lastVisitAt),
      },
    };
  }

  let navigation: { previousId: string | null; nextId: string | null } = {
    previousId: null,
    nextId: null,
  };

  if (options.context) {
    const [earliest, latest] =
      options.context.periodInput.periode === 'all'
        ? await Promise.all([earliestCall(restaurantId), latestCall(restaurantId)])
        : [null, null];
    const period = resolveCallsPeriod(options.context.periodInput, {
      timeZone,
      now,
      earliestCallAt: earliest,
      latestCallAt: latest,
    });
    const baseWhere = await buildCallWhere(
      restaurantId,
      period,
      options.context.filters,
      options.context.q,
    );
    const [previous, next] = await Promise.all([
      db.call.findFirst({
        where: {
          restaurantId,
          AND: [
            baseWhere,
            {
              OR: [
                { createdAt: { gt: call.createdAt } },
                { createdAt: call.createdAt, id: { gt: call.id } },
              ],
            },
          ],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }),
      db.call.findFirst({
        where: {
          restaurantId,
          AND: [
            baseWhere,
            {
              OR: [
                { createdAt: { lt: call.createdAt } },
                { createdAt: call.createdAt, id: { lt: call.id } },
              ],
            },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      }),
    ]);
    navigation = { previousId: previous?.id ?? null, nextId: next?.id ?? null };
  }

  return {
    call: {
      id: call.id,
      createdAt: call.createdAt.toISOString(),
      dayKey: dayKeyFor(call.createdAt, timeZone),
      callerPhone: call.callerPhone,
      durationSec: call.durationSec,
      intent: call.intent,
      outcome: call.outcome,
      resultKey: effectiveResultKey({ outcome: call.outcome, reservation: call.reservation }),
      transcript: call.transcript?.trim() ? call.transcript : null,
      recordingStatus: call.recordingStatus,
      recordingStartedAt: iso(call.recordingStartedAt),
      recordingEndedAt: iso(call.recordingEndedAt),
      recordingExpiresAt: iso(call.recordingExpiresAt),
      recordingPlayable: isRecordingPlayable(call.recordingStatus, call.recordingExpiresAt, now),
    },
    client,
    clientAmbiguous: match.ambiguous,
    reservation: call.reservation
      ? {
          id: call.reservation.id,
          status: call.reservation.status,
          state: call.reservation.state,
          reservedAt: call.reservation.reservedAt.toISOString(),
          startsAt: iso(call.reservation.startsAt),
          partySize: call.reservation.partySize,
          estimatedRevenue: toNumber(call.reservation.estimatedRevenue),
          confirmedRevenue: toNumber(call.reservation.confirmedRevenue),
          dateKey: dayKeyFor(call.reservation.startsAt ?? call.reservation.reservedAt, timeZone),
        }
      : null,
    messages: call.messages.map((message) => ({
      id: message.id,
      status: message.status,
      customerName: message.customerName,
      customerPhone: message.customerPhone,
      content: message.content,
      createdAt: message.createdAt.toISOString(),
      updatedAt: message.updatedAt.toISOString(),
    })),
    navigation,
    meta: { timeZone },
  };
}
