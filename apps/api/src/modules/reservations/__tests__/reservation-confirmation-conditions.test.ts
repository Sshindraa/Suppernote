import { ReservationPaymentStatus, ReservationPaymentType } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  loadConfirmationConditions,
  publicCustomerStatus,
  resolveConfirmationConditions,
} from '../reservation-confirmation-conditions';

const NOW = new Date('2026-12-21T18:00:00.000Z');

function card(overrides: Record<string, unknown> = {}) {
  return {
    status: ReservationPaymentStatus.REQUIRES_PAYMENT_METHOD,
    expiresAt: new Date('2026-12-21T18:30:00.000Z'),
    policySnapshot: { type: 'CARD_GUARANTEE' },
    createdAt: NOW,
    ...overrides,
  };
}

describe('conditions de confirmation — résolveur pur', () => {
  it('aucun prérequis : ni validation manuelle ni empreinte', () => {
    const conditions = resolveConfirmationConditions({ auditMetadata: null, payments: [] });
    expect(conditions).toMatchObject({
      requiresManualValidation: false,
      requiresCardGuarantee: false,
      guaranteeState: 'NONE',
      guaranteeSatisfied: false,
      awaitingGuarantee: false,
      awaitingManualValidation: false,
    });
    expect(publicCustomerStatus('CONFIRMED', conditions)).toBe('CONFIRMED');
  });

  it('validation manuelle seule : empreinte absente, validation actionnable', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true },
      payments: [],
      now: NOW,
    });
    expect(conditions).toMatchObject({
      requiresManualValidation: true,
      requiresCardGuarantee: false,
      guaranteeState: 'NONE',
      awaitingGuarantee: false,
      awaitingManualValidation: true,
    });
    expect(publicCustomerStatus('PENDING', conditions)).toBe('AWAITING_RESTAURANT_VALIDATION');
  });

  it('empreinte seule ouverte : attendue, jamais satisfaite', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: false, awaitingCardGuarantee: true },
      payments: [card()],
      now: NOW,
    });
    expect(conditions).toMatchObject({
      requiresManualValidation: false,
      requiresCardGuarantee: true,
      guaranteeState: 'AWAITING',
      guaranteeSatisfied: false,
      awaitingGuarantee: true,
      awaitingManualValidation: false,
    });
    expect(publicCustomerStatus('PENDING', conditions)).toBe('AWAITING_CARD_GUARANTEE');
  });

  it('double condition avant empreinte : attente d’empreinte, aucune action humaine', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
      payments: [card({ status: ReservationPaymentStatus.REQUIRES_ACTION })],
      now: NOW,
    });
    expect(conditions).toMatchObject({
      requiresManualValidation: true,
      requiresCardGuarantee: true,
      guaranteeState: 'AWAITING',
      guaranteeSatisfied: false,
      awaitingGuarantee: true,
      awaitingManualValidation: false,
    });
    expect(publicCustomerStatus('PENDING', conditions)).toBe('AWAITING_CARD_GUARANTEE');
  });

  it('double condition après empreinte : validation humaine actionnable', () => {
    for (const status of [ReservationPaymentStatus.AUTHORIZED, ReservationPaymentStatus.CAPTURED]) {
      const conditions = resolveConfirmationConditions({
        auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
        payments: [card({ status })],
        now: NOW,
      });
      expect(conditions).toMatchObject({
        requiresManualValidation: true,
        requiresCardGuarantee: true,
        guaranteeState: 'SATISFIED',
        guaranteeSatisfied: true,
        awaitingGuarantee: false,
        awaitingManualValidation: true,
      });
      expect(publicCustomerStatus('PENDING', conditions)).toBe('AWAITING_RESTAURANT_VALIDATION');
    }
  });

  it.each([
    [ReservationPaymentStatus.FAILED, 'FAILED'],
    [ReservationPaymentStatus.CANCELLED, 'CANCELLED'],
    [ReservationPaymentStatus.EXPIRED, 'EXPIRED'],
  ])('empreinte %s jamais assimilée à satisfaite', (status, expectedState) => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
      payments: [card({ status })],
      now: NOW,
    });
    expect(conditions.guaranteeState).toBe(expectedState);
    expect(conditions.guaranteeSatisfied).toBe(false);
    expect(conditions.awaitingGuarantee).toBe(true);
    expect(conditions.awaitingManualValidation).toBe(false);
  });

  it.each([
    [ReservationPaymentStatus.FAILED, 'FAILED'],
    [ReservationPaymentStatus.CANCELLED, 'CANCELLED'],
    [ReservationPaymentStatus.EXPIRED, 'EXPIRED'],
  ])(
    'empreinte %s sans clé d’audit awaitingCardGuarantee (demande historique) : bloquante',
    (status, expectedState) => {
      const conditions = resolveConfirmationConditions({
        auditMetadata: { requiresManualValidation: true },
        payments: [card({ status })],
        now: NOW,
      });
      expect(conditions).toMatchObject({
        requiresManualValidation: true,
        requiresCardGuarantee: true,
        guaranteeState: expectedState,
        guaranteeSatisfied: false,
        awaitingGuarantee: true,
        awaitingManualValidation: false,
      });
      expect(publicCustomerStatus('PENDING', conditions)).toBe('AWAITING_CARD_GUARANTEE');
    },
  );

  it('empreinte ouverte expirée par le temps (expiresAt passé) = EXPIRED', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: false, awaitingCardGuarantee: true },
      payments: [card({ expiresAt: new Date('2026-12-21T17:59:59.000Z') })],
      now: NOW,
    });
    expect(conditions.guaranteeState).toBe('EXPIRED');
    expect(conditions.guaranteeSatisfied).toBe(false);
    expect(conditions.awaitingGuarantee).toBe(true);
  });

  it('obligation d’audit sans ligne de paiement : empreinte requise non satisfaite', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { awaitingCardGuarantee: true },
      payments: [],
      now: NOW,
    });
    expect(conditions).toMatchObject({
      requiresCardGuarantee: true,
      guaranteeState: 'AWAITING',
      guaranteeSatisfied: false,
      awaitingGuarantee: true,
    });
  });

  it('fallback historique : ligne CARD_GUARANTEE sans clé d’audit (type via policySnapshot ou policy.type)', () => {
    const viaSnapshot = resolveConfirmationConditions({
      auditMetadata: {},
      payments: [card({ status: ReservationPaymentStatus.AUTHORIZED })],
      now: NOW,
    });
    expect(viaSnapshot).toMatchObject({
      requiresCardGuarantee: true,
      guaranteeState: 'SATISFIED',
      guaranteeSatisfied: true,
    });
    const viaRelation = resolveConfirmationConditions({
      auditMetadata: {},
      payments: [
        {
          status: ReservationPaymentStatus.AUTHORIZED,
          expiresAt: null,
          policySnapshot: null,
          policy: { type: ReservationPaymentType.CARD_GUARANTEE },
          createdAt: NOW,
        },
      ],
      now: NOW,
    });
    expect(viaRelation.guaranteeSatisfied).toBe(true);
  });

  it('les lignes hors empreinte (acompte / prépaiement) sont ignorées', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true },
      payments: [
        {
          status: ReservationPaymentStatus.CAPTURED,
          expiresAt: null,
          policySnapshot: { type: 'DEPOSIT' },
          createdAt: NOW,
        },
        {
          status: ReservationPaymentStatus.AUTHORIZED,
          expiresAt: null,
          policySnapshot: { type: 'PREPAYMENT' },
          createdAt: NOW,
        },
      ],
      now: NOW,
    });
    expect(conditions.requiresCardGuarantee).toBe(false);
    expect(conditions.guaranteeState).toBe('NONE');
    expect(conditions.awaitingManualValidation).toBe(true);
  });

  it('audit absent ou illisible : aucune validation manuelle inventée', () => {
    const conditions = resolveConfirmationConditions({
      auditMetadata: 'not-an-object',
      payments: [],
      now: NOW,
    });
    expect(conditions.requiresManualValidation).toBe(false);
  });

  it('projection publique : jamais CONFIRMED pour un PENDING non confirmé', () => {
    const conditions = resolveConfirmationConditions({ auditMetadata: null, payments: [] });
    expect(publicCustomerStatus('PENDING', conditions)).not.toBe('CONFIRMED');
    expect(publicCustomerStatus('CANCELLED', conditions)).toBe('CANCELLED');
    expect(publicCustomerStatus('EXPIRED', conditions)).toBe('EXPIRED');
    expect(publicCustomerStatus('FAILED', conditions)).toBe('FAILED');
    expect(publicCustomerStatus('SEATED', conditions)).toBe('SEATED');
    expect(publicCustomerStatus('HONORED', conditions)).toBe('HONORED');
    expect(publicCustomerStatus('NO_SHOW', conditions)).toBe('NO_SHOW');
  });
});

