export interface ReportData {
  restaurantName: string;
  totalCalls: number;
  reserved: number;
  cancelled: number;
  estimatedRevenue: number;
  totalCouverts?: number;
}

export function buildReportEmail(data: ReportData): string {
  return `
    <div style="font-family: system-ui, sans-serif; max-width: 480px; margin: 0 auto;">
      <h1 style="color: #16a34a;">Suppernote</h1>
      <h2>Rapport du jour — ${data.restaurantName}</h2>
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
