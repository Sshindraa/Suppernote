import { randomUUID } from 'node:crypto';
import { isQrSupport, type QrSupport } from '@suppernote/shared';
import { redisCache } from '../../shared/redis/client';
import { bookingPeriod, webBookings, countBooking, emptyTotals } from './web-booking-metrics';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';

const DAY = 86400;
const visitKey = (restaurantId: string, token: string) => `widget:visit:${restaurantId}:${token}`;
const dailyKey = (restaurantId: string, day: string) => `widget:stats:${restaurantId}:${day}`;

// Un jeton par ouverture du formulaire. Aucune identité ni coordonnée, aucun cookie.
export async function openWidgetVisit(restaurantId: string, timezone?: string) {
  const day = utcToZonedParts(new Date(), timezone).date;
  const key = dailyKey(restaurantId, day);
  const token = randomUUID();
  const result = await redisCache
    .multi()
    .incr(key)
    .expire(key, 32 * DAY)
    .set(visitKey(restaurantId, token), day, 'EX', DAY)
    .exec();
  return result && result.every(([error]) => !error) ? token : null;
}

// Une seule conversion par visite, attribuée au jour d'ouverture même après minuit.
export async function convertWidgetVisit(restaurantId: string, token: string) {
  const day = await redisCache.getdel(visitKey(restaurantId, token));
  if (!day) return;
  const key = dailyKey(restaurantId, day) + ':converted';
  await redisCache
    .multi()
    .incr(key)
    .expire(key, 32 * DAY)
    .exec();
}

async function traffic(restaurantId: string, days: string[]) {
  const keys = days.flatMap((day) => {
    const key = dailyKey(restaurantId, day);
    return [key, key + ':converted'];
  });
  const counters = await redisCache.mget(...keys);
  let visits = 0;
  let converted = 0;
  for (let i = 0; i < counters.length; i += 2) {
    visits += Number(counters[i]);
    converted += Number(counters[i + 1]);
  }
  return { visits, converted };
}

export async function widgetStats(restaurantId: string, length: number, now = new Date()) {
  const period = await bookingPeriod(restaurantId, length, now);
  if (!period) return null;
  const { days, start } = period;
  const [metrics, bookings] = await Promise.all([
    traffic(restaurantId, days).catch(() => null),
    webBookings(restaurantId, start, now),
  ]);

  const sources = { website: 0, qr: 0, other: 0 };
  const counted = new Set<string>();
  const overall = emptyTotals();
  const qrBySupport: Partial<Record<QrSupport | 'general', ReturnType<typeof emptyTotals>>> = {};
  for (const booking of bookings) {
    const groups = [overall];
    if (booking.source === 'qr_code') {
      sources.qr++;
      const support = isQrSupport(booking.qrSupport) ? booking.qrSupport : 'general';
      groups.push((qrBySupport[support] ??= emptyTotals()));
    } else if (booking.source === 'restaurant_website') sources.website++;
    else sources.other++;

    countBooking(booking, counted, groups);
  }
  return { traffic: metrics, sources, ...overall, qrBySupport };
}
