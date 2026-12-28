/**
 * Worker de collecte des instantanés du carnet (Mémoire 01).
 *
 * Planifié toutes les 5 minutes, il ne fait rien tant que
 * `SERVICE_BOOK_MEMORY_ENABLED` n'est pas `true`, ni sans liste blanche exploitable
 * (`SERVICE_BOOK_MEMORY_RESTAURANT_IDS`, obligatoire : une liste vide ne relève personne).
 * Ne lit que les réservations des services dont une échéance est due, et n'écrit
 * que des agrégats sans donnée personnelle.
 *
 * La même file porte la purge quotidienne (`purge-expired`), réglée par
 * `SERVICE_BOOK_MEMORY_PURGE_MODE` et coupée par défaut.
 */

import { Worker } from 'bullmq';
import { env } from '../../env';
import { db } from '../../shared/db/client';
import { redisQueue } from '../../shared/redis/client';
import { jobLogger, setupWorkerListeners } from '../../shared/queue/workers/helper';
import { runServiceBookMemoryJob, runServiceBookPurgeJob } from './service-book-memory.runner';

export const serviceBookMemoryWorker = new Worker(
  'service-book-memory',
  async (job) => {
    const log = jobLogger(job);
    if (job.name === 'purge-expired') {
      const purge = await runServiceBookPurgeJob({
        prisma: db,
        mode: env.SERVICE_BOOK_MEMORY_PURGE_MODE,
        withdrawnRestaurantIdsRaw: env.SERVICE_BOOK_MEMORY_WITHDRAWN_IDS,
        onWarning: (event, details) => log.warn(details, event),
      });
      log.info(purge, 'service book memory purge completed');
      return purge;
    }
    const result = await runServiceBookMemoryJob({
      prisma: db,
      enabled: env.SERVICE_BOOK_MEMORY_ENABLED === 'true',
      restaurantIdsRaw: env.SERVICE_BOOK_MEMORY_RESTAURANT_IDS,
      withdrawnRestaurantIdsRaw: env.SERVICE_BOOK_MEMORY_WITHDRAWN_IDS,
      onWarning: (event, details) => log.warn(details, event),
    });
    if (result.skipped) {
      if (result.reason === 'DISABLED') {
        log.info('service book memory disabled — job skipped');
      } else {
        // La valeur configurée n'est jamais journalisée.
        log.warn('service book memory allowlist unusable — nothing read');
      }
      return result;
    }
    log.info(result, 'service book memory capture completed');
    return result;
  },
  {
    connection: redisQueue,
    concurrency: 1,
  },
);

setupWorkerListeners(serviceBookMemoryWorker);
