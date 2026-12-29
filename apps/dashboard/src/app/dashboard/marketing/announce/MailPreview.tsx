'use client';

import Link from 'next/link';
import { useState } from 'react';

export function MailPreview({
  subject,
  html,
  composed = false,
  house = true,
}: {
  subject: string;
  html: string;
  /** L'e-mail composé par le serveur pour l'envoi, et non une simulation. */
  composed?: boolean;
  /** Faux pour un message sans habillage : ses couleurs ne viennent pas de Connect. */
  house?: boolean;
}) {
  const [height, setHeight] = useState(640);
  return (
    <aside
      aria-label="Exemple de message"
      className="min-w-0 space-y-3 rounded-2xl border border-border bg-muted/30 p-4 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Aperçu</h2>
        <span className="text-sm text-muted-foreground">E-mail</span>
      </div>
      <p className="text-sm font-semibold [overflow-wrap:anywhere]">
        {subject || 'Objet de votre e-mail'}
      </p>
      <iframe
        // Neuf à chaque version, pour ne rien ajouter à l'historique du navigateur.
        key={html}
        title="Aperçu de l’e-mail"
        sandbox="allow-same-origin"
        srcDoc={`<style>body{margin:0}</style>${html}`}
        style={{ height }}
        className="w-full rounded-xl"
        onLoad={(event) => {
          const content = event.currentTarget.contentDocument?.body.scrollHeight;
          if (content) setHeight(content);
        }}
      />
      {house && (
        <p className="text-sm text-muted-foreground">
          Couleurs, police et logo viennent de{' '}
          <Link href="/dashboard/connect" className="underline">
            votre site Connect
          </Link>
          .
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {composed
          ? 'Exemple pour un de vos clients ; chacun reçoit son prénom et ses liens.'
          : 'Aperçu indicatif.'}{' '}
        Rien ne part avant votre confirmation.
      </p>
    </aside>
  );
}
