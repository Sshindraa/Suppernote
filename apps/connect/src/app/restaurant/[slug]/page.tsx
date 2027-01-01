import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { connectPath, isConnectDemoSlug, SUPPERNOTE_DEMO_SLUG } from '@suppernote/shared';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { RestaurantSite, DistributionLinks, FocusBooking } from './site-view';
import { initialDesign } from './site-defaults';
import {
  fetchWidgetRestaurant,
  fetchPublicRestaurant,
  fetchPublishedSlugs,
  fetchAvailability,
} from '@/lib/api-client';
import { fetchPublicExperiences } from '@/lib/api/experiences';
import { ReservationJsonLd, buildPublicRestaurantJsonLd } from '@/lib/jsonld';
import { trackEvent } from '@/lib/tracking';
import { ArrowUpRight, ArrowUp, MapPin, Phone, Star } from 'lucide-react';
import { Gallery, ShareRestaurant } from './signature-actions';
import { SignatureReservation } from './signature-reservation';
import {
  addDays,
  dateLabel,
  days,
  nextServiceDate,
  openingStatus,
  weekday,
} from './signature-days';
import styles from './signature.module.css';
import { PageViewTracker } from '@/components/page-view-tracker';
import { isValidSlug } from '@/lib/widget-colors';
import { todayInTimezone } from '@/lib/restaurant-day';
import { formatAddress } from '@/lib/address';
import { parseTestBookingToken, TEST_BOOKING_BANNER } from '@/lib/test-booking';
import { DemoRestaurant } from './demo-restaurant';
import { PreviewSize } from './preview-size';

const SITE_URL = process.env.SITE_URL ?? 'https://suppernote.com';

export const dynamicParams = true;
// Rendue à chaque visite : la page lit `?preview`, `?testBooking` et `?source`, et affiche les
// créneaux du jour. Next répond `no-store` et ni nginx ni Cloudflare ne la cachent ; seules les
// informations du restaurant sont gardées en cache, pas les créneaux.
// shortcut: un rendu complet par visite, à revoir si le trafic SEO monte (paramètres côté client,
// aperçu sur une route à part, puis cache de page).
export const dynamic = 'force-dynamic';

