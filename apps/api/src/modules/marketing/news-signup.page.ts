/**
 * E-mail et pages de confirmation d'une inscription : ils portent les couleurs du restaurant.
 * La publication de son site garantit le contraste entre les deux.
 */
import { NEWS_SIGNUP_PROMISE, newsSignupConsentLabel } from '@suppernote/shared';
import { escapeHtml } from '../../shared/email/layout';

export type House = {
  name: string;
  accent: string;
  paper: string;
  font: 'Manuscrite' | 'Classique' | 'Moderne';
  logo: string;
  cover: string;
  signature: string;
};

export function houseFont(house: Pick<House, 'font'>): string {
  return house.font === 'Moderne'
    ? 'Arial,Helvetica,sans-serif'
    : "Georgia,'Times New Roman',serif";
}

export function newsConfirmationHtml(house: House, confirmUrl: string): string {
  const { accent, paper } = house;
  const name = escapeHtml(house.name);
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${escapeHtml(paper)}" style="background:${escapeHtml(paper)}"><tr><td align="center">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;text-align:left;color:${escapeHtml(accent)};font-family:Arial,Helvetica,sans-serif">` +
    `<tr><td style="padding:32px 28px 16px;font:bold 26px/1.2 ${houseFont(house)};border-bottom:2px solid ${escapeHtml(accent)};overflow-wrap:anywhere">${name}</td></tr>` +
    `<tr><td style="padding:24px 28px 8px;font-size:17px;line-height:1.55;overflow-wrap:anywhere">${escapeHtml(newsSignupConsentLabel(house.name))} ${escapeHtml(NEWS_SIGNUP_PROMISE)}</td></tr>` +
    `<tr><td style="padding:16px 28px"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:${escapeHtml(accent)};color:${escapeHtml(paper)};padding:16px 32px;font-weight:bold;font-size:16px;text-decoration:none">Confirmer</a></td></tr>` +
    '<tr><td style="padding:16px 28px 32px;font-size:13px;line-height:1.5">Vous n’avez rien demandé ? Ignorez ce message : sans confirmation, il ne se passe rien. Ce lien reste valable sept jours.</td></tr>' +
    '</table></td></tr></table>'
  );
}
