import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toApiError } from '@/lib/api-error';
import { ReplyAddress, type ReplyAddressState } from './ReplyAddress';

const api = vi.hoisted(() => ({ orgId: 'org_test', get: vi.fn(), put: vi.fn(), del: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => api }));

const EMPTY: ReplyAddressState = {
  open: true,
  suggested: 'chef@maison-essai.fr',
  verified: null,
  pending: null,
};
const show = (state: Partial<ReplyAddressState>) =>
  api.get.mockResolvedValue({ data: { ...EMPTY, ...state } });

describe('adresse de réponse', () => {
  beforeEach(() => vi.resetAllMocks());

  it('propose l’adresse du gérant sans la dire confirmée, puis demande le lien', async () => {
    show({});
    api.put.mockResolvedValue({
      data: { ...EMPTY, pending: { email: 'contact@maison-essai.fr', expired: false } },
    });
    render(<ReplyAddress variant="settings" />);
    const input = await screen.findByLabelText('Adresse de réponse');
    expect(input).toHaveValue('chef@maison-essai.fr');
    expect(screen.queryByText('Confirmée')).toBeNull();

    fireEvent.change(input, { target: { value: 'contact@maison-essai.fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Recevoir le lien de confirmation' }));
    expect(await screen.findByText('En attente')).toBeInTheDocument();
    expect(api.put).toHaveBeenCalledWith('marketing/reply-address', {
      email: 'contact@maison-essai.fr',
    });
  });

  it('garde l’ancienne adresse affichée pendant qu’une nouvelle attend, ou a expiré', async () => {
    show({
      verified: 'ancienne@maison-essai.fr',
      pending: { email: 'nouvelle@maison-essai.fr', expired: true },
    });
    render(<ReplyAddress variant="settings" />);
    expect(await screen.findByText('À corriger')).toBeInTheDocument();
    expect(screen.getByText('Confirmée')).toBeInTheDocument();
    expect(screen.getByText(/arrivent toujours à l’adresse confirmée/)).toBeInTheDocument();
  });

  it('retire l’adresse après confirmation du geste', async () => {
    show({ verified: 'contact@maison-essai.fr' });
    api.del.mockResolvedValue({ data: EMPTY });
    render(<ReplyAddress variant="settings" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer l’adresse' }));
    expect(api.del).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Retirer l’adresse' }).at(-1)!);
    await waitFor(() => expect(api.del).toHaveBeenCalledWith('marketing/reply-address'));
  });

  it('dit pourquoi le lien n’est pas parti', async () => {
    show({});
    api.put.mockRejectedValue(toApiError(429, { message: 'Un lien vient de partir.' }));
    render(<ReplyAddress variant="settings" />);
    fireEvent.click(await screen.findByRole('button', { name: /Recevoir le lien/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Un lien vient de partir.');
  });

  it('ne demande rien une fois confirmée, et le signale à l’écran qui attendait', async () => {
    show({ verified: 'contact@maison-essai.fr' });
    const onConfirmed = vi.fn();
    const { container } = render(<ReplyAddress variant="needed" onConfirmed={onConfirmed} />);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ['les envois sont fermés', () => show({ open: false })],
    ['l’offre n’a pas les annonces', () => api.get.mockRejectedValue(toApiError(403, {}))],
  ])('ne montre rien quand %s', async (_, arrange) => {
    arrange();
    const { container } = render(<ReplyAddress variant="settings" />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
