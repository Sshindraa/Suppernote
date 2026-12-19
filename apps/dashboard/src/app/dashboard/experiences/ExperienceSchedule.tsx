import { useState } from 'react';
import { addDays, format, isSameDay } from 'date-fns';
import { fr } from 'date-fns/locale';
import { XCircle } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatEUR, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';

export type Session = {
  id: string;
  experienceId: string;
  startsAt: string;
  endsAt: string;
  capacityOverride: number | null;
  status: 'OPEN' | 'CLOSED' | 'CANCELLED';
  experience: { key: string; name: string; priceCents: number; currency: string; capacity: number };
  reservationCount: number;
};

export type ExperienceReservation = {
  id: string;
  experienceId: string;
  sessionId: string;
  quantity: number;
  unitPriceCents: number;
  totalPriceCents: number;
  currency: string;
  status: 'CONFIRMED' | 'CANCELLED';
  paymentStatus?:
    | 'OPEN'
    | 'PAID'
    | 'FREE'
    | 'EXPIRED'
    | 'REFUND_PENDING'
    | 'REFUNDED'
    | 'REFUND_FAILED'
    | null;
  experience: { key: string; name: string; priceCents: number; currency: string };
  session: { startsAt: string; endsAt: string };
  customerName: string | null;
  phoneLast4: string | null;
  cancelledAt: string | null;
  refundStatus?: 'not_required' | 'pending' | 'refunded';
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

function sessionLabel(start: Date, now: Date) {
  const relative = isSameDay(start, now)
    ? 'Aujourd’hui'
    : isSameDay(start, addDays(now, 1))
      ? 'Demain'
      : '';
  const label = format(
    start,
    relative
      ? 'd MMMM'
      : start.getFullYear() === now.getFullYear()
        ? 'EEEE d MMMM'
        : 'EEEE d MMMM yyyy',
    { locale: fr },
  );
  return relative ? `${relative} · ${label}` : label;
}

export function ExperienceSchedule({
  sessions,
  capacity,
  reservations,
  busy,
  onCancel,
  now,
  trackNext,
}: {
  sessions: Session[];
  capacity: number;
  reservations: ExperienceReservation[];
  busy: boolean;
  onCancel: (item: ExperienceReservation) => void;
  now: Date;
  trackNext: boolean;
}) {
  const [filter, setFilter] = useState<string | null>(null);
  const dates = sessions.map((session) => {
    const bookings = reservations.filter((item) => item.sessionId === session.id);
    const slots = session.capacityOverride ?? capacity;
    const booked = bookings.reduce(
      (sum, item) => (item.status === 'CONFIRMED' ? sum + item.quantity : sum),
      0,
    );
    const partial = bookings.length < session.reservationCount;
    const start = new Date(session.startsAt);
    const end = new Date(session.endsAt);
    return {
      id: session.id,
      slots,
      booked,
      bookings,
      partial,
      rate: booked / slots,
      label: sessionLabel(start, now),
      hours: `${format(start, 'HH:mm')} – ${format(end, 'HH:mm')}${isSameDay(start, end) ? '' : ' (+1 j)'}`,
    };
  });
  const selected =
    filter === 'all'
      ? undefined
      : (dates.find((item) => item.id === filter) ?? (trackNext ? dates[0] : undefined));
  const visible = selected ? selected.bookings : reservations;
  const partial = selected
    ? selected.partial
    : reservations.length >= 100 || dates.some((date) => date.partial);
  const confirmed = visible.filter((item) => item.status === 'CONFIRMED');
  const cancelled = visible.filter((item) => item.status === 'CANCELLED');
  const reservedCents = confirmed.reduce((sum, item) => sum + item.totalPriceCents, 0);
  const paidCents = confirmed.reduce(
    (sum, item) => (item.paymentStatus === 'PAID' ? sum + item.totalPriceCents : sum),
    0,
  );
  const rates = dates.map((date) => date.rate);
  const lowest = Math.min(...rates);
  const compare = !dates.some((date) => date.partial) && lowest < Math.max(...rates);
  return (
    <div
      className={cn(
        'grid items-start gap-4 xl:gap-5',
        dates.length > 0 && 'md:grid-cols-[minmax(16rem,1fr)_minmax(0,1.9fr)]',
      )}
    >
      {dates.length > 0 && (
        <Card className="min-w-0 p-4 xl:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Prochaines dates</h2>
            <span className="text-sm font-medium tabular-nums text-muted-foreground">
              {dates.length}
              {dates.length >= 100 && '+'}
            </span>
          </div>
          <div className="flex gap-2 overflow-x-auto md:max-h-[30rem] md:flex-col md:overflow-y-auto">
            {dates.map((date) => {
              const active = selected?.id === date.id;
              return (
                <button
                  key={date.id}
                  type="button"
                  aria-pressed={active}
                  aria-controls="experience-bookings"
                  onClick={() => setFilter(date.id)}
                  className={cn(
                    'shrink-0 rounded-xl border p-3 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:w-64 xl:p-4',
                    active
                      ? 'border-foreground bg-accent/70'
                      : 'border-border hover:border-brand hover:bg-accent/40',
                  )}
                >
                  <span className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-sm font-semibold first-letter:uppercase">
                      {date.label}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">{date.hours}</span>
                  </span>
                  {date.partial ? (
                    <span className="mt-2 block text-sm text-muted-foreground">
                      {date.slots} places · Données partielles
                    </span>
                  ) : (
                    <>
                      <span
                        aria-hidden="true"
                        className="my-3 block h-1.5 overflow-hidden rounded-full bg-foreground/10"
                      >
                        <span
                          className="block h-full rounded-full bg-foreground transition-all duration-200"
                          style={{ width: Math.min(1, date.rate) * 100 + '%' }}
                        />
                      </span>
                      <span className="flex flex-wrap items-center justify-between gap-1 text-xs tabular-nums">
                        <span>
                          {date.booked} / {date.slots} places réservées
                        </span>
                        <span className="font-semibold">{formatPercent(date.rate)}</span>
                      </span>
                      {compare && date.rate === lowest && (
                        <StatusBadge className="mt-2" level="action">
                          Taux de remplissage le plus bas
                        </StatusBadge>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </div>
          {dates.length >= 100 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Seules les 100 premières dates sont affichées.
            </p>
          )}
        </Card>
      )}
      <Card id="experience-bookings" className="min-w-0">
        <div className="rounded-t-2xl bg-primary p-4 text-primary-foreground xl:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              aria-live="polite"
              className="text-lg font-semibold tracking-tight first-letter:uppercase xl:text-xl"
            >
              {selected ? `${selected.label} · ${selected.hours}` : 'Toutes les dates'}
            </h2>
            {selected && (
              <Button
                variant="ghost"
                size="sm"
                className="border border-primary-foreground/30 hover:bg-primary-foreground/10 hover:text-primary-foreground"
                onClick={() => setFilter('all')}
              >
                Toutes les dates
              </Button>
            )}
          </div>
          {partial ? (
            <p className="mt-4 text-sm">
              Liste partielle sur les 100 dernières réservations. Totaux indisponibles.
            </p>
          ) : (
            <>
              <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-primary-foreground/20 pt-4 min-[1180px]:grid-cols-4">
                {[
                  ['Réservations confirmées', confirmed.length],
                  selected
                    ? ['Places restantes', Math.max(0, selected.slots - selected.booked)]
                    : ['Places réservées', confirmed.reduce((sum, item) => sum + item.quantity, 0)],
                  ['Montant réservé', formatEUR(reservedCents / 100)],
                  ['Dont payé en ligne', formatEUR(paidCents / 100)],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col justify-between gap-1">
                    <dt className="text-xs text-primary-foreground/75 2xl:text-sm">{label}</dt>
                    <dd className="break-words text-xl font-semibold tabular-nums tracking-tight xl:text-2xl">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              {selected && (
                <p className="mt-3 text-xs text-primary-foreground/75">
                  Places restantes calculées hors paiements en cours.
                </p>
              )}
            </>
          )}
        </div>
        <div className="px-4 py-4 xl:px-6">
          <h3 className="mb-2 text-base font-semibold">
            {selected ? 'Participants' : 'Réservations'}
            {selected && !partial && (
              <span className="ml-2 text-sm font-medium text-muted-foreground">
                {selected.booked} / {selected.slots}
              </span>
            )}
          </h3>
          {!visible.length ? (
            !partial && (
              <p className="text-sm text-muted-foreground">
                {selected
                  ? 'Aucune réservation pour cette date.'
                  : 'Aucune réservation pour cette expérience.'}
              </p>
            )
          ) : (
            <div className="divide-y divide-border">
              {[...confirmed, ...cancelled].map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
                  <div className="min-w-0">
                    <p
                      className={cn(
                        'break-words text-sm font-medium',
                        item.status === 'CANCELLED' && 'text-muted-foreground line-through',
                      )}
                    >
                      {item.customerName ?? 'Client sans nom'} · {item.quantity} personne
                      {item.quantity > 1 ? 's' : ''}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {!selected && `${formatDate(item.session.startsAt)} · `}
                      {formatEUR(item.totalPriceCents / 100)}
                      {item.paymentStatus === 'PAID' &&
                        item.status === 'CONFIRMED' &&
                        ' · Payé en ligne'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge level={item.status === 'CONFIRMED' ? 'done' : 'error'}>
                      {item.status === 'CONFIRMED' ? 'Confirmée' : 'Annulée'}
                    </StatusBadge>
                    {item.paymentStatus === 'REFUND_PENDING' ? (
                      <StatusBadge level="progress">Remboursement en cours</StatusBadge>
                    ) : item.paymentStatus === 'REFUND_FAILED' ? (
                      <StatusBadge level="action">Remboursement à traiter</StatusBadge>
                    ) : item.paymentStatus === 'REFUNDED' ? (
                      <StatusBadge level="done">Remboursée</StatusBadge>
                    ) : null}
                    {item.status === 'CONFIRMED' ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Annuler la réservation"
                        className="text-muted-foreground hover:bg-destructive/5 hover:text-destructive"
                        onClick={() => onCancel(item)}
                        disabled={busy}
                      >
                        <XCircle size={15} />
                        Annuler
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
