/**
 * Page Connect d'un restaurant : l'aperçu « Disponibilités aujourd'hui » se demande pour le jour qu'il
 * est CHEZ le restaurant, pas pour le jour UTC. La page est un composant serveur : on l'appelle comme
 * une fonction et on vérifie la date envoyée à l'API.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicRestaurantDto } from '@/lib/api-client';

const mocks = vi.hoisted(() => ({
  fetchPublicRestaurant: vi.fn(),
  fetchAvailability: vi.fn(),
  fetchWidgetRestaurant: vi.fn(),
  PageViewTracker: vi.fn((_props: { connectVisit: string }) => null),
}));

vi.mock('@/components/page-view-tracker', () => ({ PageViewTracker: mocks.PageViewTracker }));

vi.mock('@/lib/api-client', () => ({
  fetchPublicRestaurant: mocks.fetchPublicRestaurant,
  fetchAvailability: mocks.fetchAvailability,
  fetchWidgetRestaurant: mocks.fetchWidgetRestaurant,
  fetchPublishedSlugs: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/api/experiences', () => ({
  fetchPublicExperiences: vi.fn().mockResolvedValue({ experiences: [] }),
}));
vi.mock('@/lib/tracking', () => ({ trackPageView: vi.fn(), trackEvent: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import { trackEvent } from '@/lib/tracking';
import RestaurantPage, { generateMetadata } from '../page';
import { initialDesign } from '../site-defaults';
import ShortPage, { generateMetadata as shortMeta } from '../../../r/[address]/[[...part]]/page';

const restaurant: PublicRestaurantDto = {
  id: 'r1',
  slug: 'chez-suppernote-demo',
  name: 'Chez Suppernote',
  address: { line1: '12 Rue de la République', city: 'Lyon', country: 'FR' },
  phone: '+33102030405',
  cuisineTypes: ['Bistrot'],
  openingHours: [],
  reservationUrl: 'https://suppernote.com/book/chez-suppernote-demo',
  images: { gallery: [] },
  acceptsReservations: true,
  publishedAt: '2026-06-24T00:00:00.000Z',
  connectAgentic: false,
};

async function render(overrides: Partial<PublicRestaurantDto> = {}) {
  mocks.fetchPublicRestaurant.mockResolvedValue({ ...restaurant, ...overrides });
  await RestaurantPage({
    params: Promise.resolve({ slug: 'chez-suppernote-demo' }),
    searchParams: Promise.resolve({}),
  });
}

const askedDate = () => mocks.fetchAvailability.mock.calls[0][1].date as string;

describe('aperçu des disponibilités', () => {
  it('ne répète pas le mot restaurant quand la cuisine reste à compléter', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue({
      ...restaurant,
      slug: 'bistrot-reel',
      cuisineTypes: [],
    });
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const params = {
      params: Promise.resolve({ slug: 'bistrot-reel' }),
      searchParams: Promise.resolve({ preview: '1' }),
    };
    expect(renderToStaticMarkup(await RestaurantPage(params))).toContain('Restaurant à Lyon');
    expect((await generateMetadata(params)).description).toContain('restaurant à Lyon');
  });

  it.each([
    [null, 'Les disponibilités sont momentanément indisponibles.', 'Aucun créneau disponible'],
    [{ slots: [] }, 'Aucun créneau disponible', 'momentanément indisponibles'],
  ])('distingue une panne d’une liste vide', async (availability, expected, absent) => {
    mocks.fetchPublicRestaurant.mockResolvedValue(restaurant);
    mocks.fetchAvailability.mockResolvedValue(availability);
    const page = await RestaurantPage({
      params: Promise.resolve({ slug: restaurant.slug }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);

    expect(html).toContain(expected);
    expect(html).not.toContain(absent);
  });
});

describe('coordonnées de la fiche de démonstration', () => {
  it('ne présente pas les autres restaurants de test comme Chez Suppernote', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue({
      ...restaurant,
      slug: 'chez-sokar-bistrot-paris',
      name: 'Bistrot de Paris',
      address: { ...restaurant.address, city: 'Paris' },
    });
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const html = renderToStaticMarkup(
      await RestaurantPage({
        params: Promise.resolve({ slug: 'chez-sokar-bistrot-paris' }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('Bistrot de Paris');
    expect(html).not.toContain('Un bistrot de quartier imaginé à Lyon');
    expect(html).not.toContain('Bistrot de démonstration');
  });

  it('indique les jours fermés quand les horaires sont renseignés', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue({
      ...restaurant,
      openingHours: [{ day: 'tuesday', open: '12:00', close: '22:00' }],
    });
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const page = await RestaurantPage({
      params: Promise.resolve({ slug: restaurant.slug }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);
    expect(html).toMatch(/Lundi<\/dt><dd>Fermé/);
    expect(html).toMatch(/Mardi<\/dt><dd><span>12:00–22:00/);
    expect(html).toMatch(/Dimanche<\/dt><dd>Fermé/);
  });

  it('signale et désactive la réservation dans l’aperçu local uniquement', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue(restaurant);
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const params = {
      params: Promise.resolve({ slug: restaurant.slug }),
      searchParams: Promise.resolve({ localPreview: '1' }),
    };
    vi.stubEnv('NODE_ENV', 'development');
    try {
      const html = renderToStaticMarkup(await RestaurantPage(params));
      expect(html).toContain('La réservation n’est pas disponible dans cet aperçu local.');
      expect(html).toContain('Réservation indisponible');
      expect(html).not.toContain('href="/book/');
      vi.stubEnv('NODE_ENV', 'production');
      const productionHtml = renderToStaticMarkup(await RestaurantPage(params));
      expect(productionHtml).toContain('href="/book/');
      expect(productionHtml).not.toContain(
        'La réservation n’est pas disponible dans cet aperçu local.',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('présente les coordonnées fictives sans liens vers un téléphone ou une carte', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue(restaurant);
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const page = await RestaurantPage({
      params: Promise.resolve({ slug: 'chez-suppernote-demo' }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);

    expect(html).toMatch(/adresse fictive/i);
    expect(html).toContain('Illustration générée par IA');
    expect(html).not.toContain('tel:+33102030405');
    expect(html).not.toContain('google.com/maps/search');
    expect(html).not.toContain('application/ld+json');
  });

  it('conserve les liens pour un restaurant réel', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue({ ...restaurant, slug: 'bistrot-reel' });
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const page = await RestaurantPage({
      params: Promise.resolve({ slug: 'bistrot-reel' }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);

    expect(html).toContain('tel:+33102030405');
    expect(html).toContain('google.com/maps/search');
  });
});

describe('page restaurant Connect : « aujourd’hui »', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('00:30 à Paris : demande les créneaux du jour de Paris, pas de la veille UTC', async () => {
    vi.setSystemTime(new Date('2026-07-02T22:30:00.000Z')); // 00:30 le 3 à Paris, encore le 2 en UTC

    await render({ timezone: 'Europe/Paris' });

    expect(askedDate()).toBe('2026-07-03');
  });

  it('01:59 à Paris, juste avant 2 h : toujours le jour de Paris', async () => {
    vi.setSystemTime(new Date('2026-07-02T23:59:00.000Z')); // 01:59 le 3 à Paris

    await render({ timezone: 'Europe/Paris' });

    expect(askedDate()).toBe('2026-07-03');
  });

  it('utilise Europe/Paris quand la réponse n’indique pas de fuseau (ancienne réponse en cache)', async () => {
    vi.setSystemTime(new Date('2026-07-02T22:30:00.000Z'));

    await render({ timezone: undefined });

    expect(askedDate()).toBe('2026-07-03');
  });

  it('se cale sur le fuseau du restaurant quand il n’est pas à Paris', async () => {
    vi.setSystemTime(new Date('2026-07-02T22:30:00.000Z')); // encore le 2 à New York

    await render({ timezone: 'America/New_York' });

    expect(askedDate()).toBe('2026-07-02');
  });

  it('en journée, rien ne change : le jour de Paris est le jour UTC', async () => {
    vi.setSystemTime(new Date('2026-07-02T13:00:00.000Z'));

    await render({ timezone: 'Europe/Paris' });

    expect(askedDate()).toBe('2026-07-02');
  });
});

describe('indexabilité des fiches', () => {
  it.each([
    ['chez-suppernote-demo', false],
    ['chez-sokar-demo', false],
    ['chez-sokar-bistrot-paris', false],
    ['chez-sokar', true],
  ])('%s index=%s, sans exclusion par préfixe', async (slug, index) => {
    mocks.fetchPublicRestaurant.mockResolvedValue({ ...restaurant, slug });
    const meta = await generateMetadata({
      params: Promise.resolve({ slug }),
      searchParams: Promise.resolve({}),
    });
    expect(meta.robots).toMatchObject({ index, follow: true, googleBot: { index } });
  });

  it.each([{ preview: '1' }, { testBooking: 'abc' }, { testBooking: '' }, { localPreview: '1' }])(
    'ne permet pas l’indexation des aperçus ni des réservations test (%s)',
    async (searchParams) => {
      mocks.fetchPublicRestaurant.mockResolvedValue(restaurant);
      const meta = await generateMetadata({
        params: Promise.resolve({ slug: restaurant.slug }),
        searchParams: Promise.resolve(searchParams),
      });
      expect(meta.robots).toMatchObject({ index: false, googleBot: { index: false } });
    },
  );

  it('décrit la démo sans la présenter comme un restaurant réel', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue(restaurant);
    const meta = await generateMetadata({
      params: Promise.resolve({ slug: restaurant.slug }),
      searchParams: Promise.resolve({}),
    });
    expect(meta.title).toMatch(/démonstration/i);
    expect(meta.description).toContain('fictif');
    expect(meta.alternates?.canonical).toBe(
      'https://suppernote.com/restaurant/chez-suppernote-demo',
    );
  });
});

describe('parcours de réservation test depuis l’onboarding', () => {
  beforeEach(() => vi.clearAllMocks());

  async function markup(searchParams: Record<string, string | undefined>, slots: unknown[] = []) {
    const { renderToStaticMarkup } = await import('react-dom/server');
    mocks.fetchPublicRestaurant.mockResolvedValue(restaurant);
    mocks.fetchAvailability.mockResolvedValue({ slots });
    const page = await RestaurantPage({
      params: Promise.resolve({ slug: 'chez-suppernote-demo' }),
      searchParams: Promise.resolve(searchParams),
    });
    return renderToStaticMarkup(page);
  }

  const bookHrefs = (html: string) =>
    [...html.matchAll(/href="(\/book\/[^"]+)"/g)].map(([, href]) => href);

  const token = `${'a'.repeat(27)}.${'b'.repeat(43)}`;
  const banner =
    'Réservation test : vous voyez ce que voient vos clients. Les notifications dépendent des options du restaurant ; cette réservation n’apparaîtra pas dans votre planning.';

  it('transmet le jeton à tous les liens de réservation et affiche le bandeau', async () => {
    const html = await markup({ testBooking: token });
    const hrefs = bookHrefs(html);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toContain(`testBooking=${encodeURIComponent(token)}`);
    expect(html).toContain(banner);
    expect(mocks.PageViewTracker).not.toHaveBeenCalled();
  });

  it('reste en mode test avec une valeur mal formée : bandeau et valeur transmise à l’API', async () => {
    const html = await markup({ testBooking: '1' });
    const hrefs = bookHrefs(html);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toContain('testBooking=1');
    expect(html).toContain(banner);
    expect(mocks.PageViewTracker).not.toHaveBeenCalled();
  });

  it.each([
    ['vide', ''],
    ['de plus de 100 caractères', 'a'.repeat(101)],
  ])('refuse une valeur %s sans revenir au parcours réel', async (_label, value) => {
    const html = await markup({ testBooking: value });
    expect(bookHrefs(html).length).toBeGreaterThan(0);
    for (const href of bookHrefs(html)) expect(href).toContain('testBooking=invalid');
    expect(html).toContain(banner);
    expect(mocks.PageViewTracker).not.toHaveBeenCalled();
  });

  it('sans abonnement, le restaurateur essaie quand même son parcours avec son lien', async () => {
    // La fiche de démonstration a sa propre page : un restaurant réel.
    mocks.fetchPublicRestaurant.mockResolvedValue({
      ...restaurant,
      slug: 'bistrot-reel',
      acceptsReservations: false,
    });
    mocks.fetchAvailability.mockResolvedValue({ slots: [{ time: '19:30', available: true }] });
    const open = async (searchParams: Record<string, string>) =>
      renderToStaticMarkup(
        await RestaurantPage({
          params: Promise.resolve({ slug: 'chez-suppernote-demo' }),
          searchParams: Promise.resolve(searchParams),
        }),
      );

    const client = await open({});
    expect(client).toContain('La réservation en ligne est fermée.');
    expect(client).not.toContain('"acceptsReservations":"http');
    expect(mocks.fetchAvailability).not.toHaveBeenCalled();

    const owner = await open({ testBooking: token });
    expect(bookHrefs(owner).length).toBeGreaterThan(0);
    expect(mocks.fetchAvailability.mock.calls[0][1]).toMatchObject({ testBooking: token });
  });

  it('exclut la prévisualisation Connect des visites et des disponibilités vues', async () => {
    await markup({ preview: '1' }, [{ time: '19:30', available: true }]);
    expect(mocks.PageViewTracker).not.toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('ne compte pas l’aperçu des disponibilités en mode test', async () => {
    await markup({ testBooking: token }, [{ time: '19:30', available: true }]);
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('compte l’aperçu des disponibilités hors mode test', async () => {
    await markup({}, [{ time: '19:30', available: true }]);
    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'availability_preview_shown' }),
    );
  });

  it('lie tous les accès au formulaire à la même visite et renouvelle la visite au prochain affichage', async () => {
    const hrefs = bookHrefs(await markup({}, [{ time: '19:30', available: true }]));
    const visit = mocks.PageViewTracker.mock.calls.at(-1)![0];
    expect(visit.connectVisit).toMatch(/^[a-f0-9-]{36}$/);
    expect(hrefs.length).toBeGreaterThan(1);
    for (const href of hrefs) expect(href).toContain('connectVisit=' + visit.connectVisit);
    expect(await markup({})).not.toContain(visit.connectVisit);
  });

  it.each([{ preview: '1' }, { testBooking: token }, { localPreview: '1' }])(
    'ne transmet aucune visite depuis un aperçu ou essai %s',
    async (params) => {
      expect(await markup(params)).not.toContain('connectVisit=');
      expect(mocks.PageViewTracker).not.toHaveBeenCalled();
    },
  );

  it('ne change rien sans le paramètre', async () => {
    const html = await markup({});
    expect(bookHrefs(html).length).toBeGreaterThan(0);
    expect(html).not.toContain('testBooking');
    expect(html).not.toContain('Réservation test');
  });
});

describe('Fiche Signature', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T22:30:00Z'));
    mocks.fetchPublicRestaurant.mockResolvedValue({ ...restaurant, slug: 'bistrot-reel' });
  });
  afterEach(() => vi.useRealTimers());
  async function signature(searchParams: Record<string, string>) {
    return renderToStaticMarkup(
      await RestaurantPage({
        params: Promise.resolve({ slug: 'bistrot-reel' }),
        searchParams: Promise.resolve(searchParams),
      }),
    );
  }

  it('affiche le premier service disponible le lendemain et conserve l’attribution Connect', async () => {
    mocks.fetchAvailability
      .mockResolvedValueOnce({ slots: [] })
      .mockResolvedValueOnce({ slots: [{ time: '11:45', available: true }] });
    const html = await signature({ source: 'instagram' });
    expect(html).toContain('date=2026-12-18&amp;partySize=2&amp;time=11:45');
    expect(html).toContain(
      'utm=instagram&amp;connectVisit=' + mocks.PageViewTracker.mock.calls[0][0].connectVisit,
    );
    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-12-18', partySize: 2 }),
    );
  });
  it('reprend le choix du client sans compter les essais', async () => {
    mocks.fetchAvailability.mockResolvedValue({
      slots: [
        { time: '12:15', available: true },
        { time: '19:45', available: true },
      ],
    });
    const html = await signature({
      date: '2026-12-19',
      partySize: '3',
      time: '19:45',
      testBooking: 'invalid',
    });
    expect(html).toContain(
      'testBooking=invalid&amp;date=2026-12-19&amp;partySize=3&amp;time=19:45',
    );
    expect(html).not.toContain('connectVisit=');
    expect(trackEvent).not.toHaveBeenCalled();
  });
  it('annonce les fermetures et propose le prochain service hors fermeture', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue({
      ...restaurant,
      slug: 'bistrot-reel',
      openingHours: [
        { day: 'friday', open: '12:00', close: '14:30' },
        { day: 'sunday', open: '12:00', close: '14:30' },
      ],
      closures: [{ startDate: '2026-12-18', endDate: '2026-12-19' }],
    });
    mocks.fetchAvailability
      .mockResolvedValueOnce({ slots: [] })
      .mockResolvedValueOnce({ slots: [{ time: '12:00', available: true }] });
    const html = await signature({ preview: '1' });
    expect(html).toContain('Du 18 décembre au 19 décembre inclus');
    expect(html).toContain('date=2026-12-20&amp;partySize=2&amp;time=12:00');
  });
  it('ne décale pas une date demandée sans disponibilité', async () => {
    mocks.fetchAvailability.mockResolvedValue({ slots: [] });
    const html = await signature({ date: '2026-12-19', party: '4', preview: '1' });
    expect(html).toContain('Aucun créneau disponible pour 4 personnes le 19 décembre');
    expect(mocks.fetchAvailability).toHaveBeenCalledWith('bistrot-reel', {
      date: '2026-12-19',
      partySize: 4,
    });
    expect(mocks.fetchAvailability).toHaveBeenCalledTimes(1);
    expect(html).not.toContain('connectVisit=');
  });
});

describe('site publié générique', () => {
  const base = {
    ...restaurant,
    name: 'Maison Test',
    slug: 'maison-test',
    address: { ...restaurant.address, line1: '7 Rue Neuve' },
  };
  function published(extra: Partial<ReturnType<typeof initialDesign>> = {}) {
    return {
      ...initialDesign(base),
      title: 'Maison Test',
      signature: 'Cuisine de saison · Lyon',
      story: 'La cuisine du marché',
      menu: [
        {
          name: 'Carte',
          image: '',
          dishes: [
            { name: 'Plat du jour', description: 'Légumes du marché', price: '18', image: '' },
          ],
        },
      ],
      ...extra,
    };
  }
  async function renderSite(extra: Partial<ReturnType<typeof initialDesign>> = {}) {
    mocks.fetchPublicRestaurant.mockResolvedValue({ ...base, site: published(extra) });
    mocks.fetchAvailability.mockResolvedValue({ slots: [{ time: '19:45', available: true }] });
    return renderToStaticMarkup(
      await RestaurantPage({
        params: Promise.resolve({ slug: 'maison-test' }),
        searchParams: Promise.resolve({ source: 'menu', party: '4', preview: '1' }),
      }),
    );
  }
  it('conserve le créneau et la provenance, sans créer de visite en aperçu', async () => {
    mocks.fetchWidgetRestaurant.mockResolvedValueOnce({ giftCardEnabled: true });
    const html = await renderSite();
    expect(html).toContain('Plat du jour');
    expect(html).toContain('Offrir une carte cadeau');
    expect(html).toContain('/book/maison-test?source=restaurant&amp;utm=menu');
    expect(html).toContain('partySize=4&amp;time=19:45');
    expect(html).not.toContain('connectVisit=');
    expect(html).not.toContain('/restaurant/maison-test/experiences');
  });
  it('laisse la réservation accessible si le widget cadeau ne répond pas', async () => {
    mocks.fetchWidgetRestaurant.mockRejectedValueOnce(new Error('offline'));
    const html = await renderSite();
    expect(html).toContain('Plat du jour');
    expect(html).toContain('/book/maison-test');
    expect(html).not.toContain('Offrir une carte cadeau');
  });
  it('sans site publié, rend la fiche générique standard', async () => {
    mocks.fetchPublicRestaurant.mockResolvedValue({ ...base });
    mocks.fetchAvailability.mockResolvedValue({ slots: [{ time: '19:45', available: true }] });
    const html = renderToStaticMarkup(
      await RestaurantPage({
        params: Promise.resolve({ slug: 'maison-test' }),
        searchParams: Promise.resolve({ source: 'menu', party: '4', preview: '1' }),
      }),
    );
    expect(html).toContain('La maison');
    expect(html).toContain('/book/maison-test');
    expect(html).not.toContain('Plat du jour');
    expect(html).not.toContain('Offrir une carte cadeau');
  });
});

describe('Adresses courtes Connect', () => {
  it('garde le slug de réservation et applique le contenu publié à l’adresse choisie', async () => {
    mocks.fetchWidgetRestaurant.mockResolvedValueOnce(null);
    const base = { ...restaurant, slug: 'bistro-origine' };
    const site = {
      ...initialDesign(base),
      address: 'le-bistro',
      title: 'Maison de quartier',
      story: 'La cuisine du marché',
    };
    mocks.fetchPublicRestaurant.mockResolvedValue({ ...base, site });
    mocks.fetchAvailability.mockResolvedValue({ slots: [{ time: '19:45', available: true }] });
    const props = {
      params: Promise.resolve({ address: 'le-bistro', part: ['reserver'] }),
      searchParams: Promise.resolve({ preview: '1' }),
    };
    const html = renderToStaticMarkup(await ShortPage(props));
    expect(html).toContain('Maison de quartier');
    expect(html).toContain('La cuisine du marché');
    expect(html).toContain('/book/bistro-origine?');
    expect(html).not.toContain('connectVisit=');
    expect((await shortMeta(props)).alternates?.canonical).toBe(
      'https://suppernote.com/r/le-bistro',
    );
  });
  it('rejette les destinations inconnues', async () => {
    await expect(
      ShortPage({
        params: Promise.resolve({ address: 'le-bistro', part: ['inconnu'] }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
