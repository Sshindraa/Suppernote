'use client';

import Image from 'next/image';
import { Check, ChevronLeft, ChevronRight, Expand, Images, Share, X } from 'lucide-react';
import { useRef, useState } from 'react';
import styles from './signature.module.css';

export function ShareRestaurant({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = window.location.origin + window.location.pathname;
    try {
      if (navigator.share) {
        await navigator.share({ title: name, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError'))
        window.prompt('Copiez le lien du restaurant', url);
    }
  }
  return (
    <button
      type="button"
      onClick={share}
      aria-label={copied ? 'Lien copié' : 'Partager'}
      aria-live="polite"
    >
      {copied ? <Check /> : <Share />}
      <span>{copied ? 'Lien copié' : 'Partager'}</span>
    </button>
  );
}

export function Gallery({ photos, name }: { photos: string[]; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const urls = photos.filter((url) => !failed.includes(url));
  if (!urls.length) return null;
  const multiple = urls.length > 1;
  const move = (by: number) => setIndex((i) => (i + by + urls.length) % urls.length);
  return (
    <>
      <Image
        src={urls[0]}
        alt={'Vue du restaurant ' + name}
        fill
        sizes="100vw"
        loading="eager"
        fetchPriority="high"
        onError={() => setFailed((prev) => [...prev, urls[0]])}
      />
      <button
        className={styles.expand}
        type="button"
        aria-label={multiple ? 'Voir les photos' : 'Agrandir la photo'}
        onClick={() => dialog.current?.showModal()}
      >
        {multiple ? (
          <>
            <Images />
            {urls.length} photos
          </>
        ) : (
          <Expand />
        )}
      </button>
      <dialog
        ref={dialog}
        className={styles.viewer}
        aria-label={'Photos de ' + name}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') move(1);
          if (e.key === 'ArrowLeft') move(-1);
        }}
      >
        <Image
          key={urls[index]}
          src={urls[index]}
          alt={'Photo ' + (index + 1) + ' de ' + name}
          fill
          sizes="100vw"
        />
        <button type="button" aria-label="Fermer" onClick={() => dialog.current?.close()}>
          <X />
        </button>
        {multiple && (
          <div className={styles.controls}>
            <button type="button" aria-label="Photo précédente" onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <span aria-live="polite">
              {index + 1} / {urls.length}
            </span>
            <button type="button" aria-label="Photo suivante" onClick={() => move(1)}>
              <ChevronRight />
            </button>
          </div>
        )}
      </dialog>
    </>
  );
}
