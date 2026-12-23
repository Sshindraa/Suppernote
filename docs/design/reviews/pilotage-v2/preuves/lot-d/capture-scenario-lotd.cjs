const fs = require('fs');
const path = require('path');

const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const CAPTURES = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/wip');
const PREUVES = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-d');
fs.mkdirSync(CAPTURES, { recursive: true });
fs.mkdirSync(PREUVES, { recursive: true });

const API = 'http://127.0.0.1:4100';
const BASE = 'http://localhost:3000';
const EXECUTABLE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';

const EMPTY_PERFORMANCE = {
  period: {
    key: 'today',
    from: '2026-12-20T23:00:00.000Z',
    to: '2026-12-21T23:00:00.000Z',
    timeZone: 'Europe/Paris',
    dayCount: 1,
    todayKey: '2026-12-21',
  },
  summary: {
    callsReceived: 0,
    linkedReservations: 0,
    confirmedReservations: 0,
    confirmedCovers: 0,
    cancelledReservations: 0,
    estimatedRevenue: null,
    estimatedRevenuePartial: false,
    missingEstimateCount: 0,
    conversionRate: null,
    conversionRateAfterCancellation: null,
  },
  comparison: {
    available: false,
    partialPeriod: true,
    callsPct: null,
    linkedReservationsPct: null,
    conversionRatePts: null,
    estimatedRevenuePct: null,
  },
  previousSummary: null,
  series: { granularity: 'hour', points: [] },
  byIntent: [],
  byResult: [],
  heatmap: { cells: [], max: 0, totalCalls: 0 },
  activity: {
    totalDurationSec: null,
    averageDurationSec: null,
    transferredCalls: 0,
    messagesLeft: 0,
    afterHoursCalls: null,
  },
  meta: {
    allTimeCalls: 0,
    timeZone: 'Europe/Paris',
    todayKey: '2026-12-21',
    yesterdayKey: '2026-12-20',
  },
};

const log = {
  generatedAt: new Date().toISOString(),
  browser: 'Chromium headless Playwright 1.61.1',
  url: BASE + '/dashboard',
  api: API + ' (base isolée sokar_lotd_fixture, PG17 5433, seed Lot C + seed Lot D)',
  captures: [],
  network: { proxyRequests: [], responseStatuses: [], writes: [] },
  checks: {},
  scenarios: {},
};

const overrides = { analyticsError: false, statsError: false, emptyActivity: false };

function proxyHandler(page) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy/, '');
    const method = req.method();
    log.network.proxyRequests.push(`${method} ${pathname}${url.search}`.slice(0, 200));
    if (method !== 'GET') {
      log.network.writes.push(`${method} ${pathname}`);
    }
    if (overrides.analyticsError && pathname === '/dashboard/analytics') {
      log.network.responseStatuses.push(`503 ${pathname}${url.search} (override analytics)`);
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Service analytics momentanément indisponible.',
          code: 'ANALYTICS_UNAVAILABLE',
        }),
      });
    }
    if (overrides.statsError && pathname === '/dashboard/stats') {
      log.network.responseStatuses.push(`503 ${pathname}${url.search} (override stats)`);
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Le service des statistiques est momentanément indisponible.',
          code: 'STATS_UNAVAILABLE',
        }),
      });
    }
    if (overrides.emptyActivity && pathname === '/calls/performance') {
      log.network.responseStatuses.push(`200 ${pathname}${url.search} (override vide)`);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(EMPTY_PERFORMANCE),
      });
    }
    if (overrides.emptyActivity && pathname === '/dashboard/recent-activity') {
      log.network.responseStatuses.push(`200 ${pathname}${url.search} (override vide)`);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ reservations: [], calls: [] }),
      });
    }
    const target = API + pathname + url.search;
    try {
      const response = await route.fetch({ url: target });
      log.network.responseStatuses.push(`${response.status()} ${pathname}${url.search}`);
      await route.fulfill({ response });
    } catch (error) {
      await route.fulfill({ status: 502, body: JSON.stringify({ message: 'fixture api down' }) });
    }
  };
}

async function newPage(browser, viewport, theme) {
  const context = await browser.newContext({ viewport, colorScheme: theme });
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
  await page.route('**/api/proxy/**', proxyHandler(page));
  return { context, page, consoleErrors };
}

function countReq(prefix) {
  return log.network.proxyRequests.filter((entry) => entry.includes(' /' + prefix)).length;
}

