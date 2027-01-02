import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  oxc: {
    // `jsx: { runtime: 'automatic' }` active le parsing JSX dans le transform oxc/rolldown
    // (requis pour les fichiers .tsx de test — sans ça, ssrTransformScript échoue).
    jsx: { runtime: 'automatic' },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // 153 fichiers jsdom sur une machine partagée : 4 workers gardent la suite verte
    // à charge 40, en 150 s.
    maxWorkers: 4,
    // Au-dessus de l'attente des écrans (test/setup.ts), pour que son message d'erreur reste lisible.
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@suppernote/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
});
