import { THEFORK_COMMISSION_PER_PAX } from '@suppernote/config';
import { estimateOnlineCommissions } from './commission-estimate';

export interface ReportData {
  restaurantName: string;
  totalCalls: number;
  reserved: number;
  cancelled: number;
  estimatedRevenue: number;
  totalCouverts?: number;
  reservations?: Parameters<typeof estimateOnlineCommissions>[0];
}

export function buildReportEmail(data: ReportData): string {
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
      <h2>Rapport du jour — ${data.restaurantName}</h2>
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
