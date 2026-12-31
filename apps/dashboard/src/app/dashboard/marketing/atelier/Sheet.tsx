'use client';

/** La création sélectionnée et, au plus, une question sur elle. */
import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowRight, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { shortName } from './Programme';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** `href` : un fichier à télécharger plutôt qu'une action. */
export type Move = { label: string; run: () => void; href?: string };

export type View = {
  status: string;
  count: string;
  heading?: string;
  text?: string;
  rows?: Array<[string, string]>;
  /** Trois chiffres courts, côte à côte plutôt qu'en lignes. */
  stats?: boolean;
  diff?: Array<{ label: string; before: string; after: string }>;
  primary?: Move;
  secondary?: Move;
  quiet?: Move;
  menu: Move[];
  /** La prévision, quand elle mérite d'être dite. */
  forecast?: { title?: string; reason: string; move?: Move };
  /** Les choix « Garder » retenus sur cette annonce. */
  kept?: Array<{ label: string; undo?: () => void }>;
  /** Ce qui empêche un départ, dit à côté du geste. */
  restriction?: string;
};

export function Sheet({
  name,
  view,
  creation,
  extra,
  next,
  notice,
  busy,
  split,
}: {
  name: string;
  view: View;
  creation: ReactNode;
  extra?: ReactNode;
  next?: Move;
  notice?: string;
  busy: boolean;
  /** Nouvelle page : sur grand écran, le message à gauche et la décision à droite. */
  split?: boolean;
}) {
  const actions = useRef<HTMLDivElement>(null);
  const shown = useRef(view.heading);
  // Une étape de plus allonge la fiche : la décision reste au-dessus de la navigation flottante.
  useEffect(() => {
    if (shown.current === view.heading) return;
    shown.current = view.heading;
    actions.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [view.heading]);
  return (
    <section
      aria-label={name}
      className={cn(
        split
          ? 'grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,600px)_minmax(18rem,26rem)] lg:grid-rows-[auto_1fr] lg:gap-x-10'
          : 'space-y-4',
      )}
    >
      {split ? (
        <header className="space-y-1 lg:col-start-2 lg:row-start-1">
          <h2 className="text-base font-semibold lg:text-xl">{shortName(name)}</h2>
          <p className="text-sm text-muted-foreground">
            {view.status} · <span className="tabular-nums">{view.count}</span>
          </p>
        </header>
      ) : (
        // Sur téléphone, la ligne de la liste porte déjà le nom, la date et le nombre.
        <p className="hidden justify-between gap-3 text-sm text-muted-foreground lg:flex">
          <span>{view.status}</span>
          <span className="font-medium tabular-nums text-foreground">{view.count}</span>
        </p>
      )}
      {split ? (
        <div className="min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1">{creation}</div>
      ) : (
        creation
      )}
      <div className={cn('space-y-4', split && 'min-w-0 lg:col-start-2 lg:row-start-2')}>
        {(view.heading || view.text) && (
          <div className="space-y-1.5">
            {view.heading && (
              <h2 className="text-balance text-xl font-semibold tracking-tight">{view.heading}</h2>
            )}
            {view.text && <p className="text-sm text-muted-foreground">{view.text}</p>}
          </div>
        )}
        {view.forecast && (
          <div className="space-y-1 rounded-lg border border-border p-3 text-sm">
            {view.forecast.title && <p className="font-medium">{view.forecast.title}</p>}
            <p className="text-muted-foreground">{view.forecast.reason}</p>
            {view.forecast.move && (
              <Button
                variant="link"
                disabled={busy}
                onClick={view.forecast.move.run}
                className="min-h-11 px-0"
              >
                {view.forecast.move.label}
              </Button>
            )}
          </div>
        )}
        {view.diff && (
          <dl className="space-y-2 text-sm">
            {view.diff.map((line) => (
              <div key={line.label}>
                <dt className="text-muted-foreground">{line.label}</dt>
                <dd>
                  <del className="text-muted-foreground">{line.before}</del>
                  <ins className="block font-medium no-underline">{line.after}</ins>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {view.rows && (
          <dl className={cn('text-sm', view.stats && 'grid grid-cols-3 gap-3')}>
            {view.rows.map(([label, value]) => (
              <div
                key={label}
                className={cn(
                  'border-b border-border py-2',
                  view.stats ? 'flex flex-col-reverse justify-end' : 'flex justify-between gap-3',
                )}
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={cn('font-medium tabular-nums', view.stats && 'text-xl')}>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {extra}
        {view.restriction && <p className="text-sm text-muted-foreground">{view.restriction}</p>}
        {(view.primary || view.secondary) && (
          <div ref={actions} className="flex scroll-mb-28 flex-wrap gap-2 lg:scroll-mb-0">
            {view.primary && (
              <Button
                disabled={busy}
                onClick={view.primary.run}
                className="h-auto min-h-12 flex-auto whitespace-normal py-2"
              >
                {view.primary.label}
              </Button>
            )}
            {view.secondary && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={view.secondary.run}
                className="min-h-12 flex-auto sm:flex-none"
              >
                {view.secondary.label}
              </Button>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        )}
        {view.kept?.map((choice) => (
          <p key={choice.label} className="text-sm text-muted-foreground">
            {choice.label}
            {choice.undo && (
              <Button
                variant="link"
                disabled={busy}
                onClick={choice.undo}
                aria-label={`Annuler ce choix : ${choice.label}`}
                className="ml-1 min-h-11 px-1"
              >
                Annuler ce choix
              </Button>
            )}
          </p>
        ))}
        <div className="flex min-h-11 flex-wrap items-center gap-x-1">
          {view.menu.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label="Autres opérations"
                  className="h-11 w-11 shrink-0"
                >
                  <MoreHorizontal aria-hidden className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {view.menu.map((move) =>
                  move.href ? (
                    <DropdownMenuItem key={move.label} asChild className="min-h-11">
                      <a href={move.href} download>
                        {move.label}
                      </a>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem key={move.label} onSelect={move.run} className="min-h-11">
                      {move.label}
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {view.quiet && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={view.quiet.run}
              className="min-h-11 px-2 text-muted-foreground sm:px-4"
            >
              {view.quiet.label}
            </Button>
          )}
          {next && (
            <Button
              variant="ghost"
              onClick={next.run}
              className="ml-auto min-h-11 gap-2 px-2 sm:px-4"
            >
              {next.label}
              <ArrowRight aria-hidden className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
