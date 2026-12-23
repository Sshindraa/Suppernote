'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { CallsPerformanceResponse } from '../calls/types';
import {
  HEALTH_PERIOD_CAPTION,
  HEALTH_PERIOD_OPTIONS,
  VARIATION_REASON_COPY,
  VARIATION_UNAVAILABLE_NOTE,
  buildHealthIndicatorRows,
  formatVariation,
  type HealthPeriod,
  type HealthTotals,
} from './health';
import { useHealthData } from './use-health-data';

const HealthDeepDive = dynamic(() => import('./HealthDeepDive'), {
  ssr: false,
  loading: () => <HealthDeepDiveSkeleton />,
});

const HEADING_ID = 'pilotage-health-title';
const DEEP_DIVE_ID = 'pilotage-health-deep';
const UNAVAILABLE_MESSAGE = 'Les statistiques de la période n’ont pas pu être chargées.';
const FORBIDDEN_MESSAGE =
  'Les statistiques de la période sont réservées aux responsables de l’établissement.';

export type HealthSectionProps = {
  /**
   * Totaux de la période précédente quand une source fiable les expose. Aucune source ne les
   * expose aujourd’hui (`/dashboard/stats` n’a pas de `previousSummary`) : les variations sont
   * alors neutralisées, jamais inventées.
   */
  previousTotals?: HealthTotals | null;
};

/**
 * Dimension 4 de Pilotage — « La santé de mon restaurant ».
 *
 * Niveau 1 : trois indicateurs lisibles (Réservations prises, Couverts réservés, CA estimé),
 * période par défaut « 7 derniers jours », variations discrètes uniquement si calculables.
 * Niveau 2 : bouton « Approfondir » (`aria-expanded`) qui charge à la demande l’ensemble de
 * l’analyse existante (graphiques, canaux, appels et conversion, journées peu remplies, absences).
 * Une erreur analytics reste locale au bloc ; les indicateurs indisponibles ne deviennent jamais
 * des zéros.
 */
