import { describe, expect, it } from 'vitest';
import {
  closureOn,
  effectiveOpeningHours,
  isClosedByClosure,
  parseClosures,
} from '../utils/opening-hours';

// 2026-12-24 = jeudi, 2026-12-25 = vendredi, 2026-12-26 = samedi.
const hours = {
  thu: { open: '19:00', close: '02:00' }, // passe minuit : la suite tombe le vendredi 00:00-02:00
  fri: { open: '12:00', close: '14:00' },
  sat: { open: '12:00', close: '14:00' },
};

describe('closures', () => {
  it('ignore les entrées invalides et lit une plage inclusive', () => {
    const closures = parseClosures([
      { startDate: '2026-02-30', endDate: '2026-03-01' },
      { startDate: '2026-12-26', endDate: '2026-12-24' },
      { startDate: '2026-12-24', endDate: '2026-12-26', label: 'Noël' },
    ]);
    expect(closures).toHaveLength(1);
    expect(closureOn(closures, '2026-12-24')?.label).toBe('Noël');
    expect(closureOn(closures, '2026-12-26')).toBeDefined();
    expect(closureOn(closures, '2026-12-27')).toBeUndefined();
    expect(parseClosures('x')).toEqual([]);
  });

  it('sans fermeture, rend les horaires du jour', () => {
    expect(effectiveOpeningHours(hours, '2026-12-25', [])).toEqual(
      effectiveOpeningHours(hours, '2026-12-25', undefined),
    );
    expect(effectiveOpeningHours(hours, '2026-12-25', [])).toHaveLength(2);
  });

  it('un service passant minuit appartient à sa date de début', () => {
    const closeThursday = [{ startDate: '2026-12-24', endDate: '2026-12-24' }];
    // jeudi fermé : plus de service du soir, et la suite après minuit du vendredi disparaît
    expect(effectiveOpeningHours(hours, '2026-12-24', closeThursday)).toEqual([]);
    expect(effectiveOpeningHours(hours, '2026-12-25', closeThursday)).toEqual([
      { dayIndex: 5, open: '12:00', close: '14:00' },
    ]);
    // vendredi fermé : le service du jeudi soir et sa suite restent ouverts
    const closeFriday = [{ startDate: '2026-12-25', endDate: '2026-12-25' }];
    expect(effectiveOpeningHours(hours, '2026-12-24', closeFriday)).toHaveLength(1);
    expect(effectiveOpeningHours(hours, '2026-12-25', closeFriday)).toEqual([
      { dayIndex: 5, open: '00:00', close: '02:00' },
    ]);
  });

  it('refuse un horaire précis sur une date fermée, queue de minuit comprise', () => {
    const closeThursday = [{ startDate: '2026-12-24', endDate: '2026-12-24' }];
    expect(isClosedByClosure(hours, closeThursday, '2026-12-24', '20:00')).toBe(true);
    expect(isClosedByClosure(hours, closeThursday, '2026-12-25', '00:30')).toBe(true);
    expect(isClosedByClosure(hours, closeThursday, '2026-12-25', '12:30')).toBe(false);
    const closeFriday = [{ startDate: '2026-12-25', endDate: '2026-12-25' }];
    expect(isClosedByClosure(hours, closeFriday, '2026-12-25', '00:30')).toBe(false);
    expect(isClosedByClosure(hours, closeFriday, '2026-12-25', '12:30')).toBe(true);
    expect(isClosedByClosure(hours, [], '2026-12-25', '12:30')).toBe(false);
  });
});
