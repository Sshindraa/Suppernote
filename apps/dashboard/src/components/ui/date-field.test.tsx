import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@/components/ui/date-field');
import { DateField } from './date-field';

describe('DateField', () => {
  it('rend la date choisie dans le calendrier au format du champ natif', () => {
    const onChange = vi.fn();
    render(<DateField aria-label="Début" value="2027-01-08T12:30" withTime onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Début' }));
    fireEvent.click(screen.getByRole('button', { name: 'samedi 9 janvier 2027' }));
    expect(onChange).toHaveBeenLastCalledWith('2027-01-09T12:30');
    fireEvent.change(screen.getByLabelText('Heure, Début'), { target: { value: '14:00' } });
    expect(onChange).toHaveBeenLastCalledWith('2027-01-08T14:00');
  });

  it('respecte la borne basse, propose 19 h par défaut et vide un champ facultatif', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DateField aria-label="Envoi" value="" withTime min="2027-01-08T21:15" onChange={onChange} />,
    );
    expect(screen.getByLabelText('Heure, Envoi')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Envoi' }));
    expect(screen.getByRole('button', { name: 'jeudi 7 janvier 2027' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'vendredi 8 janvier 2027' }));
    expect(onChange).toHaveBeenLastCalledWith('2027-01-08T21:15');

    rerender(<DateField aria-label="Fin" value="2027-01-08" clearable onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Effacer la date' }));
    expect(onChange).toHaveBeenLastCalledWith('');
  });
});
