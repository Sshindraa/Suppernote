import { describe, expect, it } from 'vitest';
import {
  CallPeriodError,
  addDaysToDateKey,
  dayKeyInTimeZone,
  daysBetweenDateKeys,
  isValidDateKey,
  normalizeTimeZone,
  resolveCallsPeriod,
} from '../call-period';

describe('call-period', () => {
  it('borne « aujourd’hui » dans le fuseau du restaurant et calcule la veille', () => {
    const period = resolveCallsPeriod(
      { periode: 'today' },
      { timeZone: 'Europe/Paris', now: new Date('2026-12-20T10:30:00.000Z') },
    );

    expect(period.todayKey).toBe('2026-12-20');
    expect(period.yesterdayKey).toBe('2026-12-19');
    expect(period.from.toISOString()).toBe('2026-12-19T23:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    expect(period.previousFrom?.toISOString()).toBe('2026-12-18T23:00:00.000Z');
    expect(period.previousTo?.toISOString()).toBe('2026-12-19T23:00:00.000Z');
    expect(period.dayCount).toBe(1);
  });

  it('calcule 7 jours calendaires et la période précédente du même nombre de jours', () => {
    const period = resolveCallsPeriod(
      { periode: '7d' },
      { timeZone: 'Europe/Paris', now: new Date('2026-12-20T10:30:00.000Z') },
    );

    expect(period.from.toISOString()).toBe('2026-12-13T23:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    expect(period.previousFrom?.toISOString()).toBe('2026-12-06T23:00:00.000Z');
    expect(period.previousTo?.toISOString()).toBe('2026-12-13T23:00:00.000Z');
    expect(period.dayCount).toBe(7);
  });

  it('respecte les changements d’heure (journée de 23 h et de 25 h à Paris)', () => {
    const spring = resolveCallsPeriod(
      { periode: 'today' },
      { timeZone: 'Europe/Paris', now: new Date('2026-03-29T12:00:00.000Z') },
    );
    expect(spring.from.toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(spring.to.toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(spring.to.getTime() - spring.from.getTime()).toBe(23 * 3_600_000);

    const fall = resolveCallsPeriod(
      { periode: 'today' },
      { timeZone: 'Europe/Paris', now: new Date('2026-10-25T12:00:00.000Z') },
    );
    expect(fall.from.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(fall.to.toISOString()).toBe('2026-10-25T23:00:00.000Z');
    expect(fall.to.getTime() - fall.from.getTime()).toBe(25 * 3_600_000);
  });

  it('utilise le fuseau du restaurant et pas celui du serveur', () => {
    const period = resolveCallsPeriod(
      { periode: 'today' },
      { timeZone: 'America/New_York', now: new Date('2026-12-20T02:30:00.000Z') },
    );
    expect(period.todayKey).toBe('2026-12-19');
    expect(period.from.toISOString()).toBe('2026-12-19T05:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-12-20T05:00:00.000Z');
  });

  it('valide la période personnalisée et rejette les dates invalides ou inversées', () => {
    const period = resolveCallsPeriod(
      { periode: 'custom', du: '2026-12-01', au: '2026-12-03' },
      { timeZone: 'Europe/Paris', now: new Date('2026-12-20T10:30:00.000Z') },
    );
    expect(period.from.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-12-03T23:00:00.000Z');
    expect(period.previousFrom?.toISOString()).toBe('2026-11-27T23:00:00.000Z');
    expect(period.dayCount).toBe(3);

    expect(() => resolveCallsPeriod({ periode: 'custom' })).toThrow(CallPeriodError);
    expect(() =>
      resolveCallsPeriod({ periode: 'custom', du: '2026-02-30', au: '2026-03-01' }),
    ).toThrow(CallPeriodError);
    expect(() =>
      resolveCallsPeriod({ periode: 'custom', du: '2026-12-05', au: '2026-12-01' }),
    ).toThrow('La date de début doit précéder la date de fin.');
    expect(() =>
      resolveCallsPeriod({ periode: 'custom', du: '2000-01-01', au: '2026-12-20' }),
    ).toThrow(CallPeriodError);
  });

  it('borne « tout l’historique » du premier au dernier appel sans période précédente', () => {
    const period = resolveCallsPeriod(
      { periode: 'all' },
      {
        timeZone: 'Europe/Paris',
        now: new Date('2026-12-20T10:30:00.000Z'),
        earliestCallAt: new Date('2026-07-28T08:00:00.000Z'),
        latestCallAt: new Date('2026-10-31T20:00:00.000Z'),
      },
    );
    expect(period.from.toISOString()).toBe('2026-07-27T22:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-10-31T23:00:00.000Z');
    expect(period.previousFrom).toBeNull();
    expect(period.dayCount).toBe(96);
  });

  it('retombe sur aujourd’hui si l’historique est vide et normalise un fuseau invalide', () => {
    const empty = resolveCallsPeriod(
      { periode: 'all' },
      { timeZone: 'Invalid/Zone', now: new Date('2026-12-20T10:30:00.000Z') },
    );
    expect(empty.todayKey).toBe('2026-12-20');
    expect(empty.from.toISOString()).toBe('2026-12-19T23:00:00.000Z');
    expect(empty.dayCount).toBe(1);
    expect(normalizeTimeZone('Invalid/Zone')).toBe('Europe/Paris');
    expect(normalizeTimeZone('America/New_York')).toBe('America/New_York');
  });

  it('fournit les helpers de clés calendaires', () => {
    expect(dayKeyInTimeZone(new Date('2026-12-31T23:30:00.000Z'), 'Europe/Paris')).toBe(
      '2027-01-01',
    );
    expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToDateKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetweenDateKeys('2026-12-01', '2026-12-04')).toBe(3);
    expect(isValidDateKey('2026-02-29')).toBe(false);
    expect(isValidDateKey('2028-02-29')).toBe(true);
    expect(isValidDateKey('2026-2-3')).toBe(false);
  });
});
