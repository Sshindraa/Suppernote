import { describe, expect, it } from 'vitest';
import {
  decisionsOf,
  nextDecision,
  priceChanges,
  questionFor,
  signal,
  when,
  type Campaign,
  forecastOf,
} from './model';
import type { StudioReading } from './types';

const campaign: Campaign = {
  id: 'c1',
  name: 'Parmentier',
  status: 'SCHEDULED',
  channel: 'EMAIL',
  subject: 'Parmentier, 18 €',
  bodyTemplate: 'Bonjour {{customer.firstName}},\n\nÀ 18 € ce midi.',
  audienceCount: 8,
  scheduledAt: '2030-03-12T09:00:00.000Z',
  completedAt: null,
  updatedAt: '2030-03-01T09:00:00.000Z',
};

describe('atelier', () => {
  it('ne corrige un prix que s’il est sans ambiguïté', () => {
    expect(priceChanges(campaign, '18', '19')).toEqual([
      { label: 'Objet', before: 'Parmentier, 18 €', after: 'Parmentier, 19 €' },
      { label: 'Message', before: 'À 18 € ce midi.', after: 'À 19 € ce midi.' },
    ]);
    const menu = { ...campaign, bodyTemplate: 'Le plat 18 €, le menu 24 €.' };
    expect(priceChanges(menu, '18', '19')).toBeNull();
    const twice = { ...campaign, bodyTemplate: 'Le plat 18 €, le dessert 18 €.' };
    expect(priceChanges(twice, '18', '19')).toBeNull();
  });

  it('pose d’abord la question de l’envoi arrêté', () => {
    const reading = {
      main: null,
      decisions: [],
      upcoming: [],
      drafts: [
        {
          id: 'c1',
          state: 'A_REPROGRAMMER',
          delivery: { accepted: 5, toVerify: 0, notSent: 7 },
          findings: [],
          actions: [{ code: 'REPRENDRE' }],
        },
      ],
    } as unknown as StudioReading;
    const question = questionFor({ ...campaign, status: 'PAUSED' }, reading)!;
    expect(signal(question)).toBe('7 envois restants');
  });

  const source = (value: object) => ({ source: value, details: {} });
  const reading = {
    main: source({ type: 'campaign', id: 'a' }),
    decisions: [
      source({ type: 'shared_cause', ids: ['b1', 'b2'] }),
      source({ type: 'campaign', id: 'c' }),
    ],
  } as unknown as StudioReading;
  const questioned = ['c', 'b2', 'a', 'b1', 'd'];

  /** Ce que fait le bouton « Point suivant », `n` fois, sans rien régler. */
  function walk(decisions: string[][], from: string, n: number, seen = new Set<string>()) {
    const path = [from];
    for (let i = 0; i < n; i++) path.push(nextDecision(decisions, path.at(-1)!, seen)!);
    return path;
  }

  it('compte les décisions, pas les annonces, dans l’ordre de priorité', () => {
    expect(decisionsOf(reading, questioned)).toEqual([['a'], ['b1', 'b2'], ['c'], ['d']]);
    expect(decisionsOf(reading, ['b2', 'c'])).toEqual([['b2'], ['c']]);
  });

  it('parcourt toutes les décisions avant d’en revoir une', () => {
    const decisions = decisionsOf(reading, questioned);
    expect(walk(decisions, 'a', 5)).toEqual(['a', 'b1', 'c', 'd', 'a', 'b1']);
    // Parti du milieu (touché dans la liste) : les autres suivent, par priorité.
    expect(walk(decisions, 'c', 3)).toEqual(['c', 'a', 'b1', 'd']);
    // Depuis la seconde annonce d'une correction commune, sa jumelle n'est pas un « suivant ».
    expect(walk(decisions, 'b2', 1)).toEqual(['b2', 'a']);
  });

  it('continue au bon endroit quand une décision disparaît après une action', () => {
    const seen = new Set<string>();
    const [, second] = walk(decisionsOf(reading, questioned), 'a', 1, seen);
    expect(second).toBe('b1');
    // La correction commune est faite : l'annonce ouverte n'a plus de question.
    const left = decisionsOf(reading, ['a', 'c', 'd']);
    expect(walk(left, 'b1', 3, seen)).toEqual(['b1', 'c', 'd', 'a']);
  });

  it('ne propose rien quand il ne reste que la décision affichée', () => {
    expect(nextDecision([['b1', 'b2']], 'b1', new Set())).toBeUndefined();
    expect(nextDecision([], 'a', new Set())).toBeUndefined();
  });

  it('écrit les heures comme en salle', () => {
    expect(when('2030-03-12T09:00:00.000Z', 'long')).toBe('mardi 12 mars à 10 h');
  });
});

describe('forecastOf', () => {
  const read = (audience: object) => forecastOf({ audience } as never);

  it('distingue le public vide, écarté par les règles, réduit et non lu', () => {
    expect(read({ captured: 0, reachable: 0, excluded: {} })?.reason).toMatch(/n’a été retenu/);
    expect(read({ captured: 3, reachable: 0, excluded: { désinscrit: 3 } })?.reason).toMatch(
      /règles d’envoi.*désinscrit \(3\)/,
    );
    const reduced = read({ captured: 8, reachable: 8, expected: 5, takenBy: ['A'], excluded: {} });
    expect(reduced).toMatchObject({ reason: expect.stringContaining('5 destinataires prévus') });
    expect(reduced?.title).toBeUndefined();
    expect(read({ captured: 8, reachable: 8, excluded: {} })).toBeNull();
    expect(forecastOf({ audience: null } as never)).toBeNull();
    expect(forecastOf(undefined)).toBeNull();
  });
});
