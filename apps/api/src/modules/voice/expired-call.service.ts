import { isValidE164Phone, normalizePhone } from '@suppernote/shared';

const EXPIRED_CALL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export type ExpiredCallTransferDecision =
  | { allowed: true; destination: string; reason: 'within_grace' }
  | {
      allowed: false;
      reason:
        | 'invalid_period_end'
        | 'grace_expired'
        | 'invalid_destination'
        | 'suppernote_destination';
    };

export function getExpiredCallTransferDecision(input: {
  subscriptionCurrentPeriodEnd: string | null | undefined;
  phoneE164: string | null | undefined;
  managerPhone: string | null | undefined;
  suppernotePhoneNumbers: string[];
  now?: Date;
}): ExpiredCallTransferDecision {
  const nowMs = input.now?.getTime() ?? Date.now();
  const periodEndMs = input.subscriptionCurrentPeriodEnd
    ? Date.parse(input.subscriptionCurrentPeriodEnd)
    : Number.NaN;

  if (!Number.isFinite(periodEndMs) || periodEndMs > nowMs || !Number.isFinite(nowMs)) {
    return { allowed: false, reason: 'invalid_period_end' };
  }
  if (nowMs - periodEndMs > EXPIRED_CALL_GRACE_MS) {
    return { allowed: false, reason: 'grace_expired' };
  }

  const rawDestination = input.phoneE164?.trim() || input.managerPhone?.trim() || '';
  const destination = normalizePhone(rawDestination);
  if (!isValidE164Phone(destination)) {
    return { allowed: false, reason: 'invalid_destination' };
  }

  const knownSuppernoteNumbers = input.suppernotePhoneNumbers
    .map((phone) => normalizePhone(phone))
    .filter(isValidE164Phone);
  if (knownSuppernoteNumbers.includes(destination)) {
    return { allowed: false, reason: 'suppernote_destination' };
  }

  return { allowed: true, destination, reason: 'within_grace' };
}
