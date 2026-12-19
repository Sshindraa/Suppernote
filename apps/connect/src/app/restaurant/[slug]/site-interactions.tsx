'use client';
import Image from 'next/image';
import { useState, useRef } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Menu as Bars, X, Expand } from 'lucide-react';
import type { SiteCategory, SitePhoto, ConnectDesign, SiteSection } from '@suppernote/shared';
import s from './site.module.css';

export function Header({
  site,
  links,
  phone,
}: {
  site: ConnectDesign;
  links: Partial<Record<SiteSection, string>>;
  phone: string;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header
      className={s.header}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <a className={s.logo} href="#main-content" onClick={() => setOpen(false)}>
        {site.logo ? (
          <Image src={site.logo} alt={site.title} unoptimized width={128} height={48} />
        ) : (
          site.title
        )}
      </a>
      <button
        type="button"
        className={s.toggle}
        aria-label={open ? 'Fermer le menu' : 'Ouvrir le menu'}
        aria-expanded={open}
        aria-controls="navigation"
        ref={toggle}
        onClick={() => setOpen(!open)}
      >
        {open ? <X /> : <Bars />}
      </button>
      <nav
        className={s.navigation}
        aria-label={site.title}
        id="navigation"
        data-open={open}
        onClick={() => setOpen(false)}
      >
        {site.sections.map(
          (key) =>
            links[key] && (
              <a key={key} href={'#' + key}>
                {links[key]}
              </a>
            ),
        )}
      </nav>
      {!site.hidden.includes('reservation') && (
        <a
          className={s.cta}
          href={site.call && phone ? 'tel:' + phone : '#reserver'}
          onClick={() => setOpen(false)}
        >
          {site.action} <ArrowUpRight />
        </a>
      )}
    </header>
  );
}

export function Photo({ image, hero = false }: { image: SitePhoto; hero?: boolean }) {
  const [broken, setBroken] = useState('');
  if (!image.src || image.src === broken) return null;
  return (
    <Image
      onError={() => setBroken(image.src)}
      src={image.src}
      alt={image.alt}
      fill
      unoptimized
      loading={hero ? 'eager' : 'lazy'}
      fetchPriority={hero ? 'high' : 'auto'}
    />
  );
}

function Arrows({
  index,
  count,
  select,
}: {
  index: number;
  count: number;
  select: (i: number) => void;
}) {
  return (
    <div className={s.arrows}>
      <span aria-live="polite">
        {String(index + 1).padStart(2, '0')} <i /> {String(count).padStart(2, '0')}
      </span>
      <button
        type="button"
        aria-label="Photo précédente"
        onClick={() => select((index + count - 1) % count)}
      >
        <ArrowLeft />
      </button>
      <button type="button" aria-label="Photo suivante" onClick={() => select((index + 1) % count)}>
        <ArrowRight />
      </button>
    </div>
  );
}
export function Slideshow({ slides }: { slides: SitePhoto[] }) {
  const [index, select] = useState(0);
  if (!slides.length) return null;
  return (
    <>
      <Photo image={slides[index] ?? slides[0]} hero />
      {slides.length > 1 && <Arrows index={index} count={slides.length} select={select} />}
    </>
  );
}

export function Album({ album }: { album: SitePhoto[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, select] = useState(0);
  const [visible, show] = useState(false);
  return (
    <section
      id="photos"
      className={s.album}
      aria-label="Galerie photos"
      data-small={album.length < 5}
    >
      {album.slice(0, 5).map((name, i) => (
        <button
          type="button"
          key={i}
          onClick={() => {
            select(i);
            show(true);
            dialog.current?.showModal();
          }}
        >
          <Photo image={name} />
          {i === Math.min(4, album.length - 1) && (
            <span>
              <Expand /> Toutes les photos
            </span>
          )}
        </button>
      ))}
      <dialog
        className={s.viewer}
        ref={dialog}
        onClose={() => show(false)}
        aria-label="Galerie photo"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') select((index + 1) % album.length);
          if (e.key === 'ArrowLeft') select((index + album.length - 1) % album.length);
        }}
      >
        <button
          type="button"
          aria-label="Fermer la galerie"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
        {visible && <Photo image={album[index] ?? album[0]} />}
        <Arrows index={index} count={album.length} select={select} />
      </dialog>
    </section>
  );
}

export function Menu({
  categories = [],
  url = '',
  first = 1,
}: {
  categories?: SiteCategory[];
  url?: string;
  first?: number;
}) {
  const [selection, choose] = useState(first);
  const category = categories[selection] ?? categories[0];
  return (
    <section id="carte" className={s.menu} data-plain={!category?.image}>
      <div className={s.plate}>
        <Photo
          image={{
            src: category?.image || '',
            alt: category?.name ?? '',
          }}
        />
      </div>
      <div className={s.list}>
        <h2>La carte</h2>
        <div role="group" aria-label="Catégories de la carte">
          {categories.map(({ name }, i) => (
            <button
              type="button"
              key={i}
              aria-pressed={category === categories[i]}
              data-category={i}
              onClick={() => choose(i)}
            >
              {name}
            </button>
          ))}
        </div>
        <dl aria-live="polite">
          {category?.dishes.map(({ name: dish, description, price, image }, i) => (
            <div key={i} data-dish={i}>
              <dt>
                {image && <Image src={image} alt="" width={54} height={54} unoptimized />}
                {dish} <span>{price} €</span>
              </dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
        {url.startsWith('https://') && (
          <a className={s.link} href={url} target="_blank" rel="noopener noreferrer">
            Voir la carte complète <ArrowUpRight />
          </a>
        )}
      </div>
    </section>
  );
}

export function Gift({ slug, title, accent }: { slug: string; title: string; accent: string }) {
  const giftUrl =
    '/widget/' +
    slug +
    '/gift-card?embedded=1&primary=' +
    accent.slice(1) +
    '&accent=' +
    accent.slice(1) +
    '&source=restaurant';
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <section id="cadeau" className={s.gift}>
      <h2>{title}</h2>
      <button
        type="button"
        className={s.cta}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        Offrir une carte cadeau <ArrowRight />
      </button>
      <dialog
        className={s.purchase}
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-label="Offrir une carte cadeau"
      >
        <div className={s.toolbar}>
          <a href={giftUrl} target="_blank" rel="noopener noreferrer">
            Ouvrir dans un onglet <ArrowUpRight />
          </a>
          <button type="button" aria-label="Fermer" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        {open && <iframe src={giftUrl} title="Achat de carte cadeau" />}
      </dialog>
    </section>
  );
}
