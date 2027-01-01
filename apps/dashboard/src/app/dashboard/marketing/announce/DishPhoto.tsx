'use client';

import { useState } from 'react';
import { Camera, ImagePlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { readShot, type Shot } from './announce';
import type { usePhotoRight } from './PhotoRights';

const PICKER =
  'relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-medium transition-all duration-200 focus-within:ring-2 focus-within:ring-ring';

/** La photo de l'annonce : prise sur le moment ou choisie, réduite et corrigée dans le navigateur. */
export function DishPhoto({
  photo,
  shot,
  original,
  reading,
  right,
  locked,
  onReading,
  onShot,
  onOriginal,
  onRemove,
}: {
  /** La version montrée : c'est elle, telle quelle, qui part avec l'e-mail. */
  photo?: string;
  /** La photo du gérant ; absente tant que l'annonce reprend celle de la carte. */
  shot?: Shot;
  original: boolean;
  reading: boolean;
  right: ReturnType<typeof usePhotoRight>;
  locked: boolean;
  onReading: (reading: boolean) => void;
  onShot: (shot: Shot) => void;
  onOriginal: (original: boolean) => void;
  onRemove: () => void;
}) {
  const [bad, setBad] = useState(false);

  async function pick(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setBad(false);
    onReading(true);
    const url = URL.createObjectURL(file);
    try {
      onShot(await readShot(url));
    } catch {
      setBad(true);
    } finally {
      URL.revokeObjectURL(url);
      onReading(false);
    }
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
      {photo && !shot && (
        <p className="text-sm text-muted-foreground">Photo reprise de votre carte.</p>
      )}
      {right.state === 'granted' && (
        <p className="text-sm text-muted-foreground">
          Droits confirmés
          {right.grantedAt && ` le ${new Date(right.grantedAt).toLocaleDateString('fr-FR')}`}.{' '}
          {!locked && (
            <Button
              type="button"
              variant="link"
              className="h-auto min-h-11 px-0"
              disabled={right.pending}
              onClick={() => void right.revoke()}
            >
              Retirer l’autorisation
            </Button>
          )}
        </p>
      )}
      {right.state === 'granted' && right.failed && (
        <p role="alert" className="text-sm text-destructive">
          L’autorisation n’a pas été retirée. Réessayez.
        </p>
      )}
      {bad && (
        <p role="alert" className="text-sm text-destructive">
          Cette image ne peut pas être utilisée. Essayez une autre photo.
        </p>
      )}
    </div>
  );
}
