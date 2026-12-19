import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { toApiError } from '@/lib/api-error';
import NewMarketingCampaignPage from './page';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  orgId: 'org_test_123' as string | undefined,
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({
    orgId: apiMocks.orgId,
    get: apiMocks.get,
    post: apiMocks.post,
    patch: apiMocks.patch,
  }),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const segment = {
  id: 'segment-1',
  name: 'Habitués',
  definitionVersion: 1,
  isSystem: false,
  lastCount: 12,
};

const saved = {
  id: 'campaign-1',
  name: 'Relance midi',
  objective: 'Remplir le service',
  channel: 'EMAIL',
  status: 'DRAFT',
  segmentId: 'segment-1',
  subject: 'Une table pour vous',
  bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
  timezone: 'Europe/Paris',
  scheduledAt: null,
  audienceCount: 12,
};

const audience = {
  channel: 'SMS',
  audienceVersion: 1,
  candidateCount: 14,
  eligibleCount: 12,
  excludedByReason: { NO_CONSENT: 2 },
  sample: [{ id: 'customer-1', name: 'Alice', isVip: false, inclusionReason: 'CHANNEL_OPT_IN' }],
};

const campaignPreview = {
  campaign: {
    id: 'campaign-1',
    name: 'Relance midi',
    objective: 'Remplir le service',
    channel: 'SMS',
    status: 'DRAFT',
    subject: null,
    bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
    scheduledAt: null,
    timezone: 'Europe/Paris',
  },
  audience: { captured: 12, eligible: 12, sampleCustomer: 'Alice' },
  render: {
    subject: null,
    body: 'Bonjour Alice https://suppernote.com/marketing/unsubscribe?token=preview',
    usedFallbackCustomer: false,
  },
  usage: {
    category: 'SMS_SEGMENTS',
    unitsPerMessage: 1,
    totalUnits: 12,
    encoding: 'gsm7',
  },
  costEstimate: {
    amount: null,
    currency: 'EUR',
    status: 'NOT_AVAILABLE',
    reason: 'PROVIDER_TARIFF_NOT_RECONCILED',
  },
};

