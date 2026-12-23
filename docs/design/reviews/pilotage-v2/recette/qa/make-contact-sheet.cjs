/**
 * QA Pilotage V2 (t_8e6ef88a) — planche contact avant/après à partir des captures réelles.
 * Produit `captures/planche-contact.png` (HTML rendu Chromium, images embarquées en data URL).
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/make-contact-sheet.cjs
 */
const fs = require('fs');
const path = require('path');

const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const BASE = path.join(ROOT, 'docs/design/reviews/pilotage-v2');
const APRES = path.join(BASE, 'captures/apres');
const AVANT = path.join(BASE, 'captures/avant');
const OUT = path.join(BASE, 'captures/planche-contact.png');
const HTML = path.join(BASE, 'captures/qa-wip/planche-contact.html');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));

const SITUATIONS = [
  [1, 'pilotage-avant', 'Avant modification (Lot A)'],
  [2, 'matin', 'Matin — Préparer'],
  [3, 'dejeuner-en-cours', 'Déjeuner en cours — Accompagner'],
  [4, 'preparation-diner', 'Préparation du dîner — Anticiper'],
  [5, 'fermeture', 'Fermeture — Comprendre'],
  [6, 'intervention-principale', 'Intervention principale'],
  [7, 'simulation-reservation', 'Simulation « Voir l’impact »'],
  [8, 'confirmation-reussie', 'Confirmation réussie (fixture isolée)'],
  [9, 'detail-service', 'Détail d’un service'],
  [10, 'journal-activite', 'Journal d’activité'],
  [11, 'performances-approfondies', 'Performances approfondies'],
  [12, 'restaurant-sans-activite', 'Restaurant sans activité'],
  [13, 'journee-tres-chargee', 'Journée très chargée'],
  [14, 'erreur-et-recuperation', 'Erreur décisions et récupération'],
  [15, 'mode-lecture-seule', 'Mode lecture seule (READ_ONLY)'],
];

