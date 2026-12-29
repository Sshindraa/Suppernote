'use client';

import { useState } from 'react';
import {
  activeDecisions,
  nextDirection,
  type HouseProfile,
  type HouseSnapshot,
  type Preferences,
} from '@suppernote/shared';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/api';

/** Ce que le serveur sait de la maison, avec la provenance de chaque information. */
export type House = {
  profile: HouseProfile;
  knowledge: Array<{ label: string; value: string; from: string; confidence: string }>;
  fingerprint: string;
};

/** Les retouches, dites comme un restaurateur les dirait. */
const RETOUCHES: Array<{ key: Exclude<keyof Preferences, 'direction'>; say: string }> = [
  { key: 'lighter', say: 'C’est trop chargé' },
  { key: 'plainer', say: 'C’est trop sophistiqué pour nous' },
  { key: 'reserved', say: 'Nous ne parlons pas comme ça' },
  { key: 'noPhoto', say: 'Sans photo' },
];

const RETAINED: Record<keyof Preferences, string> = {
  lighter: 'Moins chargé',
  plainer: 'Plus simple',
  reserved: 'Un ton plus retenu',
  noPhoto: 'Sans photo',
  direction: 'Une autre mise en page',
};

export function HouseAnswers({
  house,
  snapshot,
  taste,
  onTaste,
  onHouse,
  onStale,
  readOnly,
}: {
  house: House;
  snapshot: HouseSnapshot;
  /** « Pour cette annonce » seulement. */
  taste: Preferences;
  onTaste: (taste: Preferences) => void;
  onHouse: (house: House) => void;
  /** La proposition a changé ailleurs : à relire. */
  onStale: () => void;
  readOnly: boolean;
}) {
  const { post, del } = useApi();
  const [open, setOpen] = useState<'presque' | 'non'>();
  const [busy, setBusy] = useState(false);
  const approved = !!house.profile.identityApprovedAt;
  // Ce qui distingue cette annonce de ce qui est déjà retenu.
  const retained = Object.assign({}, ...activeDecisions(house.profile).map((d) => d.change));
  const pending = (key: keyof Preferences) => !!taste[key] && taste[key] !== retained[key];
  const changed = (Object.keys(taste) as Array<keyof Preferences>).some(pending);

  async function write(call: () => Promise<{ data: House }>, done: string, next: Preferences) {
    setBusy(true);
    try {
      const { data } = await call();
      onHouse(data);
      onTaste(next);
      setOpen(undefined);
      toast.success(done);
    } catch (error) {
      if ((error as { code?: string }).code === 'HOUSE_CHANGED') onStale();
      toast.error('Ce choix n’a pas pu être retenu.');
    } finally {
      setBusy(false);
    }
  }

  const remember = (key: keyof Preferences) => {
    const { [key]: value, ...rest } = taste;
    return write(
      () => post<{ data: House }>('marketing/house/preferences', { change: { [key]: value } }),
      'Retenu pour vos prochaines annonces.',
      rest,
    );
  };

  const another = () => {
    setOpen('non');
    onTaste({ ...taste, direction: nextDirection(house.profile, snapshot.source.direction) });
  };

  return (
    <div className="mt-3 space-y-3">
      {!readOnly && (
        <div role="group" aria-label="Cette présentation vous ressemble-t-elle ?">
          <p className="text-sm font-medium">
            {approved && !changed
              ? 'C’est la présentation de votre maison.'
              : 'Cette présentation vous ressemble ?'}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(!approved || changed) && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={busy}
                onClick={() =>
                  void write(
                    () =>
                      post<{ data: House }>('marketing/house/approval', {
                        fingerprint: house.fingerprint,
                        once: taste,
                      }),
                    'Retenu pour vos prochaines annonces.',
                    {},
                  )
                }
              >
                C’est nous
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              aria-expanded={open === 'presque'}
              onClick={() => setOpen(open === 'presque' ? undefined : 'presque')}
            >
              Presque
            </Button>
            <Button type="button" variant="outline" className="min-h-11" onClick={another}>
              Ça ne nous ressemble pas
            </Button>
          </div>
        </div>
      )}
      {open === 'presque' && (
        <ul className="space-y-2">
          {RETOUCHES.map(({ key, say }) => (
            <li key={key} className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={taste[key] ? 'secondary' : 'ghost'}
                className="min-h-11"
                aria-pressed={!!taste[key]}
                onClick={() => {
                  const { [key]: on, ...rest } = taste;
                  onTaste(on ? rest : { ...taste, [key]: true });
                }}
              >
                {say}
              </Button>
              {pending(key) && (
                <Button
                  type="button"
                  variant="link"
                  className="min-h-11 px-0"
                  disabled={busy}
                  onClick={() => void remember(key)}
                >
                  Retenir pour les prochaines
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {pending('direction') && (
        <p role="status" className="text-sm text-muted-foreground">
          Une autre mise en page, pour cette annonce.{' '}
          <Button
            type="button"
            variant="link"
            className="h-auto min-h-11 px-0"
            disabled={busy}
            onClick={() => void remember('direction')}
          >
            La garder pour les prochaines
          </Button>
        </p>
      )}
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-3 font-medium">
          Ce que Suppernote sait de votre maison
        </summary>
        <dl className="space-y-2">
          {house.knowledge.map((item) => (
            <div key={item.label}>
              <dt className="font-medium">{item.label}</dt>
              <dd className="[overflow-wrap:anywhere]">
                {item.value}
                <span className="text-muted-foreground">
                  {' '}
                  · {item.from}, {item.confidence}
                </span>
              </dd>
            </div>
          ))}
        </dl>
        {activeDecisions(house.profile).map((decision) => (
          <p key={decision.id} className="flex items-center justify-between gap-2">
            <span>
              Retenu :{' '}
              {Object.keys(decision.change)
                .map((key) => RETAINED[key as keyof Preferences])
                .join(', ')}
            </span>
            {!readOnly && (
              <Button
                type="button"
                variant="link"
                className="min-h-11 px-0"
                disabled={busy}
                onClick={() =>
                  void write(
                    () => del<{ data: House }>(`marketing/house/preferences/${decision.id}`),
                    'Oublié.',
                    taste,
                  )
                }
              >
                Oublier
              </Button>
            )}
          </p>
        ))}
        {approved && !readOnly && (
          <Button
            type="button"
            variant="link"
            className="min-h-11 px-0"
            disabled={busy}
            onClick={() =>
              void write(
                () => del<{ data: House }>('marketing/house/approval'),
                'La proposition suit de nouveau votre page.',
                taste,
              )
            }
          >
            Revenir à la proposition automatique
          </Button>
        )}
      </details>
    </div>
  );
}
