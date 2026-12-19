'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { ArrowRight, ChevronRight } from 'lucide-react';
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
import { useApi } from '@/lib/api';
import { getDayReservations } from '@/lib/day-reservations';
import { cn } from '@/lib/utils';
import type { Reservation } from '@/types/api';
import { upcomingReservations } from './briefing/briefing-summary';

type Arrival = {
  time: string;
  partySize: number;
  booking?: Reservation;
};

const demoArrivals: Arrival[] = Object.entries({
  '12:00': [2, 2],
  '12:15': [2, 3],
  '12:30': [4, 2, 2],
  '12:45': [3],
  '13:00': [4],
  '13:30': [2],
  '19:00': [2, 2],
  '19:30': [4, 3],
  '20:00': [4, 6, 2],
  '20:30': [2, 3, 4],
  '21:00': [2, 4],
  '21:30': [2, 2],
}).flatMap(([time, sizes]) => sizes.map((partySize) => ({ time, partySize })));

function covers(rows: Arrival[]) {
  return rows.reduce((total, row) => total + row.partySize, 0);
}

function bookingsLabel(count: number) {
  return `${count} réservation${count > 1 ? 's' : ''}`;
}

export default function ServiceToday({ demo }: { demo: boolean }) {
  const { get } = useApi();
  const [day, setDay] = useState(() => new Date());
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState<Arrival[] | null>(demo ? demoArrivals : null);
  const [error, setError] = useState(false);
  const date = format(day, 'yyyy-MM-dd');

  useEffect(() => {
    if (demo) return;
    let controller: AbortController | undefined;
    async function refresh() {
      if (document.hidden) return;
      const now = new Date();
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const data = await getDayReservations(get, format(now, 'yyyy-MM-dd'), request.signal);
        if (request.signal.aborted) return;
        setDay(now);
        setRows(
          upcomingReservations(data).map((booking) => ({
            time: format(new Date(booking.reservedAt), 'HH:mm'),
            partySize: booking.partySize,
            booking,
          })),
        );
        setError(false);
      } catch {
        if (!request.signal.aborted) setError(true);
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [get, demo, attempt]);

  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 text-sm"
      >
        Service du jour indisponible
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setError(false);
            setRows(null);
            setAttempt((n) => n + 1);
          }}
        >
          Réessayer
        </Button>
      </div>
    );
  }
  if (!rows) return <Skeleton aria-label="Chargement du service" className="h-48 rounded-2xl" />;

  const services = [
    { label: 'Midi', rows: rows.filter((row) => row.time < '16:00') },
    { label: 'Soir', rows: rows.filter((row) => row.time >= '16:00') },
  ];
  const total = covers(rows);
  const lunchShare = total ? Math.round((covers(services[0].rows) / total) * 100) : 0;
  const seated = covers(
    rows.filter(({ booking }) => (booking?.state ?? booking?.status) === 'SEATED'),
  );
  return (
    <section
      aria-label="Service du jour"
      className="grid gap-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] xl:gap-4"
    >
      <div className="flex min-h-48 flex-col justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-4 lg:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <h2 className="text-sm font-medium">
            <span className="hidden xl:inline">
              Aujourd’hui <span className="mx-1 text-muted-foreground">·</span>{' '}
            </span>
            <time
              className="inline-block first-letter:uppercase xl:first-letter:lowercase"
              dateTime={date}
            >
              {format(day, 'EEEE d MMMM', { locale: fr })}
            </time>
          </h2>
          <Link
            className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            href="/dashboard/briefing"
          >
            Voir le briefing <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
        <div>
          <p className="flex items-baseline gap-2 text-xl font-medium tracking-tight">
            <span className="text-4xl font-semibold tabular-nums tracking-tight lg:text-5xl">
              {total}
            </span>{' '}
            couvert{total > 1 ? 's' : ''}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {bookingsLabel(rows.length)}
            {seated > 0 && ` · ${seated} couvert${seated > 1 ? 's' : ''} en salle`}
          </p>
        </div>
        {total > 0 && (
          <div className="space-y-2">
            <div className="flex h-2 overflow-hidden rounded-full bg-brand" aria-hidden="true">
              <div className="bg-foreground" style={{ width: `${lunchShare}%` }} />
            </div>
            <div className="flex justify-between text-xs font-medium tabular-nums">
              <span>Midi · {lunchShare} %</span>
              <span>Soir · {100 - lunchShare} %</span>
            </div>
          </div>
        )}
      </div>
      <Arrivals key={date} date={date} services={services} evening={demo || day.getHours() >= 16} />
    </section>
  );
}

