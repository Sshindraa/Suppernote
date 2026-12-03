/**
 * Hold service : crée et consomme les AgenticHold (quote + hold).
 *
 * Concurrence : les contraintes partielles SQL `one_active_hold_per_table_slot`
 * (une table ne porte qu'un hold actif par heure de début) et
 * `one_active_hold_per_slot_no_table` (holds historiques sans table : un par
 * restaurant, heure et nombre de couverts) sont définies par la migration
 * 20261018120000_agentic_hold_per_table. Deux clients qui demandent la même
 * heure pour le même nombre de couverts obtiennent donc chacun une table
 * différente tant qu'il en reste ; seule la dernière table libre est disputée.
 * On capte la P2002 (unique violation) : si l'allocation était automatique,
 * on relance l'allocation (une autre table est peut-être libre), sinon on
 * traduit en HoldConflictError.
 *
 * TTL : les expiresAt sont calculés par policies.service. Le worker
 * `expire-hold` (BullMQ) passera les holds à EXPIRED après expiration.
 * checkAvailability() ignore les holds EXPIRED même si le worker n'est pas
 * encore passé.
 */

import { Prisma } from '@prisma/client';
import type {
  AgenticHold,
  HoldStatus,
  HoldType,
  PrismaClient,
  ReservationChannel,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from './audit-log.service.js';
import {
  type PolicySnapshot,
  computeHoldExpiresAt,
  computeQuoteExpiresAt,
} from './policies.service.js';
import type { ReservationChannel as Channel } from './state-machine.js';
import {
  TableAllocationError,
  TableAllocationService,
} from '../../floor-plan/table-allocation.service.js';
import { CapacityAwareAvailabilityService } from '../../floor-plan/availability-capacity-aware.service.js';
import { isClosedByRestaurantClosure } from '../../reservations/closure-guard.js';

import { DEFAULT_TRANSACTION_OPTIONS } from '../../../shared/db/transaction-options';
import { scheduleHoldExpiration, scheduleQuoteExpiration } from '../workers/queues.js';

export class HoldConflictError extends Error {
  constructor(
    public readonly restaurantId: string,
    public readonly slotStart: Date,
    public readonly partySize: number,
  ) {
    super(
      `Hold conflict: restaurant=${restaurantId} slot=${slotStart.toISOString()} party=${partySize}`,
    );
    this.name = 'HoldConflictError';
  }
}

export class HoldNotFoundError extends Error {
  constructor(_token: string) {
    super('Hold not found or expired');
    this.name = 'HoldNotFoundError';
  }
}

export class HoldAlreadyConsumedError extends Error {
  constructor(public readonly id: string) {
    super(`Hold already consumed: id=${id}`);
    this.name = 'HoldAlreadyConsumedError';
  }
}

export function generateHoldToken(): string {
  return randomBytes(24).toString('base64url');
}

export class HoldService {
  private readonly tableAllocation: TableAllocationService;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditLogService,
    tableAllocation?: TableAllocationService,
  ) {
    this.tableAllocation = tableAllocation ?? new TableAllocationService(prisma);
  }

  /**
   * Crée un quote (estimation rapide, sans bloquer la capacité).
   * Un quote ne participe pas à la contrainte partielle (WHERE type='HOLD').
   */
  async createQuote(args: {
    restaurantId: string;
    partySize: number;
    slotStart: Date;
    slotEnd: Date;
    channel: Channel;
    policy: PolicySnapshot;
    actor: string;
  }): Promise<AgenticHold> {
    const expiresAt = computeQuoteExpiresAt(args.policy);

    const hold = await this.prisma.$transaction(async (tx) => {
      const created = await tx.agenticHold.create({
        data: {
          restaurantId: args.restaurantId,
          type: 'QUOTE' as HoldType,
          partySize: args.partySize,
          slotStart: args.slotStart,
          slotEnd: args.slotEnd,
          channel: args.channel as ReservationChannel,
          quoteToken: generateHoldToken(),
          expiresAt,
          status: 'ACTIVE' as HoldStatus,
          policyVersion: args.policy.policyVersion,
        },
      });

      await this.audit.record(
        {
          event: 'quote_created',
          holdId: created.id,
          actor: args.actor,
          metadata: {
            restaurantId: args.restaurantId,
            partySize: args.partySize,
            slotStart: args.slotStart.toISOString(),
            expiresAt: expiresAt.toISOString(),
          },
        },
        tx,
      );

      return created;
    }, DEFAULT_TRANSACTION_OPTIONS);

    await scheduleQuoteExpiration({ quoteId: hold.id, expiresAt });

    return hold;
  }

  /**
   * Crée un hold (réservation de capacité, bloque la contrainte partielle).
   * Si un hold actif existe déjà pour ce slot, jette HoldConflictError.
   *
   * L'allocation de table et l'INSERT sont exécutés dans une transaction Prisma
   * avec SELECT FOR UPDATE, ce qui évite les allocations concurrentes sur la
   * même table.
   */
  async createHold(args: {
    restaurantId: string;
    partySize: number;
    slotStart: Date;
    slotEnd: Date;
    channel: Channel;
    policy: PolicySnapshot;
    actor: string;
    tableId?: string | null;
    preferredSectionId?: string;
  }): Promise<AgenticHold> {
    const expiresAt = computeHoldExpiresAt(args.policy);
    // Une relance de plus quand la table est choisie automatiquement : si deux requêtes visent la même
    // table au même instant, la perdante doit retomber sur une autre table libre plutôt qu'échouer.
    const maxAttempts = args.tableId ? 2 : 4;
    let attemptedTableId: string | null = args.tableId ?? null;

    // Fermeture exceptionnelle : refus net, sans relance d'allocation.
    if (await isClosedByRestaurantClosure(this.prisma, args.restaurantId, args.slotStart)) {
      throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
    }

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const hold = await this.prisma.$transaction(async (tx) => {
          let tableId = args.tableId ?? null;

          if (!tableId) {
            const table = await this.tableAllocation.allocate(
              {
                restaurantId: args.restaurantId,
                partySize: args.partySize,
                startsAt: args.slotStart,
                endsAt: args.slotEnd,
                preferredSectionId: args.preferredSectionId,
              },
              tx,
            );
            if (!table) {
              throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
            }
            tableId = table.id;
            attemptedTableId = tableId;
          } else {
            // Un `tableId` fourni par un caller est une préférence validée,
            // pas une preuve de disponibilité. Rejouer le même contrôle que
            // pour une allocation interne évite le bypass du masque global
            // (réservation/hold sans table) et des conflits physiques.
            try {
              await this.tableAllocation.assertTableAvailableForSeating(
                {
                  restaurantId: args.restaurantId,
                  tableId,
                  partySize: args.partySize,
                  startsAt: args.slotStart,
                  endsAt: args.slotEnd,
                },
                tx,
              );
            } catch (err) {
              if (err instanceof TableAllocationError) {
                throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
              }
              throw err;
            }
          }

          // Un hold actif sur la MÊME table à la même heure bloque ; un autre hold de même heure et même
          // nombre de couverts sur une autre table ne gêne pas.
          const existingHold = await tx.agenticHold.findFirst({
            where: {
              restaurantId: args.restaurantId,
              slotStart: args.slotStart,
              type: 'HOLD' as HoldType,
              status: 'ACTIVE' as HoldStatus,
              ...(tableId ? { tableId } : { partySize: args.partySize, tableId: null }),
            },
          });
          if (existingHold) {
            throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
          }

          const created = await this.insertHold({ ...args, tableId }, expiresAt, tx);

          await this.audit.record(
            {
              event: 'hold_created',
              holdId: created.id,
              actor: args.actor,
              metadata: {
                restaurantId: args.restaurantId,
                partySize: args.partySize,
                slotStart: args.slotStart.toISOString(),
                expiresAt: expiresAt.toISOString(),
                tableId: tableId ?? null,
              },
            },
            tx,
          );

          return created;
        }, DEFAULT_TRANSACTION_OPTIONS);

        await scheduleHoldExpiration({ holdId: hold.id, expiresAt });
        await CapacityAwareAvailabilityService.invalidateAvailability(args.restaurantId);

        return hold;
      } catch (err) {
        if (err instanceof HoldConflictError) {
          throw err;
        }

        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const conflictScope = attemptedTableId
            ? { tableId: attemptedTableId }
            : { partySize: args.partySize, tableId: null };
          const expiredConflict = await this.prisma.agenticHold.findFirst({
            where: {
              restaurantId: args.restaurantId,
              slotStart: args.slotStart,
              type: 'HOLD' as HoldType,
              status: 'ACTIVE' as HoldStatus,
              expiresAt: { lt: new Date() },
              ...conflictScope,
            },
            select: { id: true },
          });
          if (expiredConflict) {
            await this.expireOverdueForSlot({
              restaurantId: args.restaurantId,
              slotStart: args.slotStart,
              now: new Date(),
            });
            continue;
          }
          // Table prise entre-temps par une autre requête : en allocation automatique, une autre
          // table est peut-être libre, on relance l'allocation.
          if (!args.tableId && attempt < maxAttempts - 1) continue;
          throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
        }

        // Sous forte contention, Prisma peut expirer l'attente d'une
        // connexion (P2028) alors qu'un autre appel a déjà créé le hold.
        // Rejouer aveuglément serait dangereux ; relire l'état courant permet
        // de rendre ce cas équivalent à un conflit métier déterministe.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2028') {
          const activeHold = await this.prisma.agenticHold.findFirst({
            where: {
              restaurantId: args.restaurantId,
              slotStart: args.slotStart,
              type: 'HOLD' as HoldType,
              status: 'ACTIVE' as HoldStatus,
              expiresAt: { gt: new Date() },
              ...(attemptedTableId
                ? { tableId: attemptedTableId }
                : { partySize: args.partySize, tableId: null }),
            },
            select: { id: true },
          });
          if (activeHold) {
            throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
          }
          // The pool can time out before the callback selects a table. A hold on
          // a physical table then cannot match the unassigned-hold lookup above.
          // Read capacity without locking or writing; never replay an uncertain write.
          if (!attemptedTableId) {
            const available = await this.tableAllocation.allocate(
              {
                restaurantId: args.restaurantId,
                partySize: args.partySize,
                startsAt: args.slotStart,
                endsAt: args.slotEnd,
                preferredSectionId: args.preferredSectionId,
              },
              undefined,
              { readOnly: true },
            );
            if (!available) {
              throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
            }
          }
        }

        throw err;
      }
    }

    throw new HoldConflictError(args.restaurantId, args.slotStart, args.partySize);
  }

  /**
   * Cherche un hold actif (non expiré) par token.
   * Renvoie null si introuvable, expiré, ou consommé.
   */
  async findActiveByToken(token: string): Promise<AgenticHold | null> {
    const hold = await this.prisma.agenticHold.findFirst({
      where: {
        OR: [{ holdToken: token }, { quoteToken: token }],
        status: 'ACTIVE' as HoldStatus,
        expiresAt: { gt: new Date() },
      },
    });
    return hold;
  }

  /**
   * Consomme un hold : passe son status à CONSUMED et lie la réservation.
   * À l'intérieur d'une transaction pour atomicité.
   */
  async consumeHold(args: {
    holdId: string;
    reservationId: string;
    actor: string;
  }): Promise<AgenticHold> {
    const hold = await this.prisma.$transaction(async (tx) => {
      const hold = await tx.agenticHold.findUnique({ where: { id: args.holdId } });
      if (!hold) throw new HoldNotFoundError(args.holdId);
      if (hold.status === 'CONSUMED') throw new HoldAlreadyConsumedError(hold.id);
      if (hold.type !== 'HOLD') throw new HoldNotFoundError(args.holdId);
      if (hold.status === 'EXPIRED' || hold.expiresAt.getTime() < Date.now()) {
        // Force l'expiration si le worker n'est pas encore passé
        await tx.agenticHold.updateMany({
          where: {
            id: hold.id,
            status: 'ACTIVE' as HoldStatus,
            expiresAt: { lt: new Date() },
          },
          data: { status: 'EXPIRED' as HoldStatus },
        });
        throw new HoldNotFoundError(args.holdId);
      }

      const consume = await tx.agenticHold.updateMany({
        where: {
          id: hold.id,
          type: 'HOLD' as HoldType,
          status: 'ACTIVE' as HoldStatus,
          expiresAt: { gt: new Date() },
        },
        data: {
          status: 'CONSUMED' as HoldStatus,
          consumedAt: new Date(),
          reservationId: args.reservationId,
        },
      });
      if (consume.count !== 1) {
        const latest = await tx.agenticHold.findUnique({ where: { id: hold.id } });
        if (latest?.status === 'CONSUMED') throw new HoldAlreadyConsumedError(hold.id);
        throw new HoldNotFoundError(args.holdId);
      }

      const updated = await tx.agenticHold.findUniqueOrThrow({ where: { id: hold.id } });

      await tx.reservationAuditLog.create({
        data: {
          event: 'hold_consumed',
          holdId: hold.id,
          reservationId: args.reservationId,
          actor: args.actor,
          metadata: {
            type: hold.type,
            slotStart: hold.slotStart.toISOString(),
            partySize: hold.partySize,
          },
        },
      });

      return updated;
    }, DEFAULT_TRANSACTION_OPTIONS);

    await CapacityAwareAvailabilityService.invalidateAvailability(hold.restaurantId);
    return hold;
  }
  async releaseHold(args: { holdId: string; actor: string; reason?: string }): Promise<void> {
    const restaurantId = await this.prisma.$transaction(async (tx) => {
      const hold = await tx.agenticHold.findUnique({ where: { id: args.holdId } });
      if (!hold || hold.status !== 'ACTIVE') return null;

      await tx.agenticHold.update({
        where: { id: hold.id },
        data: { status: 'RELEASED' as HoldStatus },
      });

      await tx.reservationAuditLog.create({
        data: {
          event: 'hold_released',
          holdId: hold.id,
          actor: args.actor,
          metadata: { reason: args.reason ?? null },
        },
      });

      return hold.restaurantId;
    });

    if (restaurantId) {
      await CapacityAwareAvailabilityService.invalidateAvailability(restaurantId);
    }
  }

  /**
   * Worker entry : passe tous les holds expirés à EXPIRED.
   * Renvoie le nombre de holds expirés.
   */
  async expireOverdue(now: Date = new Date()): Promise<number> {
    const restaurantIds = new Set<string>();
    const result = await this.prisma.$transaction(async (tx) => {
      const overdue = await tx.agenticHold.findMany({
        where: {
          status: 'ACTIVE' as HoldStatus,
          expiresAt: { lt: now },
        },
        select: { id: true, type: true, restaurantId: true },
      });

      if (overdue.length === 0) return 0;

      let expiredCount = 0;
      for (const h of overdue) {
        const updated = await tx.agenticHold.updateMany({
          where: {
            id: h.id,
            status: 'ACTIVE' as HoldStatus,
            expiresAt: { lt: now },
          },
          data: { status: 'EXPIRED' as HoldStatus },
        });
        if (updated.count !== 1) continue;

        await tx.reservationAuditLog.create({
          data: {
            event: h.type === 'QUOTE' ? 'quote_expired' : 'hold_expired',
            holdId: h.id,
            actor: 'system:expire-worker',
            metadata: { restaurantId: h.restaurantId },
          },
        });
        restaurantIds.add(h.restaurantId);
        expiredCount++;
      }

      return expiredCount;
    });

    for (const restaurantId of restaurantIds) {
      await CapacityAwareAvailabilityService.invalidateAvailability(restaurantId);
    }

    return result;
  }

  private async insertHold(
    args: {
      restaurantId: string;
      partySize: number;
      slotStart: Date;
      slotEnd: Date;
      channel: Channel;
      policy: PolicySnapshot;
      actor: string;
      tableId?: string | null;
      preferredSectionId?: string;
    },
    expiresAt: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<AgenticHold> {
    const prisma = tx ?? this.prisma;
    return prisma.agenticHold.create({
      data: {
        restaurantId: args.restaurantId,
        type: 'HOLD' as HoldType,
        partySize: args.partySize,
        slotStart: args.slotStart,
        slotEnd: args.slotEnd,
        channel: args.channel as ReservationChannel,
        holdToken: generateHoldToken(),
        expiresAt,
        status: 'ACTIVE' as HoldStatus,
        policyVersion: args.policy.policyVersion,
        tableId: args.tableId ?? null,
      },
    });
  }

  /**
   * Worker entry ciblée : expire un hold/quote précis si son TTL est dépassé.
   * Idempotent : renvoie false si déjà consommé, libéré, expiré ou pas encore dû.
   */
  async expireOne(args: {
    holdId: string;
    expectedType?: HoldType;
    now?: Date;
    actor?: string;
  }): Promise<boolean> {
    const now = args.now ?? new Date();
    let restaurantId: string | null = null;

    const expired = await this.prisma.$transaction(async (tx) => {
      const hold = await tx.agenticHold.findUnique({ where: { id: args.holdId } });
      if (!hold) return false;
      if (args.expectedType && hold.type !== args.expectedType) return false;
      if (hold.status !== 'ACTIVE' || hold.expiresAt.getTime() >= now.getTime()) return false;

      const updated = await tx.agenticHold.updateMany({
        where: {
          id: hold.id,
          status: 'ACTIVE' as HoldStatus,
          expiresAt: { lt: now },
        },
        data: { status: 'EXPIRED' as HoldStatus },
      });
      if (updated.count !== 1) return false;

      await tx.reservationAuditLog.create({
        data: {
          event: hold.type === 'QUOTE' ? 'quote_expired' : 'hold_expired',
          holdId: hold.id,
          actor: args.actor ?? 'system:expire-worker',
          metadata: { restaurantId: hold.restaurantId },
        },
      });

      restaurantId = hold.restaurantId;
      return true;
    });

    if (expired && restaurantId) {
      await CapacityAwareAvailabilityService.invalidateAvailability(restaurantId);
    }
    return expired;
  }

  private async expireOverdueForSlot(args: {
    restaurantId: string;
    slotStart: Date;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const overdue = await tx.agenticHold.findMany({
        where: {
          restaurantId: args.restaurantId,
          slotStart: args.slotStart,
          type: 'HOLD' as HoldType,
          status: 'ACTIVE' as HoldStatus,
          expiresAt: { lt: args.now },
        },
        select: { id: true, restaurantId: true },
      });

      for (const hold of overdue) {
        const updated = await tx.agenticHold.updateMany({
          where: {
            id: hold.id,
            status: 'ACTIVE' as HoldStatus,
            expiresAt: { lt: args.now },
          },
          data: { status: 'EXPIRED' as HoldStatus },
        });
        if (updated.count !== 1) continue;

        await tx.reservationAuditLog.create({
          data: {
            event: 'hold_expired',
            holdId: hold.id,
            actor: 'system:hold-service',
            metadata: { restaurantId: hold.restaurantId },
          },
        });
      }
    });
  }
}