function mark() {
  return log.network.proxyRequests.length;
}

function countSince(start, prefix) {
  return log.network.proxyRequests.slice(start).filter((entry) => entry.includes(' /' + prefix))
    .length;
}

async function capture(page, index, name, record) {
  const filename = `${String(index).padStart(2, '0')}-${name}.png`;
  const filePath = path.join(CAPTURES, filename);
  await page.screenshot({ path: filePath });
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyHeight: document.body.scrollHeight,
    heading: document.querySelector('h1')?.textContent?.trim() ?? null,
  }));
  const entry = {
    index,
    name: filename,
    path: filePath,
    viewport: page.viewportSize(),
    ...metrics,
    ...record,
  };
  log.captures.push(entry);
  // eslint-disable-next-line no-console
  console.log(`${filename} | ${metrics.scrollWidth}/${metrics.innerWidth}`);
  return entry;
}

async function openDashboard(page, readyText = 'Réservations prises') {
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.getByText(readyText).first().waitFor({ timeout: 60000 });
  // Laisse le serveur de dev stabiliser le premier rendu (compilation/HMR) avant toute mesure.
  await page.waitForTimeout(1500);
}

async function scrollToId(page, id) {
  await page.evaluate((targetId) => {
    const el = document.getElementById(targetId);
    if (el) {
      // Décale sous le sélecteur d'espaces fixe (h-12 + top-3) pour ne masquer aucun titre.
      const top = el.getBoundingClientRect().top + window.scrollY - 96;
      window.scrollTo(0, Math.max(0, top));
    }
  }, id);
  await page.waitForTimeout(250);
}

async function scrollToText(page, text) {
  await page.evaluate((targetText) => {
    const el = Array.from(document.querySelectorAll('h2,h3,p,summary')).find((node) =>
      (node.textContent ?? '').includes(targetText),
    );
    if (el) {
      const top = el.getBoundingClientRect().top + window.scrollY - 96;
      window.scrollTo(0, Math.max(0, top));
    }
  }, text);
  await page.waitForTimeout(250);
}

async function measureLayout(page) {
  return page.evaluate(() => {
    const nav = document.querySelector(
      'nav[aria-label="Navigation principale"], nav[aria-label="Navigation Salle"]',
    );
    const main = document.querySelector('main');
    const navStyle = nav ? getComputedStyle(nav) : null;
    const visible =
      nav && navStyle && navStyle.display !== 'none' && nav.getBoundingClientRect().height > 0;
    const amounts = Array.from(
      document.querySelectorAll(
        'section[aria-labelledby="pilotage-health-title"] dd span, section[aria-labelledby="pilotage-health-title"] dd',
      ),
    )
      .filter((el) => (el.textContent ?? '').includes('€'))
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          text: el.textContent.trim(),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          clippedHorizontally: rect.right > window.innerWidth + 1 || rect.left < -1,
        };
      });
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      mainBottom: main ? Math.round(main.getBoundingClientRect().bottom) : null,
      navTop: visible ? Math.round(nav.getBoundingClientRect().top) : null,
      navVisible: Boolean(visible),
      overlap: Boolean(
        visible &&
        main &&
        main.getBoundingClientRect().bottom > nav.getBoundingClientRect().top + 1,
      ),
      amounts,
    };
  });
}

async function measureTargets(page) {
  return page.evaluate(() => {
    const labels = ['Journal', 'Approfondir', 'Actualiser'];
    const out = {};
    for (const label of labels) {
      const button = Array.from(document.querySelectorAll('button')).find((el) =>
        (el.textContent ?? '').trim().includes(label),
      );
      if (button) {
        const rect = button.getBoundingClientRect();
        out[label] = { height: Math.round(rect.height), width: Math.round(rect.width) };
      }
    }
    const select = document.querySelector('select[aria-label="Période d’analyse"]');
    if (select) out.select = { height: Math.round(select.getBoundingClientRect().height) };
    const info = document.querySelector(
      'button[aria-label="Comprendre la santé de mon restaurant"]',
    );
    if (info) out.infoSante = { height: Math.round(info.getBoundingClientRect().height) };
    const journalInfo = document.querySelector(
      'button[aria-label="Comprendre la synthèse Avec Suppernote"]',
    );
    if (journalInfo)
      out.infoSuppernote = { height: Math.round(journalInfo.getBoundingClientRect().height) };
    return out;
  });
}

