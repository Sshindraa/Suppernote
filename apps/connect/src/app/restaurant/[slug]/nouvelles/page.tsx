/**
 * Inscription aux nouvelles d'un restaurant (lien et QR code), à ses couleurs. La page existe même
 * quand son site n'est pas publié : c'est le premier jour qu'on cherche ses premiers abonnés.
 * Rendue par requête, comme /privacy, pour que les scripts Next reçoivent le nonce CSP.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { CSSProperties } from 'react';
import { NewsSignup } from '@/components/news-signup';
import { isValidSlug } from '@/lib/widget-colors';
import styles from './news.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Recevoir les nouvelles',
  robots: { index: false, follow: false },
};

type House = {
  name: string;
  accent: string;
  paper: string;
  font: string;
  logo: string;
  cover: string;
  signature: string;
};

async function fetchHouse(slug: string): Promise<House | null> {
  if (!isValidSlug(slug)) return null;
  const base = (process.env.API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
  const res = await fetch(`${base}/public/r/${slug}/news`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`news page: HTTP ${res.status}`);
  return (await res.json()) as House;
}

export default async function NewsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const house = await fetchHouse(slug);
  if (!house) notFound();

  return (
    <div
      className={styles.page}
      data-font={house.font}
      data-cover={house.cover ? '' : undefined}
      style={{ '--accent': house.accent, '--paper': house.paper } as CSSProperties}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- image du restaurant, déjà réduite */}
      {house.cover && <img className={styles.cover} src={house.cover} alt="" />}
      <main id="main-content" className={styles.main}>
        {house.logo ? (
          <h1>
            {/* eslint-disable-next-line @next/next/no-img-element -- logo du restaurant */}
            <img className={styles.logo} src={house.logo} alt={house.name} />
          </h1>
        ) : (
          <h1 className={styles.name}>{house.name}</h1>
        )}
        {house.signature && <p className={styles.signature}>{house.signature}</p>}
        <NewsSignup address={slug} name={house.name} />
      </main>
    </div>
  );
}
