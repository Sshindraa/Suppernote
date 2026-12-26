'use client';

import { useState, type CSSProperties, type ReactElement } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

import { day, fullDate, iso, monthKey, useCalendar } from '@/components/ui/use-calendar';

export function ReservationDatePicker({
  value,
  min,
  max,
  onChange,
  theme,
  label,
  openAt,
  today,
  triggerName = 'Choisir une date dans le calendrier',
  trigger,
  onClear,
  description = 'Choisissez un jour. Les disponibilités seront vérifiées pour cette date.',
}: {
  value: string | null;
  min: string;
  max: string;
  onChange: (value: string) => void;
  theme: CSSProperties;
  /** Plain-text trigger (e.g. the month in view) instead of the date pill. */
  label?: string;
  /** Month shown on open, when it differs from the selected date's. */
  openAt?: string;
  /** Marks the day and offers a one-tap way back to it. */
  today?: string;
  /** Accessible name of the trigger. */
  triggerName?: string;
  /** Own trigger button (form fields), instead of the pill. */
  trigger?: ReactElement;
  /** Shows a button that empties the value. */
  onClear?: () => void;
  description?: string;
}) {
  const [open, setOpen] = useState(false);
  const { month, dates, title, focused, setFocused, cells, move, showMonth, focusDate } =
    useCalendar(value, min, max);
  const focusStyle =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--reservation-accent))] focus-visible:ring-offset-2';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) focusDate(openAt ?? value ?? min);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            style={theme}
            aria-label={triggerName}
            aria-haspopup="dialog"
            aria-expanded={open}
            className={cn(
              label
                ? 'inline-flex min-h-11 items-center gap-1 rounded-full px-2 text-sm font-bold text-[hsl(var(--reservation-ink))] transition-all duration-200 hover:bg-[hsl(var(--reservation-line)/0.5)]'
                : 'inline-flex min-h-11 items-center gap-2 rounded-full border border-[hsl(var(--reservation-line))] bg-[hsl(var(--reservation-panel)/0.65)] px-3 text-xs font-semibold text-[hsl(var(--reservation-ink))] transition-all duration-200 hover:bg-[hsl(var(--reservation-panel))]',
              focusStyle,
            )}
          >
            {!label && <CalendarDays size={14} aria-hidden="true" />}
            {label ??
              (value
                ? new Intl.DateTimeFormat('fr-FR', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  }).format(day(value))
                : 'Autre date')}
            <ChevronDown size={label ? 15 : 13} aria-hidden="true" />
          </button>
        )}
      </DialogTrigger>
      <DialogContent
        style={theme}
        showCloseButton={false}
        overlayClassName="bg-black/25 backdrop-blur-sm"
        className="w-[calc(100vw-2rem)] max-w-sm gap-3 overflow-y-auto rounded-3xl border-[hsl(var(--reservation-line))] bg-[hsl(var(--reservation-wash))] p-4 text-[hsl(var(--reservation-ink))] shadow-xl sm:rounded-3xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cells.current.get(focused)?.focus();
        }}
      >
        <DialogTitle className="sr-only">Choisir une date</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            aria-label="Mois précédent"
            disabled={monthKey(month) <= min.slice(0, 7)}
            onClick={() => showMonth(-1)}
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 hover:bg-[hsl(var(--reservation-line)/0.5)] disabled:opacity-25',
              focusStyle,
            )}
          >
            <ChevronLeft size={18} />
          </button>
          <p aria-live="polite" className="text-base font-semibold capitalize">
            {title}
          </p>
          <button
            type="button"
            aria-label="Mois suivant"
            disabled={monthKey(month) >= max.slice(0, 7)}
            onClick={() => showMonth(1)}
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 hover:bg-[hsl(var(--reservation-line)/0.5)] disabled:opacity-25',
              focusStyle,
            )}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div role="grid" aria-label={title}>
          <div role="row" className="mb-2 grid grid-cols-7">
            {['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'].map((name) => (
              <div
                role="columnheader"
                key={name}
                className="py-2 text-center text-xs font-medium text-[hsl(var(--reservation-soft))]"
              >
                {name}
              </div>
            ))}
          </div>
          {Array.from({ length: dates.length / 7 }, (_, row) => (
            <div role="row" key={row} className="grid grid-cols-7">
              {dates.slice(row * 7, row * 7 + 7).map((date) => {
                const key = iso(date);
                const disabled = key < min || key > max;
                const selected = key === value;
                const outside = monthKey(date) !== monthKey(month);
                return (
                  <div role="gridcell" aria-selected={selected} key={key}>
                    <button
                      type="button"
                      ref={(node) => {
                        if (node) cells.current.set(key, node);
                        else cells.current.delete(key);
                      }}
                      tabIndex={!disabled && focused === key ? 0 : -1}
                      aria-label={fullDate.format(date)}
                      aria-pressed={selected}
                      aria-current={key === today ? 'date' : undefined}
                      disabled={disabled}
                      onFocus={() => setFocused(key)}
                      onKeyDown={(event) => move(event, date)}
                      onClick={() => {
                        onChange(key);
                        setOpen(false);
                      }}
                      className={cn(
                        'my-0.5 flex h-11 w-full items-center justify-center rounded-xl text-sm font-medium transition-all duration-200 disabled:cursor-default disabled:opacity-25',
                        focusStyle,
                        selected
                          ? 'bg-[hsl(var(--reservation-ink))] font-semibold text-[hsl(var(--reservation-panel))]'
                          : 'hover:bg-[hsl(var(--reservation-line)/0.6)]',
                        !selected && outside && 'text-[hsl(var(--reservation-muted))]',
                        !selected && key === min && 'border border-[hsl(var(--reservation-line))]',
                        !selected &&
                          key === today &&
                          'font-bold ring-2 ring-inset ring-[hsl(var(--reservation-ink))]',
                      )}
                    >
                      {date.getDate()}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {today && today >= min && today <= max ? (
          <button
            type="button"
            onClick={() => {
              onChange(today);
              setOpen(false);
            }}
            className={cn(
              'min-h-11 rounded-full bg-[hsl(var(--reservation-ink))] text-sm font-semibold text-[hsl(var(--reservation-panel))] transition-all duration-200 hover:opacity-90',
              focusStyle,
            )}
          >
            Aujourd’hui
          </button>
        ) : null}
        {onClear ? (
          <button
            type="button"
            onClick={() => {
              onClear();
              setOpen(false);
            }}
            className={cn(
              'min-h-11 rounded-full text-xs font-medium text-[hsl(var(--reservation-soft))] transition-all duration-200 hover:bg-[hsl(var(--reservation-panel)/0.65)]',
              focusStyle,
            )}
          >
            Effacer la date
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setOpen(false)}
          className={cn(
            'min-h-11 rounded-full border border-[hsl(var(--reservation-line))] text-xs font-medium text-[hsl(var(--reservation-soft))] transition-all duration-200 hover:bg-[hsl(var(--reservation-panel)/0.65)]',
            focusStyle,
          )}
        >
          Fermer le calendrier
        </button>
      </DialogContent>
    </Dialog>
  );
}
