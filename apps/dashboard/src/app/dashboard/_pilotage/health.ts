import type { ReservationChannelStat } from '../ReservationChannels';

/**
 * Dimension 4 de Pilotage — « La santé de mon restaurant ».
 * Helpers purs : lecture défensive des réponses API, variations neutralisées quand elles ne sont pas
 * calculables, libellés et définitions conformes au dictionnaire des indicateurs.
 */

export type HealthPeriod = 'today' | '7d' | '30d';

export const DEFAULT_HEALTH_PERIOD: HealthPeriod = '7d';

export const HEALTH_PERIOD_OPTIONS: Array<{ value: HealthPeriod; label: string }> = [
  { value: 'today', label: 'Aujourd’hui' },
  { value: '7d', label: '7 jours' },
  { value: '30d', label: '30 jours' },
];

export const HEALTH_PERIOD_CAPTION: Record<HealthPeriod, string> = {
  today: 'Aujourd’hui',
  '7d': '7 derniers jours',
  '30d': '30 derniers jours',
};

export interface AnalyticsPoint {
  label: string;
  calls: number;
  reservations: number;
  covers: number;
  revenue: number;
}

export interface DashboardStatsResponse {
  period?: string;
  total_calls?: number;
  total_reservations?: number;
  covers?: number;
  call_reservations?: number | null;
  estimated_revenue?: number;
  by_channel?: ReservationChannelStat[];
}

export interface HealthTotals {
  calls: number;
  reservations: number;
  covers: number;
  revenue: number;
  callReservations: number | null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Lit `/dashboard/stats`. Une réponse incomplète ou mal formée ne devient jamais des zéros :
 * elle renvoie `null` pour que l'écran affiche « indicateurs indisponibles ».
 */
export function readHealthTotals(stats: unknown): HealthTotals | null {
  if (!stats || typeof stats !== 'object') return null;
  const record = stats as Record<string, unknown>;
  if (
    !isFiniteNumber(record.total_calls) ||
    !isFiniteNumber(record.total_reservations) ||
    !isFiniteNumber(record.covers) ||
    !isFiniteNumber(record.estimated_revenue)
  ) {
    return null;
  }
  return {
    calls: record.total_calls,
    reservations: record.total_reservations,
    covers: record.covers,
    revenue: record.estimated_revenue,
    callReservations: isFiniteNumber(record.call_reservations) ? record.call_reservations : null,
  };
}

/** Lit `/dashboard/analytics` : tous les points doivent porter des nombres finis, sinon `null`. */
export function readAnalytics(payload: unknown): AnalyticsPoint[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = (payload as Record<string, unknown>).data;
  if (!Array.isArray(data)) return null;
  const points: AnalyticsPoint[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') return null;
    const point = item as Record<string, unknown>;
    if (
      typeof point.label !== 'string' ||
      !isFiniteNumber(point.calls) ||
      !isFiniteNumber(point.reservations) ||
      !isFiniteNumber(point.covers) ||
      !isFiniteNumber(point.revenue)
    ) {
      return null;
    }
    points.push({
      label: point.label,
      calls: point.calls,
      reservations: point.reservations,
      covers: point.covers,
      revenue: point.revenue,
    });
  }
  return points;
}

const CHANNEL_KEYS = new Set(['phone', 'website', 'google', 'ai', 'team']);

/** Lit `by_channel` ; un canal inconnu ou mal formé est ignoré sans inventer de zéro. */
export function readChannels(stats: unknown): ReservationChannelStat[] {
  if (!stats || typeof stats !== 'object') return [];
  const raw = (stats as Record<string, unknown>).by_channel;
  if (!Array.isArray(raw)) return [];
  const channels: ReservationChannelStat[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.channel !== 'string' ||
      !CHANNEL_KEYS.has(row.channel) ||
      !isFiniteNumber(row.reservations) ||
      !isFiniteNumber(row.covers)
    ) {
      continue;
    }
    channels.push({
      channel: row.channel as ReservationChannelStat['channel'],
      reservations: row.reservations,
      covers: row.covers,
    });
  }
  return channels;
}

export type VariationUnavailableReason = 'no-data' | 'base-zero' | 'not-comparable';

export type Variation =
  | { available: true; percent: number }
  | { available: false; reason: VariationUnavailableReason };

/**
 * Variation en pourcentage entre deux valeurs. Neutralisée dès que le calcul serait impossible ou
 * trompeur : donnée absente, base nulle (division par zéro), périodes non comparables.
 */
export function computeVariation(
  current: number | null | undefined,
  previous: number | null | undefined,
  options: { comparable?: boolean } = {},
): Variation {
  if (options.comparable === false) return { available: false, reason: 'not-comparable' };
  if (!isFiniteNumber(current) || !isFiniteNumber(previous)) {
    return { available: false, reason: 'no-data' };
  }
  if (previous <= 0) return { available: false, reason: 'base-zero' };
  const percent = Math.round(((current - previous) / previous) * 1000) / 10;
  return { available: true, percent };
}

