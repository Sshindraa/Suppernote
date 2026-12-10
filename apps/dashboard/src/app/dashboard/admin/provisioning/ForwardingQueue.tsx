import { Button } from '@/components/ui/button';
import type { ForwardingStatus } from '@suppernote/shared';

interface ForwardingQueueItem {
  restaurantId: string;
  restaurantName: string;
  phoneNumber: string;
  hasAssignedPhone: boolean;
  forwardingStatus?: ForwardingStatus;
}

export function ForwardingQueue({
  restaurants,
  onSelect,
}: {
  restaurants: ForwardingQueueItem[];
  onSelect: (id: string) => void;
}) {
  const pending = restaurants.filter(
    (restaurant) =>
      restaurant.hasAssignedPhone &&
      /^\+[1-9]\d{9,14}$/.test(restaurant.phoneNumber) &&
      (restaurant.forwardingStatus === 'non_demande' || restaurant.forwardingStatus === 'declare'),
  );

  if (pending.length === 0) return null;

  return (
    <section
      aria-labelledby="forwarding-queue-heading"
      className="space-y-3 rounded-xl border border-border bg-card p-5"
    >
      <div>
        <h2 id="forwarding-queue-heading" className="font-semibold text-foreground">
          Renvois à débloquer ({pending.length})
        </h2>
        <p className="text-sm text-muted-foreground">
          Le restaurant garde son numéro public. Le numéro Suppernote sert uniquement de destination
          au renvoi.
        </p>
      </div>
      <ul className="divide-y divide-border">
        {pending.map((restaurant) => {
          const declared = restaurant.forwardingStatus === 'declare';
          return (
            <li
              key={restaurant.restaurantId}
              className="flex flex-col gap-2 py-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-medium text-foreground">{restaurant.restaurantName}</p>
                <p className="text-sm text-muted-foreground">
                  {declared
                    ? 'Déclaré par le restaurant, pas encore vérifié par un appel.'
                    : 'À configurer chez l’opérateur du restaurant.'}
                </p>
                <p className="text-xs text-muted-foreground">
                  Destination du renvoi :{' '}
                  <span className="font-mono">{restaurant.phoneNumber}</span>
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onSelect(restaurant.restaurantId)}
                aria-label={`Ouvrir les actions de renvoi pour ${restaurant.restaurantName}`}
              >
                Ouvrir les actions
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
