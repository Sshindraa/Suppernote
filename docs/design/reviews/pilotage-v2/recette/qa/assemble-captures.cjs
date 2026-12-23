/**
 * QA Pilotage V2 (t_8e6ef88a) — assemble `captures/apres/` :
 *  - situation 01 : reprise des 10 captures avant (captures/avant/), renommées au schéma QA ;
 *  - situations 02–15 : 140 captures issues de `captures/qa-wip/full/` (script Lot G --full) ;
 *  - situation 08 : 10 captures issues de `captures/qa-wip/situation-8/` (base isolée) ;
 *  - 10 captures supplémentaires `14-…-recupere-…` (récupération après Réessayer).
 * Vérifie dimensions PNG + non-vacuité, produit `preuves/qa/07-captures-inventory.txt`.
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/assemble-captures.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = '/Users/hamza/Projects/Suppernote';
const BASE = path.join(ROOT, 'docs/design/reviews/pilotage-v2');
const AVANT = path.join(BASE, 'captures/avant');
const SRC_FULL = path.join(BASE, 'captures/qa-wip/full');
const SRC_S8 = path.join(BASE, 'captures/qa-wip/situation-8');
const SRC_S7 = path.join(BASE, 'captures/qa-wip/situation-7');
const SRC_S14 = path.join(BASE, 'captures/qa-wip/situation-14');
const DEST = path.join(BASE, 'captures/apres');
const INV = path.join(BASE, 'preuves/qa/07-captures-inventory.txt');

const VIEWPORTS = ['1440x900', '1280x800', '820x1180', '390x844', '375x812'];
const THEMES = ['dark', 'light'];

const SITUATIONS = [
  { n: 1, slug: 'pilotage-avant', source: 'avant' },
  { n: 2, slug: 'matin', source: 'full' },
  { n: 3, slug: 'dejeuner-en-cours', source: 'full' },
  { n: 4, slug: 'preparation-diner', source: 'full' },
  { n: 5, slug: 'fermeture', source: 'full' },
  { n: 6, slug: 'intervention-principale', source: 'full' },
  { n: 7, slug: 'simulation-reservation', source: 's7' },
  { n: 8, slug: 'confirmation-reussie', source: 's8' },
  { n: 9, slug: 'detail-service', source: 'full' },
  { n: 10, slug: 'journal-activite', source: 'full' },
  { n: 11, slug: 'performances-approfondies', source: 'full' },
  { n: 12, slug: 'restaurant-sans-activite', source: 'full' },
  { n: 13, slug: 'journee-tres-chargee', source: 'full' },
  { n: 14, slug: 'erreur-et-recuperation', source: 's14' },
  { n: 15, slug: 'mode-lecture-seule', source: 'full' },
];

function pngSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

function copyCapture(src, destName) {
  const dest = path.join(DEST, destName);
  fs.copyFileSync(src, dest);
  return dest;
}

function main() {
  fs.mkdirSync(DEST, { recursive: true });
  const lines = [];
  const expected = new Map();
  let copied = 0;
  const missing = [];
  for (const s of SITUATIONS) {
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        const name = `${String(s.n).padStart(2, '0')}-${s.slug}-${vp}-${theme}.png`;
        expected.set(name, { vp, theme, situation: s.n });
        let src;
        if (s.source === 'avant') src = path.join(AVANT, `Pilotage-${vp}-${theme}.png`);
        else if (s.source === 's8') src = path.join(SRC_S8, name);
        else if (s.source === 's7') src = path.join(SRC_S7, name);
        else if (s.source === 's14') src = path.join(SRC_S14, name);
        else src = path.join(SRC_FULL, name);
        if (!fs.existsSync(src)) {
          missing.push(`${name} (source absente: ${path.relative(BASE, src)})`);
          continue;
        }
        copyCapture(src, name);
        copied += 1;
      }
    }
  }
  // Captures supplémentaires de récupération (situation 14)
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      const name = `14-erreur-et-recuperation-recupere-${vp}-${theme}.png`;
      const src = path.join(SRC_S14, name);
      if (fs.existsSync(src)) {
        copyCapture(src, name);
        copied += 1;
      } else missing.push(`${name} (source absente)`);
    }
  }
  // Vérification des 150 + extras présents dans le dossier final
  const files = fs
    .readdirSync(DEST)
    .filter((f) => f.endsWith('.png'))
    .sort();
  const badDims = [];
  const tooSmall = [];
  const bySituation = {};
  for (const f of files) {
    const size = pngSize(path.join(DEST, f));
    const m =
      f.match(/-(\d+x\d+)-(dark|light)(-recupere)?\.png$/) ||
      f.match(/-recupere-(\d+x\d+)-(dark|light)\.png$/);
    const vp = m ? m[1] : null;
    const theme = m ? m[2] : null;
    const expectedW = vp ? Number(vp.split('x')[0]) : null;
    const expectedH = vp ? Number(vp.split('x')[1]) : null;
    if (!size || size.width !== expectedW || size.height !== expectedH)
      badDims.push(
        `${f} -> ${size ? `${size.width}x${size.height}` : 'illisible'} (attendu ${vp})`,
      );
    if (!size || size.bytes < 15000) tooSmall.push(`${f} (${size ? size.bytes : 0} octets)`);
    const n = f.slice(0, 2);
    bySituation[n] = (bySituation[n] || 0) + 1;
    lines.push(
      `${f} | ${size.width}x${size.height} | ${(size.bytes / 1024).toFixed(0)} Ko | ${size.width === expectedW && size.height === expectedH ? 'OK' : 'DIM-KO'}`,
    );
  }
  const header = [
    '=== INVENTAIRE CAPTURES APRES — Pilotage V2 (t_8e6ef88a) ===',
    `Date: ${new Date().toISOString()}`,
    `Dossier: ${DEST}`,
    `Captures copiées: ${copied}`,
    `Fichiers PNG présents: ${files.length}`,
    `Attendu: 150 (15 situations × 5 viewports × 2 thèmes) + 10 récupération = 160`,
    `Par situation (numéro): ${JSON.stringify(bySituation)}`,
    `Manquants: ${missing.length ? missing.join('; ') : 'aucun'}`,
    `Dimensions incorrectes: ${badDims.length ? badDims.join('; ') : 'aucune'}`,
    `Fichiers < 15 Ko: ${tooSmall.length ? tooSmall.join('; ') : 'aucun'}`,
    '',
    '=== DÉTAIL ===',
    ...lines,
  ];
  fs.writeFileSync(INV, header.join('\n') + '\n');
  // eslint-disable-next-line no-console
  console.log(header.slice(0, 12).join('\n'));
  if (missing.length || badDims.length) process.exitCode = 1;
}

main();
