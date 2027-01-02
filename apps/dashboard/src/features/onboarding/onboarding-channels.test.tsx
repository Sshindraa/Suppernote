import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OnboardingChannels } from './onboarding-channels';
import type { OnboardingStep, OnboardingTaskKey } from './types';

const KEYS: OnboardingTaskKey[] = [
  'restaurant',
  'hours',
  'floor',
  'knowledge',
  'phone',
  'connect-identity',
  'connect-activation',
];

function steps(completed: OnboardingTaskKey[]): OnboardingStep[] {
  return KEYS.map((key, index) => {
    const status = completed.includes(key) ? 'completed' : 'pending';
    return {
      key,
      title: key,
      description: '',
      required: false,
      group: key.startsWith('connect') ? 'connect' : 'voice',
      index,
      status,
      state: { status },
    } as OnboardingStep;
  });
}

const SOCLE: OnboardingTaskKey[] = ['restaurant', 'hours', 'floor'];

it('signale le numéro Suppernote en attente sans bloquer la configuration du téléphone', () => {
  const onOpen = vi.fn();
  render(<OnboardingChannels steps={steps(SOCLE)} phoneAssigned={false} onOpen={onOpen} />);
  expect(screen.getByText('Numéro Suppernote en cours d’attribution')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Vous n’avez pas à l’attendre pour ouvrir votre espace',
  );
  const configure = screen.getByRole('button', { name: 'Configurer : Téléphone' });
  expect(configure).toBeEnabled();
  fireEvent.click(configure);
  expect(onOpen).toHaveBeenCalledWith('knowledge');
});

it('garde l’attente affichée quand les consignes sont faites mais pas l’appel', () => {
  render(
    <OnboardingChannels
      steps={steps([...SOCLE, 'knowledge'])}
      phoneAssigned={false}
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByText('Numéro Suppernote en cours d’attribution')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reprendre : Téléphone' })).toBeEnabled();
});

it('propose d’ouvrir l’espace quand seul le numéro manque', () => {
  render(
    <OnboardingChannels
      steps={steps([...SOCLE, 'knowledge', 'connect-identity', 'connect-activation'])}
      phoneAssigned={false}
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByRole('link', { name: 'Ouvrir mon espace' })).toHaveAttribute(
    'href',
    '/dashboard/reservations',
  );
});

it('n’affiche aucune attente quand le numéro est attribué', () => {
  render(<OnboardingChannels steps={steps(SOCLE)} phoneAssigned onOpen={vi.fn()} />);
  expect(screen.queryByText('Numéro Suppernote en cours d’attribution')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Activez vos deux canaux, dans l’ordre de votre choix, pour ouvrir votre espace.',
  );
});

it('affiche le téléphone prêt une fois l’étape Appels terminée', () => {
  render(
    <OnboardingChannels
      steps={steps([...SOCLE, 'knowledge', 'phone'])}
      phoneAssigned={false}
      onOpen={vi.fn()}
    />,
  );
  expect(screen.queryByText('Numéro Suppernote en cours d’attribution')).not.toBeInTheDocument();
  expect(screen.getByText('Prêt')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Encore un canal à activer pour ouvrir votre espace.',
  );
});

it('explique « En salle » en trois étapes, sans bouton ni donnée réelle', () => {
  const onOpen = vi.fn();
  render(<OnboardingChannels steps={steps(SOCLE)} phoneAssigned onOpen={onOpen} />);

  const card = screen.getByRole('region', { name: 'En salle' });
  const items = within(card).getAllByRole('listitem');
  expect(items.map((item) => item.textContent?.replace(/^\d/, ''))).toEqual([
    'Un client arrive sans réservation.',
    'Vous le placez sur votre plan de salle, avec son nombre de personnes.',
    'Sa table n’est plus proposée au téléphone ni en ligne, jusqu’à « Libérer la table ».',
  ]);
  // Informative : aucune action, et le texte ne parle jamais de « walk-in ».
  expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  expect(within(card).queryByRole('link')).not.toBeInTheDocument();
  expect(card.textContent).not.toMatch(/walk-?in/i);
  expect(onOpen).not.toHaveBeenCalled();
});

it('ne retient pas l’accès à l’espace pour « En salle » : seuls les deux canaux comptent', () => {
  render(<OnboardingChannels steps={steps(SOCLE)} phoneAssigned onOpen={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Activez vos deux canaux, dans l’ordre de votre choix, pour ouvrir votre espace.',
  );
});

it('dit que le numéro vient avec le premier paiement, sans parler d’attribution en cours', () => {
  render(
    <OnboardingChannels
      steps={steps(SOCLE)}
      phoneAssigned={false}
      numberAfterPayment
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByText('Après le premier paiement')).toBeInTheDocument();
  expect(document.body).toHaveTextContent('attribué après votre premier paiement');
  expect(document.body.textContent).not.toMatch(/cours d’attribution/);
});
