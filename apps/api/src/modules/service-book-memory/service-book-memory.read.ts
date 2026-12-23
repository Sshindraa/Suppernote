import type { PrismaClient } from '@prisma/client';
import {
  addDaysToDateKey,
  isDateKey,
  normalizeRestaurantTimeZone,
} from '../../shared/timezone/restaurant-day';
import { parseServiceId, resolveOperatingDay } from '../service-context/service-resolution';
import {
  SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES,
  SERVICE_BOOK_COMPARISON_WINDOW_WEEKS,
  SERVICE_BOOK_DEADLINES,
  SERVICE_BOOK_DEFINITION_VERSION,
  SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON,
  SERVICE_BOOK_MIN_COMPARABLES_FOR_DESCRIPTIVE,
  type ServiceBookDeadline,
} from './service-book-memory.constants';
import {
  plannedAtForDeadline,
  type ServiceComparisonParams,
} from './service-book-memory.deadlines';

export type ServiceBookComparisonStatus =
  | 'MESURE_MANQUANTE'
  | 'HISTORIQUE_INSUFFISANT'
  | 'CONSTAT_DESCRIPTIF'
  | 'COMPARAISON_COMPLETE';

export type ServiceBookMissingReason =
  | 'RESTAURANT_INTROUVABLE'
  | 'HORAIRES_INDISPONIBLES'
  | 'SERVICE_FERME'
  | 'SERVICE_DEPLACE'
  | 'MESURE_PAS_ENCORE_DUE'
  | 'COLLECTE_ABSENTE';

export type ServiceBookSnapshotSummary = {
  serviceId: string;
  operatingDate: string;
  deadline: ServiceBookDeadline;
  definitionVersion: number;
  comparisonFingerprint: string;
  comparisonParams: ServiceComparisonParams;
  plannedAt: string;
  measuredAt: string;
  delaySeconds: number;
  confirmedReservations: number;
  confirmedCovers: number;
  pendingReservations: number;
  pendingCovers: number;
};

export type ServiceBookComparable = {
  operatingDate: string;
  serviceId: string;
  measuredAt: string;
  confirmedReservations: number;
  confirmedCovers: number;
  pendingReservations: number;
  pendingCovers: number;
};

export type ServiceBookProgressionDelta = {
  operatingDate: string;
  serviceId: string;
  fromConfirmedCovers: number;
  toConfirmedCovers: number;
  deltaConfirmedCovers: number;
};

export type ServiceBookProgressionPair = {
  fromDeadline: ServiceBookDeadline;
  toDeadline: ServiceBookDeadline;
  sampleSize: number;
  medianDeltaConfirmedCovers: number;
  deltas: ServiceBookProgressionDelta[];
};

export type ServiceBookComparison = {
  restaurantId: string;
  operatingDate: string;
  serviceId: string;
  deadline: ServiceBookDeadline;
  status: ServiceBookComparisonStatus;
  missingReason: ServiceBookMissingReason | null;
  target: ServiceBookSnapshotSummary | null;
  reference: {
    plannedAt: string | null;
    measuredAt: string | null;
    delaySeconds: number | null;
  };
  comparables: {
    count: number;
    windowWeeks: number;
    maxOccurrences: number;
    values: ServiceBookComparable[];
    medianConfirmedCovers: number | null;
    medianPendingCovers: number | null;
    gapConfirmedCovers: number | null;
    minConfirmedCovers: number | null;
    maxConfirmedCovers: number | null;
  };
  progression: ServiceBookProgressionPair[];
  configurationChangedOnTargetService: boolean;
};

export class ServiceBookMemoryInputError extends Error {
  constructor(readonly code: 'INVALID_DATE' | 'INVALID_SERVICE_ID' | 'INVALID_DEADLINE') {
    super(code);
    this.name = 'ServiceBookMemoryInputError';
  }
}

