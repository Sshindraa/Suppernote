import { Prisma, type PrismaClient } from '@prisma/client';
import { logger as defaultLogger } from '../../shared/logger/pino';
import {
  recordServiceBookSnapshotCollection,
  type ServiceBookSnapshotCollectionMetricOutcome,
} from '../../shared/observability/metrics';
import {
  addDaysToDateKey,
  dayKeyInRestaurantTimeZone,
  normalizeRestaurantTimeZone,
} from '../../shared/timezone/restaurant-day';
import { resolveOperatingDay, type ResolvedService } from '../service-context/service-resolution';
import {
  computeServiceIndicators,
  isWalkInReservation,
} from '../service-context/service-indicators';
import {
  SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS,
  SERVICE_BOOK_COUNTED_CONFIRMED_STATES,
  SERVICE_BOOK_DEFINITION_VERSION,
  SERVICE_BOOK_MISSED_DETECTION_SECONDS,
  SERVICE_BOOK_PENDING_STATE,
  type ServiceBookDeadline,
} from './service-book-memory.constants';
import {
  buildServiceComparisonFingerprint,
  buildServiceComparisonParams,
  deadlineCandidatesForService,
  type ServiceComparisonParams,
} from './service-book-memory.deadlines';

export type ServiceBookRestaurantConfig = {
  id: string;
  timezone: string;
  openingHours: unknown;
  closures: unknown;
};

export type ServiceBookCaptureOptions = {
  clock?: () => Date;
  recordCollection?: (outcome: ServiceBookSnapshotCollectionMetricOutcome) => void;
  onWarning?: (event: string, details: Record<string, unknown>) => void;
};

export type CaptureObservationResult =
  | {
      outcome: 'captured';
      snapshotId: string;
      late: boolean;
      delaySeconds: number;
      measuredAt: string;
      plannedAt: string;
      configurationChangedOnService: boolean;
    }
  | { outcome: 'duplicate'; serviceId: string; deadline: ServiceBookDeadline }
  | { outcome: 'missed'; reason: 'TOLERANCE_EXCEEDED'; plannedAt: string; attemptedAt: string }
  | { outcome: 'not_due'; plannedAt: string; attemptedAt: string };

export type ServiceBookCaptureRestaurantSummary = {
  restaurantId: string;
  openServicesScanned: number;
  due: number;
  captured: number;
  late: number;
  missed: number;
  duplicate: number;
  error: number;
};

export type ServiceBookCaptureRunSummary = {
  restaurants: number;
  openServicesScanned: number;
  due: number;
  captured: number;
  late: number;
  missed: number;
  duplicate: number;
  error: number;
};

type ReservationRow = {
  reservedAt: Date;
  partySize: number;
  state: string;
  source: string | null;
};

const COUNTED_PLUS_PENDING = [
  ...SERVICE_BOOK_COUNTED_CONFIRMED_STATES,
  SERVICE_BOOK_PENDING_STATE,
] as const;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}

function isDueAt(plannedAt: Date, now: Date, toleranceSeconds: number): boolean {
  const delta = now.getTime() - plannedAt.getTime();
  return delta >= 0 && delta <= toleranceSeconds * 1000;
}

function isInMissedDetectionWindow(
  plannedAt: Date,
  now: Date,
  toleranceSeconds: number,
  detectionSeconds: number,
): boolean {
  const delta = now.getTime() - plannedAt.getTime();
  return delta > toleranceSeconds * 1000 && delta <= (toleranceSeconds + detectionSeconds) * 1000;
}

/**
 * Capture les trois observations d'un service ouvert et les écrit de façon atomique.
 * Le premier relevé valide est immuable : on n'écrit que par `create` et une contrainte unique
 * (restaurant, service daté, échéance) absorbe tout rejeu ou doublon concurrent.
 */
export class ServiceBookMemoryCaptureService {
  private readonly clock: () => Date;
  private readonly recordCollection: (outcome: ServiceBookSnapshotCollectionMetricOutcome) => void;
  private readonly onWarning: (event: string, details: Record<string, unknown>) => void;

