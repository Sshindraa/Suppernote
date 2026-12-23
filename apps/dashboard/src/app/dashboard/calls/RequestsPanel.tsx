'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  MoreHorizontal,
  Phone,
  RotateCcw,
} from 'lucide-react';
import { useApi } from '@/lib/api';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { useSiteSelection } from '@/features/sites/site-context';
import { getErrorMessage } from '@/types/api';
import { DataFetchError } from '@/components/DataFetchError';
import { VipBadge } from '@/components/reservations/VipBadge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCompactDateTime, formatPhoneDisplay } from './call-format';
import type { CallsRequestItem, CallsRequestsResponse } from './types';

const PAGE_SIZE = 10;
export const VISIBLE_INITIAL = 3;

function requestPrimary(item: CallsRequestItem): string {
  return (
    item.client?.name?.trim() || item.customerName.trim() || formatPhoneDisplay(item.customerPhone)
  );
}

/**
 * Bloc « demandes à traiter » de la page Appels (ex-RequestsTab).
 * Indépendant de la période de l'historique : seuls les vrais messages PENDING comptent.
 * Ne s'affiche pas lorsque pending === 0 (aucune carte vide, aucun message permanent).
 */
export function RequestsPanel({
  openDetail,
  onMessageChanged,
  onCounts,
  refreshKey = 0,
  forceExpanded = false,
}: {
  openDetail: (callId: string) => void;
  onMessageChanged: () => void;
  onCounts: (counts: { pending: number; done: number }) => void;
  refreshKey?: number;
  forceExpanded?: boolean;
}) {
  const { get, patch } = useApi();
  const { activeSite } = useSiteSelection();
  const readOnly = activeSite?.role === 'READ_ONLY';
  const isMobile = useMediaQuery('(max-width: 767px)');

  const [page, setPage] = useState(1);
  const [showAll, setShowAll] = useState(false);
  const [userCollapsed, setUserCollapsed] = useState<boolean | null>(null);
  const [result, setResult] = useState<{
    viewKey: string;
    nonceKey: string;
    data: CallsRequestsResponse;
  } | null>(null);
  const [failure, setFailure] = useState<{
    viewKey: string;
    nonceKey: string;
    message: string;
  } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{
    id: string;
    message: string;
    nextStatus: 'PENDING' | 'DONE';
  } | null>(null);
  const [lastDone, setLastDone] = useState<{ id: string; name: string } | null>(null);
  const actionLockRef = useRef(false);

  const viewKey = `${page}:${PAGE_SIZE}`;
  const nonceKey = `${refreshKey}:${refreshNonce}`;

  useEffect(() => {
    const controller = new AbortController();
    void get<CallsRequestsResponse>(
      `calls/requests?statut=pending&page=${page}&limit=${PAGE_SIZE}`,
      { signal: controller.signal },
    )
      .then((payload) => {
        if (controller.signal.aborted) return;
        setResult({ viewKey, nonceKey, data: payload });
        onCounts({ pending: payload.pending, done: payload.done });
        if (payload.total > 0 && payload.data.length === 0 && page > 1) {
          setPage(Math.max(1, payload.totalPages));
        } else if (payload.total === 0 && page > 1) {
          setPage(1);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setFailure({
          viewKey,
          nonceKey,
          message: getErrorMessage(err, 'Impossible de charger les demandes'),
        });
      });
    return () => controller.abort();
  }, [get, page, viewKey, nonceKey, onCounts]);

  const data = result?.viewKey === viewKey ? result.data : null;
  const error =
    failure?.viewKey === viewKey && failure?.nonceKey === nonceKey ? failure.message : null;
  const refreshing = Boolean(data && result?.nonceKey !== nonceKey && !error);

  const collapsed = userCollapsed ?? (forceExpanded ? false : isMobile);

  function toggleCollapsed() {
    setUserCollapsed(!collapsed);
  }

  function changePage(nextPage: number) {
    setShowAll(false);
    setPage(Math.max(1, nextPage));
  }

  async function toggleMessage(
    id: string,
    nextStatus: 'PENDING' | 'DONE',
    name = '',
  ): Promise<void> {
    if (readOnly || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyId(id);
    setActionError(null);
    try {
      await patch(`calls/messages/${id}`, { status: nextStatus });
      if (nextStatus === 'DONE') setLastDone({ id, name });
      else setLastDone(null);
      onMessageChanged();
      setRefreshNonce((nonce) => nonce + 1);
    } catch (err: unknown) {
      setActionError({
        id,
        message: getErrorMessage(err, 'Impossible de modifier la demande.'),
        nextStatus,
      });
    } finally {
      actionLockRef.current = false;
      setBusyId(null);
    }
  }

  const reference = data ?? result?.data ?? null;

  if (!reference && error) {
    return (
      <section aria-label="Demandes à traiter">
        <DataFetchError
          message={error}
          onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
          retrying={false}
        />
      </section>
    );
  }

  if (!reference) return null;

  const pendingCount = reference.pending;
  if (pendingCount === 0) return null;

  const timeZone = reference.meta.timeZone;
  const items = data?.data ?? [];
  const visibleItems = isMobile || showAll ? items : items.slice(0, VISIBLE_INITIAL);
  const hasHiddenItems = !isMobile && !showAll && items.length > VISIBLE_INITIAL;
  const rangeFrom = data && data.total > 0 ? (data.page - 1) * data.limit + 1 : 0;
  const rangeTo = data ? Math.min(data.page * data.limit, data.total) : 0;
  const totalPages = data ? Math.max(1, data.totalPages) : 1;
  const pendingLabel = `${pendingCount.toLocaleString('fr-FR')} demande${pendingCount > 1 ? 's' : ''} à traiter`;
  const showDoneFeedback = Boolean(lastDone) && !items.some((item) => item.id === lastDone?.id);
  const orphanActionError =
    actionError && !items.some((item) => item.id === actionError.id) ? actionError : null;

  return (
    <section
      aria-label="Demandes à traiter"
      className="overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div className={!collapsed ? 'border-b border-border' : undefined}>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls="calls-requests-body"
          onClick={toggleCollapsed}
          className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-all duration-200 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:px-5"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold tracking-tight text-foreground">
              {pendingLabel}
            </span>
          </span>
          {collapsed ? (
            <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          ) : (
            <ChevronUp size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          )}
        </button>
      </div>

      <div id="calls-requests-body" hidden={collapsed} className="space-y-3 p-4 lg:px-5">
        {readOnly && (
          <p className="text-xs leading-snug text-muted-foreground">
            Lecture seule : le traitement des demandes est désactivé.
          </p>
        )}
        {refreshing && (
          <span className="sr-only" role="status">
            Mise à jour des demandes…
          </span>
        )}

        {error && data && (
          <DataFetchError
            message={error}
            onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
            retrying={false}
          />
        )}

        {showDoneFeedback && lastDone && (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-xl border border-border bg-background px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="min-w-0 text-foreground">
              Demande{lastDone.name ? ` de ${lastDone.name}` : ''} marquée comme traitée.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void toggleMessage(lastDone.id, 'PENDING', lastDone.name)}
              disabled={readOnly || busyId === lastDone.id}
              title={readOnly ? 'Votre rôle est en lecture seule.' : undefined}
              className="min-h-9 shrink-0 transition-all duration-200"
            >
              <RotateCcw size={14} aria-hidden="true" />
              {busyId === lastDone.id ? 'Enregistrement…' : 'Remettre à traiter'}
            </Button>
          </div>
        )}

        {orphanActionError && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="min-w-0">{orphanActionError.message}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void toggleMessage(orphanActionError.id, orphanActionError.nextStatus)}
              disabled={busyId === orphanActionError.id || readOnly}
              className="min-h-10 shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              Réessayer
            </Button>
          </div>
        )}

        {!data && !error && (
          <div className="space-y-2" aria-hidden="true">
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
        )}

        {data && visibleItems.length > 0 && (
          <ul className="divide-y divide-border" aria-busy={refreshing}>
            {visibleItems.map((item) => (
              <RequestCard
                key={item.id}
                item={item}
                timeZone={timeZone}
                busy={busyId === item.id}
                readOnly={readOnly}
                actionError={actionError?.id === item.id ? actionError : null}
                onToggle={() =>
                  void toggleMessage(
                    item.id,
                    item.status === 'PENDING' ? 'DONE' : 'PENDING',
                    requestPrimary(item),
                  )
                }
                onRetry={() => {
                  if (actionError) void toggleMessage(actionError.id, actionError.nextStatus);
                }}
                onOpenCall={openDetail}
              />
            ))}
          </ul>
        )}

        {hasHiddenItems && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowAll(true)}
            className="min-h-10 w-full transition-all duration-200 sm:w-auto"
          >
            Afficher les demandes supplémentaires
            <ChevronDown size={14} aria-hidden="true" />
          </Button>
        )}

        {data && data.totalPages > 1 && !hasHiddenItems && (
          <nav
            aria-label="Pagination des demandes"
            className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {rangeFrom.toLocaleString('fr-FR')} à {rangeTo.toLocaleString('fr-FR')} sur{' '}
              {data.total.toLocaleString('fr-FR')} demande{data.total > 1 ? 's' : ''}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => changePage(page - 1)}
                disabled={page <= 1 || !data || refreshing}
                className="min-h-10 transition-all duration-200"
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
                onClick={() => changePage(page + 1)}
                disabled={page >= totalPages || !data || refreshing}
                className="min-h-10 transition-all duration-200"
              >
                Suivant
                <ChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>
          </nav>
        )}
      </div>
    </section>
  );
}

