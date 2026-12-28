import { addDaysToDateKey } from '../../../shared/timezone/restaurant-day';
import { resolveOperatingDay } from '../../service-context/service-resolution';

export const PARIS = 'Europe/Paris';
export const RESTAURANT_ID = 'org_book1';

type HoursMap = Record<string, unknown>;

export const FRIDAY_ONLY_HOURS: HoursMap = {
  fri: { open: '19:00', close: '23:00' },
};

export const TWO_SERVICES_HOURS: HoursMap = {
  fri: {
    open: '12:00',
    close: '23:00',
    services: [
      { open: '12:00', close: '14:30' },
      { open: '19:00', close: '23:00' },
    ],
  },
};

export const LATE_NIGHT_HOURS: HoursMap = {
  fri: { open: '18:00', close: '02:00' },
};

export function restaurantFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: RESTAURANT_ID,
    name: 'Restaurant Test',
    siteStatus: 'ACTIVE',
    timezone: PARIS,
    openingHours: FRIDAY_ONLY_HOURS,
    closures: [],
    ...overrides,
  };
}

export function serviceFor(
  date: string,
  restaurant: { timezone: string; openingHours: unknown; closures: unknown },
  index = 0,
) {
  const day = resolveOperatingDay({
    date,
    timeZone: restaurant.timezone,
    openingHours: restaurant.openingHours,
    closures: restaurant.closures,
    now: new Date('2026-12-01T00:00:00.000Z'),
  });
  const service = day.services[index];
  if (!service) throw new Error(`No service ${index} on ${date}`);
  return service;
}

export function fridayBefore(targetFriday: string, weeksAgo: number): string {
  return addDaysToDateKey(targetFriday, -7 * weeksAgo);
}

type SnapshotRecord = {
  id: string;
  restaurantId: string;
  operatingDate: string;
  serviceId: string;
  deadline: string;
  definitionVersion: number;
  comparisonFingerprint: string;
  comparisonParams: Record<string, unknown>;
  plannedAt: Date;
  measuredAt: Date;
  delaySeconds: number;
  confirmedReservations: number;
  confirmedCovers: number;
  pendingReservations: number;
  pendingCovers: number;
  createdAt: Date;
};

function matches(value: unknown, condition: unknown): boolean {
  if (condition === undefined) return true;
  if (condition === null) return value === null;
  if (condition instanceof Date)
    return value instanceof Date && value.getTime() === condition.getTime();
  if (typeof condition === 'object') {
    const cond = condition as Record<string, unknown>;
    if ('not' in cond) return value !== cond.not;
    if ('in' in cond) {
      const list = cond.in as unknown[];
      return list.includes(value);
    }
    if ('gte' in cond || 'lt' in cond || 'lte' in cond || 'gt' in cond) {
      if (value instanceof Date) {
        const ms = value.getTime();
        if (cond.gte instanceof Date && ms < cond.gte.getTime()) return false;
        if (cond.gt instanceof Date && ms <= cond.gt.getTime()) return false;
        if (cond.lt instanceof Date && ms >= cond.lt.getTime()) return false;
        if (cond.lte instanceof Date && ms > cond.lte.getTime()) return false;
        return true;
      }
      if (typeof value === 'string') {
        if (typeof cond.gte === 'string' && value < cond.gte) return false;
        if (typeof cond.gt === 'string' && value <= cond.gt) return false;
        if (typeof cond.lt === 'string' && value >= cond.lt) return false;
        if (typeof cond.lte === 'string' && value > cond.lte) return false;
        return true;
      }
      return false;
    }
    if ('equals' in cond) return value === cond.equals;
    return false;
  }
  return value === condition;
}

function matchesWhere(row: Record<string, unknown>, where: Record<string, unknown> | undefined) {
  if (!where) return true;
  return Object.entries(where).every(([key, condition]) => matches(row[key], condition));
}

