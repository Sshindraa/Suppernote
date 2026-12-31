import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { toApiError } from '@/lib/api-error';
import MarketingPage from './page';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  orgId: 'org_test_123' as string | undefined,
}));

vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { name: 'La Cantine' } }),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({
    orgId: apiMocks.orgId,
    get: apiMocks.get,
    put: apiMocks.put,
    post: apiMocks.post,
  }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const automation = {
  id: 'automation-1',
  type: 'AFTER_FIRST_HONORED',
  channel: 'SMS',
  config: {
    bodyTemplate: 'Merci {{customer.firstName}} {{unsubscribeUrl}}',
    subject: null,
    timezone: 'Europe/Paris',
    delayHours: 24,
  },
  version: 2,
  enabled: true,
  lastEvaluatedAt: null,
};

const campaign = {
  id: 'campaign-1',
  name: 'Merci première visite',
  objective: 'retention',
  channel: 'SMS',
  status: 'SENT',
  audienceCount: 12,
  acceptedCount: 12,
  deliveredCount: 11,
  failedCount: 1,
  conversionCount: 2,
  scheduledAt: null,
  completedAt: new Date().toISOString(),
  lastErrorCode: null,
  updatedAt: new Date().toISOString(),
};

// L'ancienne page : l'établissement n'a pas la nouvelle.
vi.mock('./studio-access', () => ({ useStudioAccess: () => false }));

describe('MarketingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn(); // absent de jsdom
    apiMocks.orgId = 'org_test_123';
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('marketing/automations')) return Promise.resolve({ data: [automation] });
      if (path.startsWith('marketing/providers/readiness')) {
        return Promise.resolve({
          data: {
            sendsEnabled: false,
            sendGate: { enabled: false, missing: ['MARKETING_SENDS_ENABLED'] },
            sms: { configured: true, callbackConfigured: true, missing: [], callbackMissing: [] },
            email: {
              configured: true,
              callbackConfigured: false,
              missing: [],
              callbackMissing: ['RESEND_WEBHOOK_SECRET'],
            },
            whatsapp: {
              configured: false,
              callbackConfigured: true,
              missing: ['MARKETING_WHATSAPP_ENABLED'],
              callbackMissing: [],
            },
          },
        });
      }
      if (path.startsWith('marketing/campaigns/')) return Promise.resolve({ data: campaign });
      return Promise.resolve({ data: [campaign] });
    });
    apiMocks.put.mockResolvedValue({ data: automation });
    apiMocks.post.mockResolvedValue({ data: campaign });
  });

  it('affiche les trois cartes et une campagne après chargement', async () => {
    render(<MarketingPage />);

    expect(await screen.findByRole('heading', { name: 'Marketing' })).toBeInTheDocument();
    expect(screen.getByText('Après la première visite')).toBeInTheDocument();
    expect(screen.getByText('Client dormant')).toBeInTheDocument();
    expect(screen.getByText('Anniversaire')).toBeInTheDocument();
    expect(screen.getByText('Merci première visite')).toBeInTheDocument();
    expect(screen.getByText('Envoyée')).toBeInTheDocument();
    expect(screen.getByText('E-mail prêt')).toBeInTheDocument();
    expect(
      screen.getByText("Envois désactivés : aucun message ne part pour l'instant."),
    ).toBeInTheDocument();
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Autres actions pour Merci première visite' }),
      { button: 0, ctrlKey: false },
    );
    // Aucun nom de variable serveur ni jargon d'exploitation côté restaurateur.
    expect(screen.queryByText(/MARKETING_SENDS_ENABLED|RESEND_WEBHOOK_SECRET|Callback/)).toBeNull();
    expect(screen.getByRole('menuitem', { name: /CSV/ })).toHaveAttribute(
      'href',
      '/api/proxy/marketing/campaigns/campaign-1/report.csv?siteId=org_test_123',
    );
  });

  it('enregistre une automation avec son template et ses bornes', async () => {
    render(<MarketingPage />);
    await screen.findByRole('heading', { name: 'Marketing' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Modifier' })[0]);

    const textareas = screen.getAllByRole('textbox');
    fireEvent.change(textareas[0], { target: { value: 'Merci {{unsubscribeUrl}}' } });
    const saveButtons = screen.getAllByRole('button', { name: 'Enregistrer' });
    fireEvent.click(saveButtons[0]);

    await waitFor(() =>
      expect(apiMocks.put).toHaveBeenCalledWith(
        'marketing/automations/AFTER_FIRST_HONORED',
        expect.objectContaining({
          enabled: true,
          channel: 'SMS',
          config: expect.objectContaining({
            bodyTemplate: 'Merci {{unsubscribeUrl}}',
            delayHours: 24,
            timezone: 'Europe/Paris',
          }),
        }),
      ),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Modifications enregistrées.'));
  });

  it('dit calmement que le marketing n’est pas dans la formule, sans formulaire ni bouton Enregistrer', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<MarketingPage />);

    expect(
      await screen.findByText('Cette fonctionnalité n’est pas incluse dans votre formule.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('CAPABILITY_NOT_INCLUDED')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    expect(screen.queryByText('0/3 automations actives')).toBeNull();
    expect(screen.queryByText('Aucune campagne préparée')).toBeNull();
  });

  it('propose de réessayer après une panne, sans règles par défaut qu’on pourrait enregistrer', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(503, {}));
    render(<MarketingPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Vos règles enregistrées');
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    expect(screen.queryByText('Pas encore enregistrée')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    expect(await screen.findByText('Après la première visite')).toBeInTheDocument();
  });

  it('refuse d’enregistrer un message sans lien de désinscription, avec un texte clair', async () => {
    render(<MarketingPage />);
    await screen.findByRole('heading', { name: 'Marketing' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Modifier' })[0]);

    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Merci à vous' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Enregistrer' })[0]);

    expect(
      await screen.findByText(/Le message doit contenir \{\{unsubscribeUrl\}\}/),
    ).toBeInTheDocument();
    expect(apiMocks.put).not.toHaveBeenCalled();
  });

  it('n’envoie jamais un nombre vide comme 0 : il est refusé avec ses bornes', async () => {
    render(<MarketingPage />);
    await screen.findByRole('heading', { name: 'Marketing' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Modifier' })[0]);

    fireEvent.change(screen.getByRole('spinbutton', { name: /délai/i }), { target: { value: '' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Enregistrer' })[0]);

    expect(await screen.findByText('Entre 0 et 168 heures.')).toBeInTheDocument();
    expect(apiMocks.put).not.toHaveBeenCalled();
  });

  it('signale les modifications non enregistrées', async () => {
    render(<MarketingPage />);
    await screen.findByRole('heading', { name: 'Marketing' });
    expect(screen.queryByText('Modifications non enregistrées')).toBeNull();

    const edit = screen.getAllByRole('button', { name: 'Modifier' })[0]!;
    fireEvent.click(edit);
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: 'Autre texte' } });

    expect(await screen.findByText('Modifications non enregistrées')).toBeInTheDocument();
  });

  it('demande confirmation avant d’annuler une campagne', async () => {
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('marketing/automations')) return Promise.resolve({ data: [automation] });
      if (path.startsWith('marketing/providers/readiness')) return Promise.resolve({ data: null });
      return Promise.resolve({ data: [{ ...campaign, status: 'READY' }] });
    });
    render(<MarketingPage />);

    fireEvent.pointerDown(
      await screen.findByRole('button', { name: 'Autres actions pour Merci première visite' }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Annuler la campagne' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Annuler cette campagne ?');
    expect(apiMocks.post).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler la campagne' }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/cancel'),
    );
  });

  it('ancienne date : propose « Revoir le message » au lieu d’« Envoyer »', async () => {
    const draft = { ...campaign, channel: 'EMAIL', status: 'DRAFT' };
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('marketing/automations')) return Promise.resolve({ data: [automation] });
      if (path.startsWith('marketing/providers/readiness')) return Promise.resolve({ data: null });
      return Promise.resolve({
        data: [
          { ...draft, id: 'c-old', stale: [{ field: 'body', mentions: ['jeudi midi'] }] },
          { ...draft, id: 'c-title', stale: [{ field: 'headline', mentions: ['jeudi midi'] }] },
          { ...draft, id: 'c-ok', stale: [] },
        ],
      });
    });
    render(<MarketingPage />);

    const links = await screen.findAllByRole('link', { name: 'Revoir le message' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard/marketing/campaigns/new?id=c-old&step=message',
      '/dashboard/marketing/campaigns/new?id=c-title',
    ]);
    expect(screen.getAllByText(/« jeudi midi » ne correspond pas/)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Envoyer' })).toHaveLength(1);
  });

  it('ne propose pas d’envoyer un brouillon sans destinataire et traduit les incidents', async () => {
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('marketing/automations')) return Promise.resolve({ data: [automation] });
      if (path.startsWith('marketing/providers/readiness')) return Promise.resolve({ data: null });
      return Promise.resolve({
        data: [
          { ...campaign, id: 'c-draft', channel: 'EMAIL', status: 'DRAFT', audienceCount: 0 },
          {
            ...campaign,
            id: 'c-failed',
            name: 'Relance échouée',
            status: 'FAILED',
            lastErrorCode: 'MARKETING_QUEUE_ENQUEUE_UNKNOWN',
          },
        ],
      });
    });
    render(<MarketingPage />);

    expect(await screen.findByRole('button', { name: 'Envoyer' })).toBeDisabled();
    expect(screen.getByText(/Aucun destinataire consentant pour le moment/)).toBeInTheDocument();
    expect(screen.getByText(/Envoi non démarré, vous pouvez réessayer/)).toBeInTheDocument();
    expect(screen.queryByText(/MARKETING_QUEUE_ENQUEUE_UNKNOWN/)).toBeNull();
  });

  it('traduit le refus de budget quotidien d’une campagne prête', async () => {
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('marketing/automations')) return Promise.resolve({ data: [automation] });
      if (path.startsWith('marketing/providers/readiness')) return Promise.resolve({ data: null });
      return Promise.resolve({
        data: [{ ...campaign, status: 'READY', lastErrorCode: 'MARKETING_DAILY_BUDGET_EXCEEDED' }],
      });
    });
    render(<MarketingPage />);

    expect(await screen.findByText(/Budget d’e-mails du jour atteint/)).toBeInTheDocument();
    expect(screen.queryByText(/MARKETING_DAILY_BUDGET_EXCEEDED/)).toBeNull();
  });

  describe('envoi d’une campagne', () => {
    function mockCampaign(patch: object) {
      const item = { ...campaign, channel: 'EMAIL', status: 'DRAFT', ...patch };
      apiMocks.get.mockImplementation((path: string) => {
        if (path.startsWith('marketing/automations')) return Promise.resolve({ data: [] });
        if (path.startsWith('marketing/providers')) return Promise.resolve({ data: null });
        return Promise.resolve({ data: [item] });
      });
      apiMocks.post.mockImplementation((path: string) =>
        Promise.resolve({
          data: { ...item, status: path.endsWith('/send') ? 'SENDING' : 'SCHEDULED' },
        }),
      );
    }
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('propose de confirmer l’adresse de réponse au moment où l’envoi la réclame', async () => {
      mockCampaign({});
      const base = apiMocks.get.getMockImplementation()!;
      apiMocks.get.mockImplementation((path: string) =>
        path === 'marketing/reply-address'
          ? Promise.resolve({
              data: {
                open: true,
                suggested: 'chef@maison-essai.fr',
                verified: null,
                pending: null,
              },
            })
          : base(path),
      );
      apiMocks.post.mockRejectedValue(
        toApiError(409, {
          error: 'REPLY_ADDRESS_UNVERIFIED',
          message: 'Confirmez l’adresse où vos clients vous répondront avant d’envoyer.',
        }),
      );
      render(<MarketingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Envoyer' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByLabelText('Adresse de réponse')).toBeNull();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
      expect(await within(dialog).findByLabelText('Adresse de réponse')).toHaveValue(
        'chef@maison-essai.fr',
      );
    });

    it('part seulement après confirmation du nombre de destinataires', async () => {
      mockCampaign({});
      render(<MarketingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Envoyer' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('12 destinataires');
      expect(apiMocks.post).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
      expect(await screen.findByText('Envoi en cours')).toBeInTheDocument();
      expect(apiMocks.post).toHaveBeenCalledTimes(1);
      expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/send');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('programme à l’heure du restaurant, pas à celle du navigateur', async () => {
      mockCampaign({ timezone: 'Pacific/Noumea' });
      render(<MarketingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Envoyer' }));
      const dialog = await screen.findByRole('dialog');
      // 21 h à Nouméa : l'envoi immédiat est fermé.
      expect(within(dialog).getByRole('radio', { name: /Maintenant/ })).toBeDisabled();
      const date = within(dialog).getByLabelText(/Date et heure/);

      fireEvent.change(date, { target: { value: '2026-12-16T22:00' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Programmer' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('entre 8 h et 20 h');
      expect(apiMocks.post).not.toHaveBeenCalled();

      fireEvent.change(date, { target: { value: '2026-12-16T10:00' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Programmer' }));
      await waitFor(() =>
        expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/schedule', {
          scheduledAt: '2026-12-15T23:00:00.000Z',
        }),
      );
    });

    it('garde la fenêtre ouverte et dit pourquoi l’envoi est refusé', async () => {
      mockCampaign({});
      apiMocks.post.mockRejectedValue(
        toApiError(409, { error: 'X', message: 'Audience trop grande pour aujourd’hui.' }),
      );
      render(<MarketingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Envoyer' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Audience trop grande');
    });

    it('ne laisse pas partir une campagne SMS', async () => {
      mockCampaign({ channel: 'SMS' });
      render(<MarketingPage />);
      expect(await screen.findByRole('button', { name: 'Envoyer' })).toBeDisabled();
      expect(screen.getByText(/par SMS n’est pas encore\s+ouvert/)).toBeInTheDocument();
    });

    it('présente un service rempli comme une réussite, pas comme un incident', async () => {
      mockCampaign({ status: 'PAUSED', lastErrorCode: 'TARGET_SERVICE_FULL' });
      render(<MarketingPage />);
      expect(await screen.findByText('Service complet')).toBeInTheDocument();
      expect(screen.queryByText(/incident|En pause/)).toBeNull();
    });
  });

  it('l’interrupteur active la règle tout de suite, mais jamais en SMS', async () => {
    apiMocks.put.mockResolvedValue({
      data: { ...automation, type: 'DORMANT', channel: 'EMAIL', enabled: true },
    });
    render(<MarketingPage />);
    fireEvent.click(await screen.findByLabelText('Activer Client dormant'));
    await waitFor(() =>
      expect(apiMocks.put).toHaveBeenCalledWith(
        'marketing/automations/DORMANT',
        expect.objectContaining({ enabled: true, channel: 'EMAIL' }),
      ),
    );

    // Une règle SMS active peut être coupée…
    apiMocks.put.mockClear();
    apiMocks.put.mockResolvedValue({ data: { ...automation, enabled: false } });
    const sms = screen.getByLabelText('Activer Après la première visite');
    fireEvent.click(sms);
    await waitFor(() => expect(sms).not.toBeChecked());
    expect(apiMocks.put).toHaveBeenCalledTimes(1);
    // … mais pas rallumée.
    await waitFor(() => expect(sms).toBeEnabled());
    fireEvent.click(sms);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('en e-mail'));
    expect(apiMocks.put).toHaveBeenCalledTimes(1);
  });

  const stopped = {
    ...campaign,
    channel: 'EMAIL',
    status: 'PAUSED',
    audienceCount: 28,
    acceptedCount: 11,
    failedCount: 1,
    lastErrorCode: 'TARGET_SERVICE_ENDED',
    subject: 'Déjeuner de jeudi',
    bodyTemplate: 'Venez jeudi midi, {{customer.firstName}}.\n\n{{unsubscribeUrl}}',
    targetServiceStart: '2026-12-24T11:00:00.000Z',
  };

  async function renderWith(row: Record<string, unknown>) {
    const answer = apiMocks.get.getMockImplementation()!;
    apiMocks.get.mockImplementation((path: string) =>
      path.startsWith('marketing/campaigns') ? Promise.resolve({ data: [row] }) : answer(path),
    );
    render(<MarketingPage />);
    await screen.findByText('Merci première visite');
  }

  it('service terminé en cours d’envoi : dit ce qui s’est passé, sans relance', async () => {
    await renderWith({ ...stopped, sendOutcome: { accepted: 11, toVerify: 1, notSent: 16 } });

    expect(screen.getByText('Arrêtée')).toBeInTheDocument();
    expect(screen.getByText('Le service est terminé. Envoi interrompu.')).toBeInTheDocument();
    expect(
      screen.getByText('11 acceptés par le fournisseur · 1 à vérifier · 16 non envoyés'),
    ).toBeInTheDocument();
    expect(screen.queryByText('En pause')).toBeNull();
    expect(screen.queryByText(/incident|complet|délivrés|échecs/)).toBeNull();
    expect(screen.queryByRole('button', { name: /envoyer|relancer|préparer/i })).toBeNull();
  });

  it('service terminé sans aucun envoi ni doute : « Aucun e-mail n’a été envoyé »', async () => {
    await renderWith({
      ...stopped,
      acceptedCount: 0,
      failedCount: 0,
      sendOutcome: { accepted: 0, toVerify: 0, notSent: 28 },
    });

    expect(
      screen.getByText('Le service est terminé. Aucun e-mail n’a été envoyé.'),
    ).toBeInTheDocument();
  });

  it('résultat inconnu seul : ne dit jamais « aucun e-mail »', async () => {
    await renderWith({
      ...stopped,
      lastErrorCode: 'TARGET_SERVICE_BOOKING_CLOSED',
      sendOutcome: { accepted: 0, toVerify: 1, notSent: 27 },
    });

    expect(
      screen.getByText('Les réservations pour ce service sont closes. Envoi interrompu.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Aucun e-mail/)).toBeNull();
  });

  it.each([
    ['TARGET_SERVICE_CLOSED', 'Le restaurant est fermé pour ce service.'],
    ['TARGET_SERVICE_SEND_INTERRUPTED', 'L’envoi n’a pas pu se terminer après plusieurs essais.'],
  ])('%s : motif lisible, jamais « service complet »', async (lastErrorCode, reason) => {
    await renderWith({
      ...stopped,
      lastErrorCode,
      sendOutcome: { accepted: 0, toVerify: 0, notSent: 28 },
    });

    expect(screen.getByText(`${reason} Aucun e-mail n’a été envoyé.`)).toBeInTheDocument();
    expect(screen.getByText('Arrêtée')).toBeInTheDocument();
    expect(screen.queryByText(/complet|incident est survenu/)).toBeNull();
  });

  it('heure d’envoi passée : dit pourquoi et propose la reprise', async () => {
    await renderWith({
      ...stopped,
      lastErrorCode: 'CAMPAIGN_OUTSIDE_HOURS',
      sendOutcome: { accepted: 11, toVerify: 1, notSent: 16 },
    });

    expect(
      screen.getByText('Les campagnes partent entre 8 h et 20 h. Envoi interrompu.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/incident est survenu/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Reprendre en brouillon' })).toBeInTheDocument();
  });

  it('sans plan de salle : dit pourquoi l’invitation est retenue', async () => {
    await renderWith({
      ...stopped,
      lastErrorCode: 'TARGET_SERVICE_NO_FLOOR_PLAN',
      sendOutcome: { accepted: 0, toVerify: 0, notSent: 28 },
    });

    expect(screen.getByText(/aucun plan de salle n’est enregistré/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reprendre en brouillon' })).toBeInTheDocument();
  });

  it('reprendre sans correction : relit le texte, ne transmet rien d’autre, n’envoie rien', async () => {
    apiMocks.post.mockResolvedValue({
      data: {
        ...campaign,
        id: 'campaign-2',
        name: 'Merci première visite (reprise)',
        status: 'DRAFT',
        audienceCount: 16,
        acceptedCount: 0,
        failedCount: 0,
        subject: stopped.subject,
        bodyTemplate: stopped.bodyTemplate,
        targetServiceStart: '2026-01-08T00:00:00.000Z',
        targetServiceEnd: '2026-01-08T15:00:00.000Z',
      },
    });
    await renderWith({ ...stopped, sendOutcome: { accepted: 11, toVerify: 1, notSent: 16 } });

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre en brouillon' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/16 personnes n’ont pas reçu/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Votre message')).toHaveValue(
      'Venez jeudi midi, «Prénom».',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer le brouillon' }));

    expect(await screen.findByText('Merci première visite (reprise)')).toBeInTheDocument();
    expect(apiMocks.post).toHaveBeenCalledTimes(1);
    expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/resume', {});
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining('choisir un nouveau service'),
    );
    // Le brouillon mène au choix du service, pas à un envoi que le serveur refuserait.
    expect(screen.getByRole('link', { name: 'Choisir un nouveau service' })).toHaveAttribute(
      'href',
      '/dashboard/marketing/campaigns/new?id=campaign-2',
    );
    expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull();
    expect(screen.getByText('Reprise')).toBeInTheDocument();
    expect(screen.queryByText('Arrêtée')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reprendre en brouillon' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reprendre une annonce : montre le titre et la photo, transmet leurs changements', async () => {
    await renderWith({ ...stopped, sendOutcome: { accepted: 0, toVerify: 0, notSent: 28 } });
    const answer = apiMocks.get.getMockImplementation()!;
    apiMocks.get.mockImplementation((path: string) =>
      path === 'marketing/campaigns/campaign-1/resume'
        ? Promise.resolve({
            data: {
              photoDataUrl: 'data:image/jpeg;base64,AA',
              house: {
                shape: 'feuille',
                accent: '#112233',
                paper: '#ffffff',
                name: 'Chez Louise',
                signature: '',
                headline: 'Daurade',
                day: 'jeudi',
              },
            },
          })
        : answer(path),
    );
    apiMocks.post.mockRejectedValue(toApiError(409, { error: 'Déjà reprise.' }));

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre en brouillon' }));
    const dialog = screen.getByRole('dialog');
    const title = await within(dialog).findByLabelText('Titre affiché dans l’e-mail');
    expect(title).toHaveValue('Daurade');
    expect(within(dialog).getByAltText('Photo de l’annonce')).toBeInTheDocument();
    fireEvent.change(title, { target: { value: 'Dorade royale' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirer' }));
    expect(within(dialog).getByTitle('Aperçu de l’e-mail').getAttribute('srcdoc')).toContain(
      'Dorade royale',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer le brouillon' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/resume', {
        headline: 'Dorade royale',
        photo: null,
      }),
    );
  });

  it('met « Annoncer un plat » en avant, même envois coupés', async () => {
    render(<MarketingPage />);

    const announce = await screen.findByRole('link', { name: 'Annoncer un plat' });
    expect(announce.className).toContain('bg-primary');
    expect(screen.getByRole('link', { name: 'Nouvelle campagne' }).className).not.toContain(
      'bg-primary',
    );
  });

  it('corriger le message ne réécrit pas l’objet', async () => {
    apiMocks.post.mockRejectedValue(toApiError(409, { error: 'Déjà reprise.' }));
    await renderWith({ ...stopped, sendOutcome: { accepted: 0, toVerify: 0, notSent: 28 } });

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre en brouillon' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Votre message'), {
      target: { value: 'Venez vendredi midi, «Prénom».' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer le brouillon' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('marketing/campaigns/campaign-1/resume', {
        bodyTemplate: 'Venez vendredi midi, {{customer.firstName}}.\n\n{{unsubscribeUrl}}',
      }),
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Déjà reprise.');
  });

  it('tout le monde a reçu ou peut-être reçu : rien à reprendre', async () => {
    await renderWith({ ...stopped, sendOutcome: { accepted: 27, toVerify: 1, notSent: 0 } });

    expect(screen.queryByRole('button', { name: 'Reprendre en brouillon' })).toBeNull();
  });
});
