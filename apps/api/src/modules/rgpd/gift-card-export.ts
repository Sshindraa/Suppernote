import type { Prisma, PrismaClient } from '@prisma/client';
import { giftCardCheckoutSubjectFilters, giftCardSubjectFilters } from './gift-card-subject';

const cardDetails = {
  id: true,
  restaurantId: true,
  restaurant: { select: { name: true } },
  amount: true,
  remainingAmount: true,
  currency: true,
  status: true,
  purchasedAt: true,
  expiresAt: true,
  occasion: true,
  message: true,
} satisfies Prisma.GiftCardSelect;

function exportCardDetails(card: Prisma.GiftCardGetPayload<{ select: typeof cardDetails }>) {
  return {
    id: card.id,
    restaurantId: card.restaurantId,
    restaurantName: card.restaurant.name,
    amount: card.amount.toNumber(),
    remainingAmount: card.remainingAmount.toNumber(),
    currency: card.currency,
    status: card.status,
    purchasedAt: card.purchasedAt.toISOString(),
    expiresAt: card.expiresAt?.toISOString() ?? null,
    occasion: card.occasion,
    message: card.message,
  };
}

function exportCheckoutPayload(
  checkout: { kind: string; payload: Prisma.JsonValue },
  phones: string[],
  emails: string[],
): Record<string, string | boolean> {
  const { payload } = checkout;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};

  const ownsPhone = (key: string) => {
    const value = payload[key];
    return typeof value === 'string' && phones.includes(value);
  };
  const ownsEmail = (key: string) => {
    const value = payload[key];
    return typeof value === 'string' && emails.includes(value.toLowerCase());
  };
  const isSender = ownsPhone('senderPhone') || ownsEmail('senderEmail');
  const isRecipient = ownsPhone('recipientPhone') || ownsEmail('recipientEmail');
  const isContributor = ownsEmail('contributorEmail');
  const keys = [
    ...(isSender ? ['senderName', 'senderEmail', 'senderPhone'] : []),
    ...(isRecipient ? ['recipientName', 'recipientEmail', 'recipientPhone'] : []),
    ...(ownsEmail('creatorEmail') ? ['creatorName', 'creatorEmail'] : []),
    ...(isContributor ? ['contributorName', 'contributorEmail'] : []),
    // The message is supplied by the purchaser or contributor.
    ...(isSender && checkout.kind === 'PURCHASE' ? ['occasion', 'message'] : []),
    ...(isContributor && checkout.kind === 'CONTRIBUTION' ? ['message'] : []),
  ];
  const own: Record<string, string | boolean> = {};
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string') own[key] = value;
  }
  if (
    isContributor &&
    checkout.kind === 'CONTRIBUTION' &&
    typeof payload.isPublicName === 'boolean'
  ) {
    own.isPublicName = payload.isPublicName;
  }
  return own;
}

export async function exportGiftCards(
  prisma: PrismaClient,
  phones: string[],
  customerIds: string[],
  emails: string[],
) {
  const { sender, recipient, contribution } = giftCardSubjectFilters(phones, customerIds, emails);
  // tenant-scoping: global — export des données du sujet vérifié, tous établissements confondus.
  const [sent, received, contributions, checkouts] = await Promise.all([
    prisma.giftCard?.findMany({
      where: sender,
      select: { ...cardDetails, senderName: true, senderEmail: true, senderPhone: true },
      orderBy: { purchasedAt: 'desc' },
    }),
    prisma.giftCard?.findMany({
      where: recipient,
      select: { ...cardDetails, recipientName: true, recipientEmail: true, recipientPhone: true },
      orderBy: { purchasedAt: 'desc' },
    }),
    emails.length > 0
      ? prisma.giftCardContribution?.findMany({
          where: contribution,
          select: {
            id: true,
            giftCardId: true,
            amount: true,
            contributedAt: true,
            message: true,
            contributorName: true,
            isPublicName: true,
          },
          orderBy: { contributedAt: 'desc' },
        })
      : [],
    prisma.giftCardCheckout
      ? // tenant-scoping: global — checkouts dont le payload contient les coordonnées du sujet vérifié.
        prisma.giftCardCheckout.findMany({
          where: { OR: await giftCardCheckoutSubjectFilters(prisma, phones, emails) },
          select: {
            id: true,
            kind: true,
            status: true,
            amountCents: true,
            currency: true,
            createdAt: true,
            payload: true,
          },
          orderBy: { createdAt: 'desc' },
        })
      : [],
  ]);
  return {
    giftCardsSent: (sent ?? []).map((card) => ({
      ...exportCardDetails(card),
      senderName: card.senderName,
      senderEmail: card.senderEmail,
      senderPhone: card.senderPhone,
    })),
    giftCardsReceived: (received ?? []).map((card) => ({
      ...exportCardDetails(card),
      recipientName: card.recipientName,
      recipientEmail: card.recipientEmail,
      recipientPhone: card.recipientPhone,
    })),
    giftCardContributions: (contributions ?? []).map((row) => ({
      id: row.id,
      giftCardId: row.giftCardId,
      amount: row.amount.toNumber(),
      contributedAt: row.contributedAt.toISOString(),
      message: row.message,
      contributorName: row.contributorName,
      isPublicName: row.isPublicName,
    })),
    giftCardCheckouts: (checkouts ?? []).flatMap((row) => {
      const payload = exportCheckoutPayload(row, phones, emails);
      if (!Object.keys(payload).length) return [];
      return [
        {
          id: row.id,
          kind: row.kind,
          status: row.status,
          amountCents: row.amountCents,
          currency: row.currency,
          createdAt: row.createdAt.toISOString(),
          payload,
        },
      ];
    }),
  };
}
