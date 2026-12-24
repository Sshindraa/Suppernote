'use client';

import Link from 'next/link';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { FeatureLock } from '@/lib/api-error';
import { ContextualHeadline } from './ContextualHeadline';
import { ServiceSummary } from './ServiceSummary';
import { ServiceTimeline } from './ServiceTimeline';
import { resolveDayPresentation, type DayPresentation } from './day-presentation';
import { coversReserved, type ServiceContextResponse } from './service-context';
import type { TimelineSimulation } from './decisions';
import type { ServiceSheetRequest, SheetReservationsState } from './service-sheet';
import type { ServiceContextStatus } from './use-service-context';

export type ServiceOverviewProps = {
  status: ServiceContextStatus;
  data: ServiceContextResponse | null;
  error: string | null;
  retrying: boolean;
  onRetry: () => void;
  /** Segments simulés « Voir l’impact » (aucune écriture) ajoutés à la frise. */
  simulation?: TimelineSimulation | null;
  /** Présentation calculée par la page (posture, bandeau, priorités) ; recalculée sinon. */
  presentation?: DayPresentation | null;
  /** Fonction absente de la formule (CAPABILITY_NOT_INCLUDED / ouverture) : carte calme. */
  lock?: FeatureLock | null;
  /** Détail par groupe (lecture existante `/v2/reservations/day`, optionnelle). */
  reservations?: SheetReservationsState | null;
  /** Demande éligible ancrée sur son créneau (identifiant de décision existant). */
  request?: ServiceSheetRequest | null;
  allowGuestNames?: boolean;
  requestName?: string | null;
  onActivateRequest?: (decisionId: string) => void;
  onCompare?: (slotIndex: number | null) => void;
  onRetryReservations?: () => void;
  /** Emplacement de l'examen d'une demande, sous les heures de la frise. */
  sheetRef?: (node: HTMLDivElement | null) => void;
  /** Couverts déjà confirmés pour demain ; null tant qu'on ne les connaît pas. */
  tomorrow?: { date: string; covers: number } | null;
};

/**
 * Dimension 1 de Pilotage — « Mon restaurant aujourd'hui » : bandeau journalier (posture et état
 * du jour dérivés de `service-context`), chiffre contextuel, observation déterministe, frise
 * signature et synthèse des services. Chaque état (chargement, erreur, interdit, fermé, horaires
 * inconnus, vide, indicateurs indisponibles, fonction hors formule) est explicite ; les données
 * précédentes restent affichées pendant un rafraîchissement ou après une erreur non bloquante.
 */
export function ServiceOverview({
  status,
  data,
  error,
  retrying,
  onRetry,
  simulation = null,
  presentation = null,
  lock = null,
  reservations = null,
  request = null,
  allowGuestNames = false,
  requestName = null,
  onActivateRequest,
  onCompare,
  onRetryReservations,
  sheetRef,
  tomorrow = null,
}: ServiceOverviewProps) {
  if (lock) {
    return <FeatureLockCard lock={lock} feature="Mon restaurant aujourd’hui" />;
  }

  if (status === 'forbidden') {
    return (
      <section aria-label="Mon restaurant aujourd’hui">
        <Card className="p-4 sm:p-6 lg:p-8">
          <p role="status" className="text-sm text-muted-foreground">
            {error ?? 'Le contexte du jour est réservé aux responsables de l’établissement.'}
          </p>
        </Card>
      </section>
    );
  }

  if (!data) {
    if (error) {
      return (
        <section aria-label="Mon restaurant aujourd’hui">
          <DataFetchError message={error} onRetry={onRetry} retrying={retrying} />
        </section>
      );
    }
    return <ServiceOverviewSkeleton />;
  }

  const resolved = presentation ?? resolveDayPresentation(data);
  const hasPlanning =
    data.operationalContext !== 'CLOSED_DAY' &&
    data.operationalContext !== 'HOURS_UNKNOWN' &&
    data.services.length > 0;
  const hasWindows =
    data.services.some((service) => (service.arrivals?.windows.length ?? 0) > 0) ||
    Boolean(simulation) ||
    Boolean(request);

  return (
    <section
      aria-label="Mon restaurant aujourd’hui"
      aria-busy={retrying}
      data-day-state={resolved.banner.state}
      data-posture={resolved.posture}
    >
      {error && (
        <div className="mb-3">
          <DataFetchError message={error} onRetry={onRetry} retrying={retrying} />
        </div>
      )}
      <Card className="min-w-0 p-4 sm:p-6 lg:p-8">
        <ContextualHeadline presentation={resolved} />
        {tomorrow && (
          <Link
            href={`/dashboard/reservations?date=${tomorrow.date}`}
            className="mt-1 flex w-fit min-h-11 items-center gap-2 text-sm text-muted-foreground transition-all duration-200 hover:text-foreground"
          >
            Demain : {coversReserved(tomorrow.covers)}
          </Link>
        )}
        {hasPlanning && hasWindows && (
          <div className="mt-6 min-w-0 border-t border-border pt-4 sm:mt-7 sm:pt-5">
            <ServiceTimeline
              context={data}
              simulation={simulation}
              reservations={reservations}
              request={request}
              allowGuestNames={allowGuestNames}
              requestName={requestName}
              onActivateRequest={onActivateRequest}
              onCompare={onCompare}
              onRetryReservations={onRetryReservations}
              sheetRef={sheetRef}
            />
          </div>
        )}
        {hasPlanning && (
          <div className="mt-6 min-w-0 border-t border-border pt-4 sm:mt-7 sm:pt-5">
            <ServiceSummary services={data.services} />
          </div>
        )}
      </Card>
    </section>
  );
}

function ServiceOverviewSkeleton() {
  return (
    <section aria-label="Mon restaurant aujourd’hui" aria-busy="true">
      <Card className="min-w-0 p-4 sm:p-6 lg:p-8">
        <span className="sr-only">Chargement du service du jour</span>
        <Skeleton className="h-4 w-56 max-w-full" />
        <Skeleton className="mt-4 h-12 w-64 max-w-full" />
        <Skeleton className="mt-3 h-5 w-72 max-w-full" />
        <div className="mt-7 border-t border-border pt-5">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="mt-3 h-[168px] w-full rounded-xl" />
        </div>
        <div className="mt-7 border-t border-border pt-5">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="mt-3 h-11 w-full" />
          <Skeleton className="mt-1 h-11 w-full" />
        </div>
      </Card>
    </section>
  );
}
