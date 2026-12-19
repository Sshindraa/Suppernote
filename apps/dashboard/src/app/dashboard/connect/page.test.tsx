import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toApiError } from '@/lib/api-error';
import ConnectDashboardPage from './page';
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const mocks = vi.hoisted(() => ({
  orgId: 'org_test',
  siteId: 'org_test',
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ useApi: () => mocks }));
vi.mock('@/features/onboarding/onboarding-guard', () => ({ OnboardingLockBanner: () => null }));

const SETTINGS = {
  restaurantId: 'org_test',
  slug: 'le-bistrot',
  name: 'Le Bistrot',
  connectPublished: false,
  connectAgentic: false,
  connectPublishedAt: null,
  pageUrl: 'https://suppernote.com/restaurant/le-bistrot',
  customDomain: null,
  customDomainStatus: null,
};
const SCORE = {
  score: 50,
  level: 'progress',
  message: 'Bon début',
  items: [],
  missing: [{ key: 'description', label: 'Description', weight: 15, done: false }],
  completed: 2,
  total: 4,
};

function loadSucceeds(
  operator: boolean,
  overrides: Partial<{
    connectPublished: boolean;
    slug: string | null;
    siteUrl: string | null;
    pageUrl: string | null;
  }> = {},
) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === 'admin/access') return { allowed: operator };
    if (path === 'restaurant/onboarding') return { restaurant: { id: 'org_test' } };
    if (path === 'restaurants/org_test/connect') return { ...SETTINGS, ...overrides };
    if (path === 'restaurants/org_test/connect/site')
      return { revision: 0, history: [], published: null, draft: null };
    if (path === 'restaurants/org_test/connect/score') return SCORE;
    return {};
  });
}

