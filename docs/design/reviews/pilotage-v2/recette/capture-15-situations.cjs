/**
 * Préparation QA — Pilotage V2 : capture reproductible des situations demandées (§19 du prompt).
 *
 * Sert les fixtures isolées `preuves/lot-e/fixtures/scenarios.json` par interception
 * `/api/proxy/**` (aucune écriture, aucune donnée réelle modifiée). Les appels de layout hors
 * fixtures sont relayés en GET uniquement vers l'API locale :4000.
 *
 * Situations 1 (avant modification) et 8 (confirmation réussie sur données isolées) ne sont pas
 * capturées par ce script : voir `recette/README.md` (captures `captures/avant/` existantes ;
 * base isolée `sokar_lotc_fixture` + script `preuves/lot-c/capture-scenario-lotc.cjs`).
 *
 * Usage :
 *   node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs
 *   node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs --only=2,3,14
 *   node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs --full   # 5 formats × 2 thèmes
 *   node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs --out=/tmp/qa-captures
 *
 * Le script n'écrit jamais dans le dépôt hors du dossier `--out` (défaut : captures/qa-wip).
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
const TZ = 'Europe/Paris';

const EXECUTABLE_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
].filter(Boolean);
const EXECUTABLE = EXECUTABLE_CANDIDATES.find((candidate) => fs.existsSync(candidate));

const args = process.argv.slice(2);
const onlyArg = args.find((arg) => arg.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length).split(',').map(Number) : null;
const full = args.includes('--full');
const outArg = args.find((arg) => arg.startsWith('--out='));
const OUT = outArg
  ? path.resolve(outArg.slice('--out='.length))
  : path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/qa-wip');

const VIEWPORTS_FULL = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x800', width: 1280, height: 800 },
  { name: '820x1180', width: 820, height: 1180 },
  { name: '390x844', width: 390, height: 844 },
  { name: '375x812', width: 375, height: 812 },
];
const VIEWPORTS_DEFAULT = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '390x844', width: 390, height: 844 },
];

function matrixFor(situation) {
  if (full) {
    return VIEWPORTS_FULL.flatMap((viewport) => [
      { viewport, theme: 'dark' },
      { viewport, theme: 'light' },
    ]);
  }
  const desktop = VIEWPORTS_DEFAULT[0];
  const mobile = VIEWPORTS_DEFAULT[1];
  const variants = [
    { viewport: desktop, theme: 'dark' },
    { viewport: desktop, theme: 'light' },
  ];
  if (!situation.desktopOnly) variants.push({ viewport: mobile, theme: 'dark' });
  return variants;
}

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

function handlerFor(page, scenario, options) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const method = req.method();
    if (method !== 'GET') log.network.writes.push(`${method} /${pathname}`);
    log.network.proxyRequests.push(`${method} /${pathname}${url.search}`.slice(0, 180));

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
      const recovering = options.state && options.state.allowRecovery;
      if (error && !(options.failOnceDecisions && key === 'decisions/summary' && recovering)) {
        return route.fulfill({
          status: error.status,
          contentType: 'application/json',
          body: JSON.stringify(error.body),
        });
      }
      const payload =
        options.failOnceDecisions && key === 'decisions/summary' && error && recovering
          ? FIXTURES.scenarios['pendant-diner'].routes['decisions/summary']
          : scenario.routes[key];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
    }

    try {
      const response = await route.fetch({
        url: API + '/' + pathname + url.search,
        headers: req.headers(),
      });
      log.network.external.push(`${response.status()} ${pathname}${url.search}`);
      await route.fulfill({ response });
    } catch {
      await route.fulfill({
        status: 502,
        body: JSON.stringify({ message: 'api locale indisponible' }),
      });
    }
  };
}

async function open(page) {
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#pilotage-title', { timeout: 30000 });
  await page.waitForSelector(
    '[data-day-banner], section[aria-label="Mon restaurant aujourd’hui"] [role="status"]',
    {
      timeout: 30000,
    },
  );
  await page.waitForTimeout(1300);
}

async function scrollToDecision(page) {
  await page.evaluate(() => {
    const title = document.querySelector('#pilotage-primary-decision-title');
    title?.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -96);
  });
  await page.waitForTimeout(300);
}

const SITUATIONS = [
  {
    number: 2,
    slug: 'matin',
    label: 'Matin (Préparer)',
    scenario: 'avant-dejeuner',
  },
  {
    number: 3,
    slug: 'dejeuner-en-cours',
    label: 'Déjeuner en cours (Accompagner)',
    scenario: 'pendant-dejeuner',
  },
  {
    number: 4,
    slug: 'preparation-diner',
    label: 'Préparation du dîner (Anticiper)',
    scenario: 'avant-diner',
  },
  {
    number: 5,
    slug: 'fermeture',
    label: 'Fermeture (Comprendre)',
    scenario: 'restaurant-ferme',
  },
  {
    number: 6,
    slug: 'intervention-principale',
    label: 'Intervention principale',
    scenario: 'pendant-diner',
    action: async (page) => {
      await scrollToDecision(page);
    },
    waitForText: 'Réservation à valider (4 pers.)',
  },
  {
    number: 7,
    slug: 'simulation-reservation',
    label: 'Simulation d’une réservation (Voir l’impact)',
    scenario: 'pendant-diner',
    action: async (page) => {
      await page.getByRole('button', { name: /Voir l’impact/ }).click();
      await page.getByText(/si vous acceptez/).waitFor({ timeout: 10000 });
      await scrollToDecision(page);
    },
  },
  {
    number: 9,
    slug: 'detail-service',
    label: 'Détail d’un service',
    scenario: 'pendant-diner',
    action: async (page) => {
      await page.getByRole('button', { name: /Service 19:00 – 23:00/ }).click();
      await page.getByText('Créneaux d’arrivée').waitFor({ timeout: 10000 });
      await page.evaluate(() => {
        document
          .querySelector('#pilotage-service-detail-svc\\:2026-12-22\\:1')
          ?.scrollIntoView({ block: 'center' });
      });
      await page.waitForTimeout(300);
    },
  },
  {
    number: 10,
    slug: 'journal-activite',
    label: 'Journal d’activité',
    scenario: 'pendant-diner',
    action: async (page) => {
      await page.getByRole('button', { name: 'Journal' }).click();
      await page.getByRole('dialog').waitFor({ timeout: 10000 });
      await page.waitForTimeout(600);
    },
  },
  {
    number: 11,
    slug: 'performances-approfondies',
    label: 'Performances approfondies',
    scenario: 'pendant-diner',
    action: async (page) => {
      await page.getByRole('button', { name: 'Approfondir' }).click();
      await page
        .getByRole('heading', { name: 'Réservations et couverts' })
        .waitFor({ timeout: 15000 });
      await page.waitForTimeout(1800);
      await page.evaluate(() => {
        document
          .querySelector('section[aria-labelledby="pilotage-health-title"]')
          ?.scrollIntoView({ block: 'start' });
      });
      await page.waitForTimeout(400);
    },
  },
  {
    number: 12,
    slug: 'restaurant-sans-activite',
    label: 'Restaurant sans activité',
    scenario: 'aucune-activite',
  },
  {
    number: 13,
    slug: 'journee-tres-chargee',
    label: 'Journée très chargée',
    scenario: 'tres-charge',
  },
  {
    number: 14,
    slug: 'erreur-et-recuperation',
    label: 'État d’erreur et récupération',
    scenario: 'erreur-decisions',
    failOnceDecisions: true,
    action: async (page) => {
      await page.getByText('Impossible de vérifier les décisions').waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
      await scrollToDecision(page);
    },
    then: async (page, state) => {
      state.allowRecovery = true;
      await page.getByRole('button', { name: 'Réessayer' }).click();
      await page.getByText('Réservation à valider (4 pers.)').waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
      await scrollToDecision(page);
    },
  },
  {
    number: 15,
    slug: 'mode-lecture-seule',
    label: 'Mode lecture seule (READ_ONLY)',
    scenario: 'read-only',
  },
];

const log = {
  generatedAt: new Date().toISOString(),
  browser: 'Chromium headless Playwright 1.61.1',
  url: BASE + '/dashboard',
  fixtures: FIXTURES_PATH,
  out: OUT,
  notes: [
    'Situation 1 (avant modification) : réutiliser captures/avant/*.png.',
    'Situation 8 (confirmation sur données isolées) : suivre recette/README.md (base sokar_lotc_fixture + script lot-c).',
  ],
  captures: [],
  network: { proxyRequests: [], external: [], writes: [] },
  checks: {},
};

async function capture(page, situation, viewport, theme, suffix) {
  const name = `${String(situation.number).padStart(2, '0')}-${situation.slug}${suffix || ''}-${viewport.name}-${theme}`;
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    timeControls: document.querySelectorAll(
      'input[type="time"], input[type="date"], input[type="datetime-local"]',
    ).length,
  }));
  log.captures.push({
    name,
    file,
    situation: situation.number,
    scenario: situation.scenario,
    viewport: `${viewport.width}x${viewport.height}`,
    theme,
    scrollWidth: metrics.scrollWidth,
    innerWidth: metrics.innerWidth,
    timeControls: metrics.timeControls,
  });
}

async function runSituation(browser, situation) {
  for (const variant of matrixFor(situation)) {
    const scenario = FIXTURES.scenarios[situation.scenario];
    const context = await browser.newContext({
      viewport: { width: variant.viewport.width, height: variant.viewport.height },
      colorScheme: variant.theme,
      timezoneId: TZ,
    });
    await context.addInitScript((themeValue) => {
      try {
        localStorage.setItem('sokar-dashboard-theme', themeValue);
      } catch {}
    }, variant.theme);
    const page = await context.newPage();
    const state = { allowRecovery: false };
    await page.route(
      '**/api/proxy/**',
      handlerFor(page, scenario, {
        failOnceDecisions: Boolean(situation.failOnceDecisions),
        state,
      }),
    );
    try {
      await open(page);
      if (situation.action) await situation.action(page, state);
      await page.waitForTimeout(350);
      await capture(page, situation, variant.viewport, variant.theme, '');
      if (situation.then) {
        await situation.then(page, state);
        await page.waitForTimeout(350);
        await capture(page, situation, variant.viewport, variant.theme, '-recupere');
      }
    } finally {
      await context.close();
    }
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const launchOptions = { headless: true };
  if (EXECUTABLE) launchOptions.executablePath = EXECUTABLE;
  const browser = await chromium.launch(launchOptions);
  try {
    for (const situation of SITUATIONS) {
      if (only && !only.includes(situation.number)) continue;
      await runSituation(browser, situation);
    }
  } finally {
    await browser.close();
  }
  log.checks.writes = log.network.writes.length;
  log.checks.overflow = log.captures
    .filter((item) => item.scrollWidth !== item.innerWidth)
    .map((item) => item.name);
  log.checks.timeControls = log.captures.reduce((sum, item) => sum + item.timeControls, 0);
  fs.writeFileSync(path.join(OUT, 'capture-log.json'), `${JSON.stringify(log, null, 2)}\n`);
  // eslint-disable-next-line no-console
  console.log(
    `OK ${log.captures.length} captures | écritures=${log.checks.writes} | débordements=${log.checks.overflow.length} | timeControls=${log.checks.timeControls} | dossier=${OUT}`,
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
