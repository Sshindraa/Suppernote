import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ServiceOverview } from '../ServiceOverview';
import { baseContext, closedContext, dinnerInProgressContext } from './fixtures';

describe('ServiceOverview', () => {
  it('chargement : squelette stable avec aria-busy, sans chiffre ni frise inventés', () => {
    render(
      <ServiceOverview
        status="loading"
        data={null}
        error={null}
        retrying={false}
        onRetry={() => {}}
      />,
    );
    const region = screen.getByRole('region', { name: 'Mon restaurant aujourd’hui' });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Chargement du service du jour')).toBeInTheDocument();
    expect(screen.queryByText(/couverts/)).not.toBeInTheDocument();
  });

  it('erreur : DataFetchError avec Réessayer, jamais un faux vide', () => {
    const onRetry = vi.fn();
    render(
      <ServiceOverview
        status="error"
        data={null}
        error="Le service est momentanément indisponible."
        retrying={false}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Le service est momentanément indisponible.',
    );
    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('rôle non autorisé : message calme sans chiffre ni action', () => {
    render(
      <ServiceOverview
        status="forbidden"
        data={null}
        error="Le contexte de service est réservé aux responsables de l’établissement."
        retrying={false}
        onRetry={() => {}}
      />,
    );
    expect(
      screen.getByText('Le contexte de service est réservé aux responsables de l’établissement.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('données : chiffre contextuel, observation, frise et services', () => {
    render(
      <ServiceOverview
        status="ready"
        data={dinnerInProgressContext()}
        error={null}
        retrying={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText('couverts encore attendus').closest('p')).toHaveTextContent('47');
    expect(screen.getByText('couverts encore attendus')).toBeInTheDocument();
    expect(screen.getByText('Prochaine arrivée à 20 h 30 · 10 couverts.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Arrivées par demi-heure' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Services' })).toBeInTheDocument();
  });

  it('données partielles : avertissements de fiabilité et réservations hors horaires affichés', () => {
    const context = {
      ...dinnerInProgressContext(),
      reliability: {
        level: 'PARTIAL' as const,
        issues: [
          {
            code: 'CONFIRMATION_CONDITIONS_UNAVAILABLE',
            message: 'Les conditions de confirmation n’ont pas pu être lues.',
          },
        ],
        seatingTracking: 'MANUAL_NOT_LIVE' as const,
      },
      unassigned: {
        date: '2026-11-13',
        reason: 'OUTSIDE_OPENING_HOURS' as const,
        reservations: 3,
        covers: 12,
        pending: { reservations: 0, covers: 0 },
      },
    };
    render(
      <ServiceOverview
        status="ready"
        data={context}
        error={null}
        retrying={false}
        onRetry={() => {}}
      />,
    );
    expect(
      screen.getByText('Les conditions de confirmation n’ont pas pu être lues.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('12 couverts réservés hors des horaires d’ouverture (3 réservations).'),
    ).toBeInTheDocument();
  });

  it('rafraîchissement en erreur : les données précédentes restent affichées', () => {
    render(
      <ServiceOverview
        status="error"
        data={dinnerInProgressContext()}
        error="Actualisation impossible."
        retrying
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText('couverts encore attendus').closest('p')).toHaveTextContent('47');
    expect(screen.getByRole('alert')).toHaveTextContent('Actualisation impossible.');
    expect(screen.getByRole('button', { name: /Nouvel essai/ })).toBeDisabled();
  });

  it('journée fermée : état explicite et prochaine ouverture, sans frise ni services', () => {
    render(
      <ServiceOverview
        status="ready"
        data={closedContext()}
        error={null}
        retrying={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.getAllByText('Fermé aujourd’hui')).toHaveLength(1);
    expect(screen.getByText('Prochaine ouverture : demain à 12 h.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Services' })).not.toBeInTheDocument();
  });

  it('horaires inconnus : aucun total inventé', () => {
    render(
      <ServiceOverview
        status="ready"
        data={baseContext({ operationalContext: 'HOURS_UNKNOWN', services: [], service: null })}
        error={null}
        retrying={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.getAllByText('Horaires indisponibles')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: /Arrivées/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/couverts réservés/)).not.toBeInTheDocument();
  });

  it('aucune arrivée : message factuel, pas de frise vide, synthèse conservée', () => {
    const base = baseContext();
    const context = {
      ...base,
      services: base.services.map((service) => ({
        ...service,
        arrivals: service.arrivals ? { ...service.arrivals, windows: [] } : undefined,
      })),
    };
    render(
      <ServiceOverview
        status="ready"
        data={context}
        error={null}
        retrying={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText('Aucune arrivée prévue aujourd’hui.')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Arrivées par demi-heure' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Services' })).toBeInTheDocument();
  });
});
