'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { CalendarDays, Phone } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { useApi } from '../../lib/api';
import { useSiteSelection } from '@/features/sites/site-context';
import { ServiceOverview } from './_pilotage/ServiceOverview';
import { ServiceClose } from '@/features/service-close/service-close';
import { DecisionFocus } from './_pilotage/DecisionFocus';
import { SuppernoteActivity } from './_pilotage/SuppernoteActivity';
import { HealthSection } from './_pilotage/HealthSection';
import { resolveDayPresentation } from './_pilotage/day-presentation';
import type { Decision, TimelineSimulation } from './_pilotage/decisions';
import { findServiceSheetRequest } from './_pilotage/service-sheet';
import { formatWeekdayDate } from './_pilotage/service-context';
import { useDayReservations } from './_pilotage/use-day-reservations';
import { useServiceContext } from './_pilotage/use-service-context';

// `DashboardCharts` importe ce type depuis `./page` : on conserve l'export pour ne pas toucher
// le composant partagé.
export type { AnalyticsPoint } from './_pilotage/health';

export default function DashboardPage() {
  const { orgId } = useApi();
  const { activeSite } = useSiteSelection();
  const serviceContext = useServiceContext();
  const [timelineSimulation, setTimelineSimulation] = useState<TimelineSimulation | null>(null);
  const [primaryDecision, setPrimaryDecision] = useState<Decision | null>(null);
  const [compareSlotIndex, setCompareSlotIndex] = useState<number | null>(null);
  const [sheetSlot, setSheetSlot] = useState<HTMLDivElement | null>(null);
  const [openSimulationRequest, setOpenSimulationRequest] = useState<{
    decisionId: string;
    token: number;
  } | null>(null);
  const isDemo =
    (orgId === process.env.NEXT_PUBLIC_DEMO_RESTAURANT_ID && Boolean(orgId)) ||
    (!orgId && !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  // Date du jour du restaurant (fuseau du restaurant), jamais la date du navigateur.
  const serviceDate = serviceContext.data ? formatWeekdayDate(serviceContext.data.civilDate) : null;
  const serviceDateLoading =
    !serviceDate && (serviceContext.status === 'loading' || serviceContext.status === 'idle');
  // Détail par groupe : lecture existante `/v2/reservations/day`, uniquement quand le contexte du
  // jour est disponible et autorisé. Un échec laisse la frise agrégée intacte.
  const reservationsEnabled =
    serviceContext.status === 'ready' && Boolean(serviceContext.data) && !serviceContext.lock;
  const dayReservations = useDayReservations({
    date: serviceContext.data?.consultedDate ?? null,
    refreshKey: serviceContext.data?.generatedAt ?? null,
    enabled: reservationsEnabled,
    includeNextDay: serviceContext.data?.services.some((service) => service.crossesMidnight),
  });
  // Demain : la même lecture que la page Réservations. En échec, la ligne n'apparaît pas.
  const tomorrow = serviceContext.data
    ? format(addDays(parseISO(serviceContext.data.civilDate), 1), 'yyyy-MM-dd')
    : null;
  const tomorrowReservations = useDayReservations({ date: tomorrow, enabled: reservationsEnabled });
  // shortcut: jour civil ; les arrivées après minuit d'un service de ce soir y sont comptées.
  const tomorrowCovers = tomorrowReservations.rows
    ?.filter((row) => row.state === 'CONFIRMED')
    .reduce((sum, row) => sum + row.partySize, 0);
  const reservationsState = useMemo(
    () => ({
      status: dayReservations.status,
      rows: dayReservations.rows,
      error: dayReservations.error,
    }),
    [dayReservations.error, dayReservations.rows, dayReservations.status],
  );
  const allowGuestNames =
    activeSite?.role === 'OWNER' ||
    activeSite?.role === 'MANAGER' ||
    activeSite?.role === 'ORG_MEMBER';
  const sheetRequest = useMemo(
    () => findServiceSheetRequest(primaryDecision, serviceContext.data),
    [primaryDecision, serviceContext.data],
  );
  const requestName = allowGuestNames
    ? (dayReservations.rows?.find((row) => row.id === sheetRequest?.reservationId)?.customerName ??
      null)
    : null;
  // Intelligence temporelle : posture (préparer / accompagner / anticiper / comprendre),
  // bandeau journalier et priorisation des zones — dérivées du seul `service-context`.
  const presentation = useMemo(
    () => (serviceContext.data ? resolveDayPresentation(serviceContext.data, sheetRequest) : null),
    [serviceContext.data, sheetRequest],
  );

  function activateRequest(decisionId: string) {
    setOpenSimulationRequest((previous) => ({
      decisionId,
      token: (previous?.token ?? 0) + 1,
    }));
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1
              id="pilotage-title"
              tabIndex={-1}
              className="text-2xl font-semibold tracking-tight text-foreground outline-none md:text-3xl"
            >
              Pilotage
            </h1>
            {isDemo && (
              <StatusBadge level="neutral" className="max-[380px]:px-1.5">
                Démo
              </StatusBadge>
            )}
          </div>
          {serviceDate ? (
            <p className="mt-1 text-sm text-muted-foreground first-letter:uppercase">
              {serviceDate}
            </p>
          ) : serviceDateLoading ? (
            <Skeleton className="mt-1.5 h-5 w-36" />
          ) : (
            <span aria-hidden="true" className="mt-1 block h-5" />
          )}
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm" className="h-11 min-w-11 sm:h-10 sm:min-w-0">
            <Link href="/dashboard/calls" aria-label="Voir les appels">
              <Phone aria-hidden="true" /> <span className="hidden sm:inline">Appels</span>
            </Link>
          </Button>
          <Button asChild size="sm" className="h-11 min-w-11 sm:h-10 sm:min-w-0">
            <Link href="/dashboard/reservations">
              <CalendarDays aria-hidden="true" />{' '}
              <span className="max-[380px]:sr-only">Réservations</span>
            </Link>
          </Button>
        </div>
      </header>

      {/* Fin de service : bilan et situations à vérifier, seulement quand il y a matière. */}
      <ServiceClose variant="pilotage" onChanged={serviceContext.retry} />

      {/* Dimension 1 — Mon restaurant aujourd'hui (source unique : GET /dashboard/service-context) */}
      <ServiceOverview
        status={serviceContext.status}
        data={serviceContext.data}
        error={serviceContext.error}
        retrying={serviceContext.retrying}
        onRetry={serviceContext.retry}
        simulation={timelineSimulation}
        presentation={presentation}
        lock={serviceContext.lock}
        reservations={reservationsState}
        request={sheetRequest}
        allowGuestNames={allowGuestNames}
        requestName={requestName}
        onActivateRequest={activateRequest}
        onCompare={setCompareSlotIndex}
        onRetryReservations={dayReservations.retry}
        sheetRef={setSheetSlot}
        tomorrow={
          tomorrow && tomorrowCovers !== undefined
            ? { date: tomorrow, covers: tomorrowCovers }
            : null
        }
      />

      {/* Dimension 2 — Ce qui mérite mon attention (source unique : /decisions/summary + /decisions) */}
      <DecisionFocus
        serviceContext={serviceContext.data}
        onServiceContextRefresh={serviceContext.retry}
        onSimulationChange={setTimelineSimulation}
        attenuateOpportunities={presentation?.emphasis.opportunities === 'attenuated'}
        reservations={reservationsState}
        compareSlotIndex={compareSlotIndex}
        onCompareSlotChange={setCompareSlotIndex}
        onPrimaryDecisionChange={setPrimaryDecision}
        openSimulationRequest={openSimulationRequest}
        onOpenSimulationRequestHandled={() => setOpenSimulationRequest(null)}
        allowGuestNames={allowGuestNames}
        requestName={requestName}
        onRetryReservations={dayReservations.retry}
        sheetSlot={sheetSlot}
      />

      {/* Dimension 3 — Avec Suppernote (calls/performance?periode=today + dashboard/recent-activity) */}
      <SuppernoteActivity />

      {/* Dimension 4 — La santé de mon restaurant (dashboard/stats + dashboard/analytics, approfondissement à la demande) */}
      <HealthSection />
    </div>
  );
}
