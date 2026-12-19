import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import ReputationPage from './page';
import { Toaster } from '@/components/ui/sonner';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({ get: apiMocks.get, patch: apiMocks.patch }),
}));

const feedback = {
  id: 'feedback-1',
  requestId: 'request-1',
  reservationId: 'reservation-1',
  score: 2,
  comment: 'Service trop long',
  submittedAt: '2026-09-14T10:00:00.000Z',
};

const task = {
  id: 'task-1',
  feedbackId: 'feedback-1',
  reservationId: 'reservation-1',
  status: 'OPEN',
  priority: 'NORMAL',
  assigned: false,
  resolutionCode: null,
  resolutionNote: null,
  resolvedAt: null,
  score: 2,
  comment: 'Service trop long',
  createdAt: '2026-09-14T10:00:00.000Z',
  updatedAt: '2026-09-14T10:00:00.000Z',
};

// Le bouton n’apparaît qu’une fois les tâches chargées, et reste désactivé pendant une action :
// on attend qu’il soit actif, sinon React ignore le clic.
async function clickWhenEnabled(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('ReputationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('reputation/feedback?')) return Promise.resolve({ data: [feedback] });
      if (path.includes('status=IN_PROGRESS')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [task] });
    });
    apiMocks.patch.mockResolvedValue({
      data: { ...task, status: 'IN_PROGRESS', assigned: true },
    });
  });

  it('affiche la synthèse des avis et une seule fois le commentaire à traiter', async () => {
    render(<ReputationPage />);

    expect(await screen.findByRole('heading', { name: 'Avis clients' })).toBeInTheDocument();
    expect(await screen.findByText('2,0')).toHaveTextContent('2,0/5');
    expect(screen.getAllByText('Service trop long')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'À traiter 1' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('img', { name: '2 sur 5, 1 avis' })).toBeVisible();
    expect(screen.getByText('1 avis privé')).toBeVisible();
  });

  it('met une récupération en cours avec une mutation tenant-scoped', async () => {
    render(<ReputationPage />);
    await screen.findByRole('heading', { name: 'Avis clients' });

    await clickWhenEnabled('Prendre en charge');
    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith('reputation/recovery-tasks/task-1', {
        status: 'IN_PROGRESS',
      }),
    );
  });

  it('affiche le repas, la vraie date de l’avis et la fiche client dans le détail', async () => {
    const review = {
      ...task,
      customerId: 'customer-1',
      comment: null,
      timezone: 'Europe/Paris',
      createdAt: '2026-10-25T18:00:00Z',
      submittedAt: '2026-09-16T08:30:00Z',
      visit: { reservedAt: '2026-09-15T17:00:00Z', partySize: 4 },
    };
    apiMocks.get.mockImplementation(async (path: string) => ({
      data: path.includes('status=OPEN') ? [review] : [],
    }));
    render(<ReputationPage />);
    const row = await screen.findByRole('button', {
      name: /Repas du 15 sept. 2026, 19:00 · 4\s+couverts/,
    });
    expect(row).toHaveTextContent(/Reçu le 16 sept. 2026, 10:30/);
    expect(row).not.toHaveTextContent(/25 oct/);
    fireEvent.click(row);
    const modal = within(await screen.findByRole('dialog'));
    expect(modal.getByText(/sans commentaire/)).toBeVisible();
    expect(modal.getByRole('link', { name: 'Voir la fiche client' })).toHaveAttribute(
      'href',
      '/dashboard/customers/crm/customer-1',
    );
    expect(apiMocks.patch).not.toHaveBeenCalled();
  });

  it('déplace le suivi puis demande une issue explicite avant de clôturer', async () => {
    render(<ReputationPage />);
    await clickWhenEnabled('Prendre en charge');
    await screen.findByText('Aucun avis à traiter.');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'En cours 1' }), { button: 0 });
    await clickWhenEnabled('Clôturer le suivi');
    expect(screen.getByRole('button', { name: 'Confirmer la clôture' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Problème réglé en interne'));
    fireEvent.change(screen.getByLabelText(/Note interne/), {
      target: { value: '  Service réorganisé.  ' },
    });
    expect(apiMocks.patch).toHaveBeenCalledTimes(1);
    apiMocks.patch.mockResolvedValueOnce({ data: { ...task, status: 'RESOLVED' } });
    await clickWhenEnabled('Confirmer la clôture');
    expect(apiMocks.patch).toHaveBeenLastCalledWith('reputation/recovery-tasks/task-1', {
      status: 'RESOLVED',
      resolutionCode: 'HANDLED_INTERNALLY',
      resolutionNote: 'Service réorganisé.',
    });
    expect(await screen.findByText('Aucun suivi en cours.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Avis récents 1' })).toBeVisible();
  });

  it('permet d’annuler une clôture sans modifier le suivi', async () => {
    apiMocks.get.mockImplementation(async (path: string) => ({
      data: path.includes('IN_PROGRESS') ? [{ ...task, status: 'IN_PROGRESS' }] : [],
    }));
    render(<ReputationPage />);
    await clickWhenEnabled('Clôturer le suivi');
    fireEvent.click(screen.getByLabelText('Client contacté'));
    await clickWhenEnabled('Annuler');
    expect(apiMocks.patch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Clôturer le suivi' })).toBeEnabled();
  });

  it('filtre et pagine tous les avis chargés sans modifier la moyenne', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      ...feedback,
      id: 'avis-' + i,
      comment: i === 9 ? 'Repas réussi' : null,
      score: i === 9 ? 5 : 3,
    }));
    apiMocks.get.mockImplementation(async (path: string) => ({
      data: path.startsWith('reputation/feedback?') ? many : [],
    }));
    render(<ReputationPage />);
    expect(await screen.findByText('1–8 sur 10')).toBeVisible();
    expect(screen.queryByText('Repas réussi')).toBeNull();
    await clickWhenEnabled('Page suivante');
    expect(screen.getByText('Repas réussi')).toBeVisible();
    const filter = screen.getByLabelText('Filtrer par note');
    fireEvent.change(filter, { target: { value: '3' } });
    expect(screen.getByText('1–8 sur 9')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Avec commentaire'));
    expect(screen.getByText('Aucun avis pour ces critères.')).toBeVisible();
    await clickWhenEnabled('Effacer les filtres');
    fireEvent.click(screen.getByLabelText('Avec commentaire'));
    expect(screen.getByText('Repas réussi')).toBeVisible();
    expect(screen.getByText('3,2')).toBeVisible();
    expect(screen.getByText('10 %')).toBeVisible();
  });

  it('propose les formules quand le module n’est pas inclus', async () => {
    apiMocks.get.mockRejectedValue(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<ReputationPage />);

    expect(await screen.findByRole('link', { name: 'Voir les formules' })).toBeInTheDocument();
  });

  it('n’affiche ni « 0 retour » ni « rien à traiter » après une panne, et propose de réessayer', async () => {
    apiMocks.get.mockRejectedValueOnce(toApiError(503, {}));
    apiMocks.get.mockResolvedValue({ data: [] });
    render(<ReputationPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('momentanément indisponible');
    expect(screen.queryByText('Aucun avis à traiter.')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    expect(await screen.findByText('Aucun avis reçu pour le moment.')).toBeVisible();
  });

  it('charge séparément les demandes à traiter et en cours, pour ne rien perdre au-delà de 100', async () => {
    render(<ReputationPage />);
    await screen.findByRole('heading', { name: 'Avis clients' });

    expect(apiMocks.get).toHaveBeenCalledWith('reputation/recovery-tasks?status=OPEN&limit=100');
    expect(apiMocks.get).toHaveBeenCalledWith(
      'reputation/recovery-tasks?status=IN_PROGRESS&limit=100',
    );
  });

  it('ne montre aucun identifiant technique de réservation', async () => {
    render(<ReputationPage />);
    await screen.findByText('Service trop long');

    expect(screen.queryByText(/reservation-1/)).toBeNull();
  });

  it('dit qu’un collègue a déjà traité la demande et actualise la liste', async () => {
    apiMocks.patch.mockRejectedValue(
      toApiError(409, { error: 'REPUTATION_RECOVERY_TRANSITION_INVALID' }),
    );
    render(
      <>
        <ReputationPage />
        <Toaster />
      </>,
    );
    await screen.findByRole('heading', { name: 'Avis clients' });

    await clickWhenEnabled('Prendre en charge');

    expect(
      await screen.findByText(
        'Cette demande a déjà été traitée par un collègue. La liste est actualisée.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/REPUTATION_RECOVERY/)).toBeNull();
  });
});
