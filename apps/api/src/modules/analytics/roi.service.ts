import { db } from '../../shared/db/client';
import { DEFAULT_AVERAGE_TICKET, PLAN_PRICE_MAP } from '@suppernote/config';
import { estimateOnlineCommissions } from './commission-estimate';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';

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
  const [year, month] = period.split('-').map(Number);
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0, 23, 59, 59, 999);

  const [restaurant, reservations] = await Promise.all([
    db.restaurant.findUnique({ where: { id: restaurantId } }),
    db.reservation.findMany({
      where: {
        restaurantId,
        state: { in: [...COUNTED_RESERVATION_STATES] },
        createdAt: { gte: start, lte: end },
      },
    }),
  ]);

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

  const totalCouverts = reservations.reduce((s, r) => s + r.partySize, 0);

  // estimatedRevenue from DB if available, else fallback to partySize * DEFAULT_AVERAGE_TICKET
  const estimatedRevenue = reservations.reduce((s, r) => {
    const rev = Number(r.estimatedRevenue ?? 0);
    return s + (rev > 0 ? rev : r.partySize * DEFAULT_AVERAGE_TICKET);
  }, 0);

  const theforkSavings = estimateOnlineCommissions(reservations);
  const monthlyCost = PLAN_PRICES[restaurant.plan] ?? 199;

  return {
    period,
    totalReservations: reservations.length,
    totalCouverts,
    estimatedRevenue: Math.round(estimatedRevenue),
    theforkSavings,
    sokarMonthlyCost: monthlyCost,
    roiMultiplier: monthlyCost > 0 ? Math.round((theforkSavings / monthlyCost) * 10) / 10 : 0,
  };
}
