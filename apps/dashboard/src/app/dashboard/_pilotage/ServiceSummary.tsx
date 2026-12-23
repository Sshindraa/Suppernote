'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { cn } from '@/lib/utils';
import {
  arrivalsCount,
  coversCount,
  formatLocalDateLong,
  formatLocalDateTimeLong,
  hourLabel,
  serviceRange,
  serviceStatusLabel,
  timeFromLocal,
  type ServiceDay,
} from './service-context';

type ServiceSummaryProps = {
  services: ServiceDay[];
};

/**
 * Synthèse des services de la journée : un item par service réel (libellé dérivé des bornes
 * horaires, aucun postulat midi/soir), interactif — dépliage en place des créneaux, des volumes
 * et des particularités. Aucune redirection systématique.
 */
export function ServiceSummary({ services }: ServiceSummaryProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (services.length === 0) return null;
  // Service unique : l'heure, l'état et le total sont déjà lus plus haut, seul le détail reste.
  const single = services.length === 1;

  return (
    <div className="min-w-0">
      {!single && <h3 className="text-sm font-medium text-foreground">Services</h3>}
      <ul className={cn(!single && 'mt-1.5 divide-y divide-border border-y border-border sm:mt-2')}>
        {services.map((service) => {
          const expanded = expandedId === service.id;
          const covers = service.indicators?.covers.confirmedForService;
          const detailId = `pilotage-service-detail-${service.id}`;
          return (
            <li key={service.id} className="min-w-0">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={detailId}
                onClick={() =>
                  setExpandedId((current) => (current === service.id ? null : service.id))
                }
                className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-left transition-all duration-200 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:py-3"
              >
                {single ? (
                  <span className="text-sm font-medium text-foreground">Détail du service</span>
                ) : (
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="text-sm font-medium text-foreground">
                      Service {serviceRange(service)}
                    </span>
                    <StatusBadge level={service.status === 'IN_PROGRESS' ? 'progress' : 'neutral'}>
                      {serviceStatusLabel(service.status)}
                    </StatusBadge>
                  </span>
                )}
                <span className="flex shrink-0 items-center gap-2 text-sm tabular-nums text-muted-foreground">
                  {!single &&
                    (covers === undefined ? (
                      '—'
                    ) : (
                      <>
                        <span className="font-semibold text-foreground">
                          {covers.toLocaleString('fr-FR')}
                        </span>
                        <span>{covers > 1 ? 'couverts réservés' : 'couvert réservé'}</span>
                      </>
                    ))}
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'h-4 w-4 shrink-0 transition-all duration-200',
                      expanded && 'rotate-180',
                    )}
                  />
                </span>
              </button>

              {expanded && (
                <div
                  id={detailId}
                  className="space-y-3 pb-4 pt-1 text-sm transition-all duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
                >
                  <ServiceDetail service={service} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ServiceDetail({ service }: { service: ServiceDay }) {
  const indicators = service.indicators;
  const arrivals = service.arrivals;
  const windows = arrivals?.windows ?? [];
  const pendingHuman = indicators?.categories.awaitingHumanValidation.covers ?? 0;
  const pendingCard = indicators?.categories.awaitingCardGuarantee.covers ?? 0;
  const pendingOther = indicators?.categories.otherPending.covers ?? 0;
  const expiredCard = indicators?.categories.expired.covers ?? 0;
  const failedCard = indicators?.categories.failed.covers ?? 0;

  const particularities: string[] = [];
  if (service.crossesMidnight) {
    particularities.push(
      `Service après minuit : fin à ${timeFromLocal(service.endLocal)} (${formatLocalDateTimeLong(service.endLocal)}).`,
    );
  }
  if (service.lastBookingTime) {
    particularities.push(`Dernier créneau de réservation : ${hourLabel(service.lastBookingTime)}.`);
  }

  return (
    <>
      {indicators ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Couverts réservés</dt>
            <dd className="tabular-nums text-foreground">
              {indicators.covers.confirmedForService.toLocaleString('fr-FR')}
            </dd>
          </div>
          {service.status === 'IN_PROGRESS' && (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Encore attendus</dt>
              <dd className="tabular-nums text-foreground">
                {indicators.covers.stillExpected.toLocaleString('fr-FR')}
              </dd>
            </div>
          )}
          {pendingHuman > 0 && (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Votre réponse</dt>
              <dd className="tabular-nums text-foreground">
                {coversCount(pendingHuman)} en attente
              </dd>
            </div>
          )}
          {pendingCard > 0 && (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Empreinte bancaire</dt>
              <dd className="tabular-nums text-foreground">
                {coversCount(pendingCard)} en attente
              </dd>
            </div>
          )}
          {pendingOther > 0 && (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">En attente non classés</dt>
              <dd className="tabular-nums text-foreground">{coversCount(pendingOther)}</dd>
            </div>
          )}
          {expiredCard > 0 && (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Empreinte expirée</dt>
              <dd className="tabular-nums text-foreground">{coversCount(expiredCard)}</dd>
            </div>
          )}
          {failedCard > 0 && (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Empreinte échouée</dt>
              <dd className="tabular-nums text-foreground">{coversCount(failedCard)}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">Indicateurs indisponibles pour ce service.</p>
      )}

      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">Créneaux d’arrivée</p>
        {!arrivals ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Créneaux d’arrivée indisponibles pour ce service.
          </p>
        ) : windows.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Aucune arrivée prévue pour ce service.
          </p>
        ) : (
          <ul className="mt-1 space-y-1">
            {windows.map((window) => (
              <li
                key={window.start}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-xs tabular-nums"
              >
                <span className="text-foreground">
                  {timeFromLocal(window.startLocal)} – {timeFromLocal(window.endLocal)}
                </span>
                <span className="text-muted-foreground">
                  {coversCount(window.covers)} {window.covers > 1 ? 'réservés' : 'réservé'} ·{' '}
                  {arrivalsCount(window.arrivals)}
                  {window.pendingCovers > 0
                    ? ` · ${coversCount(window.pendingCovers)} en attente`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {particularities.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {particularities.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}

      <Link
        href={`/dashboard/reservations?date=${encodeURIComponent(service.operatingDate)}`}
        className="inline-flex min-h-11 items-center text-xs font-medium text-muted-foreground underline underline-offset-4 transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
      >
        Voir les réservations du {formatLocalDateLong(service.operatingDate)}
      </Link>
    </>
  );
}
