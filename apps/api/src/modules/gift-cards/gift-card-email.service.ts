/**
 * Gift card email service — envoi des emails liés à l'achat d'une carte cadeau.
 *
 *   - sendSenderReceipt : reçu de paiement à l'expéditeur
 *   - sendRecipientGiftCard : carte cadeau au destinataire (code + lien PDF)
 *   - sendRestaurantSaleNotification : notification de vente au restaurateur
 *
 * Utilise Resend HTTP API via shared/email.
 */
import { giftCardBeneficiaryUrl } from './gift-card-links.util';
import { sendEmail } from '../../shared/email';
import {
  EMAIL_COLORS,
  EMAIL_FONT,
  emailButton,
  emailHero,
  emailKeyValueTable,
  emailLayout,
  emailMutedParagraph,
  emailParagraph,
  emailStatPanel,
  escapeHtml,
} from '../../shared/email/layout';
import { logger } from '../../shared/logger/pino';
import type { NotificationSendResult } from '../../shared/queue/notification-idempotency';
import type { MessagingUsageContext } from '../usage/messaging-usage.service';

/** Corps de texte riche : les valeurs interpolées sont déjà échappées par l'appelant. */
function bodyParagraph(inner: string): string {
  return `<p style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.6;color:${EMAIL_COLORS.INK}">${inner}</p>`;
}

/** Lien secondaire (PDF, solde) : lien texte 14 px, jamais un bouton. */
function secondaryLink(href: string, label: string): string {
  return `<p style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:14px;line-height:1.6"><a href="${escapeHtml(href)}" style="font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.INK};text-decoration:underline">${escapeHtml(label)}</a></p>`;
}

/** Bloc code cadeau : le code reste entier et lisible sur mobile (390 px). */
function giftCardCodeBlock(args: { code: string; reference: string | null }): string {
  const reference = args.reference
    ? `<p style="margin:8px 0 0;font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:${EMAIL_COLORS.MUTED};word-break:break-all">Référence : ${escapeHtml(args.reference)}</p>`
    : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:${EMAIL_COLORS.SOFT};border:1px solid ${EMAIL_COLORS.LINE};border-radius:16px">
    <tr><td align="center" style="padding:22px 20px">
      <p style="margin:0;font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:${EMAIL_COLORS.MUTED}">Votre code cadeau</p>
      <p style="margin:10px 0 0;font-family:${EMAIL_FONT};font-size:26px;font-weight:800;line-height:1.25;letter-spacing:2px;word-break:break-all;color:${EMAIL_COLORS.INK}">${escapeHtml(args.code)}</p>
      ${reference}
    </td></tr>
  </table>`;
}

/** Garde un lien utilisable : pas de href relatif ou exotique dans un e-mail. */
function httpUrlOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return value;
  } catch {
    return null;
  }
}

function dashboardGiftCardsUrl(): string {
  const base = (process.env.DASHBOARD_URL || 'https://suppernote.com').replace(/\/+$/, '');
  return `${base}/dashboard/gift-cards`;
}

/** Montant unique mis en avant en tête de corps ; unit = libellé métier déjà utilisé. */
function amountFigure(amount: number, unit: string): string {
  return emailStatPanel([{ value: `${amount}€`, label: unit }]);
}

type GiftCardEmailData = {
  giftCardId: string;
  restaurantId?: string;
  accountId?: string | null;
  code: string;
  shortCode: string | null;
  amount: number;
  restaurantName: string;
  senderName: string | null;
  senderEmail: string | null;
  recipientName: string | null;
  recipientEmail: string | null;
  message: string | null;
  occasion: string | null;
  pdfUrl: string | null;
};

function giftCardEmailUsage(
  input: { restaurantId?: string; accountId?: string | null },
  sourceType: string,
  sourceId: string,
  messageType: string,
): MessagingUsageContext | undefined {
  if (!input.restaurantId) return undefined;
  return {
    restaurantId: input.restaurantId,
    accountId: input.accountId,
    sourceType,
    sourceId,
    metadata: { messageType },
  };
}

/**
 * Reçu de paiement envoyé à l'expéditeur.
 */
export async function sendSenderReceipt(
  data: GiftCardEmailData,
): Promise<void | NotificationSendResult> {
  if (!data.senderEmail) {
    logger.warn(
      { giftCardId: data.giftCardId },
      '[gift-card-email] sendSenderReceipt: no sender email, skipping',
    );
    return;
  }

  const subject = `Reçu de votre carte cadeau — ${data.restaurantName}`;
  const rows = [
    { label: 'Montant', value: `${data.amount}€` },
    { label: 'Destinataire', value: data.recipientName ?? '' },
    ...(data.occasion ? [{ label: 'Occasion', value: data.occasion }] : []),
  ];
  const body = [
    amountFigure(data.amount, 'carte cadeau'),
    bodyParagraph(`Bonjour ${escapeHtml(data.senderName ?? '')},`),
    bodyParagraph(
      `Nous confirmons l'achat de votre carte cadeau chez <strong>${escapeHtml(data.restaurantName)}</strong>.`,
    ),
    emailKeyValueTable(rows),
    data.message ? bodyParagraph(`<em>Message : « ${escapeHtml(data.message)} »</em>`) : '',
    emailParagraph('Merci pour votre achat.'),
  ].join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Reçu',
      eyebrow: data.restaurantName,
      title: 'Reçu de votre achat',
    }),
    body,
    footer: { type: 'customer', restaurantName: data.restaurantName },
  });

  return sendEmail({
    to: data.senderEmail,
    subject,
    html,
    usage: giftCardEmailUsage(data, 'gift_card_sender_receipt', data.giftCardId, 'gift_card_email'),
  });
}

