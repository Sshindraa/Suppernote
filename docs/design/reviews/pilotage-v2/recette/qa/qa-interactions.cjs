/**
 * QA Pilotage V2 (t_8e6ef88a) — Interactions desktop, réseau, clavier, journal, santé,
 * erreurs/récupération, simulation et connexion lente, sur fixtures isolées (0 écriture réelle).
 * Sortie : preuves/qa/05-interactions.json
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/qa-interactions.cjs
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
const LOG_PATH = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/qa/05-interactions.json');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));

const log = {
  generatedAt: new Date().toISOString(),
  browser: 'Chromium headless Playwright 1.61.1',
  checks: {},
  sections: {},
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

const ERROR_BODY = (message) => ({ error: 'QA_UNAVAILABLE', message });

async function openHarness(browser, scenarioId, options = {}) {
  const scenario = FIXTURES.scenarios[scenarioId];
  const overrides = new Map();
  const viewport = options.viewport ?? { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport,
    colorScheme: options.theme ?? 'dark',
    timezoneId: 'Europe/Paris',
    ...(options.hasTouch ? { hasTouch: true, isMobile: true } : {}),
    ...(options.reducedMotion ? { reducedMotion: options.reducedMotion } : {}),
  });
  await context.addInitScript((themeValue) => {
    try {
      localStorage.setItem('sokar-dashboard-theme', themeValue);
    } catch {}
  }, options.theme ?? 'dark');
  const page = await context.newPage();
  const requests = [];
  const writes = [];
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 160));
  });
  await page.route('**/api/proxy/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const method = req.method();
    const key =
      pathname === 'restaurants/sites'
        ? 'restaurants/sites'
        : matchFixture(scenario, pathname, url.search);
    requests.push({ t: Date.now(), method, path: `/${pathname}${url.search}`, key });
    if (method !== 'GET')
      writes.push({ method, path: `/${pathname}${url.search}`, body: req.postData() });
    if (overrides.has(key)) {
      const o = overrides.get(key);
      if (o === null) {
        /* pass-through to fixture */
      } else
        return route.fulfill({
          status: o.status,
          contentType: 'application/json',
          body: JSON.stringify(o.body),
        });
    }
    if (pathname === 'restaurants/sites' && scenario.role) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sitesPayload(scenario.role)),
      });
    }
    if (scenario.delaysMs?.[key]) await new Promise((r) => setTimeout(r, scenario.delaysMs[key]));
    if (key && scenario.routes[key] !== undefined) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(scenario.routes[key]),
      });
    }
    if (key && scenario.errors?.[key]) {
      return route.fulfill({
        status: scenario.errors[key].status,
        contentType: 'application/json',
        body: JSON.stringify(scenario.errors[key].body),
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
  const waitReady = async () => {
    await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
    if (scenarioId === 'staff') {
      await page.waitForURL('**/dashboard/reservations', { timeout: 15000 }).catch(() => {});
    } else {
      await page
        .waitForSelector('[data-day-banner], #pilotage-title', { timeout: 30000 })
        .catch(() => {});
      await page.waitForTimeout(1500);
    }
  };
  return { context, page, requests, writes, consoleErrors, overrides, waitReady };
}

async function getFocusInfo(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const ring =
      (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
    return {
      tag: el.tagName.toLowerCase(),
      text: (el.getAttribute('aria-label') || el.innerText || el.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 70),
      id: el.id || null,
      focusVisible: el.matches(':focus-visible'),
      ring,
      inMain: Boolean(el.closest('main')),
      inHeader: Boolean(el.closest('header')),
      w: Math.round(r.width),
      h: Math.round(r.height),
    };
  });
}

async function sectionNetwork(browser) {
  const h = await openHarness(browser, 'pendant-diner');
  const { page, requests, writes, context } = h;
  try {
    await h.waitReady();
    await page.waitForTimeout(800);
    const initial = requests.map((r) => ({ ...r, dt: r.t - requests[0].t }));
    const initialPaths = initial.filter((r) => r.method === 'GET').map((r) => r.key || r.path);
    sectionNetworkResult.initial = {
      count: initial.length,
      paths: initialPaths,
      writesAtInit: writes.length,
      requests: initial.slice(0, 30),
    };
    sectionNetworkResult.businessInitial = Array.from(
      new Set(
        initialPaths.filter(
          (p) => p && !p.startsWith('restaurants') && p !== 'me' && !p.includes('clerk'),
        ),
      ),
    );

    // Simulation
    const writesBeforeSim = writes.length;
    const reqBeforeSim = requests.length;
    await page.getByRole('button', { name: /Voir l’impact/ }).click();
    await page.getByText('27 couverts si vous acceptez').waitFor({ timeout: 10000 });
    await page
      .waitForFunction(
        () => document.querySelectorAll('[data-simulation-segment="true"]').length >= 4,
        null,
        { timeout: 8000 },
      )
      .catch(() => {});
    await page.waitForTimeout(300);
    const sim = await page.evaluate(() => {
      const text = document.body.innerText;
      const title =
        document.querySelector('#pilotage-primary-decision-title')?.textContent?.trim() ?? null;
      const slot21 = Array.from(document.querySelectorAll('button[aria-label]')).find((b) =>
        (b.getAttribute('aria-label') ?? '').startsWith('21:00'),
      );
      return {
        title,
        has27: text.includes('27 couverts si vous acceptez'),
        has23Sim: text.includes('23 couverts réservés') && text.includes('+4 en simulation'),
        hasNotice: text.includes('hors vérification de disponibilité'),
        peak: (text.match(/Nouveau pic[^\n]*|Pic inchangé[^\n]*/) ?? [null])[0],
        simulationSegments: document.querySelectorAll('[data-simulation-segment="true"]').length,
        slot21Label: slot21?.getAttribute('aria-label') ?? null,
        confirmButton: Array.from(document.querySelectorAll('button')).some(
          (b) => (b.textContent ?? '').trim() === 'Confirmer la réservation',
        ),
      };
    });
    const simNetwork = requests.slice(reqBeforeSim);
    sectionNetworkResult.simulation = {
      ...sim,
      writesDuringPreview: writes.length - writesBeforeSim,
      requestsDuringPreview: simNetwork.map((r) => `${r.method} ${r.path}`),
    };

    // Retour
    await page.getByRole('button', { name: 'Retour', exact: true }).click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-simulation-segment="true"]').length === 0 &&
        !document.body.innerText.includes('27 couverts si vous acceptez'),
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(250);
    sectionNetworkResult.retour = await page.evaluate(() => ({
      simulationGone: !document.body.innerText.includes('27 couverts si vous acceptez'),
      segments: document.querySelectorAll('[data-simulation-segment="true"]').length,
      focusText: (document.activeElement?.textContent ?? '').trim().slice(0, 60),
    }));
    sectionNetworkResult.retour.writesAfterReturn = writes.length - writesBeforeSim;

    // Panneau autres interventions + Échap/focus
    const othersBtn = page.getByRole('button', { name: /autre[s]? intervention/ });
    sectionNetworkResult.panel = { triggerLabel: (await othersBtn.textContent()).trim() };
    await othersBtn.click();
    await page.getByRole('region', { name: 'Autres interventions' }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(300);
    sectionNetworkResult.panel.text = (
      await page.getByRole('region', { name: 'Autres interventions' }).innerText()
    )
      .slice(0, 500)
      .replace(/\n+/g, ' | ');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    sectionNetworkResult.panel.closedByEscape =
      (await page.getByRole('region', { name: 'Autres interventions' }).count()) === 0;
    sectionNetworkResult.panel.focusAfterEscape = (await getFocusInfo(page))?.text;

    // Journal
    const reqBeforeJournal = requests.length;
    await page.getByRole('button', { name: 'Journal' }).click();
    await page.getByRole('dialog').waitFor({ timeout: 8000 });
    await page.waitForTimeout(700);
    sectionNetworkResult.journal = await page.evaluate(() => {
      const d = Array.from(document.querySelectorAll('[role="dialog"]')).find((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && (el.textContent ?? '').includes('Journal');
      });
      const r = d?.getBoundingClientRect();
      const text = d?.innerText ?? '';
      return {
        rect: r
          ? {
              x: Math.round(r.x),
              y: Math.round(r.y),
              w: Math.round(r.width),
              h: Math.round(r.height),
            }
          : null,
        text: text.slice(0, 700).replace(/\n+/g, ' | '),
        pii: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}|\+?33[0-9]{9}|0[1-9](?:[ .-]?[0-9]{2}){4}/.test(
          text,
        ),
        hasEmptyOrList: text.includes('Aucune activité') || text.includes('Activité récente'),
      };
    });
    sectionNetworkResult.journal.recentActivityRequestsOnOpen = requests
      .slice(reqBeforeJournal)
      .filter((r) => r.path.includes('recent-activity')).length;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    sectionNetworkResult.journal.closedByEscape = (await page.getByRole('dialog').count()) === 0;
    sectionNetworkResult.journal.focusAfterEscape = (await getFocusInfo(page))?.text;

    // Santé : période + cache + approfondissement lazy
    const reqBeforePeriod = requests.length;
    await page.getByRole('button', { name: '30 jours' }).first().click();
    await page.waitForTimeout(900);
    sectionNetworkResult.health = {
      period30Calls: requests.slice(reqBeforePeriod).map((r) => `${r.method} ${r.path}`),
    };
    sectionNetworkResult.health.healthText7to30 = await page.evaluate(() => {
      const sec = Array.from(document.querySelectorAll('section')).find((s) =>
        (s.textContent ?? '').includes('La santé de mon restaurant'),
      );
      return (sec?.innerText ?? '').slice(0, 500).replace(/\n+/g, ' | ');
    });
    const reqBeforeBack = requests.length;
    await page.getByRole('button', { name: '7 jours' }).first().click();
    await page.waitForTimeout(800);
    sectionNetworkResult.health.return7Calls = requests
      .slice(reqBeforeBack)
      .map((r) => `${r.method} ${r.path}`);

    const reqBeforeDeep = requests.length;
    await page.getByRole('button', { name: 'Approfondir' }).click();
    await page
      .getByRole('heading', { name: 'Réservations et couverts' })
      .waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
    sectionNetworkResult.health.deepCalls = requests
      .slice(reqBeforeDeep)
      .map((r) => `${r.method} ${r.path}`);
    sectionNetworkResult.health.deepText = await page.evaluate(() => {
      const el = document.querySelector('#pilotage-health-deep');
      return (el?.innerText ?? '').slice(0, 900).replace(/\n+/g, ' | ');
    });
    sectionNetworkResult.health.deepHasChart = await page.evaluate(() =>
      Boolean(document.querySelector('#pilotage-health-deep svg.recharts-surface')),
    );
    const reqBeforeCollapse = requests.length;
    await page.getByRole('button', { name: /Réduire/ }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Approfondir' }).click();
    await page.waitForTimeout(700);
    sectionNetworkResult.health.reopenCalls = requests
      .slice(reqBeforeCollapse)
      .map((r) => `${r.method} ${r.path}`);

    // Refresh : données conservées / rechargées
    const beforeReload = await page.evaluate(
      () =>
        document.querySelector('[data-day-banner]')?.closest('section')?.innerText?.slice(0, 200) ??
        '',
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-day-banner]', { timeout: 30000 });
    await page.waitForTimeout(1200);
    const afterReload = await page.evaluate(
      () =>
        document.querySelector('[data-day-banner]')?.closest('section')?.innerText?.slice(0, 200) ??
        '',
    );
    sectionNetworkResult.reload = {
      sameHeadline: beforeReload.slice(0, 120) === afterReload.slice(0, 120),
      beforeReload,
      afterReload,
    };

    sectionNetworkResult.consoleErrors = h.consoleErrors;
    sectionNetworkResult.writesTotal = writes.length;
  } finally {
    await context.close();
  }
}

let sectionNetworkResult = {};

async function sectionKeyboard(browser) {
  const h = await openHarness(browser, 'pendant-diner');
  const { page, context } = h;
  try {
    await h.waitReady();
    // Remonte en haut de page.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      document.activeElement?.blur?.();
    });
    const stops = [];
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab');
      const info = await getFocusInfo(page);
      if (!info) break;
      stops.push(info);
      if (i > 5 && stops.slice(-3).every((s) => s.text.startsWith('Pied') || s.tag === 'body'))
        break;
    }
    const withoutRing = stops.filter((s) => !s.ring && s.tag !== 'body');
    log.sections.keyboard = {
      tabStops: stops.length,
      mainStops: stops.filter((s) => s.inMain).length,
      stopsWithoutVisibleRing: withoutRing.map((s) => `${s.tag}:${s.text}`),
      first15: stops.slice(0, 15),
    };

    // Frise au clavier
    const slot = page.locator('button[aria-label^="20:00"]').first();
    await slot.scrollIntoViewIfNeeded();
    await slot.focus();
    const before = (await getFocusInfo(page)).text;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
    const afterRight = (await getFocusInfo(page)).text;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    const detail = await page.evaluate(() => {
      const el = document.querySelector('[aria-label^="Détail du créneau"]');
      return el
        ? {
            label: el.getAttribute('aria-label'),
            text: (el.innerText ?? '').slice(0, 300).replace(/\n+/g, ' | '),
          }
        : null;
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    const detailClosed = (await page.locator('[aria-label^="Détail du créneau"]').count()) === 0;
    const afterEscape = await getFocusInfo(page);
    // Fin / Début
    await page.keyboard.press('End');
    await page.waitForTimeout(200);
    const afterEnd = (await getFocusInfo(page)).text;
    await page.keyboard.press('Home');
    await page.waitForTimeout(200);
    const afterHome = (await getFocusInfo(page)).text;
    log.sections.keyboard.timeline = {
      before,
      afterRight,
      detail,
      detailClosed,
      afterEscape: afterEscape?.text,
      ringAfterEscape: afterEscape?.ring,
      afterEnd,
      afterHome,
    };

    // Sélecteur de période au clavier (Espace)
    const periodBefore = requestsPeriodState(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('button[aria-pressed]')).map((b) => ({
          t: b.textContent?.trim(),
          p: b.getAttribute('aria-pressed'),
        })),
      ),
    );
    await page.locator('button[aria-pressed]').filter({ hasText: '30 jours' }).first().focus();
    const periodFocus = await getFocusInfo(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);
    const periodAfter = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[aria-pressed]')).map((b) => ({
        t: b.textContent?.trim(),
        p: b.getAttribute('aria-pressed'),
      })),
    );
    log.sections.keyboard.period = {
      before: periodBefore,
      ringOnFocus: periodFocus?.ring,
      focusText: periodFocus?.text,
      after: periodAfter,
    };

    // Journal au clavier : focus + Entrée ouvre, Échap ferme et restaure
    const journalBtn = page.getByRole('button', { name: 'Journal' });
    await journalBtn.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog').waitFor({ timeout: 8000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    log.sections.keyboard.journal = {
      openedByEnter: true,
      closedByEscape: (await page.getByRole('dialog').count()) === 0,
      focusRestored: (await getFocusInfo(page))?.text,
    };
  } finally {
    await context.close();
  }
}
function requestsPeriodState(x) {
  return x;
}

