'use client';

/**
 * Une seule suggestion de service à remplir, et seulement si elle est étayée : prévision tirée de
 * l'historique du restaurant et invitation réellement préparable. Sinon, rien.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/api';

type Suggestion = {
  date: string;
  service: 'midi' | 'soir';
  emptyPlaces: number;
  forecastSource: 'historique' | 'simple';
  canPrepare: boolean;
};

export function FillSuggestionLine({ onLeave }: { onLeave: () => void }) {
  const { get, post } = useApi();
  const [suggestion, setSuggestion] = useState<Suggestion>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    get<{ data: Suggestion[] }>('marketing/fill-suggestions')
      .then(({ data }) => {
        if (!current) return;
        setSuggestion(data.find((s) => s.canPrepare && s.forecastSource === 'historique'));
      })
      // Une suggestion absente ne gêne personne : ni erreur, ni place vide.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [get]);

  if (!suggestion) return null;
  const { date, service, emptyPlaces } = suggestion;
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

  return (
    <div className="flex flex-wrap items-center gap-x-2 text-sm">
      <p className="text-muted-foreground">
        {`${day[0]!.toUpperCase()}${day.slice(1)} ${service === 'midi' ? 'à midi' : 'au soir'} : environ ${emptyPlaces} places resteraient libres.`}
      </p>
      <Button asChild variant="link" className="h-auto min-h-11 px-1">
        <Link
          href={`/dashboard/marketing/fill-service?date=${date}&service=${service}&channel=EMAIL&retour=marketing`}
          onClick={onLeave}
        >
          Préparer une invitation
        </Link>
      </Button>
      <Button
        variant="ghost"
        className="min-h-11 px-2 text-muted-foreground"
        onClick={() =>
          void post('marketing/fill-suggestions/dismiss', { date, service })
            .then(() => setSuggestion(undefined))
            .catch(() => setFailed(true))
        }
      >
        Ignorer
      </Button>
      {failed && (
        <p role="alert" className="text-destructive">
          La suggestion n’a pas pu être ignorée.
        </p>
      )}
    </div>
  );
}
