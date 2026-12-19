import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WidgetIntegrationPage from './page';
import type { Heartbeat, WebsiteCheckResult } from '@/features/widget/website-check';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  orgId: 'org_test_123',
}));

vi.mock('qrcode.react', () => ({
  QRCodeCanvas: ({ value, title }: { value: string; title: string }) => (
    <canvas title={title} data-value={value} />
  ),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({
    orgId: apiMocks.orgId,
    get: apiMocks.get,
    post: apiMocks.post,
  }),
}));

vi.mock('@/features/onboarding/onboarding-guard', () => ({
  OnboardingLockBanner: () => <div data-testid="onboarding-lock-banner" />,
}));

const validSettings = {
  restaurantId: 'resto-1',
  slug: 'chez-suppernote-demo',
  name: 'Chez Suppernote',
  connectPublished: true,
};

async function step(name: string | RegExp) {
  fireEvent.click(await screen.findByRole('button', { name }));
}

const siteUrl = 'https://www.chez-suppernote.fr';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function analysis(overrides: Partial<WebsiteCheckResult> = {}): WebsiteCheckResult {
  return {
    url: siteUrl,
    platform: 'wordpress',
    providers: [],
    bookingLinks: [],
    scriptFound: false,
    slugMatches: null,
    framingBlocked: null,
    heartbeats: [],
    fetchError: null,
    ...overrides,
  };
}

/** Réglages du restaurant et statut d'installation, selon le chemin appelé. */
function mockApi({
  settings = validSettings,
  heartbeats = [],
}: {
  settings?: unknown;
  heartbeats?: Heartbeat[];
} = {}) {
  apiMocks.get.mockImplementation(async (path: string) =>
    path.includes('heartbeats')
      ? { heartbeats }
      : path.includes('widget/stats')
        ? {
            traffic: { visits: 0, converted: 0 },
            reservations: 0,
            covers: 0,
            sources: { qr: 0, website: 0, other: 0 },
            qrBySupport: {},
            priced: 0,
            confirmedCents: 0,
            estimatedCents: 0,
          }
        : settings,
  );
}

