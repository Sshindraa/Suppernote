/**
 * « Mes données » d'un abonné aux nouvelles, prouvé par son adresse e-mail. Seules les fiches sans
 * numéro sont lues ou effacées : une fiche de réservation à la même adresse reste protégée par la
 * vérification du téléphone, car l'adresse peut être partagée.
 */
import type { PrismaClient } from '@prisma/client';
import { withdrawMarketingPermission } from '../marketing/marketing-permission.service';

export const SUBSCRIBER_WITHDRAWAL_SOURCE = 'RGPD_WITHDRAWAL';

function subscriberFiles(prisma: PrismaClient, email: string) {
  // tenant-scoping: global — le sujet vérifié, dans tous ses restaurants.
  return prisma.customer.findMany({
    where: { emailNormalized: email, phone: null },
    select: {
      id: true,
      restaurantId: true,
      createdAt: true,
      restaurant: { select: { name: true } },
      marketingPermissions: {
        select: { channel: true, status: true, consentedAt: true, withdrawnAt: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function viewSubscriptions(prisma: PrismaClient, email: string) {
  return (await subscriberFiles(prisma, email)).map((file) => ({
    restaurant: file.restaurant.name,
    since: file.createdAt,
    subscribed: file.marketingPermissions.some((permission) => permission.status === 'OPTED_IN'),
  }));
}

export async function exportSubscriptions(prisma: PrismaClient, email: string) {
  const files = await subscriberFiles(prisma, email);
  const customerId = { in: files.map((file) => file.id) };
  const [events, messages] = await Promise.all([
    // tenant-scoping: global — preuves des seules fiches du sujet vérifié.
    prisma.marketingPermissionEvent.findMany({
      where: { customerId },
      select: {
        customerId: true,
        occurredAt: true,
        status: true,
        source: true,
        proofText: true,
      },
      orderBy: { occurredAt: 'asc' },
    }),
    // tenant-scoping: global — messages des seules fiches du sujet vérifié.
    prisma.campaignMessage.findMany({
      where: { customerId },
      select: {
        customerId: true,
        status: true,
        sentAt: true,
        createdAt: true,
        campaign: { select: { subject: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return {
    email,
    exportedAt: new Date().toISOString(),
    subscriptions: files.map((file) => ({
      restaurant: file.restaurant.name,
      since: file.createdAt,
      permissions: file.marketingPermissions,
      history: events
        .filter((event) => event.customerId === file.id)
        .map(({ customerId: _, ...event }) => event),
      messages: messages
        .filter((message) => message.customerId === file.id)
        .map((message) => ({
          subject: message.campaign.subject,
          status: message.status,
          date: message.sentAt ?? message.createdAt,
        })),
    })),
  };
}

/** Arrête les envois : l'opposition vaut ensuite pour l'adresse dans chaque restaurant concerné. */
export async function unsubscribeEverywhere(prisma: PrismaClient, email: string): Promise<number> {
  const files = await subscriberFiles(prisma, email);
  for (const file of files) {
    await withdrawMarketingPermission({
      restaurantId: file.restaurantId,
      customerId: file.id,
      channel: 'EMAIL',
      source: SUBSCRIBER_WITHDRAWAL_SOURCE,
    });
  }
  return files.length;
}

/**
 * Efface les inscriptions : l'opposition d'abord (son empreinte survit, sans adresse lisible), puis
 * les fiches, dont tout le reste dépend.
 */
export async function eraseSubscriptions(prisma: PrismaClient, email: string): Promise<number> {
  await unsubscribeEverywhere(prisma, email);
  // tenant-scoping: global — seules les fiches sans numéro du sujet vérifié.
  const erased = await prisma.customer.deleteMany({
    where: { emailNormalized: email, phone: null },
  });
  // tenant-scoping: global — demandes et liens en attente pour cette adresse.
  await prisma.identityVerificationOtp.deleteMany({
    where: { destination: email, intent: { in: ['news_signup', 'subscriber_data'] } },
  });
  return erased.count;
}
