'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, Mail, MousePointer2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { colorStyle, type WidgetColors } from '@/lib/widget-colors';
import { StatusBadge } from '@/components/StatusBadge';
import { CLIPBOARD_RESET_DELAY_MS } from '@/constants/ui';
import { buildWidgetSnippet } from '@/lib/widget-snippet';
import { cn } from '@/lib/utils';
import {
  buildBookingUrl,
  buildEmbedScriptLine,
  buildWebmasterMailto,
  platformSteps,
  PLATFORM_LABELS,
  type InstallChoice,
  type WebsitePlatform,
} from './website-check';

type Props = {
  slug: string;
  colors: WidgetColors;
  install: boolean;
  choice: InstallChoice;
  onChoiceChange: (choice: InstallChoice) => void;
  recommended: InstallChoice;
  needsFallback: boolean;
  platform: WebsitePlatform;
};

export function CopyButton({ value, link = false }: { value: string; link?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), CLIPBOARD_RESET_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error('Impossible de copier. Sélectionnez le texte manuellement.');
    }
  }

  return (
    <Button type="button" variant={link ? 'outline' : 'default'} onClick={copy} aria-live="polite">
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {link ? (copied ? 'Lien copié' : 'Copier le lien') : copied ? 'Code copié' : 'Copier le code'}
    </Button>
  );
}

const formats = [
  { id: 'form', title: 'Formulaire intégré', detail: 'Directement dans la page' },
  { id: 'buttons', title: 'Bouton « Réserver »', detail: 'Dans une fenêtre au clic' },
] as const;

export function InstallOptions({
  slug,
  colors,
  install,
  choice,
  onChoiceChange,
  recommended,
  needsFallback,
  platform,
}: Props) {
  const buttons = choice === 'buttons';
  const code = buttons
    ? buildEmbedScriptLine(slug, colors)
    : buildWidgetSnippet(slug, colors.primary, colors.accent);
  return (
    <section
      aria-label={install ? 'Code et instructions' : 'Format du widget'}
      className="space-y-3 px-5 py-4 sm:px-6"
    >
      {!install ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2 id="format-title" className="text-lg font-semibold tracking-tight">
              {needsFallback ? 'Garder ce bouton ou afficher le formulaire ?' : 'Mode d’affichage'}
            </h2>
          </div>
          <div
            role="group"
            aria-label="Mode d’installation"
            className="grid gap-2 sm:grid-cols-2 sm:gap-3"
          >
            {formats.map(({ id, title, detail }) => {
              const selected = choice === id;
              return (
                <button
                  type="button"
                  key={id}
                  aria-pressed={selected}
                  onClick={() => onChoiceChange(id)}
                  className={cn(
                    'relative flex min-w-0 flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition-all duration-200 sm:px-4 sm:py-3',
                    selected
                      ? 'border-foreground bg-muted/50 ring-1 ring-inset ring-foreground'
                      : 'border-border hover:border-muted-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className="mb-2 hidden h-12 w-full items-center justify-center rounded-lg border border-border bg-background xl:flex"
                  >
                    {id === 'form' ? (
                      <span className="grid w-28 grid-cols-4 gap-1">
                        {[0, 1, 2, 3].map((day) => (
                          <span
                            key={day}
                            className="h-4 rounded-sm bg-muted"
                            style={day === 1 ? colorStyle(colors.primary) : undefined}
                          />
                        ))}
                        <span className="col-span-4 h-2 rounded-full bg-foreground/30" />
                      </span>
                    ) : (
                      <span
                        style={colorStyle(colors.accent)}
                        className="relative rounded-full bg-foreground px-5 py-1 text-xs font-medium text-background"
                      >
                        Réserver
                        <MousePointer2 className="absolute -bottom-2 -right-1 size-5 fill-foreground text-background" />
                      </span>
                    )}
                  </span>
                  <span className="flex w-full items-center justify-between gap-1 text-sm font-semibold sm:text-base">
                    {title}
                    <span
                      aria-hidden
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-full border',
                        selected
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-background',
                      )}
                    >
                      {selected && <Check className="size-3.5" />}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground sm:text-sm">{detail}</span>
                  {id === 'buttons' && recommended === id && (
                    <StatusBadge level="neutral">Recommandé</StatusBadge>
                  )}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div key={choice} className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">
            {buttons ? 'Relier vos boutons' : 'Intégrer le formulaire'}
          </h2>
          {buttons && (
            <div className="space-y-2">
              <label htmlFor="booking-url" className="block text-sm">
                Remplacez le lien de vos boutons « Réserver » par celui-ci.
              </label>
              <input
                id="booking-url"
                aria-label="Lien de réservation"
                readOnly
                value={buildBookingUrl(slug, colors)}
                onFocus={(event) => event.target.select()}
                className="h-10 w-full rounded-lg border border-border bg-muted/40 px-3 text-sm transition-all duration-200"
              />
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {buttons
              ? 'Ajoutez ensuite le code une seule fois pour ouvrir le formulaire sur place.'
              : 'Collez le code à l’endroit où le formulaire doit apparaître, puis publiez la page.'}
          </p>
          <div className="flex flex-wrap gap-2 [&>*]:grow">
            <CopyButton value={code} />
            <Button asChild variant="outline">
              <a href={buildWebmasterMailto(slug, choice, platform, colors)}>
                <Mail aria-hidden />
                Transmettre à mon webmaster
              </a>
            </Button>
          </div>
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-sm font-medium text-muted-foreground transition-all duration-200 hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronDown
                aria-hidden
                className="size-4 transition-all duration-200 group-open:rotate-180"
              />
              Voir le code et les étapes
              {platform !== 'unknown' && ` sur ${PLATFORM_LABELS[platform]}`}
            </summary>
            <div className="mt-2 space-y-3 rounded-xl bg-muted/50 p-4">
              <h3 className="text-sm font-semibold">Code à intégrer</h3>
              {buttons ? (
                <code className="block select-all break-all font-mono text-xs leading-relaxed">
                  {code}
                </code>
              ) : (
                <textarea
                  aria-label="Code du widget"
                  readOnly
                  rows={4}
                  value={code}
                  onFocus={(event) => event.target.select()}
                  className="block w-full resize-y break-all rounded-lg border border-border bg-background p-2 font-mono text-xs transition-all duration-200"
                />
              )}
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {platformSteps(platform, choice).map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
