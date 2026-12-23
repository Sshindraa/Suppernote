'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { fr } from 'date-fns/locale';
import { ServiceCardBadges, useServiceCards } from '@/components/reservation/service-card-badges';
import { VipBadge } from '@/components/reservations/VipBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api';
import { getDayReservations } from '@/lib/day-reservations';
import { cn } from '@/lib/utils';
import { serviceOf } from '@/lib/service-period';
import { getErrorMessage, type Reservation } from '@/types/api';
import { RoomStatistics } from './RoomStatistics';
import { summarizeBriefing, upcomingReservations } from './briefing-summary';
import { reservationTime } from '@/lib/reservation-confirmation';
import { RestaurantTimeNotice } from '@/components/RestaurantTimeNotice';
import { useRestaurantTimeZone } from '@/lib/use-restaurant-time';
import { zonedClock, zonedDayKey } from '@/lib/zoned-time';

const REFRESH_MS = 30_000;

export default function BriefingPage() {
  const { get, orgId } = useApi();
  // Le service du jour est celui du restaurant ; sans son fuseau, aucun jour n'est deviné.
  const timeZone = useRestaurantTimeZone();
  const today = timeZone ? zonedDayKey(new Date(), timeZone) : '';
  // Les lignes restent attachées à leur maison et à leur jour : jamais montrées ailleurs.
  const scope = `${orgId}|${today}`;
  const [loaded, setLoaded] = useState<{ scope: string; rows: Reservation[] } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  // Augmente à chaque relecture : les fiches et la salle se relisent avec la liste.
  const [revision, setRevision] = useState(0);
  const reservations = loaded?.scope === scope ? loaded.rows : null;

  useEffect(() => {
    if (!orgId || !today) return;
    setError('');
    const controller = new AbortController();
    const load = () =>
      getDayReservations(get, today, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return;
          setLoaded({ scope: `${orgId}|${today}`, rows: data });
          setLoadedAt(new Date());
          setError('');
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setError(getErrorMessage(err, 'Impossible de charger le briefing.'));
        });
    // Un onglet caché ne relit pas et se recharge au retour.
    const refresh = () => {
      if (document.hidden) return;
      setRevision((count) => count + 1);
      void load();
    };
    void load();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [get, orgId, today, attempt]);

  const rows = upcomingReservations(reservations ?? []);
  const serviceCards = useServiceCards(
    rows.map((reservation) => reservation.id),
    revision,
  );
  // Sans les fiches, un zéro serait faux : « aucune allergie » ne s'affiche que si on le sait.
  const cardsUnavailable = rows.some((row) => serviceCards.unavailable.has(row.id));
  const cardsUnknown = rows.some((row) => !serviceCards.cards.has(row.id));
  const summary = summarizeBriefing(
    rows.map((reservation) => ({ reservation, card: serviceCards.cards.get(reservation.id) })),
  );
  const tiles = [
    { label: 'Réservations', value: summary.reservations },
    { label: 'Couverts', value: summary.covers },
    { label: 'VIP', value: summary.vip },
    {
      label: 'Allergies et restrictions',
      value: cardsUnknown ? null : summary.allergies,
      alert: true,
    },
    { label: 'Occasions', value: cardsUnknown ? null : summary.occasions },
    { label: 'Risque d’absence', value: cardsUnknown ? null : summary.noShowRisks, alert: true },
  ];
  // Repères midi / soir seulement quand la journée a les deux services.
  const splitServices = new Set(rows.map((row) => serviceOf(row.reservedAt, timeZone))).size > 1;

  const staleNotice = error && loadedAt && (
    <p role="alert" className="text-sm text-destructive">
      Mise à jour impossible. Données de{' '}
      {timeZone ? zonedClock(loadedAt, timeZone) : format(loadedAt, 'HH:mm')}.
    </p>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
          Briefing du service
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Aujourd’hui
          {today ? `, ${format(parseISO(today), 'EEEE d MMMM', { locale: fr })}` : ''}
        </p>
      </div>

      {!timeZone ? (
        <RestaurantTimeNotice />
      ) : error && reservations === null ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-start gap-3 pt-6 text-sm text-destructive">
            <div className="space-y-3">
              <p role="alert">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="transition-all duration-200"
                onClick={() => setAttempt((count) => count + 1)}
              >
                Réessayer
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : reservations === null ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : rows.length === 0 ? (
        <>
          {staleNotice}
          <p className="text-sm text-muted-foreground">Aucune réservation à servir aujourd’hui.</p>
        </>
      ) : (
        <>
          {staleNotice}
          {cardsUnavailable && (
            <p role="alert" className="text-sm text-destructive">
              Les fiches clients ne se chargent pas : les allergies peuvent manquer. Vérifiez-les
              auprès des clients. Nouvel essai automatique dans quelques instants.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {tiles.map((tile) => (
              <Card
                key={tile.label}
                className={cn(
                  tile.alert &&
                    tile.value !== null &&
                    tile.value > 0 &&
                    'border-foreground bg-secondary',
                )}
              >
                <CardContent className="flex h-full flex-col justify-between gap-2 p-4">
                  <p className="text-sm font-medium leading-tight text-muted-foreground">
                    {tile.label}
                  </p>
                  <p className="text-3xl font-semibold tabular-nums leading-none tracking-tight text-foreground">
                    {tile.value ?? (
                      <>
                        <span aria-hidden>—</span>
                        <span className="sr-only">
                          {cardsUnavailable ? 'Indisponible' : 'Chargement'}
                        </span>
                      </>
                    )}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardContent className="p-0">
              <ol aria-label="Réservations du jour" className="divide-y divide-border text-sm">
                {rows.map((reservation, index) => {
                  const customerId = serviceCards.cards.get(reservation.id)?.customerId;
                  const service = serviceOf(reservation.reservedAt, timeZone);
                  const serviceRows = rows.filter(
                    (row) => serviceOf(row.reservedAt, timeZone) === service,
                  );
                  return (
                    <Fragment key={reservation.id}>
                      {splitServices &&
                        (index === 0 ||
                          serviceOf(rows[index - 1].reservedAt, timeZone) !== service) && (
                          <li className="bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
                            <span className="text-sm font-semibold text-foreground">{service}</span>{' '}
                            · {serviceRows.length} réservation{serviceRows.length === 1 ? '' : 's'}{' '}
                            · {serviceRows.reduce((sum, row) => sum + row.partySize, 0)} couverts
                          </li>
                        )}
                      <li className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
                        <div className="flex min-w-0 items-center gap-4">
                          <time
                            dateTime={reservationTime(reservation)}
                            className="w-14 shrink-0 font-semibold tabular-nums"
                          >
                            {zonedClock(new Date(reservationTime(reservation)), timeZone)}
                          </time>
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {customerId ? (
                                <Link
                                  href={`/dashboard/customers/crm/${customerId}`}
                                  className="block break-words font-medium transition-all duration-200 hover:underline"
                                >
                                  {reservation.customerName}
                                </Link>
                              ) : (
                                <p className="break-words font-medium">
                                  {reservation.customerName}
                                </p>
                              )}
                              <VipBadge isVip={reservation.isVip} compact />
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {reservation.partySize} couvert
                              {reservation.partySize > 1 ? 's' : ''}
                              {reservation.table?.name ? ` · ${reservation.table.name}` : ''}
                            </p>
                            {reservation.specialRequests && (
                              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
                                {reservation.specialRequests}
                              </p>
                            )}
                          </div>
                        </div>
                        <ServiceCardBadges reservationId={reservation.id} state={serviceCards} />
                      </li>
                    </Fragment>
                  );
                })}
              </ol>
            </CardContent>
          </Card>
        </>
      )}
      {today && <RoomStatistics key={orgId} today={today} revision={revision} />}
    </div>
  );
}
