// node --test prototypes/tests/propositions.test.mjs — textes de l'invitation et décisions « photo d'abord ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { words, extraLine } from '../parcours/invitation.js';
import { CASES, suggest } from '../photo-d-abord/maison.js';

const facts = {
  dishName: 'Blanquette de volaille',
  when: 'Jeudi midi',
  hours: 'de 12 h à 14 h',
  note: '',
};

test('invitation : jour, plat, horaires, sans phrase de remplissage', () => {
  const w = words(facts, 'Les Tilleuls');
  assert.deepEqual(
    [w.when, w.dish, w.hours, w.note],
    ['Jeudi midi', 'Blanquette de volaille', 'Service de 12 h à 14 h', null],
  );
});

test('invitation : la phrase facultative n’est gardée que si elle apporte un fait', () => {
  assert.equal(extraLine('Avec un riz pilaf.', facts), 'Avec un riz pilaf.');
  for (const repeat of [
    'Jeudi, au menu : blanquette.',
    'Notre blanquette vous attend',
    'Servi à midi, de 12 h à 14 h',
    'Volaille !',
    '   ',
    '',
  ])
    assert.equal(extraLine(repeat, facts), null, repeat);
});

test('photo d’abord : ce qu’on propose selon le moment', () => {
  assert.equal(suggest('blanquette', CASES.sur).when, 'Ce midi');
  assert.equal(suggest('blanquette', CASES.apres).when, 'Jeudi midi');
});

test('photo d’abord : aucune campagne quand elle n’apporte rien', () => {
  const nothing = (dish, moment, reason) =>
    assert.deepEqual(
      [suggest(dish, moment).action, suggest(dish, moment).reason],
      ['rien', reason],
    );
  nothing('poule', CASES.complet, 'complet');
  nothing('poule', CASES.apres, 'termine');
  nothing('tarte', CASES.absent, 'absent');
  nothing('blanquette', CASES.deja, 'deja');
  nothing(null, CASES.sur, 'salle');
});

test('photo d’abord : seule la fréquence laisse le choix de passer outre', () => {
  assert.equal(suggest('blanquette', CASES.deja).override.when, 'Ce midi');
  assert.equal(suggest('poule', CASES.complet).override, undefined);
});
