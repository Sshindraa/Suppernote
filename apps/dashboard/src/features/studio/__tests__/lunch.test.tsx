import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudioDemo from '../StudioDemo';
import { loadDraft, preferencesStorageKey } from '../demo-store';
import { composeInvitation, formatServiceHours, servicePeriod } from '../invitation';

const PRICE_1450 = /14,50\s€/;
const PRICE_FIRST_16 = /^16\s€/;

const scenario = (id: string) =>
  fireEvent.change(screen.getByLabelText('Scénario de démonstration'), { target: { value: id } });
const house = (key: string) =>
  fireEvent.change(screen.getByLabelText('Maison fictive'), { target: { value: key } });
const subject = () => screen.getByLabelText<HTMLInputElement>('Objet de l’e-mail').value;
const body = () => screen.getByLabelText<HTMLTextAreaElement>('Votre message').value;
const preview = () => screen.getByTestId('studio-preview-email').textContent ?? '';
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const priceFirst = () => click('Mettre le prix en premier');
const retain = () => click('Retenir pour les prochains déjeuners');
const storedRule = () => localStorage.getItem(preferencesStorageKey('demo-cantine')) ?? '';
const save = async () => {
  click(/Vérifier la campagne/);
  click('Enregistrer le brouillon');
  await screen.findByText('Brouillon enregistré');
  click('Reprendre le brouillon');
};

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('premier jeudi, La Cantine du Coin', () => {
  it('propose une invitation de midi cohérente, sans historique ni diagnostic', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    expect(screen.getByLabelText<HTMLSelectElement>('Maison fictive').value).toBe('cantine');
    expect(screen.getByRole('heading', { name: 'Jeudi 10 décembre, le midi' })).toBeInTheDocument();
    expect(subject()).toMatch(/^Jeudi midi : parmentier de canard, formule à 14,50\s€$/);
    expect(body()).toBe('');
    expect(preview()).toMatch(PRICE_1450);
    expect(preview()).toContain('Jeudi 10 décembre · de 12 h à 14 h');
    expect(preview()).not.toMatch(/soir|dîner|Tagliolini/i);
    expect(screen.queryByText(/fourchette|comparables/i, { selector: 'p' })).toBeNull();

    click(/Vérifier la campagne/);
    const recap = screen.getByRole('heading', { name: 'Vérifiez votre campagne' }).parentElement!;
    expect(recap).toHaveTextContent('Jeudi 10 décembre, le midi');
    expect(recap).toHaveTextContent('Non choisis');
    expect(recap.textContent).not.toMatch(/soir|dîner/i);
  });

  it('met le prix en premier pour cette invitation seulement', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    priceFirst();
    expect(subject()).toMatch(/^14,50\s€/);
    expect(screen.getByTestId('preview-subject').textContent).toBe(subject());
    expect(screen.getByText(/pour cette invitation seulement/i)).toBeInTheDocument();
    expect(storedRule()).not.toContain('PRICE_FIRST');
    scenario('lunch-week-2');
    expect(subject()).toMatch(/^Jeudi midi/);
  });

  it('n’apprend rien d’une modification libre de l’objet', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    fireEvent.change(screen.getByLabelText('Objet de l’e-mail'), {
      target: { value: '14,50 € ce midi' },
    });
    expect(
      screen.queryByRole('button', { name: 'Retenir pour les prochains déjeuners' }),
    ).toBeNull();
    scenario('lunch-week-2');
    expect(subject()).toMatch(/^Jeudi midi/);
  });

  it('rend son objet écrit à la main après le remplacement', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    fireEvent.change(screen.getByLabelText('Objet de l’e-mail'), {
      target: { value: 'À table ce midi' },
    });
    priceFirst();
    expect(subject()).toMatch(/^14,50\s€/);
    click('Reprendre mon objet');
    expect(subject()).toBe('À table ce midi');
  });
});

