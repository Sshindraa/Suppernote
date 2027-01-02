'use client';

/**
 * Les abonnés aux nouvelles. Sans personne : comment obtenir le premier. Avec quelques-uns : qui,
 * depuis quand, et leur écrire. Avec beaucoup : retrouver une adresse et la retirer.
 */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Download, Printer, Share2, UserMinus } from 'lucide-react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { formatRelativeDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/types/api';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';

type Subscriber = { id: string; email: string; subscribedAt: string | null };

type Audience = {
  name: string;
  enabled: boolean;
  open: boolean;
  url: string | null;
  total: number;
  recent: number;
  matching: number;
  subscribers: Subscriber[];
  announcementsIncluded: boolean;
  sendsEnabled: boolean;
};

const PAGE = 50;
/** En dessous, une liste se parcourt d'un coup d'œil : la recherche n'apporte rien. */
const SEARCH_FROM = 10;

const number = (value: number) => value.toLocaleString('fr-FR');

export default function AudiencePage() {
  const { orgId } = useApi();
  // Après un changement d'établissement, rien de l'ancien ne reste à l'écran.
  return <Audience key={orgId} />;
}

function Audience() {
  const { get, post, orgId } = useApi();
  const [data, setData] = useState<Audience>();
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [removing, setRemoving] = useState<Subscriber>();
  const [pending, setPending] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(typed.trim());
      setLimit(PAGE);
    }, 250);
    return () => clearTimeout(timer);
  }, [typed]);

  const load = useCallback(async () => {
    if (!orgId) return;
    const request = ++latest.current;
    const query = new URLSearchParams({ limit: String(limit), ...(search && { q: search }) });
    try {
      const response = await get<{ data: Audience }>(`marketing/audience?${query}`);
      if (request !== latest.current) return;
      setData(response.data);
      setError('');
    } catch (cause) {
      if (request === latest.current) setError(getErrorMessage(cause));
    }
  }, [get, orgId, limit, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove() {
    if (!removing) return;
    setPending(true);
    try {
      await post(`marketing/audience/${removing.id}/unsubscribe`);
      toast.success('Adresse retirée');
      setRemoving(undefined);
      await load();
    } catch {
      toast.error('Le retrait n’a pas abouti. Réessayez.');
    } finally {
      setPending(false);
    }
  }

  const title = <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Abonnés</h1>;
  if (!data) {
    return (
      <div className="space-y-6">
        {title}
        {error ? (
          <DataFetchError message={error} onRetry={() => void load()} />
        ) : (
          <div aria-busy="true">
            <Skeleton className="h-80 rounded-2xl" />
          </div>
        )}
      </div>
    );
  }

  const url = data.open ? data.url : null;
  const closed = !data.enabled
    ? 'Le recueil d’abonnés n’est pas encore ouvert pour votre restaurant.'
    : !data.open
      ? 'Les inscriptions sont fermées tant que votre restaurant n’est pas actif.'
      : '';

  if (data.total === 0) {
    return (
      <div className="space-y-6">
        {title}
        {url ? <FirstSubscriber name={data.name} url={url} /> : <p>{closed}</p>}
      </div>
    );
  }

  const canWrite = data.announcementsIncluded;
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          {title}
          <p className="text-muted-foreground">
            {number(data.total)} {data.total > 1 ? 'abonnés' : 'abonné'}
            {data.recent > 0 &&
              data.recent < data.total &&
              ` · ${number(data.recent)} depuis 7 jours`}
          </p>
        </div>
        {canWrite && (
          <Button asChild size="lg" className="min-h-11 transition-all duration-200">
            <Link href="/dashboard/marketing/campaigns/new?pour=abonnes">
              {data.total > 1 ? 'Écrire à vos abonnés' : 'Écrire à votre abonné'}
            </Link>
          </Button>
        )}
      </div>
      {!canWrite ? (
        <p className="text-sm text-muted-foreground">
          Leur écrire fait partie de la formule Pro. Leurs adresses restent enregistrées.
        </p>
      ) : (
        !data.sendsEnabled && (
          <p className="text-sm text-muted-foreground">
            Les envois ne sont pas encore ouverts pour votre restaurant : votre message restera en
            brouillon.
          </p>
        )
      )}
      {closed && <p className="text-sm text-muted-foreground">{closed}</p>}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 space-y-3">
          {data.total > SEARCH_FROM && (
            <Input
              type="search"
              aria-label="Rechercher une adresse"
              placeholder="Rechercher une adresse"
              className="h-11"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          )}
          {error && <DataFetchError message={error} onRetry={() => void load()} />}
          {data.matching === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">
              Aucune adresse ne correspond à « {search} ».
            </p>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {data.subscribers.map((subscriber) => (
                <li key={subscriber.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-4">
                    <p className="text-sm [overflow-wrap:anywhere]">{subscriber.email}</p>
                    <p className="shrink-0 text-sm text-muted-foreground">
                      {formatRelativeDateTime(subscriber.subscribedAt, '')}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 text-muted-foreground transition-all duration-200"
                    aria-label={`Retirer ${subscriber.email}`}
                    onClick={() => setRemoving(subscriber)}
                  >
                    <UserMinus aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {data.subscribers.length < data.matching && (
            <Button
              variant="outline"
              className="min-h-11 w-full transition-all duration-200 sm:w-auto"
              onClick={() => setLimit(limit + PAGE)}
            >
              Afficher plus
            </Button>
          )}
        </div>
        {url && <Invite name={data.name} url={url} />}
      </div>

      <ConfirmDialog
        open={!!removing}
        title="Retirer cette adresse ?"
        description={`${removing?.email ?? ''} ne recevra plus vos e-mails. Faites-le quand la personne vous le demande.`}
        confirmLabel="Retirer"
        variant="destructive"
        pending={pending}
        onCancel={() => setRemoving(undefined)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

/** Partage natif quand l'appareil en a un, copie du lien sinon. */
function useShare(name: string, url: string) {
  const [native, setNative] = useState(false);
  useEffect(() => setNative(typeof navigator.share === 'function'), []);

  async function share() {
    if (native) {
      // Fermer la feuille de partage n'est pas une erreur.
      await navigator.share({ title: `Les nouvelles de ${name}`, url }).catch(() => undefined);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Lien copié');
    } catch {
      toast.error('Copie impossible : sélectionnez le lien.');
    }
  }
  return native
    ? { share, label: 'Partager le lien', Icon: Share2 }
    : { share, label: 'Copier le lien', Icon: Copy };
}

function downloadQr(canvas: HTMLCanvasElement) {
  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = 'nos-nouvelles-qr.png';
  link.click();
}

function Qr({
  name,
  url,
  ref,
  className,
}: {
  name: string;
  url: string;
  ref: React.Ref<HTMLCanvasElement>;
  className: string;
}) {
  return (
    <QRCodeCanvas
      ref={ref}
      title={`Recevoir les nouvelles de ${name}`}
      value={url}
      size={1024}
      level="M"
      marginSize={4}
      className={cn('!h-auto shrink-0 rounded-xl', className)}
    />
  );
}

function Address({ url }: { url: string }) {
  return (
    <a
      className="text-sm underline underline-offset-4 transition-all duration-200 [overflow-wrap:anywhere] hover:opacity-70"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {url.replace(/^https?:\/\//, '')}
    </a>
  );
}

/** L'affiche à poser en salle : seule imprimée (voir `.print-sheet` dans globals.css). */
function Poster({ name, url }: { name: string; url: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <div className="print-sheet hidden flex-col items-center gap-8 bg-white px-10 py-16 text-center text-black print:flex">
      <p className="text-4xl font-semibold [overflow-wrap:anywhere]">{name}</p>
      <p className="text-2xl">Recevez nos nouvelles par e-mail</p>
      <QRCodeSVG value={url} size={360} level="M" />
      <p className="text-lg">Visez ce code avec l’appareil photo de votre téléphone.</p>
      <p className="text-sm [overflow-wrap:anywhere]">{url.replace(/^https?:\/\//, '')}</p>
    </div>,
    document.body,
  );
}

function FirstSubscriber({ name, url }: { name: string; url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { share, label, Icon } = useShare(name, url);
  return (
    <Card className="max-w-3xl">
      <CardContent className="flex flex-col gap-6 p-5 md:flex-row-reverse md:items-center md:gap-10 md:p-8">
        <div className="min-w-0 flex-1 space-y-4">
          <h2 className="text-xl font-semibold">Obtenez votre premier abonné</h2>
          <p className="max-w-prose text-muted-foreground">
            Envoyez votre lien, ou posez le QR code à l’accueil et sur les tables. Chacun laisse son
            e-mail et le confirme.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              size="lg"
              className="min-h-11 transition-all duration-200"
              onClick={() => void share()}
            >
              <Icon aria-hidden />
              {label}
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="min-h-11 transition-all duration-200"
              onClick={() => window.print()}
            >
              <Printer aria-hidden />
              Imprimer l’affiche
            </Button>
          </div>
          <p>
            <Address url={url} />
          </p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <Qr name={name} url={url} ref={canvas} className="!w-48" />
          <Button
            variant="ghost"
            className="min-h-11 transition-all duration-200"
            onClick={() => downloadQr(canvas.current!)}
          >
            <Download aria-hidden />
            Télécharger le QR code
          </Button>
        </div>
      </CardContent>
      <Poster name={name} url={url} />
    </Card>
  );
}

/** Le même partage, en retrait à côté de la liste. */
function Invite({ name, url }: { name: string; url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { share, label, Icon } = useShare(name, url);
  return (
    <aside className="space-y-3">
      <h2 className="font-semibold">Inviter d’autres personnes</h2>
      <Qr name={name} url={url} ref={canvas} className="hidden !w-40 lg:block" />
      <p className="hidden lg:block">
        <Address url={url} />
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1">
        <Button
          variant="outline"
          className="min-h-11 transition-all duration-200"
          onClick={() => void share()}
        >
          <Icon aria-hidden />
          {label}
        </Button>
        <Button
          variant="outline"
          className="min-h-11 transition-all duration-200"
          onClick={() => window.print()}
        >
          <Printer aria-hidden />
          Imprimer l’affiche
        </Button>
        <Button
          variant="outline"
          className="min-h-11 transition-all duration-200"
          onClick={() => downloadQr(canvas.current!)}
        >
          <Download aria-hidden />
          Télécharger le QR
        </Button>
      </div>
      <Poster name={name} url={url} />
    </aside>
  );
}