async function scrollToBottom(page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
}

async function journalInfo(page) {
  const dialog = page.getByRole('dialog', { name: 'Journal' });
  const box = await dialog.boundingBox();
  return {
    open: true,
    box: box
      ? {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        }
      : null,
    text: (await dialog.innerText()).slice(0, 1200),
    piiFree: !/Fixture Lot D|\+33|customerName|customerPhone/i.test(await dialog.innerText()),
  };
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: EXECUTABLE });
  try {
    // ——— Desktop 1440x900 sombre : scénario complet ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 1440, height: 900 },
        'dark',
      );
      await openDashboard(page);
      log.scenarios.desktopDark = {
        initialRequests: [...log.network.proxyRequests],
        lazyBeforeExpand: {
          callsPerformance7d: countReq('calls/performance?periode=7d'),
          emptySlots: countReq('dashboard/empty-slots'),
          noShow: countReq('dashboard/no-show-stats'),
          callsPerformanceToday: countReq('calls/performance?periode=today'),
          recentActivity: countReq('dashboard/recent-activity?limit=10'),
        },
        activityText: await page
          .locator('section[aria-labelledby="pilotage-suppernote-title"]')
          .innerText()
          .then((t) => t.slice(0, 700)),
        healthText: await page
          .locator('section[aria-labelledby="pilotage-health-title"]')
          .innerText()
          .then((t) => t.slice(0, 700)),
      };
      log.scenarios.desktopDark.forbiddenAttribution =
        /grâce à Suppernote|obtenu grâce|récupéré|économis|revenu/i.test(
          await page.locator('section[aria-labelledby="pilotage-suppernote-title"]').innerText(),
        );
      log.scenarios.desktopDark.piiInSections =
        /Fixture Lot D Téléphone|Fixture Lot D Google|Fixture Lot D Équipe|\+33/.test(
          await page.locator('section[aria-labelledby="pilotage-suppernote-title"]').innerText(),
        );
      await scrollToId(page, 'pilotage-suppernote-title');
      await capture(page, 31, 'pilotage-lotd-dim3-1440x900-dark', {
        scenario: 'Avec Suppernote + santé niveau 1',
      });

      await scrollToId(page, 'pilotage-health-title');
      await capture(page, 32, 'pilotage-lotd-dim4-synthese-1440x900-dark', {
        scenario: 'Santé niveau 1',
      });

      // Journal desktop (Sheet latéral), Échap + focus rendu
      const journalTrigger = page.getByRole('button', { name: 'Journal' });
      await journalTrigger.scrollIntoViewIfNeeded();
      await journalTrigger.click();
      const dialog = page.getByRole('dialog', { name: 'Journal' });
      await dialog.waitFor({ timeout: 15000 });
      await page.waitForTimeout(500);
      const recentBefore = countReq('dashboard/recent-activity?limit=10');
      log.scenarios.desktopDark.journal = {
        ...(await journalInfo(page)),
        recentRequestsAfterOpen: recentBefore,
      };
      await capture(page, 33, 'pilotage-lotd-journal-1440x900-dark', {
        scenario: 'Journal Sheet desktop',
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      log.scenarios.desktopDark.journalClosed = {
        closed: (await page.getByRole('dialog', { name: 'Journal' }).count()) === 0,
        focusText: await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''),
      };

      // Changement de période : 30 jours (1 fetch), puis retour 7 jours (cache)
      await scrollToId(page, 'pilotage-health-title');
      const periodMark = mark();
      await page.getByRole('button', { name: '30 jours' }).click();
      await page.getByText('Activité · 30 derniers jours').waitFor({ timeout: 15000 });
      await page.waitForTimeout(300);
      log.scenarios.period = {
        stats30d: countSince(periodMark, 'dashboard/stats?period=30d'),
        analytics30d: countSince(periodMark, 'dashboard/analytics?period=30d'),
        text30d: (
          await page.locator('section[aria-labelledby="pilotage-health-title"]').innerText()
        ).slice(0, 400),
      };
      await capture(page, 34, 'pilotage-lotd-periode-30j-1440x900-dark', {
        scenario: 'Santé période 30 jours',
      });
      const backMark = mark();
      await page.getByRole('button', { name: '7 jours' }).click();
      await page.getByText('Activité · 7 derniers jours').waitFor({ timeout: 15000 });
      await page.waitForTimeout(300);
      log.scenarios.period.afterReturn = {
        stats7d: countSince(backMark, 'dashboard/stats?period=7d'),
        analytics7d: countSince(backMark, 'dashboard/analytics?period=7d'),
        stats30d: countSince(backMark, 'dashboard/stats?period=30d'),
        analytics30d: countSince(backMark, 'dashboard/analytics?period=30d'),
      };

      // Approfondir : lazy, aria-expanded, contenu complet réutilisé
      const deepToggle = page.locator('button[aria-controls="pilotage-health-deep"]');
      const deepMark = mark();
      log.scenarios.deepDive = {
        ariaExpandedBefore: await deepToggle.getAttribute('aria-expanded'),
        ariaControls: await deepToggle.getAttribute('aria-controls'),
        hiddenBefore: await page.evaluate(() =>
          document.getElementById('pilotage-health-deep')?.hasAttribute('hidden'),
        ),
      };
      await deepToggle.click();
      await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
      await page.getByText('Appels et conversion').waitFor({ timeout: 30000 });
      await page.evaluate(() => document.getElementById('empty-slots-title')?.scrollIntoView());
      await page.getByText('Absences sur 90 jours').waitFor({ timeout: 30000 });
      await page.waitForTimeout(700);
      log.scenarios.deepDive.ariaExpandedAfter = await deepToggle.getAttribute('aria-expanded');
      log.scenarios.deepDive.hiddenAfter = await page.evaluate(() =>
        document.getElementById('pilotage-health-deep')?.hasAttribute('hidden'),
      );
      log.scenarios.deepDive.requestsAfterExpand = {
        callsPerformance7d: countSince(deepMark, 'calls/performance?periode=7d'),
        emptySlots: countSince(deepMark, 'dashboard/empty-slots'),
        noShow: countSince(deepMark, 'dashboard/no-show-stats'),
        stats7d: countSince(deepMark, 'dashboard/stats?period=7d'),
        analytics7d: countSince(deepMark, 'dashboard/analytics?period=7d'),
      };
      log.scenarios.deepDive.text = (await page.locator('#pilotage-health-deep').innerText()).slice(
        0,
        1800,
      );

      await scrollToId(page, 'pilotage-health-deep');
      await capture(page, 35, 'pilotage-lotd-approfondir-1440x900-dark', {
        scenario: 'Approfondir — graphiques et canaux',
      });
      await scrollToText(page, 'Appels et conversion');
      await capture(page, 36, 'pilotage-lotd-approfondir-appels-1440x900-dark', {
        scenario: 'Approfondir — appels et conversion',
      });
      await scrollToText(page, 'Absences sur 90 jours');
      const absences = page.locator('details summary', { hasText: 'Absences sur 90 jours' });
      await absences.click();
      await page.getByRole('heading', { name: 'Absences' }).waitFor({ timeout: 30000 });
      await page.waitForTimeout(900);
      log.scenarios.deepDive.noShowLoaded = countReq('dashboard/no-show-stats');
      await scrollToText(page, 'Absences sur 90 jours');
      await capture(page, 37, 'pilotage-lotd-approfondir-absences-1440x900-dark', {
        scenario: 'Approfondir — absences 90 jours',
      });

      log.checks.desktopDarkConsoleErrors = consoleErrors;
      log.checks.desktopDarkWrites = [...log.network.writes];
      await context.close();
    }

    // ——— Desktop 1440x900 clair ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 1440, height: 900 },
        'light',
      );
      await openDashboard(page);
      await scrollToId(page, 'pilotage-suppernote-title');
      await capture(page, 38, 'pilotage-lotd-dim3-1440x900-light', {
        scenario: 'Avec Suppernote clair',
      });
      await scrollToId(page, 'pilotage-health-title');
      await capture(page, 39, 'pilotage-lotd-dim4-synthese-1440x900-light', {
        scenario: 'Santé niveau 1 clair',
      });
      await page.getByRole('button', { name: 'Journal' }).click();
      await page.getByRole('dialog', { name: 'Journal' }).waitFor({ timeout: 15000 });
      await page.waitForTimeout(400);
      await capture(page, 40, 'pilotage-lotd-journal-1440x900-light', {
        scenario: 'Journal clair',
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      await page.getByRole('button', { name: 'Approfondir' }).click();
      await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
      await page.waitForTimeout(600);
      await scrollToId(page, 'pilotage-health-deep');
      await capture(page, 41, 'pilotage-lotd-approfondir-1440x900-light', {
        scenario: 'Approfondir clair',
      });
      log.checks.lightConsoleErrors = consoleErrors;
      await context.close();
    }

    // ——— Desktop 1280x800 sombre ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 1280, height: 800 },
        'dark',
      );
      await openDashboard(page);
      await scrollToId(page, 'pilotage-suppernote-title');
      const dim3 = await capture(page, 42, 'pilotage-lotd-dim3-1280x800-dark', {
        scenario: '1280 dim3',
      });
      await scrollToId(page, 'pilotage-health-title');
      const dim4 = await capture(page, 43, 'pilotage-lotd-dim4-synthese-1280x800-dark', {
        scenario: '1280 dim4',
      });
      await page.getByRole('button', { name: 'Approfondir' }).click();
      await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
      await page.waitForTimeout(500);
      await scrollToId(page, 'pilotage-health-deep');
      const deep = await capture(page, 44, 'pilotage-lotd-approfondir-1280x800-dark', {
        scenario: '1280 approfondir',
      });
      log.checks.desktop1280Overflow =
        dim3.scrollWidth === dim3.innerWidth &&
        dim4.scrollWidth === dim4.innerWidth &&
        deep.scrollWidth === deep.innerWidth;
      log.checks.desktop1280ConsoleErrors = consoleErrors;
      await context.close();
    }

    // ——— Tablette 820x1180 sombre ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 820, height: 1180 },
        'dark',
      );
      await openDashboard(page);
      await scrollToId(page, 'pilotage-suppernote-title');
      const dim3 = await capture(page, 45, 'pilotage-lotd-dim3-820x1180-dark', {
        scenario: 'tablette dim3',
      });
      await scrollToId(page, 'pilotage-health-title');
      const dim4 = await capture(page, 46, 'pilotage-lotd-dim4-synthese-820x1180-dark', {
        scenario: 'tablette dim4',
      });
      await page.getByRole('button', { name: 'Approfondir' }).click();
      await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
      await page.waitForTimeout(600);
      await scrollToId(page, 'pilotage-health-deep');
      const deep = await capture(page, 47, 'pilotage-lotd-approfondir-820x1180-dark', {
        scenario: 'tablette approfondir',
      });
      log.checks.tabletOverflow =
        dim3.scrollWidth === dim3.innerWidth &&
        dim4.scrollWidth === dim4.innerWidth &&
        deep.scrollWidth === deep.innerWidth;
      await scrollToBottom(page);
      log.checks.tabletBottom = await measureLayout(page);
      log.checks.tabletConsoleErrors = consoleErrors;
      await context.close();
    }

    // ——— Mobile 390x844 sombre ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 390, height: 844 },
        'dark',
      );
      await openDashboard(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await scrollToId(page, 'pilotage-suppernote-title');
      const dim3 = await capture(page, 48, 'pilotage-lotd-dim3-390x844-dark', {
        scenario: 'mobile dim3',
      });
      log.checks.mobileTargets = await measureTargets(page);
      await scrollToId(page, 'pilotage-health-title');
      const dim4 = await capture(page, 49, 'pilotage-lotd-dim4-synthese-390x844-dark', {
        scenario: 'mobile dim4',
      });
      log.checks.mobileAmounts = (await measureLayout(page)).amounts;
      log.checks.mobilePeriodSelect = await page
        .locator('select[aria-label="Période d’analyse"]')
        .count();

      await page.getByRole('button', { name: 'Journal' }).click();
      await page.getByRole('dialog', { name: 'Journal' }).waitFor({ timeout: 15000 });
      await page.waitForTimeout(400);
      log.scenarios.mobileJournal = await journalInfo(page);
      log.checks.mobileTargets.journalActualiser = await page.evaluate(() => {
        const button = Array.from(document.querySelectorAll('[role="dialog"] button')).find((el) =>
          (el.textContent ?? '').includes('Actualiser'),
        );
        if (!button) return null;
        const rect = button.getBoundingClientRect();
        return { height: Math.round(rect.height), width: Math.round(rect.width) };
      });
      const journalCap = await capture(page, 50, 'pilotage-lotd-journal-390x844-dark', {
        scenario: 'mobile journal plein écran',
      });
      log.checks.mobileJournalFullscreen =
        log.scenarios.mobileJournal.box &&
        log.scenarios.mobileJournal.box.width >= 389 &&
        log.scenarios.mobileJournal.box.height >= 843;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);

      await scrollToId(page, 'pilotage-health-title');
      await page.getByRole('button', { name: 'Approfondir' }).click();
      await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
      await page.waitForTimeout(700);
      await scrollToId(page, 'pilotage-health-deep');
      const deep = await capture(page, 51, 'pilotage-lotd-approfondir-390x844-dark', {
        scenario: 'mobile approfondir',
      });
      await scrollToText(page, 'Appels et conversion');
      const calls = await capture(page, 52, 'pilotage-lotd-approfondir-appels-390x844-dark', {
        scenario: 'mobile appels',
      });
      log.checks.mobileOverflow =
        dim3.scrollWidth === dim3.innerWidth &&
        dim4.scrollWidth === dim4.innerWidth &&
        deep.scrollWidth === deep.innerWidth &&
        journalCap.scrollWidth === journalCap.innerWidth &&
        calls.scrollWidth === calls.innerWidth;
      await scrollToBottom(page);
      log.checks.mobileBottom = await measureLayout(page);
      log.checks.mobileConsoleErrors = consoleErrors;
      await context.close();
    }

    // ——— Mobile 375x812 clair ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 375, height: 812 },
        'light',
      );
      await openDashboard(page);
      await scrollToId(page, 'pilotage-suppernote-title');
      const dim3 = await capture(page, 53, 'pilotage-lotd-dim3-375x812-light', {
        scenario: '375 clair dim3',
      });
      await scrollToId(page, 'pilotage-health-title');
      const dim4 = await capture(page, 54, 'pilotage-lotd-dim4-synthese-375x812-light', {
        scenario: '375 clair dim4',
      });
      log.checks.mobile375Amounts = (await measureLayout(page)).amounts;
      await page.getByRole('button', { name: 'Journal' }).click();
      await page.getByRole('dialog', { name: 'Journal' }).waitFor({ timeout: 15000 });
      await page.waitForTimeout(400);
      log.scenarios.mobile375Journal = await journalInfo(page);
      const journalCap = await capture(page, 55, 'pilotage-lotd-journal-375x812-light', {
        scenario: '375 clair journal',
      });
      log.checks.mobile375Overflow =
        dim3.scrollWidth === dim3.innerWidth &&
        dim4.scrollWidth === dim4.innerWidth &&
        journalCap.scrollWidth === journalCap.innerWidth;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      await scrollToBottom(page);
      log.checks.mobile375Bottom = await measureLayout(page);
      log.checks.mobile375ConsoleErrors = consoleErrors;
      await context.close();
    }

    // ——— Erreur analytics isolée + Réessayer ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 1440, height: 900 },
        'dark',
      );
      overrides.analyticsError = true;
      const analyticsMark = mark();
      await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page
        .getByText('Réservations prises', { exact: true })
        .first()
        .waitFor({ timeout: 60000 });
      await page.getByText('7 appels reçus depuis minuit').waitFor({ timeout: 15000 });
      log.scenarios.analyticsError = {
        healthText: (
          await page.locator('section[aria-labelledby="pilotage-health-title"]').innerText()
        ).slice(0, 400),
        contextVisible: await page.getByText('couverts réservés', { exact: false }).count(),
        activityVisible: await page.getByText('Avec Suppernote').count(),
        analyticsCalls: countSince(analyticsMark, 'dashboard/analytics?period=7d'),
      };
      await scrollToId(page, 'pilotage-health-title');
      await page.getByRole('button', { name: 'Approfondir' }).click();
      const alert = page.locator('[role="alert"]');
      await alert.first().waitFor({ timeout: 30000 });
      await page.waitForTimeout(400);
      log.scenarios.analyticsError.alertText = (await alert.first().innerText()).slice(0, 300);
      log.scenarios.analyticsError.indicatorsStillShown = await page
        .getByText('Réservations prises', { exact: true })
        .count();
      await page.evaluate(() => {
        const el = document.querySelector('[role="alert"]');
        if (el) {
          const top = el.getBoundingClientRect().top + window.scrollY - 160;
          window.scrollTo(0, Math.max(0, top));
        }
      });
      await page.waitForTimeout(300);
      log.scenarios.analyticsError.alertBox = await alert.first().boundingBox();
      await capture(page, 56, 'pilotage-lotd-analytics-erreur-1440x900-dark', {
        scenario: 'erreur analytics isolée',
      });
      overrides.analyticsError = false;
      await alert
        .first()
        .getByRole('button', { name: /Réessayer/ })
        .click();
      await page.getByText('Réservations et couverts').waitFor({ timeout: 30000 });
      await page
        .waitForFunction(() => document.querySelectorAll('[role="alert"]').length === 0, null, {
          timeout: 8000,
        })
        .catch(() => undefined);
      await page.waitForTimeout(600);
      log.scenarios.analyticsError.recovered = {
        chartsPresent: await page.getByText('Réservations et couverts').count(),
        alertGone: (await page.locator('[role="alert"]').count()) === 0,
        analyticsCalls: countSince(analyticsMark, 'dashboard/analytics?period=7d'),
      };
      await scrollToId(page, 'pilotage-health-deep');
      await capture(page, 57, 'pilotage-lotd-analytics-recuperee-1440x900-dark', {
        scenario: 'analytics récupéré',
      });
      log.checks.analyticsErrorConsoleErrors = consoleErrors;
      await context.close();
    }

    // ——— Indicateurs indisponibles (stats 503), pas de faux zéros ———
    {
      const { context, page } = await newPage(browser, { width: 1440, height: 900 }, 'dark');
      overrides.statsError = true;
      await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.getByText('Indicateurs indisponibles pour le moment').waitFor({ timeout: 60000 });
      await page.getByText('7 appels reçus depuis minuit').waitFor({ timeout: 15000 });
      log.scenarios.statsError = {
        unavailableText: (
          await page.locator('section[aria-labelledby="pilotage-health-title"]').innerText()
        ).slice(0, 400),
        zeroRowsShown: await page.getByText('Réservations prises', { exact: true }).count(),
        activityVisible: await page.getByText('Avec Suppernote').count(),
      };
      await scrollToId(page, 'pilotage-health-title');
      await capture(page, 58, 'pilotage-lotd-indicateurs-indisponibles-1440x900-dark', {
        scenario: 'stats indisponibles',
      });
      overrides.statsError = false;
      await page.getByRole('button', { name: 'Réessayer' }).click();
      await page
        .getByText('Réservations prises', { exact: true })
        .first()
        .waitFor({ timeout: 20000 });
      log.scenarios.statsError.recovered = await page
        .getByText('Réservations prises', { exact: true })
        .count();
      await context.close();
    }

    // ——— Activité vide (aucun appel aujourd'hui, aucun objet récent) ———
    {
      const { context, page, consoleErrors } = await newPage(
        browser,
        { width: 1440, height: 900 },
        'dark',
      );
      overrides.emptyActivity = true;
      await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.getByText('Aucun appel reçu depuis minuit.').waitFor({ timeout: 60000 });
      await page.getByText('Aucune activité enregistrée.').waitFor({ timeout: 15000 });
      await page
        .getByText('Réservations prises', { exact: true })
        .first()
        .waitFor({ timeout: 15000 });
      log.scenarios.emptyActivity = {
        activityText: (
          await page.locator('section[aria-labelledby="pilotage-suppernote-title"]').innerText()
        ).slice(0, 400),
        healthVisible: await page.getByText('5').count(),
      };
      await scrollToId(page, 'pilotage-suppernote-title');
      await capture(page, 59, 'pilotage-lotd-activite-vide-1440x900-dark', {
        scenario: 'activité vide',
      });
      await page.getByRole('button', { name: 'Journal' }).click();
      await page.getByRole('dialog', { name: 'Journal' }).waitFor({ timeout: 15000 });
      await page.waitForTimeout(500);
      log.scenarios.emptyActivity.journal = await journalInfo(page);
      await capture(page, 60, 'pilotage-lotd-journal-vide-1440x900-dark', {
        scenario: 'journal vide',
      });
      log.checks.emptyActivityConsoleErrors = consoleErrors;
      overrides.emptyActivity = false;
      await context.close();
    }

    log.checks.requestTotals = {
      proxyRequests: log.network.proxyRequests.length,
      writes: log.network.writes.length,
    };
    fs.writeFileSync(path.join(PREUVES, 'capture-log-lotd.json'), JSON.stringify(log, null, 2));
    // eslint-disable-next-line no-console
    console.log('DONE captures', log.captures.length);
  } catch (error) {
    log.error = String(error && error.stack ? error.stack : error);
    fs.writeFileSync(path.join(PREUVES, 'capture-log-lotd.json'), JSON.stringify(log, null, 2));
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
