/**
 * Rendu d'e-mail d'une maison : identité permanente + composition en blocs + faits.
 * Tableaux et styles en ligne seulement. Toute modification du rendu demande une nouvelle version
 * du contrat (voir contract.ts) : une communication approuvée doit sortir à l'identique.
 */
import { escapeHtml, toMarketingHtml, uncaption } from '../house-mail';

export const MAIL_FONTS = {
  condensee: "'Instrument Serif','Times New Roman',Times,serif",
  livre: "Lora,Georgia,'Times New Roman',serif",
  classique: "Georgia,'Times New Roman',serif",
  humaniste: "Optima,Candara,'Segoe UI',Arial,sans-serif",
  ronde: "'Fredoka One','Arial Rounded MT Bold','Trebuchet MS',Arial,sans-serif",
  // Sans Comic Sans : en repli, une écriture à empattements reste tenue.
  feutre: "'Bradley Hand','Segoe Print',Georgia,serif",
  nette: 'Poppins,Helvetica,Arial,sans-serif',
  neutre: 'Helvetica,Arial,sans-serif',
} as const;
export type MailFont = keyof typeof MAIL_FONTS;
export type ColorRole = 'paper' | 'ink' | 'accent' | 'panel' | 'onPanel';
export type MailIdentity = {
  name: string;
  signature: string;
  colors: Record<ColorRole, string>;
  fonts: { title: MailFont; body: MailFont };
};

type Align = 'left' | 'center' | 'right';
type Look = {
  size?: number;
  color?: ColorRole;
  align?: Align;
  italic?: boolean;
  upper?: boolean;
  tracking?: number;
  font?: 'title' | 'body';
  pad?: string;
};
export type MailBlock =
  | ({ t: 'text'; v: 'kicker' | 'headline' | 'when' | 'price' | 'signature' | 'name' } & Look)
  | ({ t: 'message' } & Look)
  | { t: 'logo'; w: number; align?: Align; pad?: string }
  | { t: 'photo'; w?: number; pad?: string }
  | { t: 'image'; id: 'ornament'; w?: number; pad?: string }
  | {
      t: 'checker' | 'stripes';
      colors: [ColorRole, ColorRole];
      rows?: number;
      cell?: number;
      pad?: string;
    }
  | { t: 'rule'; color: ColorRole; w: number; h?: number; pad?: string }
  | {
      t: 'disc';
      v: 'price';
      bg: ColorRole;
      color: ColorRole;
      d: number;
      size: number;
      pad?: string;
    }
  | { t: 'list'; size?: number; pad?: string }
  | {
      t: 'panel';
      bg: ColorRole;
      border?: [number, ColorRole];
      pad?: string;
      blocks: MailBlock[];
    }
  | {
      t: 'row';
      pad?: string;
      cells: { w: number; valign?: 'top' | 'middle' | 'bottom'; blocks: MailBlock[] }[];
    };

export type MailLine = { label: string; value?: string };
/** Ce que la composition affiche. Tout vient des faits, rien du texte libre. */
export type MailText = {
  kicker?: string;
  headline: string;
  when?: string;
  price?: string;
  lines?: MailLine[];
};
export type MailContent = {
  /** Message du restaurateur, déjà personnalisé, avec ses adresses. */
  text: string;
  /** Désinscription et mentions : toujours en bas, après la composition. */
  footer?: string;
  reservationUrl?: string;
  unsubscribeUrl: string;
};

/** Sans script dans une messagerie, la taille d'un titre se déduit de son mot le plus long. */
export function fitHeadline(text: string, size: number, upper = false): number {
  const longest = Math.max(1, ...text.split(/[\s-]+/).map((word) => word.length));
  return Math.max(18, Math.min(size, Math.floor(270 / (longest * (upper ? 0.68 : 0.58)))));
}

