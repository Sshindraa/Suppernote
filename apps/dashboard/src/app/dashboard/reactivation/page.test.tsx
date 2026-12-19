import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import ReactivationPage from './page';
import type { Overview } from './VipOverview';
import { Toaster } from '@/components/ui/sonner';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  orgId: 'org_test_123' as string | undefined,
}));

vi.mock('../../../lib/api', () => ({
  useApi: () => ({ get: apiMocks.get, post: apiMocks.post, orgId: apiMocks.orgId }),
}));

const pending = {
  id: 'react-1',
  status: 'PENDING',
  sentCount: 0,
  sentAt: null,
  createdAt: '2026-10-12T08:00:00.000Z',
  customerCount: 12,
  customers: [
    {
      id: 'customer-1',
      name: 'Alice Martin',
      phone: '+33612345678',
      visitCount: 6,
      lastSeenAt: '2026-06-01T10:00:00.000Z',
    },
  ],
};

const overview: Overview = {
  counts: { recent: 0, dormant: 0, older: 0, never: 2 },
  onboardingDone: true,
  automationActive: false,
  canManage: true,
  sendsEnabled: true,
  restaurantName: 'Chez nous',
  eligibleCount: 0,
  alreadyContacted: 0,
  editableEmailBody: 'Bonjour [Prénom]',
  emailExample: {
    subject: 'Et si on se retrouvait à table ?',
    body: 'Bonjour Camille, à bientôt ! [Lien de réservation] [Lien de désinscription]',
  },
};

function mockLoad(options: Partial<Overview> = {}, campaigns = [pending]) {
  apiMocks.get.mockImplementation((path: string) => {
    if (path === 'dashboard/reactivation') return Promise.resolve(campaigns);
    if (path === 'dashboard/reactivation/overview')
      return Promise.resolve({ ...overview, ...options });
    throw new Error('Requête inattendue');
  });
}

