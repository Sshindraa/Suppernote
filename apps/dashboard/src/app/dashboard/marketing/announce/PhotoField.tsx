'use client';

import { useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toEmailImage } from './announce';

/** Choix de la photo d'un e-mail : réduite dans le navigateur ; `''` la retire. */
export function PhotoField({
  photo,
  onChange,
}: {
  photo?: string;
  onChange: (photo: string) => void;
}) {
  const [bad, setBad] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBad(false);
    const url = URL.createObjectURL(file);
    try {
      onChange(await toEmailImage(url));
    } catch {
      setBad(true);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium transition-all duration-200 hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
          <ImagePlus className="size-4" />
          {photo ? 'Changer la photo' : 'Ajouter une photo'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={(event) => {
              void pick(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
        {photo && (
          <Button type="button" variant="ghost" onClick={() => onChange('')}>
            Retirer
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Choisissez une photo que vous avez le droit d’utiliser : la confirmation vous sera demandée
        à l’envoi.
      </p>
      {bad && (
        <p role="alert" className="text-sm text-destructive">
          Cette image ne peut pas être utilisée. Essayez une autre photo.
        </p>
      )}
    </>
  );
}
