// « node construire.mjs » : reconstruit parcours.html et banc.html, autonomes. Aucune dépendance.
import fs from 'node:fs';
import { assembler } from './src/assembler.mjs';
import { MAISON, OFFRE } from './src/exemple.mjs';

const lire = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const polices = lire('fonts/fonts.css').replace(
  /url\(([\w.-]+\.woff2)\)/g,
  (m, f) =>
    `url(data:font/woff2;base64,${fs.readFileSync(new URL('fonts/' + f, import.meta.url)).toString('base64')})`,
);
const gabarits = Object.fromEntries(
  ['premier-jet', 'second-jet', 'balance'].map((n) => [
    n,
    lire(`gabarits/${n}.html`).replace(
      '<link rel="stylesheet" href="../fonts/fonts.css">',
      `<style>${polices}</style>`,
    ),
  ]),
);
const donnees = `const DONNEES=${JSON.stringify({ maison: MAISON, offre: OFFRE, gabarits }).replace(/</g, '\\u003c')};`;
const remplacer = (page, valeurs) =>
  Object.entries(valeurs).reduce((p, [k, v]) => p.replace(k, () => v), page);
const moteur = assembler([
  'brouillons.bundle.mjs',
  'faits.mjs',
  'redaction.mjs',
  'composer.mjs',
  'retouche.mjs',
]);

fs.writeFileSync(
  new URL('parcours.html', import.meta.url),
  remplacer(lire('src/parcours.gabarit.html'), {
    __POLICES__: polices,
    __DONNEES__: donnees,
    __MOTEUR__: moteur,
    __UI__: lire('src/ui.js'),
  }),
);
fs.writeFileSync(
  new URL('banc.html', import.meta.url),
  remplacer(lire('src/banc.gabarit.html'), {
    __DONNEES__: donnees,
    __ANCIEN__: assembler(['brouillons.bundle.mjs', 'ancien.mjs'], 'Ancien'),
    __MOTEUR__: moteur,
  }),
);
// eslint-disable-next-line no-console
console.log('parcours.html et banc.html reconstruits');
