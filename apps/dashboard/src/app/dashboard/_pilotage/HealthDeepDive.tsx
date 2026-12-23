'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, Info } from 'lucide-react';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Skeleton } from '@/components/ui/skeleton';
import type { FeatureLock } from '@/lib/api-error';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import DashboardCharts from '../DashboardCharts';
import ReservationChannels, { type ReservationChannelStat } from '../ReservationChannels';
import { PerformanceSection } from '../calls/PerformanceSection';
import type { PeriodSelection } from '../calls/PeriodMenu';
import type { CallsPerformanceResponse } from '../calls/types';
import {
  analyticsHasActivity,
  buildCallReservationsIndicator,
  type AnalyticsPoint,
  type HealthPeriod,
  type HealthTotals,
} from './health';

const EmptySlotsWidget = dynamic(() => import('../EmptySlotsWidget'), {
  ssr: false,
  loading: () => (
    <section
      aria-label="Chargement des créneaux"
      className="rounded-2xl border border-border bg-card p-3.5 shadow-sm sm:p-4 md:p-5"
    >
      <div className="mb-3 flex items-center gap-2.5">
        <Skeleton className="h-8 w-8 rounded-lg" />
        <Skeleton className="h-5 w-32 rounded-md" />
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background">
        {[1, 2, 3].map((item) => (
          <div key={item} className="grid gap-3 px-3.5 py-3 sm:grid-cols-4 sm:items-center sm:px-4">
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="hidden h-5 w-24 justify-self-end sm:block" />
          </div>
        ))}
      </div>
    </section>
  ),
});

const NoShowWidget = dynamic(() => import('../NoShowWidget'), {
  ssr: false,
});

export type HealthDeepDiveProps = {
  period: HealthPeriod;
  totals: HealthTotals | null;
  channels: ReservationChannelStat[];
  analytics: AnalyticsPoint[] | null;
  analyticsError: string | null;
  analyticsForbidden: boolean;
  analyticsLock: FeatureLock | null;
  loading: boolean;
  onRetry: () => void;
  onPeriodChange: (period: HealthPeriod) => void;
  /** Cache par période partagé avec Appels V2 (1 appel par période, pas de refetch inutile). */
  callsCache: Map<string, CallsPerformanceResponse>;
};

/**
 * Niveau 2 de la dimension 4 — approfondissement analytique. Chargé à la demande (module
 * dynamique, recharts compris). Réutilise les blocs existants sans les dupliquer :
 * `DashboardCharts`, `ReservationChannels`, `PerformanceSection` (Appels V2), `EmptySlotsWidget`,
 * `NoShowWidget`, et conserve l’ancien indicateur « Réservations téléphone » avec sa définition.
 */
export default function HealthDeepDive({
  period,
  totals,
  channels,
  analytics,
  analyticsError,
  analyticsForbidden,
  analyticsLock,
  loading,
  onRetry,
  onPeriodChange,
  callsCache,
}: HealthDeepDiveProps) {
  const router = useRouter();
  const chartsError =
    analyticsError ??
    (!analytics && !loading ? 'Impossible de charger l’évolution sur la période.' : null);
  const callReservations = totals ? buildCallReservationsIndicator(totals) : null;

  function handleCallsPeriodChange(next: PeriodSelection) {
    if (next.periode === 'today' || next.periode === '7d' || next.periode === '30d') {
      onPeriodChange(next.periode);
      return;
    }
    // Seul cas émis par Appels V2 ici : « Voir tous les appels » (période `all`), hors des
    // périodes de la santé. On ouvre la page Appels existante plutôt que d’inventer un filtre.
    router.push(`/dashboard/calls?periode=${next.periode}`);
  }

  return (
    <div className="space-y-4">
      {analyticsLock ? (
        <FeatureLockCard lock={analyticsLock} feature="Évolution sur la période" />
      ) : analyticsForbidden ? (
        <p role="status" className="text-sm text-muted-foreground">
          L’évolution sur la période est réservée aux responsables de l’établissement.
        </p>
      ) : chartsError && !analytics ? (
        <DataFetchError message={chartsError} onRetry={onRetry} retrying={loading} />
      ) : analytics ? (
        analyticsHasActivity(analytics) ? (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.55fr)_minmax(24rem,1fr)] xl:gap-4">
            <DashboardCharts analytics={analytics} />
            <ReservationChannels stats={channels} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Aucune activité enregistrée sur cette période.
          </p>
        )
      ) : (
        <div aria-busy="true" aria-label="Chargement de l’évolution" className="space-y-3">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      )}

      <section aria-labelledby="pilotage-health-calls-title" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3
            id="pilotage-health-calls-title"
            className="text-base font-semibold tracking-tight text-foreground"
          >
            Appels et conversion
          </h3>
          {callReservations && totals && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>
                Réservations téléphone :{' '}
                <span className="font-medium tabular-nums text-foreground">
                  {callReservations.value}
                </span>{' '}
                {callReservations.caption}
              </span>
              <Dialog>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    aria-label="Comprendre Réservations téléphone"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9"
                  >
                    <Info size={13} aria-hidden="true" />
                  </button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Réservations téléphone</DialogTitle>
                    <DialogDescription className="pt-2 leading-relaxed">
                      {callReservations.description}
                    </DialogDescription>
                  </DialogHeader>
                  <Link
                    href="/dashboard/calls"
                    className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4 transition-all duration-200 hover:text-primary"
                  >
                    Ouvrir les appels
                  </Link>
                </DialogContent>
              </Dialog>
            </div>
          )}
        </div>
        <PerformanceSection
          period={{ periode: period }}
          onPeriodChange={handleCallsPeriodChange}
          cache={callsCache}
        />
      </section>

      <EmptySlotsWidget />

      <details className="group border-t border-border pt-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronDown
            aria-hidden="true"
            className="h-4 w-4 shrink-0 transition-all duration-200 group-open:rotate-180"
          />
          Absences sur 90 jours
        </summary>
        <div className="mt-4 space-y-4">
          <NoShowWidget />
        </div>
      </details>
    </div>
  );
}