/**
 * Carte cadeau envoyée au destinataire (code + lien PDF).
 */
export async function sendRecipientGiftCard(
  data: GiftCardEmailData,
): Promise<void | NotificationSendResult> {
  if (!data.recipientEmail) {
    logger.warn(
      { giftCardId: data.giftCardId },
      '[gift-card-email] sendRecipientGiftCard: no recipient email, skipping',
    );
    return;
  }

  const publicCode = data.shortCode ?? data.code;
  const beneficiaryUrl = giftCardBeneficiaryUrl(publicCode);
  const pdfUrl = httpUrlOrNull(data.pdfUrl);
  const subject = `Vous avez reçu une carte cadeau de ${data.amount}€ — ${data.restaurantName}`;
  const body = [
    amountFigure(data.amount, 'carte cadeau'),
    bodyParagraph(`Bonjour ${escapeHtml(data.recipientName ?? '')},`),
    bodyParagraph(
      `${escapeHtml(data.senderName ?? "Quelqu'un")} vous offre une carte cadeau de <strong>${data.amount}€</strong> chez <strong>${escapeHtml(data.restaurantName)}</strong>.`,
    ),
    data.message ? bodyParagraph(`<em>« ${escapeHtml(data.message)} »</em>`) : '',
    giftCardCodeBlock({ code: publicCode, reference: data.shortCode ? data.code : null }),
    emailParagraph(
      'La réservation ne débite pas votre carte. Présentez ce code au restaurant pour régler votre addition.',
    ),
    pdfUrl ? secondaryLink(pdfUrl, 'Télécharger la carte cadeau (PDF)') : '',
    beneficiaryUrl ? emailButton({ label: 'Consulter ma carte', href: beneficiaryUrl }) : '',
  ]
    .filter(Boolean)
    .join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Carte cadeau',
      eyebrow: data.restaurantName,
      title: 'Vous avez reçu une carte cadeau ! 🎁',
    }),
    body,
    footer: { type: 'customer', restaurantName: data.restaurantName },
  });

  return sendEmail({
    to: data.recipientEmail,
    subject,
    html,
    usage: giftCardEmailUsage(
      data,
      'gift_card_recipient_delivery',
      data.giftCardId,
      'gift_card_email',
    ),
  });
}

