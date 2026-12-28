'use client';

import { useId } from 'react';
import { CalendarDays } from 'lucide-react';
import { ReservationDatePicker } from '@/components/reservation/reservation-date-picker';
import { Input } from '@/components/ui/input';
import { dashboardDateTheme, day, iso } from '@/components/ui/use-calendar';
import { cn } from '@/lib/utils';

const format = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const DEFAULT_TIME = '19:00';

/**
 * Champ de date au calendrier Suppernote, à la place de celui du navigateur.
 * Valeurs identiques aux champs natifs : `AAAA-MM-JJ`, ou `AAAA-MM-JJTHH:mm` avec `withTime`.
 */
export function DateField({
  value,
  onChange,
  withTime,
  min,
  max,
  id,
  required,
  disabled,
  clearable,
  className,
  placeholder = 'Choisir une date',
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  withTime?: boolean;
  min?: string;
  max?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  /** Propose « Effacer la date » quand le champ peut rester vide. */
  clearable?: boolean;
  className?: string;
  /** Texte du champ vide. */
  placeholder?: string;
  'aria-label'?: string;
}) {
  const textId = useId();
  const date = value.slice(0, 10);
  const time = value.slice(11, 16);
  const minDate = min?.slice(0, 10) || '1900-01-01';
  const maxDate = max?.slice(0, 10) || '2999-12-31';
  const today = iso(new Date());
  const minTime = date === minDate ? min?.slice(11, 16) : undefined;
  const maxTime = date === maxDate ? max?.slice(11, 16) : undefined;

  function pick(next: string) {
    if (!withTime) return onChange(next);
    let hour = time || DEFAULT_TIME;
    const floor = next === minDate ? min?.slice(11, 16) : undefined;
    const ceiling = next === maxDate ? max?.slice(11, 16) : undefined;
    if (floor && hour < floor) hour = floor;
    if (ceiling && hour > ceiling) hour = ceiling;
    onChange(`${next}T${hour}`);
  }

  const picker = (
    <ReservationDatePicker
      value={date || null}
      min={minDate}
      max={maxDate}
      openAt={date || today}
      today={today}
      theme={dashboardDateTheme}
      description="Choisissez un jour dans le calendrier."
      onChange={pick}
      onClear={clearable && value ? () => onChange('') : undefined}
      trigger={
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={textId}
          data-value={date}
          className={cn(
            'flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-left text-sm font-normal text-foreground ring-offset-background transition-all duration-200 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
            withTime ? 'flex-1' : className,
          )}
        >
          <span id={textId} className={cn('truncate', !date && 'text-muted-foreground')}>
            {date ? format.format(day(date)) : placeholder}
          </span>
          <CalendarDays size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        </button>
      }
    />
  );

  return (
    <div className={cn('relative min-w-0', withTime && cn('flex gap-2', className))}>
      {picker}
      {withTime && (
        <Input
          type="time"
          aria-label={ariaLabel ? `Heure, ${ariaLabel}` : 'Heure'}
          value={time}
          min={minTime}
          max={maxTime}
          disabled={disabled || !date}
          // Un champ heure en cours de saisie vaut '' : on garde l'heure précédente.
          onChange={(event) => event.target.value && onChange(`${date}T${event.target.value}`)}
          className="w-28 shrink-0 dark:[color-scheme:dark]"
        />
      )}
      {required && (
        // Garde la validation native des formulaires.
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0"
        />
      )}
    </div>
  );
}
