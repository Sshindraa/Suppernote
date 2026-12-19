import { redisCache } from '../../shared/redis/client';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import { bookingPeriod, countBooking, emptyTotals, webBookings } from './web-booking-metrics';

const DAY = 86400;
const visitKey = (id: string, token: string) => `connect:visit:${id}:${token}`;
const dailyKey = (id: string, date: string) => `connect:views:${id}:${date}`;
const bookingKey = (id: string, bookingId: string) => `connect:attribution:${id}:${bookingId}`;

// Un rendu public peut émettre plusieurs fois le même événement. Inscription et compteur atomiques.
export async function registerPageView(id: string, token: string, timezone?: string) {
  const day = utcToZonedParts(new Date(), timezone).date;
  await redisCache.eval(
    `if redis.call("SET", KEYS[1], ARGV[1], "EX", ARGV[2], "NX") then
       redis.call("INCR", KEYS[2])
       redis.call("EXPIRE", KEYS[2], ARGV[3])
     end`,
    2,
    visitKey(id, token),
    dailyKey(id, day),
    day,
    DAY,
    32 * DAY,
  );
}

// Seules les visites du même restaurant, de moins de 24 h, peuvent lui être attribuées.
export async function attributePageBooking(id: string, token: string, bookingId: string) {
  const day = await redisCache.get(visitKey(id, token));
  if (!day) return false;
  await redisCache.set(bookingKey(id, bookingId), day + ':' + token, 'EX', 32 * DAY);
  return true;
}

export async function connectPageStats(restaurantId: string, length: number, now = new Date()) {
  const period = await bookingPeriod(restaurantId, length, now);
  if (!period) return null;
  const { days, start, timezone } = period;
  const bookings = await webBookings(restaurantId, start, now, 'connect_page');
  const metrics = await redisCache
    .mget(
      ...days.map((day) => dailyKey(restaurantId, day)),
      ...bookings.map((row) => bookingKey(restaurantId, row.id)),
    )
    .catch(() => null);

  const daily = days.map((date, i) => ({
    date,
    visits: metrics ? Number(metrics[i]) : null,
    ...emptyTotals(),
  }));
  const totals = emptyTotals();
  const counted = new Set<string>();
  const converted = new Set<string>();
  let complete = Boolean(metrics);
  for (const [i, booking] of bookings.entries()) {
    const date = utcToZonedParts(booking.createdAt, timezone).date;
    const day = daily.find((row) => row.date === date);
    countBooking(booking, counted, day ? [totals, day] : [totals]);
    // Recalculer avec les réservations encore valides exclut annulations et garanties en attente.
    const visit = metrics?.[days.length + i];
    if (!visit) complete = false;
    else if (days.includes(visit.slice(0, 10))) converted.add(visit);
  }
  const visits = metrics ? daily.reduce((sum, row) => sum + (row.visits ?? 0), 0) : null;
  return {
    ...totals,
    visits,
    converted: complete && visits !== null && converted.size <= visits ? converted.size : null,
    daily,
  };
}