describe('conditions de confirmation — lecture scopée restaurant', () => {
  it('lit l’audit et les paiements uniquement pour le restaurant demandé', async () => {
    const auditFindFirst = vi.fn().mockResolvedValue({
      metadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
    });
    const paymentFindMany = vi
      .fn()
      .mockResolvedValue([card({ status: ReservationPaymentStatus.AUTHORIZED, expiresAt: null })]);
    const tx = {
      reservationAuditLog: { findFirst: auditFindFirst },
      reservationPayment: { findMany: paymentFindMany },
    };

    const conditions = await loadConfirmationConditions(tx as never, {
      reservationId: 'res-1',
      restaurantId: 'rest-1',
      now: NOW,
    });

    expect(conditions).toMatchObject({
      requiresManualValidation: true,
      requiresCardGuarantee: true,
      guaranteeState: 'SATISFIED',
      guaranteeSatisfied: true,
      awaitingGuarantee: false,
      awaitingManualValidation: true,
    });
    expect(auditFindFirst).toHaveBeenCalledWith({
      where: {
        reservationId: 'res-1',
        event: 'reservation_created',
        reservation: { restaurantId: 'rest-1' },
      },
      orderBy: { createdAt: 'asc' },
      select: { metadata: true },
    });
    expect(paymentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { reservationId: 'res-1', restaurantId: 'rest-1' } }),
    );
  });
});
