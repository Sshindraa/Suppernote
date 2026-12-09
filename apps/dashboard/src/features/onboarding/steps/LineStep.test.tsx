import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LineStep } from './LineStep';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  orgId: 'resto-1',
}));

vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('../onboarding-provider', () => ({
  useOnboarding: () => ({ setRestaurantDraft: vi.fn() }),
}));

type LinePayload = {
  suppernotePhone: string | null;
  publicPhone: string | null;
  lineType: 'mobile' | 'fixe_box' | null;
  forwardingCancelCode: string;
  forwardingStatus: 'non_demande' | 'declare' | 'verifie';
  forwardingConfiguredAt: string | null;
  forwardingVerifiedAt: string | null;
};

const LINE: LinePayload = {
  suppernotePhone: '+33973034388',
  publicPhone: '+33612345678',
  lineType: 'mobile',
  forwardingCancelCode: '##21#',
  forwardingStatus: 'non_demande',
  forwardingConfiguredAt: null,
  forwardingVerifiedAt: null,
};

const writeText = vi.fn().mockResolvedValue(undefined);

function serve(overrides: Partial<LinePayload> = {}) {
  api.get.mockResolvedValue({ ...LINE, ...overrides });
}

const renderStep = (onContinue = vi.fn()) => {
  render(<LineStep onContinue={onContinue} />);
  return onContinue;
};

beforeEach(() => {
  vi.clearAllMocks();
  api.patch.mockResolvedValue({});
  api.post.mockResolvedValue({ ...LINE, forwardingStatus: 'declare' });
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
});

describe('LineStep', () => {
  it('affiche les quatre opérateurs avec le même code GSM et les deux avertissements', async () => {
    serve();
    renderStep();

    for (const operator of ['Orange', 'SFR', 'Bouygues', 'Free']) {
      const block = await screen.findByLabelText(`Instructions ${operator}`);
      expect(block).toHaveTextContent('**21*+33973034388#');
      expect(block).toHaveTextContent(`espace client ${operator}`);
    }
    expect(
      screen.getByText(/Un renvoi conditionnel \(occupé ou sans réponse\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Une déclaration n’est pas une preuve/)).toBeInTheDocument();
  });

  it('copie le code exact dans le presse-papiers', async () => {
    serve();
    renderStep();

    fireEvent.click(await screen.findByRole('button', { name: 'Copier le code' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('**21*+33973034388#'));
  });

  it('« Plus tard » ne poste rien et continue vers les canaux', async () => {
    serve();
    const onContinue = renderStep();

    fireEvent.click(await screen.findByRole('button', { name: 'Plus tard' }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('une déclaration passe à « En attente de vérification », jamais à « vérifiée »', async () => {
    serve();
    renderStep();

    fireEvent.click(await screen.findByRole('button', { name: /J’ai activé le renvoi/ }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('restaurant/line/forwarding'));
    expect(
      await screen.findByText('En attente de vérification — nous devons constater un appel'),
    ).toBeVisible();
    expect(screen.queryByText(/Votre ligne est vérifiée/)).not.toBeInTheDocument();
  });

  it('affiche « vérifiée par un appel » quand l’API a constaté l’appel', async () => {
    serve({
      forwardingStatus: 'verifie',
      forwardingVerifiedAt: '2026-12-01T10:00:00.000Z',
    });
    renderStep();

    expect(await screen.findByText('Votre ligne est vérifiée par un appel')).toBeVisible();
  });

  it('affiche l’écran « en préparation » sans numéro Suppernote attribué', async () => {
    // Une inscription LINE_PENDING : l’API ne renvoie aucun suppernotePhone.
    serve({ suppernotePhone: null });
    renderStep();

    expect(await screen.findByText('Votre numéro Suppernote est en préparation')).toBeVisible();
    expect(screen.queryByLabelText('Instructions Orange')).not.toBeInTheDocument();
    // Aucun numéro promis, aucun placeholder, aucun délai annoncé.
    expect(document.body.textContent).not.toMatch(/\+000/);
    expect(document.body.textContent).not.toMatch(/bientôt|prochainement|dans \d+ (heure|jour)/i);
  });

  it('affiche l’erreur API avec un bouton pour réessayer', async () => {
    api.get.mockRejectedValueOnce(new Error('Réseau indisponible'));
    renderStep();

    expect(await screen.findByText('Réseau indisponible')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });
});
