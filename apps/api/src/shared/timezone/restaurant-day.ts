/**
 * Journées et périodes dans le fuseau du restaurant.
 *
 * Convention unique pour les indicateurs : une « journée » est la journée civile du fuseau
 * configuré sur le restaurant ; les intervalles sont toujours [début, fin) — début inclus, fin
 * exclue. Les instants persistés restent des Date UTC ; seuls les calculs de bornes et de clés
 * passent par ce module. Ne jamais utiliser setHours/getDay/toISOString().slice(0, 10) pour une
 * journée métier : le fuseau du serveur ou du navigateur n'est pas celui du restaurant.
 */
import { DEFAULT_RESTAURANT_TIMEZONE, utcToZonedParts, zonedTimeToUtc } from './restaurant-time';

export type IndicatorPeriod = 'today' | '7d' | '30d';

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

const WEEKDAY_BY_SHORT: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Fuseau valide ou repli sur Europe/Paris ; jamais vide. */
export function normalizeRestaurantTimeZone(timeZone: string | null | undefined): string {
  const candidate = timeZone?.trim();
  if (!candidate) return DEFAULT_RESTAURANT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return DEFAULT_RESTAURANT_TIMEZONE;
  }
}

export interface RestaurantClockParts {
  dayKey: string;
  weekday: number;
  hour: number;
  minute: number;
  second: number;
}

/** Jour, jour de semaine (0 = dimanche) et heure locale du restaurant pour un instant. */
export function restaurantClockParts(
  instant: Date,
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): RestaurantClockParts {
  const parts = Object.fromEntries(
    partsFormatter(normalizeRestaurantTimeZone(timeZone))
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  const hour = Number(parts.hour) % 24;
  return {
    dayKey: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAY_BY_SHORT[parts.weekday] ?? 0,
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

export function dayKeyInRestaurantTimeZone(
  instant: Date,
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): string {
  return utcToZonedParts(instant, normalizeRestaurantTimeZone(timeZone)).date;
}

/** Clé calendaire valide (AAAA-MM-JJ) ? */
export function isDateKey(value: string | null | undefined): value is string {
  if (!value) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
}

/** Ajoute un nombre de jours à une clé AAAA-MM-JJ (arithmétique calendaire, sans fuseau). */
export function addDaysToDateKey(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Jour de semaine d'une clé AAAA-MM-JJ (0 = dimanche). */
export function weekdayOfDateKey(dayKey: string): number {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Instant de début (00:00) de la journée civile dans le fuseau du restaurant. */
export function startOfRestaurantDay(
  dayKey: string,
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): Date {
  return zonedTimeToUtc(dayKey, '00:00', normalizeRestaurantTimeZone(timeZone));
}

/** Bornes [début, fin) d'une journée civile du restaurant. */
export function restaurantDayRange(
  dayKey: string,
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): { gte: Date; lt: Date } {
  const tz = normalizeRestaurantTimeZone(timeZone);
  return {
    gte: startOfRestaurantDay(dayKey, tz),
    lt: startOfRestaurantDay(addDaysToDateKey(dayKey, 1), tz),
  };
}

/** Dates (clés) d'une journée, d'une semaine lundi-dimanche ou d'un mois lundi-dimanche. */
export interface RestaurantPeriodRange {
  period: IndicatorPeriod;
  timeZone: string;
  /** Premier jour inclus (AAAA-MM-JJ, fuseau restaurant). */
  startKey: string;
  /** Dernier jour inclus. */
  endKey: string;
  /** Début inclus. */
  from: Date;
  /** Fin exclue (lendemain du dernier jour). */
  to: Date;
  /** Toutes les journées civiles de la période, dans l'ordre. */
  dayKeys: string[];
}

/**
 * today = journée en cours ; 7d = 7 jours aujourd'hui compris ; 30d = 30 jours aujourd'hui compris.
 * Les bornes sont calculées dans le fuseau du restaurant, avec [from, to).
 */
export function resolveRestaurantPeriod(
  period: IndicatorPeriod,
  now: Date = new Date(),
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): RestaurantPeriodRange {
  const tz = normalizeRestaurantTimeZone(timeZone);
  const endKey = dayKeyInRestaurantTimeZone(now, tz);
  const dayCount = period === 'today' ? 1 : period === '7d' ? 7 : 30;
  const startKey = addDaysToDateKey(endKey, -(dayCount - 1));
  const dayKeys = Array.from({ length: dayCount }, (_, index) => addDaysToDateKey(startKey, index));
  const { gte: from } = restaurantDayRange(startKey, tz);
  const { lt: to } = restaurantDayRange(endKey, tz);
  return { period, timeZone: tz, startKey, endKey, from, to, dayKeys };
}

/** Mois civil AAAA-MM dans le fuseau du restaurant : [from, to). */
export function resolveRestaurantMonth(
  month: string,
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): { month: string; timeZone: string; startKey: string; endKey: string; from: Date; to: Date } {
  const tz = normalizeRestaurantTimeZone(timeZone);
  const [year, monthNumber] = month.split('-').map(Number);
  const startKey = `${month}-01`;
  const nextMonth = new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 7);
  const endKey = addDaysToDateKey(`${nextMonth}-01`, -1);
  return {
    month,
    timeZone: tz,
    startKey,
    endKey,
    from: startOfRestaurantDay(startKey, tz),
    to: startOfRestaurantDay(`${nextMonth}-01`, tz),
  };
}
