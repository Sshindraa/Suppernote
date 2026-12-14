import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { ServiceCardBadges, useServiceCards } from '@/components/reservation/service-card-badges';

const mocks = vi.hoisted(() => ({ orgId: 'org_test', get: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => mocks }));

function Harness({ ids }: { ids: string[] }) {
  const state = useServiceCards(ids);
  return (
    <div>
      {ids.map((id) => (
        <div key={id} data-testid={`row-${id}`}>
          <ServiceCardBadges reservationId={id} state={state} />
        </div>
      ))}
    </div>
  );
}

const reservationIds = (path: string) => path.split('reservationIds=')[1].split(',');

describe('ServiceCardBadges', () => {
  beforeEach(() => vi.clearAllMocks());

  it('charge toute la liste en une requête et affiche les badges de chaque réservation', async () => {
    mocks.get.mockResolvedValue({
      data: [
        {
          reservationId: 'r1',
          customerId: 'c1',
          lifecycle: { status: 'regular', reason: '4 visites en 90 jours' },
          badges: [
            { kind: 'regular', label: 'Habitué', detail: '4 visites en 90 jours' },
            { kind: 'allergy', label: 'Allergie', detail: 'Arachides' },
          ],
        },
        { reservationId: 'r2', customerId: null, lifecycle: null, badges: [] },
      ],
    });

    render(<Harness ids={['r1', 'r2']} />);

    expect(await screen.findByText('Habitué')).toBeInTheDocument();
    expect(screen.getByText('Allergie').closest('li')).toHaveAttribute('title', 'Arachides');
    expect(screen.getByTestId('row-r2')).toBeEmptyDOMElement();
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get.mock.calls[0][0]).toBe('customers/service-cards?reservationIds=r1,r2');
  });

  it('signale une fiche indisponible sans bloquer la liste', async () => {
    mocks.get.mockRejectedValue(new Error('boom'));
    render(<Harness ids={['r1']} />);
    expect(await screen.findByText('Fiche indisponible')).toBeInTheDocument();
  });

  it.each([200, 201, 401])(
    'charge tous les lots pour %i réservations, y compris l’allergie du dernier lot',
    async (total) => {
      const ids = Array.from({ length: total }, (_, i) => `r${String(i).padStart(3, '0')}`);
      const last = ids.at(-1)!;
      mocks.get.mockImplementation(async (path: string) => ({
        data: reservationIds(path).map((reservationId) => ({
          reservationId,
          badges:
            reservationId === last
              ? [{ kind: 'allergy', label: 'Allergie', detail: 'Sésame' }]
              : [],
        })),
      }));

      render(<Harness ids={ids} />);

      await waitFor(() => {
        expect(mocks.get.mock.calls.flatMap(([path]) => reservationIds(path))).toEqual(ids);
      });
      expect(mocks.get).toHaveBeenCalledTimes(Math.ceil(total / 200));
      expect(await within(screen.getByTestId(`row-${last}`)).findByText('Sésame')).toBeVisible();
    },
  );

  it('charge le dernier UUID même si le proxy refuse une URL trop longue', async () => {
    const ids = Array.from(
      { length: 401 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const last = ids.at(-1)!;
    mocks.get.mockImplementation(async (path: string) => {
      if (path.length > 3072) throw new Error('URL trop longue');
      return {
        data: reservationIds(path).map((reservationId) => ({
          reservationId,
          badges:
            reservationId === last
              ? [{ kind: 'allergy', label: 'Allergie', detail: 'Sésame' }]
              : [],
        })),
      };
    });

    render(<Harness ids={ids} />);

    expect(await within(screen.getByTestId(`row-${last}`)).findByText('Sésame')).toBeVisible();
    expect(mocks.get.mock.calls.flatMap(([path]) => reservationIds(path))).toEqual(ids);
    expect(screen.queryByText('Fiche indisponible')).not.toBeInTheDocument();
  });

  it('signale seulement les fiches du lot indisponible', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `r${String(i).padStart(3, '0')}`);
    mocks.get.mockImplementation(async (path: string) => {
      const batch = reservationIds(path);
      if (batch.includes('r200')) throw new Error('offline');
      return {
        data: [...batch, 'r200'].map((reservationId) => ({
          reservationId,
          badges:
            reservationId === 'r000' || reservationId === 'r200'
              ? [{ kind: 'allergy', label: 'Allergie', detail: 'Noix' }]
              : [],
        })),
      };
    });

    render(<Harness ids={ids} />);

    expect(await within(screen.getByTestId('row-r000')).findByText('Noix')).toBeVisible();
    expect(
      await within(screen.getByTestId('row-r200')).findByText('Fiche indisponible'),
    ).toBeVisible();
    expect(screen.getAllByText('Fiche indisponible')).toHaveLength(1);
    expect(within(screen.getByTestId('row-r200')).queryByText('Noix')).not.toBeInTheDocument();
  });

  it('signale une fiche omise même si le serveur répond avec succès', async () => {
    mocks.get.mockResolvedValue({ data: [{ reservationId: 'r1', badges: [] }] });

    render(<Harness ids={['r1', 'r2']} />);

    expect(
      await within(screen.getByTestId('row-r2')).findByText('Fiche indisponible'),
    ).toBeVisible();
    expect(screen.getByTestId('row-r1')).toBeEmptyDOMElement();
  });

  it('ne lance aucune requête sans réservation', async () => {
    render(<Harness ids={[]} />);
    await waitFor(() => expect(mocks.get).not.toHaveBeenCalled());
  });
});
