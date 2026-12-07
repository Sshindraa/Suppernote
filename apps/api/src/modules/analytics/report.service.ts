import { THEFORK_COMMISSION_PER_PAX } from '@suppernote/config';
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function reportRow(label: string, value: string): string {
  return `
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5;">
            <strong>${label}</strong>
          </td>
          <td style="padding: 12px; border-bottom: 1px solid #e5e5e5; text-align: right;">
            ${value}
          </td>
        </tr>`;
}

export function buildReportEmail(data: ReportData): string {
  const restaurantName = escapeHtml(normalizeRestaurantName(data.restaurantName));
  const revenueRow =
    data.estimatedRevenue > 0
      ? reportRow(
          'CA estimé',
          `${data.estimatedRevenue.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`,
        )
      : '';

  return `
    <div style="font-family: system-ui, sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>${buildReportSummary(data.answeredCalls, data.reserved)}</h2>
      <p><strong>${restaurantName}</strong></p>
      <table style="width: 100%; border-collapse: collapse;">
        ${reportRow('Appels décrochés', String(data.answeredCalls))}
        ${reportRow('Réservations confirmées', String(data.reserved))}
        ${reportRow('Annulations', String(data.cancelled))}
        ${revenueRow}
        ${reportRow('Couverts', String(data.totalCouverts))}
      </table>
      <p style="color: #737373; font-size: 12px; margin-top: 24px;">
        Cet email est envoyé automatiquement par Suppernote.
      </p>
    </div>
  `;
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
