'use client';

/**
 * Le programme : ce qui est parti, ce qui part, ce qui attend, dans l'ordre du temps. Les dates, les
 * noms et les états suffisent à reconnaître une annonce ; la miniature ne fait qu'aider.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Campaign } from './model';

/** Les derniers envois visibles sans ouvrir la liste complète. */
const SENT_SHOWN = 3;

/** Le composeur préfixe ses noms : dans un programme d’annonces, le préfixe ne dit rien. */
export const shortName = (name: string) => name.replace(/^Annonce · /, '');

export type Ticket = {
  thumbnail: ReactNode;
  date: string;
  signal?: string;
};

export function Programme({
  sections,
  current,
  ticketOf,
  onSelect,
  proposal,
  compact,
  status,
  more,
}: {
  /** À venir, brouillons, historique : les mêmes que la liste de la première page. */
  sections: Array<[string, Campaign[]]>;
  /** L'annonce affichée ; `null` pour la nouvelle annonce proposée. */
  current: string | null;
  ticketOf: (campaign: Campaign) => Ticket;
  onSelect: (id: string | null) => void;
  /** La nouvelle annonce proposée a sa place tant que rien d'autre n'attend. */
  proposal: boolean;
  compact: boolean;
  /** « 2 points à régler », « Vérification… » ou rien. */
  status?: ReactNode;
  /** L'historique se poursuit page par page. */
  more?: { label: string; disabled: boolean; load: () => void };
}) {
  const [open, setOpen] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const [upcoming, drafts, history] = sections.map(([, rows]) => rows) as [
    Campaign[],
    Campaign[],
    Campaign[],
  ];
  const sent = history.slice(0, SENT_SHOWN).reverse();
  // Une ancienne annonce choisie dans la liste complète reste visible dans le programme.
  const older = history.slice(SENT_SHOWN).find((c) => c.id === current);

  useEffect(() => {
    rail.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  const ticket = (campaign: Campaign) => {
    const { thumbnail, date, signal } = ticketOf(campaign);
    const active = current === campaign.id;
    return (
      <li key={campaign.id} className="shrink-0">
        <button
          type="button"
          aria-current={active ? true : undefined}
          onClick={() => onSelect(campaign.id)}
          className={cn(
            'flex h-full min-h-16 gap-2 rounded-xl border border-transparent p-2 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            compact ? 'w-56 items-center' : 'w-40 flex-col',
            active && 'border-foreground bg-card',
          )}
        >
          {thumbnail}
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-muted-foreground">{date}</span>
            <span className="line-clamp-2 text-sm font-semibold">{shortName(campaign.name)}</span>
            {signal && (
              <span className="mt-0.5 flex items-center gap-1.5 text-xs font-medium">
                <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
                {signal}
              </span>
            )}
          </span>
        </button>
      </li>
    );
  };
  const group = (title: string, rows: Campaign[], extra?: ReactNode) =>
    (rows.length > 0 || extra) && (
      <section aria-label={title} className="shrink-0 space-y-1">
        <h3 className="px-2 text-xs font-medium text-muted-foreground">{title}</h3>
        <ul className="flex items-stretch gap-1">
          {rows.map(ticket)}
          {extra}
        </ul>
      </section>
    );

  return (
    <nav aria-label="Programme" className="space-y-1">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Programme</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {status}
          <Button variant="ghost" className="min-h-11" onClick={() => setOpen(true)}>
            Toutes les annonces
          </Button>
        </div>
      </div>
      <div ref={rail} className="flex gap-4 overflow-x-auto pb-2">
        {group('Envoyées', older ? [older, ...sent] : sent)}
        {group('À venir', upcoming)}
        {/* Sans date ni enregistrement, la proposition n'est pas un envoi à venir. */}
        {group(
          'À préparer',
          [],
          proposal ? (
            <li className="shrink-0">
              <button
                type="button"
                aria-current={current === null ? true : undefined}
                onClick={() => onSelect(null)}
                className={cn(
                  'flex h-full min-h-16 w-40 flex-col justify-center gap-0.5 rounded-xl border border-dashed border-border p-3 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  current === null && 'border-solid border-foreground bg-card',
                )}
              >
                <span className="text-xs text-muted-foreground">Pas encore enregistrée</span>
                <span className="text-sm font-semibold">Nouvelle annonce</span>
              </button>
            </li>
          ) : undefined,
        )}
        {group('Brouillons', drafts)}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Toutes les annonces</DialogTitle>
            <DialogDescription>Choisissez celle à afficher.</DialogDescription>
          </DialogHeader>
          {sections.map(([title, rows]) => (
            <section key={title} aria-label={title}>
              <h3 className="text-sm font-semibold">{title}</h3>
              {!rows.length && <p className="py-2 text-sm text-muted-foreground">Aucun.</p>}
              <ul>
                {rows.map((campaign) => {
                  const { date, signal } = ticketOf(campaign);
                  return (
                    <li key={campaign.id}>
                      <button
                        type="button"
                        aria-current={current === campaign.id ? true : undefined}
                        onClick={() => {
                          setOpen(false);
                          onSelect(campaign.id);
                        }}
                        className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-sm transition-all duration-200 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="min-w-0">
                          <span className="block font-medium">{campaign.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[date, signal].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {more && (
            <Button
              variant="ghost"
              className="min-h-11"
              disabled={more.disabled}
              onClick={more.load}
            >
              {more.label}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </nav>
  );
}
