'use client';

import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';

/** Le même calendrier aux couleurs du tableau de bord, clair et sombre. */
export const dashboardDateTheme = {
  '--reservation-wash': 'var(--background)',
  '--reservation-panel': 'var(--card)',
  '--reservation-ink': 'var(--foreground)',
  '--reservation-soft': 'var(--muted-foreground)',
  '--reservation-muted': 'var(--muted-foreground)',
  '--reservation-line': 'var(--border)',
  '--reservation-accent': 'var(--primary)',
} as CSSProperties;

export const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const day = (value: string) => new Date(`${value}T12:00:00`);
export const monthKey = (date: Date) => iso(date).slice(0, 7);
export const fullDate = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function useCalendar(value: string | null, min: string, max = '9999-12-31') {
  const clamp = (value: string) => (value < min ? min : value > max ? max : value);
  const [month, setMonth] = useState(() => day(clamp(value ?? min)));
  const [focused, setFocused] = useState(clamp(value ?? min));
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const dates = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
    const offset = (first.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil((offset + count) / 7) * 7 }, (_, i) => {
      const date = new Date(first);
      date.setDate(1 - offset + i);
      return date;
    });
  }, [month]);
  const title = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(month);
  function showMonth(offset: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + offset, 1, 12);
    setMonth(next);
    setFocused(clamp(iso(next)));
    return clamp(iso(next));
  }
  function move(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    const shifts: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -(date.getDay() + 6) % 7,
      End: 6 - ((date.getDay() + 6) % 7),
    };
    const next = new Date(date);
    if (event.key in shifts) next.setDate(next.getDate() + shifts[event.key]);
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      const targetMonth = next.getMonth() + (event.key === 'PageUp' ? -1 : 1);
      const number = next.getDate();
      next.setDate(1);
      next.setMonth(targetMonth);
      next.setDate(
        Math.min(number, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()),
      );
    } else return;
    event.preventDefault();
    const target = clamp(iso(next));
    if (monthKey(day(target)) !== monthKey(month)) setMonth(day(target));
    setFocused(target);
    requestAnimationFrame(() => cells.current.get(target)?.focus());
  }

  function focusDate(value: string) {
    const initial = clamp(value);
    setMonth(day(initial));
    setFocused(initial);
  }
  return { month, dates, title, focused, setFocused, cells, move, showMonth, focusDate };
}
