// Les moteurs repris du dépôt n'ont pas dérivé de leurs sources. REPO=/chemin si les dossiers ne sont pas voisins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLES } from '../moteurs/sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = process.env.REPO ?? join(here, '..', '..', '..', '..');

for (const { out, sources } of BUNDLES) {
  test(
    `${out} correspond aux sources actuelles`,
    { skip: !existsSync(join(repo, sources[0])) && 'sources du dépôt introuvables' },
    () => {
      const header = readFileSync(join(here, '..', 'moteurs', out), 'utf8');
      for (const source of sources) {
        const hash = createHash('sha256')
          .update(readFileSync(join(repo, source)))
          .digest('hex')
          .slice(0, 16);
        assert.ok(
          header.includes(`// source ${hash} ${source}`),
          `${source} a changé : relancer moteurs/build.mjs`,
        );
      }
    },
  );
}
