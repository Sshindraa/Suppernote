import { Prisma } from '@prisma/client';
import type { VerifiedSubjectEmail } from './subject';

export type GiftCardSubject = {
  phones: string[];
  customers: ReadonlyArray<{ id: string; restaurantId?: string }>;
  emails: VerifiedSubjectEmail[];
};

export function giftCardSubjectFilters({ phones, customers, emails }: GiftCardSubject) {
  // Prisma uses ILIKE for insensitive equality, so escape SQL pattern characters.
  const emailIs = (email: string) => ({
    equals: email.replace(/[\\%_]/g, '\\$&'),
    mode: 'insensitive' as const,
  });
  const phone = { in: phones };
  return {
    sender: {
      OR: [
        ...customers.flatMap(({ id, restaurantId }) =>
          restaurantId ? [{ customerId: id, restaurantId }] : [],
        ),
        { customerId: null, senderPhone: phone },
        ...emails.map(({ restaurantId, email }) => ({
          restaurantId,
          customerId: null,
          senderPhone: null,
          senderEmail: emailIs(email),
        })),
      ],
    },
    recipient: {
      OR: [
        { recipientPhone: phone },
        ...emails.map(({ restaurantId, email }) => ({
          restaurantId,
          recipientPhone: null,
          recipientEmail: emailIs(email),
        })),
      ],
    },
    contribution: {
      OR: emails.map(({ restaurantId, email }) => ({
        giftCard: { restaurantId },
        contributorEmail: emailIs(email),
      })),
    },
  };
}

export async function findSubjectGiftCardCheckouts(
  db: Pick<Prisma.TransactionClient, '$queryRaw' | 'giftCard' | 'giftCardCheckout'>,
  { phones, customers, emails }: GiftCardSubject,
  giftCardIds: string[],
) {
  if (!db.giftCardCheckout) return [];
  // JSONB equality through Prisma uses ILIKE. Keep the venue and compare exact text in SQL.
  const emailMatches = emails.length
    ? await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM gift_card_checkouts
        WHERE ${Prisma.join(
          emails.map(
            ({ restaurantId, email }) => Prisma.sql`(
            restaurant_id = ${restaurantId}
            AND ${email} = ANY (ARRAY[
              lower(payload ->> 'senderEmail'), lower(payload ->> 'recipientEmail'),
              lower(payload ->> 'creatorEmail'), lower(payload ->> 'contributorEmail')
            ])
          )`,
          ),
          ' OR ',
        )}
      `
    : [];
  // tenant-scoping: global — paiements identifiés par des preuves attribuées au sujet vérifié.
  const checkouts = await db.giftCardCheckout.findMany({
    where: {
      OR: [
        ...phones.flatMap((phone) =>
          ['senderPhone', 'recipientPhone'].map((key) => ({
            payload: { path: [key], equals: phone },
          })),
        ),
        ...(emailMatches?.length ? [{ id: { in: emailMatches.map(({ id }) => id) } }] : []),
        ...(giftCardIds.length ? [{ kind: 'PURCHASE', giftCardId: { in: giftCardIds } }] : []),
      ],
    },
    select: {
      id: true,
      restaurantId: true,
      giftCardId: true,
      kind: true,
      status: true,
      amountCents: true,
      currency: true,
      createdAt: true,
      payload: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const linkedIds = checkouts.flatMap(({ giftCardId }) => (giftCardId ? [giftCardId] : []));
  const linkedCards = linkedIds.length
    ? await db.giftCard.findMany({
        where: { id: { in: linkedIds } },
        select: {
          id: true,
          restaurantId: true,
          customerId: true,
          senderPhone: true,
          senderEmail: true,
          recipientPhone: true,
          recipientEmail: true,
        },
      })
    : [];
  const cardsById = new Map(linkedCards.map((card) => [card.id, card]));

  return checkouts.flatMap((checkout) => {
    const { payload, restaurantId, giftCardId, kind } = checkout;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
    const card = giftCardId ? cardsById.get(giftCardId) : undefined;
    if (card && card.restaurantId !== restaurantId) return [];
    const ownsEmail = (value: unknown) =>
      typeof value === 'string' &&
      emails.some(
        (proof) => proof.restaurantId === restaurantId && proof.email === value.toLowerCase(),
      );
    const ownsContact = (phone: unknown, email: unknown) =>
      typeof phone === 'string' && phone ? phones.includes(phone) : ownsEmail(email);

    const ownsCheckoutContact = (
      phone: unknown,
      email: unknown,
      cardPhone: string | null | undefined,
      cardEmail: string | null | undefined,
    ) => {
      if (phone == null && email == null) return ownsContact(cardPhone, cardEmail);
      return ownsContact(phone, email) && (!cardPhone || phones.includes(cardPhone));
    };

    const purchaseCard = kind === 'PURCHASE' ? card : undefined;
    const customerId = purchaseCard?.customerId;
    const ownsLinkedSender = customers.some(
      (profile) => profile.id === customerId && profile.restaurantId === restaurantId,
    );
    const isSender = customerId
      ? ownsLinkedSender
      : ownsCheckoutContact(
          payload.senderPhone,
          payload.senderEmail,
          purchaseCard?.senderPhone,
          purchaseCard?.senderEmail,
        );
    const isRecipient = ownsCheckoutContact(
      payload.recipientPhone,
      payload.recipientEmail,
      purchaseCard?.recipientPhone,
      purchaseCard?.recipientEmail,
    );
    const isContributor = ownsEmail(payload.contributorEmail);
    const isCreator = (!customerId || ownsLinkedSender) && ownsEmail(payload.creatorEmail);
    const keys = [
      ...(isSender ? ['senderName', 'senderEmail', 'senderPhone'] : []),
      ...(isRecipient ? ['recipientName', 'recipientEmail', 'recipientPhone'] : []),
      ...(isCreator ? ['creatorName', 'creatorEmail'] : []),
      ...(isContributor ? ['contributorName', 'contributorEmail'] : []),
    ];
    if (!keys.length) return [];
    const ownsMessage =
      (isSender && kind === 'PURCHASE') || (isContributor && kind === 'CONTRIBUTION');
    return [{ checkout, payload, keys, ownsMessage, isSender, isContributor }];
  });
}
