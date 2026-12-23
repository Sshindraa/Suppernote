import { db } from '../../shared/db/client';
import { DEFAULT_AVERAGE_TICKET, PLAN_PRICE_MAP } from '@suppernote/config';
import { estimateOnlineCommissions } from './commission-estimate';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';
import {
  normalizeRestaurantTimeZone,
  resolveRestaurantMonth,
} from '../../shared/timezone/restaurant-day';

export interface RoiReport {
  period: string;
  totalReservations: number;
  totalCouverts: number;
  estimatedRevenue: number;
  theforkSavings: number;
  sokarMonthlyCost: number;
  roiMultiplier: number;
}

const PLAN_PRICES: Record<string, number> = PLAN_PRICE_MAP;

export async function computeRoi(restaurantId: string, period: string): Promise<RoiReport> {
  const restaurant = await db.restaurant.findUnique({ where: { id: restaurantId } });
  const timeZone = normalizeRestaurantTimeZone(
    (restaurant as { timezone?: string | null } | null)?.timezone,
  );
  const month = resolveRestaurantMonth(period, timeZone);

  const reservations = await db.reservation.findMany({
    where: {
      restaurantId,
      isTest: false,
      state: { in: [...COUNTED_RESERVATION_STATES] },
      createdAt: { gte: month.from, lt: month.to },
    },
  });

  if (!restaurant) {
    return {
      period,
      totalReservations: 0,
      totalCouverts: 0,
      estimatedRevenue: 0,
      theforkSavings: 0,
      sokarMonthlyCost: PLAN_PRICES['STARTER'] ?? 199,
      roiMultiplier: 0,
    };
  }

  const realReservations = reservations.filter(
    (reservation) => (reservation as { isTest?: boolean }).isTest !== true,
  );
  const totalCouverts = realReservations.reduce((s, r) => s + r.partySize, 0);

  // estimatedRevenue from DB if available, else fallback to partySize * DEFAULT_AVERAGE_TICKET
  const estimatedRevenue = realReservations.reduce((s, r) => {
    const rev = Number(r.estimatedRevenue ?? 0);
    return s + (rev > 0 ? rev : r.partySize * DEFAULT_AVERAGE_TICKET);
  }, 0);

  const theforkSavings = estimateOnlineCommissions(realReservations);
  const monthlyCost = PLAN_PRICES[restaurant.plan] ?? 199;

  return {
    period,
    totalReservations: realReservations.length,
    totalCouverts,
    estimatedRevenue: Math.round(estimatedRevenue),
    theforkSavings,
    sokarMonthlyCost: monthlyCost,
    roiMultiplier: monthlyCost > 0 ? Math.round((theforkSavings / monthlyCost) * 10) / 10 : 0,
  };
}
