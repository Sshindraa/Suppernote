import { describe, expect, it } from 'vitest';
import { arbitrate, type Planned } from '../arbitration';

const annonce = (id: string, jour: number, recipientIds: string[], patch = {}): Planned => ({
  id,
  title: id,
  channel: 'EMAIL',
  sendAt: new Date(Date.UTC(2030, 2, jour, 9)),
  latest: null,
  target: null,
  timezone: 'Europe/Paris',
  recipientIds,
  ...patch,
});
const now = new Date(Date.UTC(2030, 2, 11, 9));
const run = (a: Planned, b: Planned) => arbitrate(a, b, 'Europe/Paris', now);
const option = (conflict: ReturnType<typeof run>, code: string) =>
  conflict!.options.find((o) => o.code === code)!.reach;

describe('deux annonces pour un public commun', () => {
  const a = annonce('a', 12, ['1', '2', '3', '4']);
  const b = annonce('b', 13, ['3', '4', '5']);

  it('chiffre chaque répartition sans bloquer personne', () => {
    const conflict = run(b, a)!;
    expect(conflict).toMatchObject({ shared: 2, significant: false, a: { id: 'a' } });
    expect(option(conflict, 'PRIVILEGIER_A')).toEqual({ a: 4, b: 1, people: 5 });
    expect(option(conflict, 'PRIVILEGIER_B')).toEqual({ a: 2, b: 3, people: 5 });
    expect(option(conflict, 'PARTAGER')).toEqual({ a: 3, b: 2, people: 5 });
    expect(option(conflict, 'REPORTER')).toEqual({ a: 4, b: 3, people: 5 });
  });

  it('refuse le report au-delà du service annoncé', () => {
    const conflict = run(a, { ...b, latest: new Date(Date.UTC(2030, 2, 14, 13)) });
    expect(option(conflict, 'REPORTER')).toBeNull();
  });

  it('ne réunit pas deux services différents', () => {
    const conflict = run({ ...a, target: 'jeudi:midi' }, { ...b, target: 'vendredi:soir' });
    expect(option(conflict, 'REUNIR')).toBeNull();
  });

  it('ne signale rien à 7 jours d’écart ou sans client commun', () => {
    expect(run(a, annonce('c', 19, ['1']))).toBeNull();
    expect(run(a, annonce('c', 13, ['9']))).toBeNull();
  });
});
