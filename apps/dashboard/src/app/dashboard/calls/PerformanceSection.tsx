'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApi } from '@/lib/api';
import { formatDuration } from '@/lib/format';
import { getErrorMessage } from '@/types/api';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  GRANULARITY_LABELS,
  INTENT_LABELS,
  RESULT_FILTER_LABELS,
  formatDeltaPercent,
  formatDeltaPoints,
  formatLongDuration,
  formatRate,
} from './call-format';
import { CallsHeatmap } from './CallsHeatmap';
import type { PeriodSelection } from './PeriodMenu';
import type {
  CallsBreakdownRow,
  CallsPerformanceResponse,
  CallsPerformanceSeriesPoint,
} from './types';

const CONVERSION_DESCRIPTION =
  "Conversion brute : appels distincts ayant une réservation liée divisés par le nombre total d'appels reçus sur la période. Avant prise en compte des annulations ultérieures. Aucun taux n'est affiché lorsque le dénominateur est nul.";

function PerformanceSkeleton() {
  return (
    <div className="space-y-3 md:space-y-4" aria-hidden="true">
      <Skeleton className="h-28 rounded-2xl" />
      <Skeleton className="h-64 rounded-2xl sm:h-72" />
      <div className="grid gap-3 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
      <Skeleton className="h-72 rounded-2xl" />
    </div>
  );
}

