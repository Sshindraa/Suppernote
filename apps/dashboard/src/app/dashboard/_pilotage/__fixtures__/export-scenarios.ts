/**
 * Exporte les fixtures isolées Lot E vers un JSON unique lisible par la recette navigateur
 * Playwright (interception `/api/proxy/**`). Outil de test uniquement — jamais importé par
 * l'application.
 *
 * Commande :
 *   pnpm --filter @suppernote/api exec tsx \
 *     apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/export-scenarios.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildPilotageScenarios } from './scenarios';

const ROOT = '/Users/hamza/Projects/Suppernote';
const OUT_DIR = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures');
const OUT_FILE = path.join(OUT_DIR, 'scenarios.json');

const scenarios = buildPilotageScenarios();
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  OUT_FILE,
  `${JSON.stringify(
    {
      generatedBy: 'apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/export-scenarios.ts',
      note: 'Fixtures isolées Lot E — aucune donnée réelle, aucune PII.',
      scenarios,
    },
    null,
    2,
  )}\n`,
  'utf8',
);
// eslint-disable-next-line no-console
console.log(`écrit ${OUT_FILE} (${Object.keys(scenarios).length} scénarios)`);
