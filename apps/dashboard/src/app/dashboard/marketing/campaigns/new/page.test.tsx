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

vi.mock('@/lib/use-capabilities', () => ({
  useCapabilities: () => ({ 'audience.signup': true }),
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
// SMS et WhatsApp sont masqués à l’écran : on les rouvre ici pour garder leur code testé.
vi.mock('../../offered-channels', () => ({
  channelChoices: () => ['EMAIL', 'SMS', 'WHATSAPP'],
}));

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

const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i + 1}`);

/** Aperçu des destinataires d'un groupe choisi à la main. */
const groupPreview = {
  advice: { send: true, blocking: false, code: 'OK', message: '' },
  timeZone: 'Europe/Paris',
  groups: [
    {
      key: 'GROUPE_CHOISI',
      label: 'Votre groupe',
      interest: 'INCONNU',
      recommended: true,
      ids: ids(12),
    },
  ],
  excluded: [{ key: 'NO_CONSENT', label: 'N’ont pas donné leur accord', count: 2 }],
  limits: [],
  holdout: 0,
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
      if (path === 'marketing/recipients/preview') return Promise.resolve({ data: groupPreview });
      if (path === 'marketing/recipients/draft') {
        return Promise.resolve({ data: { id: 'campaign-1', status: 'DRAFT', audienceCount: 12 } });
      }
      if (path === 'marketing/campaigns/campaign-1/preview') {
        return Promise.resolve({ data: campaignPreview });
      }
      if (path === 'marketing/campaigns/campaign-1/test-send') {
        return Promise.resolve({ data: { sentTo: 'gerant@example.test' } });
      }
      return Promise.resolve({});
    });
  });

  const chosen = () => screen.findByText('clients sélectionnés');
  const calls = (path: string) => apiMocks.post.mock.calls.filter(([url]) => url === path);

  function click(name: string | RegExp) {
    fireEvent.click(screen.getByRole('button', { name }));
  }

  async function chooseGroup() {
    click(/Annoncer une occasion/);
    click('SMS');
    click('Choisir les clients');
    click('Choisir un groupe moi-même');
    const choice = await screen.findByRole('radio', { name: 'Habitués' });
    expect(choice).not.toBeChecked();
    fireEvent.click(choice);
    await chosen();
  }

  it('depuis « Abonnés », il reste à écrire : ni réservation, ni clients, ni autre canal', async () => {
    window.history.replaceState(null, '', '/dashboard/marketing/campaigns/new?pour=abonnes');
    render(<NewMarketingCampaignPage />);

    const message = await screen.findByLabelText('Votre message');
    expect(message).toHaveValue('');
    expect(message).toHaveAttribute('placeholder', 'Écrivez vos nouvelles…');
    expect(screen.queryByRole('button', { name: /Prénom/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Mode de contact' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'marketing/recipients/preview',
        expect.objectContaining({ goal: 'subscribers', channel: 'EMAIL' }),
      ),
    );
  });

  it('propose un objectif et un aperçu avant de demander des données', () => {
    render(<NewMarketingCampaignPage />);
    const mail = screen.getByTitle('Aperçu de l’e-mail').getAttribute('srcdoc');
    expect(mail).toContain('Réserver une table');
    expect(mail).toContain('Bonjour Camille');
    expect(apiMocks.get).not.toHaveBeenCalled();
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it('vérifie les destinataires et crée un brouillon unique sans envoyer', async () => {
    render(<NewMarketingCampaignPage />);
    await chooseGroup();
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/recipients/preview', {
      goal: 'group',
      channel: 'SMS',
      segmentId: segment.id,
    });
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
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    click('Enregistrer le brouillon');
    expect(await screen.findByText(/Bonjour Alice/)).toBeVisible();
    // La date indicative part avec le brouillon et sert à juger la sélection ; rien n’est envoyé.
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/recipients/draft', {
      goal: 'group',
      channel: 'SMS',
      segmentId: segment.id,
      sendAt: '2027-01-05T17:00:00.000Z',
      recipients: ids(12),
      subject: null,
      timezone: 'Europe/Paris',
      scheduledAt: '2027-01-05T17:00:00.000Z',
      name: 'Ma relance',
      objective: 'Annoncer une occasion',
      bodyTemplate: 'Bonjour {{customer.firstName}} ! STOP : {{unsubscribeUrl}}',
    });
    expect(screen.getByText(/12 segments SMS/)).toHaveTextContent('SMS standard');
    expect(screen.getByText(/Estimation indisponible/)).toBeVisible();
    expect(screen.queryByText('Enregistrer le brouillon')).toBeNull();
    expect(
      apiMocks.post.mock.calls.map(([url]) => url).filter((url) => !/preview$/.test(url)),
    ).toEqual(['marketing/recipients/draft']);
  });

  it('relance seulement l’aperçu en cas d’échec après création', async () => {
    render(<NewMarketingCampaignPage />);
    await chooseGroup();
    click('Vérification');
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    apiMocks.post
      .mockResolvedValueOnce({ data: { id: 'campaign-1' } })
      .mockRejectedValueOnce(new Error());
    click('Enregistrer le brouillon');
    await screen.findByText('Réessayer l’aperçu');
    click('Réessayer l’aperçu');
    expect(await screen.findByText(/Bonjour Alice/)).toBeVisible();
    expect(calls('marketing/recipients/draft')).toHaveLength(1);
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
    click(/Annoncer une occasion/);
    click('Message');
    expect(screen.getByLabelText('Votre message')).toHaveValue('Bonjour «Prénom» ! ');
    click('Clients');
    click('Choisir un groupe moi-même');
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
    await chosen();
    click('Vérification');
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    click('Enregistrer le brouillon');
    await screen.findByText(/Bonjour Alice/);
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/recipients/draft',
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
    click('Choisir un groupe moi-même');
    const dormant = await screen.findByRole('radio', {
      name: /Sans réservation depuis plus de 90 jours/,
    });
    expect(dormant).toBeChecked();
    expect(screen.getByText('Langue renseignée')).not.toBeVisible();
    expect(screen.getByText('Achat enregistré en caisse')).not.toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: /Après une annulation/ }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenLastCalledWith(
        'marketing/recipients/preview',
        expect.objectContaining({ segmentId: 'cancel' }),
      ),
    );
    fireEvent.click(screen.getByText('Autres groupes et filtres'));
    expect(screen.getByText('Langue renseignée')).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: 'Tablées du dimanche' }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenLastCalledWith(
        'marketing/recipients/preview',
        expect.objectContaining({ segmentId: 'custom' }),
      ),
    );
    click('Vérification');
    expect(await screen.findByText(/^Tablées du dimanche · 12 clients/)).toBeVisible();
  });

  it('dit pourquoi personne ne recevrait rien et refuse le brouillon', async () => {
    apiMocks.post.mockResolvedValue({
      data: {
        ...groupPreview,
        advice: {
          send: false,
          blocking: true,
          code: 'NO_CONTACT',
          message: 'Aucun client dans ce groupe pour le moment.',
        },
        groups: [],
        excluded: [],
      },
    });
    render(<NewMarketingCampaignPage />);
    await chooseEmptyGroup();
    expect(await screen.findByText('Aucun client dans ce groupe pour le moment.')).toBeVisible();
    click('Vérification');
    expect(screen.getByText('Enregistrer le brouillon')).toBeDisabled();
  });

  async function chooseEmptyGroup() {
    click(/Annoncer une occasion/);
    click('Clients');
    click('Choisir un groupe moi-même');
    fireEvent.click(await screen.findByRole('radio', { name: 'Habitués' }));
  }

  it('propose les clients absents depuis 90 jours et ignore une réponse obsolète', async () => {
    apiMocks.get.mockResolvedValueOnce({
      data: [segment, { ...segment, id: 'return', systemKey: 'dormant_90d' }],
    });
    let resolve!: (value: unknown) => void;
    apiMocks.post.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<NewMarketingCampaignPage />);
    click(/Faire revenir/);
    click('Clients');
    click('Choisir un groupe moi-même');
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('marketing/recipients/preview', {
        goal: 'group',
        channel: 'EMAIL',
        segmentId: 'return',
      }),
    );
    click('SMS');
    await chosen();
    resolve({ data: { ...groupPreview, groups: [] } });
    click('Vérification');
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
  });

  const person = (id: string, name: string) => ({ id, name, fact: '2 visites le jeudi soir' });
  const selectionPreview = {
    advice: { send: true, blocking: false, code: 'OK', message: '' },
    timeZone: 'Europe/Paris',
    groups: [
      {
        key: 'CRENEAU',
        label: 'Habitués du jeudi soir',
        interest: 'OBSERVE',
        recommended: true,
        ids: ['c1', 'c2'],
      },
      {
        key: 'AUTRE_MOMENT',
        label: 'Viennent plutôt à d’autres moments',
        interest: 'POSSIBLE',
        recommended: false,
        ids: ['c3', 'c4', 'c5'],
      },
    ],
    excluded: [{ key: 'ALREADY_BOOKED', label: 'Ont déjà réservé', count: 12 }],
    limits: [],
    holdout: 0,
  };
  const selectionApi =
    (preview: () => unknown) => (path: string, body?: { search?: string; offset?: number }) => {
      if (path === 'marketing/recipients/preview') return Promise.resolve({ data: preview() });
      if (path === 'marketing/recipients/draft') {
        return Promise.resolve({ data: { id: 'campaign-1', status: 'DRAFT', audienceCount: 4 } });
      }
      if (path === 'marketing/recipients/people') {
        const people = body?.search
          ? [person('c130', 'Zoé')]
          : body?.offset
            ? [person('c51', 'Yann')]
            : [person('c1', 'Alice'), person('c2', 'Bruno')];
        return Promise.resolve({ data: { total: body?.search ? 1 : 51, people } });
      }
      return Promise.resolve({});
    };
  const total = () => screen.getByText(/clients? sélectionnés?$/).parentElement;

  async function openService() {
    render(<NewMarketingCampaignPage />);
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2099-02-14' } });
    click('Midi');
    click('Voir les destinataires');
    await chosen();
  }

  it('prépare les destinataires du service et enregistre ce que le gérant garde', async () => {
    apiMocks.post.mockImplementation(selectionApi(() => selectionPreview));
    await openService();
    expect(screen.getByText('Groupe principal : Habitués du jeudi soir.')).toBeVisible();
    expect(screen.getByText('12 ont déjà réservé.')).toBeVisible();
    fireEvent.click(screen.getByText('Voir la sélection'));
    fireEvent.click(screen.getByRole('checkbox', { name: /d’autres moments/ }));
    fireEvent.click(screen.getAllByText('Voir les clients')[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer Bruno' }));
    expect(total()).toHaveTextContent('4 clients');
    click('Vérification');
    expect(screen.getByText('4 clients sélectionnés')).toBeVisible();
    click('Enregistrer le brouillon');
    await screen.findByText('Brouillon enregistré');
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/recipients/draft',
      expect.objectContaining({
        goal: 'service',
        target: { date: '2099-02-14', service: 'midi' },
        recipients: ['c1', 'c3', 'c4', 'c5'],
        scheduledAt: null,
        bodyTemplate: expect.stringContaining('unsubscribeUrl'),
      }),
    );
    // Réenregistrer modifie la même campagne, sans en créer une seconde.
    click('Enregistrer et prévisualiser');
    await waitFor(() => expect(apiMocks.patch).toHaveBeenCalled());
    expect(apiMocks.patch.mock.calls[0]![1]).not.toHaveProperty('segmentId');
    expect(calls('marketing/recipients/draft')).toHaveLength(1);
    expect(apiMocks.get).not.toHaveBeenCalledWith('marketing/segments');
  });

  it('garde un client retiré après un changement de date, d’heure et une erreur réseau', async () => {
    let preview = selectionPreview;
    apiMocks.post.mockImplementation(selectionApi(() => preview));
    await openService();
    fireEvent.click(screen.getByText('Voir la sélection'));
    fireEvent.click(screen.getAllByText('Voir les clients')[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer Bruno' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /d’autres moments/ }));
    expect(total()).toHaveTextContent('4 clients');

    // Autre date : le groupe coché à la main a disparu, un nouveau client est apparu.
    preview = {
      ...selectionPreview,
      groups: [{ ...selectionPreview.groups[0]!, ids: ['c1', 'c2', 'c9'] }],
    };
    click('Objectif');
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2099-02-21' } });
    click('Clients');
    await chosen();
    expect(total()).toHaveTextContent('2 clients');
    expect(screen.getByText(/recalculée : 1 client de plus, 3 clients de moins/)).toBeVisible();
    expect(screen.getByText('Le client que vous avez retiré reste écarté.')).toBeVisible();
    expect(
      screen.getByText(/Votre choix sur « Viennent plutôt à d’autres moments »/),
    ).toBeVisible();

    // Heure indicative, puis coupure réseau et nouvel essai.
    apiMocks.post.mockRejectedValueOnce(new Error('offline'));
    click('Vérification');
    fireEvent.change(screen.getByLabelText('Date indicative'), {
      target: { value: '2099-02-20T11:00' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText(/Le client que vous avez retiré/)).toBeVisible();
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    click('Enregistrer le brouillon');
    await screen.findByText('Brouillon enregistré');
    expect(calls('marketing/recipients/draft')[0]![1]).toMatchObject({
      recipients: ['c1', 'c9'],
      sendAt: '2099-02-20T10:00:00.000Z',
      scheduledAt: '2099-02-20T10:00:00.000Z',
    });
  });

  it('retrouve un client par son nom ou page par page, et le retire', async () => {
    apiMocks.post.mockImplementation(selectionApi(() => selectionPreview));
    await openService();
    fireEvent.click(screen.getByText('Voir la sélection'));
    fireEvent.click(screen.getAllByText('Voir les clients')[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Voir plus (2 sur 51)' }));
    expect(await screen.findByText('Yann')).toBeVisible();
    expect(screen.getByText('Alice')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Rechercher un client'), { target: { value: 'zo' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer Zoé' }));
    expect(screen.getByText('Retirés par vous')).toBeVisible();
    expect(calls('marketing/recipients/people').at(-1)![1]).toMatchObject({
      goal: 'service',
      search: 'zo',
      offset: 0,
      limit: 50,
    });
  });

  it('refuse le brouillon d’un service fermé et dit pourquoi', async () => {
    apiMocks.post.mockImplementation(
      selectionApi(() => ({
        ...selectionPreview,
        advice: {
          send: false,
          blocking: true,
          code: 'SERVICE_CLOSED',
          message: 'Vous n’ouvrez pas pour ce service. Choisissez une autre date.',
        },
      })),
    );
    render(<NewMarketingCampaignPage />);
    click('Vérification');
    expect(await screen.findByText(/n’ouvrez pas pour ce service/)).toBeVisible();
    expect(screen.queryByText('Voir la sélection')).toBeNull();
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
    await chosen();
    click('Vérification');
    expect(screen.getByText(/Groupe choisi manuellement/)).toBeVisible();
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    click('Enregistrer le brouillon');
    await screen.findByText('Brouillon enregistré');
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/recipients/draft',
      expect.objectContaining({
        goal: 'group',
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
    await chosen();
  }

  it('charge les segments et contrôle les destinataires avec exclusions', async () => {
    render(<NewMarketingCampaignPage />);

    expect(await screen.findByRole('heading', { name: 'Nouvelle campagne' })).toBeInTheDocument();
    await chooseCustomGroup();

    fireEvent.click(screen.getByText('Voir la sélection'));
    expect(screen.getByText('N’ont pas donné leur accord · 2')).toBeInTheDocument();
    expect(screen.queryByText('NO_CONSENT')).toBeNull();
    expect(apiMocks.post).toHaveBeenCalledWith(
      'marketing/recipients/preview',
      expect.objectContaining({ goal: 'group', channel: 'EMAIL', segmentId: 'segment-1' }),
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
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    click('Enregistrer le brouillon');

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'marketing/recipients/draft',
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
    expect(calls('marketing/recipients/draft')).toHaveLength(0);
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
    expect(calls('marketing/recipients/draft')).toHaveLength(0);
  });

  it('après la création, enregistre la même campagne au lieu d’en créer une seconde', async () => {
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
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
    expect(apiMocks.patch.mock.calls[0]![1]).not.toHaveProperty('segmentId');
    expect(calls('marketing/recipients/draft')).toHaveLength(1);
  });

  it('envoie un vrai test au gérant et dit à quelle adresse', async () => {
    render(<NewMarketingCampaignPage />);
    await fillRequiredFields();
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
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

  it.each([
    [
      'midi',
      '2099-02-13T23:00:00.000Z',
      'Remplir un service',
      'Remplir un service · 14/02/2099 midi',
    ],
    ['soir', '2099-07-14T14:00:00.000Z', 'Saint-Valentin', 'Saint-Valentin · 14/07/2099 soir'],
    ['sans service', null, 'Faire revenir des clients', 'Faire revenir des clients'],
  ])(
    'rouvre un brouillon avec son objectif et son service : %s',
    async (_, start, objective, row) => {
      window.history.replaceState(null, '', '?id=campaign-1');
      apiMocks.get.mockImplementation((path: string) =>
        Promise.resolve({
          data:
            path === 'marketing/campaigns/campaign-1'
              ? { ...saved, segmentId: null, objective, targetServiceStart: start }
              : [],
        }),
      );
      render(<NewMarketingCampaignPage />);

      expect(await screen.findByText(row)).toBeVisible();
      expect(screen.queryByText('Écrire un message libre')).toBeNull();
      // L'objectif ne se change plus ; le service, si, quand la campagne en annonce un.
      click('Modifier · Objectif');
      expect(screen.getByText(row)).toBeVisible();
      expect(screen.queryByRole('button', { name: /Écrire un message libre/ })).toBeNull();
      expect(screen.queryAllByLabelText('Date du service')).toHaveLength(start ? 1 : 0);
    },
  );

  it('service passé : en choisir un autre, relire, puis seulement enregistrer', async () => {
    window.history.replaceState(null, '', '?id=campaign-1');
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === 'marketing/campaigns/campaign-1'
            ? {
                ...saved,
                channel: 'EMAIL',
                subject: 'Jeudi : blanquette',
                bodyTemplate: 'Jeudi, blanquette. {{reservationLink}} {{unsubscribeUrl}}',
                segmentId: null,
                targetServiceStart: '2020-01-08T23:00:00.000Z',
                targetServiceEnd: '2020-01-09T15:00:00.000Z',
              }
            : [],
      }),
    );
    const answer = apiMocks.post.getMockImplementation()!;
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/fill-service/preview')
        return Promise.resolve({ data: { status: 'PLANNED' } });
      if (path === 'marketing/campaigns/campaign-1/preview')
        return Promise.resolve({
          data: {
            ...campaignPreview,
            render: { subject: 'Vendredi', body: 'x', html: '<p>Le vrai e-mail</p>' },
          },
        });
      return answer(path);
    });
    apiMocks.patch.mockResolvedValue({
      data: {
        targetServiceStart: '2099-07-16T22:00:00.000Z',
        targetServiceEnd: '2099-07-17T14:00:00.000Z',
      },
    });
    render(<NewMarketingCampaignPage />);

    // On arrive sur le choix du service, sans bouton d'envoi.
    expect(await screen.findByText(/^Service passé/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2099-07-17' } });
    click('Vérification');
    // Vendredi 17 juillet 2099 : « jeudi » est signalé, jamais corrigé d'office.
    expect(screen.getByText(/cite encore : jeudi/)).toBeVisible();
    const save = screen.getByRole('button', { name: 'Enregistrer et prévisualiser' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByLabelText('J’ai relu le message pour ce service.'));
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith(
        'marketing/campaigns/campaign-1',
        expect.objectContaining({
          targetService: { date: '2099-07-17', service: 'midi' },
          contentReviewed: true,
        }),
      ),
    );
    expect(await screen.findByRole('button', { name: 'Envoyer' })).toBeInTheDocument();
    // L'e-mail composé par le serveur remplace la simulation.
    await waitFor(() =>
      expect(screen.getByTitle('Aperçu de l’e-mail')).toHaveAttribute(
        'srcdoc',
        expect.stringContaining('<p>Le vrai e-mail</p>'),
      ),
    );
  });

  it('date contredite : le brouillon s’enregistre sans relecture, mais rien ne part', async () => {
    window.history.replaceState(null, '', '?id=campaign-1');
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === 'marketing/campaigns/campaign-1'
            ? {
                ...saved,
                channel: 'EMAIL',
                subject: 'Jeudi midi, la blanquette',
                bodyTemplate: 'Jeudi midi, blanquette. {{reservationLink}} {{unsubscribeUrl}}',
                segmentId: null,
                targetServiceStart: '2020-01-08T23:00:00.000Z',
                targetServiceEnd: '2020-01-09T15:00:00.000Z',
              }
            : [],
      }),
    );
    const answer = apiMocks.post.getMockImplementation()!;
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/fill-service/preview')
        return Promise.resolve({ data: { status: 'PLANNED' } });
      if (path === 'marketing/campaigns/campaign-1/preview')
        return Promise.resolve({
          data: {
            ...campaignPreview,
            render: { subject: 'Vendredi', body: 'x', html: '<p>Le vrai e-mail</p>' },
            stale: [{ field: 'subject', mentions: ['jeudi midi'] }],
          },
        });
      return answer(path);
    });
    apiMocks.patch.mockResolvedValue({
      data: {
        targetServiceStart: '2099-07-16T22:00:00.000Z',
        targetServiceEnd: '2099-07-17T14:00:00.000Z',
      },
    });
    render(<NewMarketingCampaignPage />);

    // On arrive sur le choix du service, sans bouton d'envoi.
    expect(await screen.findByText(/^Service passé/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2099-07-17' } });
    click('Vérification');
    // « Jeudi midi » pour un vendredi : contradiction certaine, aucune case ne la lève.
    expect(screen.getByRole('alert')).toHaveTextContent('Objet : « jeudi midi »');
    expect(screen.queryByLabelText('J’ai relu le message pour ce service.')).toBeNull();
    const save = screen.getByRole('button', { name: 'Enregistrer et prévisualiser' });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith(
        'marketing/campaigns/campaign-1',
        expect.objectContaining({
          targetService: { date: '2099-07-17', service: 'midi' },
          contentReviewed: true,
        }),
      ),
    );
    expect(await screen.findByRole('button', { name: 'Corriger le message' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Envoyer' })).toBeDisabled();
  });

  it('dès le premier enregistrement, ferme l’envoi et le test quand les envois sont coupés', async () => {
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data: path === 'marketing/providers/readiness' ? { sendsEnabled: false } : [segment],
      }),
    );
    const selectionAnswer = selectionApi(() => selectionPreview);
    apiMocks.post.mockImplementation((path: string) =>
      path === 'marketing/campaigns/campaign-1/preview'
        ? Promise.resolve({ data: campaignPreview })
        : selectionAnswer(path),
    );
    await openService();
    click('Vérification');
    click('Enregistrer le brouillon');

    expect(await screen.findByText(/Les envois ne sont pas encore ouverts/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Envoyer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'M’envoyer un test' })).toBeDisabled();
  });

  it('si l’aperçu échoue après la création, propose de relancer l’aperçu sans recréer', async () => {
    let previewCalls = 0;
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'marketing/recipients/preview') return Promise.resolve({ data: groupPreview });
      if (path === 'marketing/recipients/draft') {
        return Promise.resolve({ data: { id: 'campaign-1', status: 'DRAFT', audienceCount: 12 } });
      }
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
    expect(calls('marketing/recipients/draft')).toHaveLength(1);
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
    await waitFor(() => expect(screen.getByText('Enregistrer le brouillon')).toBeEnabled());
    click('Enregistrer le brouillon');

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'marketing/recipients/draft',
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
    await chosen();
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
    await chosen();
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
