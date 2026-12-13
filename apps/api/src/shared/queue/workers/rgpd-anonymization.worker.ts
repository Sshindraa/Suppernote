/** Maintenance quotidienne. Les réservations et les textes d'appel ont deux activations distinctes. */
import { retainVoiceTranscripts } from '../../../modules/rgpd/transcript-retention';
import { Worker } from 'bullmq';
import { db } from '../../db/client';
import { env } from '../../../env';
import { logger } from '../../logger/pino';
import { redisQueue } from '../../redis/client';
import { runAnonymization } from '../../../modules/rgpd/anonymization.service';
import { jobLogger, setupWorkerListeners } from './helper';

export const rgpdAnonymizationWorker = new Worker(
  'rgpd-anonymization',
  async (job) => {
    const log = jobLogger(job);

    const mode = env.RGPD_TRANSCRIPT_RETENTION_MODE;
    if (mode === 'dry-run' || mode === 'apply') {
      const counts = await retainVoiceTranscripts(db, mode, env.RGPD_TRANSCRIPT_RETENTION_DAYS);
      log.info(counts, 'rgpd transcript retention');
    }

    if (env.RGPD_ANONYMIZATION_ENABLED !== 'true') {
      log.info('rgpd anonymization disabled — job skipped');
      return { skipped: true };
    }

    const result = await runAnonymization(db);
    log.info(result, 'rgpd anonymization completed');
    logger.info({ ...result }, '[rgpd-anonymization] retention run');
    return result;
  },
  {
    connection: redisQueue,
    concurrency: 1,
  },
);

setupWorkerListeners(rgpdAnonymizationWorker);
