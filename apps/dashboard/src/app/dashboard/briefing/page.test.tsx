import { act, fireEvent, render, screen } from '@testing-library/react';
import { format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import BriefingPage from './page';

const apiMocks = vi.hoisted(() => ({ get: vi.fn() }));

// Même fuseau que l'appareil du test : les heures attendues restent celles de `format`.
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    status: 'ready',
    activeSite: { id: 'org_test', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    refresh: () => undefined,
  }),
}));
vi.mock('@/lib/api', () => ({
  useApi: () => ({ get: apiMocks.get, orgId: 'org_test_123' }),
}));

const today = format(new Date(), 'yyyy-MM-dd');

function reservation(overrides: Record<string, unknown>) {
  return {
    id: 'r1',
    restaurantId: 'org_test_123',
    reservedAt: '2026-10-27T19:30:00.000Z',
    partySize: 2,
    customerName: 'Client',
    customerPhone: null,
    status: 'CONFIRMED',
    state: 'CONFIRMED',
    estimatedRevenue: null,
    tableId: null,
    ...overrides,
  };
}

describe('BriefingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('affiche le résumé du jour et les allergies, sans les réservations annulées', async () => {
    apiMocks.get.mockImplementation((path: string) => {
      if (path === `v2/reservations/day?date=${today}`) {
        return Promise.resolve([
          reservation({ id: 'r1', customerName: 'Alice Martin', partySize: 4 }),
          reservation({
            id: 'r2',
            customerName: 'Bruno Dupont',
            state: 'CANCELLED',
            status: 'CANCELLED',
          }),
          reservation({
            id: 'r3',
            customerName: 'Chloé Petit',
            partySize: 2,
            state: 'SEATED',
            status: 'SEATED',
          }),
        ]);
      }
      if (path.startsWith('customers/service-cards?')) {
        return Promise.resolve({
          data: [
            {
              reservationId: 'r1',
              customerId: 'customer-1',
              lifecycle: null,
              badges: [{ kind: 'allergy', label: 'Allergie', detail: 'noix' }],
            },
            { reservationId: 'r3', customerId: null, lifecycle: null, badges: [] },
          ],
        });
      }
      return Promise.reject(new Error(`route inattendue : ${path}`));
    });

    render(<BriefingPage />);

    expect(await screen.findByRole('link', { name: 'Alice Martin' })).toHaveAttribute(
      'href',
      '/dashboard/customers/crm/customer-1',
    );
    expect(screen.getByText('Chloé Petit')).toBeInTheDocument();
    expect(screen.queryByText('Bruno Dupont')).not.toBeInTheDocument();
    expect(screen.getByText('Réservations').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Couverts').nextElementSibling).toHaveTextContent('6');
    expect(screen.getByText('Allergies et restrictions').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Allergie')).toBeInTheDocument();
  });

  it('montre les VIP, les notes en entier et sépare midi et soir', async () => {
    const at = (hours: number) => new Date(2026, 9, 27, hours, 0).toISOString();
    apiMocks.get.mockImplementation((path: string) => {
      if (path === `v2/reservations/day?date=${today}`) {
        return Promise.resolve([
          reservation({ id: 'r1', customerName: 'Alice Martin', reservedAt: at(12), isVip: true }),
          reservation({
            id: 'r2',
            customerName: 'Bruno Dupont',
            reservedAt: at(20),
            partySize: 4,
            specialRequests: 'Une chaise haute pour un enfant de 2 ans.',
          }),
        ]);
      }
      if (path.startsWith('customers/service-cards?')) return Promise.resolve({ data: [] });
      if (path.endsWith('/floor-plan')) return Promise.resolve({ sections: [] });
      return Promise.resolve([]);
    });
    render(<BriefingPage />);
    expect(
      await screen.findByText('Une chaise haute pour un enfant de 2 ans.'),
    ).toBeInTheDocument();
    expect(screen.getByText('VIP').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByRole('img', { name: 'Client VIP' })).toBeInTheDocument();
    expect(screen.getByText('Midi').closest('li')).toHaveTextContent(
      'Midi · 1 réservation · 2 couverts',
    );
    expect(screen.getByText('Soir').closest('li')).toHaveTextContent(
      'Soir · 1 réservation · 4 couverts',
    );
  });

  describe('fiabilité', () => {
    const tile = (label: string) => screen.getByText(label).nextElementSibling;
    const allergyCard = {
      data: [
        {
          reservationId: 'r1',
          customerId: 'c1',
          lifecycle: null,
          badges: [{ kind: 'allergy', label: 'Allergie', detail: 'noix' }],
        },
      ],
    };
    let day: () => Promise<unknown>;
    let cards: () => Promise<unknown>;
    const tick = () => act(() => vi.advanceTimersByTimeAsync(30_000));

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      day = async () => [reservation({ id: 'r1', customerName: 'Alice Martin' })];
      cards = async () => allergyCard;
      apiMocks.get.mockImplementation((path: string) => {
        if (path.startsWith('v2/reservations/day')) return day();
        if (path.startsWith('customers/service-cards?')) return cards();
        return Promise.resolve(path.endsWith('/floor-plan') ? { sections: [] } : []);
      });
    });
    afterEach(() => vi.useRealTimers());

    it('n’affiche jamais zéro allergie quand les fiches ne chargent pas, puis se rétablit', async () => {
      cards = () => Promise.reject(new Error('panne'));
      render(<BriefingPage />);
      expect(await screen.findByRole('alert')).toHaveTextContent('les allergies peuvent manquer');
      expect(tile('Allergies et restrictions')).toHaveTextContent('Indisponible');
      expect(tile('Allergies et restrictions')).not.toHaveTextContent('0');
      expect(tile('Réservations')).toHaveTextContent('1');

      cards = async () => allergyCard;
      await tick();
      expect(tile('Allergies et restrictions')).toHaveTextContent('1');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('retire une réservation annulée sans action de l’utilisateur', async () => {
      render(<BriefingPage />);
      await screen.findByText('Alice Martin');
      day = async () => [
        reservation({ id: 'r1', customerName: 'Alice Martin', state: 'CANCELLED' }),
      ];
      await tick();
      expect(screen.queryByText('Alice Martin')).not.toBeInTheDocument();
    });

    it('garde la liste et les allergies, et le signale, quand une relecture échoue', async () => {
      render(<BriefingPage />);
      await screen.findByText('Allergie');
      day = () => Promise.reject(new Error('panne'));
      cards = () => Promise.reject(new Error('panne'));
      await tick();
      expect(screen.getByText(/Mise à jour impossible. Données de/)).toBeInTheDocument();
      expect(screen.getByText('Fiche indisponible')).toBeInTheDocument();
      expect(screen.getByText('Alice Martin')).toBeInTheDocument();
      expect(tile('Allergies et restrictions')).toHaveTextContent('1');
    });
  });

  it('dit clairement quand rien n’est à servir aujourd’hui', async () => {
    apiMocks.get.mockImplementation(async (path: string) =>
      path.endsWith('/floor-plan') ? { sections: [] } : [],
    );

    render(<BriefingPage />);

    expect(await screen.findByText('Aucune réservation à servir aujourd’hui.')).toBeInTheDocument();
  });

  it('affiche les statistiques de salle et recharge les données à la date choisie', async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.endsWith('/floor-plan')) {
        return { sections: [], tables: [{ id: 't1', capacity: 4, isActive: true }] };
      }
      return [];
    });

    render(<BriefingPage />);
    expect(await screen.findByText('0 / 4 places')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Date des statistiques'), {
      target: { value: '2026-11-07' },
    });
    expect(await screen.findByText('0 / 4 places')).toBeInTheDocument();
    expect(apiMocks.get).toHaveBeenCalledWith(
      'restaurants/org_test_123/floor-plan/reservations?date=2026-11-07',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('propose de réessayer après une erreur de chargement', async () => {
    const loadBriefing = vi
      .fn()
      .mockRejectedValueOnce(toApiError(500, { message: 'Le briefing est indisponible.' }))
      .mockResolvedValue([]);
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('v2/reservations/day')) return loadBriefing();
      return Promise.resolve(path.endsWith('/floor-plan') ? { sections: [] } : []);
    });

    render(<BriefingPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Le briefing est indisponible.');
    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText('Aucune réservation à servir aujourd’hui.')).toBeInTheDocument();
    expect(loadBriefing).toHaveBeenCalledTimes(2);
  });
});

describe('BriefingPage : créneau effectif', () => {
  it('affiche l’heure du créneau déplacé, pas l’heure demandée', async () => {
    const reservedAt = '2026-12-22T19:00:00.000Z';
    const startsAt = '2026-12-22T19:30:00.000Z';
    apiMocks.get.mockImplementation((path: string) =>
      path === `v2/reservations/day?date=${today}`
        ? Promise.resolve([reservation({ customerName: 'Alice Martin', reservedAt, startsAt })])
        : path.startsWith('customers/service-cards?')
          ? Promise.resolve({ data: [] })
          : Promise.reject(new Error(`route inattendue : ${path}`)),
    );
    render(<BriefingPage />);
    await screen.findByText('Alice Martin');
    expect(screen.getByText(format(new Date(startsAt), 'HH:mm'))).toHaveAttribute(
      'dateTime',
      startsAt,
    );
    expect(screen.queryByText(format(new Date(reservedAt), 'HH:mm'))).toBeNull();
  });
});
