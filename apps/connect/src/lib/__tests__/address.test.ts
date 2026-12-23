import { describe, expect, it } from 'vitest';
import { formatAddress } from '../address';

describe('formatAddress', () => {
  it('n’écrit pas la ville deux fois quand la ligne est déjà complète', () => {
    const address = { line1: '12 rue X, 69000 Lyon, France', postalCode: '69000', city: 'Lyon' };
    expect(formatAddress(address)).toBe(address.line1);
    expect(formatAddress(address, true)).toBe(address.line1);
  });

  it('complète une simple ligne de rue', () => {
    const address = { line1: '12 rue de Lyon', postalCode: '69000', city: 'Lyon' };
    expect(formatAddress(address)).toBe('12 rue de Lyon, 69000 Lyon');
    expect(formatAddress(address, true)).toBe('12 rue de Lyon, Lyon');
  });
});
