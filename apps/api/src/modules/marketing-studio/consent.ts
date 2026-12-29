/**
 * Ce qui écarte au départ quel que soit le jour : accord retiré ou absent, exclusion, désinscription.
 * Le worker le vérifie message par message ; la prévision doit le compter aussi.
 */
import type { MarketingChannel } from '@prisma/client';
import { db } from '../../shared/db/client';
import { loadOptedOutCustomerIds } from '../marketing/marketing-opt-out.service';
import {
  loadLegacyMarketingOptIns,
  resolveMarketingPermission,
} from '../marketing/marketing-permission.service';

export async function loadConsentRefusals(
  restaurantId: string,
  channel: MarketingChannel,
  customerIds: string[],
  now: Date,
): Promise<Map<string, string>> {
  const [customers, permissions, suppressions] = await Promise.all([
    db.customer.findMany({
      where: { restaurantId, id: { in: customerIds } },
      select: { id: true, phone: true, emailNormalized: true },
    }),
    db.marketingPermission.findMany({
      where: { restaurantId, channel, customerId: { in: customerIds } },
      select: { customerId: true, status: true },
    }),
    db.marketingSuppression.findMany({
      where: {
        restaurantId,
        customerId: { in: customerIds },
        OR: [{ channel: null }, { channel }],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
      },
      select: { customerId: true },
    }),
  ]);
  const [register, legacy] = await Promise.all([
    loadOptedOutCustomerIds({ restaurantId, channel, customers }),
    channel === 'SMS' ? loadLegacyMarketingOptIns({ restaurantId, customers }) : new Set<string>(),
  ]);
  const status = new Map(permissions.map((p) => [p.customerId, p.status]));
  const suppressed = new Set(suppressions.map((s) => s.customerId));
  const refused = new Map<string, string>();
  for (const { id } of customers) {
    if (register.optedOut.has(id)) refused.set(id, 'désinscrit');
    else if (suppressed.has(id)) refused.set(id, 'exclu des envois');
    else {
      const permission = resolveMarketingPermission({
        channel,
        channelStatus: status.get(id),
        legacyMarketingOptIn: legacy.has(id),
      });
      if (!permission.allowed) {
        refused.set(id, permission.reason === 'OPTED_OUT' ? 'désinscrit' : 'sans accord');
      }
    }
  }
  return refused;
}