describe('deuxième jeudi', () => {
  const retainThenWeek2 = () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    priceFirst();
    retain();
    scenario('lunch-week-2');
  };

  it('applique la règle avec le prix actuel et dit pourquoi', () => {
    retainThenWeek2();
    expect(subject()).toMatch(/^16\s€ la formule · Blanquette de volaille jeudi midi$/);
    expect(preview()).toMatch(/Formule à 16\s€/);
    expect(subject() + body() + preview()).not.toMatch(PRICE_1450);
    expect(subject() + body() + preview()).not.toMatch(/parmentier/i);
    expect(storedRule()).not.toMatch(/1450|14,50|parmentier/);
    fireEvent.click(screen.getByText('Pourquoi ?'));
    expect(screen.getByText(/Vous l’avez demandé le 8 décembre/)).toBeInTheDocument();
  });

  it('sans mémorisation, garde l’ordre habituel', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    priceFirst();
    scenario('lunch-week-2');
    expect(subject()).toMatch(/^Jeudi midi/);
    expect(screen.getByRole('button', { name: 'Mettre le prix en premier' })).toBeInTheDocument();
  });

  it('accepte une exception sans perdre la règle', async () => {
    retainThenWeek2();
    click('Exception cette fois');
    expect(subject()).toMatch(/^Jeudi midi/);
    expect(storedRule()).toContain('PRICE_FIRST');
    await save();
    scenario('lunch-week-1');
    scenario('lunch-week-2');
    expect(subject()).toMatch(/^Jeudi midi/);
    expect(screen.getByText(/Exception pour cette invitation/)).toBeInTheDocument();
    click('Remettre le prix en premier');
    expect(subject()).toMatch(PRICE_FIRST_16);
  });

  it('retire la règle depuis l’éditeur, sans changer l’invitation ouverte', () => {
    retainThenWeek2();
    click('Oublier la règle');
    expect(subject()).toMatch(PRICE_FIRST_16);
    expect(storedRule()).not.toContain('PRICE_FIRST');
    expect(screen.getByText(/Règle retirée/)).toBeInTheDocument();
    scenario('lunch-no-price');
    expect(screen.queryByRole('button', { name: 'Oublier la règle' })).toBeNull();
  });

  it('n’invente ni ne reprend aucun prix quand il manque', () => {
    retainThenWeek2();
    scenario('lunch-no-price');
    expect(subject()).toMatch(/^Jeudi midi/);
    expect(subject() + body() + preview()).not.toContain('€');
    expect(screen.getByText(/attend un prix confirmé/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Vérifier la campagne/ })).toBeEnabled();
  });

  it('après un changement de date, retire le prix et demande confirmation', () => {
    retainThenWeek2();
    click(/Objectif/);
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2026-12-31' } });
    click(/Message/);
    expect(
      screen.getByText('Le menu « Blanquette de volaille » sera-t-il servi ce jeudi midi ?'),
    ).toBeInTheDocument();
    expect(preview()).not.toContain('€');
    click('Oui, pour ce service');
    expect(subject() + body()).not.toContain('€');
  });

  it('signale un prix resté dans un texte écrit à la main', () => {
    retainThenWeek2();
    fireEvent.change(screen.getByLabelText('Votre message'), {
      target: { value: 'Ce midi, 16 € la formule.' },
    });
    click(/Objectif/);
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2026-12-31' } });
    click(/Message/);
    click('Oui, pour ce service');
    expect(body()).toBe('Ce midi, 16 € la formule.');
    expect(screen.getByText(/prix qui n’est pas confirmé/)).toBeInTheDocument();
  });
});

