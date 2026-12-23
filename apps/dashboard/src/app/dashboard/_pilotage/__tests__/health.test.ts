import { describe, expect, it } from 'vitest';
import {
  HEALTH_PERIOD_CAPTION,
  VARIATION_UNAVAILABLE_NOTE,
  analyticsHasActivity,
  buildCallReservationsIndicator,
  buildHealthIndicatorRows,
  computeVariation,
  formatAggregateEUR,
  formatVariation,
  readAnalytics,
  readChannels,
  readHealthTotals,
  type HealthTotals,
} from '../health';

const TOTALS: HealthTotals = {
  calls: 140,
  reservations: 89,
  covers: 235,
  revenue: 10105,
  callReservations: 50,
};

describe('health — lecture défensive des réponses API', () => {
  it('lit /dashboard/stats quand tous les champs numériques sont présents', () => {
    expect(
      readHealthTotals({
        total_calls: 140,
        total_reservations: 89,
        covers: 235,
        estimated_revenue: 10105,
        call_reservations: 50,
      }),
    ).toEqual(TOTALS);
  });

  it('conserve call_reservations null sans inventer de zéro', () => {
    const totals = readHealthTotals({
      total_calls: 3,
      total_reservations: 0,
      covers: 0,
      estimated_revenue: 0,
      call_reservations: null,
    });
    expect(totals?.callReservations).toBeNull();
  });

  it('renvoie null pour une réponse incomplète ou mal formée (jamais des zéros)', () => {
    expect(readHealthTotals(null)).toBeNull();
    expect(readHealthTotals({})).toBeNull();
    expect(readHealthTotals({ total_reservations: 2, covers: 4 })).toBeNull();
    expect(
      readHealthTotals({
        total_calls: '3',
        total_reservations: 0,
        covers: 0,
        estimated_revenue: 0,
      }),
    ).toBeNull();
  });

  it('lit /dashboard/analytics uniquement si chaque point est numérique', () => {
    const points = [{ label: 'lun. 21', calls: 1, reservations: 2, covers: 4, revenue: 180 }];
    expect(readAnalytics({ data: points })).toEqual(points);
    expect(readAnalytics({ data: [{ ...points[0], covers: null }] })).toBeNull();
    expect(readAnalytics({})).toBeNull();
    expect(readAnalytics({ data: 'nope' })).toBeNull();
  });

  it('lit by_channel en ignorant les canaux inconnus', () => {
    expect(
      readChannels({
        by_channel: [
          { channel: 'phone', reservations: 2, covers: 5 },
          { channel: 'inconnu', reservations: 9, covers: 9 },
          { channel: 'ai', reservations: 'x', covers: 1 },
        ],
      }),
    ).toEqual([{ channel: 'phone', reservations: 2, covers: 5 }]);
    expect(readChannels(null)).toEqual([]);
  });
});

describe('health — variations', () => {
  it('calcule une variation en pourcentage arrondie au dixième', () => {
    expect(computeVariation(112, 100)).toEqual({ available: true, percent: 12 });
    expect(computeVariation(96.6, 100)).toEqual({ available: true, percent: -3.4 });
    expect(computeVariation(100, 100)).toEqual({ available: true, percent: 0 });
    expect(computeVariation(1, 3)).toEqual({ available: true, percent: -66.7 });
  });

  it('neutralise une base zéro (aucun pourcentage, jamais +∞)', () => {
    expect(computeVariation(5, 0)).toEqual({ available: false, reason: 'base-zero' });
    expect(computeVariation(0, 0)).toEqual({ available: false, reason: 'base-zero' });
  });

  it('neutralise une donnée absente ou non numérique', () => {
    expect(computeVariation(5, null)).toEqual({ available: false, reason: 'no-data' });
    expect(computeVariation(null, 5)).toEqual({ available: false, reason: 'no-data' });
    expect(computeVariation(Number.NaN, 5)).toEqual({ available: false, reason: 'no-data' });
    expect(computeVariation(5, Number.POSITIVE_INFINITY)).toEqual({
      available: false,
      reason: 'no-data',
    });
  });

  it('neutralise deux périodes non comparables', () => {
    expect(computeVariation(112, 100, { comparable: false })).toEqual({
      available: false,
      reason: 'not-comparable',
    });
  });

  it('formate avec signe et espace insécable, rien quand la variation est neutralisée', () => {
    expect(formatVariation({ available: true, percent: 12 })).toBe('+12\u00A0%');
    expect(formatVariation({ available: true, percent: -3.4 })).toBe('−3,4\u00A0%');
    expect(formatVariation({ available: true, percent: 0 })).toBe('0\u00A0%');
    expect(formatVariation({ available: false, reason: 'base-zero' })).toBeNull();
    expect(formatVariation({ available: false, reason: 'no-data' })).toBeNull();
  });
});

