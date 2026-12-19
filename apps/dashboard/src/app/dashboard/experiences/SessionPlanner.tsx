import { useState } from 'react';
import { addDays, addMinutes, format, isSameDay } from 'date-fns';
import { fr } from 'date-fns/locale';
import { formatEUR } from '@/lib/format';
import { ArrowRight, ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { day, fullDate, iso, monthKey, useCalendar } from '@/components/ui/use-calendar';
import { cn } from '@/lib/utils';

export function SessionPlanner({
  now,
  experience,
  sessions,
  disabled,
  onAdd,
}: {
  now: Date;
  experience: { name: string; durationMinutes: number; capacity: number; priceCents: number };
  sessions: { startsAt: string }[];
  disabled: boolean;
  onAdd: (startsAt: string, capacityOverride: string) => void;
}) {
  const today = iso(now);
  const [selected, setSelected] = useState(() => iso(addDays(now, 1)));
  const [time, setTime] = useState('19:00');
  const [override, setOverride] = useState<number | null>(null);
  const capacity = override ?? experience.capacity;
  const { month, dates, title, focused, setFocused, cells, move, showMonth, focusDate } =
    useCalendar(selected, today);
  const planned = new Set(sessions.map((session) => iso(new Date(session.startsAt))));
  const validCapacity = Number.isInteger(capacity) && capacity >= 1 && capacity <= 1000;
  const date = day(selected);
  const start = new Date(`${selected}T${time}`);
  const end = addMinutes(start, experience.durationMinutes);
  const past = start <= now;

  return (
    <section
      id="planifier"
      tabIndex={-1}
      aria-label="Planifier une date"
      className="grid min-w-0 scroll-mt-20 gap-4 min-[1180px]:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] xl:gap-5"
    >
      <Card className="grid min-w-0 divide-y divide-border md:grid-cols-[1.1fr_1fr] md:divide-x md:divide-y-0">
        <div className="min-w-0 p-4 sm:px-6 sm:py-5 lg:px-4 xl:px-6">
          <div className="flex items-center justify-between gap-2">
            <p
              aria-live="polite"
              className="text-lg font-semibold tracking-tight first-letter:uppercase"
            >
              {title}
            </p>
            <div className="flex items-center gap-1">
              <Button
                size="icon"
                variant="ghost"
                aria-label="Mois précédent"
                disabled={monthKey(month) <= today.slice(0, 7)}
                onClick={() => setSelected(showMonth(-1))}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Mois suivant"
                onClick={() => setSelected(showMonth(1))}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div role="grid" aria-label={title} className="mt-2 text-center">
            <div role="row" className="mb-1 grid grid-cols-7">
              {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((name) => (
                <span key={name} role="columnheader" className="py-2 text-xs text-muted-foreground">
                  {name}
                </span>
              ))}
            </div>
            {Array.from({ length: dates.length / 7 }, (_, row) => (
              <div role="row" key={row} className="grid grid-cols-7">
                {dates.slice(row * 7, row * 7 + 7).map((date) => {
                  const key = iso(date);
                  const active = selected === key;
                  const scheduled = planned.has(key);
                  return (
                    <div key={key} role="gridcell" aria-selected={active}>
                      <button
                        type="button"
                        ref={(node) => {
                          if (node) cells.current.set(key, node);
                          else cells.current.delete(key);
                        }}
                        aria-label={fullDate.format(date) + (scheduled ? ', date programmée' : '')}
                        aria-pressed={active}
                        aria-current={key === today ? 'date' : undefined}
                        tabIndex={key === focused ? 0 : -1}
                        onKeyDown={(event) => move(event, date)}
                        onFocus={() => setFocused(key)}
                        onClick={() => {
                          setSelected(key);
                          focusDate(key);
                        }}
                        disabled={key < today}
                        className={cn(
                          'relative mx-auto flex h-10 w-full max-w-10 xl:h-11 xl:max-w-11 items-center justify-center rounded-full text-sm font-medium tabular-nums transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground disabled:opacity-60',
                          active ? 'bg-primary text-primary-foreground' : 'enabled:hover:bg-accent',
                          !active && monthKey(month) !== monthKey(date) && 'text-muted-foreground',
                          !active && key === today && 'border border-brand',
                          scheduled &&
                            !active &&
                            'bg-accent font-semibold ring-1 ring-inset ring-brand/50',
                        )}
                      >
                        {date.getDate()}
                        {scheduled && (
                          <span
                            aria-hidden
                            className="absolute bottom-1 h-1.5 w-1.5 rounded-full bg-current"
                          />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {planned.size > 0 && (
            <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              Date programmée
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-5 p-4 sm:p-6 lg:p-5 xl:gap-6 xl:p-7">
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <Label htmlFor="planner-time" className="text-base font-semibold">
                Début
              </Label>
              {time && (
                <p className="text-sm text-muted-foreground">
                  Fin à {format(end, 'HH:mm')}
                  {!isSameDay(start, end) && ' (+1 j)'}
                </p>
              )}
            </div>
            <Input
              id="planner-time"
              className="h-12 px-4 font-medium tabular-nums [&::-webkit-calendar-picker-indicator]:ml-auto [color-scheme:light] md:text-lg dark:[color-scheme:dark]"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
            <div className="grid grid-cols-2 divide-x divide-border">
              {[
                { label: 'Midi', hours: ['12:00', '12:30'] },
                { label: 'Soir', hours: ['19:00', '19:30'] },
              ].map(({ label, hours }) => (
                <div
                  key={label}
                  role="group"
                  aria-label={label}
                  className="space-y-1.5 first:pr-2 last:pl-2 xl:first:pr-3 xl:last:pl-3"
                >
                  <p className="text-xs font-medium text-muted-foreground">{label}</p>
                  <div className="grid grid-cols-2 gap-1">
                    {hours.map((hour) => (
                      <Button
                        key={hour}
                        type="button"
                        variant={hour === time ? 'default' : 'outline'}
                        size="sm"
                        aria-pressed={hour === time}
                        disabled={new Date(`${selected}T${hour}`) <= now}
                        className="px-0 text-xs tabular-nums xl:text-sm"
                        onClick={() => setTime(hour)}
                      >
                        {hour}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {past && (
              <p role="alert" className="text-sm text-destructive">
                Choisissez une heure à venir.
              </p>
            )}
          </div>
          <div className="space-y-3 border-t border-border pt-5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <Label htmlFor="planner-capacity" className="text-base font-semibold">
                Places disponibles
              </Label>
              {capacity !== experience.capacity && (
                <button
                  type="button"
                  className="rounded-sm text-xs font-medium text-muted-foreground underline-offset-4 transition-all duration-200 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setOverride(null)}
                >
                  Réinitialiser
                </button>
              )}
            </div>
            <div className="flex h-12 items-center rounded-xl border border-input bg-background px-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0"
                aria-label="Retirer une place"
                disabled={capacity <= 1}
                onClick={() => setOverride(capacity - 1)}
              >
                <Minus />
              </Button>
              <Input
                id="planner-capacity"
                type="number"
                min={1}
                max={1000}
                value={capacity || ''}
                className="min-w-0 border-none px-0 text-center font-semibold tabular-nums [appearance:textfield] md:text-lg [&::-webkit-inner-spin-button]:appearance-none"
                onChange={(event) => setOverride(Number(event.target.value))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0"
                aria-label="Ajouter une place"
                disabled={capacity >= 1000}
                onClick={() => setOverride(capacity + 1)}
              >
                <Plus />
              </Button>
            </div>
            {!validCapacity && (
              <p role="alert" className="text-sm text-destructive">
                Choisissez de 1 à 1 000 places.
              </p>
            )}
          </div>
        </div>
      </Card>
      <aside
        aria-label="Aperçu du créneau"
        className="flex min-w-0 flex-col overflow-hidden rounded-2xl bg-primary text-primary-foreground shadow-sm md:grid md:grid-cols-2 min-[1180px]:flex"
      >
        <div className="flex flex-1 flex-col justify-between gap-4 p-5 sm:p-6 xl:px-7">
          <div className="flex items-center justify-between gap-3 text-sm">
            <h2 className="min-w-0 truncate text-lg font-semibold tracking-tight">
              {experience.name}
            </h2>
            <span className="rounded-full border border-primary-foreground/30 px-2.5 py-0.5 text-xs">
              Aperçu
            </span>
          </div>
          <div
            key={selected}
            aria-live="polite"
            className="flex items-center gap-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200"
          >
            <span className="text-6xl font-semibold leading-none tabular-nums tracking-tight xl:text-7xl">
              {format(date, 'dd')}
            </span>
            <div className="text-lg font-medium leading-tight tracking-tight xl:text-xl">
              <p className="first-letter:uppercase">{format(date, 'EEEE', { locale: fr })}</p>
              <p className="text-base font-normal text-primary-foreground/70">
                {format(date, 'MMMM yyyy', { locale: fr })}
              </p>
            </div>
          </div>
          <p
            aria-live="polite"
            key={time}
            className="flex flex-wrap items-center gap-2 text-lg font-medium tabular-nums tracking-tight motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
          >
            {time ? (
              <>
                {time}
                <ArrowRight aria-label="à" size={18} className="opacity-60" />
                {format(end, 'HH:mm')}
                {!isSameDay(start, end) && <span className="text-sm">(+1 j)</span>}
              </>
            ) : (
              'Heure à préciser'
            )}
          </p>
        </div>
        <div className="relative flex flex-col justify-center gap-5 border-t border-dashed border-primary-foreground/30 p-5 before:absolute before:left-0 before:top-0 before:h-5 before:w-5 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-background after:absolute after:right-0 after:top-0 after:h-5 after:w-5 after:-translate-y-1/2 after:translate-x-1/2 after:rounded-full after:bg-background sm:p-6 md:max-[1180px]:border-l md:max-[1180px]:border-t-0 md:max-[1180px]:before:hidden md:max-[1180px]:after:hidden xl:px-7">
          <div aria-live="polite" className="space-y-1">
            <p className="text-sm text-primary-foreground/75">
              {validCapacity ? `${capacity} place${capacity > 1 ? 's' : ''}` : 'Places à préciser'}
              {validCapacity &&
                experience.priceCents > 0 &&
                ` × ${formatEUR(experience.priceCents / 100)}`}
            </p>
            <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
              {experience.priceCents > 0 && 'Recette si complet'}
              <strong
                key={capacity}
                className="text-2xl font-semibold tabular-nums tracking-tight motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200 xl:text-3xl"
              >
                {!validCapacity
                  ? '—'
                  : experience.priceCents === 0
                    ? 'Gratuit'
                    : formatEUR((capacity * experience.priceCents) / 100)}
              </strong>
            </p>
          </div>
          <Button
            className="h-11 w-full bg-primary-foreground text-primary hover:bg-primary-foreground/90 focus-visible:ring-primary-foreground focus-visible:ring-offset-primary"
            disabled={disabled || past || !time || !validCapacity}
            onClick={() =>
              onAdd(`${selected}T${time}`, capacity === experience.capacity ? '' : String(capacity))
            }
          >
            <Plus />
            Ajouter une date
          </Button>
        </div>
      </aside>
    </section>
  );
}
