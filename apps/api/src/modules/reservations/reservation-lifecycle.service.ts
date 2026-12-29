import {
  Prisma,
  type PrismaClient,
  type Reservation,
  type ReservationState,
  type ReservationStatus,
} from '@prisma/client';
import {
  assertCanTransition,
  InvalidStateInvariantError,
  type ReservationState as DomainReservationState,
} from '../../shared/reservations/reservation-state-machine.js';
import {
  inferReservationObservationSource,
  observeReservationMutation,
  reservationCapacityEffect,
  type ReservationCapacityObservation,
  type ReservationObservationOperation,
  type ReservationObservationSource,
} from '../../shared/observability/reservation-contract';
import { CapacityAwareAvailabilityService } from '../floor-plan/availability-capacity-aware.service.js';
import { TableAllocationService } from '../floor-plan/table-allocation.service.js';
import { transitionProjection } from '../../shared/reservations/reservation-state.js';
import { DEFAULT_TRANSACTION_OPTIONS } from '../../shared/db/transaction-options';
import { enqueueReservationConfirmation } from '../../shared/outbox/reservation-confirmation';
import { enqueue } from '../../shared/outbox/outbox.service';

import {
  cleanUpCancelledCardGuarantee,
  releaseCardGuaranteeOnCancel,
} from '../reservation-payments/reservation-guarantee.release';
import { loadConfirmationConditions } from './reservation-confirmation-conditions';
import { ATTENDANCE_EVENT, PresenceAttestedError } from '../../shared/reservations/attendance';

export class ReservationNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`Reservation not found: id=${id}`);
    this.name = 'ReservationNotFoundError';
  }
}

export type ReservationConfirmationBlockedReason =
  | 'AWAITING_CARD_GUARANTEE'
  | 'AWAITING_MANUAL_VALIDATION';

/** Confirmation manuelle refusée tant qu'une empreinte obligatoire est attendue (HTTP 409). */
export class ReservationConfirmationBlockedError extends Error {
  readonly code = 'GUARANTEE_PENDING' as const;
  readonly statusCode = 409;
  readonly reason: ReservationConfirmationBlockedReason;

  constructor(reason: ReservationConfirmationBlockedReason = 'AWAITING_CARD_GUARANTEE') {
    super(
      "Empreinte bancaire attendue : la réservation pourra être confirmée une fois l'empreinte enregistrée.",
    );
    this.name = 'ReservationConfirmationBlockedError';
    this.reason = reason;
  }
}

/**
 * Les faits lus par la personne qui agit, comparés sous le verrou de ligne : heure effective exacte,
 * et taille du groupe (confirmation) ou état affiché (absence).
 */
export type ConfirmationPrecondition = {
  startsAt: Date;
  partySize?: number;
  state?: 'CONFIRMED' | 'SEATED';
};

const STALE_CONFIRMATION_MESSAGES = {
  RESERVATION_CHANGED:
    'Cette demande a changé. Vérifiez le nouvel horaire et le nombre de personnes avant de confirmer.',
  RESERVATION_ALREADY_PROCESSED: 'Cette demande a déjà été traitée. Rien n’a été confirmé.',
  RESERVATION_TIME_PASSED: 'L’heure demandée est passée. Rien n’a été confirmé.',
} as const;

export class StaleConfirmationError extends Error {
  readonly statusCode = 409;

  constructor(
    readonly code: keyof typeof STALE_CONFIRMATION_MESSAGES,
    message: string = STALE_CONFIRMATION_MESSAGES[code],
  ) {
    super(message);
    this.name = 'StaleConfirmationError';
  }
}

/** À appeler sur la ligne relue sous verrou. Une demande déjà confirmée à l'identique passe. */
function assertStillAsRead(current: Reservation, expected: ConfirmationPrecondition): void {
  const startsAt = current.startsAt ?? current.reservedAt;
  if (expected.state) {
    if (current.state !== expected.state || startsAt.getTime() !== expected.startsAt.getTime()) {
      throw new StaleConfirmationError(
        'RESERVATION_CHANGED',
        'La réservation a changé entre-temps. Rien n’a été modifié.',
      );
    }
    return;
  }
  if (current.state !== 'PENDING' && current.state !== 'CONFIRMED') {
    throw new StaleConfirmationError('RESERVATION_ALREADY_PROCESSED');
  }
  if (
    startsAt.getTime() !== expected.startsAt.getTime() ||
    current.partySize !== expected.partySize
  ) {
    throw new StaleConfirmationError('RESERVATION_CHANGED');
  }
  if (current.state === 'PENDING' && startsAt.getTime() <= Date.now()) {
    throw new StaleConfirmationError('RESERVATION_TIME_PASSED');
  }
}

