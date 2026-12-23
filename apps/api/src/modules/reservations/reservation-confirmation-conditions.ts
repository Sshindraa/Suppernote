import { Prisma, ReservationPaymentStatus, ReservationPaymentType } from '@prisma/client';

/**
 * Source de vérité des conditions de confirmation d'une réservation (P0 métier).
 *
 * - La validation manuelle exigée est lue dans l'audit `reservation_created` (politique
 *   appliquée à la création), jamais dans la configuration actuelle du restaurant.
 * - L'empreinte obligatoire vient de l'audit (`awaitingCardGuarantee: true`) ou de l'existence
 *   d'au moins une ligne `ReservationPayment` de type `CARD_GUARANTEE` (fallback historique).
 * - Seules les lignes `AUTHORIZED`/`CAPTURED` satisfont l'empreinte. `REQUIRES_PAYMENT_METHOD`,
 *   `REQUIRES_ACTION`, `FAILED`, `CANCELLED`, `EXPIRED` ne la satisfont jamais.
 *
 * Aucune donnée bancaire sensible (identifiant Stripe, marque, last4, montant) n'entre ici :
 * seuls le statut, l'expiration et le type de politique sont lus.
 */

export const CONFIRMATION_GUARANTEE_STATES = [
  'NONE',
  'AWAITING',
  'SATISFIED',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type ConfirmationGuaranteeState = (typeof CONFIRMATION_GUARANTEE_STATES)[number];

export const PUBLIC_CUSTOMER_STATUSES = [
  'AWAITING_CARD_GUARANTEE',
  'AWAITING_RESTAURANT_VALIDATION',
  'CONFIRMED',
  'CANCELLED',
  'EXPIRED',
  'FAILED',
  'SEATED',
  'HONORED',
  'NO_SHOW',
] as const;
export type PublicCustomerStatus = (typeof PUBLIC_CUSTOMER_STATUSES)[number];

export type ConfirmationConditionPayment = {
  status: ReservationPaymentStatus;
  expiresAt: Date | null;
  policySnapshot?: unknown;
  policy?: { type?: string | null } | null;
  createdAt?: Date | null;
};

export type ConfirmationConditions = {
  /** Validation manuelle exigée à la création (audit `reservation_created`). */
  requiresManualValidation: boolean;
  /** Empreinte `CARD_GUARANTEE` requise (audit ou ligne de paiement). */
  requiresCardGuarantee: boolean;
  /** État consolidé de l'empreinte (dernière ligne / ligne satisfaite). */
  guaranteeState: ConfirmationGuaranteeState;
  /** Vrai si au moins une ligne `CARD_GUARANTEE` est `AUTHORIZED` ou `CAPTURED`. */
  guaranteeSatisfied: boolean;
  /** Vrai si une empreinte est encore attendue (bloque la confirmation manuelle). */
  awaitingGuarantee: boolean;
  /** Vrai si une validation humaine reste requise ET actionnable (empreinte satisfaite ou absente). */
  awaitingManualValidation: boolean;
};

const OPEN_PAYMENT_STATUSES: readonly ReservationPaymentStatus[] = [
  ReservationPaymentStatus.REQUIRES_PAYMENT_METHOD,
  ReservationPaymentStatus.REQUIRES_ACTION,
];

const SATISFIED_PAYMENT_STATUSES: readonly ReservationPaymentStatus[] = [
  ReservationPaymentStatus.AUTHORIZED,
  ReservationPaymentStatus.CAPTURED,
];

function metadataOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function paymentTypeOf(payment: ConfirmationConditionPayment): string | null {
  const snapshot = metadataOf(payment.policySnapshot);
  if (snapshot && typeof snapshot.type === 'string') return snapshot.type;
  const relationType = payment.policy?.type;
  return typeof relationType === 'string' ? relationType : null;
}

function sortNewestFirst(
  payments: readonly ConfirmationConditionPayment[],
): ConfirmationConditionPayment[] {
  const anyCreatedAt = payments.some((payment) => payment.createdAt instanceof Date);
  if (!anyCreatedAt) return [...payments];
  return [...payments].sort(
    (a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
  );
}

export function resolveConfirmationConditions(input: {
  auditMetadata?: unknown;
  payments?: readonly ConfirmationConditionPayment[] | null;
  now?: Date;
}): ConfirmationConditions {
  const now = input.now ?? new Date();
  const audit = metadataOf(input.auditMetadata);
  const requiresManualValidation = audit?.requiresManualValidation === true;
  const auditAwaitingCard = audit?.awaitingCardGuarantee === true;

  const cardPayments = sortNewestFirst(
    (input.payments ?? []).filter(
      (payment) => paymentTypeOf(payment) === ReservationPaymentType.CARD_GUARANTEE,
    ),
  );

  const requiresCardGuarantee = auditAwaitingCard || cardPayments.length > 0;
  const guaranteeSatisfied = cardPayments.some((payment) =>
    SATISFIED_PAYMENT_STATUSES.includes(payment.status),
  );

  let guaranteeState: ConfirmationGuaranteeState = 'NONE';
  if (guaranteeSatisfied) {
    guaranteeState = 'SATISFIED';
  } else if (cardPayments.length > 0) {
    const activeOpen = cardPayments.find(
      (payment) =>
        OPEN_PAYMENT_STATUSES.includes(payment.status) &&
        (!payment.expiresAt || payment.expiresAt.getTime() > now.getTime()),
    );
    const expiredOpen = cardPayments.find((payment) =>
      OPEN_PAYMENT_STATUSES.includes(payment.status),
    );
    if (activeOpen) {
      guaranteeState = 'AWAITING';
    } else if (expiredOpen) {
      guaranteeState = 'EXPIRED';
    } else {
      const latest = cardPayments[0]!;
      switch (latest.status) {
        case ReservationPaymentStatus.FAILED:
          guaranteeState = 'FAILED';
          break;
        case ReservationPaymentStatus.CANCELLED:
          guaranteeState = 'CANCELLED';
          break;
        case ReservationPaymentStatus.EXPIRED:
          guaranteeState = 'EXPIRED';
          break;
        default:
          // REFUNDED / PARTIALLY_REFUNDED : jamais satisfaites au sens de la confirmation.
          guaranteeState = 'FAILED';
          break;
      }
    }
  } else if (auditAwaitingCard && !guaranteeSatisfied) {
    // Obligation d'audit sans ligne de paiement : empreinte requise non satisfaite.
    guaranteeState = 'AWAITING';
  }

  // Toute empreinte obligatoire non satisfaite bloque la confirmation, même quand l'audit
  // historique ne porte pas la clé `awaitingCardGuarantee` (ligne FAILED/EXPIRED/CANCELLED).
  const awaitingGuarantee = requiresCardGuarantee && !guaranteeSatisfied;
  const awaitingManualValidation =
    requiresManualValidation && (!requiresCardGuarantee || guaranteeSatisfied);

  return {
    requiresManualValidation,
    requiresCardGuarantee,
    guaranteeState,
    guaranteeSatisfied,
    awaitingGuarantee,
    awaitingManualValidation,
  };
}

type ConfirmationConditionsClient = Pick<
  Prisma.TransactionClient,
  'reservationAuditLog' | 'reservationPayment'
>;

type LoadedAuditRow = { metadata: Prisma.JsonValue } | null | undefined;
type LoadedPaymentRow = {
  reservationId?: string;
  status: ReservationPaymentStatus;
  expiresAt: Date | null;
  policySnapshot: Prisma.JsonValue;
  policy?: { type: string | null } | null;
  createdAt?: Date | null;
};

async function findCreationAudit(
  client: ConfirmationConditionsClient,
  reservationId: string,
  restaurantId: string,
): Promise<LoadedAuditRow> {
  const delegate = client.reservationAuditLog as unknown as {
    findFirst?: (args: unknown) => Promise<LoadedAuditRow>;
  };
  if (typeof delegate?.findFirst !== 'function') return null;
  const row = await delegate.findFirst({
    where: {
      reservationId,
      event: 'reservation_created',
      reservation: { restaurantId },
    },
    orderBy: { createdAt: 'asc' },
    select: { metadata: true },
  });
  return row ?? null;
}

async function findReservationPayments(
  client: ConfirmationConditionsClient,
  reservationId: string,
  restaurantId: string,
): Promise<LoadedPaymentRow[]> {
  const delegate = client.reservationPayment as unknown as {
    findMany?: (args: unknown) => Promise<LoadedPaymentRow[] | undefined>;
  };
  if (typeof delegate?.findMany !== 'function') return [];
  const rows = await delegate.findMany({
    where: { reservationId, restaurantId },
    orderBy: { createdAt: 'desc' },
    select: {
      status: true,
      expiresAt: true,
      policySnapshot: true,
      createdAt: true,
      policy: { select: { type: true } },
    },
  });
  return rows ?? [];
}

/** Lecture tenant-scopée (restaurantId) de l'audit de création et des paiements. */
export async function loadConfirmationConditions(
  tx: ConfirmationConditionsClient,
  input: { reservationId: string; restaurantId: string; now?: Date },
): Promise<ConfirmationConditions> {
  const [audit, payments] = await Promise.all([
    findCreationAudit(tx, input.reservationId, input.restaurantId),
    findReservationPayments(tx, input.reservationId, input.restaurantId),
  ]);
  return resolveConfirmationConditions({
    auditMetadata: audit?.metadata,
    payments,
    now: input.now,
  });
}

/** Projection additive exposée au dashboard (aucune donnée bancaire sensible). */
export type ConfirmationRequirements = {
  requiresManualValidation: boolean;
  requiresCardGuarantee: boolean;
  guaranteeState: ConfirmationGuaranteeState;
};

export function confirmationRequirementsOf(
  conditions: ConfirmationConditions,
): ConfirmationRequirements {
  return {
    requiresManualValidation: conditions.requiresManualValidation,
    requiresCardGuarantee: conditions.requiresCardGuarantee,
    guaranteeState: conditions.guaranteeState,
  };
}

/** Version par lot pour les listes (dashboard, Salle) — requêtes bornées, pas de N+1. */
export async function loadConfirmationConditionsForReservations(
  client: ConfirmationConditionsClient,
  input: { restaurantId: string; reservationIds: readonly string[]; now?: Date },
): Promise<Map<string, ConfirmationConditions>> {
  const ids = [...new Set(input.reservationIds)];
  const result = new Map<string, ConfirmationConditions>();
  if (ids.length === 0) return result;

  const auditDelegate = client.reservationAuditLog as unknown as {
    findMany?: (
      args: unknown,
    ) => Promise<Array<{ reservationId?: string | null; metadata: Prisma.JsonValue }> | undefined>;
  };
  const paymentDelegate = client.reservationPayment as unknown as {
    findMany?: (args: unknown) => Promise<LoadedPaymentRow[] | undefined>;
  };
  const [audits, payments] = await Promise.all([
    typeof auditDelegate?.findMany === 'function'
      ? auditDelegate.findMany({
          where: {
            event: 'reservation_created',
            reservationId: { in: ids },
            reservation: { restaurantId: input.restaurantId },
          },
          orderBy: { createdAt: 'asc' },
          select: { reservationId: true, metadata: true },
        })
      : Promise.resolve([]),
    typeof paymentDelegate?.findMany === 'function'
      ? paymentDelegate.findMany({
          where: { restaurantId: input.restaurantId, reservationId: { in: ids } },
          orderBy: { createdAt: 'desc' },
          select: {
            reservationId: true,
            status: true,
            expiresAt: true,
            policySnapshot: true,
            createdAt: true,
            policy: { select: { type: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const auditByReservation = new Map<string, Prisma.JsonValue>();
  for (const audit of audits ?? []) {
    if (audit.reservationId && !auditByReservation.has(audit.reservationId)) {
      auditByReservation.set(audit.reservationId, audit.metadata);
    }
  }
  const paymentsByReservation = new Map<string, LoadedPaymentRow[]>();
  for (const payment of payments ?? []) {
    if (!payment.reservationId) continue;
    const list = paymentsByReservation.get(payment.reservationId) ?? [];
    list.push(payment);
    paymentsByReservation.set(payment.reservationId, list);
  }

  for (const id of ids) {
    result.set(
      id,
      resolveConfirmationConditions({
        auditMetadata: auditByReservation.get(id),
        payments: paymentsByReservation.get(id) ?? [],
        now: input.now,
      }),
    );
  }
  return result;
}

/**
 * Projection publique additive du statut de réservation. Ne renvoie jamais `CONFIRMED` pour
 * une réservation qui n'est pas réellement `CONFIRMED` en base.
 */
export function publicCustomerStatus(
  state: string | null | undefined,
  conditions: ConfirmationConditions,
): PublicCustomerStatus {
  switch (state) {
    case 'PENDING':
      if (conditions.awaitingGuarantee) return 'AWAITING_CARD_GUARANTEE';
      if (conditions.requiresManualValidation) return 'AWAITING_RESTAURANT_VALIDATION';
      if (conditions.requiresCardGuarantee && !conditions.guaranteeSatisfied) {
        return 'AWAITING_CARD_GUARANTEE';
      }
      // PENDING historique sans condition démontrable : jamais présenté comme confirmé.
      return 'AWAITING_RESTAURANT_VALIDATION';
    case 'CONFIRMED':
      return 'CONFIRMED';
    case 'SEATED':
      return 'SEATED';
    case 'HONORED':
      return 'HONORED';
    case 'NO_SHOW':
      return 'NO_SHOW';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'FAILED':
      return 'FAILED';
    default:
      return 'AWAITING_RESTAURANT_VALIDATION';
  }
}
