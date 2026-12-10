import { BRAND_SLOGAN, BRAND_TITLE } from '@suppernote/shared';
import { escapeHtml } from '../../shared/email/layout';

/**
 * Habillage « bleu-gris » de suppernote.com pour le rapport du soir (palette de
 * `apps/dashboard/src/app/brand-palette.css`, en hex : les clients mail gèrent mal `hsl`).
 * Local à ce module : `shared/email/layout.ts` reste inchangé pour les autres e-mails.
 */
const C = {
  NIGHT: '#18253a', // 216 42% 16%
  NIGHT_DEEP: '#0f1724', // 216 43% 10%
  SLATE: '#547296', // 213 28% 46%
  MIST: '#a2b6cd', // 212 30% 72%
  PALE: '#e4ebf1', // 210 30% 92%
  CARD: '#ffffff',
} as const;

const SANS =
  "-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
// Fraunces n'est pas servie aux clients mail : repli serif système.
const SERIF = "Fraunces,Georgia,'Times New Roman',serif";

/** Apostrophe typographique pour le texte affiché (l'objet du mail reste inchangé). */
export const typo = (text: string): string => text.replace(/'/g, '’');

export function themedKeyValueTable(rows: readonly { label: string; value: string }[]): string {
  const body = rows
    .map(
      (row) => `<tr>
        <td style="padding:14px 0;border-bottom:1px solid ${C.PALE};font-family:${SANS};font-size:15px;color:${C.SLATE}">${escapeHtml(typo(row.label))}</td>
        <td align="right" style="padding:14px 0;border-bottom:1px solid ${C.PALE};font-family:${SANS};font-size:16px;font-weight:700;color:${C.NIGHT}">${escapeHtml(row.value)}</td>
      </tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${body}</table>`;
}

export function themedParagraph(text: string): string {
  return `<p style="margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:1.6;color:${C.NIGHT}">${escapeHtml(typo(text))}</p>`;
}

/** `href` doit déjà être une URL http(s) absolue validée par l'appelant. */
export function themedButton(label: string, href: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px">
    <tr><td align="center" bgcolor="${C.NIGHT}" style="background:${C.NIGHT};border-radius:999px">
      <a href="${escapeHtml(href)}" style="display:block;padding:16px 24px;font-family:${SANS};font-size:16px;font-weight:700;color:${C.CARD};text-decoration:none;border-radius:999px;text-align:center">${escapeHtml(typo(label))}&nbsp;&nbsp;&rarr;</a>
    </td></tr>
  </table>`;
}

export function themedLayout(args: {
  title: string;
  preheader?: string;
  heading: string;
  restaurantName?: string;
  body: string;
  logoUrl: string;
  accountFooter?: { restaurantName: string; dashboardUrl: string };
}): string {
  const brandTitle = `${BRAND_TITLE.charAt(0).toLowerCase()}${BRAND_TITLE.slice(1)}`;
  const preheader = args.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-family:${SANS};font-size:16px">${escapeHtml(args.preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>`
    : '';
  const restaurant = args.restaurantName
    ? `<p style="margin:36px 0 8px;font-family:${SANS};font-size:16px;color:${C.MIST}">${escapeHtml(args.restaurantName)}</p>`
    : '<div style="height:36px;line-height:36px;font-size:0">&nbsp;</div>';
  const account = args.accountFooter
    ? `<p style="margin:0 0 10px;font-family:${SANS};font-size:14px;line-height:1.6;color:${C.SLATE}">Vous recevez cet e-mail parce que vous avez un compte Suppernote pour ${escapeHtml(args.accountFooter.restaurantName)}.</p>
      <p style="margin:0;font-family:${SANS};font-size:14px;color:${C.SLATE}"><a href="${escapeHtml(`${args.accountFooter.dashboardUrl}/dashboard`)}" style="color:${C.SLATE};text-decoration:underline">Mon espace</a>&nbsp;·&nbsp;<a href="${escapeHtml(`${args.accountFooter.dashboardUrl}/dashboard/settings#settings-plan`)}" style="color:${C.SLATE};text-decoration:underline">Gérer mon abonnement</a></p>`
    : '';

  return `<!doctype html>
<html lang="fr">
<!-- suppernote-email-layout:v1 -->
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(args.title)}</title>
</head>
<body style="margin:0;padding:0;background:${C.PALE};font-family:${SANS};font-size:16px">
  ${preheader}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.PALE}">
    <tr><td align="center" style="padding:28px 12px 40px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${C.CARD};border-radius:24px;overflow:hidden;border:1px solid ${C.MIST}">
        <tr><td bgcolor="${C.NIGHT}" style="background:${C.NIGHT};background-image:linear-gradient(160deg,${C.NIGHT} 0%,${C.NIGHT_DEEP} 100%);padding:26px 32px 34px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
            <td valign="middle">
              <img src="${escapeHtml(args.logoUrl)}" width="36" height="36" alt="Suppernote" style="display:inline-block;width:36px;height:36px;border-radius:10px;vertical-align:middle">
              <span style="padding-left:12px;font-family:${SERIF};font-size:20px;font-weight:600;color:${C.PALE};vertical-align:middle">Suppernote</span>
            </td>
            <td align="right" valign="middle"><span style="font-family:${SANS};font-size:14px;color:${C.MIST}">Rapport du soir</span></td>
          </tr></table>
          ${restaurant}
          <h1 style="margin:0;font-family:${SERIF};font-size:28px;font-weight:600;line-height:1.25;color:${C.PALE}">${escapeHtml(typo(args.heading))}</h1>
        </td></tr>
        <tr><td style="padding:24px 32px 36px">${args.body}</td></tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
        <tr><td align="center" style="padding:28px 16px 0">
          <p style="margin:0 0 2px;font-family:${SANS};font-size:14px;font-weight:600;color:${C.NIGHT}">Suppernote, ${escapeHtml(brandTitle)}</p>
          <p style="margin:0 0 10px;font-family:${SERIF};font-size:14px;font-style:italic;color:${C.SLATE}">${escapeHtml(BRAND_SLOGAN)}</p>
          ${account}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
