'use client';

import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck,
  ChartNoAxesColumn,
  Eye,
  Percent,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api';
import { formatEUR } from '@/lib/format';
import { cn } from '@/lib/utils';

type Totals = {
  visits: number | null;
  reservations: number;
  covers: number;
  confirmedCents: number;
  estimatedCents: number;
  priced: number;
};
type Stats = Totals & { converted: number | null; daily: (Totals & { date: string })[] };
const periods = [
  [1, 'Aujourd’hui'],
  [7, '7 jours'],
  [30, '30 jours'],
] as const;
const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const number = new Intl.NumberFormat('fr-FR');
const money = (row: Totals) =>
  row.reservations && !row.priced ? '—' : formatEUR(row.confirmedCents / 100);

export function ConnectPerformance({ online, onEdit }: { online: boolean; onEdit: () => void }) {
  const { get } = useApi();
  const [days, setDays] = useState(7);
  const [attempt, refresh] = useState(0);
  const [result, setResult] = useState<{ days: number; attempt: number; data: Stats | null }>();
  useEffect(() => {
    let active = true;
    get<Stats>(`dashboard/connect/stats?days=${days}`).then(
      (data) => {
        if (active) setResult({ days, attempt, data });
      },
      () => {
        if (active) setResult({ days, attempt, data: null });
      },
    );
    return () => {
      active = false;
    };
  }, [days, get, attempt]);
  const data = result?.days === days && attempt === result.attempt ? result.data : undefined;
  const reload = () => refresh((n) => n + 1);

  return (
    <section className="space-y-4" aria-label="Performances de la page Connect">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Résultats de la page Connect</h2>
        <div className="flex items-center gap-1">
          <div className="flex rounded-xl border bg-card p-1" role="group" aria-label="Période">
            {periods.map(([length, label]) => (
              <Button
                key={length}
                variant={days === length ? 'default' : 'ghost'}
                size="sm"
                className={cn(
                  'h-8 px-3 text-xs sm:px-5',
                  days !== length && 'text-muted-foreground',
                )}
                aria-pressed={days === length}
                onClick={() => setDays(length)}
              >
                {label}
              </Button>
            ))}
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Actualiser les résultats"
            title="Actualiser les résultats"
            disabled={data === undefined}
            onClick={reload}
          >
            <RefreshCw />
          </Button>
        </div>
      </div>
      {data === undefined ? (
        <Skeleton
          className="h-52 rounded-2xl"
          role="status"
          aria-label="Chargement des performances"
        />
      ) : data === null ? (
        <DataFetchError
          message="Impossible de charger les performances de cette page."
          onRetry={reload}
        />
      ) : (
        <Results data={data} online={online} onEdit={onEdit} />
      )}
    </section>
  );
}

