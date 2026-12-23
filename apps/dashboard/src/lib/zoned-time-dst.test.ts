import { describe, expect, it } from 'vitest';
import { zonedDayKey, zonedInstants } from './zoned-time';

const iso = (input: string, zone: string) =>
  zonedInstants(input, zone).map((date) => date.toISOString());

describe('heure murale et changements d’heure', () => {
  it('rend les deux instants d’une heure doublée et aucun pour une heure sautée', () => {
    expect(iso('2027-10-31T02:30', 'Europe/Paris')).toEqual([
      '2027-10-31T00:30:00.000Z',
      '2027-10-31T01:30:00.000Z',
    ]);
    expect(iso('2027-03-28T02:30', 'Europe/Paris')).toEqual([]);
    expect(iso('2027-03-28T03:30', 'Europe/Paris')).toEqual(['2027-03-28T01:30:00.000Z']);
  });

  it('gère un décalage non entier et le jour civil', () => {
    expect(iso('2027-01-15T20:30', 'Asia/Kathmandu')).toEqual(['2027-01-15T14:45:00.000Z']);
    expect(zonedDayKey(new Date('2027-01-15T23:30:00.000Z'), 'Europe/Paris')).toBe('2027-01-16');
    expect(iso('pas une date', 'Europe/Paris')).toEqual([]);
  });
});
