import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalkInSuggestion } from './WalkInSuggestion';

const choices = [
  { id: 't14', name: 'T14', capacity: 4, nextAt: '22:00' },
  { id: 't2', name: 'T2', capacity: 6, nextAt: null },
];
const props = { partySize: 4, chosenId: null, onChoose: vi.fn(), onClose: vi.fn() };

describe('WalkInSuggestion', () => {
  afterEach(cleanup);

  it('installe en un geste à la table suggérée, et propose les autres', () => {
    const onPlace = vi.fn().mockResolvedValue(undefined);
    render(<WalkInSuggestion {...props} choices={choices} onPlace={onPlace} />);
    fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    expect(props.onChoose).toHaveBeenCalledWith('t2');
    fireEvent.click(screen.getByRole('button', { name: 'Installer 4 personnes à T14' }));
    expect(onPlace).toHaveBeenCalledWith('t14');
  });

  it('affiche le refus du serveur', async () => {
    const onPlace = vi.fn().mockRejectedValue(new Error('Cette table n’est pas disponible.'));
    render(<WalkInSuggestion {...props} choices={choices} onPlace={onPlace} />);
    fireEvent.click(screen.getByRole('button', { name: 'Installer 4 personnes à T14' }));
    expect((await screen.findByRole('alert')).textContent).toContain('pas disponible');
  });

  it('dit quand aucune table ne convient', () => {
    render(<WalkInSuggestion {...props} choices={[]} onPlace={vi.fn()} />);
    expect(screen.getByText('Aucune table libre pour 4 personnes.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Installer/ })).toBeNull();
  });
});