/**
 * Notification de vente envoyée au restaurateur (email + SMS via le managerPhone).
 */
export async function sendRestaurantSaleNotification(input: {
  restaurantName: string;
  restaurantEmail: string | null;
  restaurantId?: string;
  accountId?: string | null;
  amount: number;
  commissionAmount: number;
  senderName: string | null;
  recipientName: string | null;
  giftCardId: string;
}): Promise<void | NotificationSendResult> {
  if (!input.restaurantEmail) {
    logger.warn(
      { giftCardId: input.giftCardId },
      '[gift-card-email] sendRestaurantSaleNotification: no restaurant email, skipping',
    );
    return;
  }

  const subject = `Nouvelle vente de carte cadeau — ${input.amount}€`;
  const rows = [
    { label: 'Montant vendu', value: `${input.amount}€` },
    { label: 'Commission Suppernote', value: `${input.commissionAmount}€` },
    { label: 'Net restaurateur', value: `${input.amount - input.commissionAmount}€` },
    { label: 'Expéditeur', value: input.senderName ?? '' },
    { label: 'Destinataire', value: input.recipientName ?? '' },
  ];
  const body = [
    bodyParagraph(
      `Une carte cadeau a été vendue sur votre restaurant <strong>${escapeHtml(input.restaurantName)}</strong>.`,
    ),
    emailKeyValueTable(rows),
    emailButton({ label: 'Voir mes cartes cadeaux', href: dashboardGiftCardsUrl() }),
  ].join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Vente',
      eyebrow: input.restaurantName,
      title: 'Nouvelle vente de carte cadeau',
    }),
    body,
    footer: { type: 'account', restaurantName: input.restaurantName },
  });

  return sendEmail({
    to: input.restaurantEmail,
    subject,
    html,
    usage: giftCardEmailUsage(
      input,
      'gift_card_sale_notification',
      input.giftCardId,
      'gift_card_sale_notification',
    ),
  });
}

// ─── P3 — Crowdfunding emails ──────────────────────────────────────

/**
 * Email de confirmation envoyé au contributeur après sa contribution.
 */
export async function sendContributionConfirmation(input: {
  to: string;
  restaurantId?: string;
  accountId?: string | null;
  giftCardId?: string;
  contributorName: string;
  amount: number;
  title: string;
  recipientName: string;
  restaurantName: string;
  code: string;
}): Promise<void | NotificationSendResult> {
  if (!input.to) {
    logger.warn('[gift-card-email] sendContributionConfirmation: no email, skipping');
    return;
  }

  const subject = `Confirmation de votre contribution — ${input.title}`;
  const body = [
    bodyParagraph(`Bonjour ${escapeHtml(input.contributorName)},`),
    bodyParagraph(
      `Nous confirmons votre contribution de <strong>${input.amount}€</strong> à la cagnotte « <strong>${escapeHtml(input.title)}</strong> » pour ${escapeHtml(input.recipientName)} chez ${escapeHtml(input.restaurantName)}.`,
    ),
    emailParagraph(
      `Le créateur de la cagnotte décidera quand la clôturer. À ce moment, le montant total collecté sera transformé en carte cadeau utilisable par ${escapeHtml(input.recipientName)}.`,
    ),
  ].join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Contribution',
      eyebrow: input.restaurantName,
      title: 'Merci pour votre contribution ! 🎁',
    }),
    body,
    footer: { type: 'customer', restaurantName: input.restaurantName },
  });

  return sendEmail({
    to: input.to,
    subject,
    html,
    usage: input.giftCardId
      ? giftCardEmailUsage(
          input,
          'gift_card_crowdfunding_contribution',
          input.giftCardId,
          'gift_card_crowdfunding_contribution',
        )
      : undefined,
  });
}

/**
 * Email envoyé au créateur à chaque nouvelle contribution.
 */
