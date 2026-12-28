import { describe, expect, it } from 'vitest';
import {
  lettersOnly,
  nameForSpeech,
  nameLetterSequence,
  nameLettersData,
  readbackFact,
  readbackInstruction,
  sayReadsLetters,
} from '../stream/structured-turn/name-readback';

describe('nameLettersData : les lettres du nom en données', () => {
  it('donne chaque lettre et le nombre de fois qu’elle s’écrit de suite', () => {
    expect(nameLettersData('OLLONN')).toEqual([
      { letter: 'O', count: 1 },
      { letter: 'L', count: 2 },
      { letter: 'O', count: 1 },
      { letter: 'N', count: 2 },
    ]);
    expect(nameLettersData('Bouel').map((entry) => entry.count)).toEqual([1, 1, 1, 1, 1]);
    expect(nameLettersData('AAAB')).toEqual([
      { letter: 'A', count: 3 },
      { letter: 'B', count: 1 },
    ]);
  });

  it('ignore accents, majuscules, espaces et ponctuation ; tous les mots d’un nom composé', () => {
    expect(nameLetterSequence('Boël')).toBe('BOEL');
    expect(nameLetterSequence('de la Fontaine')).toBe('DELAFONTAINE');
    expect(nameLetterSequence("D'Alembert")).toBe('DALEMBERT');
    expect(nameLetterSequence('Jean-Pierre')).toBe('JEANPIERRE');
    expect(nameLettersData('  42 ')).toEqual([]);
  });
});

describe('sayReadsLetters : chaque lettre isolée, dans l’ordre', () => {
  it('accepte les lettres isolées, séparées par des virgules, espaces ou points, quelle que soit la casse', () => {
    expect(sayReadsLetters("Je note O, L, L, O, N, N. C'est bien ça ?", 'OLLONN')).toBe(true);
    expect(sayReadsLetters('Donc o l l o n n, c’est bien ça ?', 'Ollonn')).toBe(true);
    expect(sayReadsLetters('B. O. U. E. L. Je me trompe ?', 'BOUEL')).toBe(true);
    expect(
      sayReadsLetters('Alors D, E. L, A. F, O, N, T, A, I, N, E, c’est ça ?', 'de la Fontaine'),
    ).toBe(true);
    // Un accent sur une lettre du nom ne change pas la lettre.
    expect(sayReadsLetters('B, O, E, L ?', 'Boël')).toBe(true);
  });

  it('refuse le nom dit comme un mot, sa graphie décrite, ou une lettre doublée écrite une seule fois', () => {
    expect(sayReadsLetters("Donc Ollonn, avec deux l et deux n. C'est bien ça ?", 'OLLONN')).toBe(
      false,
    );
    expect(sayReadsLetters("Donc O, deux L, O, deux N. C'est bien ça ?", 'OLLONN')).toBe(false);
    expect(sayReadsLetters("Donc O, L, O, N. C'est bien ça ?", 'OLLONN')).toBe(false);
    expect(sayReadsLetters("Donc Ollonn. C'est bien ça ?", 'OLLONN')).toBe(false);
  });

  it('refuse des lettres dans le désordre, manquantes, en trop ou séparées par un mot', () => {
    expect(sayReadsLetters('A, S, A, S, M, M ?', 'OLLONN')).toBe(false);
    expect(sayReadsLetters('O, L, L, O, N ?', 'OLLONN')).toBe(false);
    expect(sayReadsLetters('O, L, L, et A, M, M ?', 'OLLONN')).toBe(false);
    expect(sayReadsLetters('O-L-L-O-N-N ?', 'OLLONN')).toBe(false);
    expect(sayReadsLetters("Donc O, L, L, O, N, N. C'est bien ça ?", '')).toBe(false);
  });

  it('accepte la suite de lettres même entourée d’autres mots, et même précédée d’une autre lettre isolée', () => {
    expect(
      sayReadsLetters("Je vous relis, c'est O, L, L, O, N, N, c'est bien ça ?", 'OLLONN'),
    ).toBe(true);
    expect(sayReadsLetters('à O, L, L, O, N, N ?', 'OLLONN')).toBe(true);
  });
});

describe('consigne et fait de relecture', () => {
  it('lettersOnly : les lettres seules, séparées par des virgules', () => {
    expect(lettersOnly('Ollonn')).toBe('O, L, L, O, N, N');
    expect(lettersOnly('42')).toBeNull();
  });

  it('la consigne donne les lettres en données et la forme à respecter, sans exemple de phrase', () => {
    const instruction = readbackInstruction('Ollonn');
    expect(instruction).toContain('"letter":"L","count":2');
    expect(instruction).toContain('awaiting=customerNameConfirmation');
    expect(instruction).not.toContain('O, L, L');
    expect(readbackFact('Ollonn')).toContain('« Ollonn »');
  });
});

describe('nameForSpeech : le nom envoyé à la voix en casse de nom propre', () => {
  it('met le nom en casse de nom propre quand la phrase l’écrit en majuscules (appel 935ff343 : « H… Buel »)', () => {
    expect(nameForSpeech('Une table pour 3 demain à 21 heures, au nom de BOUEL.', 'BOUEL')).toBe(
      'Une table pour 3 demain à 21 heures, au nom de Bouel.',
    );
    expect(nameForSpeech('Au nom de ÉLODIE DUPONT ?', 'Élodie Dupont')).toBe(
      'Au nom de Élodie Dupont ?',
    );
    expect(nameForSpeech('Au nom de D’ALEMBERT ?', "D'ALEMBERT")).toBe('Au nom de D’Alembert ?');
    expect(nameForSpeech('Au nom de JEAN-PIERRE ?', 'JEAN-PIERRE')).toBe('Au nom de Jean-Pierre ?');
  });

  it('ne touche ni les lettres lues une à une, ni les mots qui ne sont pas le nom, ni un nom déjà en casse normale', () => {
    expect(nameForSpeech("Je répète le nom : B, O, U, E, L. C'est bien ça ?", 'BOUEL')).toBe(
      "Je répète le nom : B, O, U, E, L. C'est bien ça ?",
    );
    expect(nameForSpeech('Un SMS est envoyé au nom de Bouel.', 'BOUEL')).toBe(
      'Un SMS est envoyé au nom de Bouel.',
    );
    expect(nameForSpeech('Au nom de Bouel.', 'BOUEL')).toBe('Au nom de Bouel.');
    expect(nameForSpeech('Au nom de BOUEL.', '')).toBe('Au nom de BOUEL.');
  });
});
