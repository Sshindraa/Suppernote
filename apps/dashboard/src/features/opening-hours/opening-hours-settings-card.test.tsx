import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ patch: vi.fn(), role: 'OWNER' as string }));
vi.mock('@/lib/api', () => ({ useApi: () => ({ patch: mocks.patch, orgId: 'restaurant-1' }) }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { role: mocks.role } }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

import type { Restaurant } from '@/types/api';
import { OpeningHoursSettingsCard } from './opening-hours-settings-card';

const SERVICES = [
  { open: '12:00', close: '14:30', lastBooking: '14:00' },
  { open: '19:00', close: '22:30', lastBooking: '22:00' },
];
const RESTAURANT = {
  id: 'restaurant-1',
  name: 'Chez Test',
  timezone: 'Europe/Paris',
  openingHours: {
    tue: { open: '12:00', close: '22:30', lastBooking: '22:00', slots: SERVICES },
  },
  closures: [
    { startDate: '2000-01-01', endDate: '2000-01-02', label: 'Passé' },
    { startDate: '2099-08-10', endDate: '2099-08-20', label: 'Congés d’été' },
  ],
  exposureSettings: { capacitySpecials: { serviceDurationMinutes: 90 } },
} as unknown as Restaurant;

function renderCard(restaurant: Restaurant | null = RESTAURANT, onSaved = vi.fn()) {
  render(<OpeningHoursSettingsCard restaurant={restaurant} onSaved={onSaved} />);
  return onSaved;
}

describe('Réglages : horaires et fermetures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = 'OWNER';
    mocks.patch.mockResolvedValue({});
  });
  afterEach(cleanup);

  it('affiche un état de chargement tant que le restaurant n’est pas là', () => {
    renderCard(null);
    expect(screen.queryByText('Horaires d’ouverture')).not.toBeInTheDocument();
  });

  it('enregistre les horaires hebdomadaires déjà activés, sans second choix à faire', async () => {
    const onSaved = renderCard();
    const save = screen.getByRole('button', { name: 'Enregistrer les horaires' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(mocks.patch).toHaveBeenCalled());
    const [path, body] = mocks.patch.mock.calls[0];
    expect(path).toBe('restaurants/restaurant-1');
    expect(body.openingHours.tue.slots).toEqual(SERVICES);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('enregistre la durée d’un repas dans les règles', async () => {
    renderCard();
    const save = screen.getByRole('button', { name: 'Enregistrer la durée' });
    expect(save).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Durée d’un repas' }), {
      key: 'Enter',
    });
    fireEvent.click(screen.getByRole('option', { name: '2 h' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la durée' }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('restaurants/restaurant-1', {
        capacitySpecials: { serviceDurationMinutes: 120 },
      }),
    );
  });

  it('liste les fermetures à venir seulement, et en supprime une', async () => {
    renderCard();
    expect(screen.getByText('Congés d’été')).toBeInTheDocument();
    expect(screen.queryByText('Passé')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Supprimer la fermeture/ }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('restaurants/restaurant-1', { closures: [] }),
    );
  });

  it('ajoute une plage, puis signale les réservations existantes sans rien annuler', async () => {
    mocks.patch.mockResolvedValue({
      closures: [],
      closureConflicts: [{ startDate: '2099-12-24', endDate: '2099-12-26', count: 3 }],
    });
    renderCard();
    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2099-12-24' } });
    fireEvent.change(screen.getByLabelText('Au (facultatif)'), { target: { value: '2099-12-26' } });
    fireEvent.change(screen.getByLabelText('Libellé (facultatif)'), {
      target: { value: ' Noël ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la fermeture' }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('restaurants/restaurant-1', {
        closures: [
          { startDate: '2099-08-10', endDate: '2099-08-20', label: 'Congés d’été' },
          { startDate: '2099-12-24', endDate: '2099-12-26', label: 'Noël' },
        ],
      }),
    );
    expect(await screen.findByText(/3 réservations actives/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ouvrir le carnet' })).toHaveAttribute(
      'href',
      '/dashboard/reservations?date=2099-12-24',
    );
    expect(screen.getByText(/Rien n’a été annulé/)).toBeInTheDocument();
  });

  it('montre l’erreur quand l’enregistrement échoue', async () => {
    mocks.patch.mockRejectedValue(new Error('Une fermeture ne peut pas être dans le passé.'));
    renderCard();
    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2099-12-24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la fermeture' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('dans le passé');
  });

  it('ne permet aucune modification en lecture seule', () => {
    mocks.role = 'READ_ONLY';
    renderCard();
    expect(screen.getByRole('button', { name: 'Ajouter la fermeture' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enregistrer les horaires' })).toBeDisabled();
    expect(screen.getByLabelText('Du')).toBeDisabled();
  });
});
