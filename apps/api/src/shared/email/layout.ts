import { BRAND_SLOGAN, BRAND_TITLE } from '@suppernote/shared';

export const EMAIL_FONT =
  "-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const EMAIL_COLORS = {
  NIGHT: '#0e0e0d',
  NIGHT_LINE: '#2a2826',
  NIGHT_MUTED: '#9a948c',
  CREAM: '#f3efe7',
  INK: '#151413',
  MUTED: '#6f6a64',
  LINE: '#e8e4dd',
  PAGE: '#efece6',
  CARD: '#ffffff',
  SOFT: '#f7f5f1',
  ALERT: '#d4553f',
} as const;

type EmailColor = (typeof EMAIL_COLORS)[keyof typeof EMAIL_COLORS];

export type EmailFooter =
  | { type: 'account'; restaurantName: string }
  | {
      type: 'customer';
      restaurantName: string;
      unsubscribeUrl?: string;
      unsubscribeLabel?: string;
    }
  | { type: 'none' };

const DEFAULT_LOGO_URL = 'https://suppernote.com/apple-touch-icon.png';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const WEB_URL_PROTOCOLS = ['http:', 'https:'] as const;
const LINK_URL_PROTOCOLS = [...WEB_URL_PROTOCOLS, 'tel:', 'mailto:'] as const;

function assertEmailUrl(value: string, allowedProtocols: readonly string[]): string {
  if (value !== value.trim()) throw new Error('Email URL must not have surrounding whitespace');

  let protocol: string;
  try {
    protocol = new URL(value).protocol;
  } catch {
    throw new Error('Email URL must be absolute');
  }
  if (!allowedProtocols.includes(protocol)) {
    throw new Error(`Unsupported email URL protocol: ${protocol}`);
  }
  return value;
}

export function emailHero(args: {
  badge: string;
  eyebrow: string;
  title: string;
  lead?: string;
  logoUrl?: string;
  badgeDot?: EmailColor;
}): string {
  const logoUrl = escapeHtml(assertEmailUrl(args.logoUrl ?? DEFAULT_LOGO_URL, WEB_URL_PROTOCOLS));
  const dot = args.badgeDot
    ? `<span style="display:inline-block;width:8px;height:8px;border-radius:8px;background:${args.badgeDot};margin-right:7px;vertical-align:1px"></span>`
    : '';
  const lead = args.lead
    ? `<p style="margin:0;font-family:${EMAIL_FONT};font-size:16px;line-height:1.6;color:${EMAIL_COLORS.NIGHT_MUTED}">${escapeHtml(args.lead)}</p>`
    : '';

  return `<tr><td style="background:${EMAIL_COLORS.NIGHT};padding:26px 32px 32px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td valign="middle">
          <img src="${logoUrl}" width="36" height="36" alt="Suppernote" style="display:inline-block;width:36px;height:36px;border:1px solid ${EMAIL_COLORS.NIGHT_LINE};border-radius:10px;vertical-align:middle">
          <span style="padding-left:12px;font-family:${EMAIL_FONT};font-size:17px;font-weight:800;letter-spacing:-0.2px;color:${EMAIL_COLORS.CREAM};vertical-align:middle">Suppernote</span>
        </td>
        <td align="right" valign="middle">
          <span style="display:inline-block;padding:7px 13px;border:1px solid ${EMAIL_COLORS.NIGHT_LINE};border-radius:999px;font-family:${EMAIL_FONT};font-size:14px;font-weight:600;color:${EMAIL_COLORS.CREAM}">${dot}${escapeHtml(args.badge)}</span>
        </td>
      </tr>
    </table>
    <p style="margin:40px 0 12px;font-family:${EMAIL_FONT};font-size:14px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${EMAIL_COLORS.NIGHT_MUTED}">${escapeHtml(args.eyebrow)}</p>
    <h1 style="margin:0 0 10px;font-family:${EMAIL_FONT};font-size:27px;font-weight:800;line-height:1.18;letter-spacing:-0.6px;color:${EMAIL_COLORS.CREAM}">${escapeHtml(args.title)}</h1>
    ${lead}
  </td></tr>`;
}

