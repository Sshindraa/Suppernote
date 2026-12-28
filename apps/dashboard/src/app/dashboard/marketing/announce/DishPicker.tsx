'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { Dish } from './announce';

/** Le choix du plat ; une fois fait, la carte se replie pour laisser voir l'invitation. */
export function DishPicker({
  dishes,
  dish,
  onSelect,
}: {
  dishes: Dish[];
  dish?: Dish;
  onSelect: (key: string) => void;
}) {
  const [open, setOpen] = useState(!dish);
  const change = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // Le bouton touché disparaît : le clavier reprend là où le choix continue.
  useEffect(() => {
    if (!moved.current) return;
    (open
      ? list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
      : change.current
    )?.focus();
  }, [open]);
  const show = (value: boolean) => {
    moved.current = true;
    setOpen(value);
  };

  if (dish && !open)
    return (
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Votre plat</h2>
        <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3">
          <div className="min-w-0 space-y-1 py-2 text-sm [overflow-wrap:anywhere]">
            <p className="font-medium">{dish.name}</p>
            {dish.description && <p className="text-muted-foreground">{dish.description}</p>}
            <p className="tabular-nums text-muted-foreground">{dish.price ?? dish.unclear}</p>
          </div>
          <Button
            ref={change}
            type="button"
            variant="ghost"
            className="h-11 shrink-0"
            onClick={() => show(true)}
          >
            Changer de plat
          </Button>
        </div>
      </div>
    );

  const homonym = (item: Dish) => dishes.filter(({ name }) => name === item.name).length > 1;
  return (
    <div ref={list} className="space-y-3">
      <h2 className="text-lg font-semibold">Quel plat ?</h2>
      {[...new Set(dishes.map((item) => item.category))].map((category) => (
        <div key={category} className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground">{category}</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {dishes
              .filter((item) => item.category === category)
              .map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={dish?.key === item.key}
                  onClick={() => {
                    onSelect(item.key);
                    show(false);
                  }}
                  className={cn(
                    'flex min-h-12 items-center justify-between gap-3 rounded-xl border p-3 text-left text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    dish?.key === item.key
                      ? 'border-foreground bg-muted/60'
                      : 'border-border bg-card hover:border-foreground/50',
                  )}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="block font-medium">{item.name}</span>{' '}
                    {homonym(item) && item.description && (
                      <span className="block text-muted-foreground">{item.description}</span>
                    )}
                  </span>
                  {item.price && (
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {item.price}
                    </span>
                  )}
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
