import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ServiceTimeline } from '../ServiceTimeline';
import type { ServiceContextResponse } from '../service-context';
import { baseContext, dinnerInProgressContext } from './fixtures';

function withPendingWindow(): ServiceContextResponse {
  const base = dinnerInProgressContext();
  const services = base.services.map((service) =>
    service.id !== 'svc:2026-11-13:1' || !service.arrivals
      ? service
      : {
          ...service,
          arrivals: {
            ...service.arrivals,
            windows: service.arrivals.windows.map((window, index) =>
              index === 2 ? { ...window, pendingCovers: 2, pendingArrivals: 1 } : window,
            ),
          },
        },
  );
  return { ...base, services, service: services[1] };
}

describe('ServiceTimeline', () => {
  it('rend la frise par service et par fenêtre, avec le chiffre exact et l’attente distincte', () => {
    render(<ServiceTimeline context={withPendingWindow()} />);
    expect(screen.getByRole('heading', { name: 'Arrivées par demi-heure' })).toBeInTheDocument();
    expect(screen.getByText('Il est 20 h 15')).toBeInTheDocument();
    const lunch = screen.getByRole('group', { name: 'Service 11 h 45 – 14 h' });
    expect(within(lunch).getAllByRole('button')).toHaveLength(1);

    const dinner = screen.getByRole('group', { name: 'Service 18 h 15 – 22 h 45' });
    expect(within(dinner).getAllByRole('button')).toHaveLength(5);
    const peak = within(dinner).getByRole('button', {
      name: '20 h · 17 couverts · 4 réservations · 2 couverts en attente',
    });
    expect(within(peak).getByText('17')).toBeInTheDocument();
    expect(peak.querySelectorAll('[data-segment="requested"]')).toHaveLength(1);
    expect(peak.tabIndex).toBe(-1);
  });

  it('sélectionne un créneau au clic, affiche le détail en page et referme en rendant le focus', () => {
    render(<ServiceTimeline context={dinnerInProgressContext()} />);
    const peak = screen.getByRole('button', { name: '20 h · 17 couverts · 4 réservations' });
    fireEvent.click(peak);
    expect(peak).toHaveAttribute('aria-pressed', 'true');
    const detail = screen.getByRole('region', { name: 'Détail du créneau de 20 h' });
    expect(detail).toHaveTextContent('20 h – 20 h 30');
    expect(detail).toHaveTextContent('17 couverts, 4 réservations');
    expect(within(detail).getByRole('link', { name: 'Voir les réservations' })).toHaveAttribute(
      'href',
      '/dashboard/reservations?date=2026-11-13',
    );
    fireEvent.click(within(detail).getByRole('button', { name: 'Fermer le détail du créneau' }));
    expect(detail).not.toBeInTheDocument();
    expect(document.activeElement).toBe(peak);
  });

  it('navigue au clavier : flèches, Entrée ouvre, Échap ferme sans perdre le focus, Début et Fin', async () => {
    const user = userEvent.setup();
    render(<ServiceTimeline context={dinnerInProgressContext()} />);
    const first = screen.getByRole('button', { name: /^19 h · 6 couverts/ });
    const second = screen.getByRole('button', { name: /^19 h 30 · 12 couverts/ });
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(second);
    expect(second.tabIndex).toBe(0);
    expect(first.tabIndex).toBe(-1);
    await user.keyboard('{Enter}');
    expect(
      screen.getByRole('region', { name: 'Détail du créneau de 19 h 30' }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: /Détail du créneau/ })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(second);
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /^12 h · 17 couverts/ }),
    );
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^21 h · 2 couverts/ }));
  });

  it('service sans arrivée : mention discrète en place, aucune colonne cliquable', () => {
    const context = dinnerInProgressContext();
    const [lunch, dinner] = context.services;
    const emptyDinner = {
      ...dinner,
      arrivals: dinner.arrivals ? { ...dinner.arrivals, windows: [] } : undefined,
    };
    render(
      <ServiceTimeline
        context={{ ...context, services: [lunch, emptyDinner], service: emptyDinner }}
      />,
    );
    expect(screen.getByText('Aucune arrivée prévue')).toBeInTheDocument();
    const emptyGroup = screen.getByRole('group', { name: 'Service 18 h 15 – 22 h 45' });
    expect(within(emptyGroup).queryAllByRole('button')).toHaveLength(0);
    const lunchGroup = screen.getByRole('group', { name: 'Service 11 h 45 – 14 h' });
    expect(within(lunchGroup).getAllByRole('button')).toHaveLength(1);
  });

  it('ne rend rien quand aucune fenêtre n’a d’arrivée (état vide géré par l’observation)', () => {
    const base = baseContext();
    const context: ServiceContextResponse = {
      ...base,
      services: base.services.map((service) => ({
        ...service,
        arrivals: service.arrivals ? { ...service.arrivals, windows: [] } : undefined,
      })),
    };
    const { container } = render(<ServiceTimeline context={context} />);
    expect(container).toBeEmptyDOMElement();
  });
});
