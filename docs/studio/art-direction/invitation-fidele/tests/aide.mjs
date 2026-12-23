// Ouvre un gabarit dans Chromium et lui applique le moteur choisi. MOTEUR=ancien rejoue les échecs d'origine.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { assembler } from '../src/assembler.mjs';

export const RACINE = fileURLToPath(new URL('../', import.meta.url));
function playwright() {
  const essais = [
    ['playwright', import.meta.url],
    ['@playwright/test', path.join(RACINE, '../../../../apps/dashboard/package.json')],
    ['@playwright/test', path.join(RACINE, '../../../../package.json')],
  ];
  for (const [nom, depuis] of essais) {
    try {
      return createRequire(depuis)(nom);
    } catch {}
  }
  throw new Error('Playwright introuvable : lancez « pnpm install » à la racine du dépôt.');
}
const moteur = playwright().chromium;
// CHROMIUM=/chemin/vers/l’exécutable : pour les essais seulement, quand la révision attendue par Playwright manque.
export const chromium = process.env.CHROMIUM
  ? { launch: (o) => moteur.launch({ ...o, executablePath: process.env.CHROMIUM }) }
  : moteur;
export const ANCIEN = process.env.MOTEUR === 'ancien';
export const MODULES = ANCIEN
  ? ['brouillons.bundle.mjs', 'ancien.mjs']
  : ['brouillons.bundle.mjs', 'faits.mjs', 'redaction.mjs', 'composer.mjs', 'retouche.mjs'];

export async function piece(nav, gabarit, options, { largeur = 600, preparer } = {}) {
  const page = await nav.newPage({ viewport: { width: largeur, height: 800 } });
  await page.goto('file://' + path.join(RACINE, 'gabarits', gabarit));
  if (preparer) await page.evaluate(preparer);
  await page.addScriptTag({ content: assembler(MODULES) });
  const r = await page.evaluate((o) => window.Studio.composer(document, o), options);
  await page.evaluate(() => document.fonts.ready);
  return {
    page,
    ...r,
    texte: await page.evaluate(() => document.body.innerText.replace(/[\u00a0\u202f]/g, ' ')),
  };
}
export const lire = (f) => fs.readFileSync(path.join(RACINE, f), 'utf8');
