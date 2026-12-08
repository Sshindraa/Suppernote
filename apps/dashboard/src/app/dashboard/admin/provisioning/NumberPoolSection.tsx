'use client';

import { useState } from 'react';
import { AlertTriangle, ChevronDown, Database, Loader2, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toNationalDisplay } from '@/features/onboarding/phone-format';
import { cn } from '@/lib/utils';

/** Ce que `GET /admin/provisioning/number-pool` renvoie : aucune donnée du gérant. */
export interface NumberPoolEntry {
  phoneNumber: string;
  status: string;
  restaurantId: string | null;
  quarantineReason: string | null;
}

export interface NumberPool {
  counts: { free: number; assigned: number; quarantine: number };
  numbers: NumberPoolEntry[];
}

const POOL_STATUS_LABELS: Record<string, string> = {
  FREE: 'Libre',
  ASSIGNED: 'Attribué',
  QUARANTINE: 'En quarantaine',
};

/** Seuil d'alerte : sous ce stock, la prochaine inscription peut se retrouver sans ligne. */
export const LOW_POOL_THRESHOLD = 2;

function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border bg-background/70 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  );
}

export function NumberPoolSection({
  pool,
  loading,
  error,
  restaurantNames,
  onRetry,
}: {
  pool: NumberPool | null;
  loading: boolean;
  error: string | null;
  /** Noms issus de la liste des restaurants déjà chargée : zéro appel réseau supplémentaire. */
  restaurantNames: Record<string, string>;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const numbers = pool?.numbers ?? [];
  const counts = pool?.counts ?? null;
  const lowPool = counts !== null && counts.free <= LOW_POOL_THRESHOLD;

  return (
    <section
      aria-labelledby="number-pool-title"
      className="rounded-xl border border-border bg-card p-5 shadow-sm transition-all duration-200"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <Database className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h2 id="number-pool-title" className="font-semibold text-foreground">
              Pool de numéros
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Numéros réservés par Suppernote, avant attribution à un restaurant.
            </p>
          </div>
        </div>
        {lowPool && (
          <Badge variant="destructive" className="gap-1.5 self-start">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Réapprovisionnez le pool avant la prochaine inscription
          </Badge>
        )}
      </div>

      {loading ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          Chargement du pool de numéros…
        </p>
      ) : error ? (
        <div className="mt-4 flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="gap-2 transition-all duration-200"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Réessayer
          </Button>
        </div>
      ) : counts === null ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Aucun numéro en réserve : chaque nouvelle inscription sera créée sans ligne.
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Counter label="Libres" value={counts.free} />
            <Counter label="Attribués" value={counts.assigned} />
            <Counter label="En quarantaine" value={counts.quarantine} />
          </div>

          {numbers.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              Aucun numéro en réserve : chaque nouvelle inscription sera créée sans ligne.
            </p>
          ) : (
            <div className="mt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setExpanded((current) => !current)}
                aria-expanded={expanded}
                aria-controls="number-pool-lines"
                className="gap-2 transition-all duration-200"
              >
                <ChevronDown
                  className={cn('h-4 w-4 transition-all duration-200', expanded && 'rotate-180')}
                  aria-hidden="true"
                />
                {expanded ? 'Masquer les numéros' : 'Voir les numéros'}
              </Button>

              {expanded && (
                <div id="number-pool-lines" className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th scope="col" className="py-2 pr-4 font-medium">
                          Numéro
                        </th>
                        <th scope="col" className="py-2 pr-4 font-medium">
                          Statut
                        </th>
                        <th scope="col" className="py-2 pr-4 font-medium">
                          Restaurant
                        </th>
                        <th scope="col" className="py-2 font-medium">
                          Raison
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {numbers.map((entry) => (
                        <tr key={entry.phoneNumber} className="transition-all duration-200">
                          <td className="py-2 pr-4 font-mono text-foreground">
                            {toNationalDisplay(entry.phoneNumber)}
                          </td>
                          <td className="py-2 pr-4 text-foreground">
                            {POOL_STATUS_LABELS[entry.status] ?? entry.status}
                          </td>
                          <td className="py-2 pr-4 text-muted-foreground">
                            {entry.restaurantId
                              ? (restaurantNames[entry.restaurantId] ?? '—')
                              : '—'}
                          </td>
                          <td className="py-2 text-muted-foreground">
                            {entry.status === 'QUARANTINE' ? (entry.quarantineReason ?? '—') : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
