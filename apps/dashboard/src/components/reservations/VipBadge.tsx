import { Star } from 'lucide-react';

/** Client marqué VIP dans le fichier client. `compact` : plan de salle, où la place manque. */
export function VipBadge({ isVip, compact = false }: { isVip?: boolean; compact?: boolean }) {
  if (!isVip) return null;
  if (compact) {
    return (
      <span
        role="img"
        aria-label="Client VIP"
        title="Client VIP"
        className="inline-flex shrink-0 items-center rounded-full border border-primary/20 bg-secondary px-1 text-foreground"
      >
        <Star size={12} className="fill-current" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-foreground">
      <Star size={12} className="fill-current" aria-hidden="true" />
      VIP
    </span>
  );
}
