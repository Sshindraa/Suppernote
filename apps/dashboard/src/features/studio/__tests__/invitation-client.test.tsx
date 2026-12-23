import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import StudioDemo from '../StudioDemo';
import { draftStorageKey, preferencesStorageKey } from '../demo-store';

const scenario = (id: string) =>
  fireEvent.change(screen.getByLabelText('Scénario de démonstration'), { target: { value: id } });
const house = (key: string) =>
  fireEvent.change(screen.getByLabelText('Maison fictive'), { target: { value: key } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const preview = () => screen.getByTestId('studio-preview-email').textContent ?? '';
const images = () => document.querySelectorAll('img, svg[role="img"]');
const selector = () => screen.queryByText('Visuel de l’invitation');
const message = () => screen.getByLabelText<HTMLTextAreaElement>('Votre message');
const write = (value: string) => fireEvent.change(message(), { target: { value } });
const times = (text: string, needle: RegExp) => text.match(needle)?.length ?? 0;

beforeEach(() => localStorage.clear());

describe('origine des visuels', () => {
  it.each(['lunch-week-1', 'lunch-week-2', 'lunch-no-price', 'dinner-week-2'])(
    'La Cantine, %s : aucune vignette, aucune image, aucun sélecteur',
    (id) => {
      render(<StudioDemo />);
      scenario(id);
      expect(selector()).toBeNull();
      expect(images()).toHaveLength(0);
      house('carmelo');
      expect(selector()).toBeNull();
      expect(images()).toHaveLength(0);
    },
  );

  it('La Cantine sans semaine rejouable non plus', () => {
    render(<StudioDemo />);
    house('cantine');
    expect(selector()).toBeNull();
    expect(images()).toHaveLength(0);
  });

  it('ni une préférence ni un ancien brouillon n’imposent une image', () => {
    localStorage.setItem(
      preferencesStorageKey('demo-cantine'),
      JSON.stringify({ preferredVisualId: 'assiette' }),
    );
    localStorage.setItem(
      draftStorageKey('demo-cantine', '2026-12-10:midi'),
      JSON.stringify({
        houseId: 'demo-cantine',
        houseKey: 'cantine',
        subject: 'Mon objet d’hier',
        body: 'Mon texte d’hier.',
        visualId: 'assiette',
        operatingDate: '2026-12-10',
      }),
    );
    render(<StudioDemo />);
    scenario('lunch-week-1');
    expect(images()).toHaveLength(0);
    expect(message()).toHaveValue('Mon texte d’hier.');
    expect(screen.getByLabelText('Objet de l’e-mail')).toHaveValue('Mon objet d’hier');
    click(/^Affiche$/);
    expect(images()).toHaveLength(0);
  });

  it('les tagliolini n’illustrent pas un autre plat de Carmelo', () => {
    render(<StudioDemo />);
    expect(selector()).not.toBeNull();
    expect(images().length).toBeGreaterThan(0);
    scenario('offer-unconfirmed');
    click('Choisir un autre plat');
    fireEvent.change(screen.getByLabelText('Nom du plat confirmé pour ce service'), {
      target: { value: 'Gnocchi à la sauge' },
    });
    click('Confirmer ce plat');
    expect(selector()).toBeNull();
    expect(images()).toHaveLength(0);
  });
});

describe('ce que lit le client', () => {
  const week2 = () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    click('Mettre le prix en premier');
    click('Retenir pour les prochains déjeuners');
    scenario('lunch-week-2');
  };

  it('dit chaque chose une fois', () => {
    week2();
    expect(screen.getByTestId('preview-subject').textContent).toMatch(
      /^16\s€ la formule · Blanquette de volaille jeudi midi$/,
    );
    expect(preview()).toContain('Jeudi 17 décembre · de 12 h à 14 h');
    expect(preview()).toMatch(/Formule à 16\s€/);
    expect(times(preview(), /blanquette/gi)).toBe(2);
    expect(times(preview(), /midi/gi)).toBe(1);
    expect(preview()).toContain('Voir les disponibilités');
    expect(preview()).not.toContain('Voir le menu');
    expect(screen.getByRole('button', { name: /Vérifier la campagne/ })).toBeEnabled();
  });

  it('garde le prix sur l’affiche et en SMS, avec les mentions', () => {
    week2();
    click(/^Affiche$/);
    expect(screen.getByTestId('studio-preview-poster').textContent).toMatch(/Formule à 16\s€/);
    click(/Clients/);
    click(/SMS/);
    click(/Message/);
    const sms = screen.getByTestId('studio-preview-text').textContent ?? '';
    expect(sms).toContain('Blanquette de volaille');
    expect(sms).toContain('Jeudi 17 décembre · de 12 h à 14 h');
    expect(sms).toMatch(/Formule à 16\s€/);
    expect(sms).toContain('STOP');
  });

  it('montre le mot ajouté par le gérant', () => {
    week2();
    write('La salle est chauffée.');
    expect(preview()).toContain('La salle est chauffée.');
  });

  it('ne promet aucune réservation quand le lien est indisponible', () => {
    render(<StudioDemo />);
    scenario('lunch-link-down');
    expect(preview()).not.toMatch(/Voir les disponibilités|Voir le menu/);
    expect(screen.getByText(/lien de réservation doit être vérifié/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Vérifier la campagne/ })).toBeNull();
  });
});

describe('relecture', () => {
  const review = () => {
    render(<StudioDemo />);
    scenario('lunch-week-1');
    click('Mettre le prix en premier');
    click('Retenir pour les prochains déjeuners');
    write('Mon mot.');
    click(/Vérifier la campagne/);
  };

  it('montre l’aperçu sans l’éditeur, avec une seule action d’enregistrement', () => {
    review();
    expect(screen.queryByLabelText('Objet de l’e-mail')).toBeNull();
    expect(screen.queryByLabelText('Votre message')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exception cette fois' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revenir au message' })).toBeNull();
    expect(preview()).toContain('Mon mot.');
    expect(screen.getAllByRole('button', { name: 'Enregistrer le brouillon' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Modifier · Visuel' })).toBeNull();
    expect(screen.getByText('Sans image')).toBeInTheDocument();
  });

  it.each([
    ['Objet', 'Objet de l’e-mail'],
    ['Message', 'Votre message'],
  ])('« Modifier · %s » ramène au champ, « Vérifier » à la relecture', (row, field) => {
    review();
    click(`Modifier · ${row}`);
    expect(screen.getByLabelText(field)).toHaveFocus();
    expect(message()).toHaveValue('Mon mot.');
    click(/Vérifier la campagne/);
    expect(screen.getByRole('heading', { name: 'Vérifiez votre campagne' })).toBeInTheDocument();
    expect(preview()).toContain('Mon mot.');
    expect(localStorage.getItem(preferencesStorageKey('demo-cantine'))).toContain('PRICE_FIRST');
  });

  it('« Modifier · Date » permet de revenir directement à la relecture', () => {
    review();
    click('Modifier · Date');
    expect(screen.getByLabelText('Date du service')).toHaveFocus();
    click(/Vérifier la campagne/);
    expect(screen.getByRole('heading', { name: 'Vérifiez votre campagne' })).toBeInTheDocument();
    expect(preview()).toContain('Mon mot.');
  });
});
