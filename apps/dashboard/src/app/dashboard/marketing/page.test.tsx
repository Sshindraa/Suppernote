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

describe('MarketingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    expect(
      screen.getByText('E-mail prêt — SMS et WhatsApp bientôt disponibles'),
    ).toBeInTheDocument();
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
});
