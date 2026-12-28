'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PartySizeStepper } from './PartySizeStepper';

export type WalkInChoice = {
  id: string;
  name: string;
  capacity: number;
  /** Heure de la réservation suivante, déjà formatée ; null si rien d'autre aujourd'hui. */
  nextAt: string | null;
};

export const NO_ANSWER_MESSAGE =
  'Pas de réponse du serveur. Vérifiez si le groupe est installé, ou réessayez, à cette table ou à une autre : il ne sera pas installé deux fois.';

/** Limite de l'API pour un groupe sans réservation. */
const MAX_PARTY_SIZE = 20;

/**
 * « Sans résa » : la table suggérée pour ce groupe et un seul geste pour l'installer.
 * `choices` arrive classé, la meilleure en premier. Quand la table visée n'est plus libre
 * (`lostName`), aucune autre ne prend sa place sous le doigt : le serveur choisit.
 */
export function WalkInSuggestion({
  partySize,
  guest,
  meal,
  choices,
  chosenId,
  lostName,
  onVerify,
  notFound = false,
  onPartySize,
  onChoose,
  onPlace,
  onClose,
}: {
  partySize: number;
  /** Nom déjà saisi pour ce groupe. */
  guest?: string;
  /** Durée d'un repas, déjà formatée. */
  meal: string;
  choices: WalkInChoice[];
  chosenId: string | null;
  lostName: string | null;
  /** Une réponse s'est perdue pour cette table : demande au serveur ce qu'il en est, sans rien créer. */
  onVerify?: () => Promise<void>;
  /** Vérifié : le serveur n'a enregistré aucune installation pour ce groupe. */
  notFound?: boolean;
  onPartySize: (partySize: number) => void;
  onChoose: (table: WalkInChoice) => void;
  /** Doit rejeter avec un `Error` dont le message est affiché tel quel. */
  onPlace: (tableId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // À part : quand la table est prise, seul l'échec de « Vérifier » reste à dire.
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  // Au clavier, le focus entre dans le panneau, puis revient d'où il venait à la fermeture.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const opener = document.activeElement;
    panel?.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      // `body` : le bouton « Installer », désactivé pendant l'envoi, a perdu le focus.
      if ((active === document.body || panel?.contains(active)) && opener instanceof HTMLElement) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
  const chosen = choices.find((choice) => choice.id === chosenId);
  const others = choices.filter((choice) => choice.id !== chosen?.id).slice(0, 4);
  const people = `${partySize} personne${partySize > 1 ? 's' : ''}`;
  const group = guest ? `${guest} (${people})` : people;

  const run = async (request: () => Promise<void>, fail = setError) => {
    setSubmitting(true);
    setError(null);
    setVerifyError(null);
    try {
      await request();
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Impossible de placer ce client.');
    } finally {
      setSubmitting(false);
    }
  };

  const title = chosen
    ? `${chosen.name} · ${chosen.capacity} places`
    : lostName
      ? onVerify
        ? `${lostName} : installation à vérifier.`
        : `${lostName} n’est plus disponible.`
      : `Aucune table libre pour ${people}.`;
  const detail = chosen
    ? notFound
      ? 'Aucune installation enregistrée pour ce groupe. Vous pouvez l’installer.'
      : `Un repas de ${meal} tient · ${chosen.nextAt ? `réservée à ${chosen.nextAt}` : 'rien d’autre prévu aujourd’hui'}`
    : verifyError
      ? verifyError
      : lostName && onVerify
        ? 'Le serveur n’a pas répondu et la table n’est plus libre. Vérifiez si c’est votre groupe avant d’en choisir une autre.'
        : notFound
          ? `Votre groupe n’y est pas enregistré. ${choices.length ? 'Choisissez une autre table.' : 'Aucune autre table n’est libre.'}`
          : choices.length
            ? `Choisissez une autre table pour ${group}.`
            : lostName
              ? `Aucune autre table libre pour ${group}.`
              : 'Libérez une table ou proposez la liste d’attente.';

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label={`Placer ${people} sans réservation`}
      className="relative z-30 m-2 flex sm:ml-36 shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-background p-3 shadow-lg outline-none"
    >
      <p
        className="min-w-0 flex-1 basis-28 text-sm max-sm:basis-[calc(100%-3.5rem)] font-medium text-foreground"
        role={lostName ? 'alert' : 'status'}
      >
        {title}
        <span className="block text-xs font-normal text-muted-foreground">{detail}</span>
      </p>
      {chosen && (verifyError || error || onVerify) ? (
        <p role="alert" className="order-first w-full text-sm text-destructive">
          {verifyError ?? error ?? NO_ANSWER_MESSAGE}
        </p>
      ) : null}
      <PartySizeStepper
        className="max-sm:order-3"
        value={partySize}
        max={MAX_PARTY_SIZE}
        disabled={submitting}
        onChange={(size) => {
          setError(null);
          setVerifyError(null);
          onPartySize(size);
        }}
      >
        <span className="min-w-5 text-center text-base font-semibold tabular-nums">
          {partySize}
          <span className="sr-only"> personnes</span>
        </span>
      </PartySizeStepper>
      {others.length ? (
        <div
          role="group"
          aria-label="Autres tables possibles"
          className="flex min-w-0 gap-1.5 max-sm:order-2 max-sm:w-full"
        >
          {others.map((choice) => (
            <Button
              key={choice.id}
              type="button"
              variant="outline"
              className="h-11 min-w-11 flex-1 px-2 transition-all duration-200"
              disabled={submitting}
              onClick={() => {
                setError(null);
                setVerifyError(null);
                onChoose(choice);
              }}
            >
              {choice.name}
            </Button>
          ))}
        </div>
      ) : null}
      {chosen ? (
        <Button
          type="button"
          className="h-11 transition-all duration-200 max-sm:order-4 max-sm:flex-1"
          disabled={submitting}
          aria-label={`Installer ${people} à ${chosen.name}`}
          onClick={() => void run(() => onPlace(chosen.id))}
        >
          {submitting ? (
            <Loader2 size={15} aria-hidden="true" className="mr-1.5 animate-spin" />
          ) : null}
          <span>
            Installer <span className="max-sm:hidden">{people} </span>à {chosen.name}
          </span>
        </Button>
      ) : null}
      {onVerify ? (
        <Button
          type="button"
          variant={chosen ? 'outline' : 'default'}
          className="h-11 transition-all duration-200 max-sm:order-4 max-sm:flex-1"
          disabled={submitting}
          onClick={() => void run(onVerify, setVerifyError)}
        >
          {submitting ? (
            <Loader2 size={15} aria-hidden="true" className="mr-1.5 animate-spin" />
          ) : null}
          Vérifier
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        className="size-11 shrink-0 p-0 transition-all duration-200 max-sm:order-1"
        aria-label="Fermer la suggestion"
        onClick={onClose}
      >
        <X size={16} aria-hidden="true" />
      </Button>
    </section>
  );
}
