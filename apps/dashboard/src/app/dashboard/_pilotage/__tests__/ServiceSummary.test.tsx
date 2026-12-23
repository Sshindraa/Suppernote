import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ServiceSummary } from '../ServiceSummary';
import {
  baseContext,
  dinnerInProgressContext,
  makeArrivals,
  makeIndicators,
  makeService,
} from './fixtures';

describe('ServiceSummary', () => {
  it('liste un item par service réel et déplie créneaux et particularités en place', () => {
    const services = baseContext().services;
    render(<ServiceSummary services={services} />);
    const lunchButton = screen.getByRole('button', { name: /Service 12 h – 14 h 30/ });
    const dinnerButton = screen.getByRole('button', { name: /Service 19 h – 23 h/ });
    expect(lunchButton).toHaveAttribute('aria-expanded', 'false');
    expect(lunchButton).toHaveTextContent('12');
    expect(lunchButton).toHaveTextContent('couverts réservés');
    expect(dinnerButton).toHaveTextContent('11');

    fireEvent.click(lunchButton);
    expect(lunchButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Couverts réservés')).toBeInTheDocument();
    expect(screen.getByText('Créneaux d’arrivée')).toBeInTheDocument();
    expect(screen.getByText('12 h – 12 h 30')).toBeInTheDocument();
    expect(screen.getByText(/6 couverts réservés · 2 réservations/)).toBeInTheDocument();
    expect(screen.getByText('Dernier créneau de réservation : 14 h.')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Voir les réservations du mardi 22 décembre/ }),
    ).toHaveAttribute('href', '/dashboard/reservations?date=2026-12-22');

    fireEvent.click(lunchButton);
    expect(screen.queryByText('Créneaux d’arrivée')).not.toBeInTheDocument();
  });

  it('service en cours : encore attendus et attente séparée du volume confirmé', () => {
    const dinner = dinnerInProgressContext().services[1];
    render(<ServiceSummary services={[dinner]} />);
    const button = screen.getByRole('button', { name: 'Détail du service' });
    // L'état et le total sont déjà lus en tête de feuille : pas de répétition.
    expect(button).not.toHaveTextContent('47');
    fireEvent.click(button);
    expect(screen.getByText('Encore attendus')).toBeInTheDocument();
    expect(screen.getByText('Votre réponse')).toBeInTheDocument();
    expect(screen.getByText('4 couverts en attente')).toBeInTheDocument();
  });

  it('un seul service : une seule ligne, sans faux second service', () => {
    const lunch = baseContext().services[0];
    render(<ServiceSummary services={[lunch]} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText(/19 h – 23 h/)).not.toBeInTheDocument();
  });

  it('gère service après minuit, absence de créneaux et indicateurs indisponibles', () => {
    const afterMidnight = makeService({
      id: 'svc:2026-12-18:0',
      startLocal: '2026-12-18T18:00',
      endLocal: '2026-12-19T02:00',
      status: 'IN_PROGRESS',
      arrivals: makeArrivals([]),
      indicators: makeIndicators({ confirmedForService: 12, stillExpected: 8 }),
    });
    const withoutIndicators = makeService({
      id: 'svc:2026-12-18:1',
      index: 1,
      operatingDate: '2026-12-18',
      startLocal: '2026-12-18T19:00',
      endLocal: '2026-12-18T23:00',
    });
    render(
      <ServiceSummary
        services={[afterMidnight, { ...withoutIndicators, indicators: undefined }]}
      />,
    );
    const midnightButton = screen.getByRole('button', { name: /Service 18 h – 2 h/ });
    fireEvent.click(midnightButton);
    expect(screen.getByText(/Service après minuit : fin à 2 h/)).toBeInTheDocument();
    expect(screen.getByText('Aucune arrivée prévue pour ce service.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Service 19 h – 23 h/ }));
    expect(screen.getByText('Indicateurs indisponibles pour ce service.')).toBeInTheDocument();
  });
});
