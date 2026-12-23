/**
 * QA Pilotage V2 (t_8e6ef88a) — Vérification navigateur réelle des états particuliers (§17).
 * Charge les 27 scénarios de fixtures isolées (interception /api/proxy/**, 0 écriture, relais GET
 * lecture seule vers l'API locale :4000 pour le layout) à 1440×900 sombre, collecte le DOM réel
 * (textes, sections, alertes, cibles, débordement) et capture une preuve par scénario dans
 * `captures/qa-etats/`. Journal : `preuves/qa/04-states-1440.json`.
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/qa-states.cjs
 */
const fs = require('fs');
const path = require('path');

const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const BASE = 'http://localhost:3000';
const API = 'http://127.0.0.1:4000';
const FIXTURES_PATH = path.join(
  ROOT,
  'docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json',
);
const FIXTURES = JSON.parse(fs.readFileSync(FIXTURES_PATH, 'utf8'));
const OUT = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/qa-etats');
const LOG_PATH = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/qa/04-states-1440.json');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));

const log = {
  generatedAt: new Date().toISOString(),
  browser: 'Chromium headless Playwright 1.61.1',
  fixtures: FIXTURES_PATH,
  scenarios: {},
  checks: {},
};

function sitesPayload(role) {
  return {
    accountId: 'org_demo',
    activeSiteId: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
    sites: [
      {
        id: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
        name: 'Carmelo',
        siteStatus: 'ACTIVE',
        isPrimary: true,
        role: role || 'OWNER',
      },
    ],
  };
}

function matchFixture(scenario, pathname, search) {
  const fullKey = pathname + search;
  if (fullKey in scenario.routes || scenario.errors?.[fullKey]) return fullKey;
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

function handlerFor(scenario, net) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const method = req.method();
    net.proxy += 1;
    if (method !== 'GET') net.writes.push(`${method} /${pathname}`);
    if (pathname === 'restaurants/sites' && scenario.role) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sitesPayload(scenario.role)),
      });
    }
    const key = matchFixture(scenario, pathname, url.search);
    if (key) {
      const error = scenario.errors?.[key];
      if (error) {
        return route.fulfill({
          status: error.status,
          contentType: 'application/json',
          body: JSON.stringify(error.body),
        });
      }
      if (scenario.routes[key] !== undefined) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(scenario.routes[key]),
        });
      }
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
  };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    for (const [id, scenario] of Object.entries(FIXTURES.scenarios)) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: 'dark',
        timezoneId: 'Europe/Paris',
      });
      await context.addInitScript(() => {
        try {
          localStorage.setItem('sokar-dashboard-theme', 'dark');
        } catch {}
      });
      const page = await context.newPage();
      const net = { proxy: 0, writes: [] };
      const consoleErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200));
      });
      await page.route('**/api/proxy/**', handlerFor(scenario, net));
      const slow = Boolean(scenario.delaysMs);
      try {
        await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
        if (id === 'staff') {
          await page.waitForURL('**/dashboard/reservations', { timeout: 15000 }).catch(() => {});
        } else {
          await page
            .waitForSelector('#pilotage-title, [data-day-banner]', { timeout: 30000 })
            .catch(() => {});
        }
        await page.waitForTimeout(slow ? 3800 : 1700);
        const shot = path.join(OUT, `${id}-1440x900-dark.png`);
        await page.screenshot({ path: shot });
        const data = await page.evaluate(() => {
          const txt = (el) =>
            el ? (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim() : null;
          const main = document.querySelector('main') ?? document.body;
          const section = (sel) => document.querySelector(sel);
          const buttons = Array.from(main.querySelectorAll('button, a[href], select'))
            .filter((el) => {
              const r = el.getBoundingClientRect();
              const s = getComputedStyle(el);
              return r.width > 0 && r.height > 0 && s.visibility !== 'hidden';
            })
            .map((el) => ({
              label: (el.getAttribute('aria-label') || txt(el) || '').slice(0, 60),
              tag: el.tagName.toLowerCase(),
              w: Math.round(el.getBoundingClientRect().width),
              h: Math.round(el.getBoundingClientRect().height),
            }));
          const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map((el) =>
            txt(el).slice(0, 260),
          );
          return {
            url: location.pathname,
            title: txt(document.querySelector('#pilotage-title')),
            dateLine: txt(
              document
                .querySelector('#pilotage-title')
                ?.parentElement?.parentElement?.querySelector('p'),
            ),
            dayBanner: txt(section('[data-day-banner]')),
            dayState: section('[data-day-banner]')?.getAttribute('data-day-state') ?? null,
            posture: section('[data-day-banner]')?.getAttribute('data-posture') ?? null,
            serviceSection:
              txt(section('section[aria-label="Mon restaurant aujourd’hui"]'))?.slice(0, 900) ??
              null,
            attentionSectionPresent: Boolean(
              section('section[aria-labelledby="pilotage-attention-title"]'),
            ),
            attentionTitle: txt(section('#pilotage-primary-decision-title')),
            attentionText:
              txt(section('section[aria-labelledby="pilotage-attention-title"]'))?.slice(0, 600) ??
              null,
            activityText:
              txt(
                Array.from(document.querySelectorAll('section')).find((s) =>
                  (s.getAttribute('aria-labelledby') ?? '').includes('activity'),
                ),
              ) ?? null,
            healthSection: (() => {
              const h = Array.from(document.querySelectorAll('section')).find((s) =>
                (s.textContent ?? '').includes('La santé de mon restaurant'),
              );
              return txt(h)?.slice(0, 700) ?? null;
            })(),
            alerts,
            lockCards: Array.from(document.querySelectorAll('main'))
              .map((m) => txt(m))
              .join(' ')
              .includes('Voir les formules'),
            buttons,
            timeControls: document.querySelectorAll(
              'input[type="time"], input[type="date"], input[type="datetime-local"]',
            ).length,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            mainText: txt(main).slice(0, 3500),
            fixtureLeak:
              /(scenario|fixture|avant-dejeuner|pendant-diner|tres-charge|aucune-activite|read-only|abonnement|staff)/i.test(
                txt(document.body) ?? '',
              ),
          };
        });
        log.scenarios[id] = {
          label: scenario.label,
          description: scenario.description ?? null,
          screenshot: shot,
          net,
          consoleErrors,
          ...data,
        };
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  log.checks.totalWrites = Object.values(log.scenarios).reduce(
    (s, v) => s + v.net.writes.length,
    0,
  );
  log.checks.overflow = Object.entries(log.scenarios)
    .filter(([, v]) => v.scrollWidth !== v.innerWidth)
    .map(([k]) => k);
  log.checks.timeControls = Object.values(log.scenarios).reduce((s, v) => s + v.timeControls, 0);
  log.checks.fixtureLeak = Object.entries(log.scenarios)
    .filter(([, v]) => v.fixtureLeak && v.url === '/dashboard')
    .map(([k]) => k);
  log.checks.consoleErrorScenarios = Object.entries(log.scenarios)
    .filter(([, v]) => v.consoleErrors.length)
    .map(([k, v]) => ({ id: k, errors: v.consoleErrors.slice(0, 3) }));
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log(
    `STATES OK ${Object.keys(log.scenarios).length} scénarios | écritures=${log.checks.totalWrites} | débordements=${log.checks.overflow.length} | timeControls=${log.checks.timeControls}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
