/**
 * Suppernote Connect — « Gérer mes données » : opposition aux offres et effacement.
 * Rendu par requête, comme /privacy, pour que les scripts Next reçoivent le nonce CSP.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { DataRights } from '@/components/data-rights';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Gérer mes données',
  description:
    'Ne plus recevoir d’offres des restaurants ou effacer vos données de réservation Suppernote.',
  robots: { index: false, follow: false },
};

export default function DataRightsPage() {
  return (
    <main id="main-content" className="mx-auto max-w-4xl px-5 pb-16 pt-6 text-foreground sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <Link
          href="/"
          className="text-lg font-semibold tracking-tight transition-all duration-200 hover:opacity-70"
        >
          Suppernote<span className="text-muted-foreground">.</span>
        </Link>
        <Link
          href="/privacy"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-all duration-200 hover:text-foreground"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Politique de confidentialité
        </Link>
      </header>
      <div className="pb-8 pt-12">
        <h1 className="text-3xl font-semibold tracking-tight">Gérer mes données</h1>
        <p className="mt-4 max-w-2xl text-sm leading-7 text-muted-foreground">
          Vous avez réservé dans un restaurant qui utilise Suppernote ? Vous pouvez ne plus recevoir
          ses offres, ou effacer vos données personnelles.
        </p>
      </div>
      <DataRights />
    </main>
  );
}
