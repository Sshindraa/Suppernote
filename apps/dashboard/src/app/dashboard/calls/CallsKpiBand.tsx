'use client';

import { Info } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatAggregateEUR, formatRate } from './call-format';
import type { CallsSummary } from './types';

export interface CallsKpiItem {
  key: string;
  label: string;
  value: string;
  caption?: string;
  description: string;
  delta?: string | null;
}

/**
 * Bande de synthèse partagée par la page Appels : alimentée par le `summary` de
 * `calls/history`, sans second appel réseau ni bande dupliquée dans les statistiques.
 */
export function buildCallsKpiItems(summary: CallsSummary): CallsKpiItem[] {
  return [
    {
      key: 'calls',
      label: 'Appels reçus',
      value: summary.callsReceived.toLocaleString('fr-FR'),
      caption: 'sur la période',
      description:
        "Appels enregistrés pour le restaurant sur la période, selon la date de réception de l'appel dans le fuseau horaire du restaurant.",
    },
    {
      key: 'linked',
      label: 'Réservations liées',
      value: summary.linkedReservations.toLocaleString('fr-FR'),
      caption:
        summary.callsReceived > 0
          ? `${formatRate(summary.conversionRate)} des appels`
          : 'aucun appel sur la période',
      description:
        "Réservations distinctes rattachées aux appels de la période par leur identifiant d'appel, quel que soit leur statut actuel. Ce n'est pas le nombre d'issues « Réservé ». Les statuts peuvent évoluer après l'appel.",
    },
    {
      key: 'covers',
      label: 'Couverts confirmés',
      value: summary.confirmedCovers.toLocaleString('fr-FR'),
      caption:
        summary.confirmedReservations > 0
          ? `${summary.confirmedReservations.toLocaleString('fr-FR')} réservation${summary.confirmedReservations > 1 ? 's' : ''} confirmée${summary.confirmedReservations > 1 ? 's' : ''}`
          : 'aucune réservation confirmée',
      description:
        "Somme des couverts des réservations liées aux appels de la période dont le statut actuel est confirmé. Annulations et absences sont exclues. L'attribution reste celle de la date de réception de l'appel.",
    },
    {
      key: 'revenue',
      label: 'CA estimé',
      value: formatAggregateEUR(summary.estimatedRevenue),
      caption:
        summary.estimatedRevenue === null
          ? summary.confirmedReservations === 0
            ? 'aucune réservation confirmée'
            : 'montants indisponibles'
          : summary.estimatedRevenuePartial
            ? 'estimation partielle'
            : 'réservations confirmées',
      description:
        "Somme des montants estimés des réservations liées confirmées, arrondie à l'euro le plus proche. Un montant indisponible n'est jamais compté comme zéro ; l'estimation est alors partielle. Ce n'est ni du chiffre d'affaires encaissé, ni du chiffre d'affaires garanti.",
    },
  ];
}

export function CallsKpiBand({
  items,
  ariaLabel = 'Indicateurs de la période',
  reserveDeltaLine = false,
}: {
  items: CallsKpiItem[];
  ariaLabel?: string;
  reserveDeltaLine?: boolean;
}) {
  return (
    <section
      aria-label={ariaLabel}
      className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-border"
    >
      {items.map((item) => {
        const longValue = item.value.length > 10;
        return (
          <article
            key={item.key}
            aria-label={`Indicateur ${item.label}`}
            className="flex min-w-0 flex-col border-border px-3 py-2.5 max-sm:odd:border-r max-sm:[&:nth-child(-n+2)]:border-b lg:px-5"
          >
            <div className="flex min-h-5 items-center justify-between gap-1">
              <p className="text-xs font-medium leading-snug text-muted-foreground sm:text-sm">
                {item.label}
              </p>
              <Dialog>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Comprendre ${item.label}`}
                    className="-my-2 -mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Info size={13} aria-hidden="true" />
                  </button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{item.label}</DialogTitle>
                    <DialogDescription className="pt-2 leading-relaxed">
                      {item.description}
                    </DialogDescription>
                  </DialogHeader>
                </DialogContent>
              </Dialog>
            </div>
            <p
              className={
                longValue
                  ? 'mt-0.5 whitespace-nowrap text-lg font-semibold leading-tight tabular-nums tracking-tight text-foreground sm:mt-1 sm:text-2xl lg:text-3xl'
                  : 'mt-0.5 whitespace-nowrap text-xl font-semibold leading-tight tabular-nums tracking-tight text-foreground sm:mt-1 sm:text-2xl lg:text-3xl'
              }
            >
              {item.value}
            </p>
            {reserveDeltaLine && (
              <p className="mt-0.5 min-h-4 text-xs leading-snug text-muted-foreground">
                {item.delta ? `${item.delta} vs période précédente` : '\u00A0'}
              </p>
            )}
            {item.caption && (
              <p className="mt-0.5 hidden text-xs leading-snug text-muted-foreground sm:block">
                {item.caption}
              </p>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function CallsKpiBandSkeleton() {
  return (
    <section
      aria-hidden="true"
      className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-border"
    >
      {[1, 2, 3, 4].map((index) => (
        <div
          key={index}
          className="min-w-0 border-border px-3 py-2.5 max-sm:odd:border-r max-sm:[&:nth-child(-n+2)]:border-b lg:px-5"
        >
          <div className="flex items-center justify-between gap-1">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="size-6 rounded-lg" />
          </div>
          <Skeleton className="mt-2 h-6 w-24 max-w-full" />
          <Skeleton className="mt-2 hidden h-3 w-28 max-w-full sm:block" />
        </div>
      ))}
    </section>
  );
}
