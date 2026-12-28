'use client';

import { useState } from 'react';
import { Camera, ImagePlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { readShot, type Shot } from './announce';

const PICKER =
  'relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-medium transition-all duration-200 focus-within:ring-2 focus-within:ring-ring';

/** La photo de l'annonce : prise sur le moment ou choisie, réduite et corrigée dans le navigateur. */
export function DishPhoto({
  photo,
  shot,
  original,
  reading,
  onReading,
  onShot,
  onOriginal,
  onRemove,
  offer,
}: {
  /** La version montrée : c'est elle, telle quelle, qui part avec l'e-mail. */
  photo?: string;
  /** La photo choisie pour ce plat, avec sa version corrigée. */
  shot?: Shot;
  original: boolean;
  reading: boolean;
  onReading: (reading: boolean) => void;
  onShot: (shot: Shot) => void;
  onOriginal: (original: boolean) => void;
  onRemove: () => void;
  /** Une photo connue mais pas encore choisie pour ce plat : elle ne s'y attache que sur un geste. */
  offer?: { text: string; label: string; onUse: () => Promise<void> | void };
}) {
  const [bad, setBad] = useState(false);

  async function read(task: () => Promise<void> | void) {
    setBad(false);
    onReading(true);
    try {
      await task();
    } catch {
      setBad(true);
    } finally {
      onReading(false);
    }
  }

  async function pick(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    await read(async () => onShot(await readShot(url)));
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">Photo du plat</h2>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- image locale en data URL
        <img
          src={photo}
          alt="Photo de l’annonce"
          className="max-h-72 w-full rounded-xl border border-border bg-muted/60 object-contain"
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Une photo de l’assiette, près de la fenêtre. Sans photo, l’annonce part en texte.
        </p>
      )}

      {shot?.corrected && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm">
            {original ? 'Photo d’origine.' : 'Lumière ajustée. Le plat n’est pas retouché.'}
          </p>
          <Button type="button" variant="ghost" onClick={() => onOriginal(!original)}>
            {original ? 'Ajuster la lumière' : 'Voir l’originale'}
          </Button>
        </div>
      )}
      {shot?.advice && (
        <p role="status" className="text-sm font-medium">
          {shot.advice}
        </p>
      )}

      {offer && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
          <p className="min-w-0 flex-1 basis-56 text-sm [overflow-wrap:anywhere]">{offer.text}</p>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={reading}
            onClick={() => void read(offer.onUse)}
          >
            {offer.label}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {/* Sur ordinateur, l'appareil photo n'ouvrirait qu'un second choix de fichier. */}
        <label
          className={cn(
            PICKER,
            'border-primary bg-primary text-primary-foreground [@media(pointer:fine)]:hidden',
          )}
        >
          {reading ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
          {shot ? 'Reprendre' : 'Prendre en photo'}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            disabled={reading}
            onChange={(event) => void pick(event.target)}
          />
        </label>
        <label className={cn(PICKER, 'border-border hover:bg-muted')}>
          <ImagePlus className="size-4" />
          Choisir une photo
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={reading}
            onChange={(event) => void pick(event.target)}
          />
        </label>
        {photo && (
          <Button type="button" variant="ghost" disabled={reading} onClick={onRemove}>
            Retirer
          </Button>
        )}
      </div>
      {reading && (
        <p role="status" className="text-sm text-muted-foreground">
          Lecture de la photo…
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Choisissez une photo que vous avez le droit d’envoyer par e-mail.
      </p>
      {bad && (
        <p role="alert" className="text-sm text-destructive">
          Cette image ne peut pas être utilisée. Essayez une autre photo.
        </p>
      )}
    </div>
  );
}
