import { describe, it, expect } from 'vitest';
import { findIdenticalRespellings } from '../call-report/respelling';

const row = (turnId: string, callerText: string, agentText: string | null = null) => ({
  turnId,
  callerText,
  agentText,
});

describe('findIdenticalRespellings', () => {
  it("repère une suite de lettres relue, non acceptée, puis épelée à l'identique (3ba7c66f)", () => {
    const result = findIdenticalRespellings([
      row(
        't5',
        'de ollon o 2 l o n',
        "Pardon, je n'ai pas bien saisi. Pourriez-vous m'épeler le nom ?",
      ),
      row('t6', 'o 2 l o n', 'Je note A, double O, L, O, N. C’est bien ça ?'),
      row('t7', 'ce serait bien au nom de non non'),
      row('t8', 'o'),
      row('t9', 'o 2 l'),
      row('t10', 'n', "Je n'arrive pas à bien suivre l'épellation."),
      row('t12', 'o 2 l o n', 'Je note A, double O, L, O, N. C’est bien ça ?'),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      letters: ['o', '2', 'l', 'o', 'n'],
      readbackTurnId: 't6',
      secondTurnIds: ['t12'],
    });
    expect(result[0].readbackText).toContain('Je note');
  });

  it('ne signale pas une épellation reprise quand la suite de lettres change (8043662c)', () => {
    const result = findIdenticalRespellings([
      row('t5', "c'est en nom de de ollon o 2 l"),
      row('t6', '2 m', "D'accord, Ollonn, avec deux n. C'est bien ça ?"),
      row('t7', 'non o 2 l o 2 n', "Donc Ollonn, avec deux l et deux n. C'est bien ça ?"),
      row('t8', "oui c'est ça", 'On récapitule.'),
    ]);
    expect(result).toEqual([]);
  });

  it("ne signale pas une épellation identique quand rien n'a été relu (l'agent a seulement demandé de répéter)", () => {
    const result = findIdenticalRespellings([
      row('t1', 'o 2 l o n', "Pardon, je n'ai pas bien saisi. Pouvez-vous répéter ?"),
      row('t2', 'o 2 l o n', 'Merci.'),
    ]);
    expect(result).toEqual([]);
  });

  it('ne signale pas deux épellations différentes', () => {
    const result = findIdenticalRespellings([
      row('t1', 'b o u e l', 'Je répète : B, O, U, E, L. C’est bien ça ?'),
      row('t2', 'b o u e s', 'Je répète : B, O, U, E, S. C’est bien ça ?'),
    ]);
    expect(result).toEqual([]);
  });

  it('exige au moins trois lettres', () => {
    const result = findIdenticalRespellings([
      row('t1', 'a m', 'A, M. C’est bien ça ?'),
      row('t2', 'a m', 'A, M.'),
    ]);
    expect(result).toEqual([]);
  });

  it("n'y voit pas une épellation dans un nombre dit seul", () => {
    expect(
      findIdenticalRespellings([row('t1', '4', 'Quatre.'), row('t2', '4', 'Quatre.')]),
    ).toEqual([]);
  });

  it("garde l'épellation finale même si l'agent n'a pas eu le temps de répondre", () => {
    const result = findIdenticalRespellings([
      row('t1', 'b o u e l', 'Je répète : B, O, U, E, L. C’est bien ça ?'),
      row('t2', 'non b o u e l'),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].secondTurnIds).toEqual(['t2']);
  });
});
