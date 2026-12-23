'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { CallDetailPanel } from './CallDetailPanel';
import { CallsKpiBand, CallsKpiBandSkeleton, buildCallsKpiItems } from './CallsKpiBand';
import { DoneMessagesDialog } from './DoneMessagesDialog';
import { HistoryTab } from './HistoryTab';
import { PeriodMenu, type PeriodSelection } from './PeriodMenu';
import { PerformanceSection } from './PerformanceSection';
import { RequestsPanel } from './RequestsPanel';
import { PERIOD_VALUES, defaultCustomPeriod } from './call-format';
import type { CallsPeriodKey, CallsSummary, CallsTab } from './types';

const LEGACY_TAB_VALUES = new Set<string>(['historique', 'a-traiter', 'performances']);

function readLegacyTab(searchParams: URLSearchParams): CallsTab | null {
  const raw = searchParams.get('tab');
  return raw && LEGACY_TAB_VALUES.has(raw) ? (raw as CallsTab) : null;
}

function readPeriod(searchParams: URLSearchParams): PeriodSelection {
  const raw = searchParams.get('periode');
  const periode = (raw && PERIOD_VALUES.has(raw) ? raw : '7d') as CallsPeriodKey;
  return {
    periode,
    du: periode === 'custom' ? (searchParams.get('du') ?? undefined) : undefined,
    au: periode === 'custom' ? (searchParams.get('au') ?? undefined) : undefined,
  };
}

/**
 * Mesure la largeur réelle du conteneur de travail (pas la fenêtre) : la navigation
 * latérale ouverte ou réduite change la place disponible pour les deux colonnes.
 */
