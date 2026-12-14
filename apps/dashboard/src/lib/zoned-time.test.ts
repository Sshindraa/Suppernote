import { describe, expect, it } from 'vitest';
import { fromZonedInput, toZonedInput } from './zoned-time';

describe('heure murale d’un fuseau', () => {
  it.each([
    ['2026-12-14T10:00', 'Europe/Paris', '2026-12-14T09:00:00.000Z'],
    ['2026-07-14T10:00', 'Europe/Paris', '2026-07-14T08:00:00.000Z'],
    ['2026-12-14T10:00', 'Pacific/Noumea', '2026-12-13T23:00:00.000Z'],
    ['2026-12-14T10:00', 'America/Martinique', '2026-12-14T14:00:00.000Z'],
    // Matin du passage à l'heure d'été.
    ['2026-03-29T08:00', 'Europe/Paris', '2026-03-29T06:00:00.000Z'],
    ['2026-03-29T01:30', 'Europe/Paris', '2026-03-29T00:30:00.000Z'],
  ])('%s à %s', (input, timeZone, iso) => {
    expect(fromZonedInput(input, timeZone)?.toISOString()).toBe(iso);
    expect(toZonedInput(new Date(iso), timeZone)).toBe(input);
  });

  it('refuse une saisie vide', () => {
    expect(fromZonedInput('', 'Europe/Paris')).toBeNull();
  });
});
