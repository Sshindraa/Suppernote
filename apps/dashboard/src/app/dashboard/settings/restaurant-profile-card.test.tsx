import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RestaurantProfileCard } from './restaurant-profile-card';

const mocks = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => ({ ...mocks, orgId: 'site-1' }) }));
vi.mock('@/features/onboarding/onboarding-provider', () => ({
  useOnboarding: () => ({
    state: null,
    identityDraft: null,
    placeImportDraft: null,
    setIdentityDraft: vi.fn(),
    updateTask: vi.fn(),
  }),
}));

const restaurant = {
  id: 'site-1',
  name: 'Le Bistrot',
  slug: 'le-bistrot',
  description: 'Avant',
  formattedAddress: '1 rue du Four',
  postalCode: '75001',
  city: 'Paris',
  country: 'FR',
  lat: 48.86,
  lng: 2.34,
  cuisineType: ['française'],
  priceRange: 2,
  dietary: [],
  ambiance: [],
  openingHours: {},
  practicalInfo: {
    terrace: false,
    parking: 'none',
    accessible: true,
    pets: 'no',
    kidsMenu: false,
    privatization: false,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation(async (path: string) =>
    path === 'restaurant/onboarding' ? { restaurant } : { available: true },
  );
  mocks.patch.mockResolvedValue({});
  mocks.put.mockResolvedValue({ practicalInfo: restaurant.practicalInfo, ambiance: [] });
});

it('enregistre la fiche du site sélectionné avec la route Connect', async () => {
  render(<RestaurantProfileCard />);
  const description = await screen.findByLabelText(/Présentation/);
  expect(
    screen.getByText(
      'Utilisées par Léa au téléphone ; seules certaines apparaissent sur votre page publique.',
    ),
  ).toBeInTheDocument();
  fireEvent.change(description, { target: { value: 'Nouvelle description' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la fiche' }));
  await waitFor(() =>
    expect(mocks.patch).toHaveBeenCalledWith(
      'restaurants/site-1/connect',
      expect.objectContaining({ description: 'Nouvelle description' }),
    ),
  );
  expect(await screen.findByText('Fiche enregistrée.')).toBeInTheDocument();
});

it('conserve les réponses pratiques après une erreur et permet de réessayer', async () => {
  mocks.put.mockRejectedValueOnce(new Error('Panne'));
  render(<RestaurantProfileCard />);
  const parking = await screen.findByRole('group', { name: 'Parking' });
  fireEvent.click(within(parking).getByRole('button', { name: 'Sur place' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les informations pratiques' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Vos réponses sont conservées');
  expect(within(parking).getByRole('button', { name: 'Sur place' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  mocks.put.mockResolvedValueOnce({
    practicalInfo: { ...restaurant.practicalInfo, parking: 'onsite' },
    ambiance: [],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les informations pratiques' }));
  await waitFor(() =>
    expect(mocks.put).toHaveBeenLastCalledWith('restaurant/onboarding/practical', {
      practicalInfo: { parking: 'onsite' },
    }),
  );
  expect(await screen.findByText('Informations pratiques enregistrées.')).toBeInTheDocument();
});

it('conserve la fiche lorsque la sauvegarde Connect échoue', async () => {
  mocks.patch.mockRejectedValueOnce(new Error('Panne'));
  render(<RestaurantProfileCard />);
  const description = await screen.findByLabelText(/Présentation/);
  fireEvent.change(description, { target: { value: 'Texte conservé' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la fiche' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Votre saisie est conservée');
  expect(description).toHaveValue('Texte conservé');
});

it('conserve la terrasse enregistrée lors de la modification suivante de la fiche', async () => {
  mocks.put.mockResolvedValueOnce({
    practicalInfo: { ...restaurant.practicalInfo, terrace: true },
    ambiance: ['terrasse'],
  });
  render(<RestaurantProfileCard />);
  const terrace = await screen.findByRole('group', { name: 'Terrasse' });
  fireEvent.click(within(terrace).getByRole('button', { name: 'Oui' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les informations pratiques' }));
  await screen.findByText('Informations pratiques enregistrées.');
  fireEvent.change(screen.getByLabelText(/Présentation/), {
    target: { value: 'Texte mis à jour' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la fiche' }));
  await waitFor(() => expect(mocks.patch).toHaveBeenCalled());
  expect(mocks.patch.mock.calls[0][1]).not.toHaveProperty('ambiance');
});