  constructor(
    private readonly prisma: PrismaClient,
    options: ServiceBookCaptureOptions = {},
  ) {
    this.clock = options.clock ?? (() => new Date());
    this.recordCollection = options.recordCollection ?? recordServiceBookSnapshotCollection;
    this.onWarning =
      options.onWarning ??
      ((event, details) => {
        defaultLogger.warn(details, event);
      });
  }

  /**
   * Capture une observation précise. Ne lit les réservations que si l'échéance est dans la
   * tolérance et qu'aucun relevé n'existe déjà pour cette clé.
   */
  async captureObservation(input: {
    restaurant: ServiceBookRestaurantConfig;
    service: Pick<
      ResolvedService,
      | 'id'
      | 'operatingDate'
      | 'start'
      | 'end'
      | 'openingTime'
      | 'closingTime'
      | 'crossesMidnight'
      | 'durationMinutes'
    >;
    deadline: ServiceBookDeadline;
  }): Promise<CaptureObservationResult> {
    const timeZone = normalizeRestaurantTimeZone(input.restaurant.timezone);
    const candidate = deadlineCandidatesForService({
      service: input.service,
      timeZone,
    }).find((entry) => entry.deadline === input.deadline);
    if (!candidate) {
      throw new Error(`Unknown service book deadline: ${input.deadline}`);
    }
    const plannedAt = candidate.plannedAt;
    const comparisonParams: ServiceComparisonParams = buildServiceComparisonParams(
      input.service,
      timeZone,
    );
    const comparisonFingerprint = buildServiceComparisonFingerprint(comparisonParams);
    const toleranceMs = SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS * 1000;

    try {
      const result = await this.prisma.$transaction(
        async (tx): Promise<CaptureObservationResult> => {
          const existing = await tx.serviceBookSnapshot.findUnique({
            where: {
              restaurantId_serviceId_deadline: {
                restaurantId: input.restaurant.id,
                serviceId: input.service.id,
                deadline: input.deadline,
              },
            },
            select: { id: true },
          });
          if (existing) {
            return {
              outcome: 'duplicate',
              serviceId: input.service.id,
              deadline: input.deadline,
            };
          }

          const firstClock = this.clock();
          if (firstClock.getTime() < plannedAt.getTime()) {
            return {
              outcome: 'not_due',
              plannedAt: plannedAt.toISOString(),
              attemptedAt: firstClock.toISOString(),
            };
          }

          // L'heure de mesure est celle de la lecture effective, pas l'échéance théorique.
          const measuredAt = this.clock();
          if (measuredAt.getTime() - plannedAt.getTime() > toleranceMs) {
            return {
              outcome: 'missed',
              reason: 'TOLERANCE_EXCEEDED',
              plannedAt: plannedAt.toISOString(),
              attemptedAt: measuredAt.toISOString(),
            };
          }

          const rows = (await tx.reservation.findMany({
            where: {
              restaurantId: input.restaurant.id,
              isTest: false,
              reservedAt: { gte: input.service.start, lt: input.service.end },
              state: { in: [...COUNTED_PLUS_PENDING] },
            },
            select: {
              reservedAt: true,
              partySize: true,
              state: true,
              source: true,
            },
          })) as ReservationRow[];

          // Les passages spontanés (WALK_IN) ne sont pas des réservations du carnet.
          const reservationRows = rows
            .filter((row) => !isWalkInReservation(row))
            .map((row) => ({
              id: '',
              reservedAt: row.reservedAt,
              partySize: row.partySize,
              state: row.state,
              source: row.source,
            }));
          const indicators = computeServiceIndicators({ rows: reservationRows });

          const previousDeadlineWithOtherConfiguration = await tx.serviceBookSnapshot.findFirst({
            where: {
              restaurantId: input.restaurant.id,
              serviceId: input.service.id,
              comparisonFingerprint: { not: comparisonFingerprint },
            },
            select: { id: true },
          });

          const delaySeconds = Math.max(
            0,
            Math.round((measuredAt.getTime() - plannedAt.getTime()) / 1000),
          );
          const created = await tx.serviceBookSnapshot.create({
            data: {
              restaurantId: input.restaurant.id,
              operatingDate: input.service.operatingDate,
              serviceId: input.service.id,
              deadline: input.deadline,
              definitionVersion: SERVICE_BOOK_DEFINITION_VERSION,
              comparisonFingerprint,
              comparisonParams: comparisonParams as Prisma.InputJsonValue,
              plannedAt,
              measuredAt,
              delaySeconds,
              confirmedReservations: indicators.totals.confirmedForService.reservations,
              confirmedCovers: indicators.totals.confirmedForService.covers,
              pendingReservations: indicators.totals.pending.reservations,
              pendingCovers: indicators.totals.pending.covers,
            },
            select: { id: true },
          });

          return {
            outcome: 'captured',
            snapshotId: created.id,
            late: delaySeconds > 0,
            delaySeconds,
            measuredAt: measuredAt.toISOString(),
            plannedAt: plannedAt.toISOString(),
            configurationChangedOnService: Boolean(previousDeadlineWithOtherConfiguration),
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );

      this.recordOutcome(result);
      return result;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const duplicate: CaptureObservationResult = {
          outcome: 'duplicate',
          serviceId: input.service.id,
          deadline: input.deadline,
        };
        this.recordOutcome(duplicate);
        return duplicate;
      }
      this.recordCollection('error');
      throw error;
    }
  }

  private recordOutcome(result: CaptureObservationResult): void {
    switch (result.outcome) {
      case 'captured':
        this.recordCollection('success');
        if (result.late) this.recordCollection('late');
        break;
      case 'missed':
        this.recordCollection('missed');
        break;
      case 'duplicate':
        this.recordCollection('duplicate');
        break;
      case 'not_due':
        break;
    }
  }

  private async exists(input: {
    restaurantId: string;
    serviceId: string;
    deadline: ServiceBookDeadline;
  }): Promise<boolean> {
    const row = await this.prisma.serviceBookSnapshot.findUnique({
      where: {
        restaurantId_serviceId_deadline: {
          restaurantId: input.restaurantId,
          serviceId: input.serviceId,
          deadline: input.deadline,
        },
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  /**
   * Parcourt uniquement les jours d'exploitation nécessaires (aujourd'hui à J+2 en date locale)
   * et ne lit les réservations que pour une observation due. Un service fermé n'est pas un zéro.
   */
  async captureDueForRestaurant(
    restaurant: ServiceBookRestaurantConfig,
  ): Promise<ServiceBookCaptureRestaurantSummary> {
    const timeZone = normalizeRestaurantTimeZone(restaurant.timezone);
    const now = this.clock();
    const today = dayKeyInRestaurantTimeZone(now, timeZone);
    const dates = [0, 1, 2].map((offset) => addDaysToDateKey(today, offset));

    const summary: ServiceBookCaptureRestaurantSummary = {
      restaurantId: restaurant.id,
      openServicesScanned: 0,
      due: 0,
      captured: 0,
      late: 0,
      missed: 0,
      duplicate: 0,
      error: 0,
    };
    const attemptedKeys = new Set<string>();

    for (const date of dates) {
      const day = resolveOperatingDay({
        date,
        timeZone,
        openingHours: restaurant.openingHours,
        closures: restaurant.closures,
        now,
      });
      if (day.closed || day.services.length === 0) continue;

      for (const service of day.services) {
        summary.openServicesScanned += 1;
        const candidates = deadlineCandidatesForService({ service, timeZone });
        for (const candidate of candidates) {
          const key = `${service.id}|${candidate.deadline}`;
          if (attemptedKeys.has(key)) continue;

          if (isDueAt(candidate.plannedAt, now, SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS)) {
            attemptedKeys.add(key);
            summary.due += 1;
            try {
              const result = await this.captureObservation({
                restaurant,
                service,
                deadline: candidate.deadline,
              });
              if (result.outcome === 'captured') {
                summary.captured += 1;
                if (result.late) summary.late += 1;
              } else if (result.outcome === 'missed') {
                summary.missed += 1;
              } else if (result.outcome === 'duplicate') {
                summary.duplicate += 1;
              }
            } catch (error) {
              summary.error += 1;
              this.onWarning('service book snapshot capture failed', {
                restaurantId: restaurant.id,
                serviceId: service.id,
                deadline: candidate.deadline,
                error: error instanceof Error ? error.message : String(error),
              });
            }
            continue;
          }

          if (
            isInMissedDetectionWindow(
              candidate.plannedAt,
              now,
              SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS,
              SERVICE_BOOK_MISSED_DETECTION_SECONDS,
            )
          ) {
            attemptedKeys.add(key);
            try {
              const exists = await this.exists({
                restaurantId: restaurant.id,
                serviceId: service.id,
                deadline: candidate.deadline,
              });
              if (!exists) {
                summary.missed += 1;
                this.recordCollection('missed');
                this.onWarning('service book snapshot missed', {
                  restaurantId: restaurant.id,
                  serviceId: service.id,
                  deadline: candidate.deadline,
                  plannedAt: candidate.plannedAt.toISOString(),
                });
              }
            } catch (error) {
              summary.error += 1;
              this.recordCollection('error');
              this.onWarning('service book snapshot missed check failed', {
                restaurantId: restaurant.id,
                serviceId: service.id,
                deadline: candidate.deadline,
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
        }
      }
    }

    return summary;
  }
}

// Les deux formats que le dépôt écrit : UUID (défaut Prisma) et organisation Clerk, qui sert de
// clé au premier établissement (`auth.routes.ts`, `id: orgId`).
const RESTAURANT_ID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|org_[A-Za-z0-9]+)$/;

/**
 * Seule porte d'entrée vers une liste d'établissements à relever. Fermée par défaut : une liste
 * absente, vide ou contenant une seule entrée non reconnue vaut `null`, jamais « tous ».
 */
function usableRestaurantIds(ids: unknown): string[] | null {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const valid = ids.every((id) => typeof id === 'string' && RESTAURANT_ID_PATTERN.test(id));
  return valid ? [...new Set<string>(ids)] : null;
}

export function parseServiceBookRestaurantAllowlist(raw: string | undefined): string[] | null {
  return usableRestaurantIds(
    (raw ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/**
 * Retraits : `""` = aucun. Ligne absente ou entrée non reconnue = `null`, on ne sait pas qui a été
 * retiré : ni collecte ni purge.
 */
export function parseServiceBookWithdrawnIds(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  return raw.trim() ? parseServiceBookRestaurantAllowlist(raw) : [];
}

export async function runDueServiceBookCaptures(args: {
  prisma: PrismaClient;
  clock?: () => Date;
  restaurantIds: readonly string[];
  recordCollection?: (outcome: ServiceBookSnapshotCollectionMetricOutcome) => void;
  onWarning?: (event: string, details: Record<string, unknown>) => void;
}): Promise<ServiceBookCaptureRunSummary> {
  const restaurantIds = usableRestaurantIds(args.restaurantIds);
  if (!restaurantIds) throw new Error('SERVICE_BOOK_ALLOWLIST_UNUSABLE');
  const clock = args.clock ?? (() => new Date());
  // tenant-scoping: global — relevé planifié, borné à la liste d’autorisation des établissements.
  const restaurants = await args.prisma.restaurant.findMany({
    where: {
      siteStatus: 'ACTIVE',
      id: { in: restaurantIds },
    },
    select: { id: true, timezone: true, openingHours: true, closures: true },
  });

  const capture = new ServiceBookMemoryCaptureService(args.prisma, {
    clock,
    recordCollection: args.recordCollection,
    onWarning: args.onWarning,
  });

  const totals: ServiceBookCaptureRunSummary = {
    restaurants: restaurants.length,
    openServicesScanned: 0,
    due: 0,
    captured: 0,
    late: 0,
    missed: 0,
    duplicate: 0,
    error: 0,
  };

  for (const restaurant of restaurants) {
    const summary = await capture.captureDueForRestaurant(restaurant);
    totals.openServicesScanned += summary.openServicesScanned;
    totals.due += summary.due;
    totals.captured += summary.captured;
    totals.late += summary.late;
    totals.missed += summary.missed;
    totals.duplicate += summary.duplicate;
    totals.error += summary.error;
  }

  return totals;
}
