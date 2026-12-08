import { describe, expect, it } from 'vitest';
import {
  computeForwardingStatus,
  FORWARDING_CANCEL_CODE,
  isRestaurantLineType,
  RESTAURANT_LINE_TYPES,
} from './forwarding';

describe('statut de renvoi dérivé', () => {
  it.each([
    [{ configuredAt: null, verifiedAt: null }, 'non_demande'],
    [{ configuredAt: new Date('2026-12-07T10:00:00.000Z'), verifiedAt: null }, 'declare'],
    [
      {
        configuredAt: new Date('2026-12-07T10:00:00.000Z'),
        verifiedAt: new Date('2026-12-07T11:00:00.000Z'),
      },
      'verifie',
    ],
  ] as const)('calcule %s', (input, expected) => {
    expect(computeForwardingStatus(input)).toBe(expected);
  });

  it('expose le code GSM normalisé de désactivation', () => {
    expect(FORWARDING_CANCEL_CODE).toBe('##21#');
  });

  it('expose les types de ligne dans l’ordre validé', () => {
    expect(RESTAURANT_LINE_TYPES).toEqual([
      'fixe_box',
      'fixe_pro_portail',
      'mobile',
      'standard_ipbx',
      'standard_pro_heberge',
      'standard_operateur_ia',
      'voip_pro',
      'inconnu',
    ]);
    for (const lineType of RESTAURANT_LINE_TYPES) {
      expect(isRestaurantLineType(lineType)).toBe(true);
    }
    expect(isRestaurantLineType('not-a-line-type')).toBe(false);
    expect(isRestaurantLineType(null)).toBe(false);
  });
});
