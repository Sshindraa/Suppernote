'use client';
import Link from 'next/link';
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import { ArrowUp, ArrowUpRight, ArrowDown, MapPin } from 'lucide-react';
import type { ConnectDesign, SiteSection } from '@suppernote/shared';
import type { PublicRestaurantDto } from '@/lib/api-client';
import type { PublicExperience } from '@/lib/api/experiences';
import { formatAddress } from '@/lib/address';
import { Header, Slideshow, Photo, Menu, Album, Gift } from './site-interactions';
import s from './site.module.css';

type Props = {
  restaurant: PublicRestaurantDto;
  booking: ReactNode;
  timetable: ReactNode;
  status?: { open: boolean; text: string };
  displayPhone?: string;
  mapsUrl: string;
  gifts: boolean;
  experiences: PublicExperience[];
  initial: ConnectDesign;
  dashboard?: string;
  part?: string;
};
const targets: Record<string, string> = {
  menu: 'carte',
  reserver: 'reserver',
  cadeaux: 'cadeau',
  experiences: 'experiences',
};
function external(url: string, label: string) {
  return url.startsWith('https://') ? (
    <a className={s.link} href={url} target="_blank" rel="noopener noreferrer">
      {label}
      <ArrowUpRight />
    </a>
  ) : null;
}
export function DistributionLinks({ dashboard, links }: { dashboard: string; links: string[] }) {
  useEffect(() => {
    window.parent.postMessage({ type: 'connect:links', links }, dashboard);
  }, [dashboard, links]);
  return null;
}
export function FocusBooking() {
  useEffect(() => {
    document.getElementById('reservation')?.scrollIntoView();
  }, []);
  return null;
}
export function RestaurantSite({
  initial,
  dashboard,
  part,
  restaurant: r,
  status,
  displayPhone,
  mapsUrl,
  gifts,
  experiences,
  booking,
  timetable,
}: Props) {
  const [site, change] = useState(initial);
  const [category, choose] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dashboard || window.parent === window) return;
    function receive(event: MessageEvent) {
      if (
        event.origin !== dashboard ||
        event.source !== window.parent ||
        event.data?.type !== 'connect:design'
      )
        return;
      const { design, section, index } = event.data;
      if (design) change(design);
      if (Number.isInteger(index)) choose(index);
      if (section)
        requestAnimationFrame(() => {
          if (section === 'identity' || section === 'cover') window.scrollTo(0, 0);
          else
            document
              .getElementById(section === 'reservation' ? 'reserver' : section)
              ?.scrollIntoView({ block: 'start' });
        });
    }
    window.addEventListener('message', receive);
    window.parent.postMessage(
      { type: 'connect:ready', initial, gifts, experiences: experiences.length },
      dashboard,
    );
    return () => window.removeEventListener('message', receive);
  }, [dashboard, initial, gifts, experiences.length]);
  useEffect(() => {
    if (part && targets[part] && !dashboard)
      document.getElementById(targets[part])?.scrollIntoView();
  }, [part, dashboard]);
  function edit(e: MouseEvent) {
    if (!dashboard) return;
    const el = e.target as HTMLElement;
    if (
      el.closest('[aria-expanded], [aria-label="Photo suivante"], [aria-label="Photo précédente"]')
    )
      return;
    e.preventDefault();
    if (!el.closest('nav a')) e.stopPropagation();
    const link = el.closest('a')?.getAttribute('href');
    const section =
      link?.startsWith('tel:') && !el.closest('[data-edit]')
        ? 'reservation'
        : link?.startsWith('#')
          ? link.slice(1)
          : el.closest('[data-edit]')?.getAttribute('data-edit');
    const key =
      section === 'reserver' || section === 'reservation'
        ? 'reservation'
        : section === 'main-content'
          ? 'identity'
          : section || 'identity';
    const i = el.closest('[data-category]')?.getAttribute('data-category');
    const dish = el.closest('[data-dish]')?.getAttribute('data-dish');
    window.parent.postMessage(
      {
        type: 'connect:edit',
        section: key,
        index: i == null ? category : Number(i),
        dish: dish == null ? undefined : Number(dish),
      },
      dashboard,
    );
  }
  const address = formatAddress(r.address);
  const [line, ...rest] = site.storyTitle.split('\n');
  const { lat, lng } = r;
  const blocks: Record<SiteSection, ReactNode> = {
    reservation: (
      <div id="reserver" className={s.reserve}>
        {site.call && r.phone ? (
          <a className={s.link} href={'tel:' + r.phone}>
            {site.action} · {displayPhone}
          </a>
        ) : (
          booking
        )}
      </div>
    ),
    maison: (site.story || site.portrait) && (
      <section id="maison" className={s.story} data-plain={!site.portrait}>
        {site.portrait && (
          <div className={s.portrait}>
            <Photo image={{ src: site.portrait, alt: site.title }} />
          </div>
        )}
        <div className={s.copy}>
          <h2>
            {line}
            {rest.length > 0 && (
              <>
                <br />
                <em>{rest.join(' ')}</em>
              </>
            )}
          </h2>
          {site.story
            .split('\n')
            .filter(Boolean)
            .map((text, i) => (
              <p key={i}>{text}</p>
            ))}
          {!site.hidden.includes('carte') && (site.menu.length > 0 || site.menuUrl) && (
            <a className={s.link} href="#carte">
              Découvrir la carte <ArrowDown />
            </a>
          )}
        </div>
      </section>
    ),
    carte: (site.menu.length > 0 || site.menuUrl) && (
      <Menu key={category} first={category} categories={site.menu} url={site.menuUrl} />
    ),
    photos: site.gallery.length > 0 && <Album album={site.gallery} />,
    groupes: (site.groups || site.groupUrl || site.privateUrl) && (
      <section id="groupes" className={s.groups} data-plain={!site.groupPhoto}>
        <div className={s.copy}>
          <h2>
            Les grandes <em>tablées</em>
          </h2>
          <p>{site.groups}</p>
          {external(site.groupUrl, 'Réserver en groupe')}
          {external(site.privateUrl, 'Demander une privatisation')}
          {r.phone && (
            <p className={s.call}>
              <a href={'tel:' + r.phone}>Appeler le restaurant</a>
            </p>
          )}
        </div>
        {site.groupPhoto && (
          <div className={s.groupPhoto}>
            <Photo image={{ src: site.groupPhoto, alt: site.title }} />
          </div>
        )}
      </section>
    ),
    experiences: experiences.length > 0 && (
      <section id="experiences" className={s.events}>
        <h2>Les expériences à réserver</h2>
        {experiences.map((item) => (
          <Link className={s.link} key={item.id} href={'/restaurant/' + r.slug + '/experiences'}>
            {item.name} ·{' '}
            {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: item.currency }).format(
              item.priceCents / 100,
            )}{' '}
            <ArrowUpRight />
          </Link>
        ))}
      </section>
    ),
    cadeau: gifts && <Gift title={site.giftTitle} slug={r.slug} accent={site.accent} />,
    horaires: (
      <section id="horaires" className={s.access} data-plain={!lat || !lng}>
        <div>
          <h2>
            Chez <em>{site.title}</em>
          </h2>
          <address>
            {address}
            <br />
            {site.access}
          </address>
          {r.phone && <a href={'tel:' + r.phone}>{displayPhone}</a>}
          {timetable}
          <a className={s.link} href={mapsUrl} target="_blank" rel="noopener noreferrer">
            Obtenir l’itinéraire <ArrowUpRight />
          </a>
          {external(site.instagram, 'Instagram')}
          {external(site.facebook, 'Facebook')}
        </div>
        {lat && lng ? (
          <iframe
            title={'Localisation de ' + site.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            src={
              'https://www.openstreetmap.org/export/embed.html?bbox=' +
              [lng - 0.008, lat - 0.003, lng + 0.008, lat + 0.003].join('%2C') +
              '&layer=mapnik&marker=' +
              lat +
              '%2C' +
              lng
            }
          />
        ) : null}
      </section>
    ),
  };
  const labels: Partial<Record<SiteSection, string>> = {
    maison: 'La maison',
    carte: 'La carte',
    photos: 'Photos',
    groupes: 'Groupes',
    experiences: 'Expériences',
    cadeau: 'Cartes cadeaux',
    horaires: 'Accès & horaires',
  };
  const visible = site.sections.filter((k) => blocks[k] && !site.hidden.includes(k));
  const links = Object.fromEntries(visible.map((k) => [k, labels[k]]));
  const style = {
    '--wine': site.accent,
    '--paper': site.paper,
    '--cream': 'color-mix(in srgb, var(--paper) 96%,var(--wine))',
    '--ink': 'color-mix(in srgb,var(--wine) 80%,black)',
    '--soft': 'color-mix(in srgb,var(--wine) 88%,var(--paper))',
    '--line': 'color-mix(in srgb,var(--wine) 22%,var(--paper))',
  } as CSSProperties;
  return (
    <div
      ref={frame}
      className={s.site}
      data-theme={site.theme}
      data-font={site.font}
      style={style}
      onClickCapture={edit}
      data-editor={!!dashboard}
    >
      <Header site={site} links={links} phone={r.phone} />
      <section
        className={s.hero}
        aria-label="Le restaurant en images"
        data-edit="cover"
        data-plain={!site.cover.length}
      >
        <Slideshow slides={site.cover} />
        <div className={s.sign} data-edit="identity">
          <h1 data-long={site.title.length > 12}>{site.title}</h1>
          {site.font === 'Manuscrite' && (
            <svg viewBox="0 0 600 50" aria-hidden="true">
              <path
                fill="currentColor"
                d="M7 43 Q203 -8 518 10 Q572 14 591 23 Q443 11 295 22 Q156 30 16 49 Q-5 50 7 43"
              />
            </svg>
          )}
          <p>{site.signature}</p>
        </div>
        {!site.hidden.includes('horaires') && (
          <a href="#horaires" className={s.location}>
            <MapPin />
            {formatAddress(r.address, true)}
            {status && <span>{status.text}</span>}
          </a>
        )}
        {links.maison && (
          <a className={s.discover} href="#maison" aria-label="Découvrir la maison">
            <ArrowDown />
          </a>
        )}
      </section>
      {visible.map((k) => (
        <div className={s.block} key={k} data-edit={k}>
          {blocks[k]}
        </div>
      ))}
      <footer className={s.footer}>
        <a className={s.logo} href="#main-content">
          {site.title}
        </a>
        {r.newsSignup && <a href={`/restaurant/${r.slug}/nouvelles`}>Recevoir les nouvelles</a>}
        <a href="/privacy">Confidentialité</a>
        <span>Réservations par Suppernote</span>
        <a href="#main-content" aria-label="Haut de page">
          <ArrowUp />
        </a>
      </footer>
    </div>
  );
}
