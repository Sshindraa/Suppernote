/**
 * Captures de la planche V2. La V1 n'est pas rejouée : ses images viennent de son propre dossier.
 *   node docs/design/reviews/salle-service-v2/capture.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../../..');
const { chromium } = require(
  path.join(ROOT, 'node_modules/.pnpm/playwright@1.61.1/node_modules/playwright'),
);
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  path.join(
    process.env.HOME,
    'Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  ),
].find((candidate) => candidate && fs.existsSync(candidate));
const OUT = path.join(__dirname, 'captures');
fs.mkdirSync(OUT, { recursive: true });

const four = '[data-size="4"]';
const t = (id) => `.viewport [data-table="${id}"]`;
const place = '[data-do="place"]';
const SHOTS = [];
for (const [device, width, height] of [
  ['ipad', 820, 1180],
  ['tel', 390, 844],
]) {
  const shot = (name, steps, query = '') =>
    SHOTS.push([`${name}-${device}`, width, height, query, steps]);
  shot('accueil', []);
  shot('1-quatre', [four]);
  shot('2-t14', [four, t('T14')]);
  shot('3-installe', [four, t('T14'), place]);
  shot('conflit', [four, t('T14'), 'bench:server', place]);
  shot('t19', [four, t('T19')]);
  shot('comparatif-90', [four], 'etat=v1&duree=90');
}
SHOTS.push(
  ['accueil-tel375', 375, 812, '', []],
  ['accueil-paysage', 1180, 820, '', []],
  ['quatre-paysage', 1180, 820, '', [four]],
  ['quatre-ordinateur-clair', 1440, 900, 'theme=light', [four]],
  ['quatre-tel-clair', 390, 844, 'theme=light', [four]],
  ['refus-global-tel', 390, 844, '', ['bench:blocked', four, t('T14'), place]],
);

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  for (const [name, width, height, query, steps] of SHOTS) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 1200,
      reducedMotion: 'reduce',
    });
    await page.goto(`file://${path.join(__dirname, 'prototype.html')}?scene=2&${query}`);
    await page.waitForSelector('.table');
    for (const step of steps) {
      if (step.startsWith('bench:'))
        await page.evaluate((cmd) => window.salle.bench[cmd](1), step.slice(6));
      else await page.click(step);
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, `${name}.jpg`), quality: 80 });
    await page.close();
  }
  await browser.close();
  // eslint-disable-next-line no-console
  console.log(`${SHOTS.length} captures`);
})();
