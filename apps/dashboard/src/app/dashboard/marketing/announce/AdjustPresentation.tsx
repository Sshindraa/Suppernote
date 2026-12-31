'use client';

import { useEffect, useState } from 'react';
import {
  activeDecisions,
  preferencesFor,
  suggestCorrections,
  type Announcement,
  type Draft,
  type HouseProfile,
  type Preferences,
} from '@suppernote/shared';
import { SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useApi } from '@/lib/api';
import { page } from '../atelier/Creation';

/** Ce que le serveur sait de la maison, avec la provenance de chaque information. */
export type House = {
  profile: HouseProfile;
  knowledge: Array<{ label: string; value: string; from: string; confidence: string }>;
  fingerprint: string;
};

const RETAINED: Record<keyof Preferences, string> = {
  lighter: 'Moins chargé',
  plainer: 'Écriture plus simple',
  reserved: 'Ton plus sobre',
  noPhoto: 'Sans photo',
  direction: 'Une autre mise en page',
};

/** L'e-mail réduit à la largeur disponible, comme dans une messagerie : on en voit davantage. */
function Mail({ html, paper }: { html: string; paper?: string }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 600, height: 600 });
  useEffect(() => {
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth && box.clientHeight)
        setSize({ width: box.clientWidth, height: box.clientHeight });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  const scale = Math.min(1, size.width / 600);
  return (
    <div
      ref={setBox}
      className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-border lg:col-start-2 lg:row-span-2 lg:row-start-1"
      style={{ background: paper }}
    >
      <iframe
        key={html}
        title="E-mail avec vos ajustements"
        sandbox=""
        srcDoc={page(html, true)}
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width: size.width / scale,
          height: size.height / scale,
          transform: `scale(${scale})`,
        }}
      />
    </div>
  );
}

/**
 * « Ajuster la présentation » : rien n'est demandé à qui veut seulement envoyer. Chaque retouche
 * proposée change l'e-mail affiché ; rien n'est retenu sans un geste explicite.
 */
export function AdjustPresentation({
  house,
  input,
  render,
  html,
  paper,
  onTaste,
  onHouse,
  onStale,
}: {
  house: House;
  /** L'annonce telle que composée à l'écran, choix « pour cette annonce » compris. */
  input: Announcement;
  /** Ce que le restaurateur verrait pour un autre brouillon. */
  render: (draft: Extract<Draft, { ok: true }>) => string;
  /** L'e-mail affiché sur la page. */
  html: string;
  paper?: string;
  onTaste: (taste: Preferences) => void;
  onHouse: (house: House) => void;
  /** La proposition a changé ailleurs : à relire. */
  onStale: () => void;
}) {
  const { post, del } = useApi();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const taste = input.once ?? {};
  const approved = !!house.profile.identityApprovedAt;
  const retained = preferencesFor(house.profile);
  const corrections = open ? suggestCorrections(house.profile, input, render) : [];
  // Ce qui distingue cette annonce de ce qui est déjà retenu.
  const pending = Object.fromEntries(
    Object.entries(taste).filter(([key, value]) => retained[key as keyof Preferences] !== value),
  ) as Preferences;
  const changed = Object.keys(pending).length > 0;

  async function write(call: () => Promise<{ data: House }>, done: string, next: Preferences) {
    setBusy(true);
    try {
      const { data } = await call();
      onHouse(data);
      onTaste(next);
      toast.success(done);
    } catch (error) {
      if ((error as { code?: string }).code === 'HOUSE_CHANGED') onStale();
      toast.error('Ce choix n’a pas pu être retenu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="link"
        className="-my-1.5 h-11 justify-start gap-2 px-0 text-sm"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal aria-hidden className="h-4 w-4" />
        Ajuster la présentation
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          // Sur téléphone, un panneau qui monte du bas : les choix restent sous le pouce.
          className="bottom-0 top-auto flex h-[92svh] max-h-[92svh] max-w-full translate-y-0 flex-col gap-3 overflow-hidden rounded-t-2xl p-4 lg:bottom-auto lg:top-[50%] lg:grid lg:h-[85vh] lg:max-w-5xl lg:translate-y-[-50%] lg:grid-cols-[20rem_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-5"
          // Sinon le focus entre dans l'iframe, qui garde Échap pour elle.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader className="text-left lg:col-start-1">
            <DialogTitle>Ajuster la présentation</DialogTitle>
            <DialogDescription>Pour cette annonce. Vos mots ne changent pas.</DialogDescription>
          </DialogHeader>
          <Mail html={html} paper={paper} />
          <div className="max-h-[45%] shrink-0 space-y-3 overflow-y-auto lg:col-start-1 lg:max-h-none lg:min-h-0">
            <div role="group" aria-label="Retouches" className="flex flex-wrap gap-2">
              {corrections.map((correction) => (
                <Button
                  key={correction.key}
                  type="button"
                  variant={correction.on ? 'default' : 'outline'}
                  className="min-h-11"
                  aria-pressed={correction.key === 'direction' ? undefined : correction.on}
                  onClick={() => onTaste(correction.once)}
                >
                  {correction.say}
                </Button>
              ))}
            </div>
            {Object.keys(taste).length > 0 && (
              <div className="flex flex-wrap gap-x-4">
                {changed && (
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-11 px-0"
                    disabled={busy}
                    onClick={() =>
                      void write(
                        () =>
                          post<{ data: House }>('marketing/house/preferences', { change: pending }),
                        'Retenu pour vos prochaines annonces.',
                        {},
                      )
                    }
                  >
                    Retenir pour les prochaines
                  </Button>
                )}
                <Button
                  type="button"
                  variant="link"
                  className="min-h-11 px-0 text-muted-foreground"
                  onClick={() => onTaste({})}
                >
                  Annuler mes retouches
                </Button>
              </div>
            )}
            {/* Un seul geste durable à la fois : les retouches d'abord. */}
            {!approved && !changed && (
              <Button
                type="button"
                variant="link"
                className="min-h-11 px-0"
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
                Garder cette présentation pour ma maison
              </Button>
            )}
            {activeDecisions(house.profile).map((decision) => (
              <p key={decision.id} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  Retenu :{' '}
                  {Object.entries(decision.change)
                    .map(
                      ([key, value]) =>
                        `${RETAINED[key as keyof Preferences]}${value === false ? ' (retiré)' : ''}`,
                    )
                    .join(', ')}
                </span>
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
              </p>
            ))}
            <details className="text-sm">
              <summary className="min-h-11 cursor-pointer py-3 text-muted-foreground">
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
              {approved && (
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
        </DialogContent>
      </Dialog>
    </>
  );
}
