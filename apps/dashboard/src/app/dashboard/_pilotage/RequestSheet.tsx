'use client';

import Link from 'next/link';
import { ChevronDown, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { DecisionLinkAction, ImpactSimulation } from './decisions';
import { ArrivalGroups, ArrivalSwatch, GroupsStatusNote } from './ServiceTimeline';
import { coversCount } from './service-context';
import type { SheetReservationsState, SheetSlotDetail } from './service-sheet';

function difference(from: number, to: number): string {
  if (from === to) return 'inchangé';
  return `${to > from ? '+' : '−'}${Math.abs(to - from)}`;
}

/**
 * Effet et décision, juste sous les heures de la frise. La colonne de gauche est toujours l'heure
 * demandée ; l'heure essayée vient à droite, face aux mêmes mesures. La confirmation n'existe que
 * pour l'heure demandée, et le retour à cette heure se trouve ailleurs que la confirmation : un
 * double appui ne peut pas enchaîner les deux.
 */
export function RequestSheet({
  requested,
  tried,
  name,
  detail,
  reservations,
  timeZone,
  confirmLabel,
  blockedReason,
  link,
  confirming,
  notice,
  error,
  onConfirm,
  onBackToRequested,
  onClose,
  onRetryReservations,
}: {
  requested: ImpactSimulation;
  /** Heure essayée, `null` tant que l'on regarde l'heure demandée. */
  tried: ImpactSimulation | null;
  name: string | null;
  detail: SheetSlotDetail | null;
  reservations: SheetReservationsState | null;
  timeZone: string;
  confirmLabel: string | null;
  blockedReason: string | null;
  link: DecisionLinkAction | null;
  confirming: boolean;
  notice: string | null;
  error: string | null;
  onConfirm: () => void;
  onBackToRequested: () => void;
  onClose: () => void;
  onRetryReservations?: () => void;
}) {
  const shown = tried ?? requested;
  const rows = [
    {
      label: 'À la même minute',
      from: requested.sameMinuteCovers,
      to: tried ? tried.sameMinuteCovers : null,
    },
    {
      label: 'Au pic, sur 30 min',
      from: requested.peak?.covers ?? null,
      to: tried?.peak?.covers ?? null,
    },
  ].filter((row) => row.from !== null || row.to !== null);
  const button = 'min-h-11 transition-all duration-200 lg:min-h-9';

  return (
    <div
      role="group"
      aria-label="Examen de la demande"
      data-request-sheet
      className="mt-1 border-t border-border pt-3 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
    >
      <div className="grid gap-x-10 gap-y-2.5 md:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_auto] lg:items-end">
        <div className="flex min-h-9 items-center justify-between gap-3 md:col-span-2 lg:col-span-1 lg:self-start">
          <p className="min-w-0 break-words text-base font-semibold text-foreground">
            {name ?? 'Demande'}, {requested.partySize}{' '}
            {requested.partySize > 1 ? 'personnes' : 'personne'}
          </p>
          {tried && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(button, '-my-1 shrink-0 underline underline-offset-4')}
              onClick={onBackToRequested}
              disabled={confirming}
            >
              Revenir à {requested.originalTimeLabel}
            </Button>
          )}
        </div>

        <table className="w-full table-fixed text-left text-sm tabular-nums md:w-[26rem]">
          <caption className="sr-only">Personnes qui arrivent, selon l’heure du groupe</caption>
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="w-[38%] pb-1 font-normal">
                Arrivées
              </th>
              <th scope="col" className="w-[28%] pb-1 font-normal">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <ArrivalSwatch kind="requested" />
                  <span className="font-medium text-foreground">{requested.originalTimeLabel}</span>
                </span>
                <span className="block">demandé</span>
              </th>
              <th scope="col" className="pb-1 font-normal">
                {tried ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <ArrivalSwatch kind="tried" />
                      <span className="font-medium text-foreground">{tried.compareTimeLabel}</span>
                    </span>
                    <span className="block">à l’essai</span>
                  </>
                ) : requested.alternatives.length > 0 ? (
                  <span className="block whitespace-normal leading-4">
                    Choisissez une autre heure
                  </span>
                ) : null}
              </th>
            </tr>
          </thead>
          <tbody aria-live="polite">
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-border">
                <th scope="row" className="py-1 text-xs font-normal text-muted-foreground">
                  {row.label}
                </th>
                <td
                  className={cn(
                    'py-1 text-lg leading-6',
                    tried ? 'text-muted-foreground' : 'font-semibold text-foreground',
                  )}
                >
                  {row.from ?? '—'}
                </td>
                <td className="py-1 text-lg font-semibold leading-6 text-foreground">
                  {tried && (row.to ?? '—')}
                  {tried && row.from !== null && row.to !== null && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {difference(row.from, row.to)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-wrap items-center justify-between gap-2 md:self-end lg:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={button}
            onClick={onClose}
            disabled={confirming}
          >
            Carnet actuel
          </Button>
          {confirmLabel ? (
            <Button
              type="button"
              size="sm"
              className={button}
              onClick={onConfirm}
              disabled={confirming}
              aria-busy={confirming || undefined}
            >
              {confirming && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
              {confirmLabel}
            </Button>
          ) : (
            link && (
              <Button asChild variant="outline" size="sm" className={button}>
                <Link href={link.href}>{link.label}</Link>
              </Button>
            )
          )}
        </div>
      </div>

      {(notice || blockedReason) && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {[notice, blockedReason].filter(Boolean).join(' ')}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <details className="group mt-1">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg text-xs font-medium text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          Le créneau de {shown.compareSlotLabel} en détail
          <ChevronDown
            aria-hidden="true"
            className="h-4 w-4 transition-all duration-200 group-open:rotate-180"
          />
        </summary>
        <div className="space-y-2.5 pb-2">
          {detail && detail.confirmedGroups.length > 0 && (
            <ArrivalGroups
              label="Groupes déjà réservés"
              groups={detail.confirmedGroups}
              timeZone={timeZone}
            />
          )}
          <GroupsStatusNote
            detail={detail}
            reservations={reservations}
            onRetry={onRetryReservations}
          />
          <p className="text-xs leading-relaxed tabular-nums text-muted-foreground">
            Avec ce groupe : {coversCount(shown.coversAfter)} sur le service
            {shown.hour && (
              <>
                , dont {shown.hour.coversAfter}{' '}
                <span className="whitespace-nowrap">
                  de {shown.hour.startLabel} à {shown.hour.endLabel}
                </span>
              </>
            )}
            . Ces chiffres comptent les arrivées, pas les tables libres.
          </p>
        </div>
      </details>
    </div>
  );
}
