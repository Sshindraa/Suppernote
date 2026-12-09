import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReportedDelayBadge } from './ReportedDelayBadge';

const delay = {
  minutes: 20,
  reportedAt: '2026-12-09T18:50:00.000Z',
  expectedAt: '2026-12-09T19:20:00.000Z',
};

describe('ReportedDelayBadge', () => {
  it('rien sans retard annoncé', () => {
    const { container } = render(<ReportedDelayBadge delay={null} />);
    expect(container).toBeEmptyDOMElement();
    const { container: undef } = render(<ReportedDelayBadge />);
    expect(undef).toBeEmptyDOMElement();
  });

  it('affiche l’heure d’arrivée prévue dans le fuseau du restaurant', () => {
    render(<ReportedDelayBadge delay={delay} timeZone="Europe/Paris" />);
    expect(screen.getByText('Retard annoncé · vers 20 h 20')).toBeInTheDocument();
  });

  it('version compacte pour le plan de salle : durée visible, détail lisible', () => {
    render(<ReportedDelayBadge delay={delay} timeZone="Europe/Paris" compact />);
    expect(screen.getByText('+20 min')).toBeInTheDocument();
    expect(screen.getByLabelText('Retard annoncé · vers 20 h 20')).toBeInTheDocument();
  });
});
