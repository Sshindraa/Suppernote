/** L'adresse de réponse d'une annonce : les clients y écrivent quand ils font « Répondre ». */
import { resolveMx } from 'node:dns/promises';
import { db } from '../../shared/db/client';
import { isReservedEmail } from '../../shared/messaging/fictional-recipient';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';

export const isFictitiousEmail = (email: string): boolean =>
  isReservedEmail(email) || /\.localhost$/i.test(email.trim());

export const isRealRecipient = (email: string | null | undefined): boolean =>
  Boolean(email) && !isFictitiousEmail(email!);

/** Aucun envoi à un client réel tant que l'adresse de réponse n'est pas confirmée. */
export const REPLY_ADDRESS_UNVERIFIED = 'REPLY_ADDRESS_UNVERIFIED';

/**
 * Pourquoi aucune réponse ne peut arriver à cette adresse, ou `null`. `null` ne prouve pas que la
 * boîte existe ni qu'elle est relevée : seul un e-mail confirmé par son destinataire le prouverait.
 * Une panne du DNS ne bloque pas un envoi.
 */
export async function replyAddressProblem(
  address: string | null | undefined,
  lookup: typeof resolveMx = resolveMx,
): Promise<'INVALID' | 'FICTITIOUS' | 'NO_MAIL_SERVER' | null> {
  const email = normalizeCustomerEmail(address ?? '');
  if (!email) return 'INVALID';
  if (isFictitiousEmail(email)) return 'FICTITIOUS';
  try {
    const records = await lookup(email.slice(email.lastIndexOf('@') + 1));
    // « MX nul » (RFC 7505) : le domaine annonce qu'il ne reçoit aucun courrier.
    const refusesMail = records.length === 1 && ['', '.'].includes(records[0]!.exchange);
    return refusesMail ? 'NO_MAIL_SERVER' : null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOTFOUND' ? 'NO_MAIL_SERVER' : null;
  }
}

/** Compté dans le budget marketing du jour, comme un test envoyé au gérant. */
export const REPLY_ADDRESS_USAGE_SOURCE = 'reply_address_verification';

/** L'adresse confirmée de cet établissement, et de lui seul ; `null` tant qu'aucune ne l'est. */
export async function verifiedReplyAddress(
  restaurantId: string,
  client: Pick<typeof db, 'restaurantReplyAddress'> = db,
): Promise<string | null> {
  const row = await client.restaurantReplyAddress.findUnique({ where: { restaurantId } });
  return row?.verifiedEmail ?? null;
}

/** Refuse un envoi à au moins un client réel tant qu'aucune adresse n'est confirmée. */
export async function assertReplyAddressReady(campaign: {
  id: string;
  restaurantId: string;
}): Promise<void> {
  if (await verifiedReplyAddress(campaign.restaurantId)) return;
  const audience = await db.campaignAudienceMember.findMany({
    where: { campaignId: campaign.id },
    select: { customer: { select: { emailNormalized: true } } },
  });
  if (audience.some(({ customer }) => isRealRecipient(customer?.emailNormalized))) {
    throw new Error(REPLY_ADDRESS_UNVERIFIED);
  }
}