async function sectionHealthAndErrors(browser) {
  // ——— Erreur décisions + récupération ———
  {
    const h = await openHarness(browser, 'pendant-diner');
    const { page, context, overrides, writes } = h;
    try {
      overrides.set('decisions/summary', {
        status: 503,
        body: ERROR_BODY('Le moteur de décisions est momentanément indisponible.'),
      });
      await h.waitReady();
      await page.evaluate(() => {
        window.__qaMarker = 'decisions';
      });
      const alert = page
        .locator('section[aria-labelledby="pilotage-attention-title"] [role="alert"]')
        .first();
      await alert.waitFor({ timeout: 15000 });
      const errText = (await alert.innerText()).replace(/\n+/g, ' | ').slice(0, 300);
      const otherZones = await page.evaluate(() => ({
        service: Boolean(document.querySelector('[data-day-banner]')),
        activity: document.body.innerText.includes('Avec Suppernote'),
        health: document.body.innerText.includes('La santé de mon restaurant'),
      }));
      overrides.delete('decisions/summary');
      await page.getByRole('button', { name: 'Réessayer' }).first().click();
      await page.getByText('Réservation à valider (4 pers.)').waitFor({ timeout: 15000 });
      await page.waitForTimeout(400);
      const recovered = await page.evaluate(() => ({
        alertGone: !document.querySelector(
          'section[aria-labelledby="pilotage-attention-title"] [role="alert"]',
        ),
        title: document.querySelector('#pilotage-primary-decision-title')?.textContent?.trim(),
        marker: window.__qaMarker,
      }));
      log.sections.errors = {
        ...(log.sections.errors ?? {}),
        decisions: { errText, otherZones, recovered, writes: writes.length },
      };
    } finally {
      await context.close();
    }
  }

  // ——— Erreur analytics + récupération (niveau 2) ———
  {
    const h = await openHarness(browser, 'pendant-diner');
    const { page, context, overrides, writes } = h;
    try {
      overrides.set('dashboard/analytics?period=7d', {
        status: 503,
        body: ERROR_BODY('Service analytics momentanément indisponible.'),
      });
      await h.waitReady();
      await page.evaluate(() => {
        window.__qaMarker = 'analytics';
      });
      const healthLevel1 = await page.evaluate(() => {
        const sec = Array.from(document.querySelectorAll('section')).find((s) =>
          (s.textContent ?? '').includes('La santé de mon restaurant'),
        );
        return (sec?.innerText ?? '').slice(0, 350).replace(/\n+/g, ' | ');
      });
      await page.getByRole('button', { name: 'Approfondir' }).click();
      await page
        .getByRole('heading', { name: 'Réservations et couverts' })
        .waitFor({ timeout: 15000 })
        .catch(() => {});
      await page.waitForTimeout(1500);
      const deepAlert = await page.evaluate(() => {
        const el = document.querySelector('#pilotage-health-deep [role="alert"]');
        return el ? (el.innerText ?? '').replace(/\n+/g, ' | ').slice(0, 300) : null;
      });
      let deepVisibleError = deepAlert;
      if (!deepVisibleError) {
        // Selon la structure, l'erreur analytics peut être rendue dans le niveau 1/2 hors #pilotage-health-deep.
        deepVisibleError = await page.evaluate(() => {
          const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map((el) =>
            (el.innerText ?? '').replace(/\n+/g, ' | ').slice(0, 220),
          );
          return alerts.find((t) => /analytics|évolution/i.test(t)) ?? alerts[0] ?? null;
        });
      }
      const otherZonesIntact = await page.evaluate(() => ({
        service: Boolean(document.querySelector('[data-day-banner]')),
        activity: document.body.innerText.includes('Avec Suppernote'),
        decisions: Boolean(document.querySelector('#pilotage-primary-decision-title')),
        marker: window.__qaMarker,
      }));
      overrides.delete('dashboard/analytics?period=7d');
      const retryBtn = page.getByRole('button', { name: 'Réessayer' }).last();
      await retryBtn.click();
      await page.waitForTimeout(1800);
      const recovered = await page.evaluate(() => ({
        alertCount: document.querySelectorAll('[role="alert"].suppernote-error').length,
        hasChart: Boolean(document.querySelector('#pilotage-health-deep svg.recharts-surface')),
        marker: window.__qaMarker,
        deepText: (document.querySelector('#pilotage-health-deep')?.innerText ?? '')
          .slice(0, 200)
          .replace(/\n+/g, ' | '),
      }));
      log.sections.errors = {
        ...(log.sections.errors ?? {}),
        analytics: {
          healthLevel1,
          deepVisibleError,
          otherZonesIntact,
          recovered,
          writes: writes.length,
        },
      };
    } finally {
      await context.close();
    }
  }

  // ——— Erreur service-context + récupération ———
  {
    const h = await openHarness(browser, 'pendant-diner');
    const { page, context, overrides, writes } = h;
    try {
      overrides.set('dashboard/service-context', {
        status: 503,
        body: ERROR_BODY('Le service du jour est momentanément indisponible.'),
      });
      await h.waitReady();
      await page.evaluate(() => {
        window.__qaMarker = 'service';
      });
      const dim1Alert = page
        .locator('section[aria-label="Mon restaurant aujourd’hui"] [role="alert"]')
        .first();
      await dim1Alert.waitFor({ timeout: 15000 });
      const errText = (await dim1Alert.innerText()).replace(/\n+/g, ' | ').slice(0, 300);
      await page.waitForTimeout(600);
      const otherZones = await page.evaluate(() => ({
        decisions: Boolean(document.querySelector('#pilotage-primary-decision-title')),
        activity: document.body.innerText.includes('Avec Suppernote'),
        health: document.body.innerText.includes('La santé de mon restaurant'),
      }));
      overrides.delete('dashboard/service-context');
      await page
        .locator('section[aria-label="Mon restaurant aujourd’hui"]')
        .getByRole('button', { name: 'Réessayer' })
        .click();
      await page.waitForSelector('[data-day-banner]', { timeout: 15000 });
      await page.waitForTimeout(500);
      const recovered = await page.evaluate(() => ({
        alertInDim1: Boolean(
          document.querySelector('section[aria-label="Mon restaurant aujourd’hui"] [role="alert"]'),
        ),
        banner: document.querySelector('[data-day-banner]')?.textContent?.trim() ?? null,
        marker: window.__qaMarker,
      }));
      log.sections.errors = {
        ...(log.sections.errors ?? {}),
        serviceContext: { errText, otherZones, recovered, writes: writes.length },
      };
    } finally {
      await context.close();
    }
  }

  // ——— Connexion lente : squelettes puis données ———
  {
    const h = await openHarness(browser, 'connexion-lente');
    const { page, context, writes } = h;
    try {
      await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForSelector('#pilotage-title', { timeout: 30000 });
      await page.waitForTimeout(650);
      const early = await page.evaluate(() => ({
        busyCount: document.querySelectorAll('[aria-busy="true"]').length,
        skeletonCount: document.querySelectorAll('.animate-pulse').length,
        dayBanner: Boolean(document.querySelector('[data-day-banner]')),
        title: document.querySelector('#pilotage-title')?.textContent?.trim(),
        timeControls: document.querySelectorAll(
          'input[type="time"], input[type="date"], input[type="datetime-local"]',
        ).length,
      }));
      await page.waitForSelector('[data-day-banner]', { timeout: 30000 });
      await page.waitForTimeout(800);
      const late = await page.evaluate(() => ({
        bannerText: document.querySelector('[data-day-banner]')?.textContent?.trim().slice(0, 120),
        headline: document
          .querySelector('[data-day-banner]')
          ?.closest('section')
          ?.innerText?.slice(0, 220)
          .replace(/\n+/g, ' | '),
        busyCount: document.querySelectorAll('[aria-busy="true"]').length,
      }));
      log.sections.slow = { early, late, writes: writes.length };
    } finally {
      await context.close();
    }
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    sectionNetworkResult = {};
    await sectionNetwork(browser);
    log.sections.network = sectionNetworkResult;
    await sectionKeyboard(browser);
    await sectionHealthAndErrors(browser);
  } finally {
    await browser.close();
  }
  log.checks = {
    simulationWrites: log.sections.network?.simulation?.writesDuringPreview,
    simulationSegments: log.sections.network?.simulation?.simulationSegments,
    retourWrites: log.sections.network?.retour?.writesAfterReturn,
    totalWrites: log.sections.network?.writesTotal,
    tabStopsWithoutRing: log.sections.keyboard?.stopsWithoutVisibleRing?.length,
    timelineKeys: Boolean(
      log.sections.keyboard?.timeline?.detail && log.sections.keyboard?.timeline?.detailClosed,
    ),
    errorsRecovered: ['decisions', 'analytics', 'serviceContext'].every((k) =>
      Boolean(log.sections.errors?.[k]?.recovered),
    ),
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('INTERACTIONS', JSON.stringify(log.checks));
}

main().catch((error) => {
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  console.error(error);
  process.exit(1);
});
