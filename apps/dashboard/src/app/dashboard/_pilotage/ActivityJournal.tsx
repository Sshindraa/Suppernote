'use client';

import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatActivityTime, type JournalEntry } from './activity';
import type { ActivityRequestStatus } from './use-activity';

export type ActivityJournalProps = {
  /** Bouton déclencheur (le `DialogTrigger` Radix garantit le retour du focus à la fermeture). */
  trigger: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entries: JournalEntry[];
  status: ActivityRequestStatus;
  error: string | null;
  refreshing: boolean;
  timeZone: string;
  onRefresh: () => void;
};

/**
 * Journal d’activité — panneau contextuel `Dialog` avec `sidePanel` (latéral desktop, plein écran
 * mobile). Contenu réel sans PII (ni nom, ni téléphone, ni e-mail) ; états chargement, vide et
 * erreur ; rafraîchissement sans recharger la page ; Échap referme et le focus revient au bouton.
 */
export function ActivityJournal({
  trigger,
  open,
  onOpenChange,
  entries,
  status,
  error,
  refreshing,
  timeZone,
  onRefresh,
}: ActivityJournalProps) {
  const firstLoading = status === 'loading' && entries.length === 0;
  const forbidden = status === 'forbidden';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        sidePanel
        className="inset-0 left-0 top-0 h-full max-h-none w-full max-w-none translate-x-0 translate-y-0 content-start gap-4 rounded-none border-0 p-4 [&>button]:right-2 [&>button]:top-2 [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center [&>button]:rounded-lg sm:inset-y-0 sm:left-auto sm:right-0 sm:h-full sm:w-full sm:max-w-md sm:rounded-l-2xl sm:rounded-r-none sm:border-l sm:border-y-0 sm:border-r-0 sm:p-6"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>Journal</DialogTitle>
          <DialogDescription>
            Réservations et appels les plus récents, sans coordonnées clients.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {refreshing ? 'Actualisation…' : 'Activité récente'}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={refreshing}
            className="h-11 min-h-11 transition-all duration-200"
          >
            <RefreshCw
              aria-hidden="true"
              className={refreshing ? 'motion-safe:animate-spin' : undefined}
            />
            Actualiser
          </Button>
        </div>
        {refreshing && (
          <p role="status" className="sr-only">
            Actualisation du journal
          </p>
        )}

        {forbidden ? (
          <p role="status" className="text-sm text-muted-foreground">
            {error ?? 'L’activité récente est réservée aux responsables de l’établissement.'}
          </p>
        ) : firstLoading ? (
          <div aria-busy="true" aria-label="Chargement du journal" className="space-y-3">
            {[1, 2, 3, 4].map((item) => (
              <div key={item} className="space-y-1.5">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-4 w-44 max-w-full" />
                <Skeleton className="h-3.5 w-52 max-w-full" />
              </div>
            ))}
          </div>
        ) : error && entries.length === 0 ? (
          <DataFetchError message={error} onRetry={onRefresh} retrying={refreshing} />
        ) : entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune activité enregistrée.</p>
        ) : (
          <>
            {error && <DataFetchError message={error} onRetry={onRefresh} retrying={refreshing} />}
            <ul className="divide-y divide-border">
              {entries.map((entry) => (
                <li key={entry.id} className="min-w-0 py-3 first:pt-0 last:pb-0">
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {formatActivityTime(entry.at, timeZone)}
                  </p>
                  <p className="mt-0.5 text-sm font-medium text-foreground">{entry.title}</p>
                  {entry.detail && (
                    <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                      {entry.detail}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
