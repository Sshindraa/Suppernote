/**
 * QA Pilotage V2 (t_8e6ef88a) — planches de contrôle visuel : 5 planches × 3 situations ×
 * (5 viewports × 2 thèmes) pour inspection visuelle de chacune des 150 captures.
 * Sortie : captures/qa-wip/controle/planche-controle-{1..5}.png
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/make-review-sheets.cjs
 */
const fs = require('fs');
const path = require('path');
const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const BASE = path.join(ROOT, 'docs/design/reviews/pilotage-v2');
const APRES = path.join(BASE, 'captures/apres');
const OUTDIR = path.join(BASE, 'captures/qa-wip/controle');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));

const SITUATIONS = [
  [1, 'pilotage-avant', 'Pilotage avant modification'],
  [2, 'matin', 'Matin'],
  [3, 'dejeuner-en-cours', 'Déjeuner en cours'],
  [4, 'preparation-diner', 'Préparation du dîner'],
  [5, 'fermeture', 'Fermeture'],
  [6, 'intervention-principale', 'Intervention principale'],
  [7, 'simulation-reservation', 'Simulation réservation (34→42, +8 à 20 h)'],
  [8, 'confirmation-reussie', 'Confirmation réussie (fixture isolée)'],
  [9, 'detail-service', 'Détail d’un service'],
  [10, 'journal-activite', 'Journal d’activité'],
  [11, 'performances-approfondies', 'Performances approfondies'],
  [12, 'restaurant-sans-activite', 'Restaurant sans activité'],
  [13, 'journee-tres-chargee', 'Journée très chargée'],
  [14, 'erreur-et-recuperation', 'Erreur décisions'],
  [15, 'mode-lecture-seule', 'Mode lecture seule'],
];
const VIEWPORTS = ['1440x900', '1280x800', '820x1180', '390x844', '375x812'];
const THEMES = ['dark', 'light'];

function dataUri(file) {
  return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
}

async function main() {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    const groups = [
      SITUATIONS.slice(0, 3),
      SITUATIONS.slice(3, 6),
      SITUATIONS.slice(6, 9),
      SITUATIONS.slice(9, 12),
      SITUATIONS.slice(12, 15),
    ];
    for (let gi = 0; gi < groups.length; gi += 1) {
      const group = groups[gi];
      let blocks = '';
      for (const [n, slug, label] of group) {
        const num = String(n).padStart(2, '0');
        let tiles = '';
        for (const theme of THEMES) {
          for (const vp of VIEWPORTS) {
            const file = path.join(APRES, `${num}-${slug}-${vp}-${theme}.png`);
            const src = fs.existsSync(file) ? dataUri(file) : '';
            tiles += `<figure class="tile"><div class="mat">${src ? `<img src="${src}" alt="">` : '<div class="missing">MANQUANT</div>'}</div><figcaption>${vp} · ${theme === 'dark' ? 'sombre' : 'clair'}</figcaption></figure>`;
          }
        }
        blocks += `<section class="situation"><h2>${num} · ${label}</h2><div class="grid">${tiles}</div></section>`;
      }
      const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>
        *{box-sizing:border-box} body{margin:0;background:#0b0b0a;color:#ece7dc;font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif}
        .sheet{width:2200px;padding:34px 40px 44px}
        h1{font-size:30px;margin:0 0 4px;font-weight:600}
        .note{color:#a59c8b;font-size:16px;margin:0 0 24px}
        .situation{margin:0 0 30px;padding-top:6px;border-top:1px solid #2c2822}
        h2{font-size:24px;margin:14px 0 12px;font-weight:600}
        .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:12px}
        .tile{margin:0;background:#151411;border:1px solid #2a2620;border-radius:8px;overflow:hidden}
        .mat{height:250px;display:flex;align-items:flex-start;justify-content:center;background:#050505}
        img{max-width:100%;max-height:250px;display:block;object-fit:contain}
        figcaption{font-size:13px;color:#a79e8e;padding:5px 8px;border-top:1px solid #26221c}
        .missing{padding:20px;color:#f0a}
      </style></head><body><div class="sheet">
        <h1>Contrôle visuel ${gi + 1}/5 — situations ${group.map((s) => String(s[0]).padStart(2, '0')).join(', ')}</h1>
        <p class="note">Captures réelles <code>captures/apres/</code> — 5 viewports × 2 thèmes par situation (150 au total, +10 récupération).</p>
        ${blocks}
      </div></body></html>`;
      const htmlPath = path.join(OUTDIR, `controle-${gi + 1}.html`);
      fs.writeFileSync(htmlPath, html);
      const page = await browser.newPage({ viewport: { width: 2200, height: 1200 } });
      await page.goto('file://' + htmlPath, { waitUntil: 'load', timeout: 120000 });
      await page
        .waitForFunction(
          () => Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0),
          null,
          { timeout: 120000 },
        )
        .catch(() => {});
      await page.waitForTimeout(300);
      const out = path.join(OUTDIR, `planche-controle-${gi + 1}.png`);
      await page.screenshot({ path: out, fullPage: true });
      const dims = await page.evaluate(() => ({
        w: document.documentElement.scrollWidth,
        h: document.documentElement.scrollHeight,
      }));
      // eslint-disable-next-line no-console
      console.log(`CONTROLE ${gi + 1} -> ${out} ${dims.w}x${dims.h}`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