export async function sendCrowdfundingContributionNotification(input: {
  to: string;
  restaurantId?: string;
  accountId?: string | null;
  giftCardId?: string;
  creatorName: string;
  contributorName: string;
  amount: number;
  title: string;
  recipientName: string;
  restaurantName: string;
  code: string;
}): Promise<void | NotificationSendResult> {
  if (!input.to) {
    logger.warn('[gift-card-email] sendCrowdfundingContributionNotification: no email, skipping');
    return;
  }

  const subject = `Nouvelle contribution — ${input.title} (+${input.amount}€)`;
  const body = [
    bodyParagraph(`Bonjour ${escapeHtml(input.creatorName)},`),
    bodyParagraph(
      `<strong>${escapeHtml(input.contributorName)}</strong> vient de contribuer <strong>${input.amount}€</strong> à votre cagnotte « <strong>${escapeHtml(input.title)}</strong> » pour ${escapeHtml(input.recipientName)}.`,
    ),
    emailParagraph(
      'Vous pouvez clôturer la cagnotte à tout moment depuis votre dashboard Suppernote.',
    ),
  ].join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Contribution',
      eyebrow: input.restaurantName,
      title: 'Nouvelle contribution à votre cagnotte ! 🎉',
    }),
    body,
    footer: { type: 'customer', restaurantName: input.restaurantName },
  });

  return sendEmail({
    to: input.to,
    subject,
    html,
    usage: input.giftCardId
      ? giftCardEmailUsage(
          input,
          'gift_card_crowdfunding_notification',
          input.giftCardId,
          'gift_card_crowdfunding_notification',
        )
      : undefined,
  });
}

/**
 * Email envoyé au destinataire quand la cagnotte est clôturée.
 * Contient le code final de la carte cadeau + le lien PDF.
 */
export async function sendCrowdfundingClosed(input: {
  to: string;
  restaurantId?: string;
  accountId?: string | null;
  giftCardId?: string;
  recipientName: string;
  title: string;
  totalCollected: number;
  commissionAmount: number;
  finalAmount: number;
  code: string;
  shortCode: string | null;
  restaurantName: string;
  pdfUrl: string;
}): Promise<void | NotificationSendResult> {
  if (!input.to) {
    logger.warn('[gift-card-email] sendCrowdfundingClosed: no email, skipping');
    return;
  }

  const publicCode = input.shortCode ?? input.code;
  const beneficiaryUrl = giftCardBeneficiaryUrl(publicCode);
  const pdfUrl = httpUrlOrNull(input.pdfUrl);
  const subject = `Votre cagnotte est prête — ${input.finalAmount}€ chez ${input.restaurantName}`;
  const rows = [
    { label: 'Total collecté', value: `${input.totalCollected}€` },
    { label: 'Commission Suppernote', value: `${input.commissionAmount}€` },
    { label: 'Montant de votre carte cadeau', value: `${input.finalAmount}€` },
  ];
  const body = [
    amountFigure(input.finalAmount, 'carte cadeau'),
    bodyParagraph(`Bonjour ${escapeHtml(input.recipientName)},`),
    bodyParagraph(`La cagnotte « <strong>${escapeHtml(input.title)}</strong> » a été clôturée.`),
    emailKeyValueTable(rows),
    giftCardCodeBlock({ code: publicCode, reference: input.shortCode ? input.code : null }),
    emailParagraph(
      'La réservation ne débite pas votre carte. Présentez ce code au restaurant pour régler votre addition.',
    ),
    pdfUrl ? secondaryLink(pdfUrl, 'Télécharger la carte cadeau (PDF)') : '',
    beneficiaryUrl ? emailButton({ label: 'Consulter ma carte', href: beneficiaryUrl }) : '',
  ]
    .filter(Boolean)
    .join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Cagnotte',
      eyebrow: input.restaurantName,
      title: 'Votre cagnotte est prête ! 🎁',
    }),
    body,
    footer: { type: 'customer', restaurantName: input.restaurantName },
  });

  return sendEmail({
    to: input.to,
    subject,
    html,
    usage: input.giftCardId
      ? giftCardEmailUsage(
          input,
          'gift_card_crowdfunding_closed',
          input.giftCardId,
          'gift_card_email',
        )
      : undefined,
  });
}

