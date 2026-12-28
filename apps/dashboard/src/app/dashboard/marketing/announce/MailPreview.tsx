'use client';

import Link from 'next/link';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export function MailPreview({
  subject,
  html,
  action,
  edge,
}: {
  subject: string;
  html: string;
  /** Ce que fera le bouton du message. */
  action?: string;
  /** Bord à bord sur téléphone : l'aperçu a la largeur exacte qu'aura l'e-mail. */
  edge?: boolean;
}) {
  const [height, setHeight] = useState(640);
  return (
    <aside
      aria-label="Exemple de message"
      className={cn(
        'min-w-0 space-y-3 rounded-2xl border border-border bg-muted/30 p-4 sm:p-6',
        edge && 'max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Aperçu</h2>
        <span className="text-sm text-muted-foreground">E-mail</span>
      </div>
      <p className="text-sm font-semibold [overflow-wrap:anywhere]">
        {subject || 'Objet de votre e-mail'}
      </p>
      <iframe
        title="Aperçu de l’e-mail"
        sandbox="allow-same-origin"
        srcDoc={html}
        style={{ height }}
        className={cn(
          'w-full rounded-xl',
          edge && 'max-sm:-mx-4 max-sm:w-[calc(100%+2rem)] max-sm:max-w-none max-sm:rounded-none',
        )}
        onLoad={(event) => {
          const content = event.currentTarget.contentDocument?.body.scrollHeight;
          if (content) setHeight(content);
        }}
      />
      {action && <p className="text-sm">{action}</p>}
      <p className="text-sm text-muted-foreground">
        Couleurs, police et logo viennent de{' '}
        <Link href="/dashboard/connect" className="underline">
          votre site Connect
        </Link>
        .
      </p>
      <p className="text-xs text-muted-foreground">
        Aperçu indicatif. Rien ne part avant votre confirmation.
      </p>
    </aside>
  );
}