export function computeServiceBookMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function emptyComparison(args: {
  restaurantId: string;
  operatingDate: string;
  serviceId: string;
  deadline: ServiceBookDeadline;
  missingReason: ServiceBookMissingReason;
}): ServiceBookComparison {
  return {
    restaurantId: args.restaurantId,
    operatingDate: args.operatingDate,
    serviceId: args.serviceId,
    deadline: args.deadline,
    status: 'MESURE_MANQUANTE',
    missingReason: args.missingReason,
    target: null,
    reference: { plannedAt: null, measuredAt: null, delaySeconds: null },
    comparables: {
      count: 0,
      windowWeeks: SERVICE_BOOK_COMPARISON_WINDOW_WEEKS,
      maxOccurrences: SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES,
      values: [],
      medianConfirmedCovers: null,
      medianPendingCovers: null,
      gapConfirmedCovers: null,
      minConfirmedCovers: null,
      maxConfirmedCovers: null,
    },
    progression: [],
    configurationChangedOnTargetService: false,
  };
}

/**
 * Lecture interne, sans route publique, directement réutilisable par Pilotage V2.
 *
 * Ne compare jamais un carnet en direct avec un historique : la cible est toujours une
 * observation déjà capturée à la même échéance. En l'absence de relevé cible, la réponse est
 * `MESURE_MANQUANTE` avec un motif, jamais un zéro. Aucune recommandation n'est produite.
 */
export class ServiceBookMemoryReadService {
  constructor(private readonly prisma: PrismaClient) {}

