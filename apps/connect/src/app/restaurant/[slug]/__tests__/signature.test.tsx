import { Menu } from '../site-interactions';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAvailability } from '@/lib/api-client';
import { nextServiceDate, openingStatus } from '../signature-days';
import { SignatureReservation } from '../signature-reservation';

vi.mock('@/lib/api-client', () => ({ fetchAvailability: vi.fn() }));

const props = {
  name: 'Maison Test',
  restaurantId: 'r1',
  restaurantSlug: 'maison-test',
  hours: [],
  today: '2026-12-17',
  initialDate: '2026-12-17',
  initialParty: 2,
  initialTimes: ['12:15', '18:15', '19:45'],
  bookUrl: '/book/maison-test?source=restaurant&utm=menu&connectVisit=visit',
  track: false,
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const fetchSlots = vi.mocked(fetchAvailability);
afterEach(() => vi.resetAllMocks());

describe('Réservation Signature', () => {
  beforeEach(() => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true;
      },
      close(this: HTMLDialogElement) {
        this.open = false;
        this.dispatchEvent(new Event('close'));
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  });
  it('ouvre le formulaire intégré avec le suivi et le créneau sélectionné', () => {
    render(<SignatureReservation {...props} />);
    fireEvent.click(screen.getByRole('link', { name: /Continuer/ }));
    expect(screen.getByTitle('Réserver chez Maison Test')).toHaveAttribute(
      'src',
      props.bookUrl + '&date=2026-12-17&partySize=2&time=12:15&from=preview&surface=connect',
    );
  });
  it('conserve le dîner et le suivi quand la taille de la table change', async () => {
    fetchSlots.mockResolvedValue({
      restaurantId: 'r1',
      date: props.today,
      partySize: 3,
      slots: [
        { time: '12:15', available: true },
        { time: '18:15', available: false },
        { time: '19:45', available: true },
      ],
    });
    render(<SignatureReservation {...props} />);
    fireEvent.click(button(/Horaire/));
    fireEvent.click(button('19:45'));
    fireEvent.click(button(/Convives/));
    fireEvent.click(button('3 personnes'));
    expect(screen.queryByRole('link')).toBeNull();
    const link = await screen.findByRole('link', { name: /Continuer/ });
    expect(fetchSlots).toHaveBeenLastCalledWith('maison-test', {
      date: props.today,
      partySize: 3,
    });
    expect(link).toHaveAttribute(
      'href',
      props.bookUrl + '&date=2026-12-17&partySize=3&time=19:45&from=preview',
    );
    fireEvent.click(button(/Horaire/));
    expect(screen.queryByRole('button', { name: '18:15' })).toBeNull();
  });
  it('propose seulement une alternative vérifiée et attend le choix du client', async () => {
    fetchSlots.mockResolvedValue({
      restaurantId: 'r1',
      date: '2026-12-18',
      partySize: 2,
      slots: [{ time: '20:15', available: true }],
    });
    render(<SignatureReservation {...props} initialTimes={[]} />);
    const next = await screen.findByRole('button', { name: /Voir le 18 décembre/ });
    expect(button(/Date/)).toHaveTextContent('17 décembre');
    fireEvent.click(next);
    expect(await screen.findByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('date=2026-12-18&partySize=2&time=20:15'),
    );
  });
  it('propose de réessayer après une panne et ne transmet aucun ancien créneau', async () => {
    fetchSlots.mockResolvedValue(null);
    render(<SignatureReservation {...props} />);
    fireEvent.click(button(/Date/));
    fireEvent.click(button('vendredi 18 décembre 2026'));
    await screen.findByText('Réessayer');
    expect(screen.getByRole('link').getAttribute('href')).not.toContain('time=');
    expect(fetchSlots).toHaveBeenCalledTimes(1);
  });
});

describe('Horaires locaux', () => {
  const hours = [
    { day: 'thursday', open: '19:00', close: '01:00' },
    { day: 'saturday', open: '12:00', close: '14:00' },
  ];
  it('passe les jours fermés y compris à la fin de l’année', () => {
    expect(nextServiceDate('2026-12-31', hours)).toBe('2027-01-02');
  });
  it('tient compte des fermetures exceptionnelles sur plusieurs services', () => {
    const closures = [{ startDate: '2026-12-31', endDate: '2027-01-03' }];
    expect(nextServiceDate('2026-12-30', hours, closures)).toBe('2027-01-07');
    expect(
      openingStatus('2026-12-31', hours, 'Europe/Paris', new Date('2026-12-31T19:00:00Z'), closures)
        ?.open,
    ).toBe(false);
  });
  it('respecte le service de la veille après minuit à Paris', () => {
    expect(
      openingStatus('2027-01-01', hours, 'Europe/Paris', new Date('2026-12-31T23:30:00Z')),
    ).toEqual({ open: true, text: 'Ouvert jusqu’à 01h00' });
  });
});

describe('Carte du site générique', () => {
  const categories = [
    {
      name: 'Entrées',
      image: '',
      dishes: [{ name: 'Soupe de saison', description: 'Potimarron', price: '8', image: '' }],
    },
    {
      name: 'Plats',
      image: '',
      dishes: [
        { name: 'Risotto aux champignons', description: 'Parmesan', price: '18,50', image: '' },
      ],
    },
  ];
  it('remplace les plats et les prix quand on change de catégorie', () => {
    render(<Menu categories={categories} first={0} />);
    expect(screen.getByText('Soupe de saison')).toBeInTheDocument();
    fireEvent.click(button('Plats'));
    expect(button('Plats')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Soupe de saison')).toBeNull();
    expect(screen.getByText('Risotto aux champignons')).toHaveTextContent('18,50 €');
  });
});
