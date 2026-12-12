import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import DashboardPage from './page';

const mocks = vi.hoisted(() => ({ get: vi.fn(), orgId: 'org_test' }));

vi.mock('../../lib/api', () => ({ useApi: () => mocks }));
vi.mock('./ServiceCopilotWidget', () => ({ default: () => null }));
// Chargement paresseux des graphiques : un import qui finit après la fin du test faisait échouer la suite.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

function answer(messages: Promise<unknown> | unknown) {
  mocks.get.mockImplementation(async (url: string) => {
    if (url.startsWith('calls/messages')) return messages;
    if (url.startsWith('dashboard/analytics')) return { data: [] };
    return {};
  });
}

describe('DashboardPage : messages laissés à Léa', () => {
  beforeEach(() => vi.clearAllMocks());

  it('affiche le nombre de messages à traiter avec un lien vers Appels', async () => {
    answer({ data: [], pending: 2 });
    render(<DashboardPage />);
    expect(await screen.findByText(/2 messages à traiter/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voir dans Appels' })).toHaveAttribute(
      'href',
      '/dashboard/calls',
    );
  });

  it("n'affiche rien quand il n'y en a pas", async () => {
    answer({ data: [], pending: 0 });
    render(<DashboardPage />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('calls/messages?limit=1'));
    await screen.findByLabelText('Synthèse de la période');
    expect(screen.queryByText(/à traiter/)).not.toBeInTheDocument();
  });

  it("n'affiche rien si la lecture échoue", async () => {
    mocks.get.mockImplementation(async (url: string) => {
      if (url.startsWith('calls/messages')) throw new Error('panne');
      return url.startsWith('dashboard/analytics') ? { data: [] } : {};
    });
    render(<DashboardPage />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('calls/messages?limit=1'));
    expect(screen.queryByText(/messages? à traiter/)).not.toBeInTheDocument();
  });
});

describe('DashboardPage : restaurant de démo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_DEMO_RESTAURANT_ID = 'demo-restaurant';
    mocks.orgId = 'demo-restaurant';
  });

  const covers = () => screen.getByRole('article', { name: 'Indicateur Couverts' });

  it('affiche les vrais chiffres quand l’API répond (staging)', async () => {
    mocks.get.mockImplementation(async (url: string) =>
      url.startsWith('dashboard/stats') ? { covers: 99 } : { data: [] },
    );
    render(<DashboardPage />);
    await waitFor(() => expect(covers()).toHaveTextContent('99'));
  });

  it('retombe sur l’aperçu sans erreur quand l’API manque (local, e2e)', async () => {
    mocks.get.mockRejectedValue(new Error('API absente'));
    render(<DashboardPage />);
    await waitFor(() => expect(covers()).toHaveTextContent('235'));
    expect(screen.queryByText(/Impossible de charger/)).not.toBeInTheDocument();
  });
});
