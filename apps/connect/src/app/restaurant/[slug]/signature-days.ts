import type { PublicRestaurantDto } from '@/lib/api-client';
import { DEFAULT_RESTAURANT_TIMEZONE } from '@/lib/restaurant-day';

type Closures = PublicRestaurantDto['closures'];
type Hours = PublicRestaurantDto['openingHours'];
export const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export function addDays(date: string, count: number) {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() + count);
  return day.toISOString().slice(0, 10);
}

export function dateLabel(date: string, options: Intl.DateTimeFormatOptions) {
  return new Date(date).toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' });
}

export function weekday(date: string) {
  return days[(new Date(date).getUTCDay() + 6) % 7];
}

export function isClosed(date: string, closures: Closures) {
  return !!closures?.some((c) => date >= c.startDate && date <= c.endDate);
}

export function nextServiceDate(date: string, hours: Hours, closures?: Closures) {
  for (let offset = 1; offset <= 89; offset++) {
    const next = addDays(date, offset);
    if (isClosed(next, closures)) continue;
    if (!hours.length || hours.some((h) => h.day === weekday(next))) return next;
  }
}

export function openingStatus(
  today: string,
  hours: Hours,
  timezone?: string,
  now = new Date(),
  closures?: Closures,
) {
  if (isClosed(today, closures))
    return { open: false, text: 'Fermeture exceptionnelle aujourd’hui' };
  if (!hours.length) return;
  const clock = (timeZone = DEFAULT_RESTAURANT_TIMEZONE) =>
    now.toLocaleTimeString('fr-FR', { timeZone, hour: '2-digit', minute: '2-digit' });
  let time: string;
  try {
    time = clock(timezone);
  } catch {
    time = clock();
  }
  const yesterday = weekday(addDays(today, -1));
  const periods = hours
    .filter((h) => h.day === weekday(today))
    .sort((a, b) => a.open.localeCompare(b.open));
  const current =
    hours.find((h) => h.day === yesterday && h.close < h.open && time < h.close) ??
    periods.find((h) => h.open <= time && (h.close < h.open || time < h.close));
  if (current) return { open: true, text: 'Ouvert jusqu’à ' + current.close.replace(':', 'h') };
  const later = periods.find((h) => h.open > time);
  const next = later ? today : nextServiceDate(today, hours, closures);
  const start =
    later?.open ??
    hours
      .filter((h) => h.day === weekday(next ?? today))
      .map((h) => h.open)
      .sort()[0];
  if (!start || !next) return;
  const when = later
    ? ''
    : next === addDays(today, 1)
      ? 'demain '
      : next > addDays(today, 6)
        ? 'le ' + dateLabel(next, { day: 'numeric', month: 'long' }) + ' '
        : dateLabel(next, { weekday: 'long' }) + ' ';
  return { open: false, text: 'Fermé · Ouvre ' + when + 'à ' + start.replace(':', 'h') };
}