/** Ce que l'on sait déjà de la venue, lu sous le verrou de la ligne. */
async function knownPresence(
  tx: Prisma.TransactionClient,
  row: Reservation,
): Promise<'seated' | 'came' | 'counted_walk_in' | null> {
  // Toute attestation de ce créneau, même effacée depuis : « Corriger » puis « Pas venu » ne
  // doit pas contourner la correction réservée aux responsables.
  const logs = await tx.reservationAuditLog.findMany({
    where: { reservationId: row.id, event: ATTENDANCE_EVENT },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });
  const startsAt = (row.startsAt ?? row.reservedAt).toISOString();
  for (const log of logs) {
    const said = (log.metadata ?? {}) as { answer?: string; startsAt?: string };
    if (said.startsAt !== startsAt) continue;
    if (said.answer === 'came' || said.answer === 'counted_walk_in') return said.answer;
  }
  return row.state === 'SEATED' ? 'seated' : null;
}

export type ReservationLifecycleResult = {
  reservation: Reservation;
  previous: Reservation;
  fromState: ReservationState;
  toState: ReservationState;
  capacity: ReservationCapacityObservation;
  mutated: boolean;
  /** Renseigné quand la transition vers CONFIRMED a été neutralisée par une condition obligatoire. */
  confirmationBlocked?: ReservationConfirmationBlockedReason;
};

export type ReservationLifecycleTransitionInput = {
  /** Contrôle métier joué sous le verrou de ligne, dans la transaction de l'écriture. */
  guard?: (tx: Prisma.TransactionClient) => Promise<void>;
  /** Correction voulue : marquer absent un client dont la présence est connue. Tracée. */
  contradictsPresence?: boolean;
  /** `false` : départ sans e-mail de remerciement (clôture du service). */
  feedbackEmail?: false;
  reservationId: string;
  restaurantId: string;
  toState: ReservationState;
  actor: string;
  metadata?: Record<string, unknown>;
  /** PII-free field names for day/time/party-size edit measurement. */
  changedFields?: Array<'date' | 'time' | 'party_size'>;
  /** Preserve a caller-specific audit event such as reservation_deleted. */
  auditEvent?: string;
  /** Preserve the legacy operation label while using the canonical writer. */
  operation?: ReservationObservationOperation;
  observationSource?: ReservationObservationSource;
  /** Additional fields (PII or operational fields) updated atomically. */
  additionalData?: Prisma.ReservationUpdateInput;
  /** Idempotent close for DELETE/repeated operational actions. */
  allowAlreadyInTarget?: boolean;
  /** Treat a provider/webhook transition as a conditional no-op if the row moved. */
  onlyIfFromState?: ReservationState;
  /** Keep the historical hold consumption proof when cancelling. */
  auditConsumedHoldRelease?: boolean;
  /**
   * Autorité de la confirmation : `manual` (défaut : dashboard/API/équipe), `payment`
   * (webhook fournisseur, jamais prioritaire sur une validation humaine), `system`.
   */
  confirmationAuthority?: 'manual' | 'payment' | 'system';
  /** Snapshot already loaded by a compatibility adapter. */
  snapshot?: Reservation;
  /** Refuse la confirmation si la ligne verrouillée ne correspond plus à ce qui a été lu. */
  expected?: ConfirmationPrecondition;
};

/**
 * Canonical writer for reservation lifecycle mutations.
 *
 * Creation remains channel-specific because voice, Connect and agentic flows
 * have different idempotency, hold, policy and notification contracts. The
 * lifecycle transitions exposed by the legacy and agentic reservation services pass
 * through this writer so that the state machine, status projection, audit and
 * capacity invalidation cannot diverge between their callers. Transactional
 * workflows with their own atomicity boundary (payment confirmation and delay
 * recovery) remain explicit adapters and are documented separately.
 */
export class ReservationLifecycleService {
  private readonly tableAllocation: TableAllocationService;

  constructor(private readonly prisma: PrismaClient) {
    this.tableAllocation = new TableAllocationService(prisma);
  }

  async transition(args: ReservationLifecycleTransitionInput): Promise<ReservationLifecycleResult> {
    const result = await this.prisma.$transaction(
      (tx) => this.transitionInTransaction(tx, args),
      DEFAULT_TRANSACTION_OPTIONS,
    );
    await this.finalizeTransition(args, result);
    return result;
  }

