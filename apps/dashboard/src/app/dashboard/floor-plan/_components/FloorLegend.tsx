import { AlertTriangle, Clock3 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TABLE_TONES } from './table-tones';

/** Petites tables comme sur le plan : le contraste et le repère suffisent, sans phrase. */
const ENTRIES = [
  { tone: 'free', label: 'Libre', mark: null },
  { tone: 'reserved', label: 'Réservée', mark: 'Résa' },
  { tone: 'upcoming', label: 'Arrive bientôt', mark: <Clock3 size={14} /> },
  { tone: 'late', label: 'En retard', mark: <AlertTriangle size={14} /> },
  { tone: 'seated', label: 'À table', mark: 'Fin' },
  { tone: 'over', label: 'Dépasse son heure', mark: '+12' },
] as const;

export function FloorLegend() {
  return (
    <>
      <ul className="space-y-2 text-sm font-medium text-foreground">
        {ENTRIES.map(({ tone, label, mark }) => (
          <li key={tone} className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className={cn(
                'flex h-8 w-14 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold',
                TABLE_TONES[tone],
                tone === 'seated' || tone === 'over'
                  ? 'text-floor-table-lit-text'
                  : tone === 'upcoming'
                    ? 'text-floor-status-upcoming'
                    : tone === 'late'
                      ? 'text-floor-status-late'
                      : 'text-floor-table-text',
              )}
            >
              {mark}
            </span>
            {label}
          </li>
        ))}
      </ul>
      <p className="border-t border-border pt-2 text-xs text-muted-foreground">
        Pointillé : un repas entier tient. Chaises marquées : places occupées.
      </p>
    </>
  );
}
