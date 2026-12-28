/**
 * Purge des relevés du carnet à la demande, par exemple après la restauration d'une sauvegarde.
 *
 *   pnpm --filter @suppernote/api ops:service-book-purge            # compte, n'efface rien
 *   pnpm --filter @suppernote/api ops:service-book-purge --confirm  # efface
 *
 * Ne dépend pas de `SERVICE_BOOK_MEMORY_PURGE_MODE` : `--confirm` est l'accord explicite.
 * Runbook : docs/runbooks/service-book-memory-retention.md.
 */

import { env } from '../src/env.js';
import { purgeServiceBookSnapshots } from '../src/modules/service-book-memory/service-book-memory.purge.js';
import { db } from '../src/shared/db/client.js';

async function main(): Promise<void> {
  const dryRun = !process.argv.includes('--confirm');
  const result = await purgeServiceBookSnapshots({
    prisma: db,
    now: new Date(),
    withdrawnRestaurantIdsRaw: env.SERVICE_BOOK_MEMORY_WITHDRAWN_IDS,
    dryRun,
  });
  process.stdout.write(`${JSON.stringify({ dryRun, ...result }, null, 2)}\n`);
  if (result.failed.length > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
