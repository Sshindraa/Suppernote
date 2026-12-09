import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VipBadge } from './VipBadge';

describe('VipBadge', () => {
  it('rien pour un client non VIP', () => {
    expect(render(<VipBadge isVip={false} />).container).toBeEmptyDOMElement();
    expect(render(<VipBadge />).container).toBeEmptyDOMElement();
  });

  it('affiche VIP dans le carnet et reste lisible en version compacte', () => {
    render(<VipBadge isVip />);
    expect(screen.getByText('VIP')).toBeInTheDocument();
    render(<VipBadge isVip compact />);
    expect(screen.getByRole('img', { name: 'Client VIP' })).toBeInTheDocument();
  });
});