function useContainerWidth<T extends HTMLElement>(ref: RefObject<T | null>): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = element.getBoundingClientRect().width;
      setWidth((previous) => (previous === next ? previous : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(() => measure());
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

export default function CallsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const currentParams = new URLSearchParams(searchString);
  const period = readPeriod(currentParams);
  const selectedCallId = searchParams.get('appel');

  const [initialLegacyTab] = useState<CallsTab | null>(() =>
    readLegacyTab(new URLSearchParams(searchString)),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statsOpen, setStatsOpen] = useState(() => initialLegacyTab === 'performances');
  const [statsMounted, setStatsMounted] = useState(() => initialLegacyTab === 'performances');
  const [forceRequestsExpanded] = useState(() => initialLegacyTab === 'a-traiter');
  const [summary, setSummary] = useState<CallsSummary | null | undefined>(undefined);
  const [todayKey, setTodayKey] = useState<string | undefined>(undefined);
  const [messageVersion, setMessageVersion] = useState(0);
  const [doneCount, setDoneCount] = useState<number | null>(null);
  const [doneDialogOpen, setDoneDialogOpen] = useState(false);

  const detailPushedRef = useRef(false);
  const originFocusRef = useRef<HTMLElement | null>(null);
  const focusRetryRef = useRef<number | null>(null);
  const hadSelectionRef = useRef(Boolean(selectedCallId));
  const legacyDoneHandledRef = useRef(initialLegacyTab !== 'a-traiter');
  const pageStateRef = useRef<{
    page: number;
    totalPages: number;
    ids: string[];
  } | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const containerWidth = useContainerWidth(workspaceRef);
  const twoColumns = containerWidth >= 1024 && Boolean(selectedCallId);

  // Compatibilité des anciens liens à onglets : on applique l'état puis on retire `tab`.
  useEffect(() => {
    const params = new URLSearchParams(searchString);
    if (!params.has('tab')) return;
    params.delete('tab');
    const query = params.toString();
    // Next 16 ignore replaceState quand le state contient `__NA` (état interne du routeur) :
    // sans `null`, l'URL change mais useSearchParams garde l'ancien appel.
    window.history.replaceState(null, '', query ? `${pathname}?${query}` : pathname);
  }, [pathname, searchString]);

  useEffect(() => {
    if (selectedCallId) {
      hadSelectionRef.current = true;
      if (focusRetryRef.current !== null) {
        window.clearTimeout(focusRetryRef.current);
        focusRetryRef.current = null;
      }
      return;
    }
    detailPushedRef.current = false;
    if (!hadSelectionRef.current) return;
    hadSelectionRef.current = false;
    const origin = originFocusRef.current;
    const originTrigger = origin?.dataset.callTrigger ?? null;
    originFocusRef.current = null;
    let attempts = 0;
    const tryRestoreFocus = () => {
      if (origin && origin.isConnected) {
        origin.focus({ preventScroll: true });
        return;
      }
      if (originTrigger) {
        const candidate = Array.from(
          document.querySelectorAll<HTMLElement>('[data-call-trigger]'),
        ).find((element) => element.dataset.callTrigger === originTrigger);
        if (candidate) {
          candidate.focus({ preventScroll: true });
          return;
        }
      }
      if (attempts < 12) {
        attempts += 1;
        focusRetryRef.current = window.setTimeout(tryRestoreFocus, 80);
      }
    };
    focusRetryRef.current = window.setTimeout(tryRestoreFocus, 0);
  }, [selectedCallId]);

  useEffect(
    () => () => {
      if (focusRetryRef.current !== null) window.clearTimeout(focusRetryRef.current);
    },
    [],
  );

  const buildUrl = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      const params = new URLSearchParams(searchString);
      mutate(params);
      const query = params.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [pathname, searchString],
  );

  const changePeriod = useCallback(
    (next: PeriodSelection) => {
      let selection = next;
      if (next.periode === 'custom' && (!next.du || !next.au)) {
        const baseToday = todayKey ?? new Date().toISOString().slice(0, 10);
        const defaults = defaultCustomPeriod(baseToday);
        selection = { periode: 'custom', du: defaults.du, au: defaults.au };
      }
      router.push(
        buildUrl((params) => {
          params.delete('tab');
          params.set('periode', selection.periode);
          if (selection.periode === 'custom') {
            params.set('du', selection.du ?? '');
            params.set('au', selection.au ?? '');
          } else {
            params.delete('du');
            params.delete('au');
          }
          params.delete('page');
          params.delete('appel');
        }),
        { scroll: false },
      );
    },
    [buildUrl, router, todayKey],
  );

  const openDetail = useCallback(
    (callId: string, origin?: HTMLElement | null) => {
      if (!selectedCallId) {
        const active = document.activeElement;
        originFocusRef.current = origin ?? (active instanceof HTMLElement ? active : null);
        const url = buildUrl((params) => {
          params.delete('tab');
          params.set('appel', callId);
        });
        detailPushedRef.current = true;
        window.history.pushState(null, '', url);
        return;
      }
      const url = buildUrl((params) => {
        params.delete('tab');
        params.set('appel', callId);
      });
      window.history.replaceState(null, '', url);
    },
    [buildUrl, selectedCallId],
  );

  const navigateDetail = useCallback(
    (callId: string, direction: 'previous' | 'next') => {
      const pageState = pageStateRef.current;
      const url = buildUrl((params) => {
        params.delete('tab');
        params.set('appel', callId);
        if (pageState && !pageState.ids.includes(callId)) {
          const nextPage =
            direction === 'previous'
              ? Math.max(1, pageState.page - 1)
              : Math.min(pageState.totalPages, pageState.page + 1);
          if (nextPage !== pageState.page) {
            if (nextPage <= 1) params.delete('page');
            else params.set('page', String(nextPage));
          }
        }
      });
      window.history.replaceState(null, '', url);
    },
    [buildUrl],
  );

  const closeDetail = useCallback(() => {
    if (detailPushedRef.current) {
      detailPushedRef.current = false;
      window.history.back();
      return;
    }
    const url = buildUrl((params) => {
      params.delete('appel');
    });
    window.history.replaceState(null, '', url);
  }, [buildUrl]);

  const toggleStats = useCallback(() => {
    setStatsOpen((open) => {
      if (!open) setStatsMounted(true);
      return !open;
    });
  }, []);

  const onSummary = useCallback((next: CallsSummary | null) => {
    setSummary(next);
  }, []);

  const onMeta = useCallback((meta: { todayKey: string; timeZone: string }) => {
    setTodayKey(meta.todayKey);
  }, []);

  const onPageState = useCallback((state: { page: number; totalPages: number; ids: string[] }) => {
    pageStateRef.current = state;
  }, []);

  const onMessageChanged = useCallback(() => {
    setMessageVersion((version) => version + 1);
  }, []);

  const handleCounts = useCallback((counts: { pending: number; done: number }) => {
    setDoneCount(counts.done);
    if (!legacyDoneHandledRef.current) {
      legacyDoneHandledRef.current = true;
      if (counts.pending === 0) setDoneDialogOpen(true);
    }
  }, []);

  const openDoneDialog = useCallback(() => setDoneDialogOpen(true), []);

  return (
    <div className="space-y-3 md:space-y-4">
      <header className="flex min-h-10 items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
          Appels
        </h1>
        <div className="flex min-h-10 items-center justify-end">
          <PeriodMenu
            periode={period.periode}
            du={period.du}
            au={period.au}
            todayKey={todayKey}
            onChange={changePeriod}
          />
        </div>
      </header>

      {summary ? (
        <CallsKpiBand items={buildCallsKpiItems(summary)} />
      ) : summary === undefined ? (
        <CallsKpiBandSkeleton />
      ) : null}

      <div className="flex justify-center">
        <button
          type="button"
          aria-expanded={statsOpen}
          aria-controls="calls-stats-section"
          onClick={toggleStats}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-all duration-200 hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {statsOpen ? 'Réduire les statistiques' : 'Voir les statistiques'}
          {statsOpen ? (
            <ChevronUp size={14} aria-hidden="true" />
          ) : (
            <ChevronDown size={14} aria-hidden="true" />
          )}
        </button>
      </div>

      <div id="calls-stats-section" hidden={!statsOpen}>
        {statsMounted && (
          <PerformanceSection period={period} onMeta={onMeta} onPeriodChange={changePeriod} />
        )}
      </div>

      <RequestsPanel
        openDetail={openDetail}
        onMessageChanged={onMessageChanged}
        onCounts={handleCounts}
        refreshKey={messageVersion}
        forceExpanded={forceRequestsExpanded}
      />

      <div ref={workspaceRef} className="w-full">
        <div
          className="grid items-start gap-3 md:gap-4"
          style={
            twoColumns
              ? { gridTemplateColumns: 'minmax(0, 1fr) clamp(400px, 38%, 520px)' }
              : undefined
          }
        >
          <div className="min-w-0">
            <HistoryTab
              period={period}
              selectedCallId={selectedCallId}
              openDetail={openDetail}
              search={searchQuery}
              onSearchChange={setSearchQuery}
              refreshKey={messageVersion}
              compact={twoColumns}
              doneCount={doneCount}
              onOpenDone={openDoneDialog}
              onMeta={onMeta}
              onSummary={onSummary}
              onPageState={onPageState}
            />
          </div>

          {selectedCallId && (
            <CallDetailPanel
              callId={selectedCallId}
              searchQuery={searchQuery}
              variant={twoColumns ? 'inline' : 'fullscreen'}
              onClose={closeDetail}
              onNavigate={navigateDetail}
              onMessageChanged={onMessageChanged}
            />
          )}
        </div>
      </div>

      <DoneMessagesDialog
        open={doneDialogOpen}
        onOpenChange={setDoneDialogOpen}
        openDetail={openDetail}
        onMessageChanged={onMessageChanged}
        refreshKey={messageVersion}
      />
    </div>
  );
}
