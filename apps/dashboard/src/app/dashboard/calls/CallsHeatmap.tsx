'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'];
const WEEKDAYS_FULL = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const HEAT_LEVEL_CLASS = [
  'bg-muted/50',
  'bg-foreground/15',
  'bg-foreground/30',
  'bg-foreground/50',
  'bg-foreground/75',
];

function heatLevel(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  const ratio = count / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function CallsHeatmap({
  cells,
  max,
  totalCalls,
}: {
  cells: number[];
  max: number;
  totalCalls: number;
}) {
  const idPrefix = useId().replace(/:/g, '');
  const [active, setActive] = useState<{ day: number; hour: number }>(() => {
    if (totalCalls > 0 && max > 0) {
      const peakIndex = cells.findIndex((count) => count === max);
      if (peakIndex >= 0) return { day: Math.floor(peakIndex / 24), hour: peakIndex % 24 };
    }
    return { day: 0, hour: 0 };
  });

  if (totalCalls === 0) {
    return <p className="text-sm text-muted-foreground">Aucun appel sur cette période.</p>;
  }

  function focusCell(day: number, hour: number) {
    setActive({ day, hour });
    document.getElementById(`${idPrefix}-heat-${day}-${hour}`)?.focus();
  }

  function move(day: number, hour: number, key: string) {
    if (key === 'ArrowRight') return focusCell(day, Math.min(23, hour + 1));
    if (key === 'ArrowLeft') return focusCell(day, Math.max(0, hour - 1));
    if (key === 'ArrowDown') return focusCell(Math.min(6, day + 1), hour);
    if (key === 'ArrowUp') return focusCell(Math.max(0, day - 1), hour);
    if (key === 'Home') return focusCell(day, 0);
    if (key === 'End') return focusCell(day, 23);
  }

  const activeCount = cells[active.day * 24 + active.hour] ?? 0;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto pb-1">
        <div
          role="grid"
          aria-label="Appels par jour de la semaine et heure locale. Utilisez les flèches pour parcourir les valeurs."
          className="min-w-[640px] space-y-1"
        >
          <div
            role="row"
            className="grid grid-cols-[2.75rem_repeat(24,minmax(1.5rem,1fr))] items-center gap-1"
          >
            <span role="columnheader" aria-label="Jour" />
            {HOURS.map((hour) => (
              <span
                key={hour}
                role="columnheader"
                className="text-center text-xs tabular-nums text-muted-foreground"
              >
                {hour}h
              </span>
            ))}
          </div>
          {WEEKDAYS.map((label, dayIndex) => (
            <div
              key={label}
              role="row"
              className="grid grid-cols-[2.75rem_repeat(24,minmax(1.5rem,1fr))] items-center gap-1"
            >
              <span
                role="rowheader"
                className="sticky left-0 bg-card pr-1 text-xs text-muted-foreground"
              >
                {label}
              </span>
              {HOURS.map((hour) => {
                const count = cells[dayIndex * 24 + hour] ?? 0;
                const isActive = active.day === dayIndex && active.hour === hour;
                const description = `${WEEKDAYS_FULL[dayIndex]} ${hour} h : ${count} appel${count > 1 ? 's' : ''}`;
                return (
                  <div
                    key={hour}
                    id={`${idPrefix}-heat-${dayIndex}-${hour}`}
                    role="gridcell"
                    tabIndex={isActive ? 0 : -1}
                    aria-label={description}
                    title={description}
                    onFocus={() => setActive({ day: dayIndex, hour })}
                    onMouseEnter={() => setActive({ day: dayIndex, hour })}
                    onClick={() => setActive({ day: dayIndex, hour })}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'ArrowRight' ||
                        event.key === 'ArrowLeft' ||
                        event.key === 'ArrowDown' ||
                        event.key === 'ArrowUp' ||
                        event.key === 'Home' ||
                        event.key === 'End'
                      ) {
                        event.preventDefault();
                        move(dayIndex, hour, event.key);
                      }
                    }}
                    className={cn(
                      'h-7 cursor-pointer select-none rounded-[4px] transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card',
                      HEAT_LEVEL_CLASS[heatLevel(count, max)],
                      isActive && 'ring-2 ring-foreground/80',
                    )}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {WEEKDAYS_FULL[active.day]} {active.hour} h : {activeCount.toLocaleString('fr-FR')} appel
          {activeCount > 1 ? 's' : ''}
        </p>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>Moins</span>
          <span className="flex items-center gap-0.5" aria-hidden="true">
            {HEAT_LEVEL_CLASS.map((className, index) => (
              <span key={index} className={cn('size-3 rounded-[2px]', className)} />
            ))}
          </span>
          <span>Plus</span>
        </div>
      </div>
    </div>
  );
}
