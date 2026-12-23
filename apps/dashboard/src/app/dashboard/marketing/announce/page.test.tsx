import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import { publishedDishes } from './announce';
import AnnounceDishPage from './page';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), orgId: 'org_1' }));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { name: 'La Cantine' } }),
}));

const dish = (name: string, price: string, description = '') => ({
  name,
  price,
  description,
  image: '',
});
const design = {
  font: 'Moderne',
  accent: '#be3d28',
  paper: '#fbf3e7',
  title: 'La Cantine',
  signature: '',
  logo: '',
  hidden: [] as string[],
  menu: [
    {
      name: 'Plats',
      image: '',
      dishes: [dish('Joue de porc', '17'), dish('Formule du midi', '21')],
    },
  ],
};

function mockApi(send: () => Promise<unknown> = async () => ({ data: {} })) {
  api.get.mockImplementation(async (path: string) =>
    path === 'marketing/segments'
      ? {
          data: [{ id: 'segment-1', name: 'Habitués', systemKey: 'regulars_365d', isSystem: true }], // gitleaks:allow (nom de segment)
        }
      : { published: design },
  );
  api.post.mockImplementation(async (path: string) => {
    if (path === 'marketing/campaigns/audience-preview')
      return { eligibleCount: 12, excludedByReason: {}, sample: [] };
    if (path === 'marketing/fill-service/preview') return { data: { status: 'PLANNED' } };
    if (path === 'marketing/campaigns') return { data: { id: 'campaign-1' } };
    if (path.endsWith('/send')) return send();
    return { data: {} };
  });
}

const calls = (path: string) => api.post.mock.calls.filter(([called]) => called === path);

async function confirmSend() {
  fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
  const open = await screen.findByRole('button', { name: 'Envoyer l’annonce' });
  await waitFor(() => expect(open).toBeEnabled());
  fireEvent.click(open);
  expect(await screen.findByText('Envoyer à 12 clients ?')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Envoyer l’annonce' }).at(-1)!);
}

describe('annoncer un plat', () => {
  beforeEach(() => vi.clearAllMocks());

  it('garde le prix des plats rangés en entrées, desserts ou boissons', () => {
    const menu = ['Entrées', 'Desserts', 'Boissons', 'Formules'].map((name) => ({
      name,
      image: '',
      dishes: [dish('Tarte', '9')],
    }));
    expect(publishedDishes({ ...design, menu } as never).map((item) => item.price)).toEqual([
      '9\u00a0€',
      '9\u00a0€',
      '9\u00a0€',
      null,
    ]);
  });
  it('n’annonce pas un envoi qui serait retenu faute de plan de salle', async () => {
    mockApi();
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string) =>
      path === 'marketing/fill-service/preview'
        ? { data: { status: 'CAPACITY_UNKNOWN' } }
        : answer(path),
    );
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(await screen.findByText(/Renseignez votre plan de salle/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Envoyer l’annonce' })).toBeDisabled();
  });
  it('ne reprend ni un prix ambigu ni une carte masquée', () => {
    expect(publishedDishes(design as never).map((item) => item.price)).toEqual(['17\u00a0€', null]);
    expect(publishedDishes({ ...design, hidden: ['carte'] } as never)).toEqual([]);
    expect(publishedDishes(null)).toEqual([]);
  });

  it('envoie l’annonce du plat choisi, liée à son service', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await confirmSend();

    expect(await screen.findByText('Envoi lancé')).toBeInTheDocument();
    const [, body] = calls('marketing/campaigns')[0];
    expect(body).toMatchObject({
      channel: 'EMAIL',
      segmentId: 'segment-1',
      targetService: { service: 'soir' },
    });
    expect(body.bodyTemplate).toMatch(/Joue de porc, 17\s€\./);
    expect(body.bodyTemplate).toContain('{{reservationLink}}');
    expect(body.bodyTemplate).toContain('{{unsubscribeUrl}}');
    expect(body.house).toMatchObject({
      shape: 'enseigne',
      accent: '#be3d28',
      name: 'La Cantine',
      headline: 'Joue de porc',
    });
    expect(calls('marketing/campaigns/campaign-1/prepare')).toHaveLength(1);
    expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(1);
  });

  it('ne laisse pas envoyer quand les envois sont désactivés', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/providers/readiness' ? { data: { sendsEnabled: false } } : answer(path),
    );
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(await screen.findByText(/Envois désactivés/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Envoyer l’annonce' })).toBeDisabled();
    expect(calls('marketing/campaigns')).toHaveLength(0);
  });
  it('ne crée pas de doublon quand l’envoi est refusé', async () => {
    mockApi(async () => {
      throw toApiError(503, { error: 'MARKETING_SENDS_DISABLED' });
    });
    render(<AnnounceDishPage />);
    await confirmSend();

    expect(
      await screen.findByText('L’envoi de messages n’est pas encore ouvert sur votre compte.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Envoi lancé')).not.toBeInTheDocument();
    expect(calls('marketing/campaigns')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Envoyer l’annonce' })).toBeDisabled();
  });
});
