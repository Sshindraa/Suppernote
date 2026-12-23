/**
 * QA Pilotage V2 (t_8e6ef88a) — Situation 14 : « État d'erreur et récupération ».
 * Reproduit l'erreur décisions (503 sur decisions/summary, scénario fixture `erreur-decisions`)
 * puis la récupération via Réessayer (synthèse saine du scénario `pendant-diner`).
 *
 * Correctif QA par rapport au script générique : en état d'erreur, le titre de décision
 * `#pilotage-primary-decision-title` n'existe pas ; le script générique ne défilait donc pas et
 * la capture montrait le haut de page. Ici on défile sur la section « Ce qui mérite mon attention »
 * (où se trouve l'alerte + Réessayer) avant la capture d'erreur, puis sur le titre restauré
 * après récupération.
 *
 * 10 captures erreur + 10 captures récupération (5 viewports × 2 thèmes), 0 écriture.
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/capture-situation-14.cjs
 */
const fs = require('fs');
const path = require('path');
const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const BASE = 'http://localhost:3000';
const API = 'http://127.0.0.1:4000';
const FIXTURES = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json'),
    'utf8',
  ),
);
const SCENARIO = FIXTURES.scenarios['erreur-decisions'];
const HEALTHY_SUMMARY = FIXTURES.scenarios['pendant-diner'].routes['decisions/summary'];
const OUT = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/qa-wip/situation-14');
const LOG_PATH = path.join(
  ROOT,
  'docs/design/reviews/pilotage-v2/preuves/qa/11-situation-14-log.json',
);
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((c) => fs.existsSync(c));

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x800', width: 1280, height: 800 },
  { name: '820x1180', width: 820, height: 1180 },
  { name: '390x844', width: 390, height: 844 },
  { name: '375x812', width: 375, height: 812 },
];
const THEMES = ['dark', 'light'];

