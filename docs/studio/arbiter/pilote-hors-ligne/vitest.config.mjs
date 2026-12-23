// Réutilise la configuration de tests de l'API, limitée à ce dossier.
import { fileURLToPath } from 'node:url';
import base from '../../../../apps/api/vitest.config';

export default {
  ...base,
  root: fileURLToPath(new URL('../../../../apps/api', import.meta.url)),
  test: {
    ...base.test,
    dir: fileURLToPath(new URL('.', import.meta.url)),
    include: ['**/*.test.ts'],
  },
};
