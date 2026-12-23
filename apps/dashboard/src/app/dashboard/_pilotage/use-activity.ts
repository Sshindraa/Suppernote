'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';
import {
  parseActivityPerformance,
  parseRecentActivity,
  type ActivityPerformancePayload,
  type RecentActivityRaw,
} from './activity';

export type ActivityRequestStatus = 'idle' | 'loading' | 'ready' | 'error' | 'forbidden';

export interface ActivityRequestState<T> {
  status: ActivityRequestStatus;
  data: T | null;
  error: string | null;
  /** Fonctionnalité hors formule ou pas encore ouverte : carte calme, jamais un réessai. */
  lock: FeatureLock | null;
  /** Une tentative est en cours alors que des données (ou une erreur) précédentes existent. */
  refreshing: boolean;
  forbidden: boolean;
  refresh: () => void;
}

type Settled<T> = {
  token: string;
  scope: string;
  data: T | null;
  error: string | null;
  forbidden: boolean;
  lock: FeatureLock | null;
};

const PERFORMANCE_PATH = 'calls/performance?periode=today';
const RECENT_PATH = 'dashboard/recent-activity?limit=10';
const PERFORMANCE_FALLBACK = 'Impossible de charger l’activité du jour.';
const RECENT_FALLBACK = 'Impossible de charger l’activité récente.';
const FORBIDDEN_MESSAGE = 'L’activité récente est réservée aux responsables de l’établissement.';

function useActivityRequest<T>(
  path: string,
  parse: (raw: unknown) => T | null,
  fallbackError: string,
): ActivityRequestState<T> {
  const { get, orgId } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    if (!orgId) return;
    const controller = new AbortController();
    let cancelled = false;
    const token = `${orgId}:${attempt}`;

    (async () => {
      try {
        const raw = await get(path, { signal: controller.signal });
        if (cancelled) return;
        const parsed = parse(raw);
        if (parsed === null) throw new Error('Réponse inattendue.');
        setSettled({
          token,
          scope: orgId,
          data: parsed,
          error: null,
          forbidden: false,
          lock: null,
        });
      } catch (error: unknown) {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        const lock = featureLockFromError(error);
        const forbidden = error instanceof ApiError && error.status === 403 && lock === null;
        setSettled((previous) => ({
          token,
          scope: orgId,
          data: forbidden || lock || previous?.scope !== orgId ? null : (previous?.data ?? null),
          error: lock
            ? lock.message
            : forbidden
              ? FORBIDDEN_MESSAGE
              : getErrorMessage(error, fallbackError),
          forbidden,
          lock,
        }));
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt, fallbackError, get, orgId, parse, path]);

  const refresh = useCallback(() => setAttempt((value) => value + 1), []);

  if (!orgId) {
    return {
      status: 'idle',
      data: null,
      error: null,
      lock: null,
      refreshing: false,
      forbidden: false,
      refresh,
    };
  }

  const token = `${orgId}:${attempt}`;
  const current = settled?.token === token ? settled : null;
  const sameScope = settled?.scope === orgId ? settled : null;
  const data = current ? current.data : (sameScope?.data ?? null);
  const error = current ? current.error : (sameScope?.error ?? null);
  const forbidden = current ? current.forbidden : (sameScope?.forbidden ?? false);
  const lock = current ? current.lock : (sameScope?.lock ?? null);
  const inFlight = current === null;

  let status: ActivityRequestStatus;
  if (forbidden) status = 'forbidden';
  else if (current) status = current.error ? 'error' : 'ready';
  else if (data) status = 'ready';
  else status = 'loading';

  return {
    status,
    data,
    error,
    lock,
    refreshing: inFlight && sameScope !== null,
    forbidden,
    refresh,
  };
}

/**
 * Données de la dimension « Avec Suppernote » : deux GET indépendants lancés en parallèle au
 * montage — `calls/performance?periode=today` (résumé + activité de l’assistant) et
 * `dashboard/recent-activity?limit=10` (journal). Chaque source a son propre état d’erreur : une
 * panne de l’une n’efface pas l’autre, et les données précédentes restent affichées au
 * rafraîchissement.
 */
export function useSuppernoteActivity() {
  const performance = useActivityRequest<ActivityPerformancePayload>(
    PERFORMANCE_PATH,
    parseActivityPerformance,
    PERFORMANCE_FALLBACK,
  );
  const recent = useActivityRequest<RecentActivityRaw>(
    RECENT_PATH,
    parseRecentActivity,
    RECENT_FALLBACK,
  );
  return { performance, recent };
}
