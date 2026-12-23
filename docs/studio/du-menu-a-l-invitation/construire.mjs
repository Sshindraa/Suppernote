// « node construire.mjs » : reconstruit parcours.html et banc.html, autonomes. Aucune dépendance.
// Le moteur, les gabarits de La Remise et les polices sont ceux d'« invitation-fidele », lus sans les modifier.
import fs from 'node:fs';
import { assembler } from '../art-direction/invitation-fidele/src/assembler.mjs';

const FIDELE = '../art-direction/invitation-fidele/';
const lire = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const polices = lire(FIDELE + 'fonts/fonts.css').replace(
  /url\(([\w.-]+\.woff2)\)/g,
  (m, f) =>
    `url(data:font/woff2;base64,${fs.readFileSync(new URL(FIDELE + 'fonts/' + f, import.meta.url)).toString('base64')})`,
);
const avecPolices = (html) =>
  html.replace('<link rel="stylesheet" href="../fonts/fonts.css">', `<style>${polices}</style>`);
const gabarits = Object.fromEntries(
  ['premier-jet', 'second-jet', 'balance'].map((n) => [
    n,
    avecPolices(lire(`${FIDELE}gabarits/${n}.html`)),
  ]),
);
gabarits['premier-jet'] = avecPolices(lire('src/remise.html')); // La Remise, resserrée pour le téléphone
gabarits['second-jet'] = avecPolices(lire('src/remise-bis.html')); // son autre piste, resserrée de même
gabarits['le-comptoir'] = avecPolices(lire('src/comptoir.html'));
const donnees = `const DONNEES=${JSON.stringify({ gabarits }).replace(/</g, '\\u003c')};`;
const ici = '../../../du-menu-a-l-invitation/src/';
const assemble = assembler([
  'brouillons.bundle.mjs',
  'faits.mjs',
  'redaction.mjs',
  'composer.mjs',
  'retouche.mjs',
  ici + 'carte.mjs',
  ici + 'donnees.mjs',
]);
// Le moteur d'« invitation-fidele » reste figé. Il écrivait « le plat » derrière tout prix : ces retouches ajoutent
// le prix recopié (type « carte ») et la mention de la carte. Chacune doit trouver son texte, sinon la construction échoue.
const moteur = [
  [
    'prix = montant;\n    unite = ',
    "prix = montant;\n    unite = offre.type === 'carte' ? null : ",
  ],
  [
    'groupeMin} personnes`;\n  }',
    "groupeMin} personnes`;\n    if (offre.mention) unite = `${unite ? unite + ' ' : ''}· ${offre.mention}`;\n  }",
  ],
  ['prix, unite, ', 'prix, unite, mention: prix ? offre.mention ?? null : null, '],
  [
    "  return ordre === 'PRICE_FIRST' ?",
    "  if (faits.type === 'carte' || faits.mention) return `${simple}, ${faits.type === 'carte' ? faits.prix : apres}${faits.mention ? ` · ${faits.mention}` : ''}`;\n  return ordre === 'PRICE_FIRST' ?",
  ],
  ['const [apres, devant] = {', 'const [apres, devant] = {\n    carte: [faits.prix, faits.prix],'],
  ["TYPES = { plat: 'Plat seul', ", "TYPES = { carte: 'Prix tel qu’écrit', plat: 'Plat seul', "],
  [
    'l’offre enregistrée est : ${TYPES[faits.type].toLowerCase()}.',
    "${faits.type === 'carte' ? 'votre carte ne le dit pas' : `l’offre enregistrée est : ${TYPES[faits.type].toLowerCase()}`}.",
  ],
  ['return{', 'return{formatDay,formatPrice,'],
].reduce((source, [avant, apres]) => {
  if (!source.includes(avant)) throw new Error('Retouche du moteur introuvable : ' + avant);
  return source.replace(avant, () => apres);
}, assemble);
const remplacer = (page, valeurs) =>
  Object.entries(valeurs).reduce((p, [k, v]) => p.replace(k, () => v), page);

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
  remplacer(lire('src/banc.gabarit.html'), { __MOTEUR__: moteur }),
);
// eslint-disable-next-line no-console
console.log('parcours.html et banc.html reconstruits');
