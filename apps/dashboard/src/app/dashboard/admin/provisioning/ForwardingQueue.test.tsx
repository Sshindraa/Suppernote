import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ForwardingQueue } from './ForwardingQueue';

const base = {
  restaurantId: 'restaurant',
  restaurantName: 'Mon restaurant',
  phoneNumber: '+33400000001',
  hasAssignedPhone: true,
};

describe('ForwardingQueue', () => {
  it('distinguishes an operator setup and a declaration from proof by call', () => {
    const onSelect = vi.fn();
    render(
      <ForwardingQueue
        onSelect={onSelect}
        restaurants={[
          { ...base, forwardingStatus: 'non_demande' },
          { ...base, restaurantId: 'd', restaurantName: 'Déclaré', forwardingStatus: 'declare' },
          {
            ...base,
            restaurantId: 'v',
            restaurantName: 'Déjà vérifié',
            forwardingStatus: 'verifie',
          },
          {
            ...base,
            restaurantId: 'p',
            restaurantName: 'Sans ligne',
            phoneNumber: '+000pending',
            forwardingStatus: 'non_demande',
          },
          { ...base, restaurantId: 'u', restaurantName: 'Sans statut' },
        ]}
      />,
    );

    const queue = screen.getByRole('region', { name: 'Renvois à débloquer (2)' });
    expect(within(queue).getAllByRole('listitem')).toHaveLength(2);
    expect(within(queue).getByText(/Le restaurant garde son numéro public/)).toBeVisible();
    expect(within(queue).getByText(/À configurer chez l’opérateur/)).toBeVisible();
    expect(within(queue).getByText(/pas encore vérifié/)).toBeVisible();
    expect(within(queue).getAllByText(/Destination du renvoi/)).toHaveLength(2);

    fireEvent.click(within(queue).getByRole('button', { name: /pour Déclaré/ }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('d');
  });

  it('does not present a queue with only verified or unassigned restaurants', () => {
    render(
      <ForwardingQueue
        onSelect={vi.fn()}
        restaurants={[
          { ...base, forwardingStatus: 'verifie' },
          { ...base, restaurantId: 'p', hasAssignedPhone: false, forwardingStatus: 'non_demande' },
        ]}
      />,
    );

    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});