describe('aucun héritage', () => {
  it('ni au dîner, ni chez Carmelo', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    priceFirst();
    retain();

    scenario('dinner-week-2');
    expect(screen.getByRole('heading', { name: 'Jeudi 17 décembre, le soir' })).toBeInTheDocument();
    expect(subject()).toMatch(/^Jeudi soir/);
    expect(preview()).toContain('de 19 h 30 à 22 h 30');
    expect(subject() + body() + preview()).not.toMatch(/14,50|parmentier|blanquette/i);
    expect(screen.queryByRole('button', { name: /prix en premier|Oublier la règle/ })).toBeNull();

    scenario('lunch-week-2');
    house('carmelo');
    expect(subject()).toMatch(/^Jeudi midi/);
    expect(preview()).toContain('Carmelo');
    expect(subject() + body() + preview()).not.toMatch(
      /14,50|16\s€|parmentier|blanquette|Cantine/i,
    );
    expect(screen.queryByRole('button', { name: 'Oublier la règle' })).toBeNull();
  });

  it('ne perd pas un choix visuel déjà enregistré pour la maison', () => {
    localStorage.setItem(
      preferencesStorageKey('demo-cantine'),
      JSON.stringify({ preferredVisualId: 'gravure' }),
    );
    render(<StudioDemo />);
    scenario('lunch-week-1');
    priceFirst();
    retain();
    click('Oublier la règle');
    expect(storedRule()).toContain('gravure');
  });
});

describe('stockage et brouillons', () => {
  it('ne prétend pas avoir retenu la règle quand l’écriture échoue', () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    priceFirst();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    retain();
    expect(screen.getByRole('alert')).toHaveTextContent('La règle n’a pas été retenue');
    expect(screen.queryByRole('button', { name: 'Oublier la règle' })).toBeNull();
    scenario('lunch-week-2');
    expect(subject()).toMatch(/^Jeudi midi/);
  });

  it('prépare l’invitation même sans stockage lisible', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqué');
    });
    render(<StudioDemo />);
    scenario('lunch-week-1');
    expect(subject()).toMatch(PRICE_1450);
  });

  it('garde les deux brouillons séparés et les retrouve après rechargement', async () => {
    const view = render(<StudioDemo />);
    scenario('lunch-week-1');
    fireEvent.change(screen.getByLabelText('Votre message'), {
      target: { value: 'Premier jeudi, texte à moi.' },
    });
    await save();
    scenario('lunch-week-2');
    fireEvent.change(screen.getByLabelText('Votre message'), {
      target: { value: 'Deuxième jeudi.' },
    });
    await save();
    scenario('lunch-week-1');
    expect(body()).toBe('Premier jeudi, texte à moi.');
    expect(loadDraft('demo-cantine')).toBeNull();

    view.unmount();
    render(<StudioDemo />);
    scenario('lunch-week-2');
    expect(body()).toBe('Deuxième jeudi.');
    expect(screen.getByText(/Brouillon local repris/)).toBeInTheDocument();
    scenario('lunch-week-1');
    expect(body()).toBe('Premier jeudi, texte à moi.');
  });
});

describe('composeInvitation', () => {
  const facts = { period: 'midi', date: '2026-12-10', menu: 'Potage', priceCents: 900 } as const;

  it('place le montant en tête seulement quand il existe', () => {
    expect(composeInvitation({ ...facts, order: 'PRICE_FIRST' }).subject).toMatch(/^9\s€/);
    const none = composeInvitation({ ...facts, priceCents: null, order: 'PRICE_FIRST' });
    expect(none.subject).toBe('Jeudi midi : potage');
    expect(none.subject + none.body).not.toContain('€');
  });

  it('écrit les heures locales du service, quelle que soit leur notation', () => {
    expect(
      formatServiceHours({
        startsAt: '2026-12-10T11:30:00Z',
        endsAt: '2026-12-10T15:00:00+01:00',
        timezone: 'Europe/Paris',
      }),
    ).toBe('de 12 h 30 à 15 h');
    expect(servicePeriod('2026-12-10T18:00:00Z', 'Europe/Paris')).toBe('soir');
  });

  it('suit le jour réel de la date', () => {
    expect(composeInvitation({ ...facts, date: '2026-12-11', order: 'DEFAULT' }).subject).toMatch(
      /^Vendredi midi/,
    );
  });
});