  /**
   * Applies the canonical mutation inside an existing transaction.
   *
   * Payment webhooks and delay recovery update several aggregates atomically;
   * they use this method inside their transaction and call `finalizeTransition`
   * only after the outer transaction commits.
   */
  async transitionInTransaction(
    tx: Prisma.TransactionClient,
    args: ReservationLifecycleTransitionInput,
  ): Promise<ReservationLifecycleResult> {
    // SEATED vérifie la capacité du restaurant : son verrou doit précéder le verrou de ligne,
    // comme dans les autres chemins, sinon interblocage avec la promotion Service Copilot.
    if (args.toState === 'SEATED') {
      await this.tableAllocation.lockRestaurantCapacity(tx, args.restaurantId);
    }
    // Serialize lifecycle decisions for one tenant/row. The fallback keeps
    // lightweight compatibility fakes usable in unit tests; real Prisma
    // clients always expose `$queryRaw`.
    const queryRaw = (tx as unknown as { $queryRaw?: (query: unknown) => Promise<unknown> })
      .$queryRaw;
    if (typeof queryRaw === 'function') {
      await queryRaw.call(
        tx,
        Prisma.sql`SELECT id FROM "reservations" WHERE id = ${args.reservationId} AND restaurant_id = ${args.restaurantId} FOR UPDATE`,
      );
    }

    const findUnique = (
      tx.reservation as unknown as {
        findUnique?: (query: {
          where: { id: string; restaurantId: string };
        }) => Promise<Reservation | null | undefined>;
      }
    ).findUnique;
    const queried =
      typeof findUnique === 'function'
        ? await findUnique.call(tx.reservation, {
            where: { id: args.reservationId, restaurantId: args.restaurantId },
          })
        : undefined;
    const previous = queried === undefined ? args.snapshot : queried;
    if (!previous) throw new ReservationNotFoundError(args.reservationId);
    if (args.expected) assertStillAsRead(previous, args.expected);
    await args.guard?.(tx);
    const contradicted =
      args.toState === 'NO_SHOW' && previous.state !== 'NO_SHOW'
        ? await knownPresence(tx, previous)
        : null;
    // Un écran qui affichait « installée » a vu la présence ; une attestation exige la correction.
    const seenSeated = contradicted === 'seated' && args.expected?.state === 'SEATED';
    if (contradicted && !seenSeated && !args.contradictsPresence) throw new PresenceAttestedError();

    const fromState = previous.state as ReservationState;
    if (args.onlyIfFromState && fromState !== args.onlyIfFromState) {
      return {
        previous,
        reservation: previous,
        fromState,
        toState: args.toState,
        capacity: 'unchanged' as const,
        mutated: false,
      };
    }

    // Garde-fou métier : une réservation ne devient CONFIRMED que lorsque toutes ses conditions
    // obligatoires sont satisfaites (validation humaine + empreinte CARD_GUARANTEE).
    if (args.toState === 'CONFIRMED' && fromState === 'PENDING') {
      const conditions = await loadConfirmationConditions(tx, {
        reservationId: args.reservationId,
        restaurantId: args.restaurantId,
      });
      const authority = args.confirmationAuthority ?? 'manual';
      if (conditions.awaitingGuarantee) {
        if (authority === 'payment') {
          return {
            previous,
            reservation: previous,
            fromState,
            toState: args.toState,
            capacity: 'unchanged' as const,
            mutated: false,
            confirmationBlocked: 'AWAITING_CARD_GUARANTEE' as const,
          };
        }
        throw new ReservationConfirmationBlockedError('AWAITING_CARD_GUARANTEE');
      }
      if (authority === 'payment' && conditions.requiresManualValidation) {
        return {
          previous,
          reservation: previous,
          fromState,
          toState: args.toState,
          capacity: 'unchanged' as const,
          mutated: false,
          confirmationBlocked: 'AWAITING_MANUAL_VALIDATION' as const,
        };
      }
    }

    const sameState = fromState === args.toState;
    if (!sameState || !args.allowAlreadyInTarget) {
      if (sameState) {
        throw new Error(`Reservation already in state: ${args.toState}`);
      }
      assertCanTransition(
        fromState as DomainReservationState,
        args.toState as DomainReservationState,
        {
          tableId: previous.tableId,
          startsAt: previous.startsAt ?? previous.reservedAt,
          endsAt: previous.endsAt,
        },
      );
    }

    if (args.toState === 'SEATED' && !sameState) {
      if (!previous.tableId) {
        throw new InvalidStateInvariantError('SEATED requires a tableId');
      }
      const now = new Date();
      if (previous.endsAt && previous.endsAt <= now) {
        throw new InvalidStateInvariantError(
          'Le créneau de cette réservation est terminé : elle ne peut plus être installée.',
        );
      }
      const startsAt = now;
      const endsAt = previous.endsAt ?? new Date(now.getTime() + 2 * 60 * 60 * 1000);
      await this.tableAllocation.assertTableAvailableForSeating(
        {
          restaurantId: args.restaurantId,
          tableId: previous.tableId,
          partySize: previous.partySize,
          startsAt,
          endsAt,
          excludeReservationId: previous.id,
          seatingNow: true,
        },
        tx,
      );
    }

    const additionalData = { ...(args.additionalData ?? {}) };
    // State and status are owned by this gateway. A compatibility caller may
    // pass a Prisma update object containing either field; silently ignoring
    // it prevents a second projection rule from reappearing.
    delete additionalData.state;
    delete additionalData.status;

    const projection = transitionProjection(args.toState, previous.status as ReservationStatus);
    const shouldWrite = !sameState || Object.keys(additionalData).length > 0;
    if (!shouldWrite) {
      return {
        previous,
        reservation: previous,
        fromState,
        toState: args.toState,
        capacity: 'unchanged' as const,
        mutated: false,
      };
    }

    const reservation = await tx.reservation.update({
      where: { id: args.reservationId, restaurantId: args.restaurantId },
      data: { ...additionalData, ...projection },
    });

    if (!sameState && args.toState === 'CONFIRMED') {
      await enqueueReservationConfirmation(tx, reservation);
    }

    if (!sameState && args.toState === 'CANCELLED') {
      await releaseCardGuaranteeOnCancel(tx, reservation, args.actor);
    }

    if (
      !sameState &&
      args.toState === 'HONORED' &&
      args.feedbackEmail !== false &&
      reservation.customerEmail &&
      reservation.customerId &&
      !reservation.isTest
    ) {
      await enqueue(tx, {
        restaurantId: reservation.restaurantId,
        topic: 'reputation-feedback-email',
        aggregateType: 'reservation',
        aggregateId: reservation.id,
        eventType: 'reputation.feedback_email.requested',
        idempotencyKey: `reputation-feedback-email:${reservation.id}`,
        payload: { reservationId: reservation.id },
        availableAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
    }

    if (!sameState) {
      if (
        args.auditConsumedHoldRelease &&
        args.toState === 'CANCELLED' &&
        previous.consumedHoldId
      ) {
        // tenant-scoping: global — identifiant unique déjà rattaché à la
        // réservation verrouillée dans cette transaction tenant-scopée.
        const hold = await tx.agenticHold.findUnique({ where: { id: previous.consumedHoldId } });
        if (hold?.status === 'CONSUMED') {
          await tx.reservationAuditLog.create({
            data: {
              event: 'hold_released',
              holdId: hold.id,
              reservationId: previous.id,
              actor: args.actor,
              metadata: { reason: 'reservation_cancelled' },
            },
          });
        }
      }

      await tx.reservationAuditLog.create({
        data: {
          event: args.auditEvent ?? this.eventForTransition(args.toState),
          reservationId: previous.id,
          actor: args.actor,
          fromState,
          toState: args.toState,
          metadata: {
            ...(args.metadata ?? {}),
            ...(args.changedFields?.length ? { changedFields: args.changedFields } : {}),
            ...(contradicted ? { contradictedPresence: contradicted } : {}),
          } as Prisma.InputJsonValue,
        },
      });
    } else if (args.changedFields?.length) {
      await tx.reservationAuditLog.create({
        data: {
          event: 'reservation_fields_changed',
          reservationId: previous.id,
          actor: args.actor,
          fromState,
          toState: args.toState,
          metadata: {
            ...(args.metadata ?? {}),
            changedFields: args.changedFields,
          } as Prisma.InputJsonValue,
        },
      });
    }

    return {
      previous,
      reservation,
      fromState,
      toState: args.toState,
      capacity: reservationCapacityEffect(fromState, args.toState),
      mutated: true,
    };
  }

  async finalizeTransition(
    args: ReservationLifecycleTransitionInput,
    result: ReservationLifecycleResult,
  ): Promise<void> {
    if (result.mutated && args.toState === 'CANCELLED') {
      await cleanUpCancelledCardGuarantee(args.restaurantId, args.reservationId);
    }
    if (result.capacity !== 'unchanged') {
      await CapacityAwareAvailabilityService.invalidateAvailability(args.restaurantId);
    }

    if (result.mutated) {
      observeReservationMutation({
        source: args.observationSource ?? inferReservationObservationSource(args.actor),
        operation: args.operation ?? (args.toState === 'CANCELLED' ? 'cancel' : 'transition'),
        status: result.reservation.status,
        state: result.reservation.state,
        idempotency: 'not_applicable',
        audit: result.fromState !== result.toState ? 'written' : 'not_applicable',
        notification: 'not_sent',
        capacity: result.capacity,
      });
    }
  }

  private eventForTransition(toState: ReservationState): string {
    switch (toState) {
      case 'SEATED':
        return 'reservation_seated';
      case 'HONORED':
        return 'reservation_honored';
      case 'NO_SHOW':
        return 'reservation_no_show';
      case 'CANCELLED':
        return 'reservation_cancelled';
      case 'FAILED':
        return 'reservation_failed';
      case 'EXPIRED':
        return 'hold_expired';
      default:
        return 'state_transition';
    }
  }
}
