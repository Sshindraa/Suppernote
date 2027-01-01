import { db } from '../../shared/db/client';
import { normalizeCustomerEmail, upsertCustomerIdentity } from './customer-crm.service';

class BookingEmailConflict extends Error {}

/** Complète une adresse absente sans transférer d'accord marketing. */
export async function attachBookingEmail(args: {
  restaurantId: string;
  customerId: string;
  email: string | null | undefined;
  source?: 'RESERVATION';
}): Promise<'OK' | 'EMAIL_REQUIRED' | 'EMAIL_MISMATCH'> {
  const { restaurantId, customerId, email } = args;
  const normalized = email ? normalizeCustomerEmail(email) : null;
  if (!normalized || !email) return 'EMAIL_REQUIRED';

  try {
    return await db.$transaction(async (tx) => {
      const current = await tx.customer.findFirst({
        where: { id: customerId, restaurantId, archivedAt: null },
        select: { emailNormalized: true },
      });
      if (!current) return 'EMAIL_REQUIRED';
      if (current.emailNormalized) {
        return current.emailNormalized === normalized ? 'OK' : 'EMAIL_MISMATCH';
      }

      const emailOwner = await tx.customer.findFirst({
        where: {
          restaurantId,
          id: { not: customerId },
          archivedAt: null,
          emailNormalized: normalized,
          // La fiche d'un abonné n'empêche pas un client d'enregistrer son adresse.
          phone: { not: null },
        },
        select: { id: true },
      });
      if (emailOwner?.id) return 'EMAIL_MISMATCH';

      // Le premier UPDATE verrouille la fiche. Une réservation arrivée après ne crée aucun alias.
      const claimed = await tx.customer.updateMany({
        where: { id: customerId, restaurantId, archivedAt: null, emailNormalized: null },
        data: { emailNormalized: normalized },
      });
      if (!claimed.count) {
        const updated = await tx.customer.findFirst({
          where: { id: customerId, restaurantId, archivedAt: null },
          select: { emailNormalized: true },
        });
        return updated?.emailNormalized === normalized ? 'OK' : 'EMAIL_MISMATCH';
      }

      const identity = await upsertCustomerIdentity(
        {
          restaurantId,
          customerId,
          type: 'EMAIL',
          value: email,
          source: args.source ?? 'BOOKING_CONSENT',
        },
        tx,
      );
      if (identity.status === 'conflict') throw new BookingEmailConflict();
      return 'OK';
    });
  } catch (error) {
    if (error instanceof BookingEmailConflict) return 'EMAIL_MISMATCH';
    throw error;
  }
}
