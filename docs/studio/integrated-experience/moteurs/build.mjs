// Reconstruit les deux moteurs repris du dépôt, sans les réécrire :
//   node moteurs/build.mjs /chemin/vers/Suppernote      (demande esbuild ; ESBUILD = chemin si besoin)
// L'en-tête de chaque fichier produit garde l'empreinte des sources : tests/moteurs.test.mjs la vérifie.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLES } from './sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(process.argv[2] ?? join(here, '..', '..', '..', '..'));
const { build } = createRequire(import.meta.url)(process.env.ESBUILD ?? 'esbuild');
const hash = (file) =>
  createHash('sha256')
    .update(readFileSync(join(repo, file)))
    .digest('hex')
    .slice(0, 16);

/** Deux modules tirent la base ou des dépendances : on n'en extrait, à la lettre, que la fonction utile. */
const extract = (name, filter, file, patterns) => ({
  name,
  setup(b) {
    b.onResolve({ filter }, () => ({ path: name, namespace: name }));
    b.onLoad({ filter: /.*/, namespace: name }, () => {
      const text = readFileSync(join(repo, file), 'utf8');
      const contents = patterns
        .map((pattern) => {
          const found = pattern.exec(text);
          if (!found) throw new Error(`${name} : extrait introuvable dans ${file}`);
          return found[0];
        })
        .join('\n');
      return { contents, loader: 'ts' };
    });
  },
});
const plugins = [
  extract(
    'mediane',
    /service-book-memory\.read$/,
    'apps/api/src/modules/service-book-memory/service-book-memory.read.ts',
    [/export function computeServiceBookMedian[\s\S]*?\n}\n/],
  ),
  extract('euros', /^@\/lib\/format$/, 'apps/dashboard/src/lib/format.ts', [
    /const eurFormat[\s\S]*?;\n/,
    /export function formatEUR[\s\S]*?\n}\n/,
  ]),
];

for (const { out, entry, sources } of BUNDLES) {
  const header = `// Produit par moteurs/build.mjs, ne pas modifier à la main.\n${sources.map((s) => `// source ${hash(s)} ${s}`).join('\n')}`;
  const result = await build({
    stdin: { contents: entry, resolveDir: repo, loader: 'ts' },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    write: false,
    charset: 'utf8',
    absWorkingDir: repo,
    plugins,
    logLevel: 'warning',
  });
  writeFileSync(join(here, out), `${header}\n${result.outputFiles[0].text}`);
  // eslint-disable-next-line no-console
  console.log(out, result.outputFiles[0].text.length);
}
