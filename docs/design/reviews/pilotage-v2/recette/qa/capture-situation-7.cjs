/**
 * QA Pilotage V2 (t_8e6ef88a) — Situation 7 : « Simulation d’une réservation » sur le scénario
 * de fixture isolée `demande-validation-humaine` (34 couverts réservés, demande 8 pers. à 20 h) :
 * vérifie le critère verrouillé lead (34→42 couverts, +8 segments distincts à 20 h, nouveau pic
 * à 20:00 · 12 couverts, hors disponibilité, 0 écriture, Retour exact) et produit les 10 captures
 * 5 viewports × 2 thèmes dans `captures/qa-wip/situation-7/`.
 * Aucune écriture réseau (GET uniquement, interception fixtures).
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/capture-situation-7.cjs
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
const SCENARIO = FIXTURES.scenarios['demande-validation-humaine'];
const OUT = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/qa-wip/situation-7');
const LOG_PATH = path.join(
  ROOT,
  'docs/design/reviews/pilotage-v2/preuves/qa/07-situation-7-log.json',
);
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));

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
  situation: 7,
  scenario: 'demande-validation-humaine',
  fixture: 'preuves/lot-e/fixtures/scenarios.json → demande-validation-humaine',
  captures: [],
  network: { requests: [], writes: [] },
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
        await context.addInitScript((themeValue) => {
          try {
            localStorage.setItem('sokar-dashboard-theme', themeValue);
          } catch {}
        }, theme);
        const page = await context.newPage();
        const consoleErrors = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 180));
        });
        const byVariant = [];
        await page.route('**/api/proxy/**', async (route) => {
          const req = route.request();
          const url = new URL(req.url());
          const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
          const method = req.method();
          byVariant.push({ method, path: `/${pathname}${url.search}` });
          log.network.requests.push(`${method} /${pathname}${url.search}`.slice(0, 160));
          if (method !== 'GET') log.network.writes.push(`${method} /${pathname}${url.search}`);
          if (pathname === 'restaurants/sites') {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(sitesPayload()),
            });
          }
          const key = matchFixture(pathname, url.search);
          if (key && SCENARIO.routes[key] !== undefined) {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(SCENARIO.routes[key]),
            });
          }
          try {
            const response = await route.fetch({
              url: API + '/' + pathname + url.search,
              headers: req.headers(),
            });
            await route.fulfill({ response });
          } catch {
            await route.fulfill({
              status: 502,
              contentType: 'application/json',
              body: JSON.stringify({ message: 'api locale indisponible' }),
            });
          }
        });
        try {
          await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
          await page.getByText('Réservation à valider (8 pers.)').waitFor({ timeout: 60000 });
          await page.waitForTimeout(700);
          const writesBefore = log.network.writes.length;
          await page.getByRole('button', { name: /Voir l’impact/ }).click();
          await page.getByText('42 couverts si vous acceptez').waitFor({ timeout: 10000 });
          await page
            .waitForFunction(
              () => document.querySelectorAll('[data-simulation-segment="true"]').length >= 8,
              null,
              { timeout: 8000 },
            )
            .catch(() => {});
          await page.waitForTimeout(350);
          const checks = await page.evaluate(() => {
            const text = document.body.innerText;
            const slot20 = Array.from(document.querySelectorAll('button[aria-label]')).find((b) =>
              (b.getAttribute('aria-label') ?? '').startsWith('20:00'),
            );
            return {
              title:
                document.querySelector('#pilotage-primary-decision-title')?.textContent?.trim() ??
                null,
              has42: text.includes('42 couverts si vous acceptez'),
              has34Sim: text.includes('34 couverts réservés') && text.includes('+8 en simulation'),
              hasNewPeak: text.includes('Nouveau pic à 20:00') && text.includes('12 couverts'),
              hasNotice: text.includes('hors vérification de disponibilité et de capacité'),
              slot20Label: slot20?.getAttribute('aria-label') ?? null,
              simulatedSegmentsInSlot: slot20
                ? slot20.querySelectorAll('[data-simulation-segment="true"]').length
                : 0,
              simulationSegments: document.querySelectorAll('[data-simulation-segment="true"]')
                .length,
              confirmButton: Array.from(document.querySelectorAll('button')).some(
                (b) => (b.textContent ?? '').trim() === 'Confirmer la réservation',
              ),
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
              timeControls: document.querySelectorAll(
                'input[type="time"], input[type="date"], input[type="datetime-local"]',
              ).length,
            };
          });
          await page.evaluate(() => {
            const title = document.querySelector('#pilotage-primary-decision-title');
            const section = title?.closest('section') ?? title;
            section?.scrollIntoView({ block: 'start' });
            window.scrollBy(0, -96);
          });
          await page.waitForTimeout(350);
          const name = `07-simulation-reservation-${viewport.name}-${theme}`;
          const file = path.join(OUT, `${name}.png`);
          await page.screenshot({ path: file });
          // Retour exact sur la première variante (vérif complète)
          let retour = null;
          if (viewport.name === '1440x900' && theme === 'dark') {
            await page.getByRole('button', { name: 'Retour', exact: true }).click();
            await page.waitForFunction(
              () =>
                document.querySelectorAll('[data-simulation-segment="true"]').length === 0 &&
                !document.body.innerText.includes('42 couverts si vous acceptez'),
              null,
              { timeout: 5000 },
            );
            await page.waitForTimeout(300);
            retour = await page.evaluate(() => ({
              simulationGone: !document.body.innerText.includes('42 couverts si vous acceptez'),
              segments: document.querySelectorAll('[data-simulation-segment="true"]').length,
              focusText: (document.activeElement?.textContent ?? '').trim().slice(0, 60),
            }));
            retour.writesAfterReturn = log.network.writes.length - writesBefore;
          }
          const entry = {
            name,
            file,
            viewport: `${viewport.width}x${viewport.height}`,
            theme,
            writesDuringPreview: log.network.writes.length - writesBefore,
            checks,
            retour,
            consoleErrors,
          };
          log.captures.push(entry);
          log.variants.push({
            ...entry,
            requestCount: byVariant.length,
            nonGet: byVariant.filter((r) => r.method !== 'GET'),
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
    captures: log.captures.length,
    writes: log.network.writes.length,
    allHave42And8: log.captures.every(
      (c) =>
        c.checks.has42 &&
        c.checks.has34Sim &&
        c.checks.hasNewPeak &&
        c.checks.hasNotice &&
        c.checks.simulationSegments === 8 &&
        c.checks.simulatedSegmentsInSlot === 8 &&
        c.checks.slot20Label?.includes('8 couverts en simulation'),
    ),
    overflow: log.captures
      .filter((c) => c.checks.scrollWidth !== c.checks.innerWidth)
      .map((c) => c.name),
    timeControls: log.captures.reduce((s, c) => s + c.checks.timeControls, 0),
    retour: log.variants[0]?.retour ?? null,
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('SITUATION7', JSON.stringify(log.checks));
}

main().catch((error) => {
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  console.error(error);
  process.exit(1);
});
