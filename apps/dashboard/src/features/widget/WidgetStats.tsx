'use client';

import { useEffect, useState } from 'react';
import type { QrSupport } from '@suppernote/shared';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { formatEUR } from '@/lib/format';
import type { useApi } from '@/lib/api';

type Totals = {
  reservations: number;
  covers: number;
  confirmedCents: number;
  estimatedCents: number;
  priced: number;
};

type Stats = Totals & {
  traffic: { visits: number; converted: number } | null;
  sources: { website: number; qr: number; other: number };
  qrBySupport: Partial<Record<QrSupport | 'general', Totals>>;
};

const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });

export function useWidgetStats(get: ReturnType<typeof useApi>['get'], days: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ days: string; attempt: number; data: Stats | null }>();
  useEffect(() => {
    let cancelled = false;
    get<Stats>(`dashboard/widget/stats?days=${days}`).then(
      (data) => {
        if (!cancelled) setResult({ days, attempt, data: data?.sources ? data : null });
      },
      () => {
        if (!cancelled) setResult({ days, attempt, data: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [get, days, attempt]);
  const stats = result?.days === days && result.attempt === attempt ? result.data : undefined;
  return { stats, retry: () => setAttempt((n) => n + 1) };
}

export function WidgetStats({ stats, retry }: ReturnType<typeof useWidgetStats>) {
  if (stats === null)
    return (
      <Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
        Statistiques indisponibles pour cette période.
        <Button variant="outline" size="sm" onClick={retry}>
          Relancer les statistiques
        </Button>
      </Card>
    );
  if (!stats) return <Skeleton className="h-28 rounded-2xl" />;
  const { traffic, reservations, sources, covers, priced, confirmedCents, estimatedCents } = stats;
  const items = [
    {
      title: 'Visites',
      value: traffic?.visits ?? '—',
      hint: !traffic
        ? 'Mesure indisponible'
        : traffic.visits
          ? 'Ouvertures du formulaire'
          : 'Aucune visite mesurée',
      info: 'Chaque ouverture du formulaire public compte une fois, y compris via le QR code. Les aperçus et les tests sont exclus. Mesure disponible depuis son activation.',
    },
    {
      title: 'Conversion',
      value: traffic?.visits ? percent.format(traffic.converted / traffic.visits) : '—',
      hint: !traffic
        ? 'Mesure indisponible'
        : traffic.visits
          ? `${traffic.converted} sur ${traffic.visits} visite${traffic.visits > 1 ? 's' : ''}`
          : 'En attente de visites',
      info: 'Part des formulaires ouverts ayant abouti à une demande de réservation sous 24 h. Une demande annulée ensuite reste comptée ici.',
    },
    {
      title: 'Réservations',
      value: reservations,
      hint: `${covers} couvert${covers === 1 ? '' : 's'}`,
      info: `Réservations web créées sur la période, confirmées ou honorées. Site · ${sources.website} / QR code · ${sources.qr} / Autres liens web · ${sources.other}.`,
    },
    {
      title: 'CA confirmé',
      value: priced || !reservations ? formatEUR(confirmedCents / 100) : '—',
      hint: estimatedCents
        ? `+ ${formatEUR(estimatedCents / 100)} estimés`
        : reservations
          ? `${priced} sur ${reservations} avec montant`
          : 'Aucune réservation',
      info: 'Tickets clôturés associés, remboursements déduits, ou montants confirmés sur les réservations. Les estimations restent séparées.',
    },
  ];
  return (
    <Card
      aria-label="Résultats en ligne"
      role="region"
      className="grid grid-cols-2 overflow-hidden lg:grid-cols-4"
    >
      <TooltipProvider delayDuration={150}>
        {items.map(({ title, value, hint, info }) => (
          <div
            key={title}
            className="min-w-0 border-border px-3 py-2.5 even:border-l [&:nth-child(n+3)]:border-t sm:px-5 lg:border-l lg:first:border-0 lg:[&:nth-child(n+3)]:border-t-0"
          >
            <div className="flex items-center justify-between gap-1 text-sm font-medium text-muted-foreground">
              {title}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="shrink-0 p-1 transition-all duration-200 hover:text-foreground"
                    aria-label={`À propos de ${title}`}
                  >
                    <Info className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-64">{info}</TooltipContent>
              </Tooltip>
            </div>
            <p className="my-1 break-words text-xl font-semibold tabular-nums tracking-tight sm:text-2xl xl:text-3xl">
              {value}
            </p>
            <p className="text-xs text-muted-foreground">{hint}</p>
          </div>
        ))}
      </TooltipProvider>
    </Card>
  );
}
