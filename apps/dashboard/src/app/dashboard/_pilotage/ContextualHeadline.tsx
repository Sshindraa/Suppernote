'use client';

import Link from 'next/link';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { DayPresentation, DayTone } from './day-presentation';

const TONE_DOT: Record<DayTone, string> = {
  neutral: 'bg-foreground/50',
  progress: 'bg-brand',
  closed: 'bg-muted-foreground',
  unknown: 'bg-muted-foreground',
};

type ContextualHeadlineProps = {
  presentation: Pick<
    DayPresentation,
    'banner' | 'headline' | 'observations' | 'remainingNote' | 'unassignedNote' | 'warnings'
  >;
};

/**
 * Bandeau journalier (posture + état du jour, dérivés de `service-context`), chiffre principal
 * contextuel, observations déterministes, demandes restantes et avertissements factuels.
 *
 * Le détail humain (anniversaire, chaise haute, groupe, demande) reste porté par la
 * présentation (`humanDetails`) mais n'est pas rendu ici : aucune donnée authentique n'existe
 * aujourd'hui dans `service-context` (décision 6, Lot A §6). Aucun sélecteur d'heure : l'état du
 * jour vient uniquement de l'horloge du restaurant.
 */
export function ContextualHeadline({ presentation }: ContextualHeadlineProps) {
  const { banner, headline, observations, remainingNote, unassignedNote, warnings } = presentation;
  // État « Fermé aujourd’hui » / « Horaires indisponibles » : le titre du chiffre porte déjà
  // l’état, on ne le répète pas dans le bandeau journalier.
  const headlineStateTitle = headline.kind === 'state' ? headline.title : null;
  const showStateLabel = banner.stateLabel !== headlineStateTitle;

  return (
    <div className="space-y-2.5 sm:space-y-3">
      <div
        data-day-banner
        data-day-state={banner.state}
        data-posture={banner.posture}
        className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground transition-all duration-200"
      >
        {showStateLabel && (
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <span
              aria-hidden="true"
              className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[banner.tone])}
            />
            {banner.stateLabel}
          </span>
        )}
        {banner.detail && (
          <>
            <span aria-hidden="true">·</span>
            <span>{banner.detail}</span>
          </>
        )}
        {banner.afterMidnightNote && (
          <span className="basis-full text-muted-foreground">{banner.afterMidnightNote}</span>
        )}
      </div>

      <div
        key={banner.state}
        className="space-y-2.5 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 sm:space-y-3"
      >
        {headline.kind === 'count' ? (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-4xl font-semibold leading-none tracking-tight tabular-nums text-foreground lg:text-5xl">
              {headline.value.toLocaleString('fr-FR')}
            </span>
            <span className="text-base text-muted-foreground sm:text-lg">{headline.label}</span>
          </p>
        ) : (
          <div className="space-y-1.5">
            <p className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {headline.title}
            </p>
            {headline.note && <p className="text-sm text-muted-foreground">{headline.note}</p>}
          </div>
        )}

        {observations.length > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {observations.map((observation) => (
              <li key={observation}>{observation}</li>
            ))}
          </ul>
        )}

        {remainingNote && <p className="text-sm text-muted-foreground">{remainingNote}</p>}

        {warnings.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground" role="status">
            {warnings.map((warning) => (
              <li key={warning} className="flex items-start gap-1.5">
                <Info aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{warning}</span>
              </li>
            ))}
          </ul>
        )}

        {unassignedNote && <p className="text-xs text-muted-foreground">{unassignedNote}</p>}

        {banner.action && (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="min-h-11 transition-all duration-200 sm:min-h-9"
          >
            <Link href={banner.action.href}>{banner.action.label}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
