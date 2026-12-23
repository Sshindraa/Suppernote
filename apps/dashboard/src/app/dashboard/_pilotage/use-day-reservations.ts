'use client';

import { addDays, format, parseISO } from 'date-fns';
import { useCallback, useEffect, useState } from 'react';
import { getDayReservations } from '@/lib/day-reservations';
import { useApi } from '@/lib/api';
import { getErrorMessage, type Reservation } from '@/types/api';

export type DayReservationsStatus = 'idle' | 'loading' | 'ready' | 'error';

export type DayReservationsState = {
  status: DayReservationsStatus;
  rows: Reservation[] | null;
  error: string | null;
  refreshing: boolean;
  retry: () => void;
};

type Settled = {
  requestKey: string;
  scope: string;
  status: 'ready' | 'error';
  rows: Reservation[] | null;
  error: string | null;
};

/**
 * Détail des réservations du jour via la lecture existante `GET /v2/reservations/day?date=`
 * (même endpoint et mêmes droits que la page Réservations ; aucun nouvel accès).
 * Le détail sert uniquement à enrichir la feuille de service : en cas d'échec, la frise et les
 * totaux `service-context` restent affichés, avec un repli explicite sur les demi-heures.
 */
export function useDayReservations(args: {
  date: string | null;
  refreshKey?: string | null;
  enabled?: boolean;
  /** Un service du jour passe minuit : ses dernières arrivées sont au lendemain civil. */
  includeNextDay?: boolean;
}): DayReservationsState {
  const { get, orgId } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Settled | null>(null);
  const enabled = args.enabled !== false;
  const date = args.date;
  const refreshKey = args.refreshKey ?? '';
  const includeNextDay = args.includeNextDay === true;
  const scope = date ? `${orgId ?? ''}:${date}` : '';
  const requestKey = `${scope}:${refreshKey}:${attempt}`;

  useEffect(() => {
    if (!enabled || !date || !orgId) return;
    const controller = new AbortController();
    let cancelled = false;
    const tokenScope = `${orgId}:${date}`;
    const tokenKey = `${tokenScope}:${refreshKey}:${attempt}`;
    const days = includeNextDay ? [date, format(addDays(parseISO(date), 1), 'yyyy-MM-dd')] : [date];
    Promise.all(days.map((day) => getDayReservations(get, day, controller.signal)))
      .then(([first, next = []]) => {
        const rows = [...first, ...next];
        if (cancelled) return;
        setSettled({ requestKey: tokenKey, scope: tokenScope, status: 'ready', rows, error: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setSettled((previous) => ({
          requestKey: tokenKey,
          scope: tokenScope,
          status: 'error',
          rows: previous?.scope === tokenScope ? previous.rows : null,
          error: getErrorMessage(error, 'Le détail des groupes est momentanément indisponible.'),
        }));
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt, date, enabled, get, includeNextDay, orgId, refreshKey]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (!enabled || !date) {
    return { status: 'idle', rows: null, error: null, refreshing: false, retry };
  }

  const current = settled?.scope === scope ? settled : null;
  if (!current) {
    return { status: 'loading', rows: null, error: null, refreshing: false, retry };
  }
  const pending = current.requestKey !== requestKey;
  if (pending) {
    return {
      status: current.rows ? 'ready' : 'loading',
      rows: current.rows,
      error: null,
      refreshing: Boolean(current.rows),
      retry,
    };
  }
  return {
    status: current.status,
    rows: current.rows,
    error: current.error,
    refreshing: false,
    retry,
  };
}
