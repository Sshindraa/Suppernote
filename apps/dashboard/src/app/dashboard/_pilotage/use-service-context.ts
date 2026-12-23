'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { fetchServiceContext, type ServiceContextResponse } from './service-context';

export type ServiceContextStatus = 'idle' | 'loading' | 'ready' | 'error' | 'forbidden';

export type ServiceContextState = {
  status: ServiceContextStatus;
  data: ServiceContextResponse | null;
  error: string | null;
  /** Fonctionnalité hors formule ou pas encore ouverte : carte calme, jamais un réessai. */
  lock: FeatureLock | null;
  retrying: boolean;
  retry: () => void;
};

type SettledRequest = {
  token: string;
  scope: string;
  data: ServiceContextResponse | null;
  error: string | null;
  forbidden: boolean;
  lock: FeatureLock | null;
};

const REFRESH_INTERVAL_MS = 60_000;

/**
 * Contexte du jour : un seul GET `dashboard/service-context` (repli parallèle documenté dans
 * `fetchServiceContext`), données conservées pendant un rafraîchissement ou après une erreur
 * non bloquante, rafraîchissement au retour de l'onglet et toutes les 60 s quand la page est visible.
 */
export function useServiceContext(): ServiceContextState {
  const { get, orgId } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<SettledRequest | null>(null);

  useEffect(() => {
    if (!orgId) return;
    const controller = new AbortController();
    let cancelled = false;
    const token = `${orgId}:${attempt}`;

    fetchServiceContext(get, controller.signal)
      .then((fresh) => {
        if (cancelled) return;
        setSettled({ token, scope: orgId, data: fresh, error: null, forbidden: false, lock: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const lock = featureLockFromError(error);
        const forbidden = error instanceof ApiError && error.status === 403 && lock === null;
        const message = lock
          ? lock.message
          : error instanceof Error && error.message.trim().length > 0
            ? error.message
            : 'Impossible de charger le service du jour.';
        setSettled((previous) => ({
          token,
          scope: orgId,
          data: forbidden || lock || previous?.scope !== orgId ? null : (previous?.data ?? null),
          error: message,
          forbidden,
          lock,
        }));
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt, get, orgId]);

  useEffect(() => {
    if (!orgId) return;
    const refresh = () => {
      if (!document.hidden) setAttempt((value) => value + 1);
    };
    const timer = window.setInterval(refresh, REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [orgId]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (!orgId) {
    return { status: 'idle', data: null, error: null, lock: null, retrying: false, retry };
  }

  const token = `${orgId}:${attempt}`;
  const current = settled?.token === token ? settled : null;
  const sameScopeData = settled?.scope === orgId ? settled.data : null;
  const data = current ? current.data : sameScopeData;
  const lock = current ? current.lock : settled?.scope === orgId ? (settled.lock ?? null) : null;
  const retrying = current === null;
  let status: ServiceContextStatus;
  if (current) {
    status = current.forbidden ? 'forbidden' : current.error ? 'error' : 'ready';
  } else {
    status = data ? 'ready' : 'loading';
  }

  return {
    status,
    data,
    error: current?.error ?? null,
    lock,
    retrying,
    retry,
  };
}