export class FakeServiceBookPrisma {
  restaurants: Record<string, unknown>[];
  reservations: Array<Record<string, unknown>>;
  snapshots: SnapshotRecord[] = [];
  reservationReadCount = 0;
  lastTransactionOptions: unknown = null;
  private sequence = 0;
  failReservationReads = 0;
  private reservationReadHooks: Array<() => void> = [];

  constructor(
    args: {
      restaurants?: Record<string, unknown>[];
      reservations?: Array<Record<string, unknown>>;
      snapshots?: SnapshotRecord[];
    } = {},
  ) {
    this.restaurants = args.restaurants ?? [restaurantFixture()];
    this.reservations = args.reservations ?? [];
    if (args.snapshots) this.snapshots = args.snapshots.map((row) => ({ ...row }));
  }

  restaurant = {
    findMany: async (
      args: {
        where?: Record<string, unknown>;
        select?: Record<string, unknown>;
      } = {},
    ) => {
      const { serviceBookSnapshots, ...where } = args.where ?? {};
      return this.restaurants
        .filter((row) => matchesWhere(row, where))
        .filter(
          (row) =>
            !serviceBookSnapshots || this.snapshots.some((snap) => snap.restaurantId === row.id),
        )
        .map((row) => ({
          id: row.id,
          timezone: row.timezone,
          openingHours: row.openingHours,
          closures: row.closures,
        }));
    },
    findUnique: async (args: { where?: { id?: string } }) =>
      this.restaurants.find((row) => row.id === args.where?.id) ?? null,
  };

  reservation = {
    findMany: async (args: {
      where?: {
        restaurantId?: string;
        isTest?: boolean;
        reservedAt?: { gte?: Date; lt?: Date };
        state?: { in?: string[] };
      };
    }) => {
      this.reservationReadCount += 1;
      if (this.failReservationReads > 0) {
        this.failReservationReads -= 1;
        throw new Error('simulated database failure');
      }
      const hook = this.reservationReadHooks.shift();
      if (hook) hook();
      const where = args.where ?? {};
      return this.reservations.filter((row) => {
        if (where.restaurantId !== undefined && row.restaurantId !== where.restaurantId)
          return false;
        if (where.isTest !== undefined && row.isTest !== where.isTest) return false;
        if (where.state?.in && !where.state.in.includes(String(row.state))) return false;
        const reservedAt = row.reservedAt as Date;
        if (where.reservedAt?.gte && reservedAt.getTime() < where.reservedAt.gte.getTime()) {
          return false;
        }
        if (where.reservedAt?.lt && reservedAt.getTime() >= where.reservedAt.lt.getTime()) {
          return false;
        }
        return true;
      });
    },
  };

