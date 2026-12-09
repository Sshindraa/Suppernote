import { db } from '../../../shared/db/client';
import { findCustomerForPhone } from '../../customers/customer.service';
import {
  normalizeCustomerEmail,
  normalizeCustomerPhone,
} from '../../customers/customer-crm.service';
import { loadCustomerVisitStats } from '../../customers/customer-lifecycle';

export class NoShowBookingBlockedError extends Error {
  readonly code = 'CALL_RESTAURANT_REQUIRED';
  constructor() {
    super('Veuillez appeler le restaurant pour effectuer votre réservation.');
    this.name = 'NoShowBookingBlockedError';
  }
}

export class NoShowHistoryUnavailableError extends Error {
  constructor() {
    super('Impossible de vérifier la réservation. Veuillez réessayer ou appeler le restaurant.');
    this.name = 'NoShowHistoryUnavailableError';
  }
}

/** Resolve only active profiles within this restaurant, using the same normalized CRM identities. */
export async function inspectNoShowCustomer(input: {
  restaurantId: string;
  phone: string;
  email?: string | null;
}): Promise<{ customerId: string | null; noShows: number; matchedByPhone: boolean }> {
  const phone = await findCustomerForPhone(
    input.restaurantId,
    input.phone,
    normalizeCustomerPhone(input.phone),
  );
  let customerId = phone?.id ?? null;
  const matchedByPhone = Boolean(phone);
  const email = input.email ? normalizeCustomerEmail(input.email) : null;
  if (!customerId && email) {
    const identity = await db.customerIdentity.findUnique({
      where: {
        restaurantId_type_normalizedValue: {
          restaurantId: input.restaurantId,
          type: 'EMAIL',
          normalizedValue: email,
        },
      },
      include: {
        customer: {
          select: { id: true, restaurantId: true, archivedAt: true, mergedIntoId: true },
        },
      },
    });
    const customer = identity?.customer;
    if (
      customer &&
      customer.restaurantId === input.restaurantId &&
      !customer.archivedAt &&
      !customer.mergedIntoId
    ) {
      customerId = customer.id;
    }
    if (!customerId) {
      const matches = await db.customer.findMany({
        where: {
          restaurantId: input.restaurantId,
          emailNormalized: email,
          archivedAt: null,
          mergedIntoId: null,
        },
        select: { id: true },
        take: 2,
      });
      if (matches.length === 1) customerId = matches[0].id;
    }
  }
  if (!customerId) return { customerId: null, noShows: 0, matchedByPhone };
  const stats = await loadCustomerVisitStats(input.restaurantId, [customerId]);
  return { customerId, noShows: stats.get(customerId)?.noShows365d ?? 0, matchedByPhone };
}
