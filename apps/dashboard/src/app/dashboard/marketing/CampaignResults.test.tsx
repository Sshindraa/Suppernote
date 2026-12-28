import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CampaignResults, revenueLabel, type CampaignReport } from './CampaignResults';

const report: CampaignReport = {
  audience: { captured: 28, excludedReasons: [{ label: 'Désinscrits ou opposés', count: 1 }] },
  delivery: {
    clicked: 0,
    unsubscribed: 0,
    outcomes: {
      delivered: 7,
      awaiting: 3,
      untracked: 0,
      rejected: 1,
      complained: 0,
      uncertain: 1,
      refused: 0,
      excluded: 1,
      waiting: 15,
    },
  },
  attribution: {
    reservationsCreated: 2,
    covers: 7,
    visitsHonored: 1,
    revenueCoverage: { visits: 1, pricedVisits: 0, amount: null, status: 'NOT_REPORTED' },
  },
  cost: { amount: null, status: 'UNPRICED' },
};
const value = (label: string) => screen.getByText(label).closest('div')!.querySelector('dd')!;

describe('résultats d’une campagne', () => {
  it('sépare accepté, livré, incertain et non envoyé, et tait les lignes vides', () => {
    render(<CampaignResults report={report} sending={false} />);
    expect(value('Clients sélectionnés')).toHaveTextContent('28');
    expect(value('Acceptés par le fournisseur')).toHaveTextContent('11');
    expect(value('Livraison confirmée')).toHaveTextContent('7');
    expect(value('En attente de confirmation')).toHaveTextContent('3');
    expect(value('Envoi incertain')).toHaveTextContent('1');
    expect(value('Non envoyés')).toHaveTextContent('15');
    expect(value('Couverts')).toHaveTextContent('7');
    expect(value('Chiffre d’affaires associé')).toHaveTextContent('Non renseigné');
    expect(screen.queryByText('Refusés par le fournisseur')).toBeNull();
    expect(screen.queryByText(/^0,00/)).toBeNull();
  });

  it('sans retour du fournisseur, n’affiche pas « 0 » livraison', () => {
    const outcomes = { ...report.delivery.outcomes, delivered: 0, awaiting: 0, untracked: 10 };
    render(
      <CampaignResults
        report={{ ...report, delivery: { ...report.delivery, outcomes } }}
        sending={false}
      />,
    );
    expect(screen.queryByText('Livraison confirmée')).toBeNull();
    expect(value('Suivi de livraison indisponible')).toHaveTextContent('10');
  });

  it('distingue inconnu, partiel, complet et vrai zéro', () => {
    const of = (status: 'NO_VISIT' | 'PARTIAL' | 'COMPLETE', amount: number | null) =>
      revenueLabel({ visits: 3, pricedVisits: 2, amount, status }).replace(/\s/g, ' ');
    expect(of('NO_VISIT', null)).toBe('Aucune visite');
    expect(of('PARTIAL', 50.5)).toBe('50,50 € sur 2 des 3 visites');
    expect(of('COMPLETE', 50.5)).toBe('50,50 €');
    expect(of('COMPLETE', 0)).toBe('0,00 €');
  });
});
