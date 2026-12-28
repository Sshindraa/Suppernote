import type { PrismaClient } from '@prisma/client';
import { addDaysToDateKey, dayKeyInRestaurantTimeZone } from '../../shared/timezone/restaurant-day';
import { parseServiceBookWithdrawnIds } from './service-book-memory.capture';
import { SERVICE_BOOK_RETENTION_DAYS } from './service-book-memory.constants';

export type ServiceBookPurgeResult = {
  restaurants: {
    restaurantId: string;
    reason: 'WITHDRAWN' | 'EXPIRED';
    /** Relevés effacés, ou à effacer en simulation. */
    concerned: number;
    kept: number;
  }[];
  failed: { restaurantId: string; error: string }[];
};

/**
 * Efface tous les relevés d'un établissement retiré, et ceux des autres passé 126 jours après la date
 * de leur service, au jour local de l'établissement. Rejouable. Ne touche à aucune autre table.
 * `dryRun` compte sans rien effacer. Un établissement en échec n'arrête pas les autres.
 *
 * Les retraits se lisent hors de la base : une sauvegarde restaurée ramène les lignes, pas l'oubli du
 * retrait. Une liste absente ou illisible n'efface rien.
 */
export async function purgeServiceBookSnapshots(args: {
  prisma: Pick<PrismaClient, 'restaurant' | 'serviceBookSnapshot'>;
  now: Date;
  withdrawnRestaurantIdsRaw: string | undefined;
  dryRun?: boolean;
}): Promise<ServiceBookPurgeResult> {
  const withdrawn = parseServiceBookWithdrawnIds(args.withdrawnRestaurantIdsRaw);
  if (!withdrawn) throw new Error('SERVICE_BOOK_WITHDRAWN_LIST_UNUSABLE');
  // tenant-scoping: global — un établissement sorti des listes garde des relevés à faire expirer.
  const restaurants = await args.prisma.restaurant.findMany({
    where: { serviceBookSnapshots: { some: {} } },
    select: { id: true, timezone: true },
    orderBy: { id: 'asc' },
  });
  const result: ServiceBookPurgeResult = { restaurants: [], failed: [] };
  for (const { id: restaurantId, timezone } of restaurants) {
    try {
      const isWithdrawn = withdrawn.includes(restaurantId);
      // Retrait : aucun filtre de date. Sinon, seulement les services plus vieux que la conservation.
      const expired = isWithdrawn
        ? {}
        : {
            operatingDate: {
              lt: addDaysToDateKey(
                dayKeyInRestaurantTimeZone(args.now, timezone),
                -SERVICE_BOOK_RETENTION_DAYS,
              ),
            },
          };
      const concerned = args.dryRun
        ? await args.prisma.serviceBookSnapshot.count({ where: { restaurantId, ...expired } })
        : (
            await args.prisma.serviceBookSnapshot.deleteMany({
              where: { restaurantId, ...expired },
            })
          ).count;
      if (concerned === 0) continue;
      const rows = await args.prisma.serviceBookSnapshot.count({ where: { restaurantId } });
      result.restaurants.push({
        restaurantId,
        reason: isWithdrawn ? 'WITHDRAWN' : 'EXPIRED',
        concerned,
        kept: args.dryRun ? rows - concerned : rows,
      });
    } catch (error) {
      result.failed.push({
        restaurantId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}
