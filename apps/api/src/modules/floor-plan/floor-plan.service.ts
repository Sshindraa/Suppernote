import { Prisma } from '@prisma/client';
import { reportedDelaysFor, type ReportedDelay } from '../reservations/reported-delay';
import {
  confirmationRequirementsOf,
  loadConfirmationConditionsForReservations,
  type ConfirmationRequirements,
} from '../reservations/reservation-confirmation-conditions';
import type {
  PrismaClient,
  Section,
  Table,
  TableCombination,
  Wall,
  FloorPlanZone,
} from '@prisma/client';
import {
  CapacityAwareAvailabilityService,
  zonedTimeToUtc,
} from './availability-capacity-aware.service.js';
import { resolveServiceDurationMinutes } from './floor-plan.types.js';
import { TableAllocationError, TableAllocationService } from './table-allocation.service.js';
import type { RestaurantSiteRole } from '../restaurants/site-context';
import { VOIDED_WALK_IN_SOURCE } from '../../shared/db/test-reservation-scope';
import { observeReservationMutation } from '../../shared/observability/reservation-contract';
import { creationProjection } from '../../shared/reservations/reservation-state';
import { isReservationOverlapViolation } from '../../shared/reservations/overlap-violation';
import {
  computeIdempotencyScope,
  hashPayload,
} from '../agentic-reservations/core/idempotency.service';

/** Fenêtre pour annuler un « sans réservation » saisi par erreur. */
const WALK_IN_CANCEL_WINDOW_MS = 2 * 60_000;

/** Même durée que les autres clés d'idempotence ; la purge quotidienne efface les clés expirées. */
const WALK_IN_KEY_TTL_MS = 24 * 3_600_000;

const WALK_IN_NAME = 'Sans réservation';

/** Capacité minimale par défaut d'une table (1 personne) */
const DEFAULT_TABLE_MIN_CAPACITY = 1;

export class FloorPlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FloorPlanValidationError';
  }
}

export class FloorPlanNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FloorPlanNotFoundError';
  }
}

const walkInScope = (restaurantId: string) =>
  computeIdempotencyScope({ restaurantId, channel: 'API', clientId: 'walk-in' });

export type WalkInLookup =
  | { status: 'not_found' | 'ended' }
  | { status: 'seated'; id: string; tableId: string | null; tableName: string | null };

/** Même convention que les réservations saisies par l'équipe. */
const walkInActor = (restaurantId: string, userId?: string | null) =>
  userId ? `staff:${userId}` : restaurantId;

/** Ce qui a été installé : sert au rejeu, et à refuser d'annuler une installation modifiée. */
const walkInHash = (walkIn: {
  restaurantId: string;
  tableId: string;
  partySize: number;
  customerName?: string | null;
}) =>
  hashPayload({
    restaurantId: walkIn.restaurantId,
    tableId: walkIn.tableId,
    partySize: walkIn.partySize,
    customerName: walkIn.customerName?.normalize('NFC').replace(/\s+/g, ' ').trim() || WALK_IN_NAME,
  });

const walkInTooLate = () =>
  new TableAllocationError(
    'TABLE_NOT_AVAILABLE',
    'Cette installation ne peut plus être annulée : libérez la table.',
  );

const walkInNotYours = () =>
  new TableAllocationError(
    'WALK_IN_NOT_YOURS',
    'Seule la personne qui a installé ce groupe, ou un responsable, peut annuler.',
  );

const walkInKeyConflict = () =>
  new TableAllocationError(
    'IDEMPOTENCY_CONFLICT',
    'Cette demande a déjà servi pour une autre installation. Recommencez.',
  );

const FLOOR_PLAN_INCLUDE = {
  sections: {
    orderBy: { position: 'asc' },
    include: {
      tables: { orderBy: [{ positionX: 'asc' }, { positionY: 'asc' }, { name: 'asc' }] },
    },
  },
  tables: {
    orderBy: [{ positionX: 'asc' }, { positionY: 'asc' }, { name: 'asc' }],
  },
  walls: { orderBy: { createdAt: 'asc' } },
  zones: {
    orderBy: [{ sectionId: 'asc' }, { name: 'asc' }],
    include: { section: { select: { id: true, name: true } } },
  },
  tableCombinations: {
    orderBy: { createdAt: 'asc' },
    include: { members: { select: { tableId: true } } },
  },
} satisfies Prisma.FloorPlanInclude;

export type FloorPlanWithSections = {
  id: string;
  name: string;
  width: number;
  height: number;
  restaurantId: string;
  isDefault: boolean;
  isActive: boolean;
  sections: Array<
    Section & {
      tables: Table[];
    }
  >;
  tables: Table[];
  walls: Wall[];
  zones: Array<FloorPlanZone & { section: { id: string; name: string } | null }>;
  tableCombinations: Array<
    Pick<TableCombination, 'id' | 'floorPlanId' | 'name' | 'createdAt' | 'updatedAt'> & {
      members: Array<{ tableId: string }>;
    }
  >;
};

export type FloorPlanSummary = {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  tableCount: number;
};

