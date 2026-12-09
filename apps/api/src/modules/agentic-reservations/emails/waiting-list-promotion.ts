import { fitToOneSegment } from '../../../shared/messaging/confirmation-text';
import {
  EMAIL_COLORS,
  EMAIL_FONT,
  emailButton,
  emailHero,
  emailLayout,
  emailParagraph,
  escapeHtml,
} from '../../../shared/email/layout';
export interface WaitingListPromotionTemplateData {
  restaurantName: string;
  date: string;
  time: string;
  partySize: number;
  restaurantPhone: string;
}

export function buildWaitingListPromotionSms(data: WaitingListPromotionTemplateData): string {
  return fitToOneSegment(
    data.restaurantName,
    (name) =>
      `${name} : une table s'est libérée, votre réservation est confirmée le ${data.date} à ${data.time} (${data.partySize} pers.). Modifier ou annuler : ${data.restaurantPhone}`,
  );
}

export function buildWaitingListPromotionEmailHtml(data: WaitingListPromotionTemplateData): string {
  const people = data.partySize === 1 ? 'personne' : 'personnes';
  const body = [
    emailParagraph('Bonne nouvelle !'),
    `<p style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.6;color:${EMAIL_COLORS.INK}">Une table s'est libérée chez <strong>${escapeHtml(data.restaurantName)}</strong>. Votre réservation est confirmée le <strong>${escapeHtml(data.date)}</strong> à <strong>${escapeHtml(data.time)}</strong> pour <strong>${data.partySize} ${people}</strong>.</p>`,
    `<p style="margin:0;font-family:${EMAIL_FONT};font-size:16px;line-height:1.6;color:${EMAIL_COLORS.INK}">Pour modifier ou annuler votre réservation, appelez le restaurant au <strong>${escapeHtml(data.restaurantPhone)}</strong>.</p>`,
    emailButton({ label: 'Appeler le restaurant', href: `tel:${data.restaurantPhone}` }),
  ].join('');

  return emailLayout({
    title: `Votre table chez ${data.restaurantName} est confirmée`,
    hero: emailHero({
      badge: 'Table confirmée',
      eyebrow: data.restaurantName,
      title: `Votre table chez ${data.restaurantName} est confirmée`,
    }),
    body,
    footer: { type: 'customer', restaurantName: data.restaurantName },
  });
}
