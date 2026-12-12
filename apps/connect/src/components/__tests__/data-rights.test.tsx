import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DataRights } from '../data-rights';
import {
  confirmErasureCode,
  confirmOppositionLink,
  eraseData,
  requestErasureCode,
  requestOppositionLink,
  RgpdApiError,
  withdrawMarketing,
} from '@/lib/api/rgpd';

vi.mock('@/lib/api/rgpd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/rgpd')>();
  return {
    RgpdApiError: actual.RgpdApiError,
    confirmErasureCode: vi.fn(),
    confirmOppositionLink: vi.fn(),
    eraseData: vi.fn(),
    requestErasureCode: vi.fn(),
    requestOppositionLink: vi.fn(),
    withdrawMarketing: vi.fn(),
  };
});

describe('Gérer mes données', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => window.history.replaceState(null, '', '/'));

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
    expect(requestOppositionLink).toHaveBeenCalledWith('+33600000001', 'a@example.test');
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
    expect(await screen.findByText('Vos données ont été effacées.')).toBeInTheDocument();
    expect(confirmErasureCode).toHaveBeenCalledWith('+33600000001', '123456');
    expect(eraseData).toHaveBeenCalledWith('+33600000001', 'e-vt');
  });
});
