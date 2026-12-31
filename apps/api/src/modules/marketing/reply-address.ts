/** L'adresse de réponse d'une annonce : les clients y écrivent quand ils font « Répondre ». */
import { resolveMx } from 'node:dns/promises';
import { isReservedEmail } from '../../shared/messaging/fictional-recipient';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';

export const isFictitiousEmail = (email: string): boolean =>
  isReservedEmail(email) || /\.localhost$/i.test(email.trim());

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
