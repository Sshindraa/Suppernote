import { db } from '../../shared/db/client';
import { normalizeCustomerEmail, upsertCustomerIdentity } from './customer-crm.service';

/**
 * Fill an empty contact address from a booking. Marketing permissions are managed separately.
 */
export async function attachBookingEmail(args: {
  restaurantId: string;
  customerId: string;
  email: string | null | undefined;
  source?: 'RESERVATION';
}): Promise<'OK' | 'EMAIL_REQUIRED' | 'EMAIL_MISMATCH'> {
  const normalized = args.email ? normalizeCustomerEmail(args.email) : null;
  if (!normalized) return 'EMAIL_REQUIRED';

  const customer = await db.customer.findFirst({
    where: { id: args.customerId, restaurantId: args.restaurantId, archivedAt: null },
    select: { emailNormalized: true },
  });
  if (!customer) return 'EMAIL_REQUIRED';
  if (customer.emailNormalized) {
    return customer.emailNormalized === normalized ? 'OK' : 'EMAIL_MISMATCH';
  }

  const emailOwner = await db.customer.findFirst({
    where: {
      restaurantId: args.restaurantId,
      id: { not: args.customerId },
      archivedAt: null,
      emailNormalized: normalized,
    },
    select: { id: true },
  });
  if (emailOwner?.id) return 'EMAIL_MISMATCH';

  const identity = await upsertCustomerIdentity({
    restaurantId: args.restaurantId,
    customerId: args.customerId,
    type: 'EMAIL',
    value: args.email!,
    source: args.source ?? 'BOOKING_CONSENT',
  });
  if (identity.status === 'conflict') return 'EMAIL_MISMATCH';

  const updated = await db.customer.updateMany({
    where: {
      id: args.customerId,
      restaurantId: args.restaurantId,
      archivedAt: null,
      emailNormalized: null,
    },
    data: { emailNormalized: normalized },
  });
  if (updated.count === 1) return 'OK';

  const raced = await db.customer.findFirst({
    where: { id: args.customerId, restaurantId: args.restaurantId },
    select: { emailNormalized: true },
  });
  return raced?.emailNormalized === normalized ? 'OK' : 'EMAIL_MISMATCH';
}
