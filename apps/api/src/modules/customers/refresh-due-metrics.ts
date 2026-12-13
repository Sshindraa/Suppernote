import type { PrismaClient } from '@prisma/client';
import { rebuildCustomerMetricSnapshot } from './customer-crm.service';

// Les fenêtres sont glissantes (24 h), indépendantes des changements d'heure locaux.
// Le repas est déjà un instant UTC calculé dans le fuseau du restaurant.
export async function refreshDueMetrics(db: PrismaClient, now = new Date()) {
  const yesterday = new Date(now.getTime() - 86_400_000);
  // tenant-scoping: global — rattrapage BullMQ, chaque recalcul est borné au restaurant de la fiche.
  const due = await db.customer.findMany({
    where: {
      archivedAt: null,
      mergedIntoId: null,
      OR: [
        { metricSnapshot: { nextReservationAt: { lt: now } } },
        { metricSnapshot: null, reservations: { some: { isTest: false } } },
        {
          metricSnapshot: {
            calculatedAt: { lt: yesterday },
            OR: [
              { honored365d: { gt: 0 } },
              { noShow365d: { gt: 0 } },
              { cancelled365d: { gt: 0 } },
              { nextReservationAt: { not: null } },
            ],
          },
        },
      ],
    },
    orderBy: [{ metricSnapshot: { calculatedAt: 'asc' } }, { id: 'asc' }],
    select: { id: true, restaurantId: true },
    take: 250,
  });
  let failures = 0;
  for (const { id: customerId, restaurantId } of due) {
    try {
      await rebuildCustomerMetricSnapshot({ restaurantId, customerId, now }, db);
    } catch {
      failures++;
    }
  }
  if (failures) throw new Error(`CRM metrics refresh failed for ${failures} profiles`);
  return due.length;
}
