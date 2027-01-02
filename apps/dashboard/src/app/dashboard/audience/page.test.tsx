import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AudiencePage from './page';

const get = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({ get, orgId: 'resto-1' }));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('qrcode.react', () => ({ QRCodeCanvas: () => <canvas /> }));

const audience = {
  name: 'Maison fictive',
  open: true,
  url: 'https://suppernote.com/restaurant/maison-fictive/nouvelles',
  subscribers: [] as Array<{ email: string; subscribedAt: string | null }>,
  announcementsIncluded: true,
  sendsEnabled: false,
};

describe('Abonnés', () => {
  beforeEach(() => get.mockReset());

  it('sans abonné, montre comment obtenir le premier et rien d’autre', async () => {
    get.mockResolvedValue({ data: audience });
    render(<AudiencePage />);
    expect(await screen.findByText('Obtenez votre premier abonné')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Annoncer un plat' })).not.toBeInTheDocument();
  });

  it('avec un abonné, propose la première annonce et dit quand rien ne peut partir', async () => {
    get.mockResolvedValue({
      data: {
        ...audience,
        subscribers: [{ email: 'premier@recette.localhost', subscribedAt: '2030-03-11T09:00:00Z' }],
      },
    });
    render(<AudiencePage />);
    expect(await screen.findByText('1 personne attend vos nouvelles')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Annoncer un plat' })).toHaveAttribute(
      'href',
      '/dashboard/marketing/announce',
    );
    expect(screen.getByText(/ne sont pas encore ouverts/)).toBeInTheDocument();
  });
});
