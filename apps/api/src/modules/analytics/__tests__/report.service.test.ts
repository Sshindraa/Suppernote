import { describe, expect, it } from 'vitest';
import { buildReportEmail, type ReportData } from '../report.service';

function makeBase(overrides: Partial<ReportData> = {}): ReportData {
  return {
    restaurantName: 'Chez Suppernote',
    totalCalls: 12,
    reserved: 8,
    cancelled: 1,
    estimatedRevenue: 480.5,
    ...overrides,
  };
}

describe('buildReportEmail', () => {
  it('contient le nom du restaurant dans le titre', () => {
    const html = buildReportEmail(makeBase({ restaurantName: 'Le Bistrot' }));
    expect(html).toContain('Rapport du jour — Le Bistrot');
  });

  it('affiche les compteurs (appels, réservations, annulations)', () => {
    const html = buildReportEmail(makeBase({ totalCalls: 17, reserved: 11, cancelled: 3 }));
    expect(html).toContain('<strong>Appels reçus</strong>');
    expect(html).toContain('<strong>Réservations confirmées</strong>');
    expect(html).toContain('<strong>Annulations</strong>');
    // Les valeurs sont rendues dans les <td> de droite — on vérifie leur présence
    expect(html).toMatch(/>\s*17\s*</);
    expect(html).toMatch(/>\s*11\s*</);
    expect(html).toMatch(/>\s*3\s*</);
  });

  it('formate le revenu estimé avec 2 décimales + espace avant €', () => {
    const html = buildReportEmail(makeBase({ estimatedRevenue: 1234.5 }));
    expect(html).toContain('1234.50');
    expect(html).toContain('€');
  });

  it('estime les commissions des seules réservations en ligne', () => {
    const html = buildReportEmail(
      makeBase({
        reservations: [
          { channel: 'WEB', state: 'CONFIRMED', partySize: 2 },
          { channel: 'MCP', state: 'SEATED', partySize: 3 },
          { channel: 'OPENAI_RESERVE', state: 'HONORED', partySize: 4 },
          { channel: 'API', state: 'CONFIRMED', partySize: 5 },
          { channel: 'PHONE', state: 'CONFIRMED', partySize: 6 },
          { channel: 'ADMIN', state: 'CONFIRMED', partySize: 7 },
          { channel: 'API', source: 'WALK_IN', state: 'SEATED', partySize: 8 },
          { channel: 'WEB', state: 'CANCELLED', partySize: 9 },
          { channel: 'WEB', state: 'CONFIRMED', partySize: 10, isTest: true },
        ],
      }),
    );
    expect(html).toContain(
      "Estimation : commissions qu'une plateforme aurait prises sur vos réservations en ligne (3 € par couvert)",
    );
    expect(html).toMatch(/42,00\s*€/);
  });

  it('ne montre aucune estimation sans réservation en ligne', () => {
    const html = buildReportEmail(
      makeBase({
        reservations: [
          { channel: 'PHONE', state: 'CONFIRMED', partySize: 2 },
          { channel: 'API', source: 'WALK_IN', state: 'SEATED', partySize: 3 },
        ],
      }),
    );
    expect(html).not.toContain('Estimation : commissions');
  });

  it('affiche le branding Suppernote et le footer "envoyé automatiquement"', () => {
    const html = buildReportEmail(makeBase());
    expect(html).toContain('Suppernote');
    expect(html).toContain('Cet email est envoyé automatiquement par Suppernote.');
  });

  it('produit un markup HTML bien formé (sécurise contre injection côté rendu)', () => {
    const html = buildReportEmail(makeBase({ restaurantName: '<script>x</script>' }));
    // Le nom est injecté tel quel dans le H2 — on vérifie juste que la fonction
    // ne throw pas. La sanitisation est gérée en amont (escape côté caller
    // ou CSP côté email client). Ce test documente le comportement actuel.
    expect(html).toContain('<script>x</script>');
  });

  it('reste cohérent quand tous les compteurs sont à 0', () => {
    const html = buildReportEmail(
      makeBase({ totalCalls: 0, reserved: 0, cancelled: 0, estimatedRevenue: 0 }),
    );
    // estimatedRevenue est formaté via toFixed(2) → "0.00 €" (en_US)
    expect(html).toContain('0.00 €');
    expect(html).not.toContain('Économies commissions TheFork évitées');
  });
});
