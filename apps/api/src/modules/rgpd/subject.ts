import type { Prisma, PrismaClient } from '@prisma/client';
import { customerPhoneLookupValues } from '../customers/customer-crm.service';
import { ConsentService } from './consent.service';
import { withMergedCustomers } from './merged-customers';

export async function resolveRgpdSubject(prisma: Pick<PrismaClient, 'customer'>, subject: string) {
  const phones = customerPhoneLookupValues(subject);
  // Un ancien alias, même vérifié à l’époque, ne prouve plus l’appartenance de la fiche.
  const found = prisma.customer
    ? ((await prisma.customer.findMany({
        where: { phone: { in: phones } },
        select: { id: true, restaurantId: true, phone: true },
      })) ?? [])
    : [];
  const customers = prisma.customer ? await withMergedCustomers(prisma.customer, found) : [];
  return {
    phones,
    hash: ConsentService.hashSubject(subject),
    hashes: phones.map((value) => ConsentService.hashSubject(value)),
    customerIds: customers.map(({ id }) => id),
    customers,
  };
}

/** Le numéro historique doit encore concorder avec la fiche liée dans le même restaurant. */
export function rgpdReservationWhere({
  phones,
  customers,
}: Awaited<ReturnType<typeof resolveRgpdSubject>>): Prisma.ReservationWhereInput {
  const phone = { in: phones };
  return {
    customerPhone: phone,
    OR: [
      { customerId: null },
      ...customers.flatMap(({ id, restaurantId }) =>
        restaurantId ? [{ restaurantId, customerId: id, customer: { is: { phone } } }] : [],
      ),
    ],
  };
}

export type VerifiedSubjectEmail = { restaurantId: string; email: string };

export function rgpdVerifiedSubjectEmails(
  profiles: ReadonlyArray<{
    restaurantId: string;
    emailNormalized: string | null;
    identities?: ReadonlyArray<{
      restaurantId: string;
      type: string;
      normalizedValue: string;
      verifiedAt: Date | null;
    }>;
  }>,
): VerifiedSubjectEmail[] {
  const emails: VerifiedSubjectEmail[] = [];
  for (const profile of profiles) {
    const email = profile.emailNormalized?.toLowerCase();
    // Une réservation ou une saisie peut compléter le contact sans vérifier sa propriété.
    if (
      email &&
      profile.identities?.some(
        (identity) =>
          identity.type === 'EMAIL' &&
          identity.verifiedAt &&
          identity.restaurantId === profile.restaurantId &&
          identity.normalizedValue.toLowerCase() === email,
      )
    ) {
      emails.push({ restaurantId: profile.restaurantId, email });
    }
  }
  return emails;
}
