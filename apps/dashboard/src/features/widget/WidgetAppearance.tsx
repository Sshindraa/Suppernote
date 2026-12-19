'use client';

import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { defaultColors, type WidgetColors } from '@/lib/widget-colors';

const palettes = [
  { name: 'Suppernote', ...defaultColors },
  { name: 'Bordeaux', primary: '#6e203b', accent: '#b65e39' },
  { name: 'Olive', primary: '#284d40', accent: '#728252' },
  { name: 'Marine', primary: '#23395b', accent: '#377486' },
];

export function WidgetAppearance({
  colors,
  onChange,
}: {
  colors: WidgetColors;
  onChange: (value: WidgetColors) => void;
}) {
  return (
    <section className="space-y-5 p-5 sm:px-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Vos couleurs</h2>
        <Button size="sm" variant="ghost" onClick={() => onChange(defaultColors)}>
          <RotateCcw aria-hidden />
          Réinitialiser
        </Button>
      </div>
      <div role="group" aria-label="Palettes" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {palettes.map(({ name, primary, accent }) => {
          const active = colors.primary === primary && colors.accent === accent;
          return (
            <button
              type="button"
              key={name}
              aria-pressed={active}
              onClick={() => onChange({ primary, accent })}
              className={cn(
                'rounded-xl border p-3 text-sm transition-all duration-200',
                active
                  ? 'border-foreground ring-1 ring-inset ring-foreground'
                  : 'border-border hover:border-muted-foreground',
              )}
            >
              <span className="mb-2 flex h-7 overflow-hidden rounded-md">
                <span className="w-2/3" style={{ backgroundColor: primary }} />
                <span className="grow" style={{ backgroundColor: accent }} />
              </span>
              {name}
            </button>
          );
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['primary', 'accent'] as const).map((key) => (
          <label
            key={key}
            className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 transition-all duration-200 hover:border-muted-foreground"
          >
            <input
              type="color"
              className="size-10 cursor-pointer rounded bg-transparent"
              value={colors[key]}
              onChange={(event) => onChange({ ...colors, [key]: event.target.value })}
            />
            <span className="text-sm font-medium">
              {key === 'primary' ? 'Sélections' : 'Boutons et progression'}
              <span aria-hidden className="block font-mono text-xs text-muted-foreground">
                {colors[key]}
              </span>
            </span>
          </label>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        Ces couleurs s’appliquent aux nouveaux liens, QR codes et codes d’intégration. Pour modifier
        un site déjà équipé, remplacez son code.
      </p>
    </section>
  );
}
