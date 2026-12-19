'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Loader2, Monitor, RotateCw, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type Props = { url: string; name: string; published: boolean; revision: number };

export function CustomerPreview({ url, name, published, revision }: Props) {
  const [mobile, setMobile] = useState(true);
  const [attempt, retry] = useState(0);
  return (
    <Card
      id="apercu-client"
      className="flex min-w-0 scroll-mt-24 flex-col overflow-hidden md:self-stretch"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-3 lg:px-6">
        <h2 className="text-base font-semibold tracking-tight">Aperçu client</h2>
        <div className="flex items-center gap-1">
          <div className="flex rounded-lg bg-muted p-1">
            {[true, false].map((phone) => {
              const Icon = phone ? Smartphone : Monitor;
              const label = phone ? 'Mobile' : 'Ordinateur';
              return (
                <Button
                  key={label}
                  size="sm"
                  variant="ghost"
                  aria-label={label}
                  aria-pressed={phone === mobile}
                  title={label}
                  onClick={() => setMobile(phone)}
                  className={cn(
                    'h-8 px-2.5 text-muted-foreground',
                    mobile === phone && 'bg-card text-foreground shadow-sm',
                  )}
                >
                  <Icon />
                  <span className="hidden xl:inline">{label}</span>
                </Button>
              );
            })}
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Actualiser l’aperçu"
            title="Actualiser l’aperçu"
            onClick={() => retry((n) => n + 1)}
          >
            <RotateCw />
          </Button>
          {published && (
            <Button asChild size="sm" variant="outline" className="px-2.5">
              <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Voir la page">
                <span className="hidden lg:inline">Voir la page</span>
                <ArrowUpRight />
              </a>
            </Button>
          )}
        </div>
      </div>
      <div
        className="relative min-h-[26rem] flex-1 overflow-hidden bg-muted/60"
        style={{
          backgroundImage:
            'radial-gradient(hsl(var(--muted-foreground) / .16) 0.8px, transparent 0.8px)',
          backgroundSize: '16px 16px',
        }}
      >
        <PreviewFrame
          key={`${revision}-${attempt}-${mobile}`}
          url={url}
          name={name}
          mobile={mobile}
          retry={() => retry((n) => n + 1)}
        />
      </div>
    </Card>
  );
}

function PreviewFrame({
  url,
  name,
  mobile,
  retry,
}: {
  url: string;
  name: string;
  mobile: boolean;
  retry: () => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [failed, setFailed] = useState(false);
  const screenWidth = mobile ? 390 : 1280;
  const scale = width / screenWidth;
  useEffect(() => {
    const origin = new URL(url).origin;
    const timeout = setTimeout(() => setFailed(true), 12000);
    function onSize(event: MessageEvent) {
      if (
        event.origin !== origin ||
        event.source !== ref.current?.contentWindow ||
        event.data?.type !== 'connect:preview-size'
      )
        return;
      const size = event.data.height;
      if (!Number.isFinite(size) || size <= 0) return;
      clearTimeout(timeout);
      setHeight(Math.min(size, 20000));
      setFailed(false);
    }
    window.addEventListener('message', onSize);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current!);
    return () => {
      clearTimeout(timeout);
      observer.disconnect();
      window.removeEventListener('message', onSize);
    };
  }, [url]);

  return (
    <>
      <div
        ref={viewport}
        className={cn(
          'absolute inset-x-3 inset-y-4 mx-auto overflow-y-auto overscroll-contain bg-background shadow-lg ring-1 ring-border [scrollbar-width:thin] lg:inset-x-6 lg:inset-y-6',
          mobile
            ? 'max-w-[21rem] rounded-[1.65rem] border-[5px] border-foreground/90'
            : 'rounded-xl',
          !height && 'opacity-0',
        )}
        tabIndex={0}
        role="region"
        aria-label="Faire défiler l’aperçu"
      >
        <div inert className="overflow-hidden" style={{ height: (height || 800) * scale }}>
          {width > 0 && (
            <iframe
              ref={ref}
              title={`Aperçu de ${name}`}
              src={url + '?preview=1'}
              tabIndex={-1}
              width={screenWidth}
              height={height || 800}
              className="pointer-events-none origin-top-left border-0"
              style={{ transform: `scale(${scale})` }}
            />
          )}
        </div>
      </div>
      {!height && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-sm text-muted-foreground"
          role="status"
        >
          {failed ? (
            <>
              <p>L’aperçu est indisponible pour le moment.</p>
              <Button variant="outline" onClick={retry}>
                <RotateCw />
                Réessayer
              </Button>
            </>
          ) : (
            <>
              <Loader2 className="animate-spin" />
              Chargement de l’aperçu…
            </>
          )}
        </div>
      )}
    </>
  );
}
