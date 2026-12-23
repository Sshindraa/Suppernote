/**
 * Appels reçus par l'assistant téléphonique Léa, pour l'outil call_stats du Companion : intention,
 * résultat, hors horaires d'ouverture et durée moyenne. Ne lit que la date, l'intention, le résultat
 * et la durée : jamais le numéro de l'appelant ni la transcription.
 */
import { normalizeOpeningHours } from '@suppernote/shared';
import { db } from '../../shared/db/client';
import { DEFAULT_RESTAURANT_TIMEZONE } from '../../shared/timezone/restaurant-time';
import { resolveRestaurantPeriod } from '../../shared/timezone/restaurant-day';
import { normalizeTimeZone } from './call-period';

export type CallStatsPeriod = 'today' | '7d' | '30d';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clockFormatters = new Map<string, Intl.DateTimeFormat>();

function clockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = clockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    clockFormatters.set(timeZone, formatter);
  }
  return formatter;
}

// Accepte « 24:00 » : la fermeture après minuit est déjà découpée par normalizeOpeningHours.
const toMinutes = (hhmm: string) => {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
};

/** Vrai si l'instant tombe dans une période d'ouverture, à l'heure du restaurant. */
export function isWithinOpeningHours(
  date: Date,
  openingHours: unknown,
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): boolean {
  const parts = clockFormatter(normalizeTimeZone(timeZone)).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  const weekday = WEEKDAYS.indexOf(part('weekday'));
  const minutes = Number(part('hour')) * 60 + Number(part('minute'));
  return normalizeOpeningHours(openingHours).some(
    (period) =>
      period.dayIndex === weekday &&
      toMinutes(period.open) <= minutes &&
      minutes < toMinutes(period.close),
  );
}

export async function computeCallStats(
  restaurantId: string,
  period: CallStatsPeriod,
  now: Date = new Date(),
) {
  const restaurant = await db.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: { openingHours: true, timezone: true },
  });
  const timeZone = normalizeTimeZone(restaurant.timezone);
  const range = resolveRestaurantPeriod(period, now, timeZone);
  const calls = await db.call.findMany({
    where: { restaurantId, createdAt: { gte: range.from, lt: range.to } },
    select: { createdAt: true, intent: true, outcome: true, durationSec: true },
  });

  const byIntent = { RESERVATION: 0, HOURS: 0, MENU: 0, CANCEL: 0, OTHER: 0, unknown: 0 };
  const byOutcome = {
    RESERVED: 0,
    INFO: 0,
    MESSAGE: 0,
    NO_ACTION: 0,
    HANDOFF: 0,
    ERROR: 0,
    unfinished: 0,
  };
  for (const call of calls) {
    if (call.intent) byIntent[call.intent] += 1;
    else byIntent.unknown += 1;
    if (call.outcome) byOutcome[call.outcome] += 1;
    else byOutcome.unfinished += 1;
  }

  const durations = calls.flatMap((call) => (call.durationSec == null ? [] : [call.durationSec]));
  const hasHours = normalizeOpeningHours(restaurant.openingHours).length > 0;

  return {
    period,
    total: calls.length,
    byIntent,
    byOutcome,
    afterHours: hasHours
      ? calls.filter(
          (call) =>
            !isWithinOpeningHours(
              call.createdAt,
              restaurant.openingHours,
              normalizeTimeZone(restaurant.timezone),
            ),
        ).length
      : null,
    avgDurationSec:
      durations.length > 0
        ? Math.round(durations.reduce((sum, seconds) => sum + seconds, 0) / durations.length)
        : null,
  };
}