/** « +12 % », « −3,4 % », « 0 % » ; `null` quand la variation est neutralisée. */
export function formatVariation(variation: Variation): string | null {
  if (!variation.available) return null;
  const { percent } = variation;
  const sign = percent > 0 ? '+' : percent < 0 ? '−' : '';
  const value = Math.abs(percent).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  return `${sign}${value}\u00A0%`;
}

export const VARIATION_UNAVAILABLE_NOTE = 'Comparaison avec la période précédente indisponible.';

export const VARIATION_REASON_COPY: Record<VariationUnavailableReason, string> = {
  'no-data':
    'Les données de la période précédente ne sont pas exposées par les statistiques : aucune variation n’est calculée.',
  'base-zero':
    'La période précédente ne compte aucun élément : une variation en pourcentage serait trompeuse.',
  'not-comparable':
    'Les deux périodes ne sont pas comparables (durée ou historique différent) : aucune variation n’est affichée.',
};

export type HealthIndicatorKey = 'reservations' | 'covers' | 'revenue';

export interface HealthIndicatorRow {
  key: HealthIndicatorKey;
  label: string;
  value: string;
  caption: string;
  description: string;
  historyHref: string;
  variation: Variation;
}

const HISTORY_HREF = '/dashboard/reservations';

function formatAveragePartySize(covers: number, reservations: number): string {
  return (covers / reservations).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
}

function formatAverageRevenue(revenue: number, reservations: number): string {
  return formatAggregateEUR(Math.round(revenue / reservations));
}

/**
 * Les trois indicateurs de niveau 1. Définitions alignées sur `indicator-dictionary.md` :
 * réservations **créées** sur la période (pas prévues), couverts réservés, CA estimé uniquement.
 */
export function buildHealthIndicatorRows(
  totals: HealthTotals,
  previous?: HealthTotals | null,
): HealthIndicatorRow[] {
  const previousTotals = previous ?? null;
  return [
    {
      key: 'reservations',
      label: 'Réservations prises',
      value: totals.reservations.toLocaleString('fr-FR'),
      caption: 'créées sur la période',
      description:
        'Réservations enregistrées (créées) sur la période, confirmées, installées ou honorées. Annulations et absences exclues. La date retenue est celle de la création de la réservation, pas celle du repas. Ce n’est pas le nombre de réservations prévues pendant la période (voir « Mon restaurant aujourd’hui »).',
      historyHref: HISTORY_HREF,
      variation: computeVariation(totals.reservations, previousTotals?.reservations ?? null),
    },
    {
      key: 'covers',
      label: 'Couverts réservés',
      value: totals.covers.toLocaleString('fr-FR'),
      caption:
        totals.reservations > 0
          ? `des réservations prises · ${formatAveragePartySize(totals.covers, totals.reservations)} / réservation`
          : 'des réservations prises sur la période',
      description:
        'Somme des personnes des réservations créées sur la période (mêmes réservations que « Réservations prises »). Ce n’est pas le nombre de couverts attendus au service du jour.',
      historyHref: HISTORY_HREF,
      variation: computeVariation(totals.covers, previousTotals?.covers ?? null),
    },
    {
      key: 'revenue',
      label: 'CA estimé',
      value: formatAggregateEUR(totals.revenue),
      caption:
        totals.reservations > 0
          ? `${formatAverageRevenue(totals.revenue, totals.reservations)} / réservation`
          : 'sur la période',
      description:
        'Somme des montants associés aux réservations : montant confirmé s’il est renseigné, sinon estimation disponible. Les montants inconnus ne contribuent pas au total. Ce chiffre ne mesure ni les encaissements ni le revenu supplémentaire apporté par Suppernote.',
      historyHref: HISTORY_HREF,
      variation: computeVariation(totals.revenue, previousTotals?.revenue ?? null),
    },
  ];
}

export interface CallReservationsIndicator {
  value: string;
  caption: string;
  description: string;
}

/** Ancien indicateur « Réservations téléphone » de Pilotage, conservé dans l’approfondissement. */
export function buildCallReservationsIndicator(totals: HealthTotals): CallReservationsIndicator {
  const callsLabel = totals.calls.toLocaleString('fr-FR');
  if (totals.callReservations === null) {
    return {
      value: '—',
      caption: 'donnée indisponible',
      description: 'Le nombre de réservations rattachées à un appel est indisponible.',
    };
  }
  const value = totals.callReservations.toLocaleString('fr-FR');
  return {
    value,
    caption: `sur ${callsLabel} appels reçus`,
    description: `${value} réservations de la période sont rattachées à un appel. ${callsLabel} appels ont été reçus sur la période. Les appels peuvent aussi concerner des renseignements ou une modification ; une absence de réservation ne signifie pas un échec.`,
  };
}

/** Euro agrégé sans centimes, espace insécable avant le symbole (convention Appels V2). */
export function formatAggregateEUR(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

export function analyticsHasActivity(points: AnalyticsPoint[]): boolean {
  return points.some(
    (point) => point.calls > 0 || point.reservations > 0 || point.covers > 0 || point.revenue > 0,
  );
}