describe('ReactivationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.orgId = 'org_test_123';
    mockLoad();
    apiMocks.post.mockResolvedValue({
      campaignId: 'marketing-1',
      audienceCount: 9,
      droppedCustomerCount: 1,
    });
  });

  it('explique la liste vide et ouvre uniquement les VIP, sans envoi', async () => {
    mockLoad({ sendsEnabled: false }, []);
    render(<ReactivationPage />);
    expect(await screen.findByText(/Vos 2 clients VIP/)).toHaveTextContent(
      'aucune visite enregistrée',
    );
    expect(screen.getByText(/Sélection le lundi à 10 h/)).toBeInTheDocument();
    expect(screen.getByText('90 à 180 jours')).toBeInTheDocument();
    expect(screen.getByText('Un seul e-mail par absence')).toBeInTheDocument();
    expect(screen.getByText(/Et si on se retrouvait/)).toBeInTheDocument();
    expect(screen.getByText('Se désinscrire')).toBeInTheDocument();
    expect(screen.queryByText(/SMS/)).toBeNull();
    expect(screen.getByText(/Bonjour Camille/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voir mes VIP' })).toHaveAttribute(
      'href',
      '/dashboard/customers?vip=1',
    );
    expect(screen.queryByText('Envoyer la campagne')).toBeNull();
    expect(screen.queryByText('Historique')).toBeNull();
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it('propose le fichier complet quand aucun client n’est marqué VIP', async () => {
    mockLoad({ counts: { recent: 0, dormant: 0, older: 0, never: 0 } }, []);
    render(<ReactivationPage />);
    expect(await screen.findByRole('link', { name: 'Choisir mes VIP' })).toHaveAttribute(
      'href',
      '/dashboard/customers',
    );
    expect(screen.getByText(/étoile/)).toBeInTheDocument();
  });

  it('distingue la simulation du jour des destinataires d’une liste validable', async () => {
    mockLoad({ eligibleCount: 3, counts: { recent: 2, dormant: 3, older: 4, never: 1 } }, []);
    render(<ReactivationPage />);
    expect(await screen.findByText(/3 VIP/)).toBeInTheDocument();
    expect(screen.getByText('Dernière visite des 10 VIP')).toBeInTheDocument();
    expect(screen.queryByText('Envoyer la campagne')).toBeNull();
  });

  it('explique pourquoi les VIP déjà relancés restent hors de la liste', async () => {
    mockLoad({ alreadyContacted: 1, counts: { recent: 0, dormant: 1, older: 0, never: 0 } }, []);
    render(<ReactivationPage />);
    expect(await screen.findByText(/déjà prévue ou envoyée/)).toBeInTheDocument();
    expect(screen.queryByText('Envoyer la campagne')).toBeNull();
  });

  it('oriente vers Marketing en cas de relance automatique et écarte le second envoi', async () => {
    mockLoad({ automationActive: true });
    render(<ReactivationPage />);
    expect(await screen.findByRole('link', { name: 'Voir les automatisations' })).toHaveAttribute(
      'href',
      '/dashboard/marketing#automations-title',
    );
    expect(screen.queryByText('Envoyer la campagne')).toBeNull();
    expect(screen.queryByText('Aperçu de l’e-mail')).toBeNull();
  });

  it('en lecture seule montre la liste et les visites sans proposer d’action réservée', async () => {
    mockLoad({ canManage: false });
    render(<ReactivationPage />);
    fireEvent.click(await screen.findByText('Clients concernés'));
    expect(screen.getByText('6 visites')).toBeVisible();
    expect(screen.getByText(/Dernière visite le/)).toBeVisible();
    expect(screen.queryByText('Ignorer')).toBeNull();
    expect(screen.queryByText('Envoyer la campagne')).toBeNull();
  });
  it('conserve la liste si le bilan échoue et rétablit les actions après un nouvel essai', async () => {
    apiMocks.get.mockResolvedValueOnce([pending]).mockRejectedValueOnce(toApiError(503, {}));
    render(<ReactivationPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/bilan/);
    expect(screen.getByText(/12 clients VIP/)).toBeInTheDocument();
    expect(screen.queryByText('Envoyer la campagne')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    expect(await screen.findByText('Envoyer la campagne')).toBeEnabled();
  });

  it('demande confirmation pour ignorer et classe la liste dans l’historique', async () => {
    render(<ReactivationPage />);
    fireEvent.click(await screen.findByText('Ignorer'));
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('dialog')).getByText('Ignorer la campagne'));
    expect(await screen.findByText('Ignorée')).toBeInTheDocument();
    expect(screen.getByText('Historique')).toBeInTheDocument();
    expect(apiMocks.post).toHaveBeenCalledWith('dashboard/reactivation/react-1/dismiss');
    expect(apiMocks.post).toHaveBeenCalledTimes(1);
  });

  it('demande confirmation avant d’envoyer, puis confirme l’envoi sans promettre un nombre d’e-mails', async () => {
    render(<ReactivationPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Envoyer la campagne' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Envoyer la campagne de réactivation ?');
    expect(dialog).toHaveTextContent('irréversible');
    expect(apiMocks.post).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer l’envoi' }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('dashboard/reactivation/react-1/send', undefined),
    );
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Relance mise en attente d’envoi pour 9 clients');
    expect(status).toHaveTextContent('1 client retiré');
  });

  it('prévisualise le contenu personnalisé et le transmet seulement après confirmation', async () => {
    render(<ReactivationPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier l’e-mail' }));
    fireEvent.change(screen.getByLabelText('Objet de l’e-mail'), {
      target: { value: 'Le nouveau menu' },
    });
    fireEvent.change(screen.getByLabelText('Texte de l’e-mail'), {
      target: { value: 'Bienvenue [Prénom] !' },
    });
    expect(screen.getByRole('heading', { name: 'Le nouveau menu' })).toBeVisible();
    expect(screen.getByText('Bienvenue Camille !')).toBeVisible();
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer la campagne' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirmer l’envoi' }),
    );
    expect(apiMocks.post).toHaveBeenCalledWith('dashboard/reactivation/react-1/send', {
      subject: 'Le nouveau menu',
      body: 'Bienvenue [Prénom] !',
    });
  });

  it('garde le bouton fermé et l’explique tant que les envois ne sont pas ouverts', async () => {
    mockLoad({ sendsEnabled: false });
    render(<ReactivationPage />);

    expect(await screen.findByRole('button', { name: 'Envoyer la campagne' })).toBeDisabled();
    expect(screen.getByText(/Envoi d’e-mails désactivé/)).toBeInTheDocument();
  });

  it('traduit le refus de l’API au lieu d’afficher un code', async () => {
    apiMocks.post.mockRejectedValue(toApiError(409, { error: 'REACTIVATION_AUTOMATION_ACTIVE' }));
    render(
      <>
        <ReactivationPage />
        <Toaster />
      </>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Envoyer la campagne' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirmer l’envoi' }),
    );

    expect(await screen.findByText(/déjà active dans Marketing/)).toBeInTheDocument();
    expect(screen.queryByText(/REACTIVATION_AUTOMATION_ACTIVE/)).toBeNull();
  });

  it('n’affiche pas « aucune campagne » quand le chargement échoue, et propose de réessayer', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(503, {}));
    render(<ReactivationPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('momentanément indisponible');
    expect(screen.queryByText(/Aucune campagne de réactivation/)).toBeNull();
    expect(screen.queryByText(/scanne vos VIPs/)).toBeNull();

    mockLoad();
    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    expect(await screen.findByText(/clients? VIP à vérifier/)).toBeInTheDocument();
  });

  it('dit calmement que la réactivation n’est pas dans la formule', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<ReactivationPage />);

    expect(
      await screen.findByText('Cette fonctionnalité n’est pas incluse dans votre formule.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /réessayer/i })).toBeNull();
  });
});
