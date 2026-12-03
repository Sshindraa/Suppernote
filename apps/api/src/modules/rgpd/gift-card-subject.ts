import type { Prisma } from '@prisma/client';

export function giftCardSubjectFilters(phones: string[], customerIds: string[], emails: string[]) {
  // Prisma uses ILIKE for insensitive equality, so escape SQL pattern characters.
  const emailIs = (email: string) => ({
    equals: email.replace(/[\\%_]/g, '\\$&'),
    mode: 'insensitive' as const,
  });
  return {
    sender: {
      OR: [
        { senderPhone: { in: phones } },
        ...(customerIds.length > 0 ? [{ customerId: { in: customerIds } }] : []),
        ...emails.map((email) => ({ senderEmail: emailIs(email) })),
      ],
    },
    recipient: {
      OR: [
        { recipientPhone: { in: phones } },
        ...emails.map((email) => ({ recipientEmail: emailIs(email) })),
      ],
    },
    contribution: { OR: emails.map((email) => ({ contributorEmail: emailIs(email) })) },
  };
}

export async function giftCardCheckoutSubjectFilters(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  phones: string[],
  emails: string[],
): Promise<Prisma.GiftCardCheckoutWhereInput[]> {
  // Prisma translates insensitive equality on JSONB to ILIKE. Use exact text equality to avoid wildcards.
  const emailMatches =
    emails.length > 0
      ? await db.$queryRaw<{ id: string }[]>`
          SELECT id FROM gift_card_checkouts
          WHERE ARRAY[
            lower(payload ->> 'senderEmail'), lower(payload ->> 'recipientEmail'),
            lower(payload ->> 'creatorEmail'), lower(payload ->> 'contributorEmail')
          ] && ${emails}::text[]
        `
      : [];
  return [
    ...phones.flatMap((phone) =>
      ['senderPhone', 'recipientPhone'].map((key) => ({
        payload: { path: [key], equals: phone },
      })),
    ),
    ...(emailMatches?.length ? [{ id: { in: emailMatches.map(({ id }) => id) } }] : []),
  ];
}