  async compare(args: {
    restaurantId: string;
    operatingDate: string;
    serviceId: string;
    deadline: ServiceBookDeadline;
    now?: Date;
  }): Promise<ServiceBookComparison> {
    if (!isDateKey(args.operatingDate)) throw new ServiceBookMemoryInputError('INVALID_DATE');
    if (!SERVICE_BOOK_DEADLINES.includes(args.deadline)) {
      throw new ServiceBookMemoryInputError('INVALID_DEADLINE');
    }
    const parsedServiceId = parseServiceId(args.serviceId);
    if (!parsedServiceId || parsedServiceId.date !== args.operatingDate) {
      throw new ServiceBookMemoryInputError('INVALID_SERVICE_ID');
    }

    const target = await this.prisma.serviceBookSnapshot.findUnique({
      where: {
        restaurantId_serviceId_deadline: {
          restaurantId: args.restaurantId,
          serviceId: args.serviceId,
          deadline: args.deadline,
        },
      },
    });

    if (!target) {
      return this.missingComparison(args);
    }
    const minOperatingDate = addDaysToDateKey(
      args.operatingDate,
      -(SERVICE_BOOK_COMPARISON_WINDOW_WEEKS * 7),
    );
    const comparableRows = await this.prisma.serviceBookSnapshot.findMany({
      where: {
        restaurantId: args.restaurantId,
        comparisonFingerprint: target.comparisonFingerprint,
        deadline: target.deadline,
        definitionVersion: target.definitionVersion,
        operatingDate: { gte: minOperatingDate, lt: args.operatingDate },
      },
      orderBy: { operatingDate: 'desc' },
      take: SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES,
      select: {
        operatingDate: true,
        serviceId: true,
        measuredAt: true,
        confirmedReservations: true,
        confirmedCovers: true,
        pendingReservations: true,
        pendingCovers: true,
      },
    });

    const values: ServiceBookComparable[] = comparableRows.map((row) => ({
      operatingDate: row.operatingDate,
      serviceId: row.serviceId,
      measuredAt: row.measuredAt.toISOString(),
      confirmedReservations: row.confirmedReservations,
      confirmedCovers: row.confirmedCovers,
      pendingReservations: row.pendingReservations,
      pendingCovers: row.pendingCovers,
    }));
    const confirmedCoversValues = values.map((value) => value.confirmedCovers);
    const medianConfirmedCovers = computeServiceBookMedian(confirmedCoversValues);
    const medianPendingCovers = computeServiceBookMedian(
      values.map((value) => value.pendingCovers),
    );
    const count = values.length;
    const status: ServiceBookComparisonStatus =
      count < SERVICE_BOOK_MIN_COMPARABLES_FOR_DESCRIPTIVE
        ? 'HISTORIQUE_INSUFFISANT'
        : count < SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON
          ? 'CONSTAT_DESCRIPTIF'
          : 'COMPARAISON_COMPLETE';

    const previousDeadlineWithOtherConfiguration = await this.prisma.serviceBookSnapshot.findFirst({
      where: {
        restaurantId: args.restaurantId,
        serviceId: args.serviceId,
        comparisonFingerprint: { not: target.comparisonFingerprint },
      },
      select: { id: true },
    });

    const progression =
      status === 'COMPARAISON_COMPLETE'
        ? await this.computeProgression({
            restaurantId: args.restaurantId,
            targetOperatingDate: args.operatingDate,
            target,
            comparables: values,
            minOperatingDate,
          })
        : [];

    return {
      restaurantId: args.restaurantId,
      operatingDate: args.operatingDate,
      serviceId: args.serviceId,
      deadline: args.deadline,
      status,
      missingReason: null,
      target: {
        serviceId: target.serviceId,
        operatingDate: target.operatingDate,
        deadline: target.deadline,
        definitionVersion: target.definitionVersion,
        comparisonFingerprint: target.comparisonFingerprint,
        comparisonParams: target.comparisonParams as ServiceComparisonParams,
        plannedAt: target.plannedAt.toISOString(),
        measuredAt: target.measuredAt.toISOString(),
        delaySeconds: target.delaySeconds,
        confirmedReservations: target.confirmedReservations,
        confirmedCovers: target.confirmedCovers,
        pendingReservations: target.pendingReservations,
        pendingCovers: target.pendingCovers,
      },
      reference: {
        plannedAt: target.plannedAt.toISOString(),
        measuredAt: target.measuredAt.toISOString(),
        delaySeconds: target.delaySeconds,
      },
      comparables: {
        count,
        windowWeeks: SERVICE_BOOK_COMPARISON_WINDOW_WEEKS,
        maxOccurrences: SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES,
        values,
        medianConfirmedCovers,
        medianPendingCovers,
        gapConfirmedCovers:
          medianConfirmedCovers === null ? null : target.confirmedCovers - medianConfirmedCovers,
        minConfirmedCovers:
          confirmedCoversValues.length > 0 ? Math.min(...confirmedCoversValues) : null,
        maxConfirmedCovers:
          confirmedCoversValues.length > 0 ? Math.max(...confirmedCoversValues) : null,
      },
      progression,
      configurationChangedOnTargetService: Boolean(previousDeadlineWithOtherConfiguration),
    };
  }