function Arrivals({
  services,
  evening,
  date,
}: {
  date: string;
  services: { label: string; rows: Arrival[] }[];
  evening: boolean;
}) {
  const [selection, setSelection] = useState<number | null>(null);
  const active =
    selection ?? (services[1].rows.length && (evening || !services[0].rows.length) ? 1 : 0);
  const slots = new Map<string, Arrival[]>();
  for (const row of services[active].rows) {
    const group = slots.get(row.time) ?? [];
    group.push(row);
    slots.set(row.time, group);
  }
  const peak = Math.max(...Array.from(slots.values(), covers));
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card px-2.5 py-3 sm:px-4 lg:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          Arrivées{' '}
          <span className="ml-1 text-xs font-normal text-muted-foreground max-[430px]:hidden">
            en couverts
          </span>
        </h2>
        <div
          role="group"
          aria-label="Couverts par service"
          className="flex rounded-xl border border-border bg-background/60 p-1"
        >
          {services.map((service, index) => (
            <button
              type="button"
              key={service.label}
              aria-pressed={active === index}
              onClick={() => setSelection(index)}
              className={cn(
                'flex min-h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active === index
                  ? 'bg-foreground/15 text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {service.label}{' '}
              <span className="text-xs tabular-nums text-muted-foreground">
                {covers(service.rows)}
              </span>
            </button>
          ))}
        </div>
      </div>
      {!slots.size ? (
        <p className="my-auto py-6 text-sm text-muted-foreground">
          Aucune arrivée prévue
          {services.some((service) => service.rows.length) ? ' pour ce service' : ' aujourd’hui'}.
        </p>
      ) : (
        <div key={active} className="flex min-h-28 flex-1 items-end overflow-x-auto">
          {Array.from(slots, ([time, arrivals]) => {
            const count = covers(arrivals);
            const label = `${count} couvert${count > 1 ? 's' : ''}`;
            return (
              <Dialog key={time}>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${time} · ${label} · ${bookingsLabel(arrivals.length)}`}
                    className="group flex h-28 min-w-10 flex-1 flex-col items-center justify-end rounded-lg text-xs tabular-nums transition-all duration-200 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="mb-1 font-semibold">{count}</span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'w-3/5 max-w-12 rounded-t-[5px] transition-all duration-200 group-hover:bg-foreground',
                        count === peak ? 'bg-primary' : 'bg-brand/80',
                      )}
                      style={{ height: `${(count / peak) * 58}%` }}
                    />
                    <span className="w-full border-t border-border pt-2 text-muted-foreground group-hover:text-foreground">
                      {time}
                    </span>
                  </button>
                </DialogTrigger>
                <DialogContent className="max-w-md">
                  <DialogHeader>
                    <DialogTitle>Arrivées à {time}</DialogTitle>
                    <DialogDescription>
                      {bookingsLabel(arrivals.length)} · {label}
                    </DialogDescription>
                  </DialogHeader>
                  <ul className="divide-y divide-border text-sm">
                    {arrivals.map(({ booking, partySize }, index) => (
                      <li key={booking?.id ?? index}>
                        {booking ? (
                          <Link
                            href={`/dashboard/reservations?date=${date}&reservation=${encodeURIComponent(booking.id)}`}
                            className="flex min-h-12 items-center gap-3 rounded-lg px-2 transition-all duration-200 hover:bg-accent"
                          >
                            <span className="mr-auto truncate font-medium">
                              {booking.customerName}
                            </span>{' '}
                            <span className="truncate text-muted-foreground">
                              {booking.table?.name}
                            </span>{' '}
                            <span className="shrink-0">{partySize} pers.</span>
                            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                          </Link>
                        ) : (
                          <p className="flex justify-between py-3">
                            Table {index + 1}
                            <span>{partySize} pers.</span>
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </DialogContent>
              </Dialog>
            );
          })}
        </div>
      )}
    </div>
  );
}
