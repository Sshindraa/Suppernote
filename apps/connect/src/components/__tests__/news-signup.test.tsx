import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NewsSignup } from '../news-signup';
import { post, RgpdApiError } from '@/lib/api/rgpd';

vi.mock('@/lib/api/rgpd', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/rgpd')>()),
  post: vi.fn(),
}));

describe('Inscription aux nouvelles', () => {
  beforeEach(() => vi.clearAllMocks());

  const fill = () => {
    fireEvent.change(screen.getByLabelText('Votre adresse e-mail'), {
      target: { value: 'premier@recette.localhost' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'M’inscrire' }));
  };

  it('n’envoie que l’adresse et rappelle qu’il reste à confirmer', async () => {
    vi.mocked(post).mockResolvedValue({ ok: true });
    render(<NewsSignup address="chez-nous" name="Chez Nous" />);
    fill();
    expect(await screen.findByText('Regardez vos e-mails')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/public/r/chez-nous/news', {
      email: 'premier@recette.localhost',
    });
  });

  it('garde le formulaire et explique un refus', async () => {
    vi.mocked(post).mockRejectedValue(new RgpdApiError(429, 'RATE_LIMITED'));
    render(<NewsSignup address="chez-nous" name="Chez Nous" />);
    fill();
    expect(await screen.findByRole('alert')).toHaveTextContent('Trop de demandes');
    expect(screen.getByRole('button', { name: 'M’inscrire' })).toBeEnabled();
  });
});
