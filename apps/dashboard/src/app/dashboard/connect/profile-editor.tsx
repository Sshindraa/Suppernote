'use client';

import { useState, type FormEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { ApiError } from '@/lib/api-error';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { IMAGE_RESIZE_MAX_DIMENSION } from '@/constants/ui';
import {
  CUISINES_PRESETS,
  DIETARY_PRESETS,
  FEATURES_PRESETS,
  resizeImage,
} from '@/features/onboarding/ui';
import { useRestaurantProfile } from '@/features/onboarding/use-restaurant-profile';

const titles: Record<string, string> = {
  slug: 'Choisir une adresse web',
  description: 'Description',
  coverImageUrl: 'Photo de couverture',
  images: 'Ajouter une photo à la galerie',
  cuisineType: 'Type de cuisine',
  priceRange: 'Gamme de prix',
  ambianceDietary: 'Ambiance et options',
  capacity: 'Taille maximale des groupes',
};

type Props = {
  field: string;
  id: string;
  published: boolean;
  onClose: () => void;
  onSaved: () => void;
};

export function ProfileEditor({ field, id, published, onClose, onSaved }: Props) {
  const { patch, post } = useApi();
  const { profile, setProfile, failed, retry } = useRestaurantProfile();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState('');
  const [other, setOther] = useState('');
  const imageField = field === 'images' || field === 'coverImageUrl';

  async function selectPhoto(file?: File) {
    if (!file) return;
    setPhoto('');
    setError('');
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 10 * 1024 * 1024
    ) {
      setError('Choisissez une image JPG, PNG ou WebP de moins de 10 Mo.');
      return;
    }
    setBusy(true);
    try {
      setPhoto(await resizeImage(file, IMAGE_RESIZE_MAX_DIMENSION, IMAGE_RESIZE_MAX_DIMENSION));
    } catch {
      setError('Cette photo ne peut pas être ouverte. Essayez une autre image.');
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || busy) return;
    const form = new FormData(event.currentTarget);
    const value = String(form.get('value') ?? '').trim();
    let changes;
    switch (field) {
      case 'description':
        if (value.length < 20)
          return setError('Rédigez au moins 20 caractères pour présenter votre table.');
        changes = { description: value };
        break;
      case 'slug':
        if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value))
          return setError(
            'Utilisez 3 à 63 lettres minuscules ou chiffres, avec des tirets entre les mots.',
          );
        if (/^[a-z0-9]{8}$/.test(value))
          return setError(
            'Les codes de huit caractères sont réservés aux SMS. Ajoutez un tiret ou le nom de votre ville.',
          );
        changes = { slug: value };
        break;
      case 'capacity':
        changes = { maxPartySize: Number(value) };
        break;
      case 'priceRange':
        changes = { priceRange: profile.priceRange };
        break;
      case 'cuisineType': {
        const cuisineType = [
          ...new Set([...(profile.cuisineType ?? []), other.trim()].filter(Boolean)),
        ];
        if (!cuisineType.length) return setError('Indiquez au moins une spécialité.');
        changes = { cuisineType };
        break;
      }
      case 'ambianceDietary':
        if (!profile.ambiance?.length && !profile.dietary?.length)
          return setError('Sélectionnez au moins une option.');
        changes = { ambiance: profile.ambiance ?? [], dietary: profile.dietary ?? [] };
        break;
    }
    setError('');
    setBusy(true);
    try {
      if (imageField)
        await post(`restaurants/${id}/images`, { url: photo, isCover: field === 'coverImageUrl' });
      else if (changes) await patch(`restaurants/${id}/connect`, changes);
      toast.success('Fiche mise à jour.');
      onSaved();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? field === 'slug' && err.status === 409
            ? 'Cette adresse est déjà utilisée. Choisissez-en une autre.'
            : err.message
          : 'Impossible d’enregistrer la modification.',
      );
    } finally {
      setBusy(false);
    }
  }

  function choices(key: 'cuisineType' | 'ambiance' | 'dietary', label: string, presets: string[]) {
    if (!profile) return null;
    const selected = profile[key] ?? [];
    const values = [...new Set([...presets, ...selected])].filter(
      (item) => key !== 'ambiance' || !['terrasse', 'privatisation'].includes(item),
    );
    return (
      <fieldset>
        <legend className="mb-3 text-sm font-medium">{label}</legend>
        <div className="flex flex-wrap gap-2">
          {values.map((item) => {
            const active = selected.includes(item);
            return (
              <Button
                key={item}
                type="button"
                className="rounded-full"
                size="sm"
                variant={active ? 'default' : 'outline'}
                aria-pressed={active}
                onClick={() =>
                  setProfile({
                    ...profile,
                    [key]: active ? selected.filter((v) => v !== item) : [...selected, item],
                  })
                }
              >
                {active && <Check />}
                {item}
              </Button>
            );
          })}
        </div>
      </fieldset>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{titles[field]}</DialogTitle>
          <DialogDescription>
            {published
              ? 'La modification sera visible sur votre page après enregistrement.'
              : 'Votre page restera hors ligne après enregistrement.'}
          </DialogDescription>
        </DialogHeader>
        {failed ? (
          <DataFetchError message="Impossible de charger votre fiche." onRetry={retry} />
        ) : !profile ? (
          <Skeleton className="h-36" />
        ) : (
          <form className="space-y-5" onSubmit={save}>
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              {field === 'description' && (
                <label className="block text-sm">
                  Présentez votre restaurant en 20 à 200 caractères.
                  <textarea
                    name="value"
                    className="mt-2 block w-full resize-none rounded-xl border bg-background p-3 text-base transition-all duration-200 focus-visible:outline-ring"
                    rows={5}
                    value={profile.description ?? ''}
                    onChange={(event) =>
                      setProfile({ ...profile, description: event.target.value })
                    }
                    maxLength={200}
                    placeholder="Notre cuisine, nos produits, l’ambiance en salle…"
                  />
                  <span className="mt-1 block text-right text-xs tabular-nums text-muted-foreground">
                    {profile.description?.length ?? 0} / 200
                  </span>
                </label>
              )}
              {field === 'slug' && (
                <label className="block text-sm">
                  Lien permanent de votre page
                  <div className="mt-2 flex items-center rounded-xl border bg-muted pl-3">
                    /r/
                    <Input name="value" required maxLength={63} placeholder="mon-restaurant" />
                  </div>
                </label>
              )}
              {field === 'capacity' && (
                <label className="block text-sm">
                  Nombre maximal de personnes par réservation en ligne
                  <Input
                    className="mt-2"
                    name="value"
                    type="number"
                    min={1}
                    max={100}
                    required
                    defaultValue={profile.exposureSettings?.maxPartySize}
                  />
                </label>
              )}
              {field === 'priceRange' && (
                <div className="grid grid-cols-4 gap-2">
                  {[1, 2, 3, 4].map((n) => (
                    <Button
                      type="button"
                      key={n}
                      aria-pressed={profile.priceRange === n}
                      variant={profile.priceRange === n ? 'default' : 'outline'}
                      className="px-1"
                      onClick={() => setProfile({ ...profile, priceRange: n })}
                    >
                      {'€'.repeat(n)}
                    </Button>
                  ))}
                </div>
              )}
              {field === 'cuisineType' && (
                <>
                  {choices('cuisineType', 'Spécialités proposées', CUISINES_PRESETS)}
                  <Input
                    placeholder="Autre spécialité"
                    aria-label="Autre spécialité"
                    value={other}
                    onChange={(event) => setOther(event.target.value)}
                  />
                </>
              )}
              {field === 'ambianceDietary' && (
                <>
                  {choices('ambiance', 'Ambiance et occasions', FEATURES_PRESETS)}
                  {choices('dietary', 'Régimes alimentaires', DIETARY_PRESETS)}
                </>
              )}
              {imageField && (
                <>
                  <Input
                    type="file"
                    aria-label={titles[field]}
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(event) => selectPhoto(event.target.files?.[0])}
                  />
                  <p className="text-xs text-muted-foreground">JPG, PNG ou WebP, jusqu’à 10 Mo.</p>
                  {(photo || (field === 'coverImageUrl' && profile.coverImageUrl)) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photo || profile.coverImageUrl || undefined}
                      alt="Aperçu de la photo"
                      className="max-h-52 w-full rounded-xl object-contain"
                    />
                  )}
                </>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={
                  busy || (imageField && !photo) || (field === 'priceRange' && !profile.priceRange)
                }
              >
                {busy && <Loader2 className="animate-spin" />}Enregistrer
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
