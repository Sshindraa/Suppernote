import type { PrismaClient } from '@prisma/client';
import type { ServiceBookSnapshotCollectionMetricOutcome } from '../../shared/observability/metrics';
import {
  parseServiceBookRestaurantAllowlist,
  runDueServiceBookCaptures,
  type ServiceBookCaptureRunSummary,
} from './service-book-memory.capture';

/** Pourquoi un passage actif n'a rien eu à faire. `null` : au moins une observation traitée. */
export type ServiceBookMemoryIdleReason = 'NO_ACTIVE_RESTAURANT' | 'NO_SERVICE_DUE';

export type ServiceBookMemoryJobResult =
  | { skipped: true; reason: 'DISABLED' | 'UNUSABLE_ALLOWLIST' }
  | ({ skipped: false; idle: ServiceBookMemoryIdleReason | null } & ServiceBookCaptureRunSummary);

/**
 * Point d'entrée testable du worker : aucun accès à BullMQ ni à l'env global.
 * La collecte est fermée par défaut : il faut le flag explicite et une liste d'établissements
 * reconnue. Sans liste exploitable, aucune lecture n'a lieu.
 */
export async function runServiceBookMemoryJob(args: {
  prisma: PrismaClient;
  enabled: boolean;
  restaurantIdsRaw?: string;
  clock?: () => Date;
  recordCollection?: (outcome: ServiceBookSnapshotCollectionMetricOutcome) => void;
  onWarning?: (event: string, details: Record<string, unknown>) => void;
}): Promise<ServiceBookMemoryJobResult> {
  if (!args.enabled) return { skipped: true, reason: 'DISABLED' };
  const restaurantIds = parseServiceBookRestaurantAllowlist(args.restaurantIdsRaw);
  if (!restaurantIds) return { skipped: true, reason: 'UNUSABLE_ALLOWLIST' };
  const summary = await runDueServiceBookCaptures({
    prisma: args.prisma,
    clock: args.clock,
    restaurantIds,
    recordCollection: args.recordCollection,
    onWarning: args.onWarning,
  });
  const idle =
    summary.restaurants === 0
      ? 'NO_ACTIVE_RESTAURANT'
      : summary.due + summary.missed + summary.error === 0
        ? 'NO_SERVICE_DUE'
        : null;
  return { skipped: false, idle, ...summary };
}
