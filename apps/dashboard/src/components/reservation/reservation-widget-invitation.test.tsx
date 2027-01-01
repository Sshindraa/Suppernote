import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReservationWidget from './reservation-widget';

const ALL_DAY = Object.fromEntries(
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [
    day,
    { open: '12:00', close: '22:00' },
  ]),
);

const inTenDays = () => {
  const date = new Date();
  date.setDate(date.getDate() + 10);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function open(query: string, slots: string[], openingHours: unknown = ALL_DAY) {
  const json = (data: unknown) =>
    ({ ok: true, status: 200, text: async () => JSON.stringify(data) }) as unknown as Response;
  const fetchSpy = vi.fn(async (url: string) =>
    url.includes('/availability')
      ? json({ slots })
      : json({ id: 'r1', name: 'Chez Suppernote', openingHours }),
  );
  vi.stubGlobal('fetch', fetchSpy);
  return {
    fetchSpy,
    ...render(<ReservationWidget restaurantId="r1" query={new URLSearchParams(query)} />),
  };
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

describe('page ouverte depuis une invitation', () => {
  it('ouvre le jour annoncé sur le dîner', async () => {
    const date = inTenDays();
    const widget = open(`date=${date}&service=soir`, ['12:00', '20:00']);
    expect(await widget.findByRole('button', { name: 'Choisir le créneau 20h00' })).toBeTruthy();
    expect(widget.queryByRole('button', { name: 'Choisir le créneau 12h00' })).toBeNull();
    expect(widget.queryByText(/invitation/)).toBeNull();
    expect(widget.fetchSpy.mock.calls.at(-1)?.[0]).toContain(`date=${date}`);
  });

  it('dit que le soir annoncé est complet et reste sur le même jour', async () => {
    const date = inTenDays();
    const widget = open(`date=${date}&service=soir`, ['12:00']);
    await waitFor(() => expect(widget.getByText(/Il n’y a plus de table .* soir/)).toBeTruthy());
    expect(
      widget.fetchSpy.mock.calls.every(([url]) => !url.includes('date=') || url.includes(date)),
    ).toBe(true);
  });

  it('dit que le restaurant ne sert pas ce soir-là', async () => {
    const lunchOnly = Object.fromEntries(
      Object.keys(ALL_DAY).map((day) => [day, { open: '12:00', close: '14:00' }]),
    );
    const widget = open(`date=${inTenDays()}&service=soir`, ['12:00'], lunchOnly);
    await waitFor(() => expect(widget.getByText(/n’a pas de service .* soir/)).toBeTruthy());
  });

  it('prévient quand la date de l’invitation est passée', async () => {
    const widget = open('date=2020-01-02&service=soir', ['20:00']);
    await waitFor(() => expect(widget.getByText(/n’est plus réservable/)).toBeTruthy());
  });
});

describe('réservation test lancée avant l’essai', () => {
  it('présente le jeton à chaque lecture, pour que l’API ouvre les créneaux', async () => {
    const widget = open('testBooking=jeton-test', ['20:00']);
    await waitFor(() =>
      expect(widget.fetchSpy.mock.calls.some(([url]) => url.includes('/availability'))).toBe(true),
    );
    for (const [url] of widget.fetchSpy.mock.calls) expect(url).toContain('testBooking=jeton-test');
  });
});