function sitesPayload() {
  return {
    accountId: 'org_demo',
    activeSiteId: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
    sites: [
      {
        id: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
        name: 'Carmelo',
        siteStatus: 'ACTIVE',
        isPrimary: true,
        role: 'OWNER',
      },
    ],
  };
}
function matchFixture(pathname, search) {
  const fullKey = pathname + search;
  if (fullKey in SCENARIO.routes || SCENARIO.errors?.[fullKey]) return fullKey;
  if (pathname === 'decisions') {
    if (search.includes('category=ACTION_REQUIRED'))
      return 'decisions?category=ACTION_REQUIRED&limit=10';
    if (search.includes('category=SUGGESTION')) return 'decisions?category=SUGGESTION&limit=3';
  }
  if (pathname === 'dashboard/service-context') return 'dashboard/service-context';
  if (pathname === 'dashboard/stats') return 'dashboard/stats?period=7d';
  if (pathname === 'dashboard/analytics') return 'dashboard/analytics?period=7d';
  return null;
}
const log = {
  generatedAt: new Date().toISOString(),
  situation: 14,
  scenario: 'erreur-decisions',
  captures: [],
  variants: [],
  checks: {},
};

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          colorScheme: theme,
          timezoneId: 'Europe/Paris',
        });
        await context.addInitScript((t) => {
          try {
            localStorage.setItem('sokar-dashboard-theme', t);
          } catch {}
        }, theme);
        const page = await context.newPage();
        const state = { allowRecovery: false };
        const consoleErrors = [];
        const writes = [];
        page.on('console', (m) => {
          if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160));
        });
        await page.route('**/api/proxy/**', async (route) => {
          const req = route.request();
          const url = new URL(req.url());
          const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
          if (req.method() !== 'GET') writes.push(`${req.method()} /${pathname}`);
          if (pathname === 'restaurants/sites')
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(sitesPayload()),
            });
          const key = matchFixture(pathname, url.search);
          if (key === 'decisions/summary') {
            if (state.allowRecovery)
              return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(HEALTHY_SUMMARY),
              });
            return route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify(SCENARIO.errors['decisions/summary'].body),
            });
          }
          if (key && SCENARIO.routes[key] !== undefined)
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(SCENARIO.routes[key]),
            });
          if (key && SCENARIO.errors?.[key])
            return route.fulfill({
              status: SCENARIO.errors[key].status,
              contentType: 'application/json',
              body: JSON.stringify(SCENARIO.errors[key].body),
            });
          try {
            const response = await route.fetch({
              url: API + '/' + pathname + url.search,
              headers: req.headers(),
            });
            await route.fulfill({ response });
          } catch {
            await route.fulfill({ status: 502, body: '{}' });
          }
        });
        try {
          await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
          await page.getByText('Impossible de vérifier les décisions').waitFor({ timeout: 60000 });
          await page.waitForTimeout(500);
          await page.evaluate(() => {
            const sec =
              document.querySelector('section[aria-labelledby="pilotage-attention-title"]') ??
              document.querySelector('[role="alert"].suppernote-error');
            sec?.scrollIntoView({ block: 'start' });
            window.scrollBy(0, -96);
          });
          await page.waitForTimeout(350);
          const errorChecks = await page.evaluate(() => {
            const alert = document.querySelector('[role="alert"].suppernote-error');
            const sec = document.querySelector(
              'section[aria-labelledby="pilotage-attention-title"]',
            );
            const r = alert?.getBoundingClientRect();
            return {
              alertText: alert?.innerText?.replace(/\n+/g, ' | ').slice(0, 220) ?? null,
              alertInViewport: r ? r.top >= 0 && r.bottom <= window.innerHeight : false,
              alertRect: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom) } : null,
              scrollY: Math.round(window.scrollY),
              otherZones: {
                service: Boolean(document.querySelector('[data-day-banner]')),
                activity: document.body.innerText.includes('Avec Suppernote'),
                health: document.body.innerText.includes('La santé de mon restaurant'),
              },
              alertCount: document.querySelectorAll('[role="alert"].suppernote-error').length,
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
              timeControls: document.querySelectorAll(
                'input[type="time"], input[type="date"], input[type="datetime-local"]',
              ).length,
            };
          });
          const name = `14-erreur-et-recuperation-${viewport.name}-${theme}`;
          await page.screenshot({ path: path.join(OUT, `${name}.png`) });
          log.captures.push({
            name,
            state: 'error',
            viewport: `${viewport.width}x${viewport.height}`,
            theme,
            ...errorChecks,
          });

          state.allowRecovery = true;
          await page.getByRole('button', { name: 'Réessayer' }).first().click();
          await page.getByText('Réservation à valider (4 pers.)').waitFor({ timeout: 15000 });
          await page.waitForTimeout(500);
          await page.evaluate(() => {
            const title = document.querySelector('#pilotage-primary-decision-title');
            const sec =
              title?.closest('section') ??
              document.querySelector('section[aria-labelledby="pilotage-attention-title"]');
            sec?.scrollIntoView({ block: 'start' });
            window.scrollBy(0, -96);
          });
          await page.waitForTimeout(350);
          const recoveredChecks = await page.evaluate(() => ({
            alertGone: !document.querySelector('[role="alert"].suppernote-error'),
            title:
              document.querySelector('#pilotage-primary-decision-title')?.textContent?.trim() ??
              null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          const recName = `14-erreur-et-recuperation-recupere-${viewport.name}-${theme}`;
          await page.screenshot({ path: path.join(OUT, `${recName}.png`) });
          log.captures.push({
            name: recName,
            state: 'recovered',
            viewport: `${viewport.width}x${viewport.height}`,
            theme,
            ...recoveredChecks,
          });
          log.variants.push({
            variant: `${viewport.name}-${theme}`,
            errorChecks,
            recoveredChecks,
            writes: writes.length,
            consoleErrors: consoleErrors.slice(0, 2),
          });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  log.checks = {
    errorCaptures: log.captures.filter((c) => c.state === 'error').length,
    recoveredCaptures: log.captures.filter((c) => c.state === 'recovered').length,
    allErrorsVisible: log.captures
      .filter((c) => c.state === 'error')
      .every(
        (c) =>
          c.alertInViewport &&
          c.alertText &&
          c.alertText.includes('Impossible de vérifier les décisions'),
      ),
    allRecovered: log.captures
      .filter((c) => c.state === 'recovered')
      .every((c) => c.alertGone && c.title === 'Réservation à valider (4 pers.)'),
    writes: log.variants.reduce((s, v) => s + v.writes, 0),
    overflow: log.captures.filter((c) => c.scrollWidth !== c.innerWidth).map((c) => c.name),
    timeControls: log.captures.reduce((s, c) => s + (c.timeControls ?? 0), 0),
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('SITUATION14', JSON.stringify(log.checks));
}

main().catch((e) => {
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  console.error(e);
  process.exit(1);
});