// Au build, l'API peut ne pas être disponible (build local, CI sans API).
// On retourne alors [] pour éviter les erreurs ECONNREFUSED bruyantes ;
// les pages sont alors rendues à la demande au runtime.
export async function generateStaticParams(): Promise<Array<{ slug: string }>> {
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    // Vérifier si l'API est joignable avant de tenter le fetch.
    // Si elle ne l'est pas, on skip : rendu à la demande au runtime.
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${process.env.API_URL ?? 'http://localhost:3001'}/health`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return [];
    } catch {
      return [];
    }
  }
  const slugs = await fetchPublishedSlugs();
  return slugs.map((entry) => ({ slug: entry.slug }));
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    preview?: string;
    testBooking?: string;
    localPreview?: string;
    connectPath?: string;
  }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const { preview, testBooking, localPreview, connectPath: part } = await searchParams;
  const isPreview = preview === '1';
  if (!isValidSlug(slug)) notFound();
  const restaurant = await fetchPublicRestaurant(slug, {
    preview: isPreview,
    site: true,
    byAddress: !!part,
  });

  if (!restaurant) {
    return {
      title: 'Restaurant introuvable',
      robots: { index: false, follow: true },
    };
  }

  const cuisine = restaurant.cuisineTypes[0]?.trim().toLowerCase();
  const isDemo = isConnectDemoSlug(restaurant.slug);
  const canonical =
    SITE_URL +
    (isDemo
      ? '/restaurant/' + restaurant.slug
      : connectPath(restaurant.site?.address ?? restaurant.slug));
  const indexable =
    !isPreview &&
    testBooking === undefined &&
    localPreview === undefined &&
    // Restaurant fictif : ouvert aux prospects par lien, jamais proposé aux moteurs (décision 2026-11-17).
    !isDemo;
  const title = restaurant.site
    ? [restaurant.site.title, restaurant.site.signature].filter(Boolean).join(' — ')
    : isDemo
      ? `${restaurant.name} — Restaurant de démonstration`
      : `${restaurant.name} — Réservation en ligne à ${restaurant.address.city}`;
  const description = restaurant.site
    ? (
        (!restaurant.site.hidden.includes('maison') && restaurant.site.story) ||
        restaurant.site.signature
      ).slice(0, 170)
    : isDemo
      ? 'Établissement fictif de démonstration Suppernote. Les réservations servent uniquement aux essais.'
      : `Réservez une table chez ${restaurant.name}, restaurant${cuisine ? ' ' + cuisine : ''} à ${restaurant.address.city}. Horaires, adresse et réservation en ligne via Suppernote.`;

  return {
    // La marque est ajoutée par le template du layout (`%s | Suppernote`) : la
    // répéter ici produisait « … | Suppernote | Suppernote » sur chaque fiche.
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: 'website',
      title,
      description,
      url: canonical,
      images: restaurant.site
        ? restaurant.site.cover
            .filter((p) => p.src.startsWith('https://'))
            .slice(0, 1)
            .map((p) => ({ url: p.src }))
        : restaurant.images.cover
          ? [{ url: restaurant.images.cover }]
          : [],
    },
    robots: {
      index: indexable,
      follow: true,
      googleBot: {
        index: indexable,
        follow: true,
        'max-snippet': -1,
        'max-image-preview': 'large',
      },
    },
  };
}

const DAY_LABELS_FR: Record<string, string> = {
  monday: 'Lundi',
  tuesday: 'Mardi',
  wednesday: 'Mercredi',
  thursday: 'Jeudi',
  friday: 'Vendredi',
  saturday: 'Samedi',
  sunday: 'Dimanche',
};

/** Construit une URL Google Maps à partir d'une adresse. */
function googleMapsUrl(line1: string, city: string, country: string): string {
  const q = encodeURIComponent(`${line1}, ${city}, ${country}`);
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

export default async function RestaurantPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    date?: string;
    time?: string;
    partySize?: string;
    party?: string;
    source?: string;
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    preview?: string;
    testBooking?: string;
    localPreview?: string;
    editor?: string;
    links?: string;
    connectPath?: string;
  }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const isPreview = sp.preview === '1';
  // Parcours d'essai lancé depuis l'onboarding : jeton signé, ni statistique ni attribution.
  const testBookingToken = parseTestBookingToken(sp.testBooking);
  const isTestBooking = testBookingToken !== undefined;

  // Valider le slug (anti-injection — audit sécurité Phase 2)
  if (!isValidSlug(slug)) {
    notFound();
  }

  const restaurant = await fetchPublicRestaurant(slug, {
    preview: isPreview,
    site: true,
    byAddress: !!sp.connectPath,
  });

  if (!restaurant) {
    notFound();
  }

  const editor = isPreview && sp.editor === '1';
  if (
    sp.connectPath &&
    !['accueil', 'menu', 'reserver', 'cadeaux', 'experiences'].includes(sp.connectPath)
  )
    notFound();
  const vanity = restaurant.site?.address;
  if (sp.connectPath && vanity && vanity !== slug && !isPreview) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(sp))
      if (key !== 'connectPath' && typeof value === 'string') query.set(key, value);
    redirect(
      connectPath(vanity, sp.connectPath === 'accueil' ? '' : sp.connectPath) +
        (query.size ? '?' + query : ''),
    );
  }
  const isDemo = restaurant.slug === SUPPERNOTE_DEMO_SLUG;
  // L’aperçu du restaurateur et les réservations test ne sont pas des visites clients.
  const trackVisit = !isPreview && !isTestBooking && sp.localPreview !== '1';
  const connectVisit = trackVisit ? randomUUID() : undefined;
  const bookQuerySuffix = `${sp.source ? `&utm=${encodeURIComponent(sp.source)}` : ''}${testBookingToken ? `&testBooking=${encodeURIComponent(testBookingToken)}` : ''}${connectVisit ? `&connectVisit=${connectVisit}` : ''}`;
  // En développement les pages et le formulaire sont servis par deux ports différents.
  const bookingOrigin =
    process.env.NODE_ENV === 'development' ? (process.env.DASHBOARD_URL ?? '') : '';
  const bookUrl = `${bookingOrigin}/book/${restaurant.slug}?source=restaurant`;

  const jsonLd = buildPublicRestaurantJsonLd({
    siteUrl: SITE_URL,
    publicUrl: isDemo
      ? undefined
      : SITE_URL + connectPath(restaurant.site?.address ?? restaurant.slug),
    restaurant: restaurant.site
      ? {
          ...restaurant,
          name: restaurant.site.title,
          description: restaurant.site.hidden.includes('maison') ? '' : restaurant.site.story,
          images: {
            cover: restaurant.site.cover.find((p) => p.src.startsWith('https://'))?.src,
            gallery: [],
          },
        }
      : restaurant,
  });

  const cuisine = restaurant.cuisineTypes[0]?.trim().toLowerCase();
  const mapsUrl = googleMapsUrl(
    restaurant.address.line1,
    restaurant.address.city,
    restaurant.address.country,
  );

  const hours = restaurant.openingHours;
  const today = todayInTimezone(restaurant.timezone);
  const exceptions =
    restaurant.closures?.filter((c) => c.endDate >= today && c.startDate <= addDays(today, 89)) ??
    [];
  const requested = sp.date;
  const validDate =
    !isDemo &&
    typeof requested === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(requested) &&
    requested >= today &&
    requested <= addDays(today, 89) &&
    Number.isFinite(Date.parse(requested)) &&
    addDays(requested, 0) === requested;
  const party = sp.party ?? sp.partySize;
  const previewPartySize =
    !isDemo && typeof party === 'string' && /^[1-8]$/.test(party) ? Number(party) : 2;
  let date = validDate ? requested : today;
  // Sans abonnement l'API ferme la réservation, sauf au lien de test du restaurateur. Son aperçu
  // garde la mise en page (aucun créneau ne lui est servi).
  const canBook = restaurant.acceptsReservations || isTestBooking || isPreview;
  const [availability, experiences, widget] = await Promise.all([
    canBook
      ? fetchAvailability(restaurant.slug, {
          date,
          partySize: previewPartySize,
          testBooking: testBookingToken,
        })
      : null,
    isDemo ? null : fetchPublicExperiences(restaurant.slug).catch(() => null),
    restaurant.site || editor ? fetchWidgetRestaurant(restaurant.slug).catch(() => null) : null,
  ]);
  const design = restaurant.site ?? initialDesign(restaurant);
  const usesSite = !!restaurant.site || editor;
  const destinations = ['accueil'];
  if (!design.hidden.includes('reservation') && (canBook || (design.call && restaurant.phone)))
    destinations.push('reserver');
  if (usesSite && !design.hidden.includes('carte') && (design.menu.length || design.menuUrl))
    destinations.push('menu');
  if (!design.hidden.includes('experiences') && experiences?.experiences.length)
    destinations.push('experiences');
  if (!design.hidden.includes('cadeau') && widget?.giftCardEnabled) destinations.push('cadeaux');
  if (isPreview && sp.links === '1')
    return (
      <DistributionLinks
        dashboard={new URL(process.env.DASHBOARD_URL ?? SITE_URL).origin}
        links={destinations}
      />
    );
  if (sp.connectPath === 'experiences' && !usesSite && destinations.includes('experiences'))
    redirect('/restaurant/' + restaurant.slug + '/experiences');
  let times = availability?.slots.filter((slot) => slot.available).map((slot) => slot.time) ?? null;
  // Conserver toute date explicitement demandée, même si le service est complet.
  if (!isDemo && !validDate && times?.length === 0) {
    const next = nextServiceDate(today, hours, restaurant.closures);
    if (next) {
      const upcoming = await fetchAvailability(restaurant.slug, {
        date: next,
        partySize: previewPartySize,
        testBooking: testBookingToken,
      });
      const options = upcoming?.slots.filter((slot) => slot.available).map((slot) => slot.time);
      if (options?.length) {
        date = next;
        times = options;
      }
    }
  }

  if (times?.length && trackVisit) {
    trackEvent({
      event: 'availability_preview_shown',
      restaurantId: restaurant.id,
      restaurantSlug: restaurant.slug,
      date,
      partySize: previewPartySize,
      availableCount: isDemo ? Math.min(times.length, 4) : times.length,
    });
  }

  // JSON-LD FAQ (1 Q/R pour Schema.org FAQPage — bonus SEO sans sur-promesse)
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: `Comment réserver chez ${restaurant.name} ?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: `Choisissez la date, le nombre de convives et l’heure, puis sélectionnez « Continuer ». Renseignez vos coordonnées et confirmez votre réservation.`,
        },
      },
    ],
  };

  if (restaurant.slug === SUPPERNOTE_DEMO_SLUG) {
    return (
      <>
        {isPreview && (
          <PreviewSize dashboard={new URL(process.env.DASHBOARD_URL ?? SITE_URL).origin} />
        )}
        {trackVisit && (
          <PageViewTracker
            connectVisit={connectVisit}
            restaurantId={restaurant.id}
            restaurantSlug={restaurant.slug}
            city={restaurant.address.city}
            source={sp.source}
            utmSource={sp.utm_source}
            utmMedium={sp.utm_medium}
            utmCampaign={sp.utm_campaign}
          />
        )}
        <DemoRestaurant
          restaurant={restaurant}
          availability={availability}
          today={today}
          bookQuerySuffix={bookQuerySuffix}
          bookUrl={bookUrl}
          trackVisit={trackVisit}
          isTestBooking={isTestBooking}
          localPreview={process.env.NODE_ENV !== 'production' && sp.localPreview === '1'}
          source={sp.source}
        />
      </>
    );
  }

  const status = openingStatus(today, hours, restaurant.timezone, undefined, restaurant.closures);
  const photos = Array.from(
    new Set(
      [restaurant.images.cover, ...restaurant.images.gallery].filter((url): url is string => !!url),
    ),
  );
  const address = formatAddress(restaurant.address);
  const noise: Record<string, string> = {
    ANIME: 'Ambiance animée',
    CALME: 'Ambiance calme',
    MODERE: 'Ambiance modérée',
  };
  const displayPhone = restaurant.phone?.replace(
    /^\+33(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/,
    '0$1 $2 $3 $4 $5',
  );
  const details = [
    ...restaurant.cuisineTypes,
    restaurant.priceRange,
    ...(restaurant.ambiance ?? []),
    ...(restaurant.dietary ?? []),
    restaurant.noiseLevel && noise[restaurant.noiseLevel],
  ].filter(Boolean);
  const booking = canBook ? (
    <SignatureReservation
      name={restaurant.name}
      today={today}
      initialDate={date}
      initialParty={previewPartySize}
      initialTime={
        validDate && typeof sp.time === 'string' && times?.includes(sp.time) ? sp.time : undefined
      }
      initialTimes={times}
      hours={hours}
      closures={restaurant.closures}
      bookUrl={bookUrl + bookQuerySuffix}
      restaurantId={restaurant.id}
      restaurantSlug={restaurant.slug}
      source={sp.source}
      track={trackVisit}
      testBooking={testBookingToken}
    />
  ) : (
    <section className={styles.booking}>
      <h2>Réservations</h2>
      <p>La réservation en ligne est fermée.</p>
      {restaurant.phone && <a href={'tel:' + restaurant.phone}>Appeler le restaurant</a>}
    </section>
  );
  const timetable = hours.length > 0 && (
    <div>
      <h3>{exceptions.length ? 'Horaires habituels' : 'Horaires'}</h3>
      <dl>
        {days.map((day) => {
          const periods = hours
            .filter((h) => h.day === day)
            .sort((a, b) => a.open.localeCompare(b.open));
          return (
            <div key={day} aria-current={day === weekday(today) ? 'date' : undefined}>
              <dt>{DAY_LABELS_FR[day]}</dt>
              <dd>
                {periods.length
                  ? periods
                      .map((h) => h.open.replace(':', 'h') + ' – ' + h.close.replace(':', 'h'))
                      .join('  ·  ')
                  : 'Fermé'}
              </dd>
            </div>
          );
        })}
      </dl>
      {exceptions.length > 0 && (
        <div className={styles.exceptions}>
          <strong>
            {exceptions.length > 1 ? 'Fermetures exceptionnelles' : 'Fermeture exceptionnelle'}
          </strong>
          {exceptions.map(({ startDate, endDate }) => (
            <p key={startDate + endDate}>
              {startDate === endDate
                ? 'Le ' + dateLabel(startDate, { day: 'numeric', month: 'long' })
                : 'Du ' +
                  dateLabel(startDate, { day: 'numeric', month: 'long' }) +
                  ' au ' +
                  dateLabel(endDate, { day: 'numeric', month: 'long' }) +
                  ' inclus'}
            </p>
          ))}
        </div>
      )}
    </div>
  );
  const context = (
    <>
      {' '}
      {isPreview && (
        <PreviewSize dashboard={new URL(process.env.DASHBOARD_URL ?? SITE_URL).origin} />
      )}
      {trackVisit && (
        <PageViewTracker
          connectVisit={connectVisit}
          restaurantId={restaurant.id}
          restaurantSlug={restaurant.slug}
          city={restaurant.address.city}
          source={sp.source}
          utmSource={sp.utm_source}
          utmMedium={sp.utm_medium}
          utmCampaign={sp.utm_campaign}
        />
      )}
      {isTestBooking && (
        <p className="mb-6 rounded-xl border border-border bg-muted p-6 text-foreground">
          {TEST_BOOKING_BANNER}
        </p>
      )}
      {isConnectDemoSlug(restaurant.slug) && (
        <p className="mb-6 rounded-xl border border-border bg-muted p-6 text-foreground">
          Établissement de démonstration — les réservations servent uniquement aux essais. Cette
          fiche ne correspond pas à un restaurant réel.
        </p>
      )}
    </>
  );
  if (usesSite) {
    return (
      <>
        <ReservationJsonLd jsonLd={jsonLd} />
        <main id="main-content" className={styles.page}>
          {context}
          <RestaurantSite
            initial={design}
            part={sp.connectPath}
            dashboard={editor ? new URL(process.env.DASHBOARD_URL ?? SITE_URL).origin : undefined}
            restaurant={restaurant}
            status={status}
            displayPhone={displayPhone}
            mapsUrl={mapsUrl}
            booking={booking}
            timetable={timetable}
            gifts={widget?.giftCardEnabled === true}
            experiences={experiences?.experiences ?? []}
          />
        </main>
      </>
    );
  }
  return (
    <>
      {!isConnectDemoSlug(restaurant.slug) && <ReservationJsonLd jsonLd={jsonLd} />}
      {canBook && !isConnectDemoSlug(restaurant.slug) && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd).replace(/</g, '\\u003c') }}
        />
      )}

      <main id="main-content" className={styles.page}>
        {context}
        {sp.connectPath === 'reserver' && <FocusBooking />}
        <section className={styles.hero} aria-label="Le restaurant">
          <Gallery photos={photos} name={restaurant.name} />
          <header className={styles.nav}>
            <a className={styles.address} href={mapsUrl} target="_blank" rel="noopener noreferrer">
              <MapPin />
              {formatAddress(restaurant.address, true)}
              <ArrowUpRight />
            </a>
            <nav className={styles.quickLinks} aria-label="Accès rapide">
              <a href="#maison">La maison</a>
              <a href="#horaires">Horaires & accès</a>
              {!!experiences?.experiences.length && (
                <Link href={'/restaurant/' + restaurant.slug + '/experiences'}>Expériences</Link>
              )}
              {restaurant.phone && (
                <a href={'tel:' + restaurant.phone} aria-label="Appeler">
                  <Phone />
                  <span>Appeler</span>
                </a>
              )}
              <ShareRestaurant name={restaurant.name} />
            </nav>
          </header>
          <div className={styles.caption}>
            <svg
              className={styles.crest}
              viewBox="0 0 160 72"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.55"
              aria-hidden="true"
            >
              {[false, true].map((flip) => (
                <g key={String(flip)} transform={flip ? 'translate(160 0) scale(-1 1)' : undefined}>
                  <path d="M88 66Q39 52 21 22M33 36C28 19 13 14 4 14Q13 33 33 36ZM45 46Q31 39 15 44Q31 54 45 46ZM47 44Q36 28 41 13Q52 32 47 44ZM63 54Q48 50 34 61Q51 65 63 54ZM64 52Q50 40 56 24Q67 36 64 52Z" />
                  <path d="M26 30L12 19M43 23L45 38M42 59L57 56M24 45L38 46M58 33L62 46M30 43L35 39M52 56L55 52" />
                  <ellipse cx="22" cy="36" rx="5.6" ry="3.3" transform="rotate(18 22 36)" />
                  <ellipse cx="54" cy="46" rx="5.8" ry="3.5" transform="rotate(41 54 46)" />
                </g>
              ))}
              <path
                d="M80 9C81 24 83 28 92 30C83 32 81 36 80 51C79 36 77 32 68 30C77 28 79 24 80 9Z"
                fill="currentColor"
              />
              <path d="M69 14l4 6m14 0 4-6m-11-9V2" />
            </svg>
            <h1 data-long={restaurant.name.length > 12}>{restaurant.name}</h1>
            <p>
              Restaurant{cuisine ? ' ' + cuisine : ''} à {restaurant.address.city}
            </p>
          </div>
          {status && (
            <a href="#horaires" className={styles.status} data-open={status.open}>
              {status.text}
            </a>
          )}
        </section>
        {booking}
        <section className={styles.house} id="maison">
          <div>
            <p className={styles.eyebrow}>La maison</p>
            <h2>{restaurant.name}</h2>
            {restaurant.description && <p className={styles.story}>{restaurant.description}</p>}
            {details.length > 0 && <p className={styles.story}>{details.join(' · ')}</p>}
            {restaurant.aggregateRating && (
              <p className={styles.rating}>
                <Star />
                {restaurant.aggregateRating.ratingValue.toLocaleString('fr-FR')} ·{' '}
                {restaurant.aggregateRating.reviewCount} avis Google
              </p>
            )}
            {!!experiences?.experiences.length && (
              <Link
                className={styles.direction}
                href={'/restaurant/' + restaurant.slug + '/experiences'}
              >
                Découvrir les expériences
                <ArrowUpRight />
              </Link>
            )}
          </div>
          <div id="horaires">
            <h3>Nous trouver</h3>
            <address>{address}</address>
            {restaurant.phone && <a href={'tel:' + restaurant.phone}>{displayPhone}</a>}
            <a
              className={styles.direction}
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Obtenir l’itinéraire
              <ArrowUpRight />
            </a>
          </div>
          {timetable}
        </section>
        {canBook && (
          <details className={styles.faq}>
            <summary>{faqJsonLd.mainEntity[0].name}</summary>
            <p>{faqJsonLd.mainEntity[0].acceptedAnswer.text}</p>
          </details>
        )}
        <footer className={styles.foot}>
          <span>
            Réservations par <b>Suppernote</b>
          </span>
          <a href="/privacy">Confidentialité</a>
          <a href="#main-content" aria-label="Haut de page">
            <ArrowUp />
          </a>
        </footer>
      </main>
    </>
  );
}
