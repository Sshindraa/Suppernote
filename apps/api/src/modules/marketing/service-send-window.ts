/**
 * Jusqu'à quand une invitation visant un service peut encore partir. Calcul pur, sur le contrat
 * existant : la fenêtre visée de la campagne et les horaires du restaurant. Le texte du message et
 * les dates qu'il cite ne sont jamais interprétés.
 */
import {
  bookingSlotsOf,
  closureOn,
  effectiveOpeningHours,
  normalizeOpeningHours,
} from '@suppernote/shared';
import {
  DEFAULT_ONLINE_MIN_LEAD_TIME_MINUTES,
  isSlotTooSoon,
} from '../../shared/reservations/lead-time';
import {
  DEFAULT_RESTAURANT_TIMEZONE,
  utcToZonedParts,
  zonedTimeToUtc,
} from '../../shared/timezone/restaurant-time';
import { addDays, parisParts } from '../companion/query-data';
import { SERVICE_SPLIT_HOUR } from '../companion/tonight';
import { isPublicConnectPage } from '../connect/connect.types';
import { serviceWindow, type ServiceWindow } from './fill-forecast';
import {
  TARGET_SERVICE_BOOKING_CLOSED,
  TARGET_SERVICE_CLOSED,
  TARGET_SERVICE_ENDED,
  type StoppedServiceCode,
} from './marketing-campaign.service';

export type TargetServiceRestaurant = {
  timezone?: string | null;
  openingHours?: unknown;
  closures?: unknown;
  slug: string | null;
  siteStatus: string;
  publishedAt: Date | null;
  agenticOptIn: boolean;
  exposureSettings: { minLeadTimeMinutes: number; connectPublished: boolean } | null;
};

/**
 * La fenêtre enregistrée est découpée à l'heure de Paris (« midi » avant 16 h, « soir » après). Pour
 * un restaurant d'un autre fuseau, « la fin du midi » est 16 h chez lui, pas à Paris. Une fenêtre qui
 * n'est pas ce découpage est prise telle quelle.
 */
function localWindow(target: ServiceWindow, timeZone: string): ServiceWindow {
  const date = parisParts(target.start).dayKey;
  for (const service of ['midi', 'soir'] as const) {
    const stored = serviceWindow(date, service);
    if (+stored.start !== +target.start || +stored.end !== +target.end) continue;
    const cut = zonedTimeToUtc(date, `${SERVICE_SPLIT_HOUR}:00`, timeZone);
    return service === 'midi'
      ? { start: zonedTimeToUtc(date, '00:00', timeZone), end: cut }
      : { start: cut, end: zonedTimeToUtc(addDays(date, 1), '00:00', timeZone) };
  }
  return target;
}

/** La borne enregistrée est-elle atteinte, à l'heure du restaurant ? */
export function hasServiceEnded(
  target: ServiceWindow,
  timeZone: string | null | undefined,
  now: Date,
): boolean {
  return now >= localWindow(target, timeZone || DEFAULT_RESTAURANT_TIMEZONE).end;
}

export type ServiceSlot = { date: string; time: string; at: Date };

/**
 * Créneaux du service visé tels que le moteur de réservation les produit : mêmes horaires, mêmes
 * fermetures, fuseau du restaurant. La partie après minuit d'une soirée est rangée sous le
 * lendemain ; elle ne compte que si la fenêtre visée a commencé avant ce minuit.
 */
