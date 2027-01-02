/**
 * Inscription aux nouvelles d'un restaurant (lien et QR code). La page existe même quand le site
 * du restaurant n'est pas publié : c'est le premier jour qu'on cherche ses premiers abonnés.
 * Rendue par requête, comme /privacy, pour que les scripts Next reçoivent le nonce CSP.
 */

import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { notFound } from 'next/navigation';
import { NewsSignup } from '@/components/news-signup';
import { isValidSlug } from '@/lib/widget-colors';

export const dynamic = 'force-dynamic';

const fraunces = localFont({
  src: '../../../fonts/fraunces-latin.woff2',
  variable: '--font-brand',
  display: 'swap',
  weight: '400 700',
});

export const metadata: Metadata = {
  title: 'Recevoir les nouvelles',
  robots: { index: false, follow: false },
};

async function restaurantName(slug: string): Promise<string | null> {
  if (!isValidSlug(slug)) return null;
  const base = (process.env.API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
  const res = await fetch(`${base}/public/r/${slug}/news`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`news page: HTTP ${res.status}`);
  return ((await res.json()) as { name: string }).name;
}

export default async function NewsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const name = await restaurantName(slug);
  if (!name) notFound();

  return (
    <div
      className={`suppernote-night min-h-screen bg-background text-foreground antialiased ${fraunces.variable}`}
    >
      <main id="main-content" className="mx-auto max-w-md px-5 pb-16 pt-14 sm:pt-24">
        <h1 className="font-brand text-4xl font-medium leading-tight tracking-tight [overflow-wrap:anywhere]">
          {name}
        </h1>
        <NewsSignup address={slug} name={name} />
      </main>
    </div>
  );
}