describe('health — indicateurs de niveau 1', () => {
  it('porte les libellés exacts du dictionnaire', () => {
    const rows = buildHealthIndicatorRows(TOTALS);
    expect(rows.map((row) => row.label)).toEqual([
      'Réservations prises',
      'Couverts réservés',
      'CA estimé',
    ]);
    expect(rows.map((row) => row.value)).toEqual(['89', '235', formatAggregateEUR(10105)]);
    expect(rows[2].value).toMatch(/^10[\u00A0\u202F]105\u00A0€$/);
    expect(rows[0].caption).toBe('créées sur la période');
    expect(rows[1].caption).toContain('des réservations prises');
    expect(rows[2].caption).toContain('/ réservation');
    expect(rows.every((row) => row.historyHref === '/dashboard/reservations')).toBe(true);
  });

  it('distingue réservations créées et réservations prévues dans les définitions', () => {
    const rows = buildHealthIndicatorRows(TOTALS);
    expect(rows[0].description).toContain('créées');
    expect(rows[0].description).toContain('prévues pendant la période');
    expect(rows[0].description).not.toMatch(/CA encaissé/);
    expect(rows[1].description).toContain('pas le nombre de couverts attendus au service du jour');
    expect(rows[2].description).toContain('ni les encaissements');
    expect(rows[2].description).not.toMatch(/\bCA\b(?! estimé)/);
  });

  it('neutralise les variations sans période précédente fiable', () => {
    const rows = buildHealthIndicatorRows(TOTALS, null);
    expect(rows.every((row) => !row.variation.available)).toBe(true);
    expect(rows[0].variation).toEqual({ available: false, reason: 'no-data' });
    expect(VARIATION_UNAVAILABLE_NOTE).toBe('Comparaison avec la période précédente indisponible.');
  });

  it('calcule les variations quand une période précédente est fournie', () => {
    const previous: HealthTotals = {
      calls: 120,
      reservations: 80,
      covers: 220,
      revenue: 9000,
      callReservations: 40,
    };
    const rows = buildHealthIndicatorRows(TOTALS, previous);
    expect(rows.map((row) => formatVariation(row.variation))).toEqual([
      '+11,3\u00A0%',
      '+6,8\u00A0%',
      '+12,3\u00A0%',
    ]);
  });

  it('neutralise uniquement la ligne dont la base précédente est zéro', () => {
    const previous: HealthTotals = {
      calls: 0,
      reservations: 0,
      covers: 0,
      revenue: 0,
      callReservations: 0,
    };
    const rows = buildHealthIndicatorRows(TOTALS, previous);
    expect(rows.map((row) => row.variation)).toEqual([
      { available: false, reason: 'base-zero' },
      { available: false, reason: 'base-zero' },
      { available: false, reason: 'base-zero' },
    ]);
  });

  it('gère un total à zéro sans division par zéro', () => {
    const zero: HealthTotals = {
      calls: 0,
      reservations: 0,
      covers: 0,
      revenue: 0,
      callReservations: 0,
    };
    const rows = buildHealthIndicatorRows(zero);
    expect(rows.map((row) => row.value)).toEqual(['0', '0', formatAggregateEUR(0)]);
    expect(rows[1].caption).toBe('des réservations prises sur la période');
    expect(rows[2].caption).toBe('sur la période');
  });
});

describe('health — indicateur téléphone et utilitaires', () => {
  it('conserve la définition de « Réservations téléphone »', () => {
    const indicator = buildCallReservationsIndicator(TOTALS);
    expect(indicator.value).toBe('50');
    expect(indicator.caption).toBe('sur 140 appels reçus');
    expect(indicator.description).toContain('une absence de réservation ne signifie pas un échec');
  });

  it('affiche — et « donnée indisponible » quand call_reservations est null', () => {
    const indicator = buildCallReservationsIndicator({ ...TOTALS, callReservations: null });
    expect(indicator.value).toBe('—');
    expect(indicator.caption).toBe('donnée indisponible');
  });

  it('formate les montants agrégés sans centimes et sans € orphelin', () => {
    const formatted = formatAggregateEUR(10105);
    expect(formatted).toMatch(/^10[\u00A0\u202F]105\u00A0€$/);
    expect(formatAggregateEUR(null)).toBe('—');
  });

  it('détecte l’absence d’activité dans une série analytics', () => {
    expect(
      analyticsHasActivity([
        { label: 'lun. 21', calls: 0, reservations: 0, covers: 0, revenue: 0 },
      ]),
    ).toBe(false);
    expect(
      analyticsHasActivity([
        { label: 'lun. 21', calls: 1, reservations: 0, covers: 0, revenue: 0 },
      ]),
    ).toBe(true);
  });

  it('porte les libellés de période attendus', () => {
    expect(HEALTH_PERIOD_CAPTION['7d']).toBe('7 derniers jours');
    expect(HEALTH_PERIOD_CAPTION['30d']).toBe('30 derniers jours');
    expect(HEALTH_PERIOD_CAPTION.today).toBe('Aujourd’hui');
  });
});
