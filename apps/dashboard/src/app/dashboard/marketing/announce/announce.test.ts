import { readOffer, type ConnectDesign } from '@suppernote/shared';
import { describe, expect, it } from 'vitest';
import {
  findAgain,
  invitation,
  offerLines,
  publishedDishes,
  sameOffer,
  subjectFrom,
  withOffer,
  type Dish,
} from './announce';

type Line = [name: string, price: string, description?: string];
const card = (...categories: [string, ...Line[]][]) =>
  publishedDishes({
    hidden: [] as string[],
    menu: categories.map(([name, ...dishes]) => ({
      name,
      image: '',
      dishes: dishes.map(([dish, price, description = '']) => ({
        name: dish,
        price,
        description,
        image: '',
      })),
    })),
  } as unknown as ConnectDesign);
const one = (category: string, ...line: Line) => card([category, line])[0];
const joue = one('Plats', 'Joue de porc braisée, purée de céleri', '17');

describe('reprise fidèle de la carte publiée', () => {
  it('ouvre sur le jour, le plat et le prix, sans les répéter', () => {
    const body = invitation(joue, '2027-01-07', 'midi');
    expect(body).toBe(
      'Bonjour «Prénom»,\n\nJeudi midi, 7 janvier\nJoue de porc braisée, purée de céleri\n17\u00a0€\n\n«Lien de réservation»\n\nÀ bientôt,\n«Restaurant»',
    );
    expect(subjectFrom(body)).toBe('Jeudi midi : Joue de porc braisée, purée de céleri');
  });

  it.each<[string, Dish, string[]]>([
    [
      'une quantité',
      one('Entrées', 'Huîtres', '17', 'Les six'),
      ['Huîtres', '17\u00a0€', 'Les six'],
    ],
    [
      'un nombre de convives',
      one('Plats', 'Épaule d’agneau', '68', 'Pour 4 convives'),
      ['Épaule d’agneau', '68\u00a0€', 'Pour 4 convives'],
    ],
    [
      'un prix par personne, dit par le plat',
      one('Plats', 'Côte de bœuf', '35', 'Par personne,\nminimum deux'),
      ['Côte de bœuf', '35\u00a0€', 'Par personne, minimum deux'],
    ],
    [
      'une formule au choix : le montant est écarté, la description reste',
      one('Midi', 'Formule', '22', 'Entrée et plat, ou plat et dessert'),
      ['Formule', 'Entrée et plat, ou plat et dessert'],
    ],
    ['une condition portée par la seule rubrique', one('À partager', 'Planche', '24'), ['Planche']],
  ])('%s', (_name, dish, lines) => {
    expect(offerLines(dish)).toEqual(lines);
  });

  it('dit quel montant n’a pas été repris', () => {
    expect(one('Midi', 'Formule', '22')).toMatchObject({ price: null, unclear: '22\u00a0€' });
    expect(joue.unclear).toBeUndefined();
  });

  it('écrit « 1er » pour le premier du mois', () => {
    expect(invitation(joue, '2027-01-01', 'soir')).toContain('Vendredi soir, 1er janvier\n');
    expect(invitation(joue, '2027-01-11', 'soir')).toContain('Lundi soir, 11 janvier\n');
  });

  it('garde un intitulé extrême en entier', () => {
    const name = 'Volaille '.repeat(13).trim();
    const body = invitation(one('Plats', name, '26'), '2027-01-07', 'midi');
    expect(readOffer(body)?.dish).toBe(name);
    expect(subjectFrom(body).length).toBeLessThanOrEqual(200);
  });
});

describe('le plat sur la carte relue', () => {
  const before = card(
    ['Entrées', ['Huîtres', '17', 'Les six'], ['Huîtres', '32', 'Les douze']],
    ['Plats', ['Joue de porc', '17'], ['Bavette', '19']],
  );
  const [six, , cheek] = before;

  it('suit un plat déplacé, sans rien signaler', () => {
    const after = card(
      ['Plats', ['Bavette', '19'], ['Tarte', '9'], ['Joue de porc', '17']],
      ['Entrées', ['Huîtres', '32', 'Les douze'], ['Huîtres', '17', 'Les six']],
    );
    expect(sameOffer(findAgain(cheek, before, after)!, cheek)).toBe(true);
    expect(findAgain(six, before, after)?.description).toBe('Les six');
  });

  it('ne signale ni ponctuation ni majuscule corrigée', () => {
    const after = card(['Plats', ['Joue de Porc.', '17,00']]);
    expect(sameOffer(findAgain(cheek, before, after)!, cheek)).toBe(true);
  });

  it('retrouve le bon homonyme quand un seul a changé', () => {
    const after = card(['Entrées', ['Huîtres', '32', 'Les douze'], ['Huîtres', '18', 'Les six']]);
    expect(findAgain(six, before, after)).toMatchObject({
      price: '18\u00a0€',
      description: 'Les six',
    });
  });

  it('ne tranche pas entre deux homonymes changés, ni pour un plat retiré', () => {
    const after = card([
      'Entrées',
      ['Huîtres', '33', 'La douzaine'],
      ['Huîtres', '18', 'La demie'],
    ]);
    expect(findAgain(six, before, after)).toBeNull();
    expect(findAgain(cheek, before, after)).toBeNull();
  });
});

describe('reprendre la carte sans perdre les mots du gérant', () => {
  const now = one('Plats', 'Joue de porc', '18', 'Pour 4 convives');

  it('ne remplace que le plat, le prix et les précisions', () => {
    const body =
      'Bonjour «Prénom»,\n\nJeudi midi, 7 janvier\nJoue de porc\n17 €\n\nOn a rentré douze joues, pas une de plus.\n\n«Lien de réservation»\n\nLucie';
    expect(withOffer(body, now)).toBe(body.replace('17 €', '18\u00a0€\nPour 4 convives'));
  });

  it('ne touche à rien quand le texte a été réécrit librement', () => {
    expect(withOffer('Jeudi, la joue revient à 15 €. Venez.', now)).toBeNull();
  });
});
