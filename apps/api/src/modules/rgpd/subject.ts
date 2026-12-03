import type { PrismaClient } from '@prisma/client';
import {
  customerPhoneLookupValues,
  normalizeCustomerPhone,
} from '../customers/customer-crm.service';
import { ConsentService } from './consent.service';
import { withMergedCustomers } from './merged-customers';

export async function resolveRgpdSubject(prisma: PrismaClient, subject: string) {
  const phones = customerPhoneLookupValues(subject);
  const normalizedPhone = normalizeCustomerPhone(subject);
  const phone = phones.length === 1 ? phones[0] : { in: phones };
  const found = prisma.customer
    ? ((await prisma.customer.findMany({
        where: normalizedPhone
          ? {
              OR: [
                { phone },
                { identities: { some: { type: 'PHONE', normalizedValue: normalizedPhone } } },
              ],
            }
          : { phone },
        select: { id: true, restaurantId: true, phone: true },
      })) ?? [])
    : [];
  const customers = prisma.customer ? await withMergedCustomers(prisma.customer, found) : [];
  return {
    phones,
    hash: ConsentService.hashSubject(subject),
    hashes: phones.map((value) => ConsentService.hashSubject(value)),
    customerIds: customers.map(({ id }) => id),
  };
}

export function rgpdSubjectEmails(profiles: ReadonlyArray<{ emailNormalized: string | null }>) {
  return [
    ...new Set(
      profiles.flatMap(({ emailNormalized }) =>
        emailNormalized ? [emailNormalized.toLowerCase()] : [],
      ),
    ),
  ];
}
