/**
 * Captures de la planche : mêmes salle, heure et appareils pour l'existant, A, B et la version
 * retenue, au premier écran (aucun zoom réglé à la main).
 *   node docs/design/reviews/salle-service-v1/capture-prototype.cjs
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

const four = '[data-size="4"]';
const t14 = '.viewport [data-table="T14"]';
const SHOTS = [];
for (const [device, w, h] of [
  ['820x1180', 820, 1180],
  ['390x844', 390, 844],
]) {
  for (const piste of ['a', 'b', 'r']) {
    SHOTS.push([`piste-${piste}-${device}`, w, h, `piste=${piste}`, []]);
    SHOTS.push([`piste-${piste}-${device}-4`, w, h, `piste=${piste}`, [four]]);
  }
  SHOTS.push([`parcours-${device}-table`, w, h, '', [four, t14]]);
  SHOTS.push([`parcours-${device}-installe`, w, h, '', [four, t14, '[data-do="place"]']]);
}
SHOTS.push(
  ['retenu-1180x820', 1180, 820, '', []],
  ['retenu-375x812', 375, 812, '', []],
  ['retenu-1280x800', 1280, 800, '', []],
  ['retenu-1440x900-clair', 1440, 900, 'theme=light', []],
  ['retenu-820x1180-clair', 820, 1180, 'theme=light', []],
  ['retenu-390x844-2-tables', 390, 844, 'plan=2', []],
  ['retenu-820x1180-40-tables', 820, 1180, 'plan=40', []],
);

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  for (const [name, width, height, query, taps] of SHOTS) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1200 });
    await page.goto(`file://${path.join(__dirname, 'prototype.html')}?scene=2&${query}`);
    await page.waitForSelector('.table');
    // eslint-disable-next-line no-console
    console.log(name);
    for (const selector of taps) await page.click(selector);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, `${name}.jpg`), quality: 80 });
    await page.close();
  }
  await browser.close();
  // eslint-disable-next-line no-console
  console.log(`${SHOTS.length} captures`);
})();
