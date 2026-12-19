'use client';

import { useEffect, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { buildWidgetPreviewUrl } from '@/lib/widget-preview-url';
import { colorStyle, type WidgetColors } from '@/lib/widget-colors';
import { cn } from '@/lib/utils';
import type { InstallChoice } from './website-check';

type Props = { slug: string; name: string; choice: InstallChoice; colors: WidgetColors };

function PreviewFrame({ slug, name, choice, colors }: Props) {
  const [open, setOpen] = useState(false);
  // Un glissement dans le sélecteur natif produit de nombreux changements de couleur.
  const url = buildWidgetPreviewUrl(slug, colors.primary, colors.accent);
  const [src, setSrc] = useState(url);
  useEffect(() => {
    if (url === src) return;
    const timer = setTimeout(() => setSrc(url), 220);
    return () => clearTimeout(timer);
  }, [url, src]);
  if (choice === 'buttons' && !open) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 bg-card p-6 text-center">
        <p className="break-words font-serif text-3xl">{name}</p>
        <Button
          size="lg"
          style={colorStyle(colors.accent)}
          className="rounded-full px-8"
          onClick={() => setOpen(true)}
        >
          Réserver une table
        </Button>
      </div>
    );
  }
  return (
    <div className="relative h-full">
      <iframe
        title="Aperçu du widget Suppernote"
        loading="lazy"
        src={src}
        className="block h-full w-full border-0"
      />
      {open && (
        <Button
          variant="outline"
          size="icon"
          aria-label="Fermer le formulaire"
          className="absolute right-3 top-3 rounded-full"
          onClick={() => setOpen(false)}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

export function PreviewDialog({ compact, ...props }: Props & { compact?: boolean }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className={compact ? 'lg:hidden' : undefined}>
          <Maximize2 aria-hidden />
          {compact ? 'Aperçu' : 'Agrandir'}
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="w-[96vw] max-w-6xl gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="p-4 pr-12 text-base">
          Aperçu client · Sans réservation réelle
        </DialogTitle>
        <div className="h-[calc(90dvh-4rem)]">
          <PreviewFrame {...props} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function WidgetPreview(props: Props) {
  return (
    <Card className="hidden min-w-0 overflow-hidden lg:block lg:sticky lg:top-20">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3 sm:px-6">
        <h2 className="text-lg font-semibold tracking-tight">Aperçu client</h2>
        <PreviewDialog {...props} />
      </div>
      <div className="bg-muted/60 p-3">
        <div
          className={cn(
            'mx-auto h-[clamp(350px,47dvh,570px)] max-w-[360px] overflow-hidden rounded-3xl border-[5px] border-foreground shadow-lg dark:border-border',
            props.choice === 'buttons' && 'border-border',
          )}
        >
          <PreviewFrame {...props} />
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Explorez les créneaux sans créer de réservation.
        </p>
      </div>
    </Card>
  );
}
