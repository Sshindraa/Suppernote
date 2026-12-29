import { fileURLToPath } from 'node:url';
import pilote from '../recette-pilote/vitest.config.mjs';

export default {
  ...pilote,
  test: {
    ...pilote.test,
    dir: fileURLToPath(new URL('.', import.meta.url)),
    include: ['semaine.test.ts', 'corrections.test.ts', 'mesures.test.ts'].map((f) =>
      fileURLToPath(new URL(f, import.meta.url)),
    ),
    maxWorkers: 1,
    testTimeout: 0,
    hookTimeout: 60_000,
  },
};
