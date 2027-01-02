/**
 * Suppernote Connect — « Gérer mes données » : opposition aux offres et effacement.
 * Rendu par requête, comme /privacy, pour que les scripts Next reçoivent le nonce CSP.
 * Habillage de l'accueil suppernote.com : bleu nuit, Fraunces pour la marque et le titre.
 */

import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import localFont from 'next/font/local';
import { ArrowLeft } from 'lucide-react';
import { DataRights } from '@/components/data-rights';

export const dynamic = 'force-dynamic';

const fraunces = localFont({
  src: '../fonts/fraunces-latin.woff2',
  variable: '--font-brand',
  display: 'swap',
  weight: '400 700',
});

export const metadata: Metadata = {
  title: 'Gérer mes données',
  description:
    'Ne plus recevoir d’offres des restaurants, gérer vos inscriptions ou demander l’effacement de vos données Suppernote.',
  robots: { index: false, follow: false },
};

export default function DataRightsPage() {
  return (
    <div
      className={`suppernote-night min-h-screen bg-background text-foreground antialiased ${fraunces.variable}`}
    >
      <main id="main-content" className="mx-auto max-w-5xl px-5 pb-20 pt-6 sm:px-8 sm:pt-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-2 transition-all duration-200 hover:opacity-80"
          >
            <Image
              src="/connect-assets/logo-nav.png"
              alt=""
              width={36}
              height={36}
              className="h-9 w-9 brightness-0 invert"
            />
            <span className="font-brand text-2xl font-medium tracking-tight">Suppernote</span>
          </Link>
          <Link
            href="/privacy"
            className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm text-muted-foreground transition-all duration-200 hover:border-foreground/40 hover:text-foreground"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Politique de confidentialité
          </Link>
        </header>
        <div className="mx-auto max-w-2xl pb-12 pt-16 text-center sm:pb-16 sm:pt-24">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            Vos données
          </p>
          <h1 className="mt-4 font-brand text-4xl font-medium leading-tight tracking-tight sm:text-5xl">
            Gérer mes données
          </h1>
          <p className="mt-5 text-base leading-7 text-muted-foreground">
            Vous avez réservé dans un restaurant qui utilise Suppernote, ou vous recevez ses
            nouvelles ? Vous pouvez arrêter ses offres ou demander l’effacement de vos données.
          </p>
        </div>
        <DataRights siteKey={process.env.TURNSTILE_SITE_KEY?.trim()} />
      </main>
    </div>
  );
}
