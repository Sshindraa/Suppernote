import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AudiencePage from './page';

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({ get, post, orgId: 'resto-1' }));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('qrcode.react', () => ({ QRCodeCanvas: () => <canvas />, QRCodeSVG: () => <svg /> }));

const subscriber = {
  id: 'abonne-1',
  email: 'premier@recette.localhost',
  subscribedAt: '2030-03-11T09:00:00Z',
};
const audience = {
  name: 'Maison fictive',
  enabled: true,
  open: true,
  url: 'https://suppernote.com/restaurant/maison-fictive/nouvelles',
  total: 0,
  recent: 0,
  matching: 0,
  subscribers: [] as (typeof subscriber)[],
  announcementsIncluded: true,
  sendsEnabled: false,
};
const one = { ...audience, total: 1, recent: 1, matching: 1, subscribers: [subscriber] };

describe('Abonnés', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
  });

  it('sans abonné, montre comment obtenir le premier et rien d’autre', async () => {
    get.mockResolvedValue({ data: audience });
    render(<AudiencePage />);
    expect(await screen.findByText('Obtenez votre premier abonné')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Imprimer l’affiche' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Écrire/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('avec un abonné, propose de lui écrire et dit quand rien ne peut partir', async () => {
    get.mockResolvedValue({ data: one });
    render(<AudiencePage />);
    expect(await screen.findByRole('link', { name: 'Écrire à votre abonné' })).toHaveAttribute(
      'href',
      '/dashboard/marketing/campaigns/new?pour=abonnes',
    );
    expect(screen.getByText(/ne sont pas encore ouverts/)).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('retire une adresse seulement après confirmation', async () => {
    get.mockResolvedValue({ data: one });
    post.mockResolvedValue({ ok: true });
    render(<AudiencePage />);
    fireEvent.click(await screen.findByRole('button', { name: `Retirer ${subscriber.email}` }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer' }));
    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledWith('marketing/audience/abonne-1/unsubscribe'),
    );
  });

  it('coupée pour le restaurant, ne montre ni lien ni code', async () => {
    get.mockResolvedValue({ data: { ...audience, enabled: false, open: false, url: null } });
    render(<AudiencePage />);
    expect(await screen.findByText(/n’est pas encore ouvert/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('avec beaucoup d’abonnés, cherche une adresse côté serveur', async () => {
    get.mockResolvedValue({
      data: { ...one, total: 3200, recent: 41, matching: 3200 },
    });
    render(<AudiencePage />);
    expect(await screen.findByText(/3.200 abonnés · 41 depuis 7 jours/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dupont' } });
    await vi.waitFor(() =>
      expect(get).toHaveBeenLastCalledWith(expect.stringContaining('q=dupont')),
    );
    expect(screen.getByRole('button', { name: 'Afficher plus' })).toBeInTheDocument();
  });
});
