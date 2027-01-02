'use client';

/** Les abonnés aux nouvelles : comment obtenir le premier, puis qui recevra la prochaine annonce. */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { getErrorMessage } from '@/types/api';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

type Audience = {
  name: string;
  open: boolean;
  url: string;
  subscribers: Array<{ email: string; subscribedAt: string | null }>;
  announcementsIncluded: boolean;
  sendsEnabled: boolean;
};

const LISTED = 50;

export default function AudiencePage() {
  const { get, orgId } = useApi();
  const [loaded, setLoaded] = useState<{ site: string; data?: Audience; error?: string }>();

  const load = useCallback(async () => {
    if (!orgId) return;
    try {
      const { data } = await get<{ data: Audience }>('marketing/audience');
      setLoaded({ site: orgId, data });
    } catch (error) {
      setLoaded({ site: orgId, error: getErrorMessage(error) });
    }
  }, [get, orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Après un changement d'établissement, rien de l'ancien ne reste à l'écran.
  const current = loaded?.site === orgId ? loaded : undefined;
  const audience = current?.data;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Abonnés</h1>
      {current?.error ? (
        <DataFetchError message={current.error} onRetry={() => void load()} />
      ) : !audience ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
        <>
          {audience.subscribers.length > 0 && <Subscribers audience={audience} />}
          <Invite audience={audience} first={audience.subscribers.length === 0} />
        </>
      )}
    </div>
  );
}

function Subscribers({ audience }: { audience: Audience }) {
  const count = audience.subscribers.length;
  return (
    <Card>
      <CardContent className="space-y-4 p-5 md:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-lg font-semibold">
            {count === 1
              ? '1 personne attend vos nouvelles'
              : `${count} personnes attendent vos nouvelles`}
          </p>
          {audience.announcementsIncluded && (
            <Button asChild className="min-h-11 transition-all duration-200">
              <Link href="/dashboard/marketing/announce">Annoncer un plat</Link>
            </Button>
          )}
        </div>
        {!audience.announcementsIncluded ? (
          <p className="text-sm text-muted-foreground">
            L’envoi d’annonces fait partie de la formule Pro. Vos abonnés restent enregistrés.
          </p>
        ) : (
          !audience.sendsEnabled && (
            <p className="text-sm text-muted-foreground">
              Les envois ne sont pas encore ouverts pour votre restaurant : vous pouvez préparer une
              annonce, elle restera en brouillon.
            </p>
          )
        )}
        <ul className="divide-y divide-border text-sm">
          {audience.subscribers.slice(0, LISTED).map((subscriber) => (
            <li key={subscriber.email} className="flex flex-wrap justify-between gap-x-4 py-2.5">
              <span className="min-w-0 [overflow-wrap:anywhere]">{subscriber.email}</span>
              {subscriber.subscribedAt && (
                <span className="text-muted-foreground">
                  {new Date(subscriber.subscribedAt).toLocaleDateString('fr-FR', {
                    day: 'numeric',
                    month: 'long',
                  })}
                </span>
              )}
            </li>
          ))}
        </ul>
        {count > LISTED && (
          <p className="text-sm text-muted-foreground">Et {count - LISTED} autres.</p>
        )}
      </CardContent>
    </Card>
  );
}

function Invite({ audience, first }: { audience: Audience; first: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  if (!audience.open) {
    return (
      <p className="text-sm text-muted-foreground">
        Les inscriptions sont fermées tant que votre restaurant n’est pas actif.
      </p>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(audience.url);
      toast.success('Lien copié');
    } catch {
      toast.error('Copie impossible : sélectionnez le lien.');
    }
  }

  function download() {
    const link = document.createElement('a');
    link.href = canvas.current!.toDataURL('image/png');
    link.download = 'nos-nouvelles-qr.png';
    link.click();
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-6 p-5 md:flex-row md:items-center md:p-6">
        <QRCodeCanvas
          ref={canvas}
          title={`Recevoir les nouvelles de ${audience.name}`}
          value={audience.url}
          size={1024}
          level="M"
          marginSize={4}
          className="!h-auto !w-44 shrink-0 self-center rounded-xl"
        />
        <div className="min-w-0 space-y-3">
          <h2 className="text-lg font-semibold">
            {first ? 'Obtenez votre premier abonné' : 'Inviter d’autres personnes'}
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            Posez ce code près de la caisse ou sur les tables, ou envoyez le lien. La personne
            saisit son e-mail, confirme dans le message reçu, puis apparaît ici.
          </p>
          <p className="text-sm [overflow-wrap:anywhere]">
            <a
              className="underline underline-offset-4 transition-all duration-200 hover:opacity-70"
              href={audience.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {audience.url.replace(/^https?:\/\//, '')}
            </a>
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant={first ? 'default' : 'outline'}
              className="min-h-11 transition-all duration-200"
              onClick={() => void copy()}
            >
              <Copy aria-hidden />
              Copier le lien
            </Button>
            <Button
              variant="outline"
              className="min-h-11 transition-all duration-200"
              onClick={download}
            >
              <Download aria-hidden />
              Télécharger le QR code
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
