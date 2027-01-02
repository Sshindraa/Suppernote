import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DataRights, errorMessage } from '../data-rights';
import {
  confirmErasureCode,
  confirmOppositionLink,
  eraseData,
  eraseSubscriptions,
  requestErasureCode,
  viewSubscriptions,
  requestOppositionLink,
  RgpdApiError,
  withdrawMarketing,
} from '@/lib/api/rgpd';

vi.mock('next/script', () => ({
  default: ({ onReady }: { onReady: () => void }) => (
    <button onClick={onReady}>Charger la vérification</button>
  ),
}));

vi.mock('@/lib/api/rgpd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/rgpd')>();
  return {
    RgpdApiError: actual.RgpdApiError,
    confirmErasureCode: vi.fn(),
    confirmOppositionLink: vi.fn(),
    eraseData: vi.fn(),
    eraseSubscriptions: vi.fn(),
    requestErasureCode: vi.fn(),
    viewSubscriptions: vi.fn(),
    requestOppositionLink: vi.fn(),
    withdrawMarketing: vi.fn(),
  };
});

describe('Gérer mes données', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('sépare les deux vérifications et réinitialise uniquement celle qui a servi', async () => {
    const callbacks = new Map<string, (token: string) => void>();
    const reset = vi.fn();
    window.turnstile = {
      render: (_, options) => {
        callbacks.set(options.action, options.callback);
        return options.action;
      },
      reset,
      remove: vi.fn(),
    };
    vi.mocked(requestErasureCode).mockRejectedValueOnce(new RgpdApiError(429, 'RATE_LIMITED'));
    try {
      render(<DataRights siteKey={crypto.randomUUID()} />);
      fireEvent.click(await screen.findByText('Charger la vérification'));
      const sms = screen.getByRole('button', { name: 'Recevoir un code par SMS' });
      expect(sms).toBeDisabled();
      const challenge = crypto.randomUUID();
      act(() => callbacks.get('rgpd_erase')!(challenge));
      expect(sms).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Recevoir le lien' })).toBeDisabled();
      fireEvent.change(screen.getAllByLabelText('Téléphone')[1], {
        target: { value: '0639980001' },
      });
      fireEvent.click(sms);
      await screen.findByText(/Trop de demandes/);
      expect(requestErasureCode).toHaveBeenCalledWith('+33639980001', challenge);
      expect(reset).toHaveBeenCalledExactlyOnceWith('rgpd_erase');
      expect(sms).toBeDisabled();
    } finally {
      delete window.turnstile;
    }
  });

  it('lien e-mail : vérifie, retire le jeton de l’adresse, puis enregistre l’opposition', async () => {
    window.history.replaceState(null, '', '/mes-donnees#t=link-token-123');
    vi.mocked(confirmOppositionLink).mockResolvedValue({
      verificationToken: 'vt',
      subject: '+33600000001',
    });
    vi.mocked(withdrawMarketing).mockResolvedValue({ ok: true });
    render(<DataRights />);

    fireEvent.click(await screen.findByRole('button', { name: 'Confirmer mon opposition' }));
    expect(await screen.findByText(/vous ne recevrez plus d’offres/)).toBeInTheDocument();
    expect(confirmOppositionLink).toHaveBeenCalledWith('link-token-123');
    expect(withdrawMarketing).toHaveBeenCalledWith('+33600000001', 'vt');
    expect(window.location.hash).toBe('');
  });

  it('lien d’abonné : liste, puis n’efface qu’après un second geste', async () => {
    window.history.replaceState(null, '', '/mes-donnees#a=subscriber-link');
    vi.mocked(viewSubscriptions).mockResolvedValue({
      subscriptions: [{ restaurant: 'Maison fictive', since: '2030-01-01', subscribed: true }],
    });
    vi.mocked(eraseSubscriptions).mockResolvedValue({});
    render(<DataRights />);

    expect(await screen.findByText('Maison fictive')).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Effacer' }));
    expect(eraseSubscriptions).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Effacer définitivement' }));
    expect(await screen.findByText(/inscriptions sont effacées/)).toBeInTheDocument();
    expect(eraseSubscriptions).toHaveBeenCalledWith('subscriber-link');
  });

  it('lien expiré : message clair et retour au formulaire', async () => {
    window.history.replaceState(null, '', '/mes-donnees#t=old');
    vi.mocked(confirmOppositionLink).mockRejectedValue(new RgpdApiError(410, 'EXPIRED'));
    render(<DataRights />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/expiré/);
    fireEvent.click(screen.getByRole('button', { name: 'Faire une nouvelle demande' }));
    expect(screen.getByRole('button', { name: 'Recevoir le lien' })).toBeInTheDocument();
  });

  it('demande de lien : numéro normalisé, réponse neutre', async () => {
    vi.mocked(requestOppositionLink).mockResolvedValue({});
    render(<DataRights />);
    const [phone] = screen.getAllByLabelText('Téléphone');
    fireEvent.change(phone, { target: { value: '06 00 00 00 01' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'a@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Recevoir le lien' }));
    expect(await screen.findByText(/Si cette adresse correspond/)).toBeInTheDocument();
    expect(requestOppositionLink).toHaveBeenCalledWith('+33600000001', 'a@example.test', undefined);
  });

  it('distingue la revue manuelle et la panne de suppression audio', () => {
    expect(
      errorMessage(new RgpdApiError(409, 'RGPD_RECORDING_ERASURE_REQUIRES_MANUAL_REVIEW')),
    ).toMatch(/vérification manuelle.*privacy@/);
    expect(errorMessage(new RgpdApiError(503, 'RGPD_RECORDING_ERASURE_UNAVAILABLE'))).toMatch(
      /incomplet.*relancer/,
    );
  });

  it('effacement : code SMS, confirmation explicite, puis effacement', async () => {
    vi.mocked(requestErasureCode).mockResolvedValue({});
    vi.mocked(confirmErasureCode).mockResolvedValue({ verificationToken: 'e-vt' });
    vi.mocked(eraseData).mockResolvedValue({ ok: true });
    render(<DataRights />);
    const phone = screen.getAllByLabelText('Téléphone')[1];
    fireEvent.change(phone, { target: { value: '+33600000001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Recevoir un code par SMS' }));
    fireEvent.change(await screen.findByLabelText('Code reçu par SMS'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Vérifier le code' }));
    const erase = await screen.findByRole('button', { name: 'Effacer définitivement' });
    expect(eraseData).not.toHaveBeenCalled();
    fireEvent.click(erase);
    expect(
      await screen.findByText(/Les données que nous avons pu vous attribuer/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Si vous pensez qu’une réservation/)).toHaveTextContent(
      /privacy@.*vérification manuelle/,
    );
    expect(confirmErasureCode).toHaveBeenCalledWith('+33600000001', '123456');
    expect(eraseData).toHaveBeenCalledWith('+33600000001', 'e-vt');
  });
});
