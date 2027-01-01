/**
 * Abonné aux nouvelles d'un restaurant : une adresse e-mail suffit.
 *
 * L'abonnement a sa propre fiche, sans numéro. Elle n'est jamais rattachée à un client d'après la
 * seule adresse (une adresse peut être partagée) : les envois dédoublonnent par adresse.
 *
 * À n'appeler qu'une fois l'adresse confirmée par son titulaire, car l'appel lève une opposition
 * antérieure. Aucune route publique ne l'appelle encore.
 */
import { MarketingPermissionStatus } from '@prisma/client';
import { db } from '../../shared/db/client';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';
import { upsertMarketingPermission } from './marketing-permission.service';
import { NEWS_SIGNUP_SOURCE } from './recipient-selection';

export async function subscribeToNews(input: {
  restaurantId: string;
  email: string;
  /** Le texte affiché à la personne, gardé comme preuve. */
  proof: string;
  proofVersion: string;
  occurredAt?: Date;
}): Promise<{ customerId: string }> {
  const { restaurantId } = input;
  const emailNormalized = normalizeCustomerEmail(input.email);
  if (!emailNormalized) throw new Error('INVALID_EMAIL');

  // Deux inscriptions simultanées de la même adresse ne créent qu'une fiche.
  const customer = await db.$transaction(async (tx) => {
    const key = `news-signup:${restaurantId}:${emailNormalized}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const existing = await tx.customer.findFirst({
      where: { restaurantId, emailNormalized, phone: null, archivedAt: null, mergedIntoId: null },
      select: { id: true },
    });
    return (
      existing ??
      (await tx.customer.create({ data: { restaurantId, emailNormalized }, select: { id: true } }))
    );
  });

  await upsertMarketingPermission({
    restaurantId,
    customerId: customer.id,
    channel: 'EMAIL',
    status: MarketingPermissionStatus.OPTED_IN,
    source: NEWS_SIGNUP_SOURCE,
    proof: input.proof,
    proofVersion: input.proofVersion,
    occurredAt: input.occurredAt,
    liftsOpposition: true,
  });
  return { customerId: customer.id };
}