describe('ConnectDashboardPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ne montre pas le lien des KPIs du pilote à un restaurateur', async () => {
    loadSucceeds(false);
    render(<ConnectDashboardPage />);
    await screen.findByText('Page publique');
    expect(screen.queryByRole('link', { name: /KPIs pilote/ })).not.toBeInTheDocument();
  });

  it('montre le lien des KPIs du pilote à l’équipe Suppernote', async () => {
    loadSucceeds(true);
    render(<ConnectDashboardPage />);
    expect(await screen.findByRole('link', { name: /KPIs pilote/ })).toHaveAttribute(
      'href',
      '/dashboard/connect/pilot',
    );
  });

  it('explique quoi faire quand l’adresse publique manque, au lieu d’« Erreur 409 »', async () => {
    loadSucceeds(false);
    mocks.patch.mockRejectedValue(
      toApiError(409, { code: 'CONNECT_SLUG_REQUIRED', missing: ['slug'] }),
    );
    render(<ConnectDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publier ma page' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    const message = String(toast.error.mock.calls[0][0]);
    expect(message).toContain('Choisissez d’abord l’adresse publique');
    expect(message).not.toContain('409');
  });

  it('propose de réessayer quand le chargement échoue, avec un message en français', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === 'admin/access') return { allowed: false };
      throw toApiError(404, { error: 'Restaurant not found' });
    });
    render(<ConnectDashboardPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('Restaurant not found');
    expect(alert).toHaveTextContent('Élément introuvable');
    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    await waitFor(() => {
      expect(mocks.get).toHaveBeenCalledWith('restaurants/org_test/connect');
    });
  });

  it('charge les performances à la demande et change de période sans mélanger les résultats', async () => {
    loadSucceeds(false, { connectPublished: true });
    render(<ConnectDashboardPage />);
    const tab = await screen.findByRole('tab', { name: 'Performances' });
    expect(mocks.get).not.toHaveBeenCalledWith('dashboard/connect/stats?days=7');
    const day = {
      date: '2026-12-17',
      visits: 20,
      reservations: 4,
      covers: 11,
      priced: 3,
      confirmedCents: 12500,
      estimatedCents: 4595,
    };
    mocks.get.mockResolvedValueOnce({ ...day, converted: 3, daily: [day] });
    fireEvent.mouseDown(tab, { button: 0 });
    expect(await screen.findByText(/15\s*%/)).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith('dashboard/connect/stats?days=7');
    expect(screen.getByText('11 couverts')).toBeInTheDocument();
    expect(screen.getAllByText(/125,00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/45,95/)).toBeInTheDocument();
    mocks.get.mockResolvedValueOnce({
      ...day,
      visits: 0,
      reservations: 0,
      covers: 0,
      priced: 0,
      converted: 0,
      confirmedCents: 0,
      estimatedCents: 0,
      daily: [],
    });
    fireEvent.click(screen.getByText('30 jours'));
    expect(await screen.findByText('Aucune visite sur cette période')).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith('dashboard/connect/stats?days=30');
    expect(screen.queryByText(/15\s*%/)).toBeNull();
    mocks.get.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByText('Aujourd’hui'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Impossible de charger les performances',
    );
    expect(mocks.get).toHaveBeenCalledWith('dashboard/connect/stats?days=1');
  });

  it('garde les domaines disponibles à la demande et masque le test hors ligne', async () => {
    loadSucceeds(false);
    render(<ConnectDashboardPage />);
    expect(await screen.findByText('Aperçu client')).toBeInTheDocument();
    expect(screen.queryByText('Tester une réservation')).not.toBeInTheDocument();
    expect(screen.queryByText('Domaine personnalisé')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Adresses web'));
    expect(await screen.findByText('Sous-domaine gratuit')).toBeInTheDocument();
    expect(screen.getByText('Domaine personnalisé')).toBeInTheDocument();
  });

  it('permet de choisir un lien avant de publier, sans activer la page', async () => {
    loadSucceeds(false, { slug: null, pageUrl: null });
    mocks.patch.mockResolvedValue({});
    render(<ConnectDashboardPage />);
    const buttons = await screen.findAllByRole('button', { name: 'Choisir mon adresse web' });
    expect(screen.queryByText('Publier ma page')).not.toBeInTheDocument();
    fireEvent.click(buttons[0]);
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: 'mon-restaurant' } });
    fireEvent.click(screen.getByText('Enregistrer'));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('restaurants/org_test/connect', {
        slug: 'mon-restaurant',
      }),
    );
  });

  it('propose le partage et le test uniquement après la publication réussie', async () => {
    loadSucceeds(false);
    mocks.patch.mockResolvedValue({
      exposureSettings: { connectPublishedAt: '2026-01-01T10:00:00Z' },
    });
    render(<ConnectDashboardPage />);
    fireEvent.click(await screen.findByText('Publier ma page'));
    expect(await screen.findByText('En ligne')).toBeInTheDocument();
    expect(screen.getByText('Copier le lien')).toBeInTheDocument();
    expect(screen.getByText('Tester une réservation')).toBeInTheDocument();
    expect(mocks.patch).toHaveBeenCalledWith('restaurants/org_test/connect', {
      connectPublished: true,
    });
  });

  it('demande confirmation avant de retirer une page publiée', async () => {
    loadSucceeds(false, { connectPublished: true });
    render(<ConnectDashboardPage />);
    fireEvent.click(await screen.findByText('Visibilité'));
    fireEvent.click(await screen.findByRole('switch', { name: 'Activer la page publique' }));
    expect(await screen.findByText('Mettre la page hors ligne ?')).toBeInTheDocument();
    expect(mocks.patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Annuler'));
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('valide et enregistre uniquement la description, puis recharge le score', async () => {
    loadSucceeds(false);
    mocks.patch.mockResolvedValue({});
    render(<ConnectDashboardPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Description/ }));
    const input = await screen.findByRole('textbox');
    fireEvent.click(screen.getByText('Enregistrer'));
    expect(screen.getByRole('alert')).toHaveTextContent('20 caractères');
    expect(mocks.patch).not.toHaveBeenCalled();
    const description = 'Cuisine de saison et produits du marché.';
    fireEvent.change(input, { target: { value: description } });
    mocks.get.mockClear();
    fireEvent.click(screen.getByText('Enregistrer'));
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith('restaurants/org_test/connect/score'),
    );
    expect(mocks.patch).toHaveBeenCalledWith('restaurants/org_test/connect', { description });
  });

  it('conserve les actions de partage quand le score est indisponible', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith('/score')) throw new Error();
      return { ...SETTINGS, connectPublished: true };
    });
    render(<ConnectDashboardPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Impossible de charger la fiche');
    expect(screen.getByRole('link', { name: 'Voir la page' })).toHaveAttribute(
      'href',
      SETTINGS.pageUrl,
    );
  });

  it('lance une réservation test depuis la carte dédiée et montre l’erreur', async () => {
    loadSucceeds(false, { connectPublished: true });
    const tab = { opener: 'x' as unknown, location: { href: 'about:blank' }, close: vi.fn() };
    vi.stubGlobal(
      'open',
      vi.fn(() => tab),
    );
    let release: (value: unknown) => void = () => undefined;
    mocks.post.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          release = () =>
            reject(
              toApiError(409, {
                code: 'PAGE_NOT_PUBLISHED',
                error: 'Publiez d’abord votre page pour la tester.',
              }),
            );
          void resolve;
        }),
    );
    render(<ConnectDashboardPage />);
    await screen.findByText('Tester une réservation');

    fireEvent.click(screen.getByRole('button', { name: /tester une réservation/i }));
    expect(screen.getByRole('button', { name: /tester une réservation/i })).toBeDisabled();
    release(null);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Publiez d’abord votre page pour la tester.'),
    );
    expect(mocks.post).toHaveBeenCalledWith('restaurant/test-booking-link');
    expect(tab.close).toHaveBeenCalled();
  });

  it('ne bascule jamais sur une réservation réelle si le mode test est coupé', async () => {
    loadSucceeds(false, { connectPublished: true });
    const tab = { opener: 'x' as unknown, location: { href: 'about:blank' }, close: vi.fn() };
    vi.stubGlobal(
      'open',
      vi.fn(() => tab),
    );
    mocks.post.mockRejectedValue(toApiError(404, { code: 'TEST_BOOKING_DISABLED' }));
    render(<ConnectDashboardPage />);
    await screen.findByText('Tester une réservation');
    expect(screen.queryByText(/rien n’apparaît/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /tester une réservation/i }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Mode test indisponible. Aucune réservation n’a été créée.',
      ),
    );
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe('about:blank');
  });
});

