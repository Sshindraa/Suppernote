export type ForwardingStatus = 'non_demande' | 'declare' | 'verifie';

export const FORWARDING_CANCEL_CODE = '##21#';

export const RESTAURANT_LINE_TYPES = [
  'fixe_box',
  'fixe_pro_portail',
  'mobile',
  'standard_ipbx',
  'standard_pro_heberge',
  'standard_operateur_ia',
  'voip_pro',
  'inconnu',
] as const;

export type RestaurantLineType = (typeof RESTAURANT_LINE_TYPES)[number];

export function isRestaurantLineType(
  value: string | null | undefined,
): value is RestaurantLineType {
  return RESTAURANT_LINE_TYPES.some((lineType) => lineType === value);
}

export function computeForwardingStatus(input: {
  configuredAt: Date | null;
  verifiedAt: Date | null;
}): ForwardingStatus {
  if (input.verifiedAt !== null) return 'verifie';
  if (input.configuredAt !== null) return 'declare';
  return 'non_demande';
}
