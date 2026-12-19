import type { Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import { loadCustomerVisitStats, vipReactivationWindow } from '../customers/customer-lifecycle';

type VipReader = Pick<Prisma.TransactionClient, 'customer' | 'reservation'>;

// The last visit defines the absence. A new Monday, a new campaign or a
// provider retry must never reset it. Read in the migration transaction too.
export async function selectVipReactivation(
  {
    restaurantId,
    now,
    ids,
    currentCampaignId,
    selectedAt,
  }: {
    restaurantId: string;
    now: Date;
    ids?: string[];
    currentCampaignId?: string;
    selectedAt?: Date;
  },
  reader: VipReader = db,
) {
  const counts = { recent: 0, dormant: 0, older: 0, never: 0 };
  const customers: { id: string }[] = [];
  let alreadyContacted = 0;
  if (ids?.length === 0) return { counts, customers, alreadyContacted };
  const vips = await reader.customer.findMany({
    where: {
      restaurantId,
      isVip: true,
      archivedAt: null,
      mergedIntoId: null,
      ...(ids && { id: { in: ids } }),
    },
    select: {
      id: true,
      emailNormalized: true,
      marketingPermissions: {
        where: { restaurantId, channel: 'EMAIL', status: 'OPTED_IN' },
        select: { id: true },
      },
      marketingSuppressions: {
        where: {
          restaurantId,
          OR: [{ channel: null }, { channel: 'EMAIL' }],
          AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
        },
        select: { id: true },
      },
      campaignMessages: {
        where: {
          channel: 'EMAIL',
          ...(currentCampaignId && { campaignId: { not: currentCampaignId } }),
          campaign: {
            restaurantId,
            objective: { in: ['LEGACY_REACTIVATION', 'AUTOMATION_DORMANT'] },
          },
          OR: [
            { acceptedAt: { not: null } },
            { sentAt: { not: null } },
            {
              status: { in: ['SENDING', 'ACCEPTED', 'SENT', 'DELIVERED', 'BOUNCED', 'COMPLAINED'] },
            },
            {
              status: 'PENDING',
              campaign: { status: { in: ['READY', 'SCHEDULED', 'SENDING', 'PAUSED'] } },
            },
            { errorCode: { in: ['PROVIDER_RESULT_UNKNOWN', 'STALE_CLAIM_MANUAL_REVIEW'] } },
          ],
        },
        select: { createdAt: true, acceptedAt: true, sentAt: true },
      },
    },
  });
  const visits = await loadCustomerVisitStats(
    restaurantId,
    vips.map((v) => v.id),
    now,
    reader,
  );
  const { minDate, maxDate } = vipReactivationWindow(now);
  for (const vip of vips) {
    const visit = visits.get(vip.id)?.visitDates.at(-1);
    if (!visit) counts.never++;
    else if (visit > maxDate) counts.recent++;
    else if (visit < minDate) counts.older++;
    else {
      counts.dormant++;
      if (vip.campaignMessages.some((m) => (m.sentAt ?? m.acceptedAt ?? m.createdAt) >= visit)) {
        alreadyContacted++;
        continue;
      }
      if (selectedAt && visit > selectedAt) continue;
      if (
        vip.emailNormalized &&
        vip.marketingPermissions.length &&
        !vip.marketingSuppressions.length
      ) {
        customers.push({ id: vip.id });
      }
    }
  }
  return { counts, customers, alreadyContacted };
}
