import { cn } from '@/lib/utils';

/** Petites tables dessinées comme sur le plan : la légende montre ce qu'on voit. */
const ENTRIES = [
  {
    table: 'border-2 border-floor-status-free/50 bg-floor-table-idle',
    label: 'Libre',
    hint: 'Contour vert : un repas entier tient, même avant une résa.',
  },
  {
    table: 'border border-floor-table-muted/25 bg-floor-table-held',
    label: 'Résa',
    hint: 'Sans contour : plus le temps d’un repas avant cette heure.',
  },
  {
    table: 'border-2 border-floor-status-upcoming bg-floor-table-held',
    label: 'Arrive bientôt',
    hint: 'Dans les 30 minutes.',
  },
  {
    table: 'border-2 border-floor-status-late bg-floor-table-held',
    label: 'En retard',
    hint: 'Le client n’est pas encore là.',
  },
  {
    table: 'border-2 border-floor-table-muted bg-floor-table-lit shadow-sm',
    label: 'À table',
    hint: 'Le contour avance avec le repas.',
  },
] as const;

const plate = 'h-6 w-9 shrink-0 rounded-md';
const chair = 'h-[3px] w-4 rounded-full';

export function FloorLegend() {
  return (
    <ul className="space-y-2.5 text-xs text-foreground">
      {ENTRIES.map(({ table, label, hint }) => (
        <li key={label} className="flex items-center gap-3">
          <span aria-hidden="true" className={cn(plate, table)} />
          <span>
            <span className="font-semibold">{label}</span>
            <span className="block text-muted-foreground">{hint}</span>
          </span>
        </li>
      ))}
      <li className="flex items-center gap-3">
        <span aria-hidden="true" className="flex w-9 shrink-0 justify-center">
          <span className="rounded-sm bg-floor-status-occupied px-1 text-xs font-semibold text-background">
            +12
          </span>
        </span>
        <span>
          <span className="font-semibold">Dépasse son heure</span>
          <span className="block text-muted-foreground">
            Les clients sont restés après la fin prévue.
          </span>
        </span>
      </li>
      <li className="flex items-center gap-3">
        <span aria-hidden="true" className="flex w-9 shrink-0 flex-col items-center gap-1">
          <span className={cn(chair, 'bg-floor-table-text/70')} />
          <span className={cn(chair, 'bg-floor-table-muted/55')} />
        </span>
        <span>
          <span className="font-semibold">Chaises</span>
          <span className="block text-muted-foreground">Foncées ou allumées : occupées.</span>
        </span>
      </li>
    </ul>
  );
}