function Results({ data, online, onEdit }: { data: Stats; online: boolean; onEdit: () => void }) {
  const { visits, reservations, converted, covers, priced, estimatedCents, confirmedCents, daily } =
    data;
  const noData = visits === 0 && !reservations;
  const metrics = [
    {
      label: 'Visites',
      Icon: Eye,
      value: visits === null ? '—' : number.format(visits),
      note: visits === null ? 'Mesure indisponible' : 'Ouvertures de la page',
    },
    {
      label: 'Réservations',
      Icon: CalendarCheck,
      value: number.format(reservations),
      note: `${number.format(covers)} couvert${covers > 1 ? 's' : ''}`,
    },
    {
      label: 'Taux de conversion',
      Icon: Percent,
      value: visits && converted !== null ? percent.format(converted / visits) : '—',
      note:
        converted === null || visits === null
          ? 'Mesure indisponible'
          : visits === 0
            ? 'En attente de visites'
            : `${number.format(converted)} sur ${number.format(visits)} visite${visits > 1 ? 's' : ''}`,
    },
    {
      label: 'CA confirmé',
      Icon: Wallet,
      value: money(data),
      note: !reservations ? 'Aucune réservation' : `${priced} sur ${reservations} avec montant`,
    },
  ];
  const max = Math.max(1, ...daily.map((day) => day.visits ?? 0));
  return (
    <>
      <Card className="grid grid-cols-2 overflow-hidden lg:grid-cols-4" aria-live="polite">
        {metrics.map(({ label, Icon, value, note }) => (
          <div
            key={label}
            className="min-w-0 border-border p-4 even:border-l sm:p-5 lg:border-l lg:first:border-0 [&:nth-child(n+3)]:border-t lg:[&:nth-child(n+3)]:border-t-0"
          >
            <div className="flex items-center justify-between gap-1 text-sm font-medium text-muted-foreground">
              {label}
              <Icon size={16} className="hidden sm:block" />
            </div>
            <p className="my-1 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
              {value}
            </p>
            <p className="text-xs text-muted-foreground">{note}</p>
          </div>
        ))}
      </Card>
      {visits === null && (
        <p role="status" className="text-sm text-muted-foreground">
          Le suivi des visites est indisponible. Les réservations déjà attribuées et leur chiffre
          d’affaires restent visibles.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(18rem,1fr)]">
        <Card className="min-w-0 overflow-hidden lg:self-stretch">
          {noData ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 px-5 py-8 text-center">
              <span className="grid size-11 place-items-center rounded-2xl bg-muted">
                <ChartNoAxesColumn size={22} />
              </span>
              <h3 className="text-lg font-semibold tracking-tight">
                Aucune visite sur cette période
              </h3>
              <p className="max-w-sm text-sm text-muted-foreground">
                {online
                  ? 'Partagez le lien de votre page dans votre bio Instagram ou sur votre fiche Google pour suivre les premières visites.'
                  : 'Publiez votre fiche pour que les clients puissent la consulter et réserver.'}
              </p>
              {!online && (
                <Button variant="outline" onClick={onEdit}>
                  Revenir à ma fiche
                  <ArrowRight />
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-6">
                <h3 className="font-semibold">Activité par jour</h3>
                <span className="text-xs text-muted-foreground">Heure du restaurant</span>
              </div>
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-right text-xs tabular-nums sm:text-sm">
                  <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                    <tr>
                      {['Date', 'Visites', 'Réservations', 'CA confirmé'].map((label) => (
                        <th
                          key={label}
                          className="whitespace-nowrap px-1 py-2 font-medium first:pl-3 first:text-left last:pr-3 sm:px-3 sm:first:pl-6 sm:last:pr-6"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {daily.map((row) => (
                      <tr key={row.date} className="transition-all duration-200 hover:bg-muted/40">
                        <th
                          scope="row"
                          className="whitespace-nowrap py-3 pl-3 text-left font-medium sm:pl-6"
                        >
                          {date.format(new Date(row.date))}
                        </th>
                        <td className="px-1 sm:px-3">
                          <div className="flex items-center justify-end gap-3">
                            {row.visits !== null && (
                              <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block xl:w-24">
                                <span
                                  className="block h-full rounded-full bg-foreground"
                                  style={{ width: `${(100 * row.visits) / max}%` }}
                                />
                              </span>
                            )}
                            <span className="sm:min-w-6">{row.visits ?? '—'}</span>
                          </div>
                        </td>
                        <td className="px-1 sm:px-3">{row.reservations}</td>
                        <td className="whitespace-nowrap pr-3 font-medium sm:pr-6">{money(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
        <Card className="space-y-4 p-5 sm:p-6">
          <h3 className="font-semibold">Chiffre d’affaires</h3>
          <dl className="space-y-3 text-sm">
            <div className="flex flex-wrap justify-between gap-1">
              <dt className="text-muted-foreground">CA confirmé</dt>
              <dd className="font-semibold tabular-nums">{money(data)}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-1">
              <dt className="text-muted-foreground">Panier moyen confirmé</dt>
              <dd className="font-semibold tabular-nums">
                {priced ? formatEUR(confirmedCents / 100 / priced) : '—'}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-1 border-t pt-3">
              <dt className="text-muted-foreground">Estimation hors CA confirmé</dt>
              <dd className="font-semibold tabular-nums">
                {estimatedCents ? formatEUR(estimatedCents / 100) : '—'}
              </dd>
            </div>
          </dl>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Le CA confirmé reprend les tickets clôturés, remboursements déduits, ou les montants
            confirmés sur les réservations. Les estimations restent séparées.
          </p>
        </Card>
      </div>
      <details className="text-sm text-muted-foreground">
        <summary className="w-fit cursor-pointer font-medium transition-all duration-200 hover:text-foreground">
          Comment sont calculés ces résultats ?
        </summary>
        <div className="mt-2 max-w-3xl space-y-2 text-sm leading-relaxed">
          <p>
            Chaque ouverture de la fiche publique compte pour une visite depuis l’activation du
            suivi. Les aperçus et les tests sont exclus.
          </p>
          <p>
            Une réservation doit provenir d’un lien de la fiche, être créée dans les 24 heures et
            être confirmée, en cours de service ou honorée. Les annulations sont exclues. Les
            réservations et leur CA sont rattachés au jour de création de la réservation.
          </p>
          <p>
            La conversion mesure la part des visites de la période qui ont abouti à au moins une de
            ces réservations. Une visite compte une seule fois, même si plusieurs tables sont
            réservées.
          </p>
        </div>
      </details>
    </>
  );
}
