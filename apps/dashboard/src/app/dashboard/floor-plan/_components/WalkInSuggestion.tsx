'use client';

import { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type WalkInChoice = {
  id: string;
  name: string;
  capacity: number;
  /** Heure de la réservation suivante, déjà formatée ; null si rien d'autre aujourd'hui. */
  nextAt: string | null;
};

/**
 * « Sans résa » : la table suggérée pour ce groupe et un seul geste pour l'installer.
 * `choices` arrive classé, la meilleure en premier.
 */
export function WalkInSuggestion({
  partySize,
  choices,
  chosenId,
  onChoose,
  onPlace,
  onClose,
}: {
  partySize: number;
  choices: WalkInChoice[];
  chosenId: string | null;
  onChoose: (tableId: string) => void;
  /** Doit rejeter avec un `Error` dont le message est affiché tel quel. */
  onPlace: (tableId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = choices.find((choice) => choice.id === chosenId) ?? choices[0];
  const others = choices.filter((choice) => choice.id !== chosen?.id).slice(0, 4);
  const people = `${partySize} personnes`;

  const place = async (tableId: string) => {
    setSubmitting(true);
    setError(null);
    try {
      await onPlace(tableId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de placer ce client.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label={`Placer ${people} sans réservation`}
      className="absolute inset-x-3 bottom-14 z-30 space-y-2 rounded-xl border border-border bg-card p-3 shadow-lg sm:left-auto sm:w-80"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-foreground" aria-live="polite">
          {chosen
            ? `${chosen.name} · ${chosen.capacity} places`
            : `Aucune table libre pour ${people}.`}
          <span className="block text-xs font-normal text-muted-foreground">
            {chosen
              ? chosen.nextAt
                ? `Ensuite réservée à ${chosen.nextAt}`
                : 'Rien d’autre prévu aujourd’hui'
              : 'Libérez une table ou proposez la liste d’attente.'}
          </span>
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="size-10 shrink-0 p-0 transition-all duration-200"
          aria-label="Fermer la suggestion"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {chosen ? (
        <Button
          type="button"
          className="h-11 w-full transition-all duration-200"
          disabled={submitting}
          onClick={() => void place(chosen.id)}
        >
          {submitting ? (
            <Loader2 size={15} aria-hidden="true" className="mr-1.5 animate-spin" />
          ) : null}
          Installer {people} à {chosen.name}
        </Button>
      ) : null}
      {others.length ? (
        <div role="group" aria-label="Autres tables possibles" className="flex gap-1.5">
          {others.map((choice) => (
            <Button
              key={choice.id}
              type="button"
              variant="outline"
              className="h-11 min-w-0 flex-1 px-1 transition-all duration-200"
              disabled={submitting}
              onClick={() => {
                setError(null);
                onChoose(choice.id);
              }}
            >
              {choice.name}
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