describe('WidgetIntegrationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.orgId = 'org_test_123';
    mockApi();
  });

  it('affiche un état de chargement initial (skeletons)', () => {
    apiMocks.get.mockReturnValue(new Promise(() => {})); // pending promise
    const { container } = render(<WidgetIntegrationPage />);

    expect(screen.getByRole('heading', { name: 'Réservations en ligne' })).toBeInTheDocument();
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
  });

  it('affiche le message invitant à sélectionner un restaurant si orgId est absent', async () => {
    apiMocks.orgId = undefined as unknown as string;
    render(<WidgetIntegrationPage />);

    expect(
      await screen.findByText('Sélectionnez un restaurant pour configurer le widget.'),
    ).toBeInTheDocument();
    expect(apiMocks.get).not.toHaveBeenCalled();
  });

  it('charge et affiche le snippet et l’aperçu du widget avec succès', async () => {
    render(<WidgetIntegrationPage />);

    await waitFor(() => {
      expect(apiMocks.get).toHaveBeenCalledWith('restaurants/org_test_123/connect');
    });

    await step('Installation');
    expect(await screen.findByText('Code à intégrer')).toBeInTheDocument();
    expect(screen.getByText('Aperçu client')).toBeInTheDocument();

    const snippetInput = screen.getByLabelText('Code du widget') as HTMLInputElement;
    expect(snippetInput.value).toContain('data-slug="chez-suppernote-demo"');
    expect(snippetInput.value).toContain('/embed.js');

    const iframe = screen.getByTitle('Aperçu du widget Suppernote');
    expect(iframe).toHaveAttribute(
      'src',
      expect.stringContaining('/widget/chez-suppernote-demo?embedded=1'),
    );
  });

  it('affiche une carte d’erreur explicite avec bouton de relance quand l’API échoue', async () => {
    apiMocks.get.mockReset();
    apiMocks.get.mockRejectedValueOnce(
      new Error('Impossible de joindre le serveur API (service indisponible ou hors ligne)'),
    );
    render(<WidgetIntegrationPage />);

    expect(
      await screen.findByText(
        'Impossible de joindre le serveur API (service indisponible ou hors ligne)',
      ),
    ).toBeInTheDocument();

    const retryButton = screen.getByRole('button', { name: /Réessayer/i });
    expect(retryButton).toBeInTheDocument();
    expect(
      screen.queryByText('Aucune donnée disponible pour ce restaurant.'),
    ).not.toBeInTheDocument();
  });

  it('permet de recharger les données en cliquant sur Réessayer après une erreur', async () => {
    apiMocks.get.mockReset();
    apiMocks.get.mockRejectedValueOnce(new Error('Erreur réseau'));
    render(<WidgetIntegrationPage />);

    expect(await screen.findByText('Erreur réseau')).toBeInTheDocument();

    mockApi();
    const retryButton = screen.getByRole('button', { name: /Réessayer/i });
    fireEvent.click(retryButton);

    await step('Installation');
    expect(await screen.findByText('Code à intégrer')).toBeInTheDocument();
    expect(screen.queryByText('Erreur réseau')).not.toBeInTheDocument();
  });

  it('permet de copier le snippet dans le presse-papier', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: {
        writeText: writeTextMock,
      },
    });

    render(<WidgetIntegrationPage />);

    await step('Installation');
    const copyButton = await screen.findByRole('button', { name: /Copier le code/i });
    fireEvent.click(copyButton);

    expect(writeTextMock).toHaveBeenCalledWith(
      expect.stringContaining('data-slug="chez-suppernote-demo"'),
    );
    expect(await screen.findByText('Code copié')).toBeInTheDocument();
  });

  it('donne le lien sans site et vérifie les signaux sans lancer une analyse vide', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<WidgetIntegrationPage />);
    const page = await screen.findByRole('link', { name: 'Voir la page' });
    fireEvent.click(screen.getByRole('button', { name: 'Copier le lien' }));
    expect(writeText).toHaveBeenCalledWith(page.getAttribute('href'));
    expect(await screen.findByText('Lien copié')).toBeInTheDocument();
    await step('Vérification');
    fireEvent.click(screen.getByRole('button', { name: 'Vérifier l’installation' }));
    expect(await screen.findByText(/Aucun signal reçu/)).toBeInTheDocument();
    expect(apiMocks.post).not.toHaveBeenCalled();
    expect(apiMocks.get.mock.calls.filter(([path]) => path.endsWith('heartbeats'))).toHaveLength(2);
  });

  it.each([{ connectPublished: false }, { slug: null }])(
    'oriente vers Connect sans diffuser de lien inutilisable (%o)',
    async (settings) => {
      mockApi({ settings: { ...validSettings, ...settings } });
      render(<WidgetIntegrationPage />);
      expect(await screen.findByRole('link', { name: 'Configurer Connect' })).toHaveAttribute(
        'href',
        '/dashboard/connect',
      );
      expect(screen.queryByRole('button', { name: 'Copier le lien' })).not.toBeInTheDocument();
      expect(screen.queryByTitle('Aperçu du widget Suppernote')).not.toBeInTheDocument();
    },
  );

  it('simule l’ouverture par bouton et garde le format choisi après vérification', async () => {
    mockApi({ settings: { ...validSettings, websiteUrl: siteUrl } });
    apiMocks.post.mockResolvedValue(analysis());
    render(<WidgetIntegrationPage />);
    const choice = await screen.findByRole('button', { name: /Bouton «\sRéserver\s»/ });
    fireEvent.click(choice);
    await step('Installation');
    const mail = screen.getByRole('link', { name: /Transmettre à mon webmaster/ });
    expect(decodeURIComponent(mail.getAttribute('href')!)).toContain('data-mode="modal"');
    fireEvent.click(screen.getByRole('button', { name: 'Réserver une table' }));
    expect(screen.getByTitle('Aperçu du widget Suppernote')).toHaveAttribute(
      'src',
      expect.stringContaining('dashboardPreview=1'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fermer le formulaire' }));
    await step('Vérification');
    fireEvent.click(screen.getByRole('button', { name: 'Vérifier l’installation' }));
    await screen.findByText(/Aucun signal reçu/);
    await step('Format');
    expect(screen.getByRole('button', { name: /Bouton «\sRéserver\s»/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.change(screen.getByLabelText('Adresse de votre site'), {
      target: { value: 'https://autre.fr' },
    });
    expect(screen.queryByText(/Aucun bouton Réserver/)).not.toBeInTheDocument();
  });

  it('guide du format à la vérification avec les couleurs du restaurant', async () => {
    render(<WidgetIntegrationPage />);
    await step('Personnaliser les couleurs');
    await step('Bordeaux');
    const frame = screen.getByTitle('Aperçu du widget Suppernote');
    await waitFor(() =>
      expect(frame.getAttribute('src')).toContain('primary=6e203b&accent=b65e39'),
    );
    expect(screen.getByRole('link', { name: 'Voir la page' }).getAttribute('href')).toContain(
      'primary=6e203b&accent=b65e39',
    );
    await step('Obtenir le code');
    const snippet = screen.getByLabelText('Code du widget') as HTMLTextAreaElement;
    expect(snippet.value).toContain('data-primary="#6e203b" data-accent="#b65e39"');
    const mail = screen.getByRole('link', { name: /Transmettre à mon webmaster/ });
    expect(decodeURIComponent(mail.getAttribute('href')!)).toContain(snippet.value);
    await step('Passer à la vérification');
    expect(screen.getByRole('button', { name: 'Vérifier l’installation' })).toBeEnabled();
    localStorage.clear();
  });

  it('change le QR code et son fichier avec le support, en conservant le lien historique', async () => {
    render(<WidgetIntegrationPage />);
    await step('QR codes');
    expect(screen.queryByRole('button', { name: /^Partenaires/ })).not.toBeInTheDocument();
    function qrUrl(support: string) {
      const canvas = screen.getByTitle('Réserver chez Chez Suppernote · ' + support);
      return new URL(canvas.getAttribute('data-value')!);
    }
    const first = qrUrl('Vitrine');
    expect(first.searchParams.get('source')).toBe('qr_code');
    expect(first.searchParams.get('support')).toBe('vitrine');
    expect(first.searchParams.get('primary')).toBe('1c1917');
    await step(/^Flyers/);
    expect(qrUrl('Flyers').searchParams.get('support')).toBe('flyer');
    expect(screen.getByText('Télécharger le PNG')).toHaveAttribute(
      'download',
      'reservation-chez-suppernote-demo-flyer.png',
    );
    await step(/^Général/);
    expect(qrUrl('Général').searchParams.has('support')).toBe(false);
  });

  it('distingue les ouvertures converties, les réservations et les montants confirmés', async () => {
    apiMocks.get.mockImplementation(async (path: string) =>
      path.includes('stats?days=7')
        ? {
            traffic: { visits: 20, converted: 5 },
            reservations: 4,
            covers: 14,
            sources: { website: 1, qr: 1, other: 2 },
            qrBySupport: {
              menu: {
                reservations: 1,
                covers: 3,
                confirmedCents: 7350,
                priced: 1,
                estimatedCents: 0,
              },
            },
            confirmedCents: 36050,
            estimatedCents: 4200,
            priced: 3,
          }
        : path.includes('heartbeats')
          ? { heartbeats: [] }
          : validSettings,
    );
    render(<WidgetIntegrationPage />);
    expect(await screen.findByText('25 %')).toBeInTheDocument();
    expect(screen.getByText('14 couverts')).toBeInTheDocument();
    expect(screen.getByText('360,50 €')).toBeInTheDocument();
    expect(screen.getByText('+ 42,00 € estimés')).toBeInTheDocument();
    await step('QR codes');
    expect(screen.getByRole('button', { name: /^Menus/ })).toHaveTextContent('73,50 €');
    await step(/^Menus/);
    expect(screen.getByText('3 couverts')).toBeInTheDocument();
  });

  it('affiche l’état vide si les settings sont null sans erreur', async () => {
    mockApi({ settings: null });
    render(<WidgetIntegrationPage />);

    expect(
      await screen.findByText('Aucune donnée disponible pour ce restaurant.'),
    ).toBeInTheDocument();
  });
});

describe('parcours d’installation du widget', () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.orgId = 'org_test_123';
    mockApi({ settings: { ...validSettings, websiteUrl: siteUrl } });
  });

  async function analyseSite(result: WebsiteCheckResult) {
    apiMocks.post.mockResolvedValueOnce(result);
    render(<WidgetIntegrationPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Analyser mon site' }));
    await waitFor(() => expect(apiMocks.post).toHaveBeenCalled());
  }

  it('pré-remplit l’adresse du site et envoie l’analyse à l’API', async () => {
    apiMocks.post.mockResolvedValueOnce(analysis());
    render(<WidgetIntegrationPage />);

    const input = (await screen.findByLabelText('Adresse de votre site')) as HTMLInputElement;
    expect(input.value).toBe(siteUrl);

    fireEvent.click(screen.getByRole('button', { name: 'Analyser mon site' }));

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith('dashboard/website-check', { url: siteUrl });
    });
  });

  it('présélectionne « Garder vos boutons » quand des boutons Réserver existent', async () => {
    await analyseSite(
      analysis({
        bookingLinks: [
          {
            href: 'https://www.chez-suppernote.fr/reserver',
            text: 'Réserver',
            target: 'suppernote',
          },
        ],
      }),
    );

    expect(await screen.findByText('1 bouton Réserver trouvé')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bouton «\sRéserver\s»/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Recommandé')).toBeInTheDocument();
    await step('Installation');
    expect((screen.getByLabelText('Lien de réservation') as HTMLInputElement).value).toMatch(
      /\/widget\/chez-suppernote-demo\?primary=/,
    );
  });

  it('affiche le script « Garder vos boutons » en mode modal', async () => {
    await analyseSite(
      analysis({
        bookingLinks: [
          {
            href: 'https://www.chez-suppernote.fr/reserver',
            text: 'Réserver',
            target: 'suppernote',
          },
        ],
      }),
    );

    await step('Installation');
    const script = await screen.findByText(
      /^<script src="[^"]*\/embed\.js" data-slug="chez-suppernote-demo"(?: data-host="[^"]*")? data-primary="#1c1917" data-accent="#746657" data-mode="modal" defer><\/script>$/,
    );
    expect(script.tagName).toBe('CODE');
  });

  it('garde le snippet formulaire inchangé, sans data-mode', async () => {
    render(<WidgetIntegrationPage />);

    await step('Installation');
    const snippetInput = (await screen.findByLabelText('Code du widget')) as HTMLTextAreaElement;
    expect(snippetInput.value).not.toContain('data-mode');
  });

  it('présélectionne le formulaire quand aucun bouton Réserver n’est trouvé', async () => {
    await analyseSite(analysis());

    expect(
      await screen.findByText('Aucun bouton Réserver trouvé sur cette page.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Formulaire intégré/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByText('Recommandé')).not.toBeInTheDocument();
  });

  it('avertit de retirer un outil concurrent encore présent', async () => {
    await analyseSite(
      analysis({
        bookingLinks: [{ href: 'https://zenchef.com/x', text: 'Réserver', target: 'zenchef' }],
        providers: ['zenchef'],
      }),
    );

    expect(
      await screen.findByText(
        'Retirez l’ancien module Zenchef pour éviter des réservations en double.',
      ),
    ).toBeInTheDocument();
  });

  it('avertit aussi pour SevenRooms, Resy, OpenTable et Guestonline listés dans providers', async () => {
    await analyseSite(
      analysis({ providers: ['sevenrooms', 'Resy', 'opentable', 'guestonline', 'constructor'] }),
    );

    expect(
      await screen.findByText(
        'Retirez l’ancien module SevenRooms pour éviter des réservations en double.',
      ),
    ).toBeInTheDocument();
    for (const name of ['Resy', 'OpenTable', 'Guestonline']) {
      expect(
        screen.getByText(`Retirez l’ancien module ${name} pour éviter des réservations en double.`),
      ).toBeInTheDocument();
    }
    // « constructor » n'est pas un concurrent : seulement les 4 avertissements attendus.
    expect(screen.getAllByText(/Retirez l’ancien module/)).toHaveLength(4);
  });

  it('avertit quand le site bloque l’affichage dans une autre page', async () => {
    await analyseSite(analysis({ framingBlocked: true }));

    expect(
      await screen.findByText(/Votre site empêche d’afficher le formulaire/),
    ).toBeInTheDocument();
  });

  it('affiche les deux questions de secours quand l’analyse échoue', async () => {
    await analyseSite(analysis({ platform: 'unknown', fetchError: 'timeout' }));

    expect(await screen.findByText('Votre site met trop de temps à répondre.')).toBeInTheDocument();
    expect(
      screen.getByText('Avez-vous déjà un bouton Réserver sur votre site ?'),
    ).toBeInTheDocument();
    expect(screen.getByText('Garder ce bouton ou afficher le formulaire ?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Oui' }));

    expect(screen.getByRole('button', { name: /Bouton «\sRéserver\s»/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('vérifie le domaine analysé et signale une fenêtre sans bouton connecté', async () => {
    const signal = {
      origin: new URL(siteUrl).origin,
      mode: 'modal',
      version: '2',
      at: new Date().toISOString(),
      buttons: 0,
    };
    await analyseSite(
      analysis({ heartbeats: [{ ...signal, origin: 'https://autre.fr', buttons: 1 }, signal] }),
    );
    await step('Vérification');
    expect(await screen.findByText(/Reliez au moins un bouton/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vérifier l’installation' })).toBeEnabled();
    expect(screen.queryByText('Détectée')).not.toBeInTheDocument();
  });

  it('signale un widget qui n’a plus été vu depuis plus de 7 jours', async () => {
    mockApi({
      settings: { ...validSettings, websiteUrl: siteUrl },
      heartbeats: [
        {
          origin: 'https://www.chez-suppernote.fr',
          at: new Date(Date.now() - 10 * DAY_MS).toISOString(),
          version: '1',
          mode: 'button',
          buttons: 2,
        },
      ],
    });
    render(<WidgetIntegrationPage />);

    await step('Vérification');
    expect(
      await screen.findByText('Plus vu depuis 10 jours, votre site a peut-être changé.'),
    ).toBeInTheDocument();
  });

  it('affiche l’installation récente avec le nombre de boutons connectés', async () => {
    mockApi({
      settings: { ...validSettings, websiteUrl: siteUrl },
      heartbeats: [
        {
          origin: 'https://www.chez-suppernote.fr',
          at: new Date(Date.now() - 2 * HOUR_MS).toISOString(),
          version: '1',
          mode: 'button',
          buttons: 2,
        },
      ],
    });
    render(<WidgetIntegrationPage />);

    await step('Vérification');
    expect(
      await screen.findByText(
        'Installé sur https://www.chez-suppernote.fr, vu il y a 2 h, 2 boutons connectés.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Vérifier l’installation/ }),
    ).not.toBeInTheDocument();
  });

  it('propose de vérifier l’installation quand aucun signal n’est reçu', async () => {
    apiMocks.post.mockResolvedValue(analysis());
    render(<WidgetIntegrationPage />);

    await step('Vérification');
    expect(await screen.findByText('Widget non détecté')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Vérifier l’installation/ }));

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith('dashboard/website-check', { url: siteUrl });
    });
  });

  it('transmet au webmaster par un mailto sans destinataire, avec le slug', async () => {
    render(<WidgetIntegrationPage />);

    await step('Installation');
    const link = await screen.findByRole('link', { name: /Transmettre à mon webmaster/ });
    const href = link.getAttribute('href') ?? '';
    expect(href.startsWith('mailto:?subject=')).toBe(true);
    expect(decodeURIComponent(href)).toContain('chez-suppernote-demo');
  });
});