export function HealthSection({ previousTotals = null }: HealthSectionProps) {
  const health = useHealthData();
  const [expanded, setExpanded] = useState(false);
  const [everExpanded, setEverExpanded] = useState(false);
  const [deepPeriod, setDeepPeriod] = useState<HealthPeriod>(health.period);
  const [callsCache] = useState(() => new Map<string, CallsPerformanceResponse>());

  const effectiveDeepPeriod = expanded ? health.period : deepPeriod;
  const rows = health.totals ? buildHealthIndicatorRows(health.totals, previousTotals) : [];
  const anyVariation = rows.some((row) => row.variation.available);
  const periodCaption = HEALTH_PERIOD_CAPTION[health.period];
  const firstLoading = rows.length === 0 && health.loading && !health.statsError;
  const unavailable = rows.length === 0 && !health.statsForbidden && !firstLoading;

  function toggleDeepDive() {
    const next = !expanded;
    setExpanded(next);
    if (next) {
      setEverExpanded(true);
      setDeepPeriod(health.period);
    }
  }

  function changePeriod(next: HealthPeriod) {
    health.setPeriod(next);
    if (expanded) setDeepPeriod(next);
  }

  if (health.statsLock) {
    return <FeatureLockCard lock={health.statsLock} feature="La santé de mon restaurant" />;
  }

  return (
    <section
      aria-labelledby={HEADING_ID}
      aria-busy={health.loading || undefined}
      className="min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2
            id={HEADING_ID}
            className="text-lg font-semibold tracking-tight text-foreground sm:text-xl"
          >
            La santé de mon restaurant
          </h2>
          <Dialog>
            <DialogTrigger asChild>
              <button
                type="button"
                aria-label="Comprendre la santé de mon restaurant"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9"
              >
                <Info size={13} aria-hidden="true" />
              </button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>La santé de mon restaurant</DialogTitle>
                <DialogDescription className="space-y-2 pt-2 leading-relaxed">
                  <span className="block">
                    Les trois indicateurs portent sur les réservations créées sur la période (date
                    d’enregistrement), et non sur les réservations prévues pendant la période. Le CA
                    estimé n’est ni encaissé ni garanti.
                  </span>
                  <span className="block">
                    {VARIATION_REASON_COPY['no-data']} {VARIATION_REASON_COPY['base-zero']}{' '}
                    {VARIATION_REASON_COPY['not-comparable']}
                  </span>
                </DialogDescription>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        </div>

        <div className="relative shrink-0 sm:hidden">
          <select
            value={health.period}
            onChange={(event) => changePeriod(event.target.value as HealthPeriod)}
            aria-label="Période d’analyse"
            className="h-11 appearance-none rounded-lg border border-border bg-card py-0 pl-3 pr-8 text-xs font-semibold text-foreground shadow-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring"
          >
            {HEALTH_PERIOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
        </div>

        <div
          role="group"
          aria-label="Période d’analyse"
          className="hidden shrink-0 grid-cols-3 gap-1 rounded-xl border border-border bg-card p-1 sm:grid"
        >
          {HEALTH_PERIOD_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => changePeriod(option.value)}
              aria-pressed={health.period === option.value}
              className={cn(
                'min-h-11 rounded-lg px-4 py-2 text-center text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8',
                health.period === option.value
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <Card className="mt-3 min-w-0 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-xs text-muted-foreground">Activité · {periodCaption}</p>
          {health.refreshing && (
            <p role="status" className="text-xs text-muted-foreground">
              Mise à jour…
            </p>
          )}
        </div>

        {health.statsForbidden ? (
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            {health.statsError ?? FORBIDDEN_MESSAGE}
          </p>
        ) : firstLoading ? (
          <div
            aria-busy="true"
            aria-label="Chargement des indicateurs de la période"
            className="mt-4 space-y-5"
          >
            {[1, 2, 3].map((item) => (
              <div key={item} className="flex items-end justify-between gap-4">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-44" />
                </div>
                <Skeleton className="h-8 w-24" />
              </div>
            ))}
          </div>
        ) : unavailable ? (
          <div role="status" className="mt-4 space-y-2">
            <p className="text-sm font-medium text-foreground">
              Indicateurs indisponibles pour le moment
            </p>
            <p className="text-sm text-muted-foreground">
              {health.statsError ?? UNAVAILABLE_MESSAGE}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={health.retry}
              disabled={health.loading}
              className="mt-1 h-11 min-h-11 transition-all duration-200"
            >
              Réessayer
            </Button>
          </div>
        ) : rows.length > 0 ? (
          <>
            {health.statsError && (
              <div className="mt-4">
                <DataFetchError
                  message={health.statsError}
                  onRetry={health.retry}
                  retrying={health.loading}
                />
              </div>
            )}
            <dl className="mt-4 space-y-5">
              {rows.map((row) => (
                <div
                  key={row.key}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1"
                >
                  <dt className="min-w-0">
                    <span className="flex items-center gap-1">
                      <span className="text-sm font-medium text-foreground">{row.label}</span>
                      <Dialog>
                        <DialogTrigger asChild>
                          <button
                            type="button"
                            aria-label={`Comprendre ${row.label}`}
                            className="-my-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:w-8"
                          >
                            <Info size={13} aria-hidden="true" />
                          </button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>{row.label}</DialogTitle>
                            <DialogDescription className="pt-2 leading-relaxed">
                              {row.description}
                            </DialogDescription>
                          </DialogHeader>
                          <Link
                            href={row.historyHref}
                            className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4 transition-all duration-200 hover:text-primary"
                          >
                            Ouvrir l’historique
                          </Link>
                        </DialogContent>
                      </Dialog>
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                      {row.caption}
                    </span>
                  </dt>
                  <dd className="text-right">
                    <span className="whitespace-nowrap text-2xl font-semibold tabular-nums tracking-tight text-foreground lg:text-3xl">
                      {row.value}
                    </span>
                    {anyVariation && (
                      <span className="mt-0.5 block whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                        {formatVariation(row.variation) ?? 'Comparaison indisponible'}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {!anyVariation && (
              <p className="mt-4 text-xs leading-snug text-muted-foreground">
                {VARIATION_UNAVAILABLE_NOTE}
              </p>
            )}
          </>
        ) : null}

        {!health.statsForbidden && (
          <div className="mt-6 border-t border-border pt-4">
            <button
              type="button"
              onClick={toggleDeepDive}
              aria-expanded={expanded}
              aria-controls={DEEP_DIVE_ID}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {expanded ? 'Réduire' : 'Approfondir'}
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'h-4 w-4 shrink-0 transition-all duration-200',
                  expanded && 'rotate-180',
                )}
              />
            </button>
          </div>
        )}
      </Card>

      <div id={DEEP_DIVE_ID} hidden={!everExpanded || !expanded} className="mt-4 min-w-0">
        {everExpanded && (
          <div className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
            <HealthDeepDive
              period={effectiveDeepPeriod}
              totals={health.totals}
              channels={health.channels}
              analytics={health.analytics}
              analyticsError={health.analyticsError}
              analyticsForbidden={health.analyticsForbidden}
              analyticsLock={health.analyticsLock}
              loading={health.loading}
              onRetry={health.retry}
              onPeriodChange={health.setPeriod}
              callsCache={callsCache}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function HealthDeepDiveSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement de l’analyse" className="space-y-4">
      <Skeleton className="h-64 rounded-2xl" />
      <Skeleton className="h-52 rounded-2xl" />
    </div>
  );
}