const table = (inner: string, attrs = '') =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${attrs}>${inner}</table>`;
const tr = (inner: string, style = '', attrs = '') =>
  `<tr><td${attrs} style="${style}">${inner}</td></tr>`;

export function renderMailHtml(
  identity: MailIdentity,
  blocks: MailBlock[],
  facts: MailText,
  content: MailContent & { images?: { photo?: string; logo?: string; ornament?: string } },
): string {
  const c = identity.colors;
  const fonts = { title: MAIL_FONTS[identity.fonts.title], body: MAIL_FONTS[identity.fonts.body] };
  const images = content.images ?? {};

  const type = (look: Look, size: number, color: string) =>
    `font-family:${fonts[look.font ?? 'body']};font-size:${look.size ?? size}px;line-height:1.25;` +
    `color:${color};text-align:${look.align ?? 'left'};overflow-wrap:anywhere` +
    (look.italic ? ';font-style:italic' : '') +
    (look.upper ? ';text-transform:uppercase' : '') +
    (look.tracking ? `;letter-spacing:${look.tracking}em` : '');

  const message = (color: string, [fill, on]: [string, string], text = content.text) => {
    const labels: Record<string, string> = { [content.unsubscribeUrl]: 'Se désinscrire' };
    if (content.reservationUrl) labels[content.reservationUrl] = 'Réserver une table';
    let html = toMarketingHtml(text, labels);
    if (content.reservationUrl) {
      const url = escapeHtml(content.reservationUrl);
      // La marge est faite de bordures : Outlook ignore le `padding` d'un lien.
      html = html.replaceAll(
        `<a href="${url}">`,
        () =>
          `<a href="${url}" style="display:inline-block;background:${fill};color:${on};border-style:solid;border-color:${fill};border-width:13px 26px;font-weight:bold;text-decoration:none;margin:8px 0">`,
      );
    }
    return html.replaceAll(/<a href="([^"]*)">/g, `<a href="$1" style="color:${color}">`);
  };

  let desktop = '';
  const draw = (b: MailBlock, ink: string, onPanel: boolean): string => {
    const pad = `padding:${b.pad ?? '0 32px'}`;
    switch (b.t) {
      case 'text': {
        const value =
          b.v === 'name' ? identity.name : b.v === 'signature' ? identity.signature : facts[b.v];
        if (!value) return '';
        const color = b.color ? c[b.color] : ink;
        if (b.v !== 'headline') return tr(escapeHtml(value), `${pad};${type(b, 17, color)}`);
        // Le style en ligne convient à un téléphone ; les écrans larges agrandissent.
        // Un intitulé long à la taille d'un titre court remplirait tout l'écran.
        const shrink = value.length > 60 ? 0.65 : value.length > 35 ? 0.85 : 1;
        const wide = Math.max(24, Math.round((b.size ?? 36) * shrink));
        desktop = `<style>@media (min-width:600px){.sn-titre{font-size:${wide}px!important}}</style>`;
        return tr(
          escapeHtml(value),
          // Pas de mot seul à la ligne, là où la messagerie sait équilibrer un titre.
          `${pad};${type({ ...b, size: fitHeadline(value, wide, b.upper) }, 17, color)};text-wrap:balance`,
          ' class="sn-titre"',
        );
      }
      case 'message': {
        const color = b.color ? c[b.color] : ink;
        return tr(
          message(color, onPanel ? [c.paper, c.accent] : [c.accent, c.paper]),
          `${pad};${type(b, 16, color)};line-height:1.55`,
        );
      }
      case 'logo': {
        // Images coupées : le texte de remplacement porte le nom aux couleurs de la maison.
        const alt = `font-family:${fonts.title};font-size:26px;font-weight:bold;color:${ink}`;
        const inner = images.logo
          ? `<img src="${escapeHtml(images.logo)}" alt="${escapeHtml(identity.name)}" width="${b.w}" style="display:inline-block;width:${b.w}px;max-width:100%;height:auto;border:0;${alt}">`
          : `<span style="${alt}">${escapeHtml(identity.name)}</span>`;
        return tr(
          inner,
          `${pad};text-align:${b.align ?? 'center'}`,
          ` align="${b.align ?? 'center'}"`,
        );
      }
      case 'photo':
      case 'image': {
        const src = b.t === 'photo' ? images.photo : images.ornament;
        if (!src) return '';
        const alt = b.t === 'photo' ? `Photo : ${facts.headline}` : '';
        // Largeur par attribut et `max-width`, jamais par des marges : un téléphone doit rétrécir.
        const w = b.w ?? 600;
        return tr(
          `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${w}" style="display:block;width:100%;max-width:${w}px;margin:0 auto;height:auto;border:0;font-family:${fonts.body};font-size:14px;line-height:20px;color:${ink}">`,
          `${b.pad ? pad : 'padding:0'};font-size:0;line-height:0`,
        );
      }
      case 'checker':
      case 'stripes': {
        // Des cellules colorées plutôt qu'une image : le motif reste quand les images sont coupées.
        const rows = b.t === 'stripes' ? 1 : (b.rows ?? 2);
        const line = (r: number) =>
          `<tr>${Array.from({ length: 40 }, (_, i) => `<td width="2.5%" height="${b.cell ?? 10}" bgcolor="${c[b.colors[(i + r) % 2]!]}" style="font-size:0;line-height:0">&#8203;</td>`).join('')}</tr>`;
        return tr(
          table(Array.from({ length: rows }, (_, r) => line(r)).join('')),
          b.pad ? pad : 'padding:0',
        );
      }
      case 'rule':
        return tr(
          `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td width="${b.w}" height="${b.h ?? 2}" bgcolor="${c[b.color]}" style="font-size:0;line-height:0">&#8203;</td></tr></table>`,
          pad,
          ' align="center"',
        );
      case 'disc':
        return facts.price
          ? tr(
              `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td width="${b.d}" height="${b.d}" align="center" bgcolor="${c[b.bg]}" style="width:${b.d}px;height:${b.d}px;background:${c[b.bg]};border-radius:${b.d}px;color:${c[b.color]};font-family:${fonts.title};font-size:${b.size}px;line-height:1.1">${escapeHtml(facts.price)}</td></tr></table>`,
              pad,
              ' align="center"',
            )
          : '';
      case 'list': {
        const style = `${type({}, b.size ?? 17, ink)};padding:6px 0;border-bottom:1px solid ${ink}`;
        const rows = (facts.lines ?? []).map((line) =>
          line.value
            ? `<tr><td style="${style}">${escapeHtml(line.label)}</td><td align="right" valign="top" style="${style};text-align:right;padding-left:12px">${escapeHtml(line.value)}</td></tr>`
            : `<tr><td colspan="2" style="${style};text-align:center">${escapeHtml(line.label)}</td></tr>`,
        );
        return rows.length ? tr(table(rows.join('')), pad) : '';
      }
      case 'panel': {
        const inside = b.blocks
          .map((x) => draw(x, b.bg === 'paper' ? c.ink : c.onPanel, b.bg !== 'paper'))
          .join('');
        const border = b.border ? `;border:${b.border[0]}px solid ${c[b.border[1]]}` : '';
        return tr(
          table(inside, ` bgcolor="${c[b.bg]}" style="background:${c[b.bg]}${border}"`),
          b.pad ? pad : 'padding:0',
        );
      }
      case 'row': {
        const cells = b.cells
          .map(
            (cell) =>
              `<td width="${cell.w}%" valign="${cell.valign ?? 'middle'}" style="width:${cell.w}%">${table(cell.blocks.map((x) => draw(x, ink, onPanel)).join(''))}</td>`,
          )
          .join('');
        return tr(table(`<tr>${cells}</tr>`), b.pad ? pad : 'padding:0');
      }
    }
  };

  const footer = content.footer
    ? tr(
        message(c.ink, [c.accent, c.paper], content.footer).replaceAll(
          'par e-mail',
          '<span style="white-space:nowrap">par e-mail</span>',
        ),
        `padding:20px 32px 28px;${type({ size: 12, align: 'center' }, 12, c.ink)};line-height:1.6`,
      )
    : '';
  const body = blocks.map((b) => draw(b, c.ink, false)).join('') + footer;
  // Aperçu de boîte de réception : le titre et la date plutôt que le début du gabarit.
  const preheader = escapeHtml([facts.headline, facts.when].filter(Boolean).join(' · '));
  return (
    desktop +
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${preheader}</div>` +
    table(
      `<tr><td align="center">` +
        // Outlook pour Windows ignore max-width : un tableau de 600 px écrit pour lui seul.
        '<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->' +
        table(body, ' style="max-width:600px;text-align:left"') +
        '<!--[if mso]></td></tr></table><![endif]-->' +
        '</td></tr>',
      ` bgcolor="${c.paper}" style="background:${c.paper}"`,
    )
  );
}

/** Version texte : les mêmes faits, le même message, les adresses en clair. */
export function renderMailPlain(facts: MailText, content: MailContent): string {
  const lines = (facts.lines ?? []).map((l) => (l.value ? `${l.label} : ${l.value}` : l.label));
  const head = [facts.kicker, facts.headline, facts.when, facts.price].filter(Boolean).join('\n');
  // Chaque adresse porte son libellé une fois, que le gérant l'ait écrit ou non.
  const caption = (text: string, url: string, label: string) =>
    uncaption(text, url, label).replaceAll(url, () => `${label} : ${url}`);
  let body = caption(content.text, content.unsubscribeUrl, 'Se désinscrire');
  if (content.reservationUrl) body = caption(body, content.reservationUrl, 'Réserver une table');
  const footer =
    content.footer && caption(content.footer, content.unsubscribeUrl, 'Se désinscrire');
  return [head, lines.join('\n'), body, footer].filter(Boolean).join('\n\n');
}