export type PlanningReservation = {
  id: string;
  tableId: string | null;
  tableName: string | null;
  sectionName: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  partySize: number;
  customerName: string | null;
  state: string;
  seatedAt: Date | null;
  /** Addition clôturée en caisse depuis l'installation. Un fait affiché, jamais une libération. */
  paidAt: Date | null;
  /** Retard annoncé au téléphone ; seulement en attente ou confirmée. */
  reportedDelay: ReportedDelay | null;
  /** Client marqué VIP dans le fichier client. */
  isVip: boolean;
  /** Conditions de confirmation (additif, aucune donnée bancaire sensible). */
  confirmationRequirements: ConfirmationRequirements;
};

/**
 * Rapproche la table d'une addition de caisse et une table du plan.
 * shortcut: compare le nom, puis le seul numéro (« T4 » = « 4 » = « Table 4 », mais aussi « B4 ») ;
 * passer à une correspondance enregistrée par table quand une vraie caisse sera branchée.
 */
export function isSamePosTable(tableReference: string, tableName: string): boolean {
  const clean = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const digits = (value: string) => value.replace(/\D/g, '');
  if (clean(tableReference) === clean(tableName)) return true;
  return digits(tableReference) !== '' && digits(tableReference) === digits(tableName);
}

export type CreateSectionInput = {
  name: string;
  position?: number;
};

export type UpdateSectionInput = Partial<CreateSectionInput>;

export type CreateTableInput = {
  id?: string;
  sectionId?: string | null;
  name: string;
  capacity: number;
  minCapacity?: number;
  positionX?: number | null;
  positionY?: number | null;
  width?: number | null;
  height?: number | null;
  rotation?: number;
  shape?: string;
  assignedServer?: string | null;
};

export type UpdateTableInput = Omit<Partial<CreateTableInput>, 'id'> & {
  isActive?: boolean;
};

export type CreateFloorPlanInput = {
  name: string;
  isDefault?: boolean;
};

export type UpdateFloorPlanInput = Partial<CreateFloorPlanInput> & {
  isActive?: boolean;
  width?: number;
  height?: number;
};

export type CreateWallInput = {
  id?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  type?: string;
  name?: string | null;
};

export type UpdateWallInput = Omit<Partial<CreateWallInput>, 'id'>;

export type CreateZoneInput = {
  id?: string;
  name: string;
  sectionId?: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
};

export type UpdateZoneInput = Omit<Partial<CreateZoneInput>, 'id'>;

export type CreateTableCombinationInput = {
  tableIds: string[];
  name?: string | null;
};

export class FloorPlanService {
  private readonly tableAllocation: TableAllocationService;

  constructor(private readonly prisma: PrismaClient) {
    this.tableAllocation = new TableAllocationService(prisma);
  }

  async getDefaultFloorPlan(
    restaurantId: string,
    options?: { name?: string },
  ): Promise<FloorPlanWithSections> {
    const existing = await this.prisma.floorPlan.findFirst({
      where: { restaurantId, isActive: true, isDefault: true },
      include: FLOOR_PLAN_INCLUDE,
    });

    if (existing) {
      return existing as unknown as FloorPlanWithSections;
    }

    const created = await this.prisma.floorPlan.create({
      data: {
        restaurantId,
        name: options?.name ?? 'Salle principale',
        width: 1400,
        height: 900,
        isDefault: true,
        isActive: true,
      },
      include: FLOOR_PLAN_INCLUDE,
    });

    return created as unknown as FloorPlanWithSections;
  }

  async getOrCreateFloorPlan(restaurantId: string): Promise<FloorPlanWithSections> {
    return this.getDefaultFloorPlan(restaurantId);
  }