  serviceBookSnapshot = {
    findUnique: async (args: {
      where?: {
        restaurantId_serviceId_deadline?: {
          restaurantId: string;
          serviceId: string;
          deadline: string;
        };
      };
      select?: Record<string, unknown>;
    }) => {
      const key = args.where?.restaurantId_serviceId_deadline;
      if (!key) return null;
      return (
        this.snapshots.find(
          (row) =>
            row.restaurantId === key.restaurantId &&
            row.serviceId === key.serviceId &&
            row.deadline === key.deadline,
        ) ?? null
      );
    },
    findFirst: async (args: {
      where?: Record<string, unknown>;
      select?: Record<string, unknown>;
    }) => {
      return this.snapshots.find((row) => matchesWhere(row, args.where)) ?? null;
    },
    findMany: async (args: {
      where?: Record<string, unknown>;
      orderBy?: { operatingDate?: 'asc' | 'desc' };
      take?: number;
      select?: Record<string, unknown>;
    }) => {
      let rows = this.snapshots.filter((row) => matchesWhere(row, args.where));
      if (args.orderBy?.operatingDate) {
        const direction = args.orderBy.operatingDate === 'desc' ? -1 : 1;
        rows = [...rows].sort((a, b) => direction * a.operatingDate.localeCompare(b.operatingDate));
      }
      if (args.take !== undefined) rows = rows.slice(0, args.take);
      return rows;
    },
    count: async (args: { where?: Record<string, unknown> }) =>
      this.snapshots.filter((row) => matchesWhere(row, args.where)).length,
    deleteMany: async (args: { where?: Record<string, unknown> }) => {
      const before = this.snapshots.length;
      this.snapshots = this.snapshots.filter((row) => !matchesWhere(row, args.where));
      return { count: before - this.snapshots.length };
    },
    create: async (args: { data: Record<string, unknown>; select?: Record<string, unknown> }) => {
      const data = args.data;
      const key = {
        restaurantId: String(data.restaurantId),
        serviceId: String(data.serviceId),
        deadline: String(data.deadline),
      };
      const exists = this.snapshots.some(
        (row) =>
          row.restaurantId === key.restaurantId &&
          row.serviceId === key.serviceId &&
          row.deadline === key.deadline,
      );
      if (exists) {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      }
      this.sequence += 1;
      const created: SnapshotRecord = {
        id: `snap-${this.sequence}`,
        restaurantId: key.restaurantId,
        operatingDate: String(data.operatingDate),
        serviceId: key.serviceId,
        deadline: key.deadline,
        definitionVersion: Number(data.definitionVersion),
        comparisonFingerprint: String(data.comparisonFingerprint),
        comparisonParams: data.comparisonParams as Record<string, unknown>,
        plannedAt: data.plannedAt as Date,
        measuredAt: data.measuredAt as Date,
        delaySeconds: Number(data.delaySeconds),
        confirmedReservations: Number(data.confirmedReservations),
        confirmedCovers: Number(data.confirmedCovers),
        pendingReservations: Number(data.pendingReservations),
        pendingCovers: Number(data.pendingCovers),
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      this.snapshots.push(created);
      return created;
    },
  };

  $transaction = async <T>(
    callback: (tx: FakeServiceBookPrisma) => Promise<T>,
    options?: unknown,
  ): Promise<T> => {
    this.lastTransactionOptions = options;
    return callback(this);
  };

  onNextReservationRead(hook: () => void) {
    this.reservationReadHooks.push(hook);
  }
}

export function reservationFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res-default',
    restaurantId: RESTAURANT_ID,
    reservedAt: new Date('2026-12-25T18:00:00.000Z'), // 19:00 Paris
    partySize: 2,
    state: 'CONFIRMED',
    source: null,
    isTest: false,
    ...overrides,
  };
}

export function snapshotFixture(
  overrides: Partial<SnapshotRecord> & {
    restaurantId: string;
    operatingDate: string;
    serviceId: string;
    deadline: string;
  },
): SnapshotRecord {
  const measuredAt = new Date(`${overrides.operatingDate}T10:00:00.000Z`);
  return {
    id: `seed-${overrides.operatingDate}-${overrides.deadline}`,
    restaurantId: overrides.restaurantId,
    operatingDate: overrides.operatingDate,
    serviceId: overrides.serviceId,
    deadline: overrides.deadline,
    definitionVersion: overrides.definitionVersion ?? 1,
    comparisonFingerprint: overrides.comparisonFingerprint ?? 'fp-friday-dinner',
    comparisonParams: overrides.comparisonParams ?? {
      weekday: 5,
      openingTime: '19:00',
      closingTime: '23:00',
      crossesMidnight: false,
      durationMinutes: 240,
      timezone: PARIS,
    },
    plannedAt: overrides.plannedAt ?? measuredAt,
    measuredAt: overrides.measuredAt ?? measuredAt,
    delaySeconds: overrides.delaySeconds ?? 0,
    confirmedReservations: overrides.confirmedReservations ?? 1,
    confirmedCovers: overrides.confirmedCovers ?? 2,
    pendingReservations: overrides.pendingReservations ?? 0,
    pendingCovers: overrides.pendingCovers ?? 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}
