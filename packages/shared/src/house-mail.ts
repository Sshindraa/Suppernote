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
  /** Vide : le plat, le jour et le prix se lisent dans le message. Sinon, le titre d'une annonce plus ancienne. */
  headline: string;
  /** Annonces plus anciennes : « jeudi », le grand mot de la feuille. */
  day: string;
};

/** L'identité seule. Ce qui est annoncé ne vit que dans le message : une correction vaut partout. */
export function houseMail(design: ConnectDesign): HouseMail {
  return {
    shape: design.font === 'Moderne' ? 'enseigne' : 'feuille',
    accent: design.accent,
    paper: design.paper,
    name: design.title.trim(),
    signature: design.signature.trim(),
    headline: '',
    day: '',
  };
}

/** « Jeudi midi, 7 janvier » : une ligne courte, sans ponctuation de phrase. */
const WHEN_LINE =
  /^(?:ce |le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midi|soir|demain|aujourd)[^.!?:]{0,40}$/i;

/**
 * L'offre dans le message : le paragraphe qui s'ouvre sur un jour, puis le plat, puis son prix et ses
 * précisions, une ligne chacun. `null` quand le gérant a écrit autrement : rien n'est deviné.
 */
export function readOffer(text: string) {
  const blocks = text.split(/\r?\n[^\S\n]*\r?\n/);
  for (const [at, block] of blocks.entries()) {
    const [when = '', dish, ...details] = block
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (dish && WHEN_LINE.test(when))
      return { when, dish, details, before: blocks.slice(0, at), after: blocks.slice(at + 1) };
  }
  return null;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** `linkLabels` remplace le texte affiché de ces adresses : leurs jetons sont illisibles. */
export function toMarketingHtml(text: string, linkLabels: Record<string, string> = {}): string {
  const labels = new Map(
    Object.entries(linkLabels).map(([url, label]) => [escapeHtml(url), escapeHtml(label)]),
  );
  const escaped = escapeHtml(text);
  // Les adresses deviennent des liens cliquables : le lien de désinscription et celui de réservation
  // doivent fonctionner même dans un client de messagerie qui ne détecte pas les URL.
  const linked = escaped.replaceAll(/https?:\/\/[^\s<]+/g, (match) => {
    const trailing = /(?:[.,;:!?)]|&quot;|&#39;)+$/.exec(match)?.[0] ?? '';
    const url = trailing ? match.slice(0, -trailing.length) : match;
    return `<a href="${url}">${labels.get(url) ?? url}</a>${trailing}`;
  });
  return linked.replaceAll(/\r?\n/g, '<br>');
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

type MailContent = {
  /** Message déjà personnalisé, avec ses adresses. */
  text: string;
  reservationUrl: string;
  unsubscribeUrl: string;
  photoSrc?: string;
  logoSrc?: string;
};

/**
 * L'offre d'abord, puis le bouton, puis la photo : le jour, le plat, le prix et l'action tiennent
 * ensemble sur un téléphone, images bloquées ou non.
 */
function offerMailHtml(mail: HouseMail, content: MailContent): string {
  const { accent, paper } = mail;
  const { reservationUrl, unsubscribeUrl } = content;
  const sheet = mail.shape === 'feuille';
  const font = sheet ? "Georgia,'Times New Roman',serif" : 'Arial,Helvetica,sans-serif';
  const buttonShape = sheet ? 'display:inline-block' : 'display:block;text-align:center';
  const html = (text: string) =>
    toMarketingHtml(text, {
      [reservationUrl]: 'Réserver une table',
      [unsubscribeUrl]: 'Se désinscrire',
    })
      .replaceAll(
        `<a href="${escapeHtml(reservationUrl)}">`,
        () =>
          `<a href="${escapeHtml(reservationUrl)}" style="${buttonShape};background:${accent};color:${paper};padding:16px 28px;font-size:17px;font-weight:bold;text-decoration:none">`,
      )
      .replaceAll(
        `<a href="${escapeHtml(unsubscribeUrl)}">`,
        () => `<a href="${escapeHtml(unsubscribeUrl)}" style="color:${accent}">`,
      );
  const row = (inner: string, style: string) =>
    inner
      ? `<tr><td style="padding:0 24px;overflow-wrap:anywhere;word-break:break-word;${style}">${inner}</td></tr>`
      : '';
  const prose = (blocks: string[], style: string) =>
    row(html(blocks.join('\n\n').trim()), `font-size:17px;line-height:1.5;${style}`);
  const size = (text: string, sizes: [number, number, number]) =>
    sizes[text.length <= 48 ? 0 : text.length <= 80 ? 1 : 2];

  // Le lien de désinscription ferme le message : lui et les mentions passent en petit.
  const end = content.text.lastIndexOf(unsubscribeUrl);
  const legal = end < 0 ? '' : content.text.slice(end);
  const text = end < 0 ? content.text : content.text.slice(0, end);
  const offer = readOffer(text);
  const rest = offer?.after ?? text.split(/\n\s*\n/);
  const action = rest.findIndex((block) => block.includes(reservationUrl)) + 1;

  const name = escapeHtml(mail.name);
  const signature = mail.signature
    ? `<div style="font-size:14px;font-weight:normal;font-style:normal;line-height:1.4;margin-top:4px">${escapeHtml(mail.signature)}</div>`
    : '';
  const nameStyle = `font-size:${size(mail.name, [22, 19, 17])}px;font-weight:bold;line-height:1.2`;
  const brand = content.logoSrc
    ? `<img src="${escapeHtml(content.logoSrc)}" alt="${name}" style="display:inline-block;max-width:180px;max-height:80px;${nameStyle}">`
    : `<div style="${nameStyle}${sheet ? ';font-style:italic' : ''}">${name}</div>`;

  let head = row(
    brand + signature,
    sheet
      ? `padding-top:22px;padding-bottom:14px;border-bottom:2px solid ${accent}`
      : 'padding-top:20px;padding-bottom:18px;text-align:center',
  );
  if (offer) {
    const [day = '', ...date] = offer.when.split(',');
    const ink = sheet ? accent : paper;
    // Le prix suit le plat ; un montant cité plus loin (« supplément 4 € ») reste une précision.
    const priced = /^\d[\d\s.,]*€.{0,20}$/.test(offer.details[0] ?? '');
    const notes = priced ? offer.details.slice(1) : offer.details;
    const when = sheet
      ? `<div style="font-size:30px;font-style:italic;line-height:1.15">${html(day)}${date.length ? ` <span style="font-size:18px">${html(date.join(',').trim())}</span>` : ''}</div>`
      : `<div style="font-size:18px;font-weight:bold;line-height:1.3">${html(offer.when)}</div>`;
    const dish = `<h1 style="font-size:${size(offer.dish, sheet ? [34, 28, 24] : [38, 30, 25])}px;font-weight:bold;line-height:${sheet ? 1.12 : 1.06};margin:8px 0 0;color:${ink}">${html(offer.dish)}</h1>`;
    const amount = priced
      ? `<div style="font-size:28px;line-height:1.2;margin-top:12px${sheet ? '' : ';font-weight:bold'}">${html(offer.details[0]!)}</div>`
      : '';
    const precision = notes
      .map(
        (line) => `<div style="font-size:17px;line-height:1.4;margin-top:8px">${html(line)}</div>`,
      )
      .join('');
    head += sheet
      ? prose(offer.before, 'padding-top:20px') +
        row(when + dish + amount + precision, 'padding-top:18px')
      : `<tr><td align="center" bgcolor="${accent}" style="background:${accent};color:${paper};padding:22px 24px 26px;overflow-wrap:anywhere;word-break:break-word">` +
        (offer.before.length
          ? `<div style="font-size:17px;line-height:1.5;margin-bottom:14px">${html(offer.before.join('\n\n').trim())}</div>`
          : '') +
        when +
        dish +
        amount +
        precision +
        '</td></tr>';
  }
  const photo = content.photoSrc
    ? `<tr><td style="padding:${sheet ? '24px 24px 0' : '24px 0 0'}"><img src="${escapeHtml(content.photoSrc)}" alt="Photo du plat" width="${sheet ? 552 : 600}" style="display:block;width:100%;height:auto"></td></tr>`
    : '';

  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${paper}" style="background:${paper}"><tr><td align="center">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left;color:${accent};font-family:${font}">` +
    head +
    prose(rest.slice(0, action), 'padding-top:22px') +
    photo +
    prose(rest.slice(action), 'padding-top:24px') +
    row(html(legal.trim()), 'padding-top:28px;padding-bottom:28px;font-size:13px;line-height:1.5') +
    '</table></td></tr></table>'
  );
}

export function houseMailHtml(mail: HouseMail, content: MailContent): string {
  // La publication du site garantit le contraste entre ces deux couleurs : rien d'autre n'est écrit.
  const { accent, paper } = mail;
  if (!mail.headline) return offerMailHtml(mail, content);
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
        `<div style="font-size:36px;font-weight:bold;line-height:1.1;padding:16px 0 24px">${headline}</div>`,
      )
    : row(logo, 'padding-top:24px;padding-bottom:16px;text-align:center') +
      `<tr><td align="center" bgcolor="${accent}" style="background:${accent};color:${paper};padding:28px 32px">` +
      (logo ? '' : `<div style="font-size:20px;font-weight:bold">${name}</div>`) +
      `<div style="font-size:40px;font-weight:bold;line-height:1.05;margin-top:8px">${headline}</div>` +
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