  async listFloorPlans(restaurantId: string): Promise<FloorPlanSummary[]> {
    const rows = await this.prisma.floorPlan.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        isDefault: true,
        isActive: true,
        _count: { select: { tables: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      isDefault: row.isDefault,
      isActive: row.isActive,
      tableCount: row._count.tables,
    }));
  }

  async getFloorPlanById(
    restaurantId: string,
    floorPlanId: string,
  ): Promise<FloorPlanWithSections> {
    const floorPlan = await this.prisma.floorPlan.findFirst({
      where: { id: floorPlanId, restaurantId },
      include: FLOOR_PLAN_INCLUDE,
    });

    if (!floorPlan) {
      throw new FloorPlanNotFoundError('Floor plan introuvable');
    }

    return floorPlan as unknown as FloorPlanWithSections;
  }

  async createFloorPlan(
    restaurantId: string,
    input: CreateFloorPlanInput,
  ): Promise<FloorPlanWithSections> {
    const isDefault = input.isDefault ?? false;

    const created = await this.prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.floorPlan.updateMany({
          where: { restaurantId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.floorPlan.create({
        data: {
          restaurantId,
          name: input.name,
          width: 1400,
          height: 900,
          isDefault,
          isActive: true,
        },
        include: FLOOR_PLAN_INCLUDE,
      });
    });

    return created as unknown as FloorPlanWithSections;
  }

  async updateFloorPlanById(
    restaurantId: string,
    floorPlanId: string,
    input: UpdateFloorPlanInput,
  ): Promise<FloorPlanWithSections> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.floorPlan.findFirst({
        where: { id: floorPlanId, restaurantId },
      });
      if (!existing) {
        throw new FloorPlanNotFoundError('Floor plan introuvable');
      }

      if (input.isDefault) {
        await tx.floorPlan.updateMany({
          where: { restaurantId: existing.restaurantId, isDefault: true, id: { not: floorPlanId } },
          data: { isDefault: false },
        });
      }

      return tx.floorPlan.update({
        where: { id: floorPlanId },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.width !== undefined && { width: input.width }),
          ...(input.height !== undefined && { height: input.height }),
          ...(input.isDefault !== undefined && { isDefault: input.isDefault }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
        include: FLOOR_PLAN_INCLUDE,
      });
    });

    return updated as unknown as FloorPlanWithSections;
  }

  async updateFloorPlan(
    restaurantId: string,
    input: UpdateFloorPlanInput,
  ): Promise<FloorPlanWithSections> {
    const floorPlan = await this.getDefaultFloorPlan(restaurantId);
    return this.updateFloorPlanById(restaurantId, floorPlan.id, input);
  }

  async deleteFloorPlan(restaurantId: string, floorPlanId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const floorPlan = await tx.floorPlan.findFirst({
        where: { id: floorPlanId, restaurantId },
      });
      if (!floorPlan) {
        throw new FloorPlanNotFoundError('Floor plan introuvable');
      }

      if (floorPlan.isDefault) {
        const replacement = await tx.floorPlan.findFirst({
          where: { restaurantId: floorPlan.restaurantId, id: { not: floorPlanId }, isActive: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (replacement) {
          await tx.floorPlan.update({
            where: { id: replacement.id },
            data: { isDefault: true, isActive: true },
          });
        }
      }

      await tx.floorPlan.delete({ where: { id: floorPlanId } });
    });
  }

  private async resolveFloorPlanId(restaurantId: string, floorPlanId?: string): Promise<string> {
    if (floorPlanId) {
      const floorPlan = await this.prisma.floorPlan.findFirst({
        where: { id: floorPlanId, restaurantId, isActive: true },
        select: { id: true },
      });
      if (!floorPlan) {
        throw new FloorPlanNotFoundError('Floor plan introuvable');
      }
      return floorPlan.id;
    }

    const floorPlan = await this.getDefaultFloorPlan(restaurantId);
    return floorPlan.id;
  }

  async createSection(
    restaurantId: string,
    input: CreateSectionInput,
    floorPlanId?: string,
  ): Promise<Section> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const floorPlan = await this.prisma.floorPlan.findUnique({
      where: { id: resolvedFloorPlanId },
      include: { sections: { orderBy: { position: 'asc' } } },
    });
    if (!floorPlan) {
      throw new FloorPlanNotFoundError('Floor plan introuvable');
    }
    const position = input.position ?? floorPlan.sections.length;

    return this.prisma.section.create({
      data: {
        floorPlanId: resolvedFloorPlanId,
        name: input.name,
        position,
      },
    });
  }

  async updateSection(
    restaurantId: string,
    sectionId: string,
    input: UpdateSectionInput,
    floorPlanId?: string,
  ): Promise<Section> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const section = await this.prisma.section.findFirst({
      where: { id: sectionId, floorPlanId: resolvedFloorPlanId },
    });
    if (!section) {
      throw new FloorPlanNotFoundError('Section introuvable');
    }

    return this.prisma.section.update({
      where: { id: sectionId },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.position !== undefined && { position: input.position }),
      },
    });
  }

  async deleteSection(
    restaurantId: string,
    sectionId: string,
    floorPlanId?: string,
  ): Promise<void> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const section = await this.prisma.section.findFirst({
      where: { id: sectionId, floorPlanId: resolvedFloorPlanId },
    });
    if (!section) {
      throw new FloorPlanNotFoundError('Section introuvable');
    }

    await this.prisma.section.delete({ where: { id: sectionId } });
  }

  async createTable(
    restaurantId: string,
    input: CreateTableInput,
    floorPlanId?: string,
  ): Promise<Table> {
    this.validateTable(input);

    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);

    if (input.sectionId) {
      const section = await this.prisma.section.findFirst({
        where: { id: input.sectionId, floorPlanId: resolvedFloorPlanId },
      });
      if (!section) {
        throw new FloorPlanNotFoundError('Section introuvable');
      }
    }

    const data = {
      floorPlanId: resolvedFloorPlanId,
      sectionId: input.sectionId ?? null,
      name: input.name,
      capacity: input.capacity,
      minCapacity: input.minCapacity ?? DEFAULT_TABLE_MIN_CAPACITY,
      positionX: input.positionX ?? null,
      positionY: input.positionY ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      rotation: input.rotation ?? 0,
      shape: input.shape ?? 'rect',
      assignedServer: input.assignedServer ?? null,
    };

    if (!input.id) return this.prisma.table.create({ data });

    const table = await this.prisma.table.upsert({
      where: { id: input.id },
      create: { id: input.id, ...data },
      update: {},
    });
    if (table.floorPlanId !== resolvedFloorPlanId) {
      throw new FloorPlanNotFoundError('Table introuvable');
    }
    return table;
  }

  async updateTable(
    restaurantId: string,
    tableId: string,
    input: UpdateTableInput,
    floorPlanId?: string,
  ): Promise<Table> {
    this.validateTable(input);

    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const table = await this.prisma.table.findFirst({
      where: { id: tableId, floorPlanId: resolvedFloorPlanId },
    });
    if (!table) {
      throw new FloorPlanNotFoundError('Table introuvable');
    }

    if (input.sectionId !== undefined && input.sectionId !== null) {
      const section = await this.prisma.section.findFirst({
        where: { id: input.sectionId, floorPlanId: resolvedFloorPlanId },
      });
      if (!section) {
        throw new FloorPlanNotFoundError('Section introuvable');
      }
    }

    return this.prisma.table.update({
      where: { id: tableId },
      data: {
        ...(input.sectionId !== undefined && { sectionId: input.sectionId ?? null }),
        ...(input.name !== undefined && { name: input.name }),
        ...(input.capacity !== undefined && { capacity: input.capacity }),
        ...(input.minCapacity !== undefined && { minCapacity: input.minCapacity }),
        ...(input.positionX !== undefined && { positionX: input.positionX ?? null }),
        ...(input.positionY !== undefined && { positionY: input.positionY ?? null }),
        ...(input.width !== undefined && { width: input.width ?? null }),
        ...(input.height !== undefined && { height: input.height ?? null }),
        ...(input.rotation !== undefined && { rotation: input.rotation }),
        ...(input.shape !== undefined && { shape: input.shape }),
        ...(input.assignedServer !== undefined && { assignedServer: input.assignedServer ?? null }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
      },
    });
  }

  async deleteTable(restaurantId: string, tableId: string, floorPlanId?: string): Promise<void> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const table = await this.prisma.table.findFirst({
      where: { id: tableId, floorPlanId: resolvedFloorPlanId },
      include: {
        reservations: {
          where: {
            isTest: false,
            startsAt: { gte: new Date() },
            state: { in: ['PENDING', 'CONFIRMED', 'SEATED'] },
          },
          select: { id: true },
          take: 1,
        },
      },
    });
    if (!table) {
      throw new FloorPlanNotFoundError('Table introuvable');
    }

    if (table.reservations.length > 0) {
      await this.prisma.table.update({
        where: { id: tableId },
        data: { isActive: false },
      });
      return;
    }

    await this.prisma.table.delete({ where: { id: tableId } });
  }

  async getPlanning(
    restaurantId: string,
    date: string,
    floorPlanId?: string,
    { carrySeated = false }: { carrySeated?: boolean } = {},
  ): Promise<PlanningReservation[]> {
    let floorPlan: FloorPlanWithSections;
    if (floorPlanId) {
      const found = await this.prisma.floorPlan.findFirst({
        where: { id: floorPlanId, restaurantId },
        include: FLOOR_PLAN_INCLUDE,
      });
      if (!found) {
        throw new FloorPlanNotFoundError('Floor plan introuvable');
      }
      floorPlan = found as unknown as FloorPlanWithSections;
    } else {
      floorPlan = await this.getDefaultFloorPlan(restaurantId);
    }

    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true },
    });
    const timeZone = restaurant?.timezone ?? 'Europe/Paris';
    const start = zonedTimeToUtc(date, '00:00', timeZone);
    const end = zonedTimeToUtc(date, '23:59:59.999', timeZone);
    const day: Prisma.ReservationWhereInput = {
      startsAt: { gte: start, lte: end },
      state: { in: ['PENDING', 'CONFIRMED', 'SEATED'] },
    };
    // Après minuit, un groupe assis la veille occupe toujours sa table. Au-delà de 12 h avant
    // minuit, c'est une libération oubliée : on ne la fait pas réapparaître.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
    // De même, un client attendu la veille reste affiché tant que son créneau n'est pas fini.
    const since = { gte: new Date(start.getTime() - 12 * 60 * 60_000), lt: start };
    const carried: Prisma.ReservationWhereInput[] =
      carrySeated && date === today
        ? [
            { state: 'SEATED', startsAt: since },
            { state: 'CONFIRMED', startsAt: since, endsAt: { gt: new Date() } },
          ]
        : [];

    const reservations = await this.prisma.reservation.findMany({
      where: { restaurantId, ...(carried.length ? { OR: [day, ...carried] } : day) },
      select: {
        id: true,
        tableId: true,
        startsAt: true,
        endsAt: true,
        partySize: true,
        customerName: true,
        state: true,
        customer: { select: { isVip: true } },
      },
      orderBy: { startsAt: 'asc' },
    });

    const tableMap = new Map(floorPlan.tables.map((t) => [t.id, t]));
    const sectionMap = new Map(floorPlan.sections.map((s) => [s.id, s]));

    const seatedLogs = await this.prisma.reservationAuditLog.findMany({
      where: {
        reservationId: { in: reservations.map((r) => r.id) },
        event: 'reservation_seated',
      },
      orderBy: { createdAt: 'asc' },
      select: { reservationId: true, createdAt: true },
    });
    const seatedAtByReservation = new Map<string, Date>();
    for (const log of seatedLogs) {
      if (log.reservationId && !seatedAtByReservation.has(log.reservationId)) {
        seatedAtByReservation.set(log.reservationId, log.createdAt);
      }
    }

    const paidAtByReservation = new Map<string, Date>();
    const seated = reservations.flatMap((r) => {
      // Sans trace d'installation (réservation ancienne ou importée), l'heure réservée sert de borne.
      const seatedAt = seatedAtByReservation.get(r.id) ?? r.startsAt;
      const tableName = r.tableId ? tableMap.get(r.tableId)?.name : undefined;
      return r.state === 'SEATED' && seatedAt && tableName
        ? [{ id: r.id, seatedAt, tableName }]
        : [];
    });
    if (seated.length > 0) {
      const earliestSeatedAt = new Date(Math.min(...seated.map((s) => s.seatedAt.getTime())));
      const closedChecks = await this.prisma.posCheck.findMany({
        where: { restaurantId, closedAt: { gte: earliestSeatedAt }, tableReference: { not: null } },
        select: { closedAt: true, tableReference: true },
        orderBy: { closedAt: 'asc' },
      });
      for (const s of seated) {
        const check = closedChecks.find(
          (c) =>
            c.closedAt !== null &&
            c.tableReference !== null &&
            c.closedAt >= s.seatedAt &&
            isSamePosTable(c.tableReference, s.tableName),
        );
        if (check?.closedAt) paidAtByReservation.set(s.id, check.closedAt);
      }
    }

    const delays = await reportedDelaysFor(this.prisma, reservations);
    const conditions = await loadConfirmationConditionsForReservations(this.prisma, {
      restaurantId,
      reservationIds: reservations.map((reservation) => reservation.id),
    });

    return reservations.map((r) => {
      const table = r.tableId ? (tableMap.get(r.tableId) ?? null) : null;
      const section = table?.sectionId ? (sectionMap.get(table.sectionId) ?? null) : null;
      const resolved = conditions.get(r.id);
      return {
        id: r.id,
        tableId: r.tableId,
        tableName: table?.name ?? null,
        sectionName: section?.name ?? null,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        partySize: r.partySize,
        customerName: r.customerName,
        state: r.state,
        seatedAt: seatedAtByReservation.get(r.id) ?? null,
        paidAt: paidAtByReservation.get(r.id) ?? null,
        reportedDelay: delays.get(r.id) ?? null,
        isVip: r.customer?.isVip ?? false,
        confirmationRequirements: resolved
          ? confirmationRequirementsOf(resolved)
          : {
              requiresManualValidation: false,
              requiresCardGuarantee: false,
              guaranteeState: 'NONE',
            },
      };
    });
  }

  async createWalkIn(args: {
    restaurantId: string;
    tableId: string;
    partySize: number;
    customerName?: string;
    idempotencyKey: string;
    /** Membre connecté qui installe : lui seul, dans l'équipe de service, pourra annuler. */
    actorUserId?: string | null;
  }): Promise<{ id: string }> {
    const now = new Date();
    // Même durée de repas que le moteur de disponibilités : la table reste bloquée au téléphone, en
    // ligne et sur MCP exactement le temps qu'un repas réservé la bloquerait.
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: args.restaurantId },
      select: { exposureSettings: { select: { capacitySpecials: true } } },
    });
    const serviceDurationMinutes = resolveServiceDurationMinutes(
      restaurant?.exposureSettings?.capacitySpecials,
    );
    const endsAt = new Date(now.getTime() + serviceDurationMinutes * 60 * 1000);
    const idempotencyScope = walkInScope(args.restaurantId);
    const payloadHash = walkInHash(args);
    const record = { scope: idempotencyScope, key: args.idempotencyKey };
    let replayed = false;
    let createdStatus: string | undefined;
    let createdState: string | undefined;

    const result = await this.prisma.$transaction(async (tx) => {
      // La clé passe avant la table : au second envoi, c'est notre propre groupe qui l'occupe.
      // ON CONFLICT DO NOTHING attend la fin d'un envoi simultané sans annuler la transaction.
      const { count } = await tx.idempotencyRecord.createMany({
        data: {
          ...record,
          payloadHash,
          status: 'pending',
          expiresAt: new Date(now.getTime() + WALK_IN_KEY_TTL_MS),
        },
        skipDuplicates: true,
      });
      if (count === 0) {
        replayed = true;
        return this.replayWalkIn(tx, { ...args, scope: idempotencyScope, payloadHash });
      }

      await this.tableAllocation.assertTableAvailableForSeating(
        {
          restaurantId: args.restaurantId,
          tableId: args.tableId,
          partySize: args.partySize,
          startsAt: now,
          endsAt,
          seatingNow: true,
        },
        tx,
      );

      try {
        const reservation = await tx.reservation.create({
          data: {
            restaurantId: args.restaurantId,
            tableId: args.tableId,
            partySize: args.partySize,
            customerName: args.customerName ?? WALK_IN_NAME,
            reservedAt: now,
            channel: 'API',
            ...creationProjection('SEATED'),
            startsAt: now,
            endsAt,
            createdByClient: args.restaurantId,
            idempotencyScope,
            idempotencyKey: args.idempotencyKey,
            idempotencyPayloadHash: payloadHash,
            source: 'WALK_IN',
          },
        });
        createdStatus = reservation.status;
        createdState = reservation.state;

        await tx.reservationAuditLog.create({
          data: {
            event: 'reservation_seated',
            reservationId: reservation.id,
            actor: walkInActor(args.restaurantId, args.actorUserId),
            // Une création walk-in n'est pas une transition PENDING → SEATED:
            // aucune réservation n'existait avant l'INSERT.
            fromState: null,
            toState: 'SEATED',
            metadata: { source: 'WALK_IN' },
          },
        });

        await tx.idempotencyRecord.update({
          where: { scope_key: record },
          data: { status: 'completed', reservationId: reservation.id },
        });

        return { id: reservation.id };
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          // Clé déjà purgée, mais sa réservation existe encore. Transaction annulée : ne rien relire.
          throw walkInKeyConflict();
        }
        if (isReservationOverlapViolation(err)) {
          throw new TableAllocationError(
            'TABLE_NOT_AVAILABLE',
            'Table non disponible sur ce créneau',
          );
        }
        throw err;
      }
    });

    // La disponibilité est mise en cache : sans cela, la table resterait proposée jusqu'à 30 s.
    if (!replayed) {
      await CapacityAwareAvailabilityService.invalidateAvailability(args.restaurantId);
    }

    observeReservationMutation({
      source: 'walk_in',
      operation: replayed ? 'create_replay' : 'create',
      status: createdStatus,
      state: createdState,
      idempotency: replayed ? 'reused' : 'keyed',
      audit: replayed ? 'not_applicable' : 'written',
      notification: 'not_applicable',
      capacity: replayed ? 'unchanged' : 'reserved',
      mutated: !replayed,
    });
    return result;
  }

  /**
   * Second envoi d'une même clé. La clé désigne un groupe, pas une table : tant qu'il est installé,
   * aucune autre demande du même groupe n'installe quoi que ce soit, où qu'elle vise.
   */
  private async replayWalkIn(
    tx: Prisma.TransactionClient,
    args: {
      restaurantId: string;
      tableId: string;
      scope: string;
      idempotencyKey: string;
      payloadHash: string;
    },
  ): Promise<{ id: string }> {
    const record = await tx.idempotencyRecord.findUnique({
      where: { scope_key: { scope: args.scope, key: args.idempotencyKey } },
    });
    if (!record) throw walkInKeyConflict();

    const seated = record.reservationId
      ? await tx.reservation.findFirst({
          where: { id: record.reservationId, restaurantId: args.restaurantId, state: 'SEATED' },
          select: { id: true, tableId: true, table: { select: { name: true } } },
        })
      : null;
    if (!seated) {
      throw new TableAllocationError(
        'WALK_IN_NOT_ACTIVE',
        'Ce groupe avait bien été installé, mais son installation a depuis été annulée ou terminée.',
      );
    }
    if (seated.tableId !== args.tableId) {
      throw new TableAllocationError(
        'WALK_IN_MOVED',
        seated.table
          ? `Ce groupe est déjà installé, à la table ${seated.table.name}.`
          : 'Ce groupe est déjà installé, sans table attribuée.',
      );
    }
    if (record.payloadHash !== args.payloadHash) {
      throw new TableAllocationError(
        'IDEMPOTENCY_CONFLICT',
        `Ce groupe est déjà installé${seated.table ? ` à la table ${seated.table.name}` : ''}, avec un autre nombre de personnes ou un autre nom.`,
      );
    }
    return { id: seated.id };
  }

  /**
   * « Vérifier » après une réponse perdue : qu'est devenu l'envoi portant cette clé ? Lecture seule.
   * `not_found` veut dire que rien n'est enregistré à cet instant, pas que rien n'arrivera.
   */
  async findWalkIn(restaurantId: string, idempotencyKey: string): Promise<WalkInLookup> {
    const record = await this.prisma.idempotencyRecord.findUnique({
      where: { scope_key: { scope: walkInScope(restaurantId), key: idempotencyKey } },
    });
    if (!record?.reservationId) return { status: 'not_found' };

    const row = await this.prisma.reservation.findFirst({
      where: { id: record.reservationId, restaurantId },
      select: { id: true, state: true, tableId: true, table: { select: { name: true } } },
    });
    if (row?.state !== 'SEATED') return { status: 'ended' };
    return {
      status: 'seated',
      id: row.id,
      tableId: row.tableId,
      tableName: row.table?.name ?? null,
    };
  }

  /**
   * Annule un « sans réservation » qui vient d'être saisi : c'est une erreur de saisie, pas une
   * annulation. Le journal d'audit est en ajout seul, la ligne reste donc, marquée
   * `WALK_IN_UNDONE` : ni le service ni les statistiques ne la lisent.
   */
  async cancelWalkIn(
    restaurantId: string,
    reservationId: string,
    actor: { userId?: string | null; role?: RestaurantSiteRole },
  ): Promise<void> {
    if (!actor.role || actor.role === 'READ_ONLY') throw walkInNotYours();
    await this.prisma.$transaction(async (tx) => {
      const recent = {
        id: reservationId,
        restaurantId,
        source: 'WALK_IN',
        state: 'SEATED' as const,
        startsAt: { gte: new Date(Date.now() - WALK_IN_CANCEL_WINDOW_MS) },
      };
      const row = await tx.reservation.findFirst({
        where: recent,
        select: {
          tableId: true,
          partySize: true,
          customerName: true,
          idempotencyPayloadHash: true,
        },
      });
      if (!row) throw walkInTooLate();

      if (actor.role === 'STAFF') {
        const own = await tx.reservationAuditLog.findFirst({
          where: {
            reservationId,
            event: 'reservation_seated',
            actor: walkInActor(restaurantId, actor.userId),
          },
          select: { id: true },
        });
        if (!actor.userId || !own) throw walkInNotYours();
      }
      // Déplacé ou modifié depuis l'installation : « Annuler » ne vaut plus pour ce qu'il est devenu.
      const { idempotencyPayloadHash, ...seatedAs } = row;
      if (
        !row.tableId ||
        walkInHash({ ...seatedAs, restaurantId, tableId: row.tableId }) !== idempotencyPayloadHash
      ) {
        throw new TableAllocationError(
          'WALK_IN_CHANGED',
          'Ce groupe a changé de table ou a été modifié depuis : libérez sa table depuis le plan.',
        );
      }

      // Les valeurs lues font partie de la condition : un déplacement simultané fait échouer l'écriture.
      const { count } = await tx.reservation.updateMany({
        where: { ...recent, ...seatedAs, restaurantId },
        data: { state: 'CANCELLED', status: 'CANCELLED', source: VOIDED_WALK_IN_SOURCE },
      });
      if (count === 0) throw walkInTooLate();
      await tx.reservationAuditLog.create({
        data: {
          event: 'walk_in_undone',
          reservationId,
          actor: walkInActor(restaurantId, actor.userId),
          fromState: 'SEATED',
          toState: 'CANCELLED',
          metadata: { source: 'WALK_IN' },
        },
      });
    });
    await CapacityAwareAvailabilityService.invalidateAvailability(restaurantId);
  }

  async createWall(
    restaurantId: string,
    input: CreateWallInput,
    floorPlanId?: string,
  ): Promise<Wall> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);

    const data = {
      floorPlanId: resolvedFloorPlanId,
      x1: input.x1,
      y1: input.y1,
      x2: input.x2,
      y2: input.y2,
      type: input.type ?? 'wall',
      name: input.name ?? null,
    };

    if (!input.id) return this.prisma.wall.create({ data });

    const wall = await this.prisma.wall.upsert({
      where: { id: input.id },
      create: { id: input.id, ...data },
      update: {},
    });
    if (wall.floorPlanId !== resolvedFloorPlanId) {
      throw new FloorPlanNotFoundError('Mur introuvable');
    }
    return wall;
  }

  async updateWall(
    restaurantId: string,
    wallId: string,
    input: UpdateWallInput,
    floorPlanId?: string,
  ): Promise<Wall> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const wall = await this.prisma.wall.findFirst({
      where: { id: wallId, floorPlanId: resolvedFloorPlanId },
    });
    if (!wall) {
      throw new FloorPlanNotFoundError('Mur introuvable');
    }

    return this.prisma.wall.update({
      where: { id: wallId },
      data: {
        ...(input.x1 !== undefined && { x1: input.x1 }),
        ...(input.y1 !== undefined && { y1: input.y1 }),
        ...(input.x2 !== undefined && { x2: input.x2 }),
        ...(input.y2 !== undefined && { y2: input.y2 }),
        ...(input.type !== undefined && { type: input.type }),
        ...(input.name !== undefined && { name: input.name ?? null }),
      },
    });
  }

  async deleteWall(restaurantId: string, wallId: string, floorPlanId?: string): Promise<void> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const wall = await this.prisma.wall.findFirst({
      where: { id: wallId, floorPlanId: resolvedFloorPlanId },
    });
    if (!wall) {
      throw new FloorPlanNotFoundError('Mur introuvable');
    }

    await this.prisma.wall.delete({ where: { id: wallId } });
  }

  async createZone(
    restaurantId: string,
    input: CreateZoneInput,
    floorPlanId?: string,
  ): Promise<FloorPlanZone> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    this.validateZone(input);
    await this.assertSectionBelongsToFloorPlan(input.sectionId, resolvedFloorPlanId);

    const data = {
      floorPlanId: resolvedFloorPlanId,
      sectionId: input.sectionId ?? null,
      name: input.name.trim(),
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      rotation: input.rotation ?? 0,
    };

    if (!input.id) return this.prisma.floorPlanZone.create({ data });

    const zone = await this.prisma.floorPlanZone.upsert({
      where: { id: input.id },
      create: { id: input.id, ...data },
      update: {},
    });
    if (zone.floorPlanId !== resolvedFloorPlanId) {
      throw new FloorPlanNotFoundError('Zone introuvable');
    }
    return zone;
  }

  async updateZone(
    restaurantId: string,
    zoneId: string,
    input: UpdateZoneInput,
    floorPlanId?: string,
  ): Promise<FloorPlanZone> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const zone = await this.prisma.floorPlanZone.findFirst({
      where: { id: zoneId, floorPlanId: resolvedFloorPlanId },
    });
    if (!zone) throw new FloorPlanNotFoundError('Zone introuvable');

    const nextZone = { ...zone, ...input };
    this.validateZone(nextZone);
    await this.assertSectionBelongsToFloorPlan(input.sectionId, resolvedFloorPlanId);

    return this.prisma.floorPlanZone.update({
      where: { id: zoneId },
      data: {
        ...(input.sectionId !== undefined && { sectionId: input.sectionId ?? null }),
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.x !== undefined && { x: input.x }),
        ...(input.y !== undefined && { y: input.y }),
        ...(input.width !== undefined && { width: input.width }),
        ...(input.height !== undefined && { height: input.height }),
        ...(input.rotation !== undefined && { rotation: input.rotation }),
      },
    });
  }

  async deleteZone(restaurantId: string, zoneId: string, floorPlanId?: string): Promise<void> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const zone = await this.prisma.floorPlanZone.findFirst({
      where: { id: zoneId, floorPlanId: resolvedFloorPlanId },
      select: { id: true },
    });
    if (!zone) throw new FloorPlanNotFoundError('Zone introuvable');
    await this.prisma.floorPlanZone.delete({ where: { id: zoneId } });
  }

  async createTableCombination(
    restaurantId: string,
    input: CreateTableCombinationInput,
    floorPlanId?: string,
  ): Promise<{ id: string; floorPlanId: string; name: string | null; tableIds: string[] }> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const tableIds = [...new Set(input.tableIds)];
    if (tableIds.length < 2) {
      throw new FloorPlanValidationError('Sélectionnez au moins deux tables combinables');
    }

    const tables = await this.prisma.table.findMany({
      where: { id: { in: tableIds }, floorPlanId: resolvedFloorPlanId, isActive: true },
      select: { id: true },
    });
    if (tables.length !== tableIds.length) {
      throw new FloorPlanNotFoundError('Une table sélectionnée est introuvable');
    }

    const existing = await this.prisma.tableCombination.findMany({
      where: { floorPlanId: resolvedFloorPlanId },
      include: { members: { select: { tableId: true } } },
    });
    const normalized = [...tableIds].sort().join(':');
    const duplicate = existing.find(
      (combination) =>
        combination.members
          .map((member) => member.tableId)
          .sort()
          .join(':') === normalized,
    );
    if (duplicate) {
      return {
        id: duplicate.id,
        floorPlanId: duplicate.floorPlanId,
        name: duplicate.name,
        tableIds,
      };
    }

    const created = await this.prisma.tableCombination.create({
      data: {
        floorPlanId: resolvedFloorPlanId,
        name: input.name?.trim() || null,
        members: { create: tableIds.map((tableId) => ({ tableId })) },
      },
      include: { members: { select: { tableId: true } } },
    });

    return {
      id: created.id,
      floorPlanId: created.floorPlanId,
      name: created.name,
      tableIds: created.members.map((member) => member.tableId),
    };
  }

  async deleteTableCombination(
    restaurantId: string,
    combinationId: string,
    floorPlanId?: string,
  ): Promise<void> {
    const resolvedFloorPlanId = await this.resolveFloorPlanId(restaurantId, floorPlanId);
    const combination = await this.prisma.tableCombination.findFirst({
      where: { id: combinationId, floorPlanId: resolvedFloorPlanId },
      select: { id: true },
    });
    if (!combination) throw new FloorPlanNotFoundError('Combinaison introuvable');
    await this.prisma.tableCombination.delete({ where: { id: combinationId } });
  }

  private validateZone(input: Partial<CreateZoneInput>): void {
    if (!input.name?.trim() || input.name.trim().length > 120) {
      throw new FloorPlanValidationError(
        'Le nom de la zone doit contenir entre 1 et 120 caractères',
      );
    }
    for (const [label, value] of [
      ['x', input.x],
      ['y', input.y],
      ['largeur', input.width],
      ['hauteur', input.height],
    ] as const) {
      if (!Number.isInteger(value)) {
        throw new FloorPlanValidationError(`La ${label} de la zone doit être un entier`);
      }
    }
    if ((input.width ?? 0) <= 0 || (input.height ?? 0) <= 0) {
      throw new FloorPlanValidationError('Les dimensions de la zone doivent être positives');
    }
    if (input.rotation !== undefined && !Number.isInteger(input.rotation)) {
      throw new FloorPlanValidationError('La rotation de la zone doit être un entier');
    }
  }

  private async assertSectionBelongsToFloorPlan(
    sectionId: string | null | undefined,
    floorPlanId: string,
  ): Promise<void> {
    if (!sectionId) return;
    const section = await this.prisma.section.findFirst({
      where: { id: sectionId, floorPlanId },
      select: { id: true },
    });
    if (!section) throw new FloorPlanNotFoundError('Section introuvable');
  }

  private validateTable(input: Partial<CreateTableInput>): void {
    if (input.capacity !== undefined) {
      const minCapacity = input.minCapacity ?? DEFAULT_TABLE_MIN_CAPACITY;
      if (input.capacity < minCapacity) {
        throw new FloorPlanValidationError(
          'La capacité doit être supérieure ou égale à la capacité minimale',
        );
      }
      if (input.capacity < DEFAULT_TABLE_MIN_CAPACITY) {
        throw new FloorPlanValidationError("La capacité doit être d'au moins 1");
      }
    }
    if (input.minCapacity !== undefined && input.minCapacity < 1) {
      throw new FloorPlanValidationError("La capacité minimale doit être d'au moins 1");
    }
  }
}
