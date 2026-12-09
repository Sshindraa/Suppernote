import { describe, expect, it } from 'vitest';
import { assertEmailDocument } from '../../../shared/email/__tests__/assert-email-document';
import {
  buildEmptyDayNudgeEmail,
  buildLegacyReportEmail,
  buildReportEmail,
  buildReportSummary,
  type LegacyReportData,
  type ReportData,
} from '../report.service';

function dashboardUrl(): string {
  return (process.env.DASHBOARD_URL ?? 'https://suppernote.com').replace(/\/+$/, '');
}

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
  it('place le résumé exact dans le hero puis les métriques honnêtes', () => {
    const html = buildReportEmail(makeReport());

    assertEmailDocument(html, 'rapport-du-soir');
    expect(html).toMatch(/<h1[^>]*>12 appels décrochés aujourd’hui, 7 tables réservées<\/h1>/);
    expect(html.indexOf('12 appels décrochés aujourd’hui, 7 tables réservées')).toBeLessThan(
      html.indexOf('Appels décrochés</td>'),
    );
    expect(html).toContain('Chez Suppernote');
    expect(html).toContain('Appels décrochés</td>');
    expect(html).toContain('Réservations confirmées</td>');
    expect(html).toContain('Annulations</td>');
    expect(html).toContain('CA estimé</td>');
    expect(html).toContain('Couverts</td>');
    const labelPositions = [
      'Appels décrochés</td>',
      'Réservations confirmées</td>',
      'Annulations</td>',
      'CA estimé</td>',
      'Couverts</td>',
    ].map((label) => html.indexOf(label));
    expect(labelPositions).toEqual([...labelPositions].sort((left, right) => left - right));
    expect(html).toContain('480,50');
    expect(html).toContain('>21</td>');
    expect(html).not.toContain('TheFork');
    expect(html).not.toContain('commissions');
  });

  it("porte l'en-tête de marque Suppernote et un seul bouton vers le tableau de bord", () => {
    const html = buildReportEmail(makeReport());

    expect(html).toContain('Rapport du soir');
    expect(html).toContain('>Suppernote</span>');
    expect(html).toMatch(/<img\b[^>]*\balt="Suppernote"[^>]*>/);
    expect(html).toContain('Ouvrir mon tableau de bord');
    expect(html.match(/Ouvrir mon tableau de bord/g)).toHaveLength(1);
    expect(html).toContain(`href="${dashboardUrl()}/dashboard/analytics"`);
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

    expect(html).toContain('1 appel décroché aujourd’hui');
    expect(html).not.toContain('0 table');
    expect(html).not.toContain('CA estimé');
    expect(html).toContain('Couverts</td>');
  });

  it('n’affiche pas le grand chiffre quand aucun appel n’a été décroché', () => {
    const html = buildReportEmail(makeReport({ answeredCalls: 0, reserved: 0 }));

    expect(html).not.toContain('appels décrochés');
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

describe('habillage bleu-gris', () => {
  it('utilise la palette du site, des titres serif et ni capitales espacées ni doublon', () => {
    const html = buildReportEmail(makeReport());

    expect(html).toContain('#18253a');
    expect(html).toContain('#e4ebf1');
    expect(html).toMatch(/<h1[^>]*font-family:Fraunces,Georgia,'Times New Roman',serif/);
    expect(html).not.toMatch(/text-transform:\s*uppercase|letter-spacing:\s*[1-9]/);
    expect(html).not.toMatch(/#0e0e0d|#efece6|hsl\(/i);
    expect(html.match(/>12</g)).toHaveLength(1); // seulement la ligne du tableau, plus de grand encadré
  });
});

describe('buildEmptyDayNudgeEmail', () => {
  it('explique le renvoi d’appel et propose les deux voies d’aide sans chiffre', () => {
    const html = buildEmptyDayNudgeEmail('https://dashboard.suppernote.com/dashboard/settings');

    assertEmailDocument(html, 'journée vide');
    expect(html).toMatch(/<h1[^>]*>Aucun appel reçu aujourd’hui<\/h1>/);
    expect(html).toContain('Le renvoi d’appel n’est probablement pas encore actif');
    expect(html).toContain('href="https://dashboard.suppernote.com/dashboard/settings"');
    expect(html).toContain('répondez à cet e-mail');
    const visibleText = html.replace(/<[^>]+>/g, ' ').replace(/&#?\w+;/g, ' ');
    expect(visibleText).not.toMatch(/\d/);
  });
});
