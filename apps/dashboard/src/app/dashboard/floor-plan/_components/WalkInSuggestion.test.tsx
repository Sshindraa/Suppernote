import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalkInSuggestion } from './WalkInSuggestion';

const choices = [
  { id: 't14', name: 'T14', capacity: 4, nextAt: '22:00' },
  { id: 't2', name: 'T2', capacity: 6, nextAt: null },
];
const props = {
  partySize: 4,
  meal: '2 h',
  chosenId: 't14',
  lostName: null,
  onPartySize: vi.fn(),
  onChoose: vi.fn(),
  onClose: vi.fn(),
};

describe('WalkInSuggestion', () => {
  afterEach(cleanup);

  it('installe en un geste à la table suggérée, et propose les autres', () => {
    const onPlace = vi.fn().mockResolvedValue(undefined);
    render(<WalkInSuggestion {...props} choices={choices} onPlace={onPlace} />);
    fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    expect(props.onChoose).toHaveBeenCalledWith(choices[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Installer 4 personnes à T14' }));
    expect(onPlace).toHaveBeenCalledWith('t14');
  });

  it('affiche le refus du serveur', async () => {
    const onPlace = vi.fn().mockRejectedValue(new Error('Cette table n’est pas disponible.'));
    render(<WalkInSuggestion {...props} choices={choices} onPlace={onPlace} />);
    fireEvent.click(screen.getByRole('button', { name: 'Installer 4 personnes à T14' }));
    expect((await screen.findByRole('alert')).textContent).toContain('pas disponible');
  });

  it('dit pourquoi la table convient', () => {
    render(<WalkInSuggestion {...props} choices={choices} onPlace={vi.fn()} />);
    expect(screen.getByText('Un repas de 2 h tient · réservée à 22:00')).toBeTruthy();
  });

  it('table perdue : aucune autre ne prend sa place sous le doigt', () => {
    render(
      <WalkInSuggestion
        {...props}
        chosenId={null}
        lostName="T14"
        choices={[choices[1]]}
        onPlace={vi.fn()}
      />,
    );
    expect(screen.getByText('T14 n’est plus disponible.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Installer/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'T2' })).toBeTruthy();
  });

  it('change la taille du groupe, dans les limites de l’API', () => {
    const { rerender } = render(
      <WalkInSuggestion {...props} choices={choices} onPlace={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Une personne de plus' }));
    expect(props.onPartySize).toHaveBeenCalledWith(5);
    rerender(<WalkInSuggestion {...props} partySize={20} choices={[]} onPlace={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Une personne de plus' })).toBeDisabled();
  });

  it('rend le focus au bouton d’ouverture à la fermeture', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const { unmount } = render(<WalkInSuggestion {...props} choices={choices} onPlace={vi.fn()} />);
    expect(screen.getByRole('region')).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('dit quand aucune table ne convient', () => {
    render(<WalkInSuggestion {...props} chosenId={null} choices={[]} onPlace={vi.fn()} />);
    expect(screen.getByText('Aucune table libre pour 4 personnes.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Installer/ })).toBeNull();
  });
});
