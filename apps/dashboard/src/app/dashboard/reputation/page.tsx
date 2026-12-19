'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/types/api';
import { ReviewSummary } from './ReviewSummary';
import {
  ReviewDetail,
  Score,
  dateLabel,
  mealLabel,
  type Entry,
  type Task,
  type Review,
  type Resolution,
} from './ReviewDetail';

const views = { OPEN: 'À traiter', IN_PROGRESS: 'En cours', RECENT: 'Avis récents' };
type View = keyof typeof views;
const pageSize = 8;
const limit = 100;
type Data = { feedback: Review[]; tasks: Task[] };

export default function ReputationPage() {
  const { orgId } = useApi();
  return <Reviews key={orgId} />;
}

function Reviews() {
  const { get, patch } = useApi();
  const [data, setData] = useState<Data>();
  const [loadError, setLoadError] = useState<unknown>();
  const [revision, refresh] = useState(0);
  const [pending, setPending] = useState('');
  const [detail, setDetail] = useState<{ entry: Entry; closing: boolean }>();
  const [view, setView] = useState<View>();
  const [score, setScore] = useState(0);
  const [commentsOnly, setCommentsOnly] = useState(false);
  const [page, setPage] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  function reload() {
    setLoadError(undefined);
    setData(undefined);
    setDetail(undefined);
    setPage(0);
    refresh((i) => i + 1);
  }

  useEffect(() => {
    let current = true;
    async function read<T>(path: string) {
      const response = await get<{ data: T[] }>(path);
      if (!Array.isArray(response.data)) throw new Error('Impossible de charger les avis.');
      return response.data;
    }
    // Une file distincte par état évite que les avis clôturés masquent les suivis actifs.
    Promise.all([
      read<Review>('reputation/feedback?limit=' + limit),
      read<Task>('reputation/recovery-tasks?status=OPEN&limit=' + limit),
      read<Task>('reputation/recovery-tasks?status=IN_PROGRESS&limit=' + limit),
    ])
      .then(([feedback, open, progress]) => {
        if (!current) return;
        setData({ feedback, tasks: [...open, ...progress] });
        setView(
          (previous) =>
            previous ?? (open.length ? 'OPEN' : progress.length ? 'IN_PROGRESS' : 'RECENT'),
        );
      })
      .catch((error) => {
        if (current) setLoadError(error);
      });
    return () => {
      current = false;
    };
  }, [get, revision]);

  const lock = featureLockFromError(loadError);
  const loading = !data && !loadError;
  const { feedback = [], tasks = [] } = data ?? {};
  const currentView = view ?? 'OPEN';
  const recent = currentView === 'RECENT';
  const counts = {
    OPEN: tasks.filter((task) => task.status === 'OPEN').length,
    IN_PROGRESS: tasks.filter((task) => task.status === 'IN_PROGRESS').length,
    RECENT: feedback.length,
  };
  const entries: Entry[] = recent
    ? feedback.map((item) => ({ ...item, task: tasks.find((task) => task.feedbackId === item.id) }))
    : tasks
        .filter((task) => task.status === currentView)
        .map((task) => ({
          ...task,
          id: task.feedbackId,
          task,
          submittedAt:
            task.submittedAt ??
            feedback.find((item) => item.id === task.feedbackId)?.submittedAt ??
            task.createdAt,
        }))
        .sort((a, b) => a.score - b.score || Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  const filtered = entries.filter(
    (item) => (!score || item.score === score) && (!commentsOnly || item.comment?.trim()),
  );
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const start = pageIndex * pageSize;

  function switchView(next: View) {
    setView(next);
    setPage(0);
    setScore(0);
    setCommentsOnly(false);
  }
  function changePage(next: number) {
    setPage(next);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView?.({ block: 'start' });
  }

  async function updateTask(task: Task, resolution?: Resolution) {
    if (pending) return;
    const status = resolution ? 'RESOLVED' : 'IN_PROGRESS';
    setPending(task.id);
    try {
      const response = await patch<{ data: Task }>('reputation/recovery-tasks/' + task.id, {
        status,
        ...resolution,
      });
      if (response.data?.id !== task.id || response.data.status !== status)
        throw new Error('Impossible de confirmer la mise à jour.');
      setData(
        (previous) =>
          previous && {
            ...previous,
            tasks: resolution
              ? previous.tasks.filter((item) => item.id !== task.id)
              : previous.tasks.map((item) =>
                  item.id === task.id ? { ...item, ...response.data } : item,
                ),
          },
      );
      setDetail(undefined);
      if (counts.OPEN >= limit || counts.IN_PROGRESS >= limit) reload();
      if (resolution) {
        toast.success('Suivi clôturé.');
      } else {
        toast.success('Avis déplacé dans « En cours ».', {
          action: { label: 'Voir', onClick: () => switchView('IN_PROGRESS') },
        });
      }
    } catch (error: unknown) {
      if (error instanceof ApiError && (error.kind === 'conflict' || error.kind === 'not-found')) {
        reload();
        toast.error('Cette demande a déjà été traitée par un collègue. La liste est actualisée.');
      } else {
        toast.error(getErrorMessage(error, 'Impossible de mettre à jour ce suivi.'));
      }
    } finally {
      setPending('');
    }
  }
  const hasFilter = !!score || commentsOnly;
  return (
    <div className="w-full space-y-5 pb-8">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Avis clients</h1>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="rounded-full p-1 text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Comment fonctionne le suivi des avis ?"
                >
                  <Info className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Ces avis sont privés. Une note de 1 ou 2 sur 5 ouvre un suivi pour votre équipe.
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <Button
          variant="outline"
          aria-label="Actualiser"
          disabled={loading || !!pending}
          onClick={reload}
        >
          <RefreshCw className={cn(loading && 'animate-spin')} />
          <span className="hidden sm:inline">Actualiser</span>
        </Button>
      </header>
      {lock ? (
        <FeatureLockCard lock={lock} feature="Réputation" />
      ) : loadError ? (
        <DataFetchError
          message={getErrorMessage(loadError, 'Impossible de charger les avis.')}
          onRetry={reload}
          retrying={false}
        />
      ) : loading ? (
        <div role="status" aria-label="Chargement des avis" className="space-y-3">
          <Skeleton className="h-40 w-full rounded-2xl" />
          {[1, 2, 3, 4].map((row) => (
            <Skeleton key={row} className="h-16 w-full" />
          ))}
        </div>
      ) : (
        <>
          {!!feedback.length && <ReviewSummary reviews={feedback} />}
          <div ref={list} tabIndex={-1} className="scroll-mt-24 outline-none">
            <Tabs value={currentView} onValueChange={(value) => switchView(value as View)}>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
                <TabsList
                  aria-label="Suivi des avis"
                  className="w-full justify-between gap-1 border-b sm:w-auto sm:justify-start sm:gap-6 sm:border-0"
                >
                  {(Object.keys(views) as View[]).map((key) => (
                    <TabsTrigger
                      key={key}
                      value={key}
                      className="min-h-11 gap-1 pb-0 text-xs sm:gap-1.5 sm:text-sm"
                    >
                      {views[key]}{' '}
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {counts[key]}
                        {key !== 'RECENT' && counts[key] >= limit ? '+' : ''}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
                {!!entries.length && (
                  <div className="mb-2 flex flex-wrap items-center gap-3 sm:mb-1">
                    {(commentsOnly || entries.some((item) => item.comment?.trim())) && (
                      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4 accent-foreground"
                          checked={commentsOnly}
                          onChange={(event) => {
                            setCommentsOnly(event.target.checked);
                            setPage(0);
                          }}
                        />
                        Avec commentaire
                      </label>
                    )}
                    <select
                      aria-label="Filtrer par note"
                      value={score}
                      onChange={(event) => {
                        setScore(Number(event.target.value));
                        setPage(0);
                      }}
                      className="h-10 cursor-pointer rounded-lg border border-input bg-background px-3 text-sm transition-all duration-200 hover:bg-muted/50"
                    >
                      <option value={0}>Toutes les notes</option>
                      {(recent ? [5, 4, 3, 2, 1] : [1, 2]).map((value) => (
                        <option key={value} value={value}>
                          {value} sur 5
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <TabsContent value={currentView}>
                {!filtered.length ? (
                  <Card className="flex flex-wrap items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
                    {hasFilter && entries.length ? (
                      <>
                        Aucun avis pour ces critères.
                        <Button variant="outline" onClick={() => switchView(currentView)}>
                          Effacer les filtres
                        </Button>
                      </>
                    ) : recent ? (
                      'Aucun avis reçu pour le moment.'
                    ) : currentView === 'OPEN' ? (
                      'Aucun avis à traiter.'
                    ) : (
                      'Aucun suivi en cours.'
                    )}
                  </Card>
                ) : (
                  <>
                    <Card className="divide-y divide-border overflow-hidden">
                      {filtered.slice(start, start + pageSize).map((entry) => {
                        const { task } = entry;
                        const meal = mealLabel(entry);
                        const received = 'Reçu le ' + dateLabel(entry.submittedAt, entry.timezone);
                        const text = entry.comment?.trim();
                        const closing = task?.status === 'IN_PROGRESS';
                        return (
                          <div
                            key={entry.id}
                            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-all duration-200 hover:bg-muted/40 sm:flex-nowrap sm:px-5"
                          >
                            <button
                              id={'review-' + entry.id}
                              disabled={!!pending}
                              className="group flex min-w-0 basis-full items-center gap-3 rounded-lg text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-1 sm:gap-5"
                              onClick={() => setDetail({ entry, closing: false })}
                            >
                              <Score score={entry.score} />{' '}
                              <span className="min-w-0 flex-1 space-y-1 lg:flex lg:items-center lg:justify-between lg:gap-4 lg:space-y-0">
                                <span className="min-w-0">
                                  <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere] group-hover:underline group-hover:underline-offset-4">
                                    {text || meal || 'Avis sans commentaire'}
                                  </span>{' '}
                                  {text && meal && (
                                    <span className="mt-1 block text-xs text-muted-foreground sm:text-sm">
                                      {meal}
                                    </span>
                                  )}
                                </span>{' '}
                                <span className="block shrink-0 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                                  {received}
                                </span>
                              </span>
                              <ChevronRight
                                className="size-4 shrink-0 text-muted-foreground"
                                aria-hidden
                              />
                            </button>
                            {task && (
                              <Button
                                variant="outline"
                                aria-describedby={'review-' + entry.id}
                                className="ml-auto h-10 w-full sm:w-auto"
                                disabled={!!pending}
                                onClick={() =>
                                  closing
                                    ? setDetail({ entry, closing: true })
                                    : void updateTask(task)
                                }
                              >
                                {pending === task.id && <Loader2 className="animate-spin" />}
                                {closing ? 'Clôturer le suivi' : 'Prendre en charge'}
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </Card>
                    {filtered.length > pageSize && (
                      <nav
                        aria-label="Pages des avis"
                        className="mt-4 flex items-center justify-between gap-3"
                      >
                        <span
                          aria-live="polite"
                          className="text-sm tabular-nums text-muted-foreground"
                        >
                          {start + 1}–{Math.min(start + pageSize, filtered.length)} sur{' '}
                          {filtered.length}
                        </span>
                        <div className="flex gap-2">
                          <Button
                            size="icon"
                            variant="outline"
                            aria-label="Page précédente"
                            disabled={pageIndex === 0}
                            onClick={() => changePage(pageIndex - 1)}
                          >
                            <ChevronLeft />
                          </Button>
                          <Button
                            size="icon"
                            variant="outline"
                            aria-label="Page suivante"
                            disabled={start + pageSize >= filtered.length}
                            onClick={() => changePage(pageIndex + 1)}
                          >
                            <ChevronRight />
                          </Button>
                        </div>
                      </nav>
                    )}
                  </>
                )}
                {!recent && counts[currentView] >= limit && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    La liste est limitée aux 100 premiers suivis. Actualisez-la après traitement.
                  </p>
                )}
              </TabsContent>
            </Tabs>
          </div>
        </>
      )}
      {detail && (
        <ReviewDetail
          entry={detail.entry}
          closing={detail.closing}
          pending={!!pending}
          onClose={() => setDetail(undefined)}
          onTake={updateTask}
          onResolve={updateTask}
        />
      )}
    </div>
  );
}
