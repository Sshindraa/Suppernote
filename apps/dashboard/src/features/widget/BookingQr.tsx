'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { QR_SUPPORTS } from '@suppernote/shared';
import {
  BookOpen,
  Contact,
  Download,
  FileText,
  Presentation,
  QrCode,
  Receipt,
  Store,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatEUR } from '@/lib/format';
import type { useWidgetStats } from './WidgetStats';

const supports = [...QR_SUPPORTS, 'general'] as const;
type Support = (typeof supports)[number];
const labels: Record<Support, [string, typeof Store]> = {
  vitrine: ['Vitrine', Store],
  flyer: ['Flyers', FileText],
  affiche: ['Affiches', Presentation],
  menu: ['Menus', BookOpen],
  addition: ['Additions', Receipt],
  'carte-visite': ['Cartes de visite', Contact],
  general: ['Général', QrCode],
};

type Props = ReturnType<typeof useWidgetStats> & {
  link: string;
  slug: string;
  name: string;
  period: ReactNode;
};

export function BookingQr({ link, slug, name, period, stats, retry }: Props) {
  const [selected, setSelected] = useState<Support>('vitrine');
  const url = new URL(link);
  url.searchParams.set('source', 'qr_code');
  if (selected !== 'general') url.searchParams.set('support', selected);
  const rows = stats?.qrBySupport;
  const current = rows?.[selected];
  const title = labels[selected][0];
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">
          <QrCode aria-hidden />
          QR codes
        </Button>
      </DialogTrigger>
      <DialogContent className="w-[95vw] max-w-4xl gap-0 rounded-2xl bg-card p-0 sm:rounded-2xl">
        <header className="space-y-2 border-b border-border p-4 sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-center gap-2 pr-7 sm:gap-4">
            <DialogTitle className="text-xl font-semibold tracking-tight sm:text-2xl">
              QR codes par support
            </DialogTitle>
            {period}
          </div>
          <DialogDescription>
            Choisissez un support à imprimer. Chaque code ouvre le même formulaire et identifie
            l’origine des réservations.
          </DialogDescription>
        </header>
        <div className="grid min-w-0 md:grid-cols-[minmax(0,1.55fr)_minmax(17rem,1fr)]">
          <div className="min-w-0 p-3 sm:p-5">
            <div className="grid grid-cols-[1.4fr_0.8fr_1fr] items-center gap-1 px-2 pb-2 text-right text-xs font-medium text-muted-foreground sm:px-3">
              <span className="text-left">Support</span>
              <span>
                <span className="sm:hidden">Résas</span>
                <span className="hidden sm:inline">Réservations</span>
              </span>
              <span>CA confirmé</span>
            </div>
            <div role="group" aria-label="Résultats par support" className="space-y-1">
              {supports.map((support) => {
                const [label, Icon] = labels[support];
                const item = rows?.[support];
                const active = selected === support;
                const revenue =
                  rows && (!item?.reservations || item.priced)
                    ? formatEUR((item?.confirmedCents ?? 0) / 100)
                    : '—';
                return (
                  <button
                    key={support}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelected(support)}
                    className={cn(
                      'grid w-full grid-cols-[1.4fr_0.8fr_1fr] items-center gap-1 rounded-xl px-2 py-2.5 text-right text-sm tabular-nums transition-all duration-200 sm:px-3 sm:py-3',
                      active ? 'bg-foreground text-background' : 'hover:bg-muted',
                    )}
                  >
                    <span className="flex items-center gap-2 text-left font-medium sm:gap-3">
                      <Icon aria-hidden className="size-4 shrink-0 opacity-80" />
                      {label}
                    </span>
                    <span>{rows ? (item?.reservations ?? 0) : '—'}</span>
                    <span className="font-medium">{revenue}</span>
                  </button>
                );
              })}
            </div>
            {stats === undefined ? (
              <p role="status" className="mt-3 text-xs text-muted-foreground">
                Chargement des résultats…
              </p>
            ) : !rows ? (
              <div role="alert" className="mt-3 flex items-center justify-between text-sm">
                Résultats indisponibles
                <Button variant="outline" size="sm" onClick={retry}>
                  Réessayer
                </Button>
              </div>
            ) : (
              <p className="mt-3 px-2 text-xs leading-relaxed text-muted-foreground">
                Le CA correspond aux réservations prises sur la période, hors estimations. Les
                anciens QR codes figurent dans « Général ».
              </p>
            )}
          </div>
          <section
            aria-label="QR code à télécharger"
            className="row-start-1 flex items-center gap-3 border-b border-border bg-muted/40 p-3 sm:gap-5 md:col-start-2 md:flex-col md:justify-center md:border-b-0 md:border-l md:p-6 md:text-center"
          >
            <QrImage
              key={url.href}
              url={url.href}
              slug={selected === 'general' ? slug : slug + '-' + selected}
              name={name + ' · ' + title}
            >
              <div aria-live="polite">
                <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
                <p className="break-words text-sm text-muted-foreground">{name}</p>
                {current && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {current.covers} couvert{current.covers === 1 ? '' : 's'}
                    {current.estimatedCents > 0
                      ? ` · ${formatEUR(current.estimatedCents / 100)} estimés`
                      : ''}
                  </p>
                )}
              </div>
            </QrImage>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function QrImage({
  url,
  slug,
  name,
  children,
}: {
  url: string;
  slug: string;
  name: string;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [png, setPng] = useState<string>();
  useEffect(() => {
    let disposed = false;
    let href: string | undefined;
    canvas.current?.toBlob((blob) => {
      if (disposed || !blob) return;
      href = URL.createObjectURL(blob);
      setPng(href);
    }, 'image/png');
    return () => {
      disposed = true;
      if (href) URL.revokeObjectURL(href);
    };
  }, [url]);
  return (
    <>
      <QRCodeCanvas
        ref={canvas}
        title={`Réserver chez ${name}`}
        value={url}
        size={1024}
        level="M"
        marginSize={4}
        className="!h-auto !w-[34%] max-w-60 shrink-0 rounded-xl md:!w-full"
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 md:w-full md:flex-none md:items-center md:gap-5">
        {children}
        <Button asChild className="max-sm:px-2 md:w-full">
          <a href={png} download={`reservation-${slug}.png`} aria-disabled={!png}>
            <Download aria-hidden />
            Télécharger le PNG
          </a>
        </Button>
      </div>
    </>
  );
}
