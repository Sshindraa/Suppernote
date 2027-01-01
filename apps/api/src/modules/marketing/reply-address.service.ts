/**
 * Adresse de réponse d'un établissement : demandée une fois, prouvée par un lien à usage unique.
 * L'ancienne reste utilisée tant que la nouvelle n'est pas confirmée. Rien ici ne touche à l'e-mail
 * du gérant, à la facturation ni aux notifications.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { escapeHtml } from '@suppernote/shared';
import { env } from '../../env';
import { db } from '../../shared/db/client';
import { sendEmail } from '../../shared/email';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';
import {
  marketingRecipientAllowlist,
  MARKETING_QUOTA_REACHED,
  MarketingEmailNotSubmitted,
  sendInMarketingSlot,
} from './marketing-campaign.service';
import { marketingSendsOpen } from './marketing-pilot';
import { REPLY_ADDRESS_USAGE_SOURCE, replyAddressProblem } from './reply-address';

const LINK_TTL_MS = 24 * 3_600_000;
const COOLDOWN_MS = 60_000;
const WINDOW_MS = 24 * 3_600_000;
// shortcut: la limite est par établissement, pas par destinataire ; à ajouter si des comptes servent
// à importuner une même boîte.
const LINKS_PER_WINDOW = 5;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export type ReplyAddressState = {
  /** Les annonces par e-mail sont-elles ouvertes pour cet établissement ? */
  open: boolean;
  /** Proposée par défaut : l'adresse du gérant, jamais tenue pour confirmée. */
  suggested: string | null;
  verified: string | null;
  /** `expired` : le lien n'est plus valable ou n'est pas parti, à renvoyer. */
  pending: { email: string; expired: boolean } | null;
};

export async function readReplyAddress(
  restaurantId: string,
  now = new Date(),
): Promise<ReplyAddressState> {
  const [row, restaurant] = await Promise.all([
    db.restaurantReplyAddress.findUnique({ where: { restaurantId } }),
    db.restaurant.findUnique({ where: { id: restaurantId }, select: { managerEmail: true } }),
  ]);
  return {
    open: marketingSendsOpen(restaurantId),
    suggested: normalizeCustomerEmail(restaurant?.managerEmail ?? ''),
    verified: row?.verifiedEmail ?? null,
    pending: row?.pendingEmail
      ? {
          email: row.pendingEmail,
          expired: !row.pendingTokenHash || !row.pendingExpiresAt || row.pendingExpiresAt <= now,
        }
      : null,
  };
}

/** Envoie le lien de confirmation. Les refus sont des codes `REPLY_ADDRESS_*`. */
export async function requestReplyAddress(args: {
  restaurantId: string;
  email: string;
  now?: Date;
  /** Remplacé dans les tests : évite une requête DNS. */
  checkAddress?: typeof replyAddressProblem;
}): Promise<void> {
  const { restaurantId } = args;
  const now = args.now ?? new Date();
  const email = normalizeCustomerEmail(args.email);
  if (!email || (await (args.checkAddress ?? replyAddressProblem)(email))) {
    throw new Error('REPLY_ADDRESS_INVALID');
  }
  // Mêmes restrictions qu'un envoi : ouverture, liste d'essai, quota du jour.
  if (!marketingSendsOpen(restaurantId)) throw new Error('MARKETING_SENDS_DISABLED');
  const allowlist = marketingRecipientAllowlist();
  if (allowlist && !allowlist.has(email)) throw new Error('REPLY_ADDRESS_NOT_ALLOWED');

  const row = await db.restaurantReplyAddress.upsert({
    where: { restaurantId },
    create: { restaurantId },
    update: {},
  });
  // Déjà confirmée : rien à envoyer, et une autre demande en cours n'a plus d'objet.
  if (row.verifiedEmail === email) return cancelReplyAddressRequest(restaurantId);

  if (row.sentAt && now.getTime() - row.sentAt.getTime() < COOLDOWN_MS) {
    throw new Error('REPLY_ADDRESS_TOO_SOON');
  }
  const sameWindow =
    row.windowStartedAt !== null && now.getTime() - row.windowStartedAt.getTime() < WINDOW_MS;
  if (sameWindow && row.sentCount >= LINKS_PER_WINDOW) throw new Error('REPLY_ADDRESS_TOO_MANY');
  const restaurant = await db.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: { name: true },
  });
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const sourceId = randomUUID();
  try {
    const result = await sendInMarketingSlot({ key: sourceId, now }, async () => {
      // Deux demandes simultanées : une seule lit encore le même `sentAt`, donc un seul lien part.
      // Après la place : un refus de quota ne touche pas au lien déjà envoyé.
      const claimed = await db.restaurantReplyAddress.updateMany({
        where: { restaurantId, sentAt: row.sentAt },
        data: {
          pendingEmail: email,
          pendingTokenHash: tokenHash,
          pendingExpiresAt: new Date(now.getTime() + LINK_TTL_MS),
          sentAt: now,
          sentCount: sameWindow ? row.sentCount + 1 : 1,
          windowStartedAt: sameWindow ? row.windowStartedAt : now,
        },
      });
      if (claimed.count !== 1) throw new MarketingEmailNotSubmitted('REPLY_ADDRESS_TOO_SOON');
      return sendEmail({
        to: email,
        ...confirmationMail(restaurant.name, email, confirmationUrl(token)),
        usage: {
          restaurantId,
          sourceType: REPLY_ADDRESS_USAGE_SOURCE,
          sourceId,
          metadata: { messageType: REPLY_ADDRESS_USAGE_SOURCE },
        },
      });
    });
    if (result && result.outcome !== 'success') throw new Error('REPLY_ADDRESS_SEND_FAILED');
  } catch (error) {
    if (error instanceof MarketingEmailNotSubmitted) {
      if (error.message !== MARKETING_QUOTA_REACHED) throw error;
      throw new Error('REPLY_ADDRESS_BUDGET_EXCEEDED');
    }
    // Le lien n'est pas parti : l'écran le dit et propose de le renvoyer.
    await db.restaurantReplyAddress.updateMany({
      where: { restaurantId, pendingTokenHash: tokenHash },
      data: { pendingTokenHash: null, pendingExpiresAt: null },
    });
    throw new Error('REPLY_ADDRESS_SEND_FAILED', { cause: error });
  }
}

