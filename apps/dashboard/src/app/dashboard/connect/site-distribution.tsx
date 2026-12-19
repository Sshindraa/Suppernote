'use client';
import { useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { ArrowUpRight, Check, Copy, Download, Globe2, Link2, Share2 } from 'lucide-react';
import { QR_SUPPORTS } from '@suppernote/shared';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
const names: Record<string, string> = {
  accueil: 'Site du restaurant',
  reserver: 'Réservation',
  menu: 'Carte',
  experiences: 'Expériences',
  cadeaux: 'Cartes cadeaux',
};
const supportLabels = {
  vitrine: 'Vitrine',
  flyer: 'Flyers',
  affiche: 'Affiches',
  menu: 'Menus de table',
  addition: 'Additions',
  'carte-visite': 'Cartes de visite',
};
export function SiteDistribution({ url, domains }: { url: string; domains: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const qr = useRef<HTMLCanvasElement>(null);
  const [links, setLinks] = useState<string[]>();
  const [part, select] = useState('accueil');
  const [channel, setChannel] = useState('');
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const timeout = setTimeout(() => fail(true), 20000);
    function receive(e: MessageEvent) {
      if (
        e.origin !== new URL(url).origin ||
        e.source !== frame.current?.contentWindow ||
        e.data?.type !== 'connect:links'
      )
        return;
      clearTimeout(timeout);
      fail(false);
      setLinks(e.data.links);
    }
    window.addEventListener('message', receive);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
    };
  }, [url, attempt]);
  const destination = new URL(
    part === 'accueil' ? url : url.replace(/\/accueil$/, '') + '/' + part,
  );
  if (channel) {
    // Le paramètre source est également transmis au parcours de réservation.
    destination.searchParams.set('source', channel);
    destination.searchParams.set('utm_source', channel);
    destination.searchParams.set(
      'utm_medium',
      channel.startsWith('qr_') ? 'qr_code' : channel === 'google' ? 'organic' : 'social',
    );
  }
  const href = destination.href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      toast.success('Lien copié.');
    } catch {
      toast.error('Sélectionnez le lien pour le copier manuellement.');
    }
  }
  return (
    <div className="grid gap-5 md:grid-cols-[1.4fr_1fr]">
      <iframe
        className="hidden"
        key={attempt}
        ref={frame}
        title="Sections disponibles"
        src={url + '?preview=1&links=1'}
      />
      <Card className="min-w-0 p-6 lg:p-8">
        <div className="mb-5 flex items-center justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-tight">Liens directs</h2>
          <Button variant="outline" size="sm" onClick={domains}>
            <Globe2 />
            Domaines
          </Button>
        </div>
        {Object.entries(names).map(([key, title]) => {
          const enabled = key === 'accueil' || links?.includes(key);
          return (
            <button
              type="button"
              className={cn(
                'flex w-full items-center gap-3 rounded-xl border border-transparent p-3 text-left transition-all duration-200 hover:bg-muted disabled:opacity-50',
                part === key && 'border-border bg-muted',
              )}
              key={key}
              aria-pressed={part === key}
              disabled={!enabled}
              onClick={() => select(key)}
            >
              <Link2 size={18} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {enabled
                    ? (key === 'accueil' ? url : url.replace(/\/accueil$/, '') + '/' + key).replace(
                        /^https?:\/\//,
                        '',
                      )
                    : links
                      ? 'Section indisponible sur le site'
                      : failed
                        ? 'Indisponible'
                        : 'Vérification…'}
                </span>
              </span>
              {part === key && <Check size={18} />}
            </button>
          );
        })}
        {failed && (
          <Button
            variant="outline"
            onClick={() => {
              fail(false);
              retry((i) => i + 1);
            }}
          >
            Revérifier les liens
          </Button>
        )}
        <div className="mt-5 space-y-3 border-t pt-4">
          <label className="block space-y-2 text-sm font-medium">
            Support de diffusion
            <select
              className="h-10 w-full rounded-xl border bg-background px-3 text-sm font-normal"
              value={channel}
              onChange={(event) => setChannel(event.target.value)}
            >
              <option value="">Lien général</option>
              <optgroup label="En ligne">
                <option value="google">Fiche Google</option>
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
              </optgroup>
              <optgroup label="Supports imprimés">
                {QR_SUPPORTS.map((support) => (
                  <option key={support} value={'qr_' + support}>
                    {supportLabels[support]}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <p className="break-all rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground select-all">
            {href.replace(/^https?:\/\//, '')}
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => void copy()}>
            <Copy />
            Copier le lien
          </Button>
          <Button asChild variant="outline">
            <a href={href} target="_blank" rel="noopener noreferrer">
              Ouvrir
              <ArrowUpRight />
            </a>
          </Button>
          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
            <Button
              variant="outline"
              onClick={() =>
                void navigator.share({ url: href }).catch((e) => {
                  if (e.name !== 'AbortError') toast.error('Partage indisponible.');
                })
              }
            >
              <Share2 />
              Partager
            </Button>
          )}
        </div>
      </Card>
      <Card className="flex flex-col items-center justify-center gap-4 p-6 text-center">
        <h2 className="text-lg font-semibold">QR code · {names[part]}</h2>
        <QRCodeCanvas
          ref={qr}
          value={href}
          size={1024}
          level="M"
          marginSize={4}
          className="rounded-xl border"
          style={{ width: 'min(100%, 15rem)', height: 'auto' }}
        />
        <Button
          variant="outline"
          onClick={() => {
            if (!qr.current) return;
            const a = document.createElement('a');
            a.href = qr.current.toDataURL();
            a.download = 'suppernote-' + part + (channel ? '-' + channel : '') + '.png';
            a.click();
          }}
        >
          <Download />
          Télécharger en PNG
        </Button>
        {['localhost', '127.0.0.1'].includes(new URL(href).hostname) && (
          <p className="max-w-xs text-xs text-muted-foreground">
            Aperçu local. Utilisez le lien de production pour vos supports imprimés.
          </p>
        )}
      </Card>
    </div>
  );
}
