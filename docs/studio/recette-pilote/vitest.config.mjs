// Reprend les alias de l'API, sans son `setup.ts` : ici Prisma, BullMQ, Redis et le SDK Resend sont réels.
import { fileURLToPath } from 'node:url';
import base from '../../../apps/api/vitest.config';

export default {
  ...base,
  root: fileURLToPath(new URL('../../../apps/api', import.meta.url)),
  test: {
    ...base.test,
    dir: fileURLToPath(new URL('.', import.meta.url)),
    include: ['**/*.test.ts'],
    setupFiles: [fileURLToPath(new URL('./isolement.ts', import.meta.url))],
    // Redis n'a que seize bases et chaque fichier en prend trois.
    maxWorkers: 4,
    testTimeout: 40_000,
    hookTimeout: 40_000,
  },
};
