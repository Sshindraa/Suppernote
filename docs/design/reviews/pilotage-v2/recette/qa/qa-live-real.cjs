/**
 * QA Pilotage V2 (t_8e6ef88a) — vérification « aucune donnée fictive en UI réelle » :
 * charge /dashboard SANS interception (dashboard :3000 → proxy → API locale :4000,
 * base sokar_preview, lecture seule) et relève les valeurs réellement affichées.
 * Sortie : captures/qa-etats/live-sans-fixtures-*.png + preuves/qa/10-live-sans-fixtures.json
 */
const fs = require('fs');
const path = require('path');
const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const LOG_PATH = path.join(
  ROOT,
  'docs/design/reviews/pilotage-v2/preuves/qa/10-live-sans-fixtures.json',
);
const OUT = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/qa-etats');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((c) => fs.existsSync(c));

const log = {
  generatedAt: new Date().toISOString(),
  note: 'Aucune interception réseau : dashboard local :3000 → API :4000 (sokar_preview, lecture seule).',
  viewports: {},
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    for (const [vp, theme] of [
      [{ width: 1440, height: 900 }, 'dark'],
      [{ width: 390, height: 844 }, 'dark'],
    ]) {
      const context = await browser.newContext({
        viewport: vp,
        colorScheme: theme,
        timezoneId: 'Europe/Paris',
      });
      await context.addInitScript((t) => {
        try {
          localStorage.setItem('sokar-dashboard-theme', t);
        } catch {}
      }, theme);
      const page = await context.newPage();
      const consoleErrors = [];
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160));
      });
      await page.goto('http://localhost:3000/dashboard', {
        waitUntil: 'domcontentloaded',
        timeout: 90000,
      });
      await page.waitForSelector('#pilotage-title', { timeout: 30000 }).catch(() => {});
      await page.waitForSelector('[data-day-banner]', { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const data = await page.evaluate(() => {
        const main = document.querySelector('main') ?? document.body;
        return {
          title: document.querySelector('#pilotage-title')?.textContent?.trim() ?? null,
          dateLine:
            document
              .querySelector('#pilotage-title')
              ?.parentElement?.parentElement?.querySelector('p')
              ?.textContent?.trim() ?? null,
          dayBanner:
            document.querySelector('[data-day-banner]')?.innerText?.replace(/\n+/g, ' | ') ?? null,
          serviceSection:
            document
              .querySelector('section[aria-label="Mon restaurant aujourd’hui"]')
              ?.innerText?.slice(0, 500)
              .replace(/\n+/g, ' | ') ?? null,
          healthText: (
            Array.from(document.querySelectorAll('section')).find((s) =>
              (s.textContent ?? '').includes('La santé de mon restaurant'),
            )?.innerText ?? ''
          )
            .slice(0, 500)
            .replace(/\n+/g, ' | '),
          mainTextSample: main.innerText.slice(0, 1200).replace(/\n+/g, ' | '),
          timeControls: document.querySelectorAll(
            'input[type="time"], input[type="date"], input[type="datetime-local"]',
          ).length,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          hasOldDemoKpi: /10 105|Indicateur|DashboardCharts/.test(main.innerText),
        };
      });
      const name = `live-sans-fixtures-${vp.width}x${vp.height}-${theme}`;
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      log.viewports[`${vp.width}x${vp.height}-${theme}`] = { name, consoleErrors, ...data };
      await context.close();
    }
  } finally {
    await browser.close();
  }
  log.checks = {
    overflow: Object.entries(log.viewports)
      .filter(([, v]) => v.scrollWidth !== v.innerWidth)
      .map(([k]) => k),
    timeControls: Object.values(log.viewports).reduce((s, v) => s + v.timeControls, 0),
    oldDemoKpiPresent: Object.values(log.viewports).some((v) => v.hasOldDemoKpi),
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('LIVE_REAL', JSON.stringify(log.checks));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