// ─── P2 — Rappel expiration + remboursement ────────────────────────

type ExpirationReminderData = {
  giftCardId: string;
  restaurantId?: string;
  accountId?: string | null;
  code: string;
  shortCode: string | null;
  amount: number;
  remainingAmount: number;
  restaurantName: string;
  recipientName: string | null;
  recipientEmail: string;
  expiresAt: Date;
};

/**
 * Rappel d'expiration envoyé au destinataire avant l'expiration de la carte.
 */
export async function sendExpirationReminder(
  data: ExpirationReminderData,
): Promise<void | NotificationSendResult> {
  if (!data.recipientEmail) {
    logger.warn(
      { giftCardId: data.giftCardId },
      '[gift-card-email] sendExpirationReminder: no recipient email, skipping',
    );
    return;
  }

  const expiryDate = data.expiresAt.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const publicCode = data.shortCode ?? data.code;
  const pdfUrl = httpUrlOrNull(`${process.env.API_URL ?? ''}/public/gift-cards/${publicCode}/pdf`);
  const beneficiaryUrl = giftCardBeneficiaryUrl(publicCode);
  const subject = `Votre carte cadeau ${data.restaurantName} expire bientôt`;
  const rows = [
    { label: 'Solde restant', value: `${data.remainingAmount}€` },
    { label: 'Code', value: publicCode },
    { label: 'Expire le', value: expiryDate },
  ];
  const body = [
    amountFigure(data.remainingAmount, 'solde restant'),
    bodyParagraph(`Bonjour${data.recipientName ? ` ${escapeHtml(data.recipientName)}` : ''},`),
    bodyParagraph(
      `Nous vous rappelons que votre carte cadeau chez <strong>${escapeHtml(data.restaurantName)}</strong> expire le <strong>${escapeHtml(expiryDate)}</strong>.`,
    ),
    emailKeyValueTable(rows),
    emailParagraph(
      'Utilisez votre code lors de votre prochaine réservation pour profiter de votre carte cadeau.',
    ),
    pdfUrl ? secondaryLink(pdfUrl, 'Télécharger la carte') : '',
    beneficiaryUrl ? emailButton({ label: 'Consulter ma carte', href: beneficiaryUrl }) : '',
    emailMutedParagraph(
      "Si vous ne pouvez pas utiliser votre carte cadeau avant l'expiration, contactez directement le restaurant.",
    ),
  ]
    .filter(Boolean)
    .join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Carte cadeau',
      eyebrow: data.restaurantName,
      title: 'Votre carte cadeau expire bientôt',
    }),
    body,
    footer: { type: 'customer', restaurantName: data.restaurantName },
  });

  try {
    const result = await sendEmail({
      to: data.recipientEmail,
      subject,
      html,
      usage: giftCardEmailUsage(
        data,
        'gift_card_expiration_reminder',
        data.giftCardId,
        'gift_card_expiration_reminder',
      ),
    });
    logger.info(
      { giftCardId: data.giftCardId, recipientEmail: data.recipientEmail },
      '[gift-card-email] Expiration reminder sent',
    );
    return result;
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err), giftCardId: data.giftCardId },
      '[gift-card-email] Failed to send expiration reminder',
    );
    throw err;
  }
}

type RefundEmailData = {
  giftCardId: string;
  restaurantId?: string;
  accountId?: string | null;
  shortCode: string | null;
  code: string;
  refundAmount: number;
  restaurantName: string;
  senderName: string | null;
  senderEmail: string | null;
  restaurantEmail: string;
};

/**
 * Notification de remboursement envoyée à l'expéditeur.
 */
