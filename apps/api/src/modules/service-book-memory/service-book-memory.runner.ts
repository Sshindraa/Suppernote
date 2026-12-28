import type { PrismaClient } from '@prisma/client';
import type { ServiceBookSnapshotCollectionMetricOutcome } from '../../shared/observability/metrics';
import {
  parseServiceBookRestaurantAllowlist,
  parseServiceBookWithdrawnIds,
  runDueServiceBookCaptures,
  type ServiceBookCaptureRunSummary,
} from './service-book-memory.capture';
import {
  purgeServiceBookSnapshots,
  type ServiceBookPurgeResult,
} from './service-book-memory.purge';

/** Pourquoi un passage actif n'a rien eu à faire. `null` : au moins une observation traitée. */
export type ServiceBookMemoryIdleReason = 'NO_ACTIVE_RESTAURANT' | 'NO_SERVICE_DUE';

export type ServiceBookMemoryJobResult =
  | { skipped: true; reason: 'DISABLED' | 'UNUSABLE_ALLOWLIST' }
  | ({ skipped: false; idle: ServiceBookMemoryIdleReason | null } & ServiceBookCaptureRunSummary);

/**
 * Point d'entrée testable du worker : aucun accès à BullMQ ni à l'env global.
 * La collecte est fermée par défaut : il faut le flag explicite et une liste d'établissements
 * reconnue. Sans liste exploitable, aucune lecture n'a lieu. Un établissement retiré n'est jamais
 * relevé, même s'il figure encore dans la liste ; des retraits absents ou illisibles ferment la collecte.
 */
export async function runServiceBookMemoryJob(args: {
  prisma: PrismaClient;
  enabled: boolean;
  restaurantIdsRaw?: string;
  withdrawnRestaurantIdsRaw?: string;
  clock?: () => Date;
  recordCollection?: (outcome: ServiceBookSnapshotCollectionMetricOutcome) => void;
  onWarning?: (event: string, details: Record<string, unknown>) => void;
}): Promise<ServiceBookMemoryJobResult> {
  if (!args.enabled) return { skipped: true, reason: 'DISABLED' };
  const withdrawn = parseServiceBookWithdrawnIds(args.withdrawnRestaurantIdsRaw);
  const restaurantIds =
    withdrawn &&
    parseServiceBookRestaurantAllowlist(args.restaurantIdsRaw)?.filter(
      (id) => !withdrawn.includes(id),
    );
  if (!restaurantIds?.length) return { skipped: true, reason: 'UNUSABLE_ALLOWLIST' };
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

export type ServiceBookPurgeMode = 'off' | 'simulate' | 'delete';

export type ServiceBookPurgeJobResult =
  | { skipped: true; reason: 'DISABLED' }
  | ({ skipped: false; mode: 'simulate' | 'delete' } & ServiceBookPurgeResult);

/**
 * Purge quotidienne, fermée par défaut et indépendante de la collecte : couper la collecte ne doit pas
 * suspendre les effacements dus. Un échec, même partiel, fait échouer la tâche ; la relancer est sûr.
 */
export async function runServiceBookPurgeJob(args: {
  prisma: PrismaClient;
  mode: ServiceBookPurgeMode;
  withdrawnRestaurantIdsRaw?: string;
  clock?: () => Date;
  onWarning?: (event: string, details: Record<string, unknown>) => void;
}): Promise<ServiceBookPurgeJobResult> {
  const { mode } = args;
  if (mode !== 'simulate' && mode !== 'delete') return { skipped: true, reason: 'DISABLED' };
  const result = await purgeServiceBookSnapshots({
    prisma: args.prisma,
    now: (args.clock ?? (() => new Date()))(),
    withdrawnRestaurantIdsRaw: args.withdrawnRestaurantIdsRaw,
    dryRun: mode === 'simulate',
  });
  if (result.failed.length > 0) {
    args.onWarning?.('service book memory purge incomplete', { mode, ...result });
    throw new Error('SERVICE_BOOK_PURGE_INCOMPLETE');
  }
  return { skipped: false, mode, ...result };
}
