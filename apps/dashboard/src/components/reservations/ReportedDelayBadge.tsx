import { Clock } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import type { ReportedDelay } from '@/types/api';

function arrivalLabel(delay: ReportedDelay, timeZone?: string): string {
  if (!timeZone) return `Retard annoncé · +${delay.minutes} min`;
  const parts = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(delay.expectedAt));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `Retard annoncé · vers ${Number(get('hour'))} h ${get('minute')}`;
}

/**
 * Retard annoncé par le client au téléphone. Sans fuseau, seule la durée est montrée : l'heure
 * d'arrivée n'est jamais convertie avec celui de l'appareil.
 * `compact` : plan de salle, où la place manque ; le détail reste lisible au survol et par lecteur d'écran.
 */
export function ReportedDelayBadge({
  delay,
  timeZone,
  compact = false,
}: {
  delay?: ReportedDelay | null;
  timeZone?: string;
  compact?: boolean;
}) {
  if (!delay) return null;
  const label = arrivalLabel(delay, timeZone);
  if (compact) {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-warning px-1.5 text-xs font-semibold text-warning-foreground"
      >
        <Clock size={12} aria-hidden="true" />
        <span aria-hidden="true">+{delay.minutes} min</span>
      </span>
    );
  }
  return (
    <StatusBadge level="action" className="gap-1">
      <Clock size={12} aria-hidden="true" />
      {label}
    </StatusBadge>
  );
}