  private async missingComparison(args: {
    restaurantId: string;
    operatingDate: string;
    serviceId: string;
    deadline: ServiceBookDeadline;
    now?: Date;
  }): Promise<ServiceBookComparison> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: args.restaurantId },
      select: { timezone: true, openingHours: true, closures: true },
    });
    if (!restaurant) {
      return emptyComparison({ ...args, missingReason: 'RESTAURANT_INTROUVABLE' });
    }

    const timeZone = normalizeRestaurantTimeZone(restaurant.timezone);
    const now = args.now ?? new Date();
    const day = resolveOperatingDay({
      date: args.operatingDate,
      timeZone,
      openingHours: restaurant.openingHours,
      closures: restaurant.closures,
      now,
    });
    if (day.hoursStatus === 'MISSING' || day.hoursStatus === 'INVALID') {
      return emptyComparison({ ...args, missingReason: 'HORAIRES_INDISPONIBLES' });
    }
    if (day.closedByClosure || day.closed) {
      return emptyComparison({ ...args, missingReason: 'SERVICE_FERME' });
    }

    const currentService = day.services.find((service) => service.id === args.serviceId);
    if (!currentService) {
      return emptyComparison({ ...args, missingReason: 'SERVICE_DEPLACE' });
    }

    const referencePlannedAt = plannedAtForDeadline({
      service: currentService,
      deadline: args.deadline,
      timeZone,
    });
    if (now.getTime() < referencePlannedAt.getTime()) {
      return emptyComparison({ ...args, missingReason: 'MESURE_PAS_ENCORE_DUE' });
    }
    return emptyComparison({ ...args, missingReason: 'COLLECTE_ABSENTE' });
  }

  private async computeProgression(args: {
    restaurantId: string;
    targetOperatingDate: string;
    target: {
      comparisonFingerprint: string;
      definitionVersion: number;
    };
    comparables: ServiceBookComparable[];
    minOperatingDate: string;
  }): Promise<ServiceBookProgressionPair[]> {
    const rows = await this.prisma.serviceBookSnapshot.findMany({
      where: {
        restaurantId: args.restaurantId,
        comparisonFingerprint: args.target.comparisonFingerprint,
        definitionVersion: args.target.definitionVersion,
        operatingDate: {
          gte: args.minOperatingDate,
          lt: args.targetOperatingDate,
        },
        deadline: { in: [...SERVICE_BOOK_DEADLINES] },
      },
      select: {
        operatingDate: true,
        serviceId: true,
        deadline: true,
        confirmedCovers: true,
      },
    });
    // La borne supérieure est ajustée ensuite sur chaque comparable : on relit large mais borné.
    const rowsForComparables = rows.filter((row) =>
      args.comparables.some(
        (comparable) =>
          comparable.operatingDate === row.operatingDate && comparable.serviceId === row.serviceId,
      ),
    );
    const byOccurrence = new Map<
      string,
      Partial<Record<ServiceBookDeadline, { confirmedCovers: number }>>
    >();
    for (const row of rowsForComparables) {
      const key = `${row.operatingDate}|${row.serviceId}`;
      const entry = byOccurrence.get(key) ?? {};
      entry[row.deadline] = { confirmedCovers: row.confirmedCovers };
      byOccurrence.set(key, entry);
    }

    const pairs: Array<[ServiceBookDeadline, ServiceBookDeadline]> = [
      ['J_MINUS_2', 'J_MINUS_1'],
      ['J_MINUS_1', 'H_MINUS_2'],
    ];
    const progression: ServiceBookProgressionPair[] = [];
    for (const [fromDeadline, toDeadline] of pairs) {
      const deltas: ServiceBookProgressionDelta[] = [];
      for (const comparable of args.comparables) {
        const entry = byOccurrence.get(`${comparable.operatingDate}|${comparable.serviceId}`);
        const from = entry?.[fromDeadline];
        const to = entry?.[toDeadline];
        if (!from || !to) continue; // paire incomplète : jamais interpolée ni complétée par zéro
        deltas.push({
          operatingDate: comparable.operatingDate,
          serviceId: comparable.serviceId,
          fromConfirmedCovers: from.confirmedCovers,
          toConfirmedCovers: to.confirmedCovers,
          deltaConfirmedCovers: to.confirmedCovers - from.confirmedCovers,
        });
      }
      if (deltas.length === 0) continue;
      const median = computeServiceBookMedian(deltas.map((delta) => delta.deltaConfirmedCovers));
      if (median === null) continue;
      progression.push({
        fromDeadline,
        toDeadline,
        sampleSize: deltas.length,
        medianDeltaConfirmedCovers: median,
        deltas,
      });
    }
    return progression;
  }
}

export async function getServiceBookComparison(args: {
  prisma: PrismaClient;
  restaurantId: string;
  operatingDate: string;
  serviceId: string;
  deadline: ServiceBookDeadline;
}): Promise<ServiceBookComparison> {
  const service = new ServiceBookMemoryReadService(args.prisma);
  return service.compare(args);
}

export { SERVICE_BOOK_DEFINITION_VERSION };
