'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';

/** La carte publiée a bougé depuis l'ouverture : le gérant tranche, rien n'est repris sans lui. */
export function CardChange({
  mine,
  card,
  onTake,
  onKeep,
}: {
  /** Ce que dit l'annonce ; absent quand le gérant a réécrit l'offre à sa façon. */
  mine?: string[];
  /** Ce que dit la carte maintenant ; absent quand le plat n'y est plus reconnu. */
  card?: string[];
  onTake: () => void;
  onKeep: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const side = (title: string, lines: string[]) => (
    <div className="min-w-0 space-y-1 rounded-xl border border-border p-3 text-sm [overflow-wrap:anywhere]">
      <p className="text-muted-foreground">{title}</p>
      {lines.map((line, i) => (
        <p key={i} className="font-medium">
          {line}
        </p>
      ))}
    </div>
  );
  return (
    <div
      ref={box}
      role="alert"
      tabIndex={-1}
      // La barre du bas, sur téléphone, ne doit pas couvrir les deux réponses.
      className="scroll-mb-28 space-y-3 rounded-2xl border border-border bg-card p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <p className="font-semibold">
        {card
          ? 'Votre carte publiée a changé. Rien n’est enregistré pour l’instant.'
          : 'Ce plat n’est plus sur votre carte publiée sous ce nom. Rien n’est enregistré pour l’instant.'}
      </p>
      {card && (
        <div className="grid gap-2 sm:grid-cols-2">
          {mine && side('Votre annonce', mine)}
          {side('Votre carte maintenant', card)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {card && mine && (
          <Button type="button" className="h-11" onClick={onTake}>
            Reprendre la carte
          </Button>
        )}
        <Button type="button" variant="outline" className="h-11" onClick={onKeep}>
          Garder mon annonce
        </Button>
      </div>
    </div>
  );
}
