import { describe, expect, it } from 'vitest';
import {
  buildEmptyDayNudgeEmail,
  buildLegacyReportEmail,
  buildReportEmail,
  buildReportSummary,
  type LegacyReportData,
  type ReportData,
} from '../report.service';

function makeReport(overrides: Partial<ReportData> = {}): ReportData {
  return {
    restaurantName: 'Chez Suppernote',
    answeredCalls: 12,
    reserved: 7,
    cancelled: 2,
    estimatedRevenue: 480.5,
    totalCouverts: 21,
    ...overrides,
  };
}

describe('buildReportSummary', () => {
  it('formule le résumé 12/7 sans le nom du restaurant', () => {
    expect(buildReportSummary(12, 7)).toBe("12 appels décrochés aujourd'hui, 7 tables réservées");
  });

  it('gère les singuliers et omet les réservations à zéro', () => {
    expect(buildReportSummary(1, 1)).toBe("1 appel décroché aujourd'hui, 1 table réservée");
    expect(buildReportSummary(1, 0)).toBe("1 appel décroché aujourd'hui");
  });
});

describe('buildReportEmail', () => {
  it('place le résumé exact en première ligne puis les métriques honnêtes', () => {
    const html = buildReportEmail(makeReport());

    expect(html).toContain("<h2>12 appels décrochés aujourd'hui, 7 tables réservées</h2>");
    expect(html.indexOf('<h2>')).toBeLessThan(html.indexOf('<table'));
    expect(html).toContain('Chez Suppernote');
    expect(html).toContain('<strong>Appels décrochés</strong>');
    expect(html).toContain('<strong>Réservations confirmées</strong>');
    expect(html).toContain('<strong>Annulations</strong>');
    expect(html).toContain('<strong>CA estimé</strong>');
    expect(html).toContain('<strong>Couverts</strong>');
    expect(html).toContain('480,50');
    expect(html).toContain('21');
    expect(html).not.toContain('TheFork');
    expect(html).not.toContain('commissions');
  });

  it('échappe et normalise le nom du restaurant', () => {
    const html = buildReportEmail(makeReport({ restaurantName: '  Le <Bistro> & Cie  ' }));

    expect(html).toContain('Le &lt;Bistro&gt; &amp; Cie');
    expect(html).not.toContain('<Bistro>');
  });

  it('omet la ligne de CA estimé quand elle est nulle et n’affiche pas zéro réservation', () => {
    const html = buildReportEmail(
      makeReport({ answeredCalls: 1, reserved: 0, estimatedRevenue: 0, totalCouverts: 0 }),
    );

    expect(html).toContain("<h2>1 appel décroché aujourd'hui</h2>");
    expect(html).not.toContain('0 table');
    expect(html).not.toContain('<strong>CA estimé</strong>');
    expect(html).toContain('<strong>Couverts</strong>');
  });
});

describe('buildLegacyReportEmail', () => {
  it('conserve l’estimation de commissions héritée pour les réservations en ligne éligibles', () => {
    const report: LegacyReportData = {
      restaurantName: 'Chez Suppernote',
      totalCalls: 2,
      reserved: 1,
      cancelled: 0,
      estimatedRevenue: 30,
      reservations: [{ channel: 'WEB', source: 'WEBSITE', state: 'CONFIRMED', partySize: 2 }],
    };
    const html = buildLegacyReportEmail(report);

    expect(html).toContain(
      "Estimation : commissions qu'une plateforme aurait prises sur vos réservations en ligne",
    );
    expect(html).toMatch(/6,00\s?€/);
  });
});

describe('buildEmptyDayNudgeEmail', () => {
  it('explique le renvoi d’appel et propose les deux voies d’aide sans chiffre', () => {
    const html = buildEmptyDayNudgeEmail('https://dashboard.suppernote.com/dashboard/settings');

    expect(html).toContain("<h2>Aucun appel reçu aujourd'hui</h2>");
    expect(html).toContain("Le renvoi d'appel n'est probablement pas encore actif");
    expect(html).toContain('href="https://dashboard.suppernote.com/dashboard/settings"');
    expect(html).toContain('répondez à cet e-mail');
    const visibleText = html.replace(/<[^>]+>/g, ' ');
    expect(visibleText).not.toMatch(/\d/);
  });
});
