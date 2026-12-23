'use client';

import { Button } from '@/components/ui/button';
import { useSiteSelection } from '@/features/sites/site-context';

/** Sans fuseau du restaurant, aucune heure n'est devinée : on propose de relire. */
export function RestaurantTimeNotice() {
  const { status, refresh } = useSiteSelection();
  if (status === 'idle' || status === 'loading') return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-4 text-sm"
    >
      <p>
        Heure du restaurant indisponible. Les heures et les changements de créneau sont suspendus.
      </p>
      <Button
        type="button"
        variant="outline"
        className="min-h-[44px] transition-all duration-200"
        onClick={refresh}
      >
        Relire
      </Button>
    </div>
  );
}