export function emailButton(args: { label: string; href: string; reassurance?: string }): string {
  const href = escapeHtml(assertEmailUrl(args.href, LINK_URL_PROTOCOLS));
  const reassurance = args.reassurance
    ? `<p style="margin:14px 0 0;font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:${EMAIL_COLORS.MUTED};text-align:center">${escapeHtml(args.reassurance)}</p>`
    : '';

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px">
    <tr><td align="center" style="background:${EMAIL_COLORS.INK};border-radius:999px">
      <a href="${href}" style="display:block;padding:17px 24px;font-family:${EMAIL_FONT};font-size:16px;font-weight:700;color:${EMAIL_COLORS.CARD};text-decoration:none;border-radius:999px;text-align:center">${escapeHtml(args.label)}&nbsp;&nbsp;&rarr;</a>
    </td></tr>
  </table>${reassurance}`;
}

export function emailSectionLabel(text: string): string {
  return `<p style="margin:0 0 14px;font-family:${EMAIL_FONT};font-size:14px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${EMAIL_COLORS.MUTED}">${escapeHtml(text)}</p>`;
}

export function emailNote(args: { title: string; text: string; accent?: EmailColor }): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${EMAIL_COLORS.SOFT};border:1px solid ${EMAIL_COLORS.LINE};border-radius:16px">
    <tr>
      <td width="4" style="background:${args.accent ?? EMAIL_COLORS.INK};border-radius:16px 0 0 16px;font-size:0;line-height:0">&nbsp;</td>
      <td style="padding:18px 20px">
        <p style="margin:0 0 5px;font-family:${EMAIL_FONT};font-size:16px;font-weight:700;color:${EMAIL_COLORS.INK}">${escapeHtml(args.title)}</p>
        <p style="margin:0;font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;color:${EMAIL_COLORS.MUTED}">${escapeHtml(args.text)}</p>
      </td>
    </tr>
  </table>`;
}

export function emailStatPanel(
  items: readonly { value: string | number; label: string }[],
): string {
  if (items.length === 0) return '';
  const cells = items
    .map((item, index) => {
      const value =
        typeof item.value === 'number' ? item.value.toLocaleString('fr-FR') : item.value;
      return `<td width="${100 / items.length}%" valign="top" style="padding:20px 18px;${index > 0 ? `border-left:1px solid ${EMAIL_COLORS.LINE};` : ''}">
        <p style="margin:0;font-family:${EMAIL_FONT};font-size:34px;font-weight:800;line-height:1;letter-spacing:-1px;color:${EMAIL_COLORS.INK}">${escapeHtml(value)}</p>
        <p style="margin:10px 0 0;font-family:${EMAIL_FONT};font-size:14px;font-weight:700;line-height:1.4;letter-spacing:1.1px;text-transform:uppercase;color:${EMAIL_COLORS.MUTED}">${escapeHtml(item.label)}</p>
      </td>`;
    })
    .join('');

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="stat-panel" style="background:${EMAIL_COLORS.SOFT};border:1px solid ${EMAIL_COLORS.LINE};border-radius:16px"><tr>${cells}</tr></table>`;
}

export function emailKeyValueTable(
  rows: readonly { label: string; value: string | number }[],
): string {
  if (rows.length === 0) return '';
  const body = rows
    .map((row) => {
      const value = typeof row.value === 'number' ? row.value.toLocaleString('fr-FR') : row.value;
      return `<tr>
        <td style="padding:12px;border-bottom:1px solid ${EMAIL_COLORS.LINE};font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.MUTED}">${escapeHtml(row.label)}</td>
        <td align="right" style="padding:12px;border-bottom:1px solid ${EMAIL_COLORS.LINE};font-family:${EMAIL_FONT};font-size:16px;font-weight:700;color:${EMAIL_COLORS.INK}">${escapeHtml(value)}</td>
      </tr>`;
    })
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${body}</table>`;
}

export function emailParagraph(text: string): string {
  return `<p style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.6;color:${EMAIL_COLORS.INK}">${escapeHtml(text)}</p>`;
}

export function emailMutedParagraph(text: string): string {
  return `<p style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;color:${EMAIL_COLORS.MUTED}">${escapeHtml(text)}</p>`;
}

