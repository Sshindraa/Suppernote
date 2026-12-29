import { describe, expect, it } from 'vitest';
import { studioEnabled } from '../studio.routes';

describe('activation de la nouvelle page par établissement', () => {
  it('reste fermée sans liste, et ne s’ouvre qu’aux établissements nommés', () => {
    expect(studioEnabled('a', undefined)).toBe(false);
    expect(studioEnabled('a', '')).toBe(false);
    expect(studioEnabled('a', 'ab,b')).toBe(false);
    expect(studioEnabled('a', ' b , a ')).toBe(true);
  });
});
