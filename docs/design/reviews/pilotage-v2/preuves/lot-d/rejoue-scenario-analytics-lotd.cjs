const fs = require('fs');
const path = require('path');
const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const CAPTURES = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/wip');
const PREUVES = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-d');
const API = 'http://127.0.0.1:4100';
const BASE = 'http://localhost:3000';
const EXECUTABLE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';

const log = JSON.parse(fs.readFileSync(path.join(PREUVES, 'capture-log-lotd.json'), 'utf8'));

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: EXECUTABLE });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
    });
    await context.addInitScript(() => {
      try {
        localStorage.setItem('sokar-dashboard-theme', 'dark');
      } catch {}
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200));
    });
    let analyticsError = true;
    let analyticsCalls = 0;
    await page.route('**/api/proxy/**', async (route) => {
      const url = new URL(route.request().url());
      const pathname = url.pathname.replace(/^\/api\/proxy/, '');
      if (pathname === '/dashboard/analytics') analyticsCalls += 1;
      if (analyticsError && pathname === '/dashboard/analytics') {
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'Service analytics momentanément indisponible.',
            code: 'ANALYTICS_UNAVAILABLE',
          }),
        });
      }
      try {
        const response = await route.fetch({ url: API + pathname + url.search });
        await route.fulfill({ response });
      } catch {
        await route.fulfill({ status: 502, body: JSON.stringify({ message: 'fixture api down' }) });
      }
    });

    await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page
      .getByText('Réservations prises', { exact: true })
      .first()
      .waitFor({ timeout: 60000 });
    await page.getByText('7 appels reçus depuis minuit').waitFor({ timeout: 15000 });
    const scenario = {
      healthText: (
        await page.locator('section[aria-labelledby="pilotage-health-title"]').innerText()
      ).slice(0, 400),
      contextVisible: await page.getByText('couverts réservés', { exact: false }).count(),
      activityVisible: await page.getByText('Avec Suppernote').count(),
      analyticsCallsAtLoad: analyticsCalls,
    };
    await page.evaluate(() => {
      const el = document.getElementById('pilotage-health-title');
      if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 96));
    });
    await page.getByRole('button', { name: 'Approfondir' }).click();
    const alert = page.locator('[role="alert"]');
    await alert.first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(400);
    scenario.alertText = (await alert.first().innerText()).slice(0, 300);
    scenario.indicatorsStillShown = await page
      .getByText('Réservations prises', { exact: true })
      .count();
    await page.evaluate(() => {
      const el = document.querySelector('[role="alert"]');
      if (el)
        window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 160));
    });
    await page.waitForTimeout(300);
    scenario.alertBox = await alert.first().boundingBox();
    await page.screenshot({
      path: path.join(CAPTURES, '56-pilotage-lotd-analytics-erreur-1440x900-dark.png'),
    });
    analyticsError = false;
    await alert
      .first()
      .getByRole('button', { name: /Réessayer/ })
      .click();
    await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
    await page.waitForTimeout(1200);
    const remaining = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="alert"]')).map((el) =>
        el.innerText.slice(0, 200),
      ),
    );
    scenario.recovered = {
      chartsPresent: await page.getByText('Réservations et couverts').count(),
      alertGone: remaining.length === 0,
      remainingAlerts: remaining,
      analyticsCalls,
    };
    await page.evaluate(() => {
      const el = document.getElementById('pilotage-health-deep');
      if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 96));
    });
    await page.waitForTimeout(300);
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      bodyHeight: document.body.scrollHeight,
      heading: document.querySelector('h1')?.textContent?.trim() ?? null,
    }));
    await page.screenshot({
      path: path.join(CAPTURES, '57-pilotage-lotd-analytics-recuperee-1440x900-dark.png'),
    });
    log.scenarios.analyticsError = scenario;
    log.checks.analyticsErrorConsoleErrors = consoleErrors;
    for (const entry of log.captures) {
      if (entry.index === 56) {
        entry.scenario = 'erreur analytics isolée (capture rejouée)';
      }
      if (entry.index === 57) {
        entry.scenario = 'analytics récupéré (capture rejouée)';
        Object.assign(entry, metrics);
      }
    }
    fs.writeFileSync(path.join(PREUVES, 'capture-log-lotd.json'), JSON.stringify(log, null, 2));
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(scenario, null, 1));
    // eslint-disable-next-line no-console
    console.log('consoleErrors', JSON.stringify(consoleErrors));
    await context.close();
  } finally {
    await browser.close();
  }
})();
