import type { Prisma, PrismaClient } from '@prisma/client';
import { isClosedByClosure } from '@suppernote/shared';
import {
  DEFAULT_RESTAURANT_TIMEZONE,
  utcToZonedParts,
} from '../floor-plan/availability-capacity-aware.service';

/** Réponse donnée à l'équipe quand le refus vient d'une fermeture, pas d'un créneau complet. */
export const RESTAURANT_CLOSED_REPLY = {
  error: 'Le restaurant est fermé à cette date (fermeture exceptionnelle).',
  code: 'RESTAURANT_CLOSED',
} as const;

/**
 * Vrai si l'instant tombe sur une fermeture exceptionnelle (date locale du restaurant, partie après
 * minuit d'un service comprise). Garde d'écriture commune à tous les canaux : création, hold,
 * modification. Elle ne rejoue pas la grille d'horaires et ne se contourne pas par un forçage.
 */
export async function isClosedByRestaurantClosure(
  db: PrismaClient | Prisma.TransactionClient,
  restaurantId: string,
  startsAt: Date,
): Promise<boolean> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { openingHours: true, closures: true, timezone: true },
  });
  if (!restaurant) return false;
  const local = utcToZonedParts(startsAt, restaurant.timezone ?? DEFAULT_RESTAURANT_TIMEZONE);
  return isClosedByClosure(restaurant.openingHours, restaurant.closures, local.date, local.time);
}
