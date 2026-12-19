import { fireEvent, render, screen, within } from '@testing-library/react';
import { format } from 'date-fns';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ServiceToday from './ServiceToday';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ useApi: () => ({ get }) }));

const today = format(new Date(), 'yyyy-MM-dd');

describe('Service du jour', () => {
  beforeEach(() => get.mockReset());

  it('regroupe les couverts du briefing par heure et ouvre le bon dossier', async () => {
    const lunch = { reservedAt: `${today}T12:30`, partySize: 2, status: 'CONFIRMED' };
    get.mockResolvedValue([
      { ...lunch, id: 'a', customerName: 'Client A', table: { name: 'Terrasse' } },
      { ...lunch, id: 'b', state: 'SEATED', partySize: 4 },
      { ...lunch, id: 'c', state: 'CANCELLED' },
      { ...lunch, id: 'd', state: 'NO_SHOW' },
      { ...lunch, id: 'e', state: 'COMPLETED' },
      { ...lunch, id: 'f', state: 'PENDING', reservedAt: `${today}T19:00` },
    ]);
    render(<ServiceToday demo={false} />);
    const service = await screen.findByRole('region', { name: 'Service du jour' });
    expect(get).toHaveBeenCalledWith(
      `v2/reservations/day?date=${today}`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(service).toHaveTextContent('8 couverts');
    expect(service).toHaveTextContent('Midi · 75 %');
    expect(service).toHaveTextContent('Soir · 25 %');
    expect(service).toHaveTextContent('3 réservations · 4 couverts en salle');
    fireEvent.click(screen.getByRole('button', { name: 'Soir 2' }));
    expect(screen.getByRole('button', { name: /19:00 · 2 couverts/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Midi 6' }));
    fireEvent.click(screen.getByRole('button', { name: '12:30 · 6 couverts · 2 réservations' }));
    const dialog = screen.getByRole('dialog', { name: 'Arrivées à 12:30' });
    expect(within(dialog).getByRole('link', { name: /Client A Terrasse/ })).toHaveAttribute(
      'href',
      `/dashboard/reservations?date=${today}&reservation=a`,
    );
  });

  it('distingue la panne du service vide et permet de réessayer', async () => {
    get.mockRejectedValueOnce(new Error()).mockResolvedValueOnce([]);
    render(<ServiceToday demo={false} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Service du jour indisponible');
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Aucune arrivée prévue aujourd’hui.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('garde la démonstration isolée sans lien vers une fausse réservation', () => {
    render(<ServiceToday demo />);
    fireEvent.click(screen.getByRole('button', { name: /20:00 · 12 couverts/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3);
    expect(within(dialog).queryByRole('link')).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});
