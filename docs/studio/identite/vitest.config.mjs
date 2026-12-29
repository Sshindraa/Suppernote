import { fileURLToPath } from 'node:url';
import pilote from '../recette-pilote/vitest.config.mjs';

export default {
  ...pilote,
  test: {
    ...pilote.test,
    dir: fileURLToPath(new URL('.', import.meta.url)),
    include: [fileURLToPath(new URL('demo.test.ts', import.meta.url))],
    maxWorkers: 1,
    testTimeout: 0,
    hookTimeout: 60_000,
  },
};