function dataUri(file) {
  const buf = fs.readFileSync(file);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function img(file, alt, cls = '') {
  if (!fs.existsSync(file))
    return `<div class="missing ${cls}">MANQUANT: ${path.basename(file)}</div>`;
  return `<img class="${cls}" src="${dataUri(file)}" alt="${alt}">`;
}

function tile(file, label, sub = '', cls = '') {
  return `<figure class="tile ${cls}">${img(file, label)}<figcaption><strong>${label}</strong>${sub ? `<span>${sub}</span>` : ''}</figcaption></figure>`;
}

function main() {
  const avantViewports = ['1440x900', '1280x800', '820x1180', '390x844', '375x812'];
  const avantTiles = [];
  for (const theme of ['dark', 'light']) {
    for (const vp of avantViewports) {
      avantTiles.push(
        tile(
          path.join(AVANT, `Pilotage-${vp}-${theme}.png`),
          `Avant · ${vp}`,
          theme === 'dark' ? 'sombre' : 'clair',
          'avant-tile',
        ),
      );
    }
  }
  const apresDark = SITUATIONS.map(([n, slug, label]) => {
    const file = path.join(APRES, `${String(n).padStart(2, '0')}-${slug}-1440x900-dark.png`);
    return tile(
      file,
      `${String(n).padStart(2, '0')} · ${label}`,
      '1440×900 · sombre',
      'apres-tile',
    );
  }).join('');
  const fullSituations = SITUATIONS.filter(([n]) => [9, 10, 11, 14].includes(n));
  const apresLight = fullSituations
    .map(([n, slug, label]) => {
      const file = path.join(APRES, `${String(n).padStart(2, '0')}-${slug}-1440x900-light.png`);
      return tile(
        file,
        `${String(n).padStart(2, '0')} · ${label}`,
        '1440×900 · clair',
        'light-tile',
      );
    })
    .join('');
  const mobileSituations = SITUATIONS.filter(([n]) =>
    [2, 3, 6, 7, 8, 10, 11, 13, 14, 15].includes(n),
  );
  const apresMobile = mobileSituations
    .map(([n, slug, label]) => {
      const file = path.join(APRES, `${String(n).padStart(2, '0')}-${slug}-390x844-dark.png`);
      return tile(
        file,
        `${String(n).padStart(2, '0')} · ${label}`,
        '390×844 · sombre',
        'mobile-tile',
      );
    })
    .join('');

  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #0b0b0a; color: #ece7dc; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif; }
  .sheet { width: 2200px; padding: 56px 60px 70px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid #3a352d; padding-bottom: 24px; margin-bottom: 38px; }
  h1 { font-size: 46px; margin: 0 0 8px; letter-spacing: -0.02em; font-weight: 600; }
  .sub { color: #b4ac9d; font-size: 21px; line-height: 1.4; }
  .meta { text-align: right; color: #b4ac9d; font-size: 18px; line-height: 1.55; }
  h2 { font-size: 30px; margin: 46px 0 6px; font-weight: 600; letter-spacing: -0.01em; }
  .section-note { color: #a59c8b; font-size: 18px; margin: 0 0 20px; }
  .grid { display: grid; gap: 22px 20px; }
  .avant-grid { grid-template-columns: repeat(5, 1fr); }
  .apres-grid { grid-template-columns: repeat(3, 1fr); }
  .light-grid { grid-template-columns: repeat(4, 1fr); }
  .mobile-grid { grid-template-columns: repeat(5, 1fr); }
  .tile { margin: 0; background: #151411; border: 1px solid #2c2822; border-radius: 12px; overflow: hidden; display: flex; flex-direction: column; }
  .tile img { width: 100%; display: block; background: #000; object-fit: contain; }
  .avant-tile img { height: 250px; object-position: top center; }
  .apres-tile img { aspect-ratio: 1440 / 900; height: auto; }
  .light-tile img { aspect-ratio: 1440 / 900; height: auto; }
  .mobile-tile img { height: 520px; object-fit: contain; object-position: top center; }
  figcaption { padding: 10px 12px 12px; font-size: 16px; line-height: 1.35; display: flex; flex-direction: column; gap: 3px; border-top: 1px solid #26221c; }
  figcaption strong { font-weight: 600; color: #f0ebdf; }
  figcaption span { color: #a79e8e; font-size: 14px; }
  .missing { padding: 30px; color: #f0a; font-size: 16px; }
  footer { margin-top: 42px; border-top: 1px solid #3a352d; padding-top: 22px; color: #a59c8b; font-size: 17px; line-height: 1.55; }
</style></head><body><div class="sheet">
  <header>
    <div>
      <h1>Pilotage V2 — planche contact avant / après</h1>
      <div class="sub">Suppernote · recette QA indépendante <strong>t_8e6ef88a</strong> · captures réelles Chromium (Playwright 1.61.1), fixtures isolées, 0 donnée réelle modifiée</div>
    </div>
    <div class="meta">21 décembre 2026<br>5 viewports × 2 thèmes<br>15 situations · 150 captures (+10 récupération)</div>
  </header>

  <h2>AVANT — Pilotage V1 (Lot A)</h2>
  <p class="section-note">10 captures : 5 viewports (1440×900, 1280×800, 820×1180, 390×844, 375×812) × sombre / clair.</p>
  <div class="grid avant-grid">${avantTiles.join('')}</div>

  <h2>APRÈS — 15 situations, 1440×900 sombre</h2>
  <p class="section-note">Situation 08 sur base isolée <code>sokar_lotc_fixture</code> + API 4100 (PATCH unique revalidé, aucune donnée réelle). Les 150 captures et les 10 récupérations sont dans <code>captures/apres/</code>.</p>
  <div class="grid apres-grid">${apresDark}</div>

  <h2>APRÈS — Mobile 390×844 sombre (situations clés)</h2>
  <div class="grid mobile-grid">${apresMobile}</div>

  <h2>APRÈS — Thème clair 1440×900 (situations clés)</h2>
  <div class="grid light-grid">${apresLight}</div>

  <footer>
    Rapport complet : <code>docs/design/reviews/pilotage-v2/04-QA-REPORT.md</code> · inventaire : <code>preuves/qa/07-captures-inventory.txt</code> · journal des captures : <code>captures/qa-wip/full/capture-log.json</code> et <code>preuves/qa/08-situation-8-log.json</code>.
  </footer>
</div></body></html>`;
  fs.mkdirSync(path.dirname(HTML), { recursive: true });
  fs.writeFileSync(HTML, html);

  (async () => {
    const browser = await chromium.launch({
      headless: true,
      ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
    });
    const page = await browser.newPage({
      viewport: { width: 2200, height: 1400 },
      deviceScaleFactor: 1,
    });
    await page.goto('file://' + HTML, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(
      () => Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 120000 },
    );
    await page.waitForTimeout(500);
    await page.screenshot({ path: OUT, fullPage: true });
    const dims = await page.evaluate(() => ({
      w: document.documentElement.scrollWidth,
      h: document.documentElement.scrollHeight,
    }));
    // eslint-disable-next-line no-console
    console.log(`PLANCHE OK ${OUT} ${dims.w}x${dims.h}`);
    await browser.close();
  })().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

main();
