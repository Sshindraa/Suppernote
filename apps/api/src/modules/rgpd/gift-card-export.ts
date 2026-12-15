import type { Prisma, PrismaClient } from '@prisma/client';
import { findSubjectGiftCardCheckouts, giftCardSubjectFilters } from './gift-card-subject';
import type { GiftCardSubject } from './gift-card-subject';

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

export async function exportGiftCards(prisma: PrismaClient, subject: GiftCardSubject) {
  const { sender, recipient, contribution } = giftCardSubjectFilters(subject);
  // tenant-scoping: global — export des données du sujet vérifié, tous établissements confondus.
  const [sent, received, contributions] = await Promise.all([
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
    subject.emails.length > 0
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
  ]);
  const checkouts = await findSubjectGiftCardCheckouts(
    prisma,
    subject,
    [...(sent ?? []), ...(received ?? [])].map(({ id }) => id),
  );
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
    giftCardCheckouts: checkouts.flatMap(
      ({ checkout, payload, keys, ownsMessage, isSender, isContributor }) => {
        const own: Record<string, string | boolean> = {};
        for (const key of [
          ...keys,
          ...(ownsMessage ? ['message'] : []),
          ...(isSender && checkout.kind === 'PURCHASE' ? ['occasion'] : []),
        ]) {
          if (typeof payload[key] === 'string') own[key] = payload[key];
        }
        if (
          isContributor &&
          checkout.kind === 'CONTRIBUTION' &&
          typeof payload.isPublicName === 'boolean'
        ) {
          own.isPublicName = payload.isPublicName;
        }
        if (!Object.keys(own).length) return [];
        return [
          {
            id: checkout.id,
            kind: checkout.kind,
            status: checkout.status,
            amountCents: checkout.amountCents,
            currency: checkout.currency,
            createdAt: checkout.createdAt.toISOString(),
            payload: own,
          },
        ];
      },
    ),
  };
}