describe('Atelier Connect', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });
  it('isole le brouillon, accepte uniquement l’aperçu attendu puis demande confirmation avant publication', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    loadSucceeds(false, { connectPublished: true, siteUrl: 'https://suppernote.com/r/le-bistrot' });
    mocks.patch
      .mockResolvedValueOnce({ revision: 1 })
      .mockResolvedValueOnce({ revision: 2, at: new Date().toISOString() });
    render(<ConnectDashboardPage />);
    fireEvent.click(await screen.findByText('Modifier mon site'));
    const frame = (await screen.findByTitle('Aperçu interactif du site')) as HTMLIFrameElement;
    const initial = {
      title: 'Bistrot',
      address: 'le-bistrot',
      theme: 'Maison',
      paper: '#ffffff',
      accent: '#262626',
      sections: [],
      hidden: [],
      menu: [],
    };
    const notify = (origin: string) =>
      fireEvent(
        window,
        new MessageEvent('message', {
          source: frame.contentWindow,
          origin,
          data: { type: 'connect:ready', initial },
        }),
      );
    notify('https://example.org');
    expect(screen.getByText('Publier')).toBeDisabled();
    notify('https://suppernote.com');
    fireEvent.click(await screen.findByText('Identité visuelle'));
    fireEvent.change(screen.getByLabelText('Nom affiché'), {
      target: { value: 'Nouvelle maison' },
    });
    await screen.findByText('Brouillon enregistré', {}, { timeout: 3000 });
    expect(mocks.patch).toHaveBeenCalledWith('restaurants/org_test/connect/site', {
      revision: 0,
      publish: false,
      design: { ...initial, title: 'Nouvelle maison' },
    });
    fireEvent.click(screen.getByText('Publier'));
    expect(mocks.patch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Confirmer la publication'));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith(
        'restaurants/org_test/connect/site',
        expect.objectContaining({ revision: 1, publish: true }),
      ),
    );
  });
});