/** Abandonne la demande en cours, le lien envoyé ne vaut plus. L'adresse confirmée reste. */
export async function cancelReplyAddressRequest(restaurantId: string): Promise<void> {
  await db.restaurantReplyAddress.updateMany({
    where: { restaurantId },
    data: { pendingEmail: null, pendingTokenHash: null, pendingExpiresAt: null },
  });
}

/** Retrait immédiat : plus d'adresse confirmée ni de lien en cours. Les compteurs restent. */
export async function revokeReplyAddress(restaurantId: string): Promise<void> {
  await db.restaurantReplyAddress.updateMany({
    where: { restaurantId },
    data: {
      verifiedEmail: null,
      verifiedAt: null,
      confirmedTokenHash: null,
      pendingEmail: null,
      pendingTokenHash: null,
      pendingExpiresAt: null,
    },
  });
}

export type ReplyAddressLink =
  | { status: 'PENDING' | 'CONFIRMED'; restaurantName: string; email: string }
  | { status: 'INVALID' };

/** Lecture seule : un robot qui ouvre le lien ne confirme rien. */
export async function readReplyAddressLink(
  token: string,
  now = new Date(),
): Promise<ReplyAddressLink> {
  const tokenHash = hashToken(token);
  const restaurant = { select: { name: true } };
  // tenant-scoping: global — le jeton désigne à lui seul un établissement.
  const pending = await db.restaurantReplyAddress.findUnique({
    where: { pendingTokenHash: tokenHash },
    include: { restaurant },
  });
  if (pending?.pendingEmail && pending.pendingExpiresAt && pending.pendingExpiresAt > now) {
    return {
      status: 'PENDING',
      restaurantName: pending.restaurant.name,
      email: pending.pendingEmail,
    };
  }
  // tenant-scoping: global — même jeton, déjà utilisé.
  const done = await db.restaurantReplyAddress.findUnique({
    where: { confirmedTokenHash: tokenHash },
    include: { restaurant },
  });
  return done?.verifiedEmail
    ? { status: 'CONFIRMED', restaurantName: done.restaurant.name, email: done.verifiedEmail }
    : { status: 'INVALID' };
}

export async function confirmReplyAddress(
  token: string,
  now = new Date(),
): Promise<ReplyAddressLink> {
  const link = await readReplyAddressLink(token, now);
  if (link.status !== 'PENDING') return link;
  const tokenHash = hashToken(token);
  // Le jeton est dans la condition : un lien remplacé, annulé ou déjà utilisé n'écrit rien.
  // tenant-scoping: global — le jeton désigne à lui seul un établissement.
  const claimed = await db.restaurantReplyAddress.updateMany({
    where: { pendingTokenHash: tokenHash, pendingExpiresAt: { gt: now } },
    data: {
      verifiedEmail: link.email,
      verifiedAt: now,
      confirmedTokenHash: tokenHash,
      pendingEmail: null,
      pendingTokenHash: null,
      pendingExpiresAt: null,
    },
  });
  // Double clic : l'autre requête a gagné, la relecture dit ce qui est vrai.
  return claimed.count === 1 ? { ...link, status: 'CONFIRMED' } : readReplyAddressLink(token, now);
}

function confirmationUrl(token: string): string {
  const url = new URL(`${env.API_URL.replace(/\/+$/, '')}/marketing/reply-address/confirm`);
  url.searchParams.set('token', token);
  return url.toString();
}

function confirmationMail(restaurantName: string, email: string, url: string) {
  const name = escapeHtml(restaurantName);
  return {
    subject: `Confirmez l’adresse de réponse de ${restaurantName}`,
    html: `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Confirmez votre adresse</title></head>
<body style="margin:0;padding:24px;background:#ffffff;color:#1c2733;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5">
<p>Bonjour,</p>
<p>Les clients de <strong>${name}</strong> qui répondront à ses annonces écriront à <strong>${escapeHtml(email)}</strong>.</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 22px;background:#1c2733;color:#ffffff;text-decoration:none;border-radius:8px">Confirmer mon adresse</a></p>
<p>Ce lien est valable 24 heures.</p>
<p>Vous n’avez rien demandé ? Ignorez ce message, rien ne changera.</p>
</body></html>`,
  };
}