function emailFooter(footer: EmailFooter, logoUrl: string): string {
  if (footer.type === 'none') return '';

  const brandTitle = `${BRAND_TITLE.charAt(0).toLowerCase()}${BRAND_TITLE.slice(1)}`;
  const logo = `<img src="${escapeHtml(assertEmailUrl(logoUrl, WEB_URL_PROTOCOLS))}" width="24" height="24" alt="" role="presentation" style="display:block;width:24px;height:24px;border-radius:7px;margin:0 auto 12px">`;
  const brand = `<p style="margin:0 0 2px;font-family:${EMAIL_FONT};font-size:14px;font-weight:600;color:${EMAIL_COLORS.INK}">Suppernote, ${escapeHtml(brandTitle)}</p>
    <p style="margin:0 0 10px;font-family:${EMAIL_FONT};font-size:14px;font-style:italic;color:${EMAIL_COLORS.MUTED}">${escapeHtml(BRAND_SLOGAN)}</p>`;

  let content = `${logo}${brand}`;
  if (footer.type === 'account') {
    const dashboardUrl = assertEmailUrl(
      process.env.DASHBOARD_URL ?? 'https://suppernote.com',
      WEB_URL_PROTOCOLS,
    ).replace(/\/+$/, '');
    content += `<p style="margin:0 0 10px;font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;color:${EMAIL_COLORS.MUTED}">Vous recevez cet e-mail parce que vous avez un compte Suppernote pour ${escapeHtml(footer.restaurantName)}.</p>
      <p style="margin:0;font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.MUTED}">
        <a href="${escapeHtml(`${dashboardUrl}/dashboard`)}" style="font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.MUTED};text-decoration:underline">Mon espace</a>
        &nbsp;·&nbsp;
        <a href="${escapeHtml(`${dashboardUrl}/dashboard/settings#settings-plan`)}" style="font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.MUTED};text-decoration:underline">Gérer mon abonnement</a>
      </p>`;
  } else {
    content += `<p style="margin:0 0 10px;font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;color:${EMAIL_COLORS.MUTED}">Cet e-mail vous a été envoyé par ${escapeHtml(footer.restaurantName)} via Suppernote.</p>`;
    if (footer.unsubscribeUrl && footer.unsubscribeLabel) {
      content += `<p style="margin:0;font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.MUTED}"><a href="${escapeHtml(assertEmailUrl(footer.unsubscribeUrl, WEB_URL_PROTOCOLS))}" style="font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.MUTED};text-decoration:underline">${escapeHtml(footer.unsubscribeLabel)}</a></p>`;
    }
  }

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
    <tr><td align="center" style="padding:28px 16px 0">${content}</td></tr>
  </table>`;
}

export function emailLayout(args: {
  title: string;
  preheader?: string;
  hero: string;
  body: string;
  footer: EmailFooter;
  logoUrl?: string;
}): string {
  const logoUrl = args.logoUrl ?? DEFAULT_LOGO_URL;
  const preheader = args.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-family:${EMAIL_FONT};font-size:16px">${escapeHtml(args.preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>`
    : '';
  const footer = emailFooter(args.footer, logoUrl);

  const responsiveStyle = `<style>
@media screen and (max-width: 479px) {
  .stat-panel { width: 100% !important; }
  .stat-panel td {
    display: block !important;
    width: 100% !important;
    box-sizing: border-box !important;
    border-left: none !important;
    border-top: 1px solid ${EMAIL_COLORS.LINE} !important;
    padding: 16px 18px !important;
  }
  .stat-panel td:first-child { border-top: none !important; }
}
</style>`;

  return `<!doctype html>
<html lang="fr">
<!-- suppernote-email-layout:v1 -->
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(args.title)}</title>
  ${responsiveStyle}
</head>
<body style="margin:0;padding:0;background:${EMAIL_COLORS.PAGE};font-family:${EMAIL_FONT};font-size:16px">
  ${preheader}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${EMAIL_COLORS.PAGE}">
    <tr><td align="center" style="padding:28px 12px 40px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${EMAIL_COLORS.CARD};border-radius:24px;overflow:hidden;border:1px solid ${EMAIL_COLORS.LINE}">
        ${args.hero}
        <tr><td style="padding:32px 32px 36px">
          ${args.body}
        </td></tr>
      </table>
      ${footer}
    </td></tr>
  </table>
</body>
</html>`;
}
