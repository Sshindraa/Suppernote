import { describe, expect, it } from 'vitest';
import { staleInvitation, staleServiceMentions } from './stale-service';

// Vendredi 8 janvier 2027, au déjeuner.
const target = { date: '2027-01-08', service: 'midi' as const };

describe('staleServiceMentions', () => {
  it.each([
    ['Jeudi midi, la blanquette', ['jeudi midi']],
    ['Au dîner du jeudi, la blanquette', ['dîner du jeudi']],
    ['Vendredi soir, on vous attend', ['vendredi soir']],
    ['Le jeudi 17 décembre, nous servons la blanquette', ['17 décembre']],
    ['Rendez-vous le 15 janvier au dîner', ['15 janvier']],
  ])('contradiction certaine : %s', (text, mentions) => {
    expect(staleServiceMentions(text, target)).toEqual(mentions);
  });

  it.each([
    'Vendredi 8 janvier, au déjeuner, nous servons la blanquette.',
    'Vendredi midi puis le 14 février, notre soirée.',
    'Vendredi 8 janvier à midi. Jeudi midi, c’était complet !',
    'Nous sommes fermés le 1er janvier.',
    'Comme chaque jeudi midi, le marché.',
    'Depuis le 3 mars, la maison a changé.',
    'Notre fête aura lieu le 14 février.',
    'Jeudi, le marché était superbe.',
    'Ce midi, venez.',
  ])('aucune certitude : %s', (text) => {
    expect(staleServiceMentions(text, target)).toEqual([]);
  });

  it('juge l’objet sans que le corps le rattrape', () => {
    expect(staleInvitation({ subject: 'Jeudi midi', body: 'Vendredi 8 janvier.' }, target)).toEqual(
      [{ field: 'subject', mentions: ['jeudi midi'] }],
    );
  });
});
