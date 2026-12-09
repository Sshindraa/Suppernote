import { THEFORK_COMMISSION_PER_PAX } from '@suppernote/config';
import {
  emailButton,
  emailHero,
  emailKeyValueTable,
  emailLayout,
  emailStatPanel,
  escapeHtml,
} from '../../shared/email/layout';
import { estimateOnlineCommissions } from './commission-estimate';

export interface ReportData {
  restaurantName: string;
  answeredCalls: number;
  reserved: number;
  cancelled: number;
  estimatedRevenue: number;
  totalCouverts: number;
}

export interface LegacyReportData {
  restaurantName: string;
  totalCalls: number;
  reserved: number;
  cancelled: number;
  estimatedRevenue: number;
  reservations?: Parameters<typeof estimateOnlineCommissions>[0];
}

export function normalizeRestaurantName(value: string): string {
  return value.trim().replace(/\s+/g, ' ') || 'Restaurant';
}

export function buildReportSummary(answeredCalls: number, reserved: number): string {
  if (answeredCalls === 0) return "aucun appel reçu aujourd'hui";

  const calls = `${answeredCalls} appel${answeredCalls === 1 ? '' : 's'} décroché${answeredCalls === 1 ? '' : 's'} aujourd'hui`;
  if (reserved === 0) return calls;

  const reservations = `${reserved} table${reserved === 1 ? '' : 's'} réservée${reserved === 1 ? '' : 's'}`;
  return `${calls}, ${reservations}`;
}

export function buildReportEmail(data: ReportData): string {
  const restaurantName = normalizeRestaurantName(data.restaurantName);
  const summary = buildReportSummary(data.answeredCalls, data.reserved);
  const subject = `${restaurantName} : ${summary}`;
  const dashboardUrl = (process.env.DASHBOARD_URL ?? 'https://suppernote.com').replace(/\/+$/, '');
  const logoUrl = `${dashboardUrl}/apple-touch-icon.png`;
  const revenueRow =
    data.estimatedRevenue > 0
      ? [
          {
            label: 'CA estimé',
            value: `${data.estimatedRevenue.toLocaleString('fr-FR', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} €`,
          },
        ]
      : [];
  const rows = [
    { label: 'Appels décrochés', value: String(data.answeredCalls) },
    { label: 'Réservations confirmées', value: String(data.reserved) },
    { label: 'Annulations', value: String(data.cancelled) },
    ...revenueRow,
    { label: 'Couverts', value: String(data.totalCouverts) },
  ];
  const bigFigure =
    data.answeredCalls > 0
      ? emailStatPanel([{ value: String(data.answeredCalls), label: 'appels décrochés' }])
      : '';

  return emailLayout({
    title: subject,
    preheader: summary,
    hero: emailHero({
      logoUrl,
      badge: 'Rapport du soir',
      eyebrow: restaurantName,
      title: summary,
    }),
    body: [
      bigFigure,
      emailKeyValueTable(rows),
      emailButton({
        label: 'Ouvrir mon tableau de bord',
        href: `${dashboardUrl}/dashboard/analytics`,
      }),
    ].join(''),
    footer: { type: 'account', restaurantName },
    logoUrl,
  });
}

/** Keeps the pre-commercial email layout while the new flag is disabled. */
export function buildLegacyReportEmail(data: LegacyReportData): string {
  const restaurantName = escapeHtml(normalizeRestaurantName(data.restaurantName));
  const estimate = estimateOnlineCommissions(data.reservations ?? []);
  const savingsBlock =
    estimate > 0
      ? `
      <div style="background:#eff6ff;border-radius:8px;padding:16px;margin-bottom:24px">
        <div style="font-size:22px;font-weight:700;color:#1d4ed8">
          ${estimate.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}
        </div>
        <div style="color:#1e40af;font-size:14px">Estimation : commissions qu'une plateforme aurait prises sur vos réservations en ligne (${THEFORK_COMMISSION_PER_PAX} € par couvert)</div>
      </div>`
      : '';

  return `
    <div style="font-family: system-ui, sans-serif; max-width: 480px; margin: 0 auto;">
      <h1 style="color: #16a34a;">Suppernote</h1>
      <h2>Rapport du jour — ${restaurantName}</h2>
      ${savingsBlock}
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5;">
            <strong>Appels reçus</strong>
          </td>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5; text-align: right;">
            ${data.totalCalls}
          </td>
        </tr>
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5;">
            <strong>Réservations confirmées</strong>
          </td>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5; text-align: right;">
            ${data.reserved}
          </td>
        </tr>
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5;">
            <strong>Annulations</strong>
          </td>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5; text-align: right;">
            ${data.cancelled}
          </td>
        </tr>
        <tr>
          <td style="padding: 12px;">
            <strong>Revenu estimé</strong>
          </td>
          <td style="padding: 12px; text-align: right;">
            ${data.estimatedRevenue.toFixed(2)} €
          </td>
        </tr>
      </table>
      <p style="color: #737373; font-size: 12px; margin-top: 24px;">
        Cet email est envoyé automatiquement par Suppernote.
      </p>
    </div>
  `;
}

export function buildEmptyDayNudgeEmail(dashboardSettingsUrl: string): string {
  return `
    <div style="font-family: system-ui, sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Aucun appel reçu aujourd'hui</h2>
      <p>Le renvoi d'appel n'est probablement pas encore actif.</p>
      <p><a href="${escapeHtml(dashboardSettingsUrl)}">Vérifier le renvoi d'appel dans vos réglages</a></p>
      <p>Pour obtenir de l'aide, répondez à cet e-mail.</p>
    </div>
  `;
}