function RequestCard({
  item,
  timeZone,
  busy,
  readOnly,
  actionError,
  onToggle,
  onRetry,
  onOpenCall,
}: {
  item: CallsRequestItem;
  timeZone: string;
  busy: boolean;
  readOnly: boolean;
  actionError: { message: string } | null;
  onToggle: () => void;
  onRetry: () => void;
  onOpenCall: (callId: string) => void;
}) {
  const primary = requestPrimary(item);
  const phone = item.customerPhone?.trim() || null;
  const pending = item.status === 'PENDING';
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {item.client ? (
            <Link
              href={`/dashboard/customers/crm/${item.client.id}`}
              title="Consulter le client"
              className="text-sm font-semibold tracking-tight text-foreground underline decoration-border underline-offset-4 transition-all duration-200 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {primary}
            </Link>
          ) : (
            <h3 className="text-sm font-semibold tracking-tight text-foreground">{primary}</h3>
          )}
          <VipBadge isVip={item.client?.isVip} compact />
          {phone && (
            <span className="text-sm text-muted-foreground">{formatPhoneDisplay(phone)}</span>
          )}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {formatCompactDateTime(item.createdAt, timeZone)}
        </p>
      </div>

      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{item.content}</p>

      {actionError && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="min-w-0">{actionError.message}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            disabled={busy || readOnly}
            className="min-h-10 shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            Réessayer
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {phone && (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="min-h-10 transition-all duration-200"
          >
            <a
              href={`tel:${phone}`}
              aria-label={`Rappeler ${primary} depuis votre téléphone`}
              title="Ouvre le téléphone de votre appareil"
            >
              <Phone size={14} aria-hidden="true" />
              Rappeler
            </a>
          </Button>
        )}

        {pending ? (
          <Button
            type="button"
            size="sm"
            onClick={onToggle}
            disabled={busy || readOnly}
            title={readOnly ? 'Votre rôle est en lecture seule.' : undefined}
            className="min-h-10 transition-all duration-200"
          >
            <Check size={14} aria-hidden="true" />
            {busy ? 'Enregistrement…' : 'Marquer comme traité'}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onToggle}
            disabled={busy || readOnly}
            title={readOnly ? 'Votre rôle est en lecture seule.' : undefined}
            className="min-h-10 transition-all duration-200"
          >
            <RotateCcw size={14} aria-hidden="true" />
            {busy ? 'Enregistrement…' : 'Remettre à traiter'}
          </Button>
        )}

        {(item.callId || item.client) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Plus d’actions pour ${primary}`}
                className="h-10 w-10 transition-all duration-200"
              >
                <MoreHorizontal size={16} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 rounded-xl p-1">
              {item.callId && (
                <DropdownMenuItem
                  className="min-h-10 cursor-pointer gap-2 rounded-lg px-2.5"
                  onSelect={() => item.callId && onOpenCall(item.callId)}
                >
                  <ArrowUpRight size={14} aria-hidden="true" />
                  Ouvrir le détail de l’appel
                </DropdownMenuItem>
              )}
              {item.client && (
                <DropdownMenuItem
                  asChild
                  className="min-h-10 cursor-pointer gap-2 rounded-lg px-2.5"
                >
                  <Link href={`/dashboard/customers/crm/${item.client.id}`}>
                    <ArrowUpRight size={14} aria-hidden="true" />
                    Consulter le client
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}