describe('NewMarketingCampaignPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    apiMocks.orgId = 'org_test_123';
    apiMocks.patch.mockResolvedValue({ data: saved });
    apiMocks.get.mockResolvedValue({ data: [segment] });
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/campaigns/audience-preview') return Promise.resolve(audience);
      if (path === 'marketing/campaigns') return Promise.resolve({ data: { id: 'campaign-1' } });
      if (path === 'marketing/campaigns/campaign-1/preview') {
        return Promise.resolve({ data: campaignPreview });
      }
      if (path === 'marketing/campaigns/campaign-1/test') {
        return Promise.resolve({
          data: {
            mode: 'DRY_RUN',
            providerContacted: false,
            recipient: 'MANAGER',
            reason: 'PROVIDER_TEST_NOT_WIRED',
            preview: campaignPreview,
          },
        });
      }
      if (path === 'marketing/campaigns/campaign-1/test-send') {
        return Promise.resolve({ data: { sentTo: 'gerant@example.test' } });
      }
      return Promise.resolve({});
    });
  });

  function click(name: string | RegExp) {
    fireEvent.click(screen.getByRole('button', { name }));
  }

  async function chooseGroup() {
    click(/Présenter la nouvelle carte/);
    click('SMS');
    click('Choisir les clients');
    const choice = await screen.findByRole('radio', { name: 'Habitués' });
    expect(choice).not.toBeChecked();
    fireEvent.click(choice);
    await screen.findByText(/Consentement non recueilli/);
  }

  it('propose un objectif et un aperçu avant de demander des données', () => {
    render(<NewMarketingCampaignPage />);
    expect(screen.getByText('Réserver une table')).toBeVisible();
    expect(screen.getByText(/Bonjour Camille/)).toBeVisible();
    expect(apiMocks.get).not.toHaveBeenCalled();
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it('vérifie les destinataires, crée un brouillon unique et simule sans envoyer', async () => {
    render(<NewMarketingCampaignPage />);
    await chooseGroup();
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/audience-preview', {
      channel: 'SMS',
      segmentId: segment.id,
      sampleLimit: 5,
    });
    expect(screen.getByText(/Exemples de destinataires/)).toHaveTextContent('Alice');
    click('Rédiger le message');
    const body = screen.getByLabelText('Votre message');
    fireEvent.change(body, { target: { value: 'Bonjour «Prénom» !' } });
    click('Vérifier la campagne');
    fireEvent.change(screen.getByLabelText('Nom de la campagne'), {
      target: { value: 'Ma relance' },
    });
    fireEvent.change(screen.getByLabelText('Date indicative'), {
      target: { value: '2027-01-05T18:00' },
    });
    click('Enregistrer le brouillon');
    expect(await screen.findByText(/Bonjour Alice/)).toBeVisible();
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns', {
      channel: 'SMS',
      segmentId: segment.id,
      subject: null,
      timezone: 'Europe/Paris',
      scheduledAt: '2027-01-05T17:00:00.000Z',
      name: 'Ma relance',
      objective: 'Présenter la nouvelle carte',
      bodyTemplate: 'Bonjour {{customer.firstName}} ! STOP : {{unsubscribeUrl}}',
    });
    expect(screen.getByText(/12 segments SMS/)).toHaveTextContent('SMS standard');
    expect(screen.getByText(/Estimation indisponible/)).toBeVisible();
    expect(screen.queryByText('Enregistrer le brouillon')).toBeNull();
    click('Simuler l’envoi');
    expect(await screen.findByText(/Simulation réussie/)).toBeVisible();
    expect(apiMocks.post.mock.calls.map(([url]) => url)).toEqual([
      'marketing/campaigns/audience-preview',
      'marketing/campaigns',
      'marketing/campaigns/campaign-1/preview',
      'marketing/campaigns/campaign-1/test',
    ]);
  });

  it('relance seulement l’aperçu en cas d’échec après création', async () => {
    render(<NewMarketingCampaignPage />);
    await chooseGroup();
    click('Vérification');
    apiMocks.post
      .mockResolvedValueOnce({ data: { id: 'campaign-1' } })
      .mockRejectedValueOnce(new Error());
    click('Enregistrer le brouillon');
    await screen.findByText('Réessayer l’aperçu');
    click('Réessayer l’aperçu');
    expect(await screen.findByText(/Bonjour Alice/)).toBeVisible();
    expect(apiMocks.post.mock.calls.filter(([url]) => url === 'marketing/campaigns')).toHaveLength(
      1,
    );
  });

  it('reprend Companion et impose de compléter le message sans afficher de code', async () => {
    sessionStorage.setItem(
      'sokar:campaign-draft',
      JSON.stringify({
        name: 'Invitation',
        objective: 'Retrouvailles',
        channel: 'EMAIL',
        subject: 'Bienvenue',
        body: 'Bonjour {{ customer.firstName }}, [à compléter] {{ unsubscribeUrl }}',
      }),
    );
    render(<NewMarketingCampaignPage />);
    expect(await screen.findByLabelText('Votre message')).toHaveValue(
      'Bonjour «Prénom», [à compléter]',
    );
    expect(screen.getByLabelText('Objet de l’e-mail')).toHaveValue('Bienvenue');
    expect(screen.getByText(/Remplacez les passages/)).toBeVisible();
    expect(screen.getByText('Vérifier la campagne')).toBeDisabled();
    expect(sessionStorage.getItem('sokar:campaign-draft')).toBeNull();
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it('insère au curseur, conserve le texte par objectif et ajoute la désinscription une seule fois', async () => {
    render(<NewMarketingCampaignPage />);
    await chooseGroup();
    click('Message');
    const input = screen.getByLabelText('Votre message') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Bonjour vous ! {{unsubscribeUrl}}' } });
    input.setSelectionRange(8, 12);
    click('Prénom');
    click('E-mail');
    expect(input).toHaveValue('Bonjour «Prénom» ! ');
    click('Objectif');
    click(/Faire revenir/);
    click(/Présenter la nouvelle/);
    click('Message');
    expect(screen.getByLabelText('Votre message')).toHaveValue('Bonjour «Prénom» ! ');
    click('Clients');
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
    await screen.findByText(/Consentement non recueilli/);
    click('Vérification');
    click('Enregistrer le brouillon');
    await screen.findByText(/Bonjour Alice/);
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/campaigns',
      expect.objectContaining({
        bodyTemplate: 'Bonjour {{customer.firstName}} !\n\n{{unsubscribeUrl}}',
      }),
    );
  });

  it('privilégie les relances pertinentes et conserve les groupes personnalisés et les filtres', async () => {
    apiMocks.get.mockResolvedValueOnce({
      data: [
        { ...segment, id: 'lang', systemKey: 'language_known' },
        { ...segment, id: 'spent', systemKey: 'real_spend' },
        { ...segment, id: 'cancel', systemKey: 'cancelled_without_return' },
        { ...segment, id: 'return', systemKey: 'dormant_90d' },
        { ...segment, id: 'custom', name: 'Tablées du dimanche' },
      ],
    });
    render(<NewMarketingCampaignPage />);
    click(/Faire revenir/);
    click('Clients');
    const dormant = await screen.findByRole('radio', {
      name: /Pas revenus depuis plus de 90 jours/,
    });
    expect(dormant).toBeChecked();
    expect(screen.getByText('Langue renseignée')).not.toBeVisible();
    expect(screen.getByText('Achat enregistré en caisse')).not.toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: /Après une annulation/ }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenLastCalledWith(
        'marketing/campaigns/audience-preview',
        expect.objectContaining({ segmentId: 'cancel' }),
      ),
    );
    fireEvent.click(screen.getByText('Autres groupes et filtres'));
    expect(screen.getByText('Langue renseignée')).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: 'Tablées du dimanche' }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenLastCalledWith(
        'marketing/campaigns/audience-preview',
        expect.objectContaining({ segmentId: 'custom' }),
      ),
    );
    click('Vérification');
    expect(screen.getByText('Tablées du dimanche')).toBeVisible();
  });

  it('distingue un groupe vide des clients injoignables sur le canal choisi', async () => {
    apiMocks.get.mockResolvedValueOnce({
      data: [
        { ...segment, systemKey: 'regulars_365d' },
        { ...segment, id: 'recent', systemKey: 'first_visit_30d', name: 'Première visite récente' },
      ],
    });
    apiMocks.post
      .mockResolvedValueOnce({
        ...audience,
        candidateCount: 0,
        eligibleCount: 0,
        sample: [],
        excludedByReason: {},
      })
      .mockResolvedValueOnce({ ...audience, candidateCount: 2, eligibleCount: 0, sample: [] });
    render(<NewMarketingCampaignPage />);
    click(/Présenter la nouvelle carte/);
    click('Clients');
    expect(await screen.findByText(/Aucun client dans ce groupe/)).toBeVisible();
    expect(screen.getByRole('radio', { name: /Habitués/ })).toBeChecked();
    expect(screen.queryByText('Première visite récente')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Une seule visite ces 30 derniers jours/ }));
    expect(await screen.findByText(/Aucun client ne peut recevoir ce message/)).toBeVisible();
    expect(screen.queryByText(/Aucun client dans ce groupe/)).toBeNull();
  });

  it('propose les clients absents depuis 90 jours et ignore une réponse obsolète', async () => {
    apiMocks.get.mockResolvedValueOnce({
      data: [segment, { ...segment, id: 'return', systemKey: 'dormant_90d' }],
    });
    let resolve!: (value: typeof audience) => void;
    apiMocks.post.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<NewMarketingCampaignPage />);
    click(/Faire revenir/);
    click('Clients');
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/audience-preview', {
        channel: 'EMAIL',
        segmentId: 'return',
        sampleLimit: 5,
      }),
    );
    click('SMS');
    await screen.findByText(/Consentement non recueilli/);
    resolve({ ...audience, eligibleCount: 0 });
    click('Vérification');
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
  });

  it('relie le service et sa date au calcul et au brouillon dédié', async () => {
    const plan = { status: 'PLANNED', freePlaces: 8, emptyPlaces: 5, audience: 10, sends: 9 };
    apiMocks.post
      .mockResolvedValueOnce({ data: plan })
      .mockResolvedValueOnce({ data: plan })
      .mockResolvedValueOnce({ data: { id: 'campaign-1' } });
    render(<NewMarketingCampaignPage />);
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2099-02-14' } });
    click('Voir les destinataires');
    await screen.findByText('8 places disponibles');
    expect(screen.getByText('9')).toBeVisible();
    click('Message');
    const input = screen.getByLabelText('Votre message') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: input.value + ' Merci' } });
    click('Objectif');
    click('Midi');
    click('Vérification');
    await screen.findByText('8 places disponibles');
    click('Enregistrer le brouillon');
    await screen.findByText('Brouillon enregistré');
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/fill-service/preview', {
      date: '2099-02-14',
      service: 'midi',
      channel: 'EMAIL',
    });
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/fill-service',
      expect.objectContaining({
        date: '2099-02-14',
        service: 'midi',
        bodyTemplate: expect.stringMatching(
          /déjeuner du [^,]*14 février[\s\S]*Merci[\s\S]*unsubscribeUrl/,
        ),
      }),
    );
    expect(apiMocks.get).not.toHaveBeenCalled();
  });

  it('bloque un service fermé', async () => {
    apiMocks.post.mockResolvedValueOnce({ data: { status: 'SERVICE_CLOSED' } });
    render(<NewMarketingCampaignPage />);
    click('Vérification');
    await screen.findByText(/fermé pour ce service/);
    expect(screen.getByText('Enregistrer le brouillon')).toBeDisabled();
  });

  it('laisse rédiger sans API et propose de réessayer', async () => {
    apiMocks.get.mockRejectedValueOnce(new Error('offline'));
    render(<NewMarketingCampaignPage />);
    click(/Écrire un message libre/);
    click('Clients');
    await screen.findByText('Réessayer');
    click('Rédiger le message');
    fireEvent.change(screen.getByLabelText('Votre message'), { target: { value: 'Bienvenue' } });
    click('Clients');
    click('Réessayer');
    await screen.findByRole('radio', { name: 'Habitués' });
    click('Message');
    expect(screen.getByLabelText('Votre message')).toHaveValue('Bienvenue');
  });

  it('gère un établissement sans groupe', async () => {
    apiMocks.get.mockResolvedValueOnce({ data: [] });
    render(<NewMarketingCampaignPage />);
    click(/Écrire un message libre/);
    click('Vérification');
    expect(await screen.findByText('Gérer les groupes')).toHaveAttribute(
      'href',
      '/dashboard/marketing/segments',
    );
    expect(screen.getByText('Enregistrer le brouillon')).toBeDisabled();
  });

  it('explique le refus de formule sans code technique', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<NewMarketingCampaignPage />);
    click(/Écrire un message libre/);
    click('Clients');
    expect(
      await screen.findByText('Cette fonctionnalité n’est pas incluse dans votre formule.'),
    ).toBeVisible();
    expect(screen.queryByText('CAPABILITY_NOT_INCLUDED')).toBeNull();
  });

  it('permet un choix explicite de groupe quand le calcul des places échoue', async () => {
    apiMocks.post.mockRejectedValueOnce(new Error('offline'));
    render(<NewMarketingCampaignPage />);
    click('Message');
    fireEvent.change(screen.getByLabelText('Votre message'), {
      target: { value: 'Invitation spéciale' },
    });
    click('Clients');
    await screen.findByText(/Choisir un groupe sans vérifier/);
    click(/Choisir un groupe sans vérifier/);
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
    await screen.findByText(/Consentement non recueilli/);
    click('Vérification');
    expect(screen.getByText(/Groupe choisi manuellement/)).toBeVisible();
    click('Enregistrer le brouillon');
    await screen.findByText('Brouillon enregistré');
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/campaigns',
      expect.objectContaining({
        segmentId: segment.id,
        bodyTemplate: expect.stringContaining('Invitation spéciale'),
      }),
    );
    expect(apiMocks.post.mock.calls.some(([url]) => url === 'marketing/fill-service')).toBe(false);
  });

  it('bloque un champ incomplet et un message trop long même en accès direct à la vérification', async () => {
    render(<NewMarketingCampaignPage />);
    await chooseGroup();
    click('Message');
    const input = screen.getByLabelText('Votre message');
    fireEvent.change(input, { target: { value: 'Bonjour «Prénom' } });
    expect(screen.getByText(/Vérifiez les champs/)).toBeVisible();
    fireEvent.change(input, { target: { value: 'A'.repeat(918) } });
    click('Vérification');
    expect(screen.getByText(/Votre message est trop long/)).toBeVisible();
    expect(screen.getByText('Enregistrer le brouillon')).toBeDisabled();
  });

  // ─── Scénarios repris de main (#885) dans le parcours en quatre étapes ───

  async function chooseCustomGroup(channel = 'E-mail') {
    click(/Écrire un message libre/);
    if (channel !== 'E-mail') click(channel);
    click('Choisir les clients');
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
    await screen.findByText(/Consentement non recueilli/);
  }

  it('charge les segments et contrôle l’audience avec exclusions', async () => {
    render(<NewMarketingCampaignPage />);

    expect(await screen.findByRole('heading', { name: 'Nouvelle campagne' })).toBeInTheDocument();
    await chooseCustomGroup();

    expect(await screen.findByText('Clients candidats')).toBeInTheDocument();
    expect(screen.getByText('12', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Consentement non recueilli')).toBeInTheDocument();
    expect(screen.queryByText('NO_CONSENT')).toBeNull();
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/campaigns/audience-preview',
      expect.objectContaining({ channel: 'EMAIL', segmentId: 'segment-1', sampleLimit: 5 }),
    );
  });

  async function fillRequiredFields() {
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });
    await chooseCustomGroup();
    click('Rédiger le message');
    fireEvent.change(screen.getByLabelText('Votre message'), {
      target: { value: 'Bonjour «Prénom», une table pour vous' },
    });
    fireEvent.change(screen.getByPlaceholderText('Une invitation à découvrir notre carte'), {
      target: { value: 'Une table pour vous' },
    });
    click('Vérifier la campagne');
    fireEvent.change(screen.getByPlaceholderText('Relance déjeuner de septembre'), {
      target: { value: 'Relance midi' },
    });
    fireEvent.change(screen.getByPlaceholderText('Remplir le service du midi'), {
      target: { value: 'Remplir le service' },
    });
  }

  it('crée le brouillon puis charge le rendu serveur et les unités', async () => {
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/campaigns/audience-preview') return Promise.resolve(audience);
      if (path === 'marketing/campaigns') return Promise.resolve({ data: saved });
      if (path === 'marketing/campaigns/campaign-1/preview') {
        return Promise.resolve({ data: campaignPreview });
      }
      return Promise.resolve({});
    });
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();
    click('Enregistrer le brouillon');

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'marketing/campaigns',
        expect.objectContaining({
          name: 'Relance midi',
          objective: 'Remplir le service',
          segmentId: 'segment-1',
          channel: 'EMAIL',
        }),
      ),
    );
    expect(await screen.findByText(/Bonjour Alice/)).toBeInTheDocument();
    expect(screen.getByText(/12 segments SMS/)).toBeInTheDocument();
    expect(screen.getByText(/estimation indisponible/i)).toBeInTheDocument();
    expect(screen.queryByText(/PROVIDER_TARIFF_NOT_RECONCILED/)).toBeNull();
    expect(screen.queryByText(/campaign-1/)).toBeNull();
    expect(screen.getByText('SMS standard')).toBeInTheDocument();
  });

  it('reprend le brouillon de Companion, sans toucher au segment', async () => {
    window.sessionStorage.setItem(
      'sokar:campaign-draft',
      JSON.stringify({
        channel: 'SMS',
        name: 'Relance midi',
        objective: 'Remplir le service',
        body: 'Il reste des tables ce midi. {{unsubscribeUrl}}',
      }),
    );
    render(<NewMarketingCampaignPage />);

    await screen.findByRole('heading', { name: 'Nouvelle campagne' });
    expect(await screen.findByRole('textbox', { name: /message/i })).toHaveValue(
      'Il reste des tables ce midi.',
    );
    click('Vérification');
    expect(screen.getByPlaceholderText('Relance déjeuner de septembre')).toHaveValue(
      'Relance midi',
    );
    expect(screen.getByPlaceholderText('Remplir le service du midi')).toHaveValue(
      'Remplir le service',
    );
    expect(window.sessionStorage.getItem('sokar:campaign-draft')).toBeNull();
  });

  it('refuse l’envoi tant que le texte contient le repère à compléter, sans appeler l’API', async () => {
    window.sessionStorage.setItem(
      'sokar:campaign-draft',
      JSON.stringify({
        channel: 'SMS',
        name: 'Relance midi',
        objective: 'Remplir le service',
        body: 'Votre table est prête à [à compléter]. {{unsubscribeUrl}}',
      }),
    );
    render(<NewMarketingCampaignPage />);
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });

    await screen.findByRole('textbox', { name: /message/i });
    click('Vérification');

    expect(await screen.findByRole('alert')).toHaveTextContent('crochets');
    expect(screen.getByText('Enregistrer le brouillon')).toBeDisabled();
    expect(
      apiMocks.post.mock.calls.filter(([path]) => path === 'marketing/campaigns'),
    ).toHaveLength(0);
  });

  it.each([
    'Table à [heure à compléter]. {{unsubscribeUrl}}',
    'Ce soir, [table disponible : à vérifier]. {{unsubscribeUrl}}',
  ])('refuse tout passage entre crochets : %s', async (body) => {
    window.sessionStorage.setItem(
      'sokar:campaign-draft',
      JSON.stringify({
        channel: 'SMS',
        name: 'Relance midi',
        objective: 'Remplir le service',
        body,
      }),
    );
    render(<NewMarketingCampaignPage />);
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });

    await screen.findByRole('textbox', { name: /message/i });
    click('Vérification');

    expect(await screen.findByRole('alert')).toHaveTextContent('crochets');
    expect(screen.getByText('Enregistrer le brouillon')).toBeDisabled();
    expect(
      apiMocks.post.mock.calls.filter(([path]) => path === 'marketing/campaigns'),
    ).toHaveLength(0);
  });

  it('après la création, enregistre la même campagne au lieu d’en créer une seconde', async () => {
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/campaigns/audience-preview') return Promise.resolve(audience);
      if (path === 'marketing/campaigns') return Promise.resolve({ data: saved });
      if (path === 'marketing/campaigns/campaign-1/preview') {
        return Promise.resolve({ data: campaignPreview });
      }
      return Promise.resolve({});
    });
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();
    click('Enregistrer le brouillon');
    await screen.findByText(/Bonjour Alice/);

    fireEvent.change(screen.getByPlaceholderText('Relance déjeuner de septembre'), {
      target: { value: 'Relance corrigée' },
    });
    // Le texte affiché n'est plus celui qui partirait.
    expect(screen.getByRole('button', { name: 'Envoyer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'M’envoyer un test' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer et prévisualiser' }));

    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith(
        'marketing/campaigns/campaign-1',
        expect.objectContaining({ name: 'Relance corrigée' }),
      ),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Envoyer' })).toBeEnabled());
    expect(
      apiMocks.post.mock.calls.filter(([path]) => path === 'marketing/campaigns'),
    ).toHaveLength(1);
  });

  it('envoie un vrai test au gérant et dit à quelle adresse', async () => {
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/campaigns/audience-preview') return Promise.resolve(audience);
      if (path === 'marketing/campaigns') return Promise.resolve({ data: saved });
      if (path === 'marketing/campaigns/campaign-1/preview') {
        return Promise.resolve({ data: campaignPreview });
      }
      if (path === 'marketing/campaigns/campaign-1/test-send') {
        return Promise.resolve({ data: { sentTo: 'gerant@example.test' } });
      }
      return Promise.resolve({});
    });
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();
    click('Enregistrer le brouillon');
    fireEvent.click(await screen.findByRole('button', { name: 'M’envoyer un test' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Test envoyé à gerant@example.test.'),
    );
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/test-send');
  });

  it('rouvre une campagne de remplissage sans laisser changer ses destinataires', async () => {
    window.history.replaceState(null, '', '?id=campaign-1');
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data: path === 'marketing/campaigns/campaign-1' ? { ...saved, segmentId: null } : [segment],
      }),
    );
    render(<NewMarketingCampaignPage />);

    expect(await screen.findByRole('heading', { name: 'Modifier la campagne' })).toBeVisible();
    expect(screen.getByLabelText('Canal')).toBeDisabled();
    expect(screen.getByLabelText('Segment')).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Envoyer' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer et prévisualiser' }));
    await waitFor(() => expect(apiMocks.patch).toHaveBeenCalled());
    expect(apiMocks.patch.mock.calls[0]![1]).not.toHaveProperty('segmentId');
    expect(apiMocks.patch.mock.calls[0]![1]).not.toHaveProperty('channel');
  });

  it('si l’aperçu échoue après la création, propose de relancer l’aperçu sans recréer', async () => {
    let previewCalls = 0;
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/campaigns/audience-preview') return Promise.resolve(audience);
      if (path === 'marketing/campaigns') return Promise.resolve({ data: saved });
      if (path === 'marketing/campaigns/campaign-1/preview') {
        previewCalls += 1;
        return previewCalls === 1
          ? Promise.reject(toApiError(503, {}))
          : Promise.resolve({ data: campaignPreview });
      }
      return Promise.resolve({});
    });
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();

    click('Enregistrer le brouillon');
    expect(
      await screen.findByText(/Campagne enregistrée, mais l’aperçu n’a pas pu être généré/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Impossible de créer cette campagne.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Réessayer l’aperçu/ }));
    expect(await screen.findByText(/Bonjour Alice/)).toBeInTheDocument();
    expect(
      apiMocks.post.mock.calls.filter(([path]) => path === 'marketing/campaigns'),
    ).toHaveLength(1);
  });

  it('ajoute le lien de désinscription au message, sans doublon', async () => {
    render(<NewMarketingCampaignPage />);
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });
    await chooseCustomGroup();
    click('Rédiger le message');
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
      target: { value: 'Bonjour à tous {{unsubscribeUrl}}' },
    });
    fireEvent.change(screen.getByPlaceholderText('Une invitation à découvrir notre carte'), {
      target: { value: 'Une table pour vous' },
    });
    click('Vérifier la campagne');
    fireEvent.change(screen.getByPlaceholderText('Relance déjeuner de septembre'), {
      target: { value: 'Relance midi' },
    });
    fireEvent.change(screen.getByPlaceholderText('Remplir le service du midi'), {
      target: { value: 'Remplir le service' },
    });
    click('Enregistrer le brouillon');

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'marketing/campaigns',
        expect.objectContaining({ bodyTemplate: 'Bonjour à tous\n\n{{unsubscribeUrl}}' }),
      ),
    );
  });

  it('garde le message rédigé quand on change de canal', async () => {
    render(<NewMarketingCampaignPage />);
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });
    click(/Écrire un message libre/);
    click('Choisir les clients');
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
    await screen.findByText(/Consentement non recueilli/);
    click('Rédiger le message');

    const message = screen.getByLabelText('Votre message');
    fireEvent.change(message, { target: { value: 'Mon texte' } });
    fireEvent.click(screen.getByRole('button', { name: 'WhatsApp' }));

    expect(screen.getByLabelText('Votre message')).toHaveValue('Mon texte');
  });

  it('propose de réessayer quand les segments ne se chargent pas', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(503, {}));
    render(<NewMarketingCampaignPage />);
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });
    click(/Écrire un message libre/);
    click('Clients');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('momentanément indisponible');

    apiMocks.get.mockResolvedValueOnce({ data: [segment] });
    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
    await screen.findByText(/Consentement non recueilli/);
    click('Rédiger le message');
    fireEvent.change(screen.getByLabelText('Votre message'), { target: { value: 'Bonjour' } });
    fireEvent.change(screen.getByPlaceholderText('Une invitation à découvrir notre carte'), {
      target: { value: 'Une table pour vous' },
    });
    click('Vérifier la campagne');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Enregistrer le brouillon' })).not.toBeDisabled(),
    );
  });

  it('affiche le refus de formule sans code technique', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<NewMarketingCampaignPage />);
    await screen.findByRole('heading', { name: 'Nouvelle campagne' });
    click(/Écrire un message libre/);
    click('Clients');

    expect(
      await screen.findByText('Cette fonctionnalité n’est pas incluse dans votre formule.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('CAPABILITY_NOT_INCLUDED')).toBeNull();
  });
});
