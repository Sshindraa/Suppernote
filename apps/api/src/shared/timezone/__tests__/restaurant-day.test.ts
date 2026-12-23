import { describe, expect, it } from 'vitest';
import {
  addDaysToDateKey,
  dayKeyInRestaurantTimeZone,
  isDateKey,
  normalizeRestaurantTimeZone,
  resolveRestaurantMonth,
  resolveRestaurantPeriod,
  restaurantClockParts,
  restaurantDayRange,
  startOfRestaurantDay,
  weekdayOfDateKey,
} from '../restaurant-day';

describe('restaurant-day — fuseaux et limites de journée', () => {
  it('calcule la journée civile dans plusieurs fuseaux représentatifs', () => {
    // 23:30 UTC le 20 = 01:30 le 21 à Paris (hiver), 18:30 le 20 à New York, 12:30 le 21 à Auckland (été).
    const instant = new Date('2026-12-20T23:30:00.000Z');
    expect(dayKeyInRestaurantTimeZone(instant, 'Europe/Paris')).toBe('2026-12-21');
    expect(dayKeyInRestaurantTimeZone(instant, 'America/New_York')).toBe('2026-12-20');
    expect(dayKeyInRestaurantTimeZone(instant, 'Pacific/Auckland')).toBe('2026-12-21');
    expect(dayKeyInRestaurantTimeZone(instant, 'Asia/Kolkata')).toBe('2026-12-21');
    expect(dayKeyInRestaurantTimeZone(instant, 'UTC')).toBe('2026-12-20');
  });

  it('respecte [début, fin) aux limites de journée', () => {
    const range = restaurantDayRange('2026-10-17', 'Europe/Paris');
    // 17 octobre 2026 à Paris : UTC+2.
    expect(range.gte.toISOString()).toBe('2026-10-16T22:00:00.000Z');
    expect(range.lt.toISOString()).toBe('2026-10-17T22:00:00.000Z');
    expect(range.gte.getTime()).toBeLessThan(range.lt.getTime());
    expect(startOfRestaurantDay('2026-10-17', 'Europe/Paris').toISOString()).toBe(
      range.gte.toISOString(),
    );
  });

  it('gère le passage à l’heure d’hiver (journée de 25 h) et d’été (23 h)', () => {
    // Paris : hiver le 25 octobre 2026 (02:00→02:00), été le 29 mars 2026.
    const winter = restaurantDayRange('2026-10-25', 'Europe/Paris');
    expect((winter.lt.getTime() - winter.gte.getTime()) / 3_600_000).toBe(25);
    expect(winter.gte.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(winter.lt.toISOString()).toBe('2026-10-25T23:00:00.000Z');

    const summer = restaurantDayRange('2026-03-29', 'Europe/Paris');
    expect((summer.lt.getTime() - summer.gte.getTime()) / 3_600_000).toBe(23);
    expect(summer.gte.toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(summer.lt.toISOString()).toBe('2026-03-29T22:00:00.000Z');

    // New York : 1er novembre 2026, 25 h ; 8 mars 2026, 23 h.
    const nyFall = restaurantDayRange('2026-11-01', 'America/New_York');
    expect((nyFall.lt.getTime() - nyFall.gte.getTime()) / 3_600_000).toBe(25);
    const nySpring = restaurantDayRange('2026-03-08', 'America/New_York');
    expect((nySpring.lt.getTime() - nySpring.gte.getTime()) / 3_600_000).toBe(23);
  });

  it('un appel avant minuit et une réservation créée après minuit tombent dans deux journées différentes', () => {
    // Paris, 21 décembre 2026 00:30 (encore le 20 décembre à New York) : minuit local = 23:00 UTC.
    const callBeforeMidnight = new Date('2026-12-20T22:50:00.000Z'); // 20/12 23:50 Paris, 17:50 New York
    const reservationAfterMidnight = new Date('2026-12-20T23:10:00.000Z'); // 21/12 00:10 Paris, 18:10 New York
    const now = new Date('2026-12-20T23:30:00.000Z');
    const range = resolveRestaurantPeriod('today', now, 'Europe/Paris');
    expect(range.from.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    expect(range.to.toISOString()).toBe('2026-12-21T23:00:00.000Z');
    expect(callBeforeMidnight >= range.from).toBe(false);
    expect(reservationAfterMidnight >= range.from && reservationAfterMidnight < range.to).toBe(
      true,
    );
    // À New York, les deux sont encore le 20 décembre (bornes 05:00Z 20/12 → 05:00Z 21/12).
    const ny = resolveRestaurantPeriod('today', now, 'America/New_York');
    expect(callBeforeMidnight >= ny.from && callBeforeMidnight < ny.to).toBe(true);
    expect(reservationAfterMidnight >= ny.from && reservationAfterMidnight < ny.to).toBe(true);
  });

  it('calcule la période 7d/30d en jours civils du restaurant, bornes [from, to)', () => {
    // 21 décembre 2026 00:30 à Paris = 20 décembre 23:30 UTC.
    const now = new Date('2026-12-20T23:30:00.000Z');
    const today = resolveRestaurantPeriod('today', now, 'Europe/Paris');
    expect(today.startKey).toBe('2026-12-21');
    expect(today.endKey).toBe('2026-12-21');
    expect(today.from.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    expect(today.to.toISOString()).toBe('2026-12-21T23:00:00.000Z');
    expect(today.dayKeys).toEqual(['2026-12-21']);

    const week = resolveRestaurantPeriod('7d', now, 'Europe/Paris');
    expect(week.startKey).toBe('2026-12-15');
    expect(week.endKey).toBe('2026-12-21');
    expect(week.dayKeys).toHaveLength(7);
    expect(week.from.toISOString()).toBe('2026-12-14T23:00:00.000Z');
    expect(week.to.toISOString()).toBe('2026-12-21T23:00:00.000Z');

    const month = resolveRestaurantPeriod('30d', now, 'Europe/Paris');
    expect(month.dayKeys).toHaveLength(30);
    expect(month.dayKeys[0]).toBe('2026-11-22');
    expect(month.dayKeys.at(-1)).toBe('2026-12-21');

    // Même instant à New York : encore le 20 décembre.
    const ny = resolveRestaurantPeriod('today', now, 'America/New_York');
    expect(ny.startKey).toBe('2026-12-20');
    expect(ny.from.toISOString()).toBe('2026-12-20T05:00:00.000Z');
    expect(ny.to.toISOString()).toBe('2026-12-21T05:00:00.000Z');
  });

  it('calcule un mois civil dans le fuseau du restaurant', () => {
    const paris = resolveRestaurantMonth('2026-05', 'Europe/Paris');
    expect(paris.startKey).toBe('2026-05-01');
    expect(paris.endKey).toBe('2026-05-31');
    expect(paris.from.toISOString()).toBe('2026-04-30T22:00:00.000Z');
    expect(paris.to.toISOString()).toBe('2026-05-31T22:00:00.000Z');

    const ny = resolveRestaurantMonth('2026-03', 'America/New_York');
    expect(ny.startKey).toBe('2026-03-01');
    expect(ny.endKey).toBe('2026-03-31');
    expect(ny.from.toISOString()).toBe('2026-03-01T05:00:00.000Z');
    expect(ny.to.toISOString()).toBe('2026-04-01T04:00:00.000Z');

    const leap = resolveRestaurantMonth('2028-02', 'UTC');
    expect(leap.endKey).toBe('2028-02-29');
  });

  it('expose jour de semaine et heure locaux', () => {
    const parts = restaurantClockParts(new Date('2026-10-17T08:30:00.000Z'), 'Europe/Paris');
    expect(parts).toMatchObject({ dayKey: '2026-10-17', weekday: 6, hour: 10, minute: 30 });
    expect(weekdayOfDateKey('2026-10-17')).toBe(6);
    expect(weekdayOfDateKey('2026-10-18')).toBe(0);
    expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(isDateKey('2026-02-30')).toBe(false);
    expect(isDateKey('2026-02-28')).toBe(true);
    expect(normalizeRestaurantTimeZone('Not/AZone')).toBe('Europe/Paris');
    expect(normalizeRestaurantTimeZone('America/New_York')).toBe('America/New_York');
  });
});
