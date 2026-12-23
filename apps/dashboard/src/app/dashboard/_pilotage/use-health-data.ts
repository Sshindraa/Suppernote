'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';
import type { ReservationChannelStat } from '../ReservationChannels';
import {
  DEFAULT_HEALTH_PERIOD,
  readAnalytics,
  readChannels,
  readHealthTotals,
  type AnalyticsPoint,
  type HealthPeriod,
  type HealthTotals,
} from './health';

type PeriodEntry = {
  attempt: number;
  seq: number;
  totals: HealthTotals | null;
  channels: ReservationChannelStat[];
  statsError: string | null;
  statsForbidden: boolean;
  statsLock: FeatureLock | null;
  analytics: AnalyticsPoint[] | null;
  analyticsError: string | null;
  analyticsForbidden: boolean;
  analyticsLock: FeatureLock | null;
};

export interface HealthDataState {
  period: HealthPeriod;
  setPeriod: (period: HealthPeriod) => void;
  totals: HealthTotals | null;
  channels: ReservationChannelStat[];
  analytics: AnalyticsPoint[] | null;
  statsError: string | null;
  statsForbidden: boolean;
  /** Statistiques hors formule ou pas encore ouvertes : carte calme, jamais un réessai. */
  statsLock: FeatureLock | null;
  analyticsError: string | null;
  analyticsForbidden: boolean;
  analyticsLock: FeatureLock | null;
  /** Un chargement est en cours pour la période active (premier chargement ou changement de période). */
  loading: boolean;
  /** Des données d’une autre période (ou d’une tentative précédente) restent affichées pendant le chargement. */
  refreshing: boolean;
  retry: () => void;
}

const STATS_FALLBACK = 'Impossible de charger les statistiques de la période.';
const ANALYTICS_FALLBACK = 'Impossible de charger l’évolution sur la période.';
const STATS_MALFORMED = 'Les statistiques de la période ont renvoyé une réponse inattendue.';
const ANALYTICS_MALFORMED = 'L’évolution sur la période a renvoyé une réponse inattendue.';
const STATS_FORBIDDEN =
  'Les statistiques de la période sont réservées aux responsables de l’établissement.';
const ANALYTICS_FORBIDDEN =
  'L’évolution sur la période est réservée aux responsables de l’établissement.';

function emptyAttempts(): Record<HealthPeriod, number> {
  return { today: 0, '7d': 0, '30d': 0 };
}

function isForbidden(reason: unknown): boolean {
  return reason instanceof ApiError && reason.status === 403;
}

/**
 * Statistiques de la santé : `GET /dashboard/stats?period=…` et `GET /dashboard/analytics?period=…`
 * pour la période active (défaut 7 jours), lancés en parallèle des autres appels de page.
 *
 * - Cache par période : revenir sur une période déjà chargée ne refait aucun appel.
 * - Changement de période : les données précédentes restent affichées (`refreshing`) jusqu’à la
 *   réponse ; un échec de rafraîchissement conserve les données déjà acquises pour cette période.
 * - Erreurs isolées : `stats` (indicateurs) et `analytics` (évolution) ont chacune leur erreur ;
 *   une réponse mal formée n’est jamais convertie en zéros.
 */
