import { DEFAULT_RESTAURANT_TIMEZONE, zonedTimeToUtc } from '../../shared/timezone/restaurant-time';

export type CallsPeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'custom' | 'all';

export interface CallsPeriodInput {
  periode: CallsPeriodKey;
  du?: string;
  au?: string;
}

export interface ResolvedCallsPeriod {
  key: CallsPeriodKey;
  from: Date;
  to: Date;
  previousFrom: Date | null;
  previousTo: Date | null;
  timeZone: string;
  todayKey: string;
  yesterdayKey: string;
  dayCount: number;
}

export class CallPeriodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CallPeriodError';
  }
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayKeyFormatters = new Map<string, Intl.DateTimeFormat>();

function dayKeyFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dayKeyFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayKeyFormatters.set(timeZone, formatter);
  }
  return formatter;
}

export function normalizeTimeZone(timeZone: string | null | undefined): string {
  const candidate = timeZone?.trim();
  if (!candidate) return DEFAULT_RESTAURANT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return DEFAULT_RESTAURANT_TIMEZONE;
  }
}

/** Clé calendaire locale (YYYY-MM-DD) d'un instant dans le fuseau du restaurant. */
export function dayKeyInTimeZone(date: Date, timeZone: string): string {
  const parts = dayKeyFormatter(timeZone).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function isValidDateKey(value: string | undefined): value is string {
  if (!value) return false;
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

export function daysBetweenDateKeys(startKey: string, endExclusiveKey: string): number {
  const [startYear, startMonth, startDay] = startKey.split('-').map(Number);
  const [endYear, endMonth, endDay] = endExclusiveKey.split('-').map(Number);
  return Math.round(
    (Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay)) /
      86_400_000,
  );
}

function startOfDayUtc(dateKey: string, timeZone: string): Date {
  return zonedTimeToUtc(dateKey, '00:00', timeZone);
}

export function resolveCallsPeriod(
  input: CallsPeriodInput,
  options: {
    timeZone?: string | null;
    now?: Date;
    earliestCallAt?: Date | null;
    latestCallAt?: Date | null;
  } = {},
): ResolvedCallsPeriod {
  const timeZone = normalizeTimeZone(options.timeZone);
  const now = options.now ?? new Date();
  const todayKey = dayKeyInTimeZone(now, timeZone);
  const yesterdayKey = addDaysToDateKey(todayKey, -1);

  let startKey: string;
  let endExclusiveKey: string;
  let previousDays: number | null;

  switch (input.periode) {
    case 'today':
      startKey = todayKey;
      endExclusiveKey = addDaysToDateKey(todayKey, 1);
      previousDays = 1;
      break;
    case 'yesterday':
      startKey = yesterdayKey;
      endExclusiveKey = todayKey;
      previousDays = 1;
      break;
    case '7d':
      startKey = addDaysToDateKey(todayKey, -6);
      endExclusiveKey = addDaysToDateKey(todayKey, 1);
      previousDays = 7;
      break;
    case '30d':
      startKey = addDaysToDateKey(todayKey, -29);
      endExclusiveKey = addDaysToDateKey(todayKey, 1);
      previousDays = 30;
      break;
    case 'custom': {
      if (!isValidDateKey(input.du) || !isValidDateKey(input.au)) {
        throw new CallPeriodError(
          'Période personnalisée invalide : dates attendues au format AAAA-MM-JJ.',
        );
      }
      if (input.du > input.au) {
        throw new CallPeriodError('La date de début doit précéder la date de fin.');
      }
      startKey = input.du;
      endExclusiveKey = addDaysToDateKey(input.au, 1);
      const span = daysBetweenDateKeys(startKey, endExclusiveKey);
      if (span > 3660) {
        throw new CallPeriodError('Période personnalisée trop longue (10 ans maximum).');
      }
      previousDays = span;
      break;
    }
    case 'all': {
      startKey =
        options.earliestCallAt && options.earliestCallAt.getTime() <= now.getTime()
          ? dayKeyInTimeZone(options.earliestCallAt, timeZone)
          : todayKey;
      const latestKey =
        options.latestCallAt &&
        options.latestCallAt.getTime() >= (options.earliestCallAt ?? options.latestCallAt).getTime()
          ? dayKeyInTimeZone(options.latestCallAt, timeZone)
          : todayKey;
      endExclusiveKey = addDaysToDateKey(latestKey > startKey ? latestKey : startKey, 1);
      previousDays = null;
      break;
    }
  }

  const dayCount = daysBetweenDateKeys(startKey, endExclusiveKey);
  const from = startOfDayUtc(startKey, timeZone);
  const to = startOfDayUtc(endExclusiveKey, timeZone);
  const previousFrom =
    previousDays === null
      ? null
      : startOfDayUtc(addDaysToDateKey(startKey, -previousDays), timeZone);
  const previousTo = previousDays === null ? null : from;

  return {
    key: input.periode,
    from,
    to,
    previousFrom,
    previousTo,
    timeZone,
    todayKey,
    yesterdayKey,
    dayCount,
  };
}

export function previousPeriodRange(period: ResolvedCallsPeriod): { from: Date; to: Date } | null {
  if (!period.previousFrom || !period.previousTo) return null;
  return { from: period.previousFrom, to: period.previousTo };
}
