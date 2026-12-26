'use client';

import { DateField } from '@/components/ui/date-field';
import { useState } from 'react';
import { CalendarDays, Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { PERIOD_OPTIONS, defaultCustomPeriod, formatDateKeyShort } from './call-format';
import type { CallsPeriodKey } from './types';

export interface PeriodSelection {
  periode: CallsPeriodKey;
  du?: string;
  au?: string;
}

function periodLabel(selection: PeriodSelection): string {
  if (selection.periode === 'custom') {
    if (selection.du && selection.au) {
      return `${formatDateKeyShort(selection.du)} – ${formatDateKeyShort(selection.au)}`;
    }
    return 'Période personnalisée';
  }
  return PERIOD_OPTIONS.find((option) => option.value === selection.periode)?.label ?? 'Période';
}

export function PeriodMenu({
  periode,
  du,
  au,
  todayKey,
  onChange,
}: {
  periode: CallsPeriodKey;
  du?: string;
  au?: string;
  todayKey?: string;
  onChange: (next: PeriodSelection) => void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [customError, setCustomError] = useState('');

  const selection: PeriodSelection = { periode, du, au };
  const label = periodLabel(selection);

  function openCustomDialog() {
    const fallbackToday = todayKey ?? new Date().toISOString().slice(0, 10);
    const defaults = defaultCustomPeriod(fallbackToday);
    setCustomFrom(periode === 'custom' && du ? du : defaults.du);
    setCustomTo(periode === 'custom' && au ? au : defaults.au);
    setCustomError('');
    setCustomOpen(true);
  }

  function applyCustom() {
    if (!customFrom || !customTo) {
      setCustomError('Choisissez une date de début et une date de fin.');
      return;
    }
    if (customFrom > customTo) {
      setCustomError('La date de début doit précéder la date de fin.');
      return;
    }
    onChange({ periode: 'custom', du: customFrom, au: customTo });
    setCustomOpen(false);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Période d’analyse : ${label}`}
            className="h-10 min-h-10 gap-1.5 px-2.5 text-sm transition-all duration-200"
          >
            <CalendarDays size={14} aria-hidden="true" className="text-muted-foreground" />
            <span className="max-w-[10rem] truncate">{label}</span>
            <ChevronDown size={14} aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 rounded-xl border-border p-1.5">
          {PERIOD_OPTIONS.map((option) => {
            const active = periode === option.value;
            return (
              <DropdownMenuItem
                key={option.value}
                className="min-h-10 cursor-pointer gap-2 rounded-lg px-2.5 text-sm"
                onSelect={() => {
                  if (option.value === 'custom') openCustomDialog();
                  else onChange({ periode: option.value });
                }}
              >
                <Check
                  size={14}
                  aria-hidden="true"
                  className={active ? 'opacity-100' : 'opacity-0'}
                />
                <span>{option.label}</span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Période personnalisée</DialogTitle>
            <DialogDescription>
              Choisissez les dates incluses dans la période d’analyse.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              Du
              <DateField
                clearable
                value={customFrom}
                max={customTo || undefined}
                onChange={(next) => {
                  setCustomFrom(next);
                  setCustomError('');
                }}
                className="h-10"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              Au
              <DateField
                clearable
                value={customTo}
                min={customFrom || undefined}
                onChange={(next) => {
                  setCustomTo(next);
                  setCustomError('');
                }}
                className="h-10"
              />
            </label>
          </div>
          {customError && (
            <p role="alert" className="text-xs text-destructive">
              {customError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCustomOpen(false)}>
              Annuler
            </Button>
            <Button type="button" onClick={applyCustom}>
              Appliquer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
