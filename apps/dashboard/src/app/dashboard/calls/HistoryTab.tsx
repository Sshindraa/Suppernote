'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AudioLines,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useApi } from '@/lib/api';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { formatDuration } from '@/lib/format';
import { getErrorMessage } from '@/types/api';
import { DataFetchError } from '@/components/DataFetchError';
import { StatusBadge } from '@/components/StatusBadge';
import { VipBadge } from '@/components/reservations/VipBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import {
  INTENT_LABELS,
  RESULT_FILTER_LABELS,
  coversLabel,
  describeCallResult,
  formatDayHeading,
  formatPhoneDisplay,
  formatReservationSlot,
  formatTimeInZone,
} from './call-format';
import type { PeriodSelection } from './PeriodMenu';
import type {
  CallsHistoryItem,
  CallsHistoryResponse,
  CallsIntentFilter,
  CallsResultFilter,
  CallsSummary,
} from './types';

const INTENT_VALUES = new Set<string>(Object.keys(INTENT_LABELS));
const RESULT_VALUES = new Set<string>(Object.keys(RESULT_FILTER_LABELS));

function readEnumFilter<T extends string>(
  searchParams: URLSearchParams,
  key: string,
  values: Set<string>,
): T | undefined {
  const raw = searchParams.get(key);
  return raw && values.has(raw) ? (raw as T) : undefined;
}

function ListSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {[1, 2, 3, 4].map((index) => (
        <Skeleton key={index} className="h-14 w-full rounded-xl sm:h-12" />
      ))}
    </div>
  );
}

