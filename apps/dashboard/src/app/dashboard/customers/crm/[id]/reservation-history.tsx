import Link from 'next/link';

export type Meal = {
  id: string;
  reservedAt: string;
  startsAt: string | null;
  createdAt: string;
  partySize: number;
  channel: string;
  state: string;
  status: string;
  tableName: string | null;
  specialRequests: string | null;
};

const statuses: Record<string, string> = {
  PENDING: 'En attente',
  CONFIRMED: 'Confirmée',
  SEATED: 'À table',
  HONORED: 'Honorée',
  CANCELLED: 'Annulée',
  NO_SHOW: 'Absence',
  FAILED: 'Échec',
  EXPIRED: 'Expirée',
};
const channels: Record<string, string> = {
  PHONE: 'Téléphone',
  WEB: 'Web',
  MCP: 'Assistant IA',
  OPENAI_RESERVE: 'OpenAI Reserve',
  ADMIN: 'Équipe',
  API: 'API',
};

export function ReservationHistory({ meals, timeZone }: { meals: Meal[]; timeZone: string }) {
  const date = new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  });
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone });
  return (
    <section className="mb-6 space-y-3">
      <h2 className="font-semibold">
        {meals.length === 50 ? '50 dernières réservations' : 'Réservations'}
      </h2>
      <ol className="divide-y divide-border rounded-lg border border-border bg-card px-4 text-sm">
        {meals.map((meal) => {
          const at = new Date(meal.startsAt ?? meal.reservedAt);
          const state = ['CANCELLED', 'NO_SHOW'].includes(meal.status) ? meal.status : meal.state;
          return (
            <li key={meal.id} className="space-y-1 break-words py-3">
              <div className="flex flex-wrap justify-between gap-2 font-medium">
                <Link
                  className="underline underline-offset-4 transition-all duration-200 hover:text-muted-foreground"
                  href={
                    '/dashboard/reservations?' +
                    new URLSearchParams({ date: day.format(at), reservation: meal.id })
                  }
                >
                  Repas du {date.format(at)}
                </Link>
                <span>{statuses[state] ?? 'Statut inconnu'}</span>
              </div>
              <p>
                {meal.partySize} {meal.partySize === 1 ? 'couvert' : 'couverts'}
                {meal.tableName ? ' · Table ' + meal.tableName : ''} ·{' '}
                {channels[meal.channel] ?? 'Autre canal'}
              </p>
              {meal.specialRequests ? <p>Demande · {meal.specialRequests}</p> : null}
              <p className="text-xs text-muted-foreground">
                Réservation créée le {date.format(new Date(meal.createdAt))}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
