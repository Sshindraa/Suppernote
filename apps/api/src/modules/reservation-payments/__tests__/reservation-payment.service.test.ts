import { Prisma, ReservationPaymentStatus, ReservationPaymentType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../shared/db/client';
import {
  applyReservationPaymentProviderEvent,
  computeReservationPaymentAmount,
  prepareReservationPayment,
  reservationPaymentStatusForProviderEvent,
} from '../reservation-payment.service';

const RESTAURANT_ID = 'restaurant-1';
const RESERVATION_ID = 'reservation-1';
const POLICY_ID = 'policy-1';
const NOW = new Date('2026-09-14T10:00:00.000Z');

function policyRow() {
  return {
    id: POLICY_ID,
    restaurantId: RESTAURANT_ID,
    version: 1,
    type: ReservationPaymentType.DEPOSIT,
    amountMode: 'PER_PERSON',
    amount: new Prisma.Decimal('12.50'),
    minPartySize: 2,
    cancellationHours: 24,
    rules: {},
    activeFrom: new Date('2026-09-01T00:00:00.000Z'),
    activeUntil: null,
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
  };
}

function paymentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'payment-1',
    restaurantId: RESTAURANT_ID,
    reservationId: RESERVATION_ID,
    policyId: POLICY_ID,
    status: ReservationPaymentStatus.REQUIRES_PAYMENT_METHOD,
    amount: new Prisma.Decimal('25.00'),
    currency: 'EUR',
    stripeAccountId: null,
    stripeSetupIntentId: null,
    stripePaymentIntentId: null,
    idempotencyKey: 'payment-key-1',
    policySnapshot: {},
    expiresAt: new Date('2026-09-14T10:30:00.000Z'),
    failureCode: null,
    lastProviderEventAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('reservation payment foundation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESERVATION_PAYMENTS_ENABLED = 'true';
  });

  it('calcule un acompte par personne avec deux décimales', () => {
    const amount = computeReservationPaymentAmount(
      { amount: new Prisma.Decimal('12.50'), amountMode: 'PER_PERSON' },
      4,
    );
    expect(amount.toFixed(2)).toBe('50.00');
  });

  it('mappe uniquement les événements provider connus', () => {
    expect(reservationPaymentStatusForProviderEvent('payment_intent.succeeded')).toBe(
      ReservationPaymentStatus.CAPTURED,
    );
    expect(reservationPaymentStatusForProviderEvent('customer.created')).toBeNull();
  });

  it('refuse un paiement ou un compte Stripe qui ne correspond pas au paiement local', async () => {
    vi.mocked(db.reservationPaymentEvent.findUnique).mockResolvedValue(null);
    vi.mocked(db.reservationPayment.findFirst).mockResolvedValue(
      paymentRow({
        stripeAccountId: 'acct_expected',
        stripePaymentIntentId: 'pi_expected',
      }) as never,
    );
    const event = {
      restaurantId: RESTAURANT_ID,
      paymentId: 'payment-1',
      providerEventId: 'evt_mismatch',
      eventType: 'payment_intent.succeeded',
      occurredAt: NOW,
      payloadHash: 'a'.repeat(64),
      amount: 25,
      currency: 'EUR',
      stripeAccountId: 'acct_expected',
      stripePaymentIntentId: 'pi_other',
    };
    await expect(applyReservationPaymentProviderEvent(event)).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_MISMATCH',
    });
    await expect(
      applyReservationPaymentProviderEvent({
        ...event,
        stripeAccountId: 'acct_other',
        stripePaymentIntentId: 'pi_expected',
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_MISMATCH' });
    expect(db.reservationPayment.update).not.toHaveBeenCalled();
  });

  it('distingue un remboursement partiel du remboursement total', async () => {
    vi.mocked(db.reservationPaymentEvent.findUnique).mockResolvedValue(null);
    vi.mocked(db.reservationPayment.findFirst).mockResolvedValue(
      paymentRow({
        status: ReservationPaymentStatus.CAPTURED,
        stripePaymentIntentId: 'pi_123',
      }) as never,
    );
    vi.mocked(db.reservationPaymentEvent.create).mockResolvedValue({ id: 'event-refund' } as never);
    const result = await applyReservationPaymentProviderEvent({
      restaurantId: RESTAURANT_ID,
      paymentId: 'payment-1',
      providerEventId: 'evt_partial',
      eventType: 'charge.refunded',
      occurredAt: NOW,
      payloadHash: 'b'.repeat(64),
      amount: 25,
      refundedAmount: 10,
      currency: 'EUR',
      stripePaymentIntentId: 'pi_123',
    });
    expect(result.resultingStatus).toBe(ReservationPaymentStatus.PARTIALLY_REFUNDED);
    expect(db.reservationPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: ReservationPaymentStatus.PARTIALLY_REFUNDED }),
      }),
    );
  });

  it('reste en dry-run par défaut et ne crée aucune ligne', async () => {
    vi.mocked(db.reservation.findFirst).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      partySize: 2,
      status: 'CONFIRMED',
      state: 'CONFIRMED',
    } as never);
    vi.mocked(db.reservationPaymentPolicy.findFirst).mockResolvedValue(policyRow() as never);

    const result = await prepareReservationPayment({
      restaurantId: RESTAURANT_ID,
      reservationId: RESERVATION_ID,
      idempotencyKey: 'payment-key-1',
      now: NOW,
    });

    expect(result).toMatchObject({
      id: null,
      amount: '25.00',
      dryRun: true,
      providerConfigured: false,
      requiresProviderSetup: true,
    });
    expect(db.reservationPayment.create).not.toHaveBeenCalled();
  });

  it('réutilise une préparation commitée avec la même clé d’idempotence', async () => {
    vi.mocked(db.reservation.findFirst).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      partySize: 2,
      status: 'CONFIRMED',
      state: 'CONFIRMED',
    } as never);
    vi.mocked(db.reservationPaymentPolicy.findFirst).mockResolvedValue(policyRow() as never);
    const stored = paymentRow();
    vi.mocked(db.reservationPayment.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(stored as never);
    vi.mocked(db.reservationPayment.create).mockResolvedValue(stored as never);

    const first = await prepareReservationPayment({
      restaurantId: RESTAURANT_ID,
      reservationId: RESERVATION_ID,
      idempotencyKey: 'payment-key-1',
      now: NOW,
      dryRun: false,
    });
    const replay = await prepareReservationPayment({
      restaurantId: RESTAURANT_ID,
      reservationId: RESERVATION_ID,
      idempotencyKey: 'payment-key-1',
      now: NOW,
      dryRun: false,
    });

    expect(first).toMatchObject({ id: 'payment-1', status: 'REQUIRES_PAYMENT_METHOD' });
    expect(replay).toMatchObject({ id: 'payment-1', status: 'REQUIRES_PAYMENT_METHOD' });
    expect(db.reservationPayment.create).toHaveBeenCalledTimes(1);
  });

  it('traite un webhook succès une seule fois et confirme une réservation pending', async () => {
    const pending = paymentRow({
      status: ReservationPaymentStatus.REQUIRES_PAYMENT_METHOD,
      lastProviderEventAt: null,
      stripePaymentIntentId: 'pi_123',
    });
    const captured = paymentRow({
      status: ReservationPaymentStatus.CAPTURED,
      stripePaymentIntentId: 'pi_123',
      lastProviderEventAt: new Date('2026-09-14T10:01:00.000Z'),
    });
    vi.mocked(db.reservationPaymentEvent.findUnique).mockResolvedValue(null);
    vi.mocked(db.reservationPayment.findFirst).mockResolvedValue(pending as never);
    vi.mocked(db.reservationPayment.update).mockResolvedValue(captured as never);
    vi.mocked(db.reservationPaymentEvent.create).mockResolvedValue({
      id: 'event-1',
      paymentId: 'payment-1',
      resultingStatus: ReservationPaymentStatus.CAPTURED,
    } as never);
    vi.mocked(db.reservationAuditLog.findFirst).mockResolvedValue(null as never);
    vi.mocked(db.reservationPayment.findMany).mockResolvedValue([] as never);
    vi.mocked(db.reservation.findUnique).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      partySize: 2,
      customerName: 'Test customer',
      customerPhone: null,
      reservedAt: NOW,
      startsAt: NOW,
      endsAt: new Date(NOW.getTime() + 2 * 60 * 60 * 1000),
      tableId: null,
      status: 'CONFIRMED',
      state: 'PENDING',
      consumedHoldId: null,
    } as never);
    vi.mocked(db.reservation.update).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      status: 'CONFIRMED',
      state: 'CONFIRMED',
    } as never);
    vi.mocked(db.reservationAuditLog.create).mockResolvedValue({ id: 'audit-1' } as never);

    const result = await applyReservationPaymentProviderEvent({
      restaurantId: RESTAURANT_ID,
      paymentId: 'payment-1',
      providerEventId: 'evt_123',
      eventType: 'payment_intent.succeeded',
      occurredAt: new Date('2026-09-14T10:01:00.000Z'),
      payloadHash: 'a'.repeat(64),
      amount: '25.00',
      currency: 'EUR',
      stripePaymentIntentId: 'pi_123',
    });

    expect(result).toMatchObject({
      eventId: 'event-1',
      resultingStatus: ReservationPaymentStatus.CAPTURED,
      changed: true,
      reservationConfirmed: true,
    });
    expect(db.reservation.update).toHaveBeenCalledWith({
      where: { id: RESERVATION_ID, restaurantId: RESTAURANT_ID },
      data: { state: 'CONFIRMED', status: 'CONFIRMED' },
    });
    expect(db.reservationAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        event: 'reservation_confirmed',
        fromState: 'PENDING',
        toState: 'CONFIRMED',
      }),
    });
  });

  it('non-régression : le webhook ne confirme pas une réservation PENDING dont l’audit de création exige une validation manuelle', async () => {
    const pending = paymentRow({
      status: ReservationPaymentStatus.REQUIRES_PAYMENT_METHOD,
      lastProviderEventAt: null,
      stripePaymentIntentId: 'pi_manual',
    });
    const captured = paymentRow({
      status: ReservationPaymentStatus.CAPTURED,
      stripePaymentIntentId: 'pi_manual',
      lastProviderEventAt: new Date('2026-12-21T10:01:00.000Z'),
      policySnapshot: { type: 'CARD_GUARANTEE' },
    });
    vi.mocked(db.reservationPaymentEvent.findUnique).mockResolvedValue(null);
    vi.mocked(db.reservationPayment.findFirst).mockResolvedValue(pending as never);
    vi.mocked(db.reservationPayment.update).mockResolvedValue(captured as never);
    vi.mocked(db.reservationPaymentEvent.create).mockResolvedValue({
      id: 'event-manual',
      paymentId: 'payment-1',
      resultingStatus: ReservationPaymentStatus.CAPTURED,
    } as never);
    vi.mocked(db.reservationAuditLog.findFirst).mockResolvedValue({
      metadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
    } as never);
    vi.mocked(db.reservationPayment.findMany).mockResolvedValue([
      {
        status: ReservationPaymentStatus.CAPTURED,
        expiresAt: null,
        policySnapshot: { type: 'CARD_GUARANTEE' },
        createdAt: NOW,
      },
    ] as never);
    vi.mocked(db.reservation.findUnique).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      partySize: 4,
      customerName: 'Client Fictif',
      customerPhone: null,
      reservedAt: NOW,
      startsAt: NOW,
      endsAt: new Date(NOW.getTime() + 2 * 60 * 60 * 1000),
      tableId: null,
      status: 'CONFIRMED',
      state: 'PENDING',
      consumedHoldId: null,
    } as never);
    vi.mocked(db.reservation.update).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      status: 'CONFIRMED',
      state: 'CONFIRMED',
    } as never);
    vi.mocked(db.reservationAuditLog.create).mockResolvedValue({ id: 'audit-manual' } as never);

    const result = await applyReservationPaymentProviderEvent({
      restaurantId: RESTAURANT_ID,
      paymentId: 'payment-1',
      providerEventId: 'evt_manual',
      eventType: 'payment_intent.succeeded',
      occurredAt: new Date('2026-12-21T10:01:00.000Z'),
      payloadHash: 'b'.repeat(64),
      amount: '25.00',
      currency: 'EUR',
      stripePaymentIntentId: 'pi_manual',
    });

    expect(result.reservationConfirmed).toBe(false);
    expect(result.confirmationBlocked).toBe('AWAITING_MANUAL_VALIDATION');
    expect(db.reservation.update).not.toHaveBeenCalled();
    expect(db.reservationAuditLog.create).not.toHaveBeenCalled();
  });

  it('cas symétrique : sans validation manuelle, le webhook confirme l’empreinte enregistrée', async () => {
    const pending = paymentRow({
      status: ReservationPaymentStatus.REQUIRES_PAYMENT_METHOD,
      lastProviderEventAt: null,
      stripePaymentIntentId: 'pi_auto',
      policySnapshot: { type: 'CARD_GUARANTEE' },
    });
    const authorized = paymentRow({
      status: ReservationPaymentStatus.AUTHORIZED,
      stripePaymentIntentId: 'pi_auto',
      lastProviderEventAt: new Date('2026-12-21T10:01:00.000Z'),
      policySnapshot: { type: 'CARD_GUARANTEE' },
    });
    vi.mocked(db.reservationPaymentEvent.findUnique).mockResolvedValue(null);
    vi.mocked(db.reservationPayment.findFirst).mockResolvedValue(pending as never);
    vi.mocked(db.reservationPayment.update).mockResolvedValue(authorized as never);
    vi.mocked(db.reservationPaymentEvent.create).mockResolvedValue({
      id: 'event-auto',
      paymentId: 'payment-1',
      resultingStatus: ReservationPaymentStatus.AUTHORIZED,
    } as never);
    vi.mocked(db.reservationAuditLog.findFirst).mockResolvedValue({
      metadata: { requiresManualValidation: false, awaitingCardGuarantee: true },
    } as never);
    vi.mocked(db.reservationPayment.findMany).mockResolvedValue([
      {
        status: ReservationPaymentStatus.AUTHORIZED,
        expiresAt: null,
        policySnapshot: { type: 'CARD_GUARANTEE' },
        createdAt: NOW,
      },
    ] as never);
    vi.mocked(db.reservation.findUnique).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      partySize: 2,
      customerName: 'Client Fictif',
      customerPhone: null,
      reservedAt: NOW,
      startsAt: NOW,
      endsAt: new Date(NOW.getTime() + 2 * 60 * 60 * 1000),
      tableId: null,
      status: 'CONFIRMED',
      state: 'PENDING',
      consumedHoldId: null,
    } as never);
    vi.mocked(db.reservation.update).mockResolvedValue({
      id: RESERVATION_ID,
      restaurantId: RESTAURANT_ID,
      status: 'CONFIRMED',
      state: 'CONFIRMED',
    } as never);
    vi.mocked(db.reservationAuditLog.create).mockResolvedValue({ id: 'audit-auto' } as never);

    const result = await applyReservationPaymentProviderEvent({
      restaurantId: RESTAURANT_ID,
      paymentId: 'payment-1',
      providerEventId: 'evt_auto',
      eventType: 'setup_intent.succeeded',
      occurredAt: new Date('2026-12-21T10:01:00.000Z'),
      payloadHash: 'c'.repeat(64),
      amount: '25.00',
      currency: 'EUR',
      stripeSetupIntentId: 'seti_auto',
      stripePaymentMethodId: 'pm_auto',
    });

    expect(result.reservationConfirmed).toBe(true);
    expect(db.reservation.update).toHaveBeenCalledWith({
      where: { id: RESERVATION_ID, restaurantId: RESTAURANT_ID },
      data: { state: 'CONFIRMED', status: 'CONFIRMED' },
    });
  });
});