function BreakdownCard({
  title,
  subtitle,
  rows,
  labels,
}: {
  title: string;
  subtitle?: string;
  rows: CallsBreakdownRow[];
  labels: Record<string, string>;
}) {
  const orderedRows = [...rows].sort((left, right) => right.count - left.count);
  return (
    <article className="h-full rounded-2xl border border-border bg-card p-4 lg:px-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      <ul className="mt-3.5 space-y-2.5">
        {orderedRows.map((row) => {
          const label = labels[row.key] ?? row.key;
          return (
            <li key={row.key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm text-foreground">{label}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {row.count.toLocaleString('fr-FR')}
                  </span>{' '}
                  · {formatRate(row.share)}
                </span>
              </div>
              <div
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-foreground/70"
                  style={{ width: `${Math.max(0, Math.min(100, row.share * 100))}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

interface ChartTooltipPayloadItem {
  name?: string | number;
  value?: number | string;
  color?: string;
  payload?: CallsPerformanceSeriesPoint;
}

function SeriesTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: ChartTooltipPayloadItem[];
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  const partial = payload[0]?.payload?.partial === true;
  const ordered = [...payload].sort((left, right) => {
    const order = (name?: string | number) => {
      if (name === 'Appels reçus') return 0;
      if (name === 'Réservations liées') return 1;
      return 2;
    };
    return order(left.name) - order(right.name);
  });
  return (
    <div className="max-w-[13rem] rounded-xl border border-border bg-popover px-3 py-2 shadow-xl">
      <p className="mb-1 text-xs font-bold text-popover-foreground">
        {label}
        {partial ? ' · en cours' : ''}
      </p>
      <div className="space-y-1">
        {ordered.map((item, index) => (
          <p
            key={`${item.name ?? 'series'}-${index}`}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            <span aria-hidden="true" className="text-xs" style={{ color: item.color }}>
              ●
            </span>
            <span>{item.name}</span>
            <span className="font-bold text-popover-foreground">
              {typeof item.value === 'number'
                ? item.value.toLocaleString('fr-FR')
                : (item.value ?? 0)}
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

function computeYAxis(points: CallsPerformanceSeriesPoint[]): { ticks: number[]; max: number } {
  const maxValue = points.reduce(
    (highest, point) => Math.max(highest, point.calls, point.reservations),
    0,
  );
  if (maxValue <= 0) return { ticks: [0, 1], max: 1 };
  const rawStep = maxValue / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const step = nice * magnitude;
  const top = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= top + step / 2; value += step) ticks.push(Math.round(value));
  return { ticks, max: ticks[ticks.length - 1] ?? 1 };
}

const COMPARISON_ROWS: Array<{
  key: 'calls' | 'reservations' | 'conversion' | 'revenue';
  label: string;
}> = [
  { key: 'calls', label: 'Appels reçus' },
  { key: 'reservations', label: 'Réservations liées' },
  { key: 'conversion', label: 'Taux de conversion' },
  { key: 'revenue', label: 'CA estimé' },
];

/**
 * Section statistiques déployable de la page Appels (ex-PerformanceTab).
 * Elle ne reprend pas la bande des 4 indicateurs déjà affichée par la page :
 * seuls le taux de conversion et les deltas de comparaison sont ajoutés ici.
 */
export function PerformanceSection({
  period,
  onMeta,
  onPeriodChange,
  cache,
}: {
  period: PeriodSelection;
  onMeta?: (meta: { todayKey: string; timeZone: string }) => void;
  onPeriodChange: (next: PeriodSelection) => void;
  /**
   * Cache optionnel par période (utilisé par Pilotage) : une période déjà chargée est réaffichée
   * sans nouvel appel. Sans cache, le comportement de la page Appels reste inchangé.
   */
  cache?: Map<string, CallsPerformanceResponse>;
}) {
  const { get } = useApi();
  const [result, setResult] = useState<{ key: string; data: CallsPerformanceResponse } | null>(
    null,
  );
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const customIncomplete =
    period.periode === 'custom' && (!period.du || !period.au || period.du > period.au);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('periode', period.periode);
    if (period.periode === 'custom') {
      if (period.du) params.set('du', period.du);
      if (period.au) params.set('au', period.au);
    }
    return params.toString();
  }, [period.periode, period.du, period.au]);

  const requestKey = `${queryString}|${retryNonce}`;
  const cachedPayload = cache?.get(requestKey) ?? null;

  useEffect(() => {
    if (customIncomplete) return;
    const key = requestKey;
    if (cache?.has(key)) return;
    const controller = new AbortController();
    void get<CallsPerformanceResponse>(`calls/performance?${queryString}`, {
      signal: controller.signal,
    })
      .then((payload) => {
        if (controller.signal.aborted) return;
        cache?.set(key, payload);
        setResult({ key, data: payload });
        onMeta?.({ todayKey: payload.meta.todayKey, timeZone: payload.meta.timeZone });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setFailure({
          key,
          message: getErrorMessage(err, 'Impossible de charger les statistiques'),
        });
      });
    return () => controller.abort();
  }, [get, requestKey, queryString, customIncomplete, onMeta, cache]);

  const data = result?.key === requestKey ? result.data : cachedPayload;
  const failureMessage = failure?.key === requestKey ? failure.message : null;
  const loading = !customIncomplete && !data && !failureMessage;
  const error = customIncomplete
    ? 'Période personnalisée invalide : choisissez deux dates valides.'
    : failureMessage;

  const comparison = data?.comparison;
  const summary = data?.summary;

  const comparisonValues = [
    formatDeltaPercent(comparison?.callsPct),
    formatDeltaPercent(comparison?.linkedReservationsPct),
    formatDeltaPoints(comparison?.conversionRatePts),
    formatDeltaPercent(comparison?.estimatedRevenuePct),
  ];

  const callsColor = 'hsl(var(--foreground))';
  const reservationsColor = 'hsl(var(--foreground) / 0.75)';
  const axisColor = 'hsl(var(--muted-foreground))';
  const gridColor = 'hsl(var(--border))';
  const yAxis = data ? computeYAxis(data.series.points) : { ticks: [0, 1], max: 1 };
  const lastPointPartial = data?.series.points.at(-1)?.partial === true;

  return (
    <div className="space-y-3 md:space-y-4">
      {loading && <PerformanceSkeleton />}

      {!loading &&
        error &&
        (customIncomplete ? (
          <p
            role="alert"
            className="rounded-2xl border border-border bg-card px-4 py-4 text-sm text-muted-foreground"
          >
            {error}
          </p>
        ) : (
          <DataFetchError
            message={error}
            onRetry={() => setRetryNonce((nonce) => nonce + 1)}
            retrying={false}
          />
        ))}

      {!loading && !error && data && data.summary.callsReceived === 0 && (
        <section
          aria-label="Aucune donnée sur la période"
          className="rounded-2xl border border-border bg-card px-4 py-10 text-center sm:px-6"
        >
          {data.meta.allTimeCalls > 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Aucun appel sur cette période.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onPeriodChange({ periode: 'all' })}
                className="min-h-10 transition-all duration-200"
              >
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
          )}
        </section>
      )}

      {!loading && !error && data && data.summary.callsReceived > 0 && summary && (
        <>
          <section
            aria-label="Taux de conversion et comparaison"
            className="rounded-2xl border border-border bg-card p-4 lg:px-5"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <h2 className="text-sm font-medium text-muted-foreground">Taux de conversion</h2>
                  <Dialog>
                    <DialogTrigger asChild>
                      <button
                        type="button"
                        aria-label="Comprendre le taux de conversion"
                        className="-my-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Info size={13} aria-hidden="true" />
                      </button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Taux de conversion</DialogTitle>
                        <DialogDescription className="pt-2 leading-relaxed">
                          {CONVERSION_DESCRIPTION}
                        </DialogDescription>
                      </DialogHeader>
                    </DialogContent>
                  </Dialog>
                </div>
                <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground md:text-3xl">
                  {formatRate(summary.conversionRate)}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">conversion brute</p>
              </div>

              <div className="min-w-0 sm:max-w-[64%] sm:flex-1">
                {comparison?.available ? (
                  <>
                    <h2 className="text-sm font-medium text-muted-foreground">
                      Comparaison avec la période précédente
                    </h2>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                      {COMPARISON_ROWS.map((row, index) => (
                        <div key={row.key} className="min-w-0">
                          <dt className="truncate text-xs text-muted-foreground">{row.label}</dt>
                          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
                            {comparisonValues[index] ?? '—'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {comparison.partialPeriod && (
                      <p className="mt-2 text-xs leading-snug text-muted-foreground">
                        Comparaison avec la période précédente à durée écoulée égale : la période en
                        cours n’est pas comparée à des journées complètes.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Comparaison avec la période précédente indisponible.
                  </p>
                )}
              </div>
            </div>
          </section>

          <article className="rounded-2xl border border-border bg-card p-4 lg:px-5">
            <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-foreground">
                Évolution des appels et réservations
              </h2>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                <span>{GRANULARITY_LABELS[data.series.granularity]}</span>
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="w-4 border-t-2"
                    style={{ borderColor: callsColor }}
                  />
                  Appels reçus
                </span>
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="w-4 border-t-2 border-dashed"
                    style={{ borderColor: reservationsColor }}
                  />
                  Réservations liées
                </span>
              </div>
            </header>
            <div className="h-52 min-h-0 sm:h-60">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <LineChart
                  data={data.series.points}
                  accessibilityLayer
                  margin={{ left: 0, right: 8, top: 10, bottom: 0 }}
                >
                  <CartesianGrid stroke={gridColor} strokeDasharray="3 6" vertical={false} />
                  <XAxis
                    dataKey="label"
                    stroke={axisColor}
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={10}
                    minTickGap={24}
                  />
                  <YAxis
                    stroke={axisColor}
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={6}
                    width={yAxis.max >= 1000 ? 42 : 34}
                    allowDecimals={false}
                    domain={[0, yAxis.max]}
                    ticks={yAxis.ticks}
                  />
                  <RechartsTooltip
                    content={<SeriesTooltip />}
                    cursor={{ stroke: gridColor, strokeDasharray: '4 4' }}
                    allowEscapeViewBox={{ y: true }}
                    offset={12}
                    isAnimationActive={false}
                    wrapperStyle={{ outline: 'none', pointerEvents: 'none', zIndex: 2 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="calls"
                    name="Appels reçus"
                    stroke={callsColor}
                    dot={false}
                    strokeWidth={2.25}
                    isAnimationActive={false}
                    activeDot={{
                      r: 4,
                      strokeWidth: 2,
                      stroke: callsColor,
                      fill: 'hsl(var(--card))',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="reservations"
                    name="Réservations liées"
                    stroke={reservationsColor}
                    dot={false}
                    strokeDasharray="5 4"
                    strokeWidth={2.25}
                    isAnimationActive={false}
                    activeDot={{
                      r: 4,
                      strokeWidth: 2,
                      stroke: reservationsColor,
                      fill: 'hsl(var(--card))',
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            {lastPointPartial && (
              <p className="mt-1.5 text-xs leading-snug text-muted-foreground">
                Le dernier point correspond à la période en cours ; sa valeur est partielle.
              </p>
            )}
          </article>

          <div className="grid gap-3 lg:grid-cols-2">
            <BreakdownCard
              title="Motifs des appels"
              rows={data.byIntent}
              labels={INTENT_LABELS as Record<string, string>}
            />
            <BreakdownCard
              title="Résultats des appels"
              subtitle="Issue historique déclarée par l’appel, avant traitement humain."
              rows={data.byResult}
              labels={RESULT_FILTER_LABELS as Record<string, string>}
            />
          </div>

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
            <article className="rounded-2xl border border-border bg-card p-4 lg:px-5">
              <header className="mb-3">
                <h2 className="text-base font-semibold text-foreground">
                  Fréquentation téléphonique
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Appels reçus par jour et heure locale ; une case vide correspond à 0 appel.
                  Touchez ou survolez une case pour afficher sa valeur.
                </p>
              </header>
              <CallsHeatmap
                cells={data.heatmap.cells}
                max={data.heatmap.max}
                totalCalls={data.heatmap.totalCalls}
              />
            </article>

            <article className="rounded-2xl border border-border bg-card p-4 lg:px-5">
              <h2 className="text-base font-semibold text-foreground">Activité de l’assistant</h2>
              <dl className="mt-3 divide-y divide-border text-sm">
                <div className="flex items-baseline justify-between gap-3 py-2.5 first:pt-1">
                  <dt className="text-muted-foreground">Durée totale des conversations</dt>
                  <dd className="shrink-0 tabular-nums font-medium">
                    {formatLongDuration(data.activity.totalDurationSec)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-muted-foreground">Durée moyenne par appel</dt>
                  <dd className="shrink-0 tabular-nums font-medium">
                    {data.activity.averageDurationSec === null
                      ? '—'
                      : formatDuration(data.activity.averageDurationSec)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-muted-foreground">Appels transférés</dt>
                  <dd className="shrink-0 tabular-nums font-medium">
                    {data.activity.transferredCalls.toLocaleString('fr-FR')}
                  </dd>
                </div>
                <div
                  className="flex items-baseline justify-between gap-3 py-2.5"
                  title="Messages réellement enregistrés dans la boîte des demandes, quel que soit leur statut."
                >
                  <dt className="text-muted-foreground">Messages enregistrés</dt>
                  <dd className="shrink-0 tabular-nums font-medium">
                    {data.activity.messagesLeft.toLocaleString('fr-FR')}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-2.5 last:pb-1">
                  <dt className="text-muted-foreground">Appels hors horaires</dt>
                  <dd className="shrink-0 text-right tabular-nums font-medium">
                    {data.activity.afterHoursCalls === null ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        horaires non configurés
                      </span>
                    ) : (
                      data.activity.afterHoursCalls.toLocaleString('fr-FR')
                    )}
                  </dd>
                </div>
              </dl>
            </article>
          </div>
        </>
      )}
    </div>
  );
}
