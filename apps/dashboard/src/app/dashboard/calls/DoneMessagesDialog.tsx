'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { useApi } from '@/lib/api';
import { useSiteSelection } from '@/features/sites/site-context';
import { getErrorMessage } from '@/types/api';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCompactDateTime } from './call-format';
import type { CallsRequestItem, CallsRequestsResponse } from './types';

const PAGE_SIZE = 20;

function requestPrimary(item: CallsRequestItem): string {
  return item.client?.name?.trim() || item.customerName.trim() || 'Client';
}

/**
 * Accès discret aux messages déjà traités (y compris sans appel associé).
 * Toujours accessible depuis la barre de l'historique, même quand pending === 0.
 */
export function DoneMessagesDialog({
  open,
  onOpenChange,
  openDetail,
  onMessageChanged,
  refreshKey = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openDetail: (callId: string) => void;
  onMessageChanged: () => void;
  refreshKey?: number;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col gap-4 overflow-hidden">
        <DialogHeader>
          <DialogTitle>Messages traités</DialogTitle>
          <DialogDescription>
            Messages laissés par les clients et déjà traités. Vous pouvez les rouvrir ou les
            remettre à traiter.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <DoneMessagesList
            openDetail={openDetail}
            onMessageChanged={onMessageChanged}
            refreshKey={refreshKey}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DoneMessagesList({
  openDetail,
  onMessageChanged,
  refreshKey,
  onClose,
}: {
  openDetail: (callId: string) => void;
  onMessageChanged: () => void;
  refreshKey: number;
  onClose: () => void;
}) {
  const { get, patch } = useApi();
  const { activeSite } = useSiteSelection();
  const readOnly = activeSite?.role === 'READ_ONLY';

  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ key: string; data: CallsRequestsResponse } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const actionLockRef = useRef(false);

  const requestKey = `${page}:${PAGE_SIZE}:${refreshKey}:${refreshNonce}`;

  useEffect(() => {
    const controller = new AbortController();
    const key = requestKey;
    void get<CallsRequestsResponse>(`calls/requests?statut=done&page=${page}&limit=${PAGE_SIZE}`, {
      signal: controller.signal,
    })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setResult({ key, data: payload });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setFailure({
          key,
          message: getErrorMessage(err, 'Impossible de charger les messages traités'),
        });
      });
    return () => controller.abort();
  }, [get, page, requestKey]);

  const data = result?.key === requestKey ? result.data : null;
  const error = failure?.key === requestKey ? failure.message : null;
  const loading = !data && !error;

  async function restorePending(id: string): Promise<void> {
    if (readOnly || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyId(id);
    setActionError(null);
    try {
      await patch(`calls/messages/${id}`, { status: 'PENDING' });
      onMessageChanged();
      setRefreshNonce((nonce) => nonce + 1);
    } catch (err: unknown) {
      setActionError({
        id,
        message: getErrorMessage(err, 'Impossible de remettre le message à traiter.'),
      });
    } finally {
      actionLockRef.current = false;
      setBusyId(null);
    }
  }

  const timeZone = data?.meta.timeZone ?? 'Europe/Paris';
  const rangeFrom = data && data.total > 0 ? (data.page - 1) * data.limit + 1 : 0;
  const rangeTo = data ? Math.min(data.page * data.limit, data.total) : 0;
  const totalPages = data ? Math.max(1, data.totalPages) : 1;

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
      {readOnly && (
        <p className="text-xs leading-snug text-muted-foreground">
          Lecture seule : la remise à traiter est désactivée.
        </p>
      )}

      {error && (
        <DataFetchError
          message={error}
          onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
          retrying={false}
        />
      )}

      {loading && (
        <div className="space-y-2" aria-hidden="true">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      )}

      {!error && data && data.data.length === 0 && (
        <p className="rounded-xl border border-border bg-background px-4 py-6 text-center text-sm text-muted-foreground">
          Aucun message traité.
        </p>
      )}

      {data && data.data.length > 0 && (
        <ul className="space-y-2">
          {data.data.map((item) => {
            const primary = requestPrimary(item);
            return (
              <li
                key={item.id}
                className="space-y-2 rounded-xl border border-border bg-background p-3.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <h3 className="min-w-0 truncate text-sm font-semibold tracking-tight text-foreground">
                    {primary}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {formatCompactDateTime(item.createdAt, timeZone)}
                  </p>
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {item.content}
                </p>
                {actionError?.id === item.id && (
                  <div
                    role="alert"
                    className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="min-w-0">{actionError.message}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void restorePending(item.id)}
                      disabled={busyId === item.id || readOnly}
                      className="min-h-10 shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      Réessayer
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {item.callId && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (!item.callId) return;
                        onClose();
                        openDetail(item.callId);
                      }}
                      className="min-h-9 transition-all duration-200"
                    >
                      <ArrowUpRight size={14} aria-hidden="true" />
                      Ouvrir l’appel
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void restorePending(item.id)}
                    disabled={busyId === item.id || readOnly}
                    title={readOnly ? 'Votre rôle est en lecture seule.' : undefined}
                    className="min-h-9 transition-all duration-200"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    {busyId === item.id ? 'Enregistrement…' : 'Remettre à traiter'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data && data.total > data.limit && (
        <nav
          aria-label="Pagination des messages traités"
          className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {rangeFrom.toLocaleString('fr-FR')} à {rangeTo.toLocaleString('fr-FR')} sur{' '}
            {data.total.toLocaleString('fr-FR')} message{data.total > 1 ? 's' : ''}
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1 || loading}
              className="min-h-9 transition-all duration-200"
            >
              <ChevronLeft size={14} aria-hidden="true" />
              Précédent
            </Button>
            <span className="px-1 text-xs tabular-nums text-muted-foreground">
              Page {Math.min(page, totalPages)} sur {totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage((current) => current + 1)}
              disabled={page >= totalPages || loading}
              className="min-h-9 transition-all duration-200"
            >
              Suivant
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
