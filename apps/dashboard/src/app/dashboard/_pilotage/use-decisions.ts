'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { isDecisionSummaryResponse, type DecisionSummary } from './decisions';

export type DecisionsStatus = 'idle' | 'loading' | 'ready' | 'error' | 'forbidden';

export type DecisionsState = {
  status: DecisionsStatus;
  summary: DecisionSummary | null;
  error: string | null;
  /** Fonctionnalité hors formule ou pas encore ouverte : carte calme, jamais un réessai. */
  lock: FeatureLock | null;
  /** Une tentative est en cours après un premier échec (bouton Réessayer). */
  retrying: boolean;
  /** Une tentative de rafraîchissement est en cours alors que des données sont déjà affichées. */
  refreshing: boolean;
  refresh: () => void;
};

type SettledRequest = {
  token: string;
  scope: string;
  summary: DecisionSummary | null;
  error: string | null;
  forbidden: boolean;
  lock: FeatureLock | null;
};

const FORBIDDEN_MESSAGE = 'Le centre de décisions est réservé aux responsables de l’établissement.';
const FALLBACK_ERROR = 'Impossible de vérifier les décisions.';

/**
 * Synthèse du centre de décisions : un seul `GET /decisions/summary`, lancé au montage en
 * parallèle des autres appels de la page. Les données précédentes restent affichées pendant un
 * rafraîchissement ou après une erreur non bloquante. Rôle STAFF/READ_ONLY : aucun appel, état
 * explicite (l'API reste le garde-fou 403).
 */
export function useDecisions(options: { roleBlocked?: boolean } = {}): DecisionsState {
  const { get, orgId } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<SettledRequest | null>(null);
  const roleBlocked = options.roleBlocked === true;

  useEffect(() => {
    if (!orgId || roleBlocked) return;
    const controller = new AbortController();
    let cancelled = false;
    const token = `${orgId}:${attempt}`;

    (async () => {
      try {
        const raw = await get('decisions/summary', { signal: controller.signal });
        if (!isDecisionSummaryResponse(raw)) {
          throw new Error('Réponse du centre de décisions inattendue.');
        }
        if (cancelled) return;
        setSettled({
          token,
          scope: orgId,
          summary: raw,
          error: null,
          forbidden: false,
          lock: null,
        });
      } catch (error: unknown) {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        const lock = featureLockFromError(error);
        const forbidden = error instanceof ApiError && error.status === 403 && lock === null;
        const detail =
          error instanceof Error && error.message.trim().length > 0 ? error.message.trim() : '';
        const message = lock
          ? lock.message
          : forbidden
            ? FORBIDDEN_MESSAGE
            : !detail || detail.includes(FALLBACK_ERROR)
              ? FALLBACK_ERROR
              : `${FALLBACK_ERROR} ${detail}`;
        setSettled((previous) => ({
          token,
          scope: orgId,
          summary:
            forbidden || lock || previous?.scope !== orgId ? null : (previous?.summary ?? null),
          error: message,
          forbidden,
          lock,
        }));
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt, get, orgId, roleBlocked]);

  // Actualisation douce : au retour d'onglet et toutes les 60 s quand la page est visible,
  // pour détecter une demande traitée ou modifiée ailleurs pendant un aperçu.
  useEffect(() => {
    if (!orgId || roleBlocked) return;
    const refresh = () => {
      if (!document.hidden) setAttempt((value) => value + 1);
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [orgId, roleBlocked]);

  const refresh = useCallback(() => setAttempt((value) => value + 1), []);

  if (roleBlocked) {
    return {
      status: 'forbidden',
      summary: null,
      error: FORBIDDEN_MESSAGE,
      lock: null,
      retrying: false,
      refreshing: false,
      refresh,
    };
  }
  if (!orgId) {
    return {
      status: 'idle',
      summary: null,
      error: null,
      lock: null,
      retrying: false,
      refreshing: false,
      refresh,
    };
  }

  const token = `${orgId}:${attempt}`;
  const current = settled?.token === token ? settled : null;
  const sameScope = settled?.scope === orgId ? settled : null;
  const summary = current
    ? current.forbidden || current.lock
      ? null
      : current.summary
    : (sameScope?.summary ?? null);
  const error = current ? current.error : (sameScope?.error ?? null);
  const forbidden = current?.forbidden === true;
  const lock = current ? current.lock : (sameScope?.lock ?? null);
  const inFlight = current === null;

  let status: DecisionsStatus;
  if (forbidden) status = 'forbidden';
  else if (summary) status = 'ready';
  else if (current?.error) status = 'error';
  else if (inFlight && sameScope?.error) status = 'error';
  else status = 'loading';

  return {
    status,
    summary,
    error,
    lock,
    retrying: inFlight && sameScope !== null,
    refreshing: inFlight && summary !== null,
    refresh,
  };
}
