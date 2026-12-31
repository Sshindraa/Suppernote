/**
 * E-mail d'annonce aux couleurs de la maison. La même fonction sert l'envoi et l'aperçu.
 * Styles en ligne et tableaux : les messageries ignorent le reste, et les polices du site.
 */
import type { ConnectDesign } from './connect-site';

export type HouseMail = {
  /** Deux formes tirées des directions approuvées : la feuille du jour et l'enseigne. */
  shape: 'feuille' | 'enseigne';
  accent: string;
  paper: string;
  name: string;
  signature: string;
  /** Le plat annoncé. */
  headline: string;
  /** « jeudi » : le grand mot de la feuille. */
  day: string;
};

export function houseMail(design: ConnectDesign, headline: string, day: string): HouseMail {
  return {
    shape: design.font === 'Moderne' ? 'enseigne' : 'feuille',
    accent: design.accent,
    paper: design.paper,
    name: design.title.trim(),
    signature: design.signature.trim(),
    headline,
    day,
  };
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Un libellé déjà écrit devant l'adresse n'est pas répété : le lien porte le sien. */
export const uncaption = (text: string, url: string, label: string): string =>
  text.replace(
    new RegExp(`${label}\\s*:\\s*(?=${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
    '',
  );

/** `linkLabels` remplace le texte affiché de ces adresses : leurs jetons sont illisibles. */
export function toMarketingHtml(text: string, linkLabels: Record<string, string> = {}): string {
  const labels = new Map(
    Object.entries(linkLabels).map(([url, label]) => [escapeHtml(url), escapeHtml(label)]),
  );
  let escaped = escapeHtml(text);
  for (const [url, label] of labels) escaped = uncaption(escaped, url, label);
  // Les adresses deviennent des liens cliquables : le lien de désinscription et celui de réservation
  // doivent fonctionner même dans un client de messagerie qui ne détecte pas les URL.
  const linked = escaped.replaceAll(/https?:\/\/[^\s<]+/g, (match) => {
    const trailing = /(?:[.,;:!?)]|&quot;|&#39;)+$/.exec(match)?.[0] ?? '';
    const url = trailing ? match.slice(0, -trailing.length) : match;
    return `<a href="${url}">${labels.get(url) ?? url}</a>${trailing}`;
  });
  // « 8 € » ne se coupe pas entre deux lignes sur un téléphone.
  return linked.replaceAll(/(\d) €/g, '$1&nbsp;€').replaceAll(/\r?\n/g, '<br>');
}

/**
 * E-mail sans habillage de maison. Fond, texte et liens sont écrits : une messagerie ou un écran
 * sombre ne doit pas décider des couleurs.
 */
export function plainMailHtml(content: {
  name: string;
  /** Message déjà personnalisé, avec ses adresses. */
  text: string;
  reservationUrl: string;
  unsubscribeUrl: string;
  photoSrc?: string;
}): string {
  const reservation = escapeHtml(content.reservationUrl);
  const unsubscribe = escapeHtml(content.unsubscribeUrl);
  const body = toMarketingHtml(content.text, {
    [content.reservationUrl]: 'Réserver une table',
    [content.unsubscribeUrl]: 'Se désinscrire',
  })
    .replaceAll(
      `<a href="${reservation}">`,
      () =>
        `<a href="${reservation}" style="display:inline-block;background:#1f1f1f;color:#ffffff;padding:14px 24px;font-weight:bold;text-decoration:none">`,
    )
    .replaceAll(
      `<a href="${unsubscribe}">`,
      () => `<a href="${unsubscribe}" style="color:#1f1f1f">`,
    );
  const photo = content.photoSrc
    ? `<tr><td><img src="${escapeHtml(content.photoSrc)}" alt="Photo du plat" width="600" style="display:block;width:100%;height:auto"></td></tr>`
    : '';
  return (
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="background:#ffffff"><tr><td align="center">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left;color:#1f1f1f;font-family:Arial,Helvetica,sans-serif">' +
    `<tr><td style="padding:28px 32px 16px;font-size:22px;font-weight:bold;border-bottom:2px solid #1f1f1f;overflow-wrap:anywhere">${escapeHtml(content.name)}</td></tr>` +
    photo +
    `<tr><td style="padding:24px 32px 32px;font-size:17px;line-height:1.55;overflow-wrap:anywhere">${body}</td></tr>` +
    '</table></td></tr></table>'
  );
}

/** Pied de tout e-mail marketing : qui écrit, et pourquoi. L'aperçu montre le même que l'envoi. */
export function marketingEmailFooter(restaurant: {
  name: string;
  formattedAddress?: string | null;
}): string {
  const address = restaurant.formattedAddress?.trim();
  return [
    `${restaurant.name}${address ? `, ${address}` : ''}`,
    'Vous recevez ce message car vous avez accepté de recevoir les actualités de ce restaurant par e-mail.',
  ].join('\n');
}

export function houseMailHtml(
  mail: HouseMail,
  content: {
    /** Message déjà personnalisé, avec ses adresses. */
    text: string;
    reservationUrl: string;
    unsubscribeUrl: string;
    photoSrc?: string;
    logoSrc?: string;
  },
): string {
  // La publication du site garantit le contraste entre ces deux couleurs : rien d'autre n'est écrit.
  const { accent, paper } = mail;
  const sheet = mail.shape === 'feuille';
  const font = sheet ? "Georgia,'Times New Roman',serif" : 'Arial,Helvetica,sans-serif';
  const name = escapeHtml(mail.name);
  const logo = content.logoSrc
    ? `<img src="${escapeHtml(content.logoSrc)}" alt="${name}" style="display:inline-block;max-width:200px;max-height:96px">`
    : '';
  const photo = content.photoSrc
    ? `<img src="${escapeHtml(content.photoSrc)}" alt="Photo du plat" width="600" style="display:block;width:100%;height:auto">`
    : '';
  const button = `<a href="${escapeHtml(content.reservationUrl)}" style="display:inline-block;background:${accent};color:${paper};padding:16px 28px;font-weight:bold;text-decoration:none">`;
  const body = toMarketingHtml(content.text, {
    [content.reservationUrl]: 'Réserver une table',
    [content.unsubscribeUrl]: 'Se désinscrire',
  })
    .replaceAll(`<a href="${escapeHtml(content.reservationUrl)}">`, () => button)
    .replaceAll(
      `<a href="${escapeHtml(content.unsubscribeUrl)}">`,
      () => `<a href="${escapeHtml(content.unsubscribeUrl)}" style="color:${accent}">`,
    );

  const row = (inner: string, style = '') =>
    inner ? `<tr><td style="padding:0 32px;${style}">${inner}</td></tr>` : '';
  const headline = escapeHtml(mail.headline);
  const signature = escapeHtml(mail.signature);
  const head = sheet
    ? row(
        (logo || `<em style="font-size:28px;font-weight:bold">${name}</em>`) +
          (signature ? `<div style="font-size:14px;margin-top:4px">${signature}</div>` : ''),
        `padding-top:28px;padding-bottom:16px;border-bottom:2px solid ${accent}`,
      ) +
      row(
        mail.day &&
          `<div style="font-size:${mail.day.length > 5 ? 54 : 72}px;font-style:italic;line-height:1;padding-top:28px">${escapeHtml(mail.day)}</div>`,
      ) +
      row(
        `<div style="font-size:36px;font-weight:bold;line-height:1.1;padding:16px 0 24px;overflow-wrap:anywhere">${headline}</div>`,
      )
    : row(logo, 'padding-top:24px;padding-bottom:16px;text-align:center') +
      `<tr><td align="center" bgcolor="${accent}" style="background:${accent};color:${paper};padding:28px 32px">` +
      (logo ? '' : `<div style="font-size:20px;font-weight:bold">${name}</div>`) +
      `<div style="font-size:40px;font-weight:bold;line-height:1.05;margin-top:8px;overflow-wrap:anywhere">${headline}</div>` +
      (signature ? `<div style="font-size:14px;margin-top:10px">${signature}</div>` : '') +
      '</td></tr>';

  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${paper}" style="background:${paper}"><tr><td align="center">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left;color:${accent};font-family:${font}">` +
    head +
    (photo ? `<tr><td>${photo}</td></tr>` : '') +
    row(
      `<div style="font-size:17px;line-height:1.55;overflow-wrap:anywhere">${body}</div>`,
      'padding-top:24px;padding-bottom:32px',
    ) +
    '</table></td></tr></table>'
  );
}
