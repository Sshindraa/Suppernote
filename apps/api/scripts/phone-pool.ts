import { db } from '../src/shared/db/client';
import { redisCache, redisQueue, redisSession } from '../src/shared/redis/client';
import { runPhonePoolCli } from '../src/modules/provisioning/phone-pool-ops';

function reportError(error: unknown): void {
  const message = error instanceof Error ? error.message : 'Erreur inconnue.';
  process.stderr.write(`Erreur: ${message}\n`);
}

async function main(): Promise<void> {
  try {
    await runPhonePoolCli(process.argv.slice(2));
  } catch (error: unknown) {
    reportError(error);
    process.exitCode = 1;
  } finally {
    redisCache.disconnect();
    redisQueue.disconnect();
    redisSession.disconnect();
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  reportError(error);
  process.exitCode = 1;
});