function slotsInWindow(
  window: ServiceWindow,
  restaurant: TargetServiceRestaurant,
  timeZone: string,
): { slots: ServiceSlot[]; open: boolean } {
  const week = normalizeOpeningHours(restaurant.openingHours);
  const slots: ServiceSlot[] = [];
  // Une période d'ouverture touche la fenêtre, qu'elle propose un créneau ou non.
  let open = false;
  const lastDate = utcToZonedParts(new Date(+window.end - 1), timeZone).date;
  for (
    let date = utcToZonedParts(window.start, timeZone).date;
    date <= lastDate;
    date = addDays(date, 1)
  ) {
    const startedBefore = window.start < zonedTimeToUtc(date, '00:00', timeZone);
    for (const period of effectiveOpeningHours(
      restaurant.openingHours,
      date,
      restaurant.closures ?? [],
    )) {
      const overnight =
        period.open === '00:00' &&
        week.some((p) => p.dayIndex === (period.dayIndex + 6) % 7 && p.close === '24:00');
      if (overnight && !startedBefore) continue;
      const from = zonedTimeToUtc(date, period.open, timeZone);
      const to =
        period.close === '24:00'
          ? zonedTimeToUtc(addDays(date, 1), '00:00', timeZone)
          : zonedTimeToUtc(date, period.close, timeZone);
      if (from < window.end && to > window.start) open = true;
      for (const time of bookingSlotsOf(period)) {
        const at = zonedTimeToUtc(date, time, timeZone);
        if (at >= window.start && at < window.end) slots.push({ date, time, at });
      }
    }
  }
  return { slots: slots.sort((a, b) => +a.at - +b.at), open };
}

/**
 * Ce qui décide si une invitation visant ce service peut encore partir. `stop` est gratuit à reposer
 * avant chaque envoi :
 * - fin du service atteinte : `TARGET_SERVICE_ENDED` ;
 * - fermeture exceptionnelle, ou horaires qui n'ouvrent pas ce service : `TARGET_SERVICE_CLOSED` ;
 * - plus aucun créneau réservable à cause de l'heure : `TARGET_SERVICE_BOOKING_CLOSED`. Le délai en
 *   ligne ne compte que si le message porte le lien de réservation ;
 * - même motif si le message porte ce lien et que la page publique ne prend plus de réservation.
 * Des horaires absents ne prouvent rien. La place restante est jugée à part, sur ces mêmes créneaux
 * et ce même délai (`isTargetServiceFull`).
 */
export function targetServiceCheck(
  target: ServiceWindow,
  restaurant: TargetServiceRestaurant,
  hasReservationLink: boolean,
): {
  slots: ServiceSlot[];
  leadMinutes: number;
  stop: (now: Date) => StoppedServiceCode | null;
} {
  const timeZone = restaurant.timezone || DEFAULT_RESTAURANT_TIMEZONE;
  const window = localWindow(target, timeZone);
  const { slots, open } = slotsInWindow(window, restaurant, timeZone);
  const date = utcToZonedParts(window.start, timeZone).date;
  const hoursKnown = normalizeOpeningHours(restaurant.openingHours).length > 0;
  const neverBookable =
    slots.length === 0 && (hoursKnown || closureOn(restaurant.closures, date) != null)
      ? open
        ? TARGET_SERVICE_BOOKING_CLOSED
        : TARGET_SERVICE_CLOSED
      : null;
  // Mêmes conditions que `getPublishedBySlug` pour réserver : sinon le lien reçu ne mène à rien.
  const deadLink =
    hasReservationLink &&
    (!isPublicConnectPage(restaurant) || ['ARCHIVED', 'SUSPENDED'].includes(restaurant.siteStatus));
  const lastSlot = slots.at(-1)?.at;
  const leadMinutes = hasReservationLink
    ? (restaurant.exposureSettings?.minLeadTimeMinutes ?? DEFAULT_ONLINE_MIN_LEAD_TIME_MINUTES)
    : 0;

  return {
    slots,
    leadMinutes,
    stop: (now) => {
      if (now >= window.end) return TARGET_SERVICE_ENDED;
      if (neverBookable) return neverBookable;
      if (deadLink || (lastSlot && isSlotTooSoon(lastSlot, leadMinutes, now))) {
        return TARGET_SERVICE_BOOKING_CLOSED;
      }
      return null;
    },
  };
}