export function useHealthData(): HealthDataState {
  const { get, orgId } = useApi();
  const [period, setPeriodState] = useState<HealthPeriod>(DEFAULT_HEALTH_PERIOD);
  const [attempts, setAttempts] = useState<Record<HealthPeriod, number>>(emptyAttempts);
  const [entries, setEntries] = useState<Record<string, PeriodEntry>>({});
  const seqRef = useRef(0);
  const attempt = attempts[period];

  useEffect(() => {
    if (!orgId) return;
    const key = `${orgId}:${period}`;
    const existing = entries[key];
    if (existing && existing.attempt === attempt) return;

    const controller = new AbortController();
    let cancelled = false;
    const currentAttempt = attempt;

    (async () => {
      const [statsResult, analyticsResult] = await Promise.allSettled([
        get<unknown>(`dashboard/stats?period=${period}`, { signal: controller.signal }),
        get<unknown>(`dashboard/analytics?period=${period}`, { signal: controller.signal }),
      ]);
      if (cancelled || controller.signal.aborted) return;

      const statsTotals =
        statsResult.status === 'fulfilled' ? readHealthTotals(statsResult.value) : null;
      const statsChannels =
        statsResult.status === 'fulfilled' ? readChannels(statsResult.value) : [];
      const analyticsPoints =
        analyticsResult.status === 'fulfilled' ? readAnalytics(analyticsResult.value) : null;

      let statsError: string | null = null;
      let statsForbidden = false;
      let statsLock: FeatureLock | null = null;
      if (statsResult.status === 'rejected') {
        statsLock = featureLockFromError(statsResult.reason);
        statsForbidden = !statsLock && isForbidden(statsResult.reason);
        statsError = statsLock
          ? statsLock.message
          : statsForbidden
            ? STATS_FORBIDDEN
            : getErrorMessage(statsResult.reason, STATS_FALLBACK);
      } else if (statsTotals === null) {
        statsError = STATS_MALFORMED;
      }

      let analyticsError: string | null = null;
      let analyticsForbidden = false;
      let analyticsLock: FeatureLock | null = null;
      if (analyticsResult.status === 'rejected') {
        analyticsLock = featureLockFromError(analyticsResult.reason);
        analyticsForbidden = !analyticsLock && isForbidden(analyticsResult.reason);
        analyticsError = analyticsLock
          ? analyticsLock.message
          : analyticsForbidden
            ? ANALYTICS_FORBIDDEN
            : getErrorMessage(analyticsResult.reason, ANALYTICS_FALLBACK);
      } else if (analyticsPoints === null) {
        analyticsError = ANALYTICS_MALFORMED;
      }

      const seq = (seqRef.current += 1);
      setEntries((previous) => {
        const prior = previous[key];
        return {
          ...previous,
          [key]: {
            attempt: currentAttempt,
            seq,
            totals: statsTotals ?? (statsForbidden || statsLock ? null : (prior?.totals ?? null)),
            channels: statsTotals
              ? statsChannels
              : statsForbidden || statsLock
                ? []
                : (prior?.channels ?? []),
            statsError,
            statsForbidden,
            statsLock,
            analytics:
              analyticsPoints ??
              (analyticsForbidden || analyticsLock ? null : (prior?.analytics ?? null)),
            analyticsError,
            analyticsForbidden,
            analyticsLock,
          },
        };
      });
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt, entries, get, orgId, period]);

  const setPeriod = useCallback((next: HealthPeriod) => {
    setPeriodState(next);
  }, []);

  const retry = useCallback(() => {
    setAttempts((previous) => ({ ...previous, [period]: previous[period] + 1 }));
  }, [period]);

  if (!orgId) {
    return {
      period,
      setPeriod,
      totals: null,
      channels: [],
      analytics: null,
      statsError: null,
      statsForbidden: false,
      statsLock: null,
      analyticsError: null,
      analyticsForbidden: false,
      analyticsLock: null,
      loading: false,
      refreshing: false,
      retry,
    };
  }

  const key = `${orgId}:${period}`;
  const activeEntry = entries[key] ?? null;
  const readyEntry = activeEntry && activeEntry.attempt === attempt ? activeEntry : null;
  const loading = readyEntry === null;
  // Pendant le chargement d’une période jamais chargée, on conserve à l’écran l’entrée la plus
  // récente d’une autre période (données conservées, jamais présentées comme celles de la période
  // active : le libellé de période reste celui de la sélection et « Mise à jour… » est affiché).
  const fallbackEntry =
    !readyEntry && loading
      ? (Object.entries(entries)
          .filter(([entryKey, value]) => {
            if (!entryKey.startsWith(`${orgId}:`) || entryKey === key) return false;
            return value.totals !== null || value.analytics !== null;
          })
          .map(([, value]) => value)
          .sort((left, right) => right.seq - left.seq)[0] ?? null)
      : null;
  const display = readyEntry ?? activeEntry ?? fallbackEntry;
  const hasDisplayData = Boolean(
    display && (display.totals !== null || display.analytics !== null),
  );

  return {
    period,
    setPeriod,
    totals: display?.totals ?? null,
    channels: display?.channels ?? [],
    analytics: display?.analytics ?? null,
    statsError: activeEntry?.statsError ?? null,
    statsForbidden: activeEntry?.statsForbidden ?? false,
    statsLock: activeEntry?.statsLock ?? null,
    analyticsError: activeEntry?.analyticsError ?? null,
    analyticsForbidden: activeEntry?.analyticsForbidden ?? false,
    analyticsLock: activeEntry?.analyticsLock ?? null,
    loading,
    refreshing: loading && hasDisplayData,
    retry,
  };
}
