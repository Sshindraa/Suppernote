import { db } from '../../shared/db/client';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';
import { utcToZonedParts, zonedTimeToUtc } from '../../shared/timezone/restaurant-time';

const DAY = 86400;

export async function bookingPeriod(restaurantId: string, length: number, now: Date) {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  if (!restaurant) return null;
  const { timezone } = restaurant;
  const today = Date.parse(utcToZonedParts(now, timezone).date);
  const days = Array.from({ length }, (_, i) =>
    new Date(today - i * DAY * 1000).toISOString().slice(0, 10),
  );
  const start = zonedTimeToUtc(days[length - 1], '00:00', timezone);
  return { days, start, timezone };
}

export function webBookings(restaurantId: string, start: Date, now: Date, source?: 'connect_page') {
  return db.reservation.findMany({
    where: {
      restaurantId,
      channel: 'WEB',
      ...(source ? { source } : {}),
      isTest: false,
      createdAt: { gte: start, lte: now },
      state: { in: [...COUNTED_RESERVATION_STATES] },
    },
    // Si un ticket est lié à plusieurs réservations, la première reçoit son montant.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      createdAt: true,
      partySize: true,
      qrSupport: true,
      source: true,
      confirmedRevenue: true,
      estimatedRevenue: true,
      reservationCheckMatches: {
        where: {
          restaurantId,
          status: 'MATCHED',
          posCheck: { restaurantId, closedAt: { not: null }, currency: 'EUR' },
        },
        select: { posCheck: { select: { id: true, total: true, refundedAmount: true } } },
      },
    },
  });
}

export const emptyTotals = () => ({
  reservations: 0,
  covers: 0,
  confirmedCents: 0,
  estimatedCents: 0,
  priced: 0,
});

export function countBooking(
  booking: Awaited<ReturnType<typeof webBookings>>[number],
  counted: Set<string>,
  groups: ReturnType<typeof emptyTotals>[],
) {
  let amount: number | null = null;
  if (booking.reservationCheckMatches.length) {
    for (const { posCheck } of booking.reservationCheckMatches) {
      if (counted.has(posCheck.id)) continue;
      counted.add(posCheck.id);
      amount =
        (amount ?? 0) +
        Math.round((Number(posCheck.total) - Number(posCheck.refundedAmount)) * 100);
    }
  } else if (booking.confirmedRevenue != null) {
    amount = Math.round(Number(booking.confirmedRevenue) * 100);
  }
  for (const group of groups) {
    group.reservations++;
    group.covers += booking.partySize;
    if (amount !== null) {
      group.confirmedCents += amount;
      group.priced++;
    } else if (!booking.reservationCheckMatches.length && booking.estimatedRevenue != null) {
      group.estimatedCents += Math.round(Number(booking.estimatedRevenue) * 100);
    }
  }
}
