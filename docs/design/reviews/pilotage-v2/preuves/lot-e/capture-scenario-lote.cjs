/**
 * Recette navigateur Pilotage V2 — Lot E.
 * Charge les fixtures isolées `preuves/lot-e/fixtures/scenarios.json` et intercepte uniquement
 * `/api/proxy/**` (remplacement des données Pilotage, appels de layout relayés en lecture au
 * backend local :4000). Aucune écriture, aucune donnée réelle modifiée.
 *
 * Commande : node docs/design/reviews/pilotage-v2/preuves/lot-e/capture-scenario-lote.cjs
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const CAPTURES = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/wip');
const PREUVES = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-e');
const FIXTURES = JSON.parse(fs.readFileSync(path.join(PREUVES, 'fixtures/scenarios.json'), 'utf8'));
const API = 'http://127.0.0.1:4000';
const BASE = 'http://localhost:3000';
const EXECUTABLE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DEMO_SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';
const TZ = 'Europe/Paris';

const log = {
  generatedAt: new Date().toISOString(),
  browser: 'Chromium headless Playwright 1.61.1',
  url: BASE + '/dashboard',
  fixtures: 'preuves/lot-e/fixtures/scenarios.json (27 scénarios isolés, aucune PII)',
  captures: [],
  network: { proxyRequests: [], external: [], writes: [], errors: [] },
  checks: {},
};

function matchFixture(scenario, pathname, search) {
  const full = pathname + search;
  const exact = scenario.routes[full];
  if (exact !== undefined || (scenario.errors && scenario.errors[full])) {
    return full;
  }
  if (pathname === 'decisions') {
    if (search.includes('category=ACTION_REQUIRED'))
      return 'decisions?category=ACTION_REQUIRED&limit=10';
    if (search.includes('category=SUGGESTION')) return 'decisions?category=SUGGESTION&limit=3';
  }
  // Repli rétro-compatible du front (`?date=…&serviceId=…`) : on reste sur la fixture, jamais l'API réelle.
  if (pathname === 'dashboard/service-context') return 'dashboard/service-context';
  if (pathname === 'dashboard/stats') return 'dashboard/stats?period=7d';
  if (pathname === 'dashboard/analytics') return 'dashboard/analytics?period=7d';
  return null;
}

function sitesPayload(role) {
  return {
    accountId: 'org_demo',
    activeSiteId: DEMO_SITE,
    sites: [
      {
        id: DEMO_SITE,
        name: 'Carmelo',
        siteStatus: 'ACTIVE',
        isPrimary: true,
        role: role || 'OWNER',
      },
    ],
  };
}

function handlerFor(page, scenario) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const method = req.method();
    log.network.proxyRequests.push(`${method} /${pathname}${url.search}`.slice(0, 180));
    if (method !== 'GET') log.network.writes.push(`${method} /${pathname}`);

    // Rôle simulé : l'en-tête de sélection d'établissement vient de /restaurants/sites.
    if (pathname === 'restaurants/sites' && scenario.role) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sitesPayload(scenario.role)),
      });
    }

    const key = matchFixture(scenario, pathname, url.search);
    if (key) {
      const delay = scenario.delaysMs?.[key];
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const error = scenario.errors?.[key];
      if (error) {
        log.network.external.push(`${error.status} ${pathname}${url.search} (fixture erreur)`);
        return route.fulfill({
          status: error.status,
          contentType: 'application/json',
          body: JSON.stringify(error.body),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(scenario.routes[key]),
      });
    }

    // Appels de layout hors périmètre fixtures : relais lecture seule vers l'API locale.
    try {
      const target = API + '/' + pathname + url.search;
      const response = await route.fetch({ url: target, headers: req.headers() });
      log.network.external.push(`${response.status()} ${pathname}${url.search}`);
      await route.fulfill({ response });
    } catch (error) {
      log.network.errors.push(`${pathname}${url.search}: ${String(error).slice(0, 120)}`);
      await route.fulfill({
        status: 502,
        body: JSON.stringify({ message: 'api locale indisponible' }),
      });
    }
  };
}

async function newPage(browser, viewport, theme, scenario) {
  const context = await browser.newContext({ viewport, colorScheme: theme, timezoneId: TZ });
  await context.addInitScript((themeValue) => {
    try {
      localStorage.setItem('sokar-dashboard-theme', themeValue);
    } catch {}
  }, theme);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200));
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`.slice(0, 200)));
  await page.route('**/api/proxy/**', handlerFor(page, scenario));
  return { context, page, consoleErrors };
}

function dimensions(filePath) {
  try {
    const out = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
      encoding: 'utf8',
    });
    const width = /pixelWidth: (\d+)/.exec(out)?.[1];
    const height = /pixelHeight: (\d+)/.exec(out)?.[1];
    return width && height ? `${width}x${height}` : null;
  } catch {
    return null;
  }
}

let index = 61;
const shotPromises = [];

async function capture(page, scenarioId, name, viewportName, theme, extra = {}) {
  const filename = `${String(index).padStart(2, '0')}-pilotage-lote-${scenarioId}-${name}-${viewportName}-${theme}.png`;
  index += 1;
  const filePath = path.join(CAPTURES, filename);
  await page.screenshot({ path: filePath, fullPage: false });
  const metrics = await page.evaluate(() => {
    const banner = document.querySelector('[data-day-banner]');
    const day = document.querySelector('[data-posture]');
    const text = (sel) => document.querySelector(sel)?.textContent?.trim() ?? null;
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      posture: day?.getAttribute('data-posture') ?? null,
      dayState: day?.getAttribute('data-day-state') ?? null,
      banner: banner?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      headline:
        text('.text-4xl') ?? text('section[aria-label="Mon restaurant aujourd’hui"] .text-2xl'),
      timeControls: document.querySelectorAll(
        'input[type="time"], input[type="date"], input[type="datetime-local"]',
      ).length,
      fixtureText: /fixture|sc[ée]nario de test/i.test(document.body.textContent ?? ''),
      alerts: document.querySelectorAll('[role="alert"]').length,
    };
  });
  const entry = {
    scenario: scenarioId,
    name: filename,
    viewport: page.viewportSize(),
    theme,
    dimensions: dimensions(filePath),
    ...metrics,
    ...extra,
  };
  log.captures.push(entry);
  // eslint-disable-next-line no-console
  console.log(
    `${filename} | ${metrics.dimensions || `${metrics.scrollWidth}/${metrics.innerWidth}`} | ${metrics.posture} ${metrics.headline}`,
  );
  return entry;
}

async function open(page, scenarioId, options = {}) {
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  if (options.skeleton) {
    await page.waitForTimeout(350);
    return;
  }
  if (options.allowRedirect) {
    // Rôle STAFF : le layout existant redirige vers l'accueil service (/dashboard/reservations).
    await page.waitForTimeout(2500);
    return;
  }
  await page.waitForSelector(
    '[data-day-banner], section[aria-label="Mon restaurant aujourd’hui"] [role="status"]',
    {
      timeout: 60000,
    },
  );
  await page.waitForTimeout(options.wait ?? 1300);
}

async function runClient(
  browser,
  scenarioId,
  { viewport, viewportName, theme, wait, after, skeleton, allowRedirect },
) {
  const scenario = FIXTURES.scenarios[scenarioId];
  const { context, page, consoleErrors } = await newPage(browser, viewport, theme, scenario);
  const startIndex = log.network.proxyRequests.length;
  try {
    await open(page, scenarioId, { wait, skeleton, allowRedirect });
    const extra = after ? await after(page) : {};
    if (allowRedirect) {
      extra.finalUrl = page.url();
      extra.pageTitle = await page.title();
    }
    const entry = await capture(
      page,
      scenarioId,
      after ? 'etat' : 'reference',
      viewportName,
      theme,
      {
        consoleErrors: consoleErrors.length,
        ...(consoleErrors.length > 0 ? { consoleErrorTexts: consoleErrors.slice(0, 4) } : {}),
        ...extra,
      },
    );
    return { entry, consoleErrors, requests: log.network.proxyRequests.length - startIndex };
  } finally {
    await context.close();
  }
}

(async () => {
  fs.mkdirSync(CAPTURES, { recursive: true });
  fs.mkdirSync(PREUVES, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true });

  const desktop = { width: 1440, height: 900 };
  const tablet = { width: 820, height: 1180 };
  const mobile = { width: 390, height: 844 };

  // 1) Les 7 contextes de référence — desktop sombre.
  for (const id of [
    'avant-dejeuner',
    'avant-diner',
    'pendant-diner',
    'brasserie-continue',
    'apres-minuit',
    'restaurant-ferme',
    'sans-horaires-fiables',
  ]) {
    await runClient(browser, id, { viewport: desktop, viewportName: '1440x900', theme: 'dark' });
  }
  // 2) Variations thèmes / formats sur les contextes clés.
  await runClient(browser, 'avant-dejeuner', {
    viewport: desktop,
    viewportName: '1440x900',
    theme: 'light',
  });
  await runClient(browser, 'pendant-diner', {
    viewport: mobile,
    viewportName: '390x844',
    theme: 'dark',
  });
  await runClient(browser, 'pendant-diner', {
    viewport: tablet,
    viewportName: '820x1180',
    theme: 'dark',
  });
  await runClient(browser, 'avant-diner', {
    viewport: mobile,
    viewportName: '390x844',
    theme: 'light',
  });

  // 3) États particuliers (desktop sombre, + mobile pour certains).
  for (const id of [
    'tres-charge',
    'une-seule-reservation',
    'aucune-reservation',
    'aucune-activite',
    'journee-complete',
    'nouveau-restaurant',
    'horaires-partiels',
    'donnees-partielles',
    'indicateurs-indisponibles',
    'aucune-decision',
    'demande-validation-humaine',
    'demande-empreinte',
    'empreinte-validee',
    'empreinte-expiree-echouee',
    'erreur-decisions',
    'abonnement',
    'staff',
    'read-only',
  ]) {
    await runClient(browser, id, {
      viewport: desktop,
      viewportName: '1440x900',
      theme: 'dark',
      allowRedirect: id === 'staff',
    });
  }
  await runClient(browser, 'tres-charge', {
    viewport: mobile,
    viewportName: '390x844',
    theme: 'dark',
  });

  // 4) Vérifications d'interaction pendant le service (opportunités atténuées).
  await runClient(browser, 'pendant-diner', {
    viewport: desktop,
    viewportName: '1440x900',
    theme: 'dark',
    after: async (page) => {
      await page.getByRole('button', { name: /Voir l’autre intervention/ }).click();
      await page
        .getByText('Campagne prête : Remplir le service de mardi')
        .waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
      return page.evaluate(() => {
        const suggestion = Array.from(document.querySelectorAll('[data-opportunity-attenuated]'));
        const primary = document
          .querySelector('#pilotage-primary-decision-title')
          ?.closest('article');
        const panel = document.querySelector('#pilotage-other-decisions');
        return {
          suggestionAttenuated: suggestion.length,
          primaryAttenuated: primary?.hasAttribute('data-opportunity-attenuated') ?? false,
          panelText: panel?.textContent?.includes('Opportunités facultatives') ?? false,
          panelActions: panel ? panel.querySelectorAll('a,button').length : 0,
        };
      });
    },
  });

  // 5) Connexion lente : capture du squelette stable avant résolution.
  {
    const scenario = { ...FIXTURES.scenarios['connexion-lente'] };
    const { context, page, consoleErrors } = await newPage(browser, desktop, 'dark', scenario);
    await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
    // Attendre que la page Pilotage soit montée (hors écran de chargement de route) : les 6 requêtes
    // sont encore en attente (1800 ms), on capture donc les squelettes stables de la page.
    await page.waitForSelector('#pilotage-title', { timeout: 30000 });
    await page.waitForTimeout(300);
    const skeleton = await page.evaluate(() => ({
      busyCount: document.querySelectorAll('[aria-busy="true"]').length,
      spinnerCount: document.querySelectorAll('.animate-spin').length,
      timeControls: document.querySelectorAll(
        'input[type="time"], input[type="date"], input[type="datetime-local"]',
      ).length,
    }));
    await capture(page, 'connexion-lente', 'squelette', '1440x900', 'dark', {
      skeleton,
      consoleErrors: consoleErrors.length,
      note: 'capture prise pendant les 1800 ms de latence simulée',
    });
    log.checks.slowSkeleton = skeleton;
    await context.close();
  }

  log.checks.writes = log.network.writes.length;
  log.checks.totalProxyRequests = log.network.proxyRequests.length;
  log.checks.overflow = log.captures
    .filter((c) => c.scrollWidth !== c.innerWidth)
    .map((c) => c.name);
  log.checks.timeControls = log.captures.reduce((sum, c) => sum + (c.timeControls || 0), 0);
  log.checks.fixtureTextLeak = log.captures.filter((c) => c.fixtureText).map((c) => c.name);
  log.checks.consoleErrorCaptures = log.captures
    .filter((c) => (c.consoleErrors || 0) > 0)
    .map((c) => c.name);

  fs.writeFileSync(
    path.join(PREUVES, 'capture-log-lote.json'),
    `${JSON.stringify(log, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(PREUVES, 'captures-dimensions.txt'),
    log.captures
      .map((c) => `${c.name} ${c.dimensions || '?'} ${c.viewport.width}x${c.viewport.height}`)
      .join('\n') + '\n',
  );
  await browser.close();
  // eslint-disable-next-line no-console
  console.log(
    `OK ${log.captures.length} captures | écritures=${log.checks.writes} | débordements=${log.checks.overflow.length} | timeControls=${log.checks.timeControls} | fuiteFixture=${log.checks.fixtureTextLeak.length}`,
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