export async function sendRefundNotificationSender(
  data: RefundEmailData,
  strict = false,
): Promise<void | NotificationSendResult> {
  if (!data.senderEmail) {
    logger.warn(
      { giftCardId: data.giftCardId },
      '[gift-card-email] sendRefundNotificationSender: no sender email, skipping',
    );
    return;
  }

  const publicCode = data.shortCode ?? data.code;
  const subject = `Remboursement carte cadeau ${data.restaurantName}`;
  const rows = [
    { label: 'Carte', value: publicCode },
    { label: 'Montant remboursé', value: `${data.refundAmount}€` },
  ];
  const body = [
    amountFigure(data.refundAmount, 'remboursement'),
    bodyParagraph(`Bonjour${data.senderName ? ` ${escapeHtml(data.senderName)}` : ''},`),
    bodyParagraph(
      `Nous vous confirmons le remboursement de votre carte cadeau chez <strong>${escapeHtml(data.restaurantName)}</strong>.`,
    ),
    emailKeyValueTable(rows),
    emailParagraph(
      "Le remboursement sera effectué sur votre moyen de paiement d'origine sous 5 à 10 jours ouvrés.",
    ),
  ].join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Remboursement',
      eyebrow: data.restaurantName,
      title: 'Remboursement de votre carte cadeau',
    }),
    body,
    footer: { type: 'customer', restaurantName: data.restaurantName },
  });

  try {
    const result = await sendEmail({
      to: data.senderEmail,
      subject,
      html,
      usage: giftCardEmailUsage(
        data,
        'gift_card_refund_sender',
        data.giftCardId,
        'gift_card_refund',
      ),
    });
    logger.info(
      { giftCardId: data.giftCardId },
      '[gift-card-email] Refund notification sent to sender',
    );
    return result;
  } catch (err) {
    if (strict) throw err;
    logger.error(
      { err: err instanceof Error ? err.message : String(err), giftCardId: data.giftCardId },
      '[gift-card-email] Failed to send refund notification to sender',
    );
  }
}

/**
 * Notification de remboursement envoyée au restaurateur.
 */
export async function sendRefundNotificationRestaurant(
  data: RefundEmailData,
  strict = false,
): Promise<void | NotificationSendResult> {
  if (!data.restaurantEmail) {
    logger.warn(
      { giftCardId: data.giftCardId },
      '[gift-card-email] sendRefundNotificationRestaurant: no restaurant email, skipping',
    );
    return;
  }

  const publicCode = data.shortCode ?? data.code;
  const subject = `Carte cadeau annulée — ${data.restaurantName}`;
  const rows = [
    { label: 'Carte', value: publicCode },
    { label: 'Montant remboursé', value: `${data.refundAmount}€` },
  ];
  const body = [
    amountFigure(data.refundAmount, 'remboursement'),
    bodyParagraph('Bonjour,'),
    bodyParagraph(
      `Une carte cadeau chez <strong>${escapeHtml(data.restaurantName)}</strong> a été annulée et remboursée.`,
    ),
    emailKeyValueTable(rows),
    emailParagraph(
      "Le remboursement a été traité via Stripe et sera effectué sur le moyen de paiement d'origine du client.",
    ),
    emailButton({ label: 'Voir mes cartes cadeaux', href: dashboardGiftCardsUrl() }),
  ].join('');
  const html = emailLayout({
    title: subject,
    hero: emailHero({
      badge: 'Carte annulée',
      eyebrow: data.restaurantName,
      title: 'Carte cadeau annulée',
    }),
    body,
    footer: { type: 'account', restaurantName: data.restaurantName },
  });

  try {
    const result = await sendEmail({
      to: data.restaurantEmail,
      subject,
      html,
      usage: giftCardEmailUsage(
        data,
        'gift_card_refund_restaurant',
        data.giftCardId,
        'gift_card_refund',
      ),
    });
    logger.info(
      { giftCardId: data.giftCardId },
      '[gift-card-email] Refund notification sent to restaurant',
    );
    return result;
  } catch (err) {
    if (strict) throw err;
    logger.error(
      { err: err instanceof Error ? err.message : String(err), giftCardId: data.giftCardId },
      '[gift-card-email] Failed to send refund notification to restaurant',
    );
  }
}
