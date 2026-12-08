import { describe, expect, it } from 'vitest';
import { getExpiredCallTransferDecision } from '../expired-call.service';

const now = new Date('2026-12-07T12:00:00.000Z');

function plan(overrides: Record<string, unknown> = {}) {
  return getExpiredCallTransferDecision({
    subscriptionCurrentPeriodEnd: '2026-12-05T12:00:00.000Z',
    phoneE164: '+33123456789',
    managerPhone: null,
    suppernotePhoneNumbers: ['+33123456780'],
    now,
    ...overrides,
  });
}

describe('getExpiredCallTransferDecision', () => {
  it('autorise une destination E.164 pendant les sept jours de grâce', () => {
    expect(plan()).toEqual({ allowed: true, destination: '+33123456789', reason: 'within_grace' });
  });

  it('utilise managerPhone seulement quand phoneE164 est absent', () => {
    expect(plan({ phoneE164: null, managerPhone: '+33123456788' })).toEqual({
      allowed: true,
      destination: '+33123456788',
      reason: 'within_grace',
    });
  });

  it.each([null, 'not-a-date', '2026-12-08T12:00:00.000Z'])(
    'refuse le transfert si la date de fin est absente, invalide ou future (%s)',
    (subscriptionCurrentPeriodEnd) => {
      expect(plan({ subscriptionCurrentPeriodEnd })).toMatchObject({
        allowed: false,
        reason: 'invalid_period_end',
      });
    },
  );

  it('refuse le transfert au-delà des sept jours de grâce', () => {
    expect(
      getExpiredCallTransferDecision({
        subscriptionCurrentPeriodEnd: '2026-11-30T11:59:59.999Z',
        phoneE164: '+33123456789',
        managerPhone: null,
        suppernotePhoneNumbers: [],
        now,
      }),
    ).toMatchObject({ allowed: false, reason: 'grace_expired' });
  });

  it('refuse une destination qui appartient à Suppernote', () => {
    expect(plan({ suppernotePhoneNumbers: ['+33123456789'] })).toMatchObject({
      allowed: false,
      reason: 'suppernote_destination',
    });
  });

  it('refuse une destination absente ou invalide sans journaliser son numéro', () => {
    expect(plan({ phoneE164: null, managerPhone: null })).toMatchObject({
      allowed: false,
      reason: 'invalid_destination',
    });
    expect(plan({ phoneE164: '12345' })).toMatchObject({
      allowed: false,
      reason: 'invalid_destination',
    });
  });
});