export function HistoryTab({
  period,
  selectedCallId,
  openDetail,
  search,
  onSearchChange,
  refreshKey = 0,
  compact = false,
  doneCount,
  onOpenDone,
  onMeta,
  onSummary,
  onPageState,
}: {
  period: PeriodSelection;
  selectedCallId: string | null;
  openDetail: (callId: string, origin?: HTMLElement | null) => void;
  search: string;
  onSearchChange: (value: string) => void;
  refreshKey?: number;
  compact?: boolean;
  doneCount: number | null;
  onOpenDone: () => void;
  onMeta?: (meta: { todayKey: string; timeZone: string }) => void;
  onSummary: (summary: CallsSummary | null) => void;
  onPageState?: (state: { page: number; totalPages: number; ids: string[] }) => void;
}) {
  const { get } = useApi();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const compactSearchLabel = useMediaQuery('(max-width: 1023px)');
  const pageSize = isMobile ? 20 : 25;

  const currentParams = new URLSearchParams(searchParams.toString());
  const motif = readEnumFilter<CallsIntentFilter>(currentParams, 'motif', INTENT_VALUES);
  const resultat = readEnumFilter<CallsResultFilter>(currentParams, 'resultat', RESULT_VALUES);
  const reservation = currentParams.get('reservation') === '1';
  const message = currentParams.get('message') === '1';
  const transcription = currentParams.get('transcription') === '1';
  const enregistrement = currentParams.get('enregistrement') === '1';
  const rawPage = Number(currentParams.get('page'));
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [filtersDialogOpen, setFiltersDialogOpen] = useState(false);
  const [result, setResult] = useState<{
    key: string;
    periodKey: string;
    data: CallsHistoryResponse;
  } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      next.delete('appel');
      const query = next.toString();
      router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const secondaryActiveCount = [reservation, message, transcription, enregistrement].filter(
    Boolean,
  ).length;
  const primaryActiveCount = [motif, resultat].filter(Boolean).length;
  const totalFilterCount = primaryActiveCount + secondaryActiveCount;
  const hasActiveFilters = Boolean(search.trim() || totalFilterCount > 0);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('periode', period.periode);
    if (period.periode === 'custom') {
      if (period.du) params.set('du', period.du);
      if (period.au) params.set('au', period.au);
    }
    params.set('page', String(page));
    params.set('limit', String(pageSize));
    if (motif) params.set('motif', motif);
    if (resultat) params.set('resultat', resultat);
    if (reservation) params.set('reservation', '1');
    if (message) params.set('message', '1');
    if (transcription) params.set('transcription', '1');
    if (enregistrement) params.set('enregistrement', '1');
    return params.toString();
  }, [
    period.periode,
    period.du,
    period.au,
    page,
    pageSize,
    motif,
    resultat,
    reservation,
    message,
    transcription,
    enregistrement,
  ]);

  const customIncomplete =
    period.periode === 'custom' && (!period.du || !period.au || period.du > period.au);
  const periodKey = `${period.periode}|${period.du ?? ''}|${period.au ?? ''}`;
  const requestKey = `${queryString}|${debouncedSearch}|${refreshKey}|${refreshNonce}`;

  useEffect(() => {
    if (customIncomplete) return;
    const controller = new AbortController();
    const key = requestKey;
    void get<CallsHistoryResponse>(`calls/history?${queryString}`, {
      signal: controller.signal,
      headers: debouncedSearch
        ? { 'x-calls-query': encodeURIComponent(debouncedSearch) }
        : undefined,
    })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setResult({ key, periodKey, data: payload });
        onMeta?.({ todayKey: payload.meta.todayKey, timeZone: payload.meta.timeZone });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setFailure({
          key,
          message: getErrorMessage(err, 'Impossible de charger les appels'),
        });
      });
    return () => controller.abort();
  }, [get, requestKey, queryString, debouncedSearch, customIncomplete, periodKey, onMeta]);

  const data = result?.key === requestKey ? result.data : null;
  const currentFailure = failure?.key === requestKey ? failure.message : null;
  const loading = !customIncomplete && !data && !currentFailure;
  const periodContext =
    result && result.periodKey === periodKey && !customIncomplete ? result.data : null;
  const summary = data?.summary ?? periodContext?.summary;
  const meta = data?.meta ?? periodContext?.meta;
  const timeZone = meta?.timeZone ?? 'Europe/Paris';

  useEffect(() => {
    if (data) onSummary(data.summary);
  }, [data, onSummary]);

  useEffect(() => {
    if (customIncomplete) onSummary(null);
    else if (currentFailure && !data) onSummary(null);
  }, [customIncomplete, currentFailure, data, onSummary]);

  useEffect(() => {
    if (!data) return;
    onPageState?.({
      page: data.page,
      totalPages: Math.max(1, data.totalPages),
      ids: data.data.map((item) => item.id),
    });
  }, [data, onPageState]);

  useEffect(() => {
    if (!data) return;
    if (data.total > 0 && data.data.length === 0 && page > 1) {
      updateParams({ page: String(Math.max(1, data.totalPages)) });
    } else if (data.total === 0 && page > 1) {
      updateParams({ page: null });
    }
  }, [data, page, updateParams]);

  function handleSearchChange(value: string) {
    onSearchChange(value);
    if (page !== 1) updateParams({ page: null });
  }

  function resetFilters() {
    onSearchChange('');
    setDebouncedSearch('');
    updateParams({
      motif: null,
      resultat: null,
      reservation: null,
      message: null,
      transcription: null,
      enregistrement: null,
      page: null,
    });
  }

  function showAllCalls() {
    onSearchChange('');
    setDebouncedSearch('');
    updateParams({
      periode: 'all',
      du: null,
      au: null,
      motif: null,
      resultat: null,
      reservation: null,
      message: null,
      transcription: null,
      enregistrement: null,
      page: null,
    });
  }

  const groups = useMemo(() => {
    if (!data) return [] as Array<{ dayKey: string; items: CallsHistoryItem[] }>;
    const grouped: Array<{ dayKey: string; items: CallsHistoryItem[] }> = [];
    for (const item of data.data) {
      const last = grouped[grouped.length - 1];
      if (last && last.dayKey === item.dayKey) last.items.push(item);
      else grouped.push({ dayKey: item.dayKey, items: [item] });
    }
    return grouped;
  }, [data]);

  const dayHeading = (dayKey: string) =>
    meta ? formatDayHeading(dayKey, meta.todayKey, meta.yesterdayKey) : dayKey;

  const rangeFrom = data && data.total > 0 ? (data.page - 1) * data.limit + 1 : 0;
  const rangeTo = data ? Math.min(data.page * data.limit, data.total) : 0;
  const hasPagination = Boolean(data && data.total > data.limit);
  const totalPages = data ? Math.max(1, data.totalPages) : 1;
  const recordingFilterAvailable = meta?.recordingFilterAvailable ?? false;

  function changePage(nextPage: number) {
    updateParams({ page: nextPage <= 1 ? null : String(nextPage) });
  }

  const secondaryFilterFields = (
    <>
      <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm text-foreground transition-all duration-200 hover:bg-accent/50">
        <input
          type="checkbox"
          checked={reservation}
          onChange={(event) =>
            updateParams({ reservation: event.target.checked ? '1' : null, page: null })
          }
          className="size-4 accent-foreground"
        />
        Avec réservation associée
      </label>
      <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm text-foreground transition-all duration-200 hover:bg-accent/50">
        <input
          type="checkbox"
          checked={message}
          onChange={(event) =>
            updateParams({ message: event.target.checked ? '1' : null, page: null })
          }
          className="size-4 accent-foreground"
        />
        Avec message à traiter
      </label>
      <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm text-foreground transition-all duration-200 hover:bg-accent/50">
        <input
          type="checkbox"
          checked={transcription}
          onChange={(event) =>
            updateParams({ transcription: event.target.checked ? '1' : null, page: null })
          }
          className="size-4 accent-foreground"
        />
        Avec transcription disponible
      </label>
      {recordingFilterAvailable && (
        <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm text-foreground transition-all duration-200 hover:bg-accent/50">
          <input
            type="checkbox"
            checked={enregistrement}
            onChange={(event) =>
              updateParams({ enregistrement: event.target.checked ? '1' : null, page: null })
            }
            className="size-4 accent-foreground"
          />
          Avec enregistrement disponible
        </label>
      )}
    </>
  );

  const filterSelectClass =
    'h-10 cursor-pointer rounded-xl border border-border bg-card px-3 text-sm text-foreground transition-all duration-200 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Historique des appels
        </h2>
        <button
          type="button"
          onClick={onOpenDone}
          className="inline-flex min-h-9 items-center rounded-lg px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-all duration-200 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Messages traités
          {doneCount !== null ? ` (${doneCount.toLocaleString('fr-FR')})` : ''}
        </button>
      </div>

      <section aria-label="Recherche et filtres des appels" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-[12rem]">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder={
                compactSearchLabel ? 'Client ou téléphone' : 'Rechercher un client ou un numéro'
              }
              aria-label="Rechercher un client ou un numéro"
              className="h-10 pl-9 pr-10"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearchChange('')}
                aria-label="Effacer la recherche"
                className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          {compact ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-haspopup="dialog"
              onClick={() => setFiltersDialogOpen(true)}
              className="h-10 shrink-0 gap-1.5 px-3 text-sm transition-all duration-200"
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              Filtres
              {totalFilterCount > 0 && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-border bg-secondary px-1.5 text-xs font-medium tabular-nums leading-5 text-foreground">
                  {totalFilterCount}
                </span>
              )}
            </Button>
          ) : (
            <>
              <div className="hidden items-center gap-2 md:flex">
                <select
                  value={motif ?? ''}
                  onChange={(event) =>
                    updateParams({ motif: event.target.value || null, page: null })
                  }
                  aria-label="Filtrer par motif"
                  className={cn(filterSelectClass, 'min-w-[8.25rem]')}
                >
                  <option value="">Tous les motifs</option>
                  {(Object.keys(INTENT_LABELS) as CallsIntentFilter[]).map((key) => (
                    <option key={key} value={key}>
                      {INTENT_LABELS[key]}
                    </option>
                  ))}
                </select>

                <select
                  value={resultat ?? ''}
                  onChange={(event) =>
                    updateParams({ resultat: event.target.value || null, page: null })
                  }
                  aria-label="Filtrer par résultat"
                  className={cn(filterSelectClass, 'min-w-[9.25rem]')}
                >
                  <option value="">Tous les résultats</option>
                  {(Object.keys(RESULT_FILTER_LABELS) as CallsResultFilter[]).map((key) => (
                    <option key={key} value={key}>
                      {RESULT_FILTER_LABELS[key]}
                    </option>
                  ))}
                </select>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={advancedOpen}
                  aria-controls="calls-advanced-filters"
                  onClick={() => setAdvancedOpen((open) => !open)}
                  className="h-10 gap-1.5 px-3 text-sm transition-all duration-200"
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  Filtres
                  {secondaryActiveCount > 0 && (
                    <span className="tabular-nums text-muted-foreground">
                      ({secondaryActiveCount})
                    </span>
                  )}
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    className={cn('transition-all duration-200', advancedOpen && 'rotate-180')}
                  />
                </Button>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-haspopup="dialog"
                onClick={() => setFiltersDialogOpen(true)}
                className="h-10 shrink-0 gap-1.5 px-3 text-sm transition-all duration-200 md:hidden"
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                Filtres
                {totalFilterCount > 0 && (
                  <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-border bg-secondary px-1.5 text-xs font-medium tabular-nums leading-5 text-foreground">
                    {totalFilterCount}
                  </span>
                )}
              </Button>
            </>
          )}
        </div>

        {!compact && advancedOpen && (
          <fieldset
            id="calls-advanced-filters"
            className="hidden gap-1 rounded-2xl border border-border bg-card p-3 sm:grid-cols-2 md:grid lg:grid-cols-4 lg:p-4"
          >
            <legend className="sr-only">Filtres secondaires</legend>
            {secondaryFilterFields}
          </fieldset>
        )}

        {hasActiveFilters && (
          <p className="text-xs leading-snug text-muted-foreground">
            Recherche locale : les indicateurs portent sur toute la période sélectionnée.
          </p>
        )}
      </section>

      <Dialog open={filtersDialogOpen} onOpenChange={setFiltersDialogOpen}>
        <DialogContent className="max-h-[85dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Filtres</DialogTitle>
            <DialogDescription>Affiner les appels de la période sélectionnée.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              Motif
              <select
                value={motif ?? ''}
                onChange={(event) =>
                  updateParams({ motif: event.target.value || null, page: null })
                }
                className={cn(filterSelectClass, 'w-full')}
              >
                <option value="">Tous les motifs</option>
                {(Object.keys(INTENT_LABELS) as CallsIntentFilter[]).map((key) => (
                  <option key={key} value={key}>
                    {INTENT_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              Résultat
              <select
                value={resultat ?? ''}
                onChange={(event) =>
                  updateParams({ resultat: event.target.value || null, page: null })
                }
                className={cn(filterSelectClass, 'w-full')}
              >
                <option value="">Tous les résultats</option>
                {(Object.keys(RESULT_FILTER_LABELS) as CallsResultFilter[]).map((key) => (
                  <option key={key} value={key}>
                    {RESULT_FILTER_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="space-y-1">
              <legend className="px-2 text-xs font-medium text-muted-foreground">
                Filtres complémentaires
              </legend>
              {secondaryFilterFields}
            </fieldset>
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  resetFilters();
                  setFiltersDialogOpen(false);
                }}
                disabled={!hasActiveFilters}
              >
                Réinitialiser
              </Button>
              <Button type="button" size="sm" onClick={() => setFiltersDialogOpen(false)}>
                Afficher les résultats
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {customIncomplete ? (
        <p
          role="alert"
          className="rounded-2xl border border-border bg-card px-4 py-4 text-sm text-muted-foreground"
        >
          Période personnalisée invalide : choisissez deux dates valides dans le sélecteur.
        </p>
      ) : currentFailure && !data ? (
        <DataFetchError
          message={currentFailure}
          onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
          retrying={loading}
        />
      ) : loading && !data ? (
        <ListSkeleton />
      ) : data ? (
        <>
          {currentFailure && (
            <DataFetchError
              message={currentFailure}
              onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
              retrying={false}
            />
          )}

          {data.total === 0 ? (
            <section
              aria-label="Aucun résultat"
              className="rounded-2xl border border-border bg-card px-4 py-8 text-center sm:px-6"
            >
              {summary?.callsReceived === 0 ? (
                data.meta.allTimeCalls > 0 ? (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">Aucun appel sur cette période.</p>
                    <Button type="button" variant="outline" size="sm" onClick={showAllCalls}>
                      Voir tous les appels
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Aucun appel enregistré.{' '}
                    <Link
                      href="/dashboard/settings#settings-agent"
                      className="font-medium text-foreground underline underline-offset-4 transition-all duration-200 hover:text-primary"
                    >
                      Vérifier l’assistant
                    </Link>
                  </p>
                )
              ) : hasActiveFilters ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Aucun appel ne correspond à ces critères.
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                    Réinitialiser les filtres
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Aucun appel sur cette période.</p>
              )}
            </section>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {rangeFrom.toLocaleString('fr-FR')} à {rangeTo.toLocaleString('fr-FR')} sur{' '}
                  {data.total.toLocaleString('fr-FR')} appel{data.total > 1 ? 's' : ''}
                </p>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={resetFilters}
                    className="min-h-9 -mr-2 shrink-0 transition-all duration-200"
                  >
                    Réinitialiser
                  </Button>
                )}
              </div>

              {isMobile ? (
                <div className="overflow-hidden rounded-2xl border border-border bg-card">
                  {groups.map((group) => (
                    <div key={group.dayKey}>
                      <div className="border-b border-border bg-muted/30 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                        {dayHeading(group.dayKey)}
                      </div>
                      {group.items.map((item) => {
                        const description = describeCallResult(item, timeZone);
                        const primary =
                          item.client?.name?.trim() || formatPhoneDisplay(item.callerPhone);
                        const time = formatTimeInZone(item.createdAt, timeZone);
                        const selected = selectedCallId === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={(event) => openDetail(item.id, event.currentTarget)}
                            data-call-trigger={item.id}
                            aria-current={selected ? 'true' : undefined}
                            aria-label={`Ouvrir le détail de l’appel de ${primary} à ${time}`}
                            className={cn(
                              'flex min-h-14 w-full items-start gap-2.5 border-b border-l-2 border-border px-3 py-2.5 text-left transition-all duration-200 last:border-b-0 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                              selected ? 'border-l-primary bg-accent/60' : 'border-l-transparent',
                            )}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate text-sm font-medium">{primary}</span>
                                  <VipBadge isVip={item.client?.isVip} compact />
                                </span>
                                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                  {time}
                                </span>
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm leading-snug text-foreground">
                                {description.primary}
                                {description.pending && (
                                  <StatusBadge level="action">{description.secondary}</StatusBadge>
                                )}
                              </span>
                              {description.secondary && !description.pending && (
                                <span className="block text-xs leading-snug text-muted-foreground">
                                  {description.secondary}
                                </span>
                              )}
                              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                <span className="tabular-nums">
                                  {formatDuration(item.durationSec)}
                                </span>
                                {item.hasTranscript && (
                                  <span
                                    title="Paroles du client disponibles"
                                    className="inline-flex items-center"
                                  >
                                    <FileText size={12} aria-hidden="true" />
                                    <span className="sr-only">Paroles du client disponibles</span>
                                  </span>
                                )}
                                {item.recordingPlayable && (
                                  <span
                                    title="Enregistrement disponible"
                                    className="inline-flex items-center"
                                  >
                                    <AudioLines size={12} aria-hidden="true" />
                                    <span className="sr-only">Enregistrement disponible</span>
                                  </span>
                                )}
                              </span>
                            </span>
                            <ChevronRight
                              size={16}
                              aria-hidden="true"
                              className="mt-0.5 shrink-0 text-muted-foreground"
                            />
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-hidden rounded-2xl border border-border bg-card">
                  <div className="mobile-table-wrapper">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="w-[27%] border-l-2 border-l-transparent">
                            Client
                          </TableHead>
                          <TableHead className="w-[5.5rem] text-left">Heure</TableHead>
                          {!compact && (
                            <TableHead className="hidden w-[8.5rem] lg:table-cell">Motif</TableHead>
                          )}
                          <TableHead>Résultat</TableHead>
                          {!compact && (
                            <TableHead className="hidden w-[5.5rem] text-right lg:table-cell">
                              Durée
                            </TableHead>
                          )}
                          {compact && (
                            <TableHead className="w-[5.5rem] text-right">Durée</TableHead>
                          )}
                          <TableHead className="w-12">
                            <span className="sr-only">Détail</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {groups.map((group) => (
                          <FragmentGroup
                            key={group.dayKey}
                            group={group}
                            heading={dayHeading(group.dayKey)}
                            timeZone={timeZone}
                            selectedCallId={selectedCallId}
                            openDetail={openDetail}
                            compact={compact}
                          />
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {hasPagination && (
                <nav
                  aria-label="Pagination des appels"
                  className="flex flex-wrap items-center justify-center gap-2 sm:justify-end"
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => changePage(page - 1)}
                    disabled={page <= 1 || loading}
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
                    disabled={page >= totalPages || loading}
                    className="min-h-10 transition-all duration-200"
                  >
                    Suivant
                    <ChevronRight size={14} aria-hidden="true" />
                  </Button>
                </nav>
              )}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function FragmentGroup({
  group,
  heading,
  timeZone,
  selectedCallId,
  openDetail,
  compact,
}: {
  group: { dayKey: string; items: CallsHistoryItem[] };
  heading: string;
  timeZone: string;
  selectedCallId: string | null;
  openDetail: (callId: string, origin?: HTMLElement | null) => void;
  compact: boolean;
}) {
  return (
    <>
      <TableRow className="hover:bg-transparent">
        <TableHead
          colSpan={compact ? 5 : 6}
          scope="colgroup"
          className="h-auto border-y border-border bg-muted/30 py-1.5 text-xs font-medium text-muted-foreground"
        >
          {heading}
        </TableHead>
      </TableRow>
      {group.items.map((item) => {
        const description = describeCallResult(item, timeZone);
        const primary = item.client?.name?.trim() || formatPhoneDisplay(item.callerPhone);
        const secondary = item.client?.name?.trim()
          ? formatPhoneDisplay(item.callerPhone)
          : item.clientAmbiguous
            ? 'Plusieurs fiches possibles'
            : null;
        const time = formatTimeInZone(item.createdAt, timeZone);
        const selected = selectedCallId === item.id;
        const compactSecondary = [
          secondary,
          INTENT_LABELS[item.intent ?? 'unknown'],
          item.reservation ? coversLabel(item.reservation.partySize) : null,
        ]
          .filter(Boolean)
          .join(' · ');
        const compactResultSecondary = description.pending
          ? null
          : description.secondary
            ? item.reservation
              ? formatReservationSlot(
                  item.reservation.startsAt ?? item.reservation.reservedAt,
                  timeZone,
                )
              : description.secondary
            : null;
        return (
          <TableRow
            key={item.id}
            onClick={(event) =>
              openDetail(
                item.id,
                event.currentTarget.querySelector<HTMLElement>('[data-call-trigger]'),
              )
            }
            aria-current={selected ? 'true' : undefined}
            className={cn(
              'cursor-pointer transition-all duration-200 hover:bg-accent/50',
              selected && 'bg-accent/60',
            )}
          >
            <TableCell
              className={cn(
                'max-w-0 border-l-2',
                selected ? 'border-l-primary' : 'border-l-transparent',
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium" title={primary}>
                    {primary}
                  </span>
                  <VipBadge isVip={item.client?.isVip} compact />
                </div>
                {compact
                  ? compactSecondary && (
                      <p
                        className="truncate text-xs text-muted-foreground"
                        title={compactSecondary}
                      >
                        {compactSecondary}
                      </p>
                    )
                  : secondary && (
                      <p className="truncate text-xs text-muted-foreground" title={secondary}>
                        {secondary}
                      </p>
                    )}
              </div>
            </TableCell>
            <TableCell className="whitespace-nowrap text-left tabular-nums text-muted-foreground">
              {time}
            </TableCell>
            {!compact && (
              <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                {INTENT_LABELS[item.intent ?? 'unknown']}
              </TableCell>
            )}
            <TableCell>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-sm leading-snug">{description.primary}</span>
                {description.pending && description.secondary && (
                  <StatusBadge level="action">{description.secondary}</StatusBadge>
                )}
                {item.hasTranscript && (
                  <span
                    title="Paroles du client disponibles"
                    className="inline-flex items-center text-muted-foreground"
                  >
                    <FileText size={12} aria-hidden="true" />
                    <span className="sr-only">Paroles du client disponibles</span>
                  </span>
                )}
                {item.recordingPlayable && (
                  <span
                    title="Enregistrement disponible"
                    className="inline-flex items-center text-muted-foreground"
                  >
                    <AudioLines size={12} aria-hidden="true" />
                    <span className="sr-only">Enregistrement disponible</span>
                  </span>
                )}
              </div>
              {compact
                ? compactResultSecondary && (
                    <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                      {compactResultSecondary}
                    </p>
                  )
                : description.secondary &&
                  !description.pending && (
                    <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                      {description.secondary}
                    </p>
                  )}
            </TableCell>
            {!compact && (
              <TableCell className="hidden whitespace-nowrap text-right tabular-nums text-muted-foreground lg:table-cell">
                {formatDuration(item.durationSec)}
              </TableCell>
            )}
            {compact && (
              <TableCell className="whitespace-nowrap text-right tabular-nums text-muted-foreground">
                {formatDuration(item.durationSec)}
              </TableCell>
            )}
            <TableCell className="text-right">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-call-trigger={item.id}
                aria-label={`Ouvrir le détail de l’appel de ${primary} à ${time}`}
                onClick={(event) => {
                  event.stopPropagation();
                  openDetail(item.id, event.currentTarget);
                }}
                className="h-9 w-9 transition-all duration-200"
              >
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </TableCell>
          </TableRow>
        );
      })}
    </>
  );
}
