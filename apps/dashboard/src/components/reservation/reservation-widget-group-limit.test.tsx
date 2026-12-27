import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReservationWidget from './reservation-widget';

const ALL_DAY = Object.fromEntries(
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [
    day,
    { open: '12:00', close: '22:00' },
  ]),
);

function open(party: number, restaurant: Record<string, unknown>) {
  const json = (data: unknown) =>
    ({ ok: true, status: 200, text: async () => JSON.stringify(data) }) as unknown as Response;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.includes('/availability')
        ? json({ slots: [] })
        : json({ id: 'r1', name: 'Chez Suppernote', openingHours: ALL_DAY, ...restaurant }),
    ),
  );
  return render(
    <ReservationWidget restaurantId="r1" query={new URLSearchParams(`party=${party}`)} />,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('groupe au-delà de la limite en ligne', () => {
  it('propose d’appeler au lieu d’annoncer complet', async () => {
    const widget = open(6, { maxPartySize: 4, contactPhone: '+33199004217' });
    expect(await widget.findByText(/La réservation en ligne va jusqu’à 4 personnes/)).toBeTruthy();
    expect(widget.getByRole('button', { name: /Appeler le restaurant/ })).toHaveProperty(
      'disabled',
      false,
    );
    expect(widget.queryByText(/Complet|Toutes les tables/)).toBeNull();
  });

  it('sans numéro, demande de contacter le restaurant', async () => {
    const widget = open(6, { maxPartySize: 4, contactPhone: null });
    expect(await widget.findByText(/contactez le restaurant/)).toBeTruthy();
    expect(widget.getByRole('button', { name: /4 personnes au plus/ })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('dans la limite, un jour sans créneau reste complet', async () => {
    const widget = open(4, { maxPartySize: 4, contactPhone: '+33199004217' });
    expect(await widget.findByText('Complet ce jour-là')).toBeTruthy();
  });
});
