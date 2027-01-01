'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';

type State = 'none' | 'checking' | 'granted' | 'missing';
type Answer = { data?: { granted?: boolean; grantedAt?: string } };

/** Ce que le serveur sait du droit d'utiliser cette photo, et de quoi le confirmer ou le retirer. */
export function usePhotoRight(photo: string | undefined, source?: string) {
  const { post } = useApi();
  const [read, setRead] = useState<{ photo: string; granted: boolean; grantedAt?: string }>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!photo) return;
    let current = true;
    setFailed(false);
    post<Answer>('marketing/photo-rights/status', { photo, ...(source && { source }) })
      .then(({ data }) => {
        if (current)
          setRead({ photo, granted: data?.granted === true, grantedAt: data?.grantedAt });
      })
      // Sans réponse, la photo n'est pas tenue pour autorisée.
      .catch(() => current && setRead({ photo, granted: false }));
    return () => {
      current = false;
    };
  }, [post, photo, source]);

  async function change(path: string) {
    if (!photo) return;
    const body = { photo, ...(source && { source }) };
    setPending(true);
    setFailed(false);
    try {
      const { data } = await post<Answer>(path, body);
      setRead({ photo, granted: data?.granted === true, grantedAt: data?.grantedAt });
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const state: State = !photo
    ? 'none'
    : read?.photo !== photo
      ? 'checking'
      : read.granted
        ? 'granted'
        : 'missing';

  return {
    state,
    grantedAt: read?.grantedAt,
    pending,
    failed,
    // Sans fichier d'origine, un retrait ne retrouverait pas les autres versions : rien à confirmer.
    confirmable: !!source,
    confirm: () => change('marketing/photo-rights'),
    revoke: () => change('marketing/photo-rights/revoke'),
  };
}

/** La case à cocher, une seule fois par photo et par établissement. */
export function PhotoRightsBox({
  photo,
  checked,
  disabled,
  onCheck,
  note = 'Sans cela, l’annonce part sans photo.',
}: {
  photo?: string;
  checked: boolean;
  disabled?: boolean;
  onCheck: (checked: boolean) => void;
  note?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-3 text-sm transition-all duration-200 has-[:checked]:border-primary">
      <input
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onCheck(event.target.checked)}
      />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          J’ai le droit d’utiliser cette photo dans les annonces envoyées à mes clients.
        </span>
        <span className="block text-muted-foreground">{note}</span>
      </span>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- image locale en data URL
        <img src={photo} alt="" className="size-14 shrink-0 rounded-lg object-cover" />
      )}
    </label>
  );
}
