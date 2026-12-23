import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ServiceTimeline } from '../ServiceTimeline';
import type { TimelineSimulation } from '../decisions';
import {
  BUSY_WINDOWS,
  busySheetReservations,
  referenceRequest,
  referenceSheetContext,
  referenceSheetReservations,
} from './sheet-fixtures';

const EXAMINE = 'Examiner la demande de Sarah Benali, 8 personnes à 20 h';

function simulation(slotIndex: number): TimelineSimulation {
  return {
    serviceId: 'svc:2026-12-21:1',
    slotIndex,
    covers: 8,
    originalSlotIndex: 2,
    selectableSlotIndexes: [3, 4, 5, 6, 7],
  };
}

function heights(kind: string): string[] {
  return [...document.querySelectorAll<HTMLElement>(`[data-segment="${kind}"]`)].map(
    (node) => node.style.height,
  );
}

function sheet(props: Partial<Parameters<typeof ServiceTimeline>[0]> = {}) {
  const context = props.context ?? referenceSheetContext();
  return (
    <ServiceTimeline
      reservations={{ status: 'ready', rows: referenceSheetReservations() }}
      request={referenceRequest(context)}
      requestName="Sarah Benali"
      allowGuestNames
      {...props}
      context={context}
    />
  );
}

describe('ServiceTimeline — feuille de service', () => {
  it('distingue réservé et en attente, ancre la demande et l’ouvre d’un seul geste', () => {
    const onActivateRequest = vi.fn();
    render(sheet({ onActivateRequest }));
    expect(screen.getByRole('group', { name: 'Service 19 h – 23 h' })).toHaveTextContent(
      /34 réservés\s*8 en attente/,
    );
    expect(heights('reserved')).toHaveLength(17);
    expect(heights('requested')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: EXAMINE }));
    expect(onActivateRequest).toHaveBeenCalledWith('reservations:manual_validation:res-1');
  });

  it('ouvre le détail d’un créneau sur place : heures, tailles, noms autorisés, puis rend le focus', () => {
    render(sheet());
    const slot = screen.getByRole('button', { name: /^20 h · 4 couverts/ });
    fireEvent.click(slot);
    const detail = screen.getByRole('region', { name: 'Détail du créneau de 20 h' });
    const groups = within(within(detail).getByRole('list')).getAllByRole('listitem');
    expect(groups).toHaveLength(3);
    expect(groups[0]).toHaveTextContent(/20 h\s*2 personnes\s*Camille Durand/);
    expect(groups[1]).toHaveTextContent(/20 h 05\s*2 personnes\s*Louis Perrin/);
    expect(groups[2]).toHaveTextContent(/20 h\s*8 personnes\s*Sarah Benali\s*en attente/);

    fireEvent.click(within(detail).getByRole('button', { name: 'Créneau suivant' }));
    fireEvent.click(screen.getByRole('button', { name: 'Créneau précédent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fermer le détail du créneau' }));
    expect(screen.queryByRole('region', { name: /Détail du créneau/ })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(slot);
  });

  it('n’affiche aucun nom quand le rôle n’y est pas autorisé', () => {
    render(sheet({ allowGuestNames: false, requestName: null }));
    fireEvent.click(screen.getByRole('button', { name: /^20 h · 4 couverts/ }));
    expect(document.body).not.toHaveTextContent(/Camille Durand|Sarah Benali/);
    expect(screen.getByRole('region', { name: /Détail du créneau/ })).toHaveTextContent(
      '2 personnes',
    );
  });

  it('comparaison : seule la demande change de place, l’échelle et les réservés restent immobiles', () => {
    const { rerender } = render(sheet());
    const reserved = heights('reserved');
    const requested = heights('requested');
    rerender(sheet({ simulation: simulation(2) }));
    expect(heights('reserved')).toEqual(reserved);
    expect(heights('requested')).toEqual(requested);
    expect(heights('tried')).toEqual([]);
    rerender(sheet({ simulation: simulation(3) }));
    expect(heights('reserved')).toEqual(reserved);
    // L'heure demandée garde sa trace pointillée, l'heure essayée est hachurée, même hauteur.
    expect(heights('requested')).toEqual(requested);
    expect(heights('tried')).toEqual(requested);
  });

  it('les heures deviennent le sélecteur : passées exclues, retour à l’origine sans index', () => {
    const onCompare = vi.fn();
    render(sheet({ simulation: simulation(3), onCompare }));
    expect(screen.queryByRole('button', { name: EXAMINE })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Comparer à/ })).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /19 h/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Comparer à 20 h 30' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Comparer à 21 h' }));
    expect(onCompare).toHaveBeenLastCalledWith(4);
    fireEvent.click(screen.getByRole('button', { name: /^Heure demandée/ }));
    expect(onCompare).toHaveBeenLastCalledWith(null);
  });

  it('le détail ouvert avant l’examen de la demande est retrouvé au retour', () => {
    const { rerender } = render(sheet());
    fireEvent.click(screen.getByRole('button', { name: /^21 h · 8 couverts/ }));
    rerender(sheet({ simulation: simulation(3) }));
    expect(screen.queryByRole('region', { name: /Détail du créneau/ })).not.toBeInTheDocument();
    rerender(sheet());
    expect(screen.getByRole('region', { name: 'Détail du créneau de 21 h' })).toBeInTheDocument();
  });

  it('détail partiel, en erreur ou en chargement : totaux gardés, aucun groupe inventé', () => {
    const rows = referenceSheetReservations().filter((row) => row.id !== 'g-2000b');
    const { rerender } = render(sheet({ reservations: { status: 'ready', rows } }));
    fireEvent.click(screen.getByRole('button', { name: /^20 h · 4 couverts/ }));
    const detail = () => screen.getByRole('region', { name: 'Détail du créneau de 20 h' });
    expect(detail()).toHaveTextContent('Détail incomplet : 2 couverts sans heure exacte.');

    const retry = vi.fn();
    rerender(
      sheet({
        reservations: { status: 'error', rows: null, error: 'Lecture impossible.' },
        onRetryReservations: retry,
      }),
    );
    expect(detail()).toHaveTextContent('Les totaux restent justes.');
    expect(within(detail()).queryByRole('list')).not.toBeInTheDocument();
    fireEvent.click(within(detail()).getByRole('button', { name: 'Réessayer' }));
    expect(retry).toHaveBeenCalledTimes(1);
    // Une fenêtre sans groupes connus est un bloc plein : huit fenêtres, huit blocs.
    expect(heights('reserved')).toHaveLength(8);

    rerender(sheet({ reservations: { status: 'loading', rows: null } }));
    expect(detail()).toHaveTextContent('Chargement des groupes…');
  });

  it('carnet vide avec une demande : seule la demande est dessinée', () => {
    render(
      sheet({
        context: referenceSheetContext({ empty: true }),
        reservations: {
          status: 'ready',
          rows: referenceSheetReservations().filter((row) => row.state === 'PENDING'),
        },
      }),
    );
    expect(screen.getByRole('button', { name: EXAMINE })).toBeInTheDocument();
    expect(heights('reserved')).toHaveLength(0);
    expect(screen.getByRole('group', { name: /Service/ })).toHaveTextContent('0 réservé');
  });

  it('étiquette : heure et taille avant tout geste, nom abrégé, nom complet annoncé', () => {
    render(sheet({ requestName: 'Sarah Benali' }));
    expect(screen.getByText('20 h · 8 pers. · Sarah B.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: EXAMINE })).toBeInTheDocument();
    cleanup();
    render(sheet({ requestName: 'M. Dupont' }));
    expect(screen.getByText('20 h · 8 pers. · M. Dupont')).toBeInTheDocument();
    cleanup();
    // Sans droit sur le nom : l'heure et la taille seules.
    render(sheet({ requestName: null }));
    expect(screen.getByText('20 h · 8 pers.')).toBeInTheDocument();
  });

  it('service chargé : chaque heure reste présente et son total exact', () => {
    const rows = busySheetReservations();
    render(
      sheet({
        context: referenceSheetContext({ windows: BUSY_WINDOWS, rows }),
        reservations: { status: 'ready', rows },
      }),
    );
    const slots = screen.getAllByRole('button', { name: /couverts? · \d+ réservation/ });
    // Repère court (téléphone) et heure entière (écrans larges) ; l'heure demandée reste entière.
    expect(slots.map((slot) => slot.textContent)).toEqual([
      '19 h19:0014',
      '3019:3022',
      '20:0018',
      '3020:3024',
      '21 h21:0020',
      '3021:3016',
      '22 h22:008',
      '3022:304',
    ]);
  });
});
