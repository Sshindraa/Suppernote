/**
 * Revue DA navigateur réel — Pilotage V2, Lot F.
 * Charge les fixtures isolées du Lot E (`preuves/lot-e/fixtures/scenarios.json`) et intercepte
 * uniquement `/api/proxy/**` (données Pilotage fixtures ; appels de layout relayés en lecture au
 * backend local :4000). Aucune écriture, aucune donnée réelle modifiée.
 *
 * Usage :
 *   node docs/design/reviews/pilotage-v2/preuves/lot-f/capture-da-lotf.cjs <avant|apres> <groupe>
 *   groupes : review | interactions | mobile | all
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const OUT_DIR = path.join(ROOT, 'docs/design/reviews/pilotage-v2');
const CAPTURES = path.join(OUT_DIR, 'captures/wip');
const PREUVES = path.join(OUT_DIR, 'preuves/lot-f');
const FIXTURES = JSON.parse(
  fs.readFileSync(path.join(OUT_DIR, 'preuves/lot-e/fixtures/scenarios.json'), 'utf8'),
);
const API = 'http://127.0.0.1:4000';
const BASE = 'http://localhost:3000';
const EXECUTABLE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DEMO_SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';
const TZ = 'Europe/Paris';

const MODE = process.argv[2] || 'avant';
const GROUP = process.argv[3] || 'review';
const INDEX_FILE = path.join(PREUVES, `index-${MODE}.json`);
function loadIndex() {
  try {
    const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (Number.isInteger(parsed.next)) return parsed.next;
  } catch {}
  return MODE === 'avant' ? 93 : 130;
}

const log = {
  generatedAt: new Date().toISOString(),
  mode: MODE,
  group: GROUP,
  browser: 'Chromium headless Playwright 1.61.1',
  url: BASE + '/dashboard',
  fixtures: 'preuves/lot-e/fixtures/scenarios.json (scénarios isolés, aucune PII)',
  captures: [],
  network: { proxyRequests: [], writes: [], errors: [] },
  checks: {},
};

const state = { index: 0, shots: [] };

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

function handlerFor(scenario) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const method = req.method();
    log.network.proxyRequests.push(`${method} /${pathname}${url.search}`.slice(0, 180));
    if (method !== 'GET') log.network.writes.push(`${method} /${pathname}`);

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
        log.network.errors.push(`${error.status} ${pathname}${url.search} (fixture erreur)`);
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

    try {
      const target = API + '/' + pathname + url.search;
      const response = await route.fetch({ url: target, headers: req.headers() });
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
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 240));
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`.slice(0, 240)));
  await page.route('**/api/proxy/**', handlerFor(scenario));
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

async function measure(page, viewport) {
  return page.evaluate(
    ({ vw }) => {
      const isMobile = vw < 768;
      const root = document.documentElement;
      const all = Array.from(document.querySelectorAll('body *'));
      const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        );
      };

      // Débordement horizontal : éléments qui dépassent la largeur du viewport (hors conteneurs scrollables).
      const clippedAncestor = (el) => {
        let node = el.parentElement;
        while (node && node !== document.body) {
          const style = getComputedStyle(node);
          if (/(auto|scroll|hidden)/.test(style.overflowX)) return true;
          node = node.parentElement;
        }
        return false;
      };
      const overflowing = [];
      for (const el of all) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.right > vw + 1 && !clippedAncestor(el)) {
          overflowing.push({ tag: el.tagName, text: textOf(el), right: Math.round(r.right) });
          if (overflowing.length >= 8) break;
        }
      }

      // Cibles tactiles interactives sous 44 px.
      const interactives = Array.from(
        document.querySelectorAll('button, a[href], select, summary, input, [role="button"]'),
      ).filter(visible);
      const smallTargets = [];
      for (const el of interactives) {
        const r = el.getBoundingClientRect();
        if (r.height < 43.5 || r.width < 43.5) {
          smallTargets.push({
            tag: el.tagName,
            w: Math.round(r.width),
            h: Math.round(r.height),
            text: (el.getAttribute('aria-label') || textOf(el)).slice(0, 60),
          });
        }
      }

      // Montants : jamais coupés, jamais de € orphelin.
      const money = [];
      for (const el of all) {
        if (!visible(el)) continue;
        const own = Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent || '')
          .join(' ')
          .trim();
        if (!own.includes('€')) continue;
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const overflowX = el.scrollWidth > el.clientWidth + 1;
        const orphan =
          /€\s*$/.test(own) &&
          own.replace(/[^€]/g, '').length > 0 &&
          /(^|\s)€/.test(own) &&
          !/\d\s€/.test(own);
        const clipped = r.right > vw + 1 || r.left < -1;
        if (overflowX || clipped || orphan) {
          money.push({
            text: own.slice(0, 60),
            overflowX,
            clipped,
            orphan,
            whiteSpace: style.whiteSpace,
          });
        }
      }

      // Barre mobile : rien de masqué définitivement (mesure en bas de page).
      let bottomNav = null;
      if (isMobile) {
        const nav = document.querySelector('.dashboard-mobile-nav');
        if (nav) {
          const navRect = nav.getBoundingClientRect();
          const main = document.querySelector('.dashboard-shell-content');
          const mainRect = main.getBoundingClientRect();
          bottomNav = {
            navTop: Math.round(navRect.top),
            mainBottom: Math.round(mainRect.bottom + window.scrollY),
            overlapContent: mainRect.bottom > navRect.top + window.scrollY + 0.5,
          };
        }
      }

      // Contrastes des textes principaux / secondaires sur leur fond effectif.
      function parseRgb(str) {
        const m = /rgba?\(([^)]+)\)/.exec(str || '');
        if (!m) return null;
        const parts = m[1]
          .split(/[ ,/]+/)
          .filter(Boolean)
          .map(Number);
        return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
      }
      function blend(fg, bg) {
        const a = fg.a;
        return {
          r: fg.r * a + bg.r * (1 - a),
          g: fg.g * a + bg.g * (1 - a),
          b: fg.b * a + bg.b * (1 - a),
          a: 1,
        };
      }
      function effectiveBg(el) {
        let node = el;
        let acc = null;
        while (node && node !== document.documentElement) {
          const bg = parseRgb(getComputedStyle(node).backgroundColor);
          if (bg && bg.a > 0) {
            acc = acc ? blend(acc, bg) : bg;
            if (acc.a >= 0.999) return acc;
          }
          node = node.parentElement;
        }
        const base = parseRgb(getComputedStyle(document.body).backgroundColor) || {
          r: 0,
          g: 0,
          b: 0,
          a: 1,
        };
        return acc ? blend(acc, base) : base;
      }
      function lum(c) {
        const chan = [c.r, c.g, c.b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
      }
      function ratio(fg, bg) {
        const l1 = lum(fg);
        const l2 = lum(bg);
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return (hi + 0.05) / (lo + 0.05);
      }
      const contrastSamples = [];
      const seen = new Set();
      const textEls = all.filter((el) => {
        if (!visible(el)) return false;
        const own = Array.from(el.childNodes).some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 1,
        );
        if (!own) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      for (const el of textEls) {
        const style = getComputedStyle(el);
        const fgRaw = parseRgb(style.color);
        if (!fgRaw) continue;
        // Opacité cumulée sur les ancêtres (ex. `opacity-[0.38]` des colonnes futures de la frise).
        let opacity = 1;
        let nodeOp = el;
        while (nodeOp && nodeOp !== document.documentElement) {
          opacity *= Number(getComputedStyle(nodeOp).opacity || 1);
          nodeOp = nodeOp.parentElement;
        }
        if (opacity <= 0.01) continue;
        const bg = effectiveBg(el);
        const fg = blend({ ...fgRaw, a: fgRaw.a * opacity }, bg);
        const cr = ratio(fg, bg);
        const label = textOf(el);
        if (!label) continue;
        const key = `${style.color}|${Math.round(cr * 100)}|${label.slice(0, 24)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const isLarge =
          parseFloat(style.fontSize) >= 24 ||
          (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 600);
        contrastSamples.push({
          text: label.slice(0, 48),
          color: style.color,
          opacity: Math.round(opacity * 100) / 100,
          fontSize: style.fontSize,
          weight: style.fontWeight,
          ratio: Math.round(cr * 100) / 100,
          required: isLarge ? 3 : 4.5,
          large: isLarge,
        });
      }
      contrastSamples.sort((a, b) => a.ratio - b.ratio);
      const contrastLow = contrastSamples.filter((s) => s.ratio < s.required);

      // Indicateurs de structure utiles à la revue DA.
      const h1 = document.querySelector('h1');
      const sections = Array.from(document.querySelectorAll('main section')).map((s) => ({
        label: s.getAttribute('aria-label') || s.getAttribute('aria-labelledby') || null,
        height: Math.round(s.getBoundingClientRect().height),
      }));

      return {
        scrollWidth: root.scrollWidth,
        innerWidth: window.innerWidth,
        scrollHeight: root.scrollHeight,
        overflowing,
        smallTargets: isMobile ? smallTargets.slice(0, 20) : [],
        smallTargetCount: isMobile ? smallTargets.length : 0,
        money,
        bottomNav,
        contrastLow: contrastLow.slice(0, 12),
        contrastLowCount: contrastLow.length,
        h1: h1 ? h1.textContent.trim() : null,
        sections,
        timeControls: document.querySelectorAll(
          'input[type="time"], input[type="date"], input[type="datetime-local"]',
        ).length,
        fixtureText: /fixture|sc[ée]nario de test/i.test(document.body.textContent ?? ''),
      };
    },
    { vw: viewport.width },
  );
}

async function capture(page, viewport, theme, slug, extra = {}) {
  const viewportName = `${viewport.width}x${viewport.height}`;
  const filename = `${String(state.index).padStart(3, '0')}-pilotage-lotf-${MODE}-${slug}-${viewportName}-${theme}.png`;
  state.index += 1;
  const filePath = path.join(CAPTURES, filename);
  await page.screenshot({ path: filePath, fullPage: true });
  const metrics = await measure(page, viewport);
  const entry = {
    file: filename,
    slug,
    viewport: viewportName,
    theme,
    dimensions: dimensions(filePath),
    ...metrics,
    ...extra,
  };
  log.captures.push(entry);
  // eslint-disable-next-line no-console
  console.log(
    `${filename} | ${entry.dimensions} | sw=${metrics.scrollWidth}/${metrics.innerWidth} | lowContrast=${metrics.contrastLowCount} | small=${metrics.smallTargetCount}`,
  );
  return entry;
}

async function openPage(page, scenarioId, wait = 1600) {
  const scenario = FIXTURES.scenarios[scenarioId];
  await page.route('**/api/proxy/**', handlerFor(scenario));
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#pilotage-title', { timeout: 45000 });
  await page.waitForTimeout(wait);
}

async function runCase(browser, spec) {
  const { scenario, viewport, theme, slug, fullPage = true, actions, extra = {} } = spec;
  const { context, page, consoleErrors } = await newPage(
    browser,
    viewport,
    theme,
    FIXTURES.scenarios[scenario],
  );
  // La page est routée dans openPage : on retire le handler posé par newPage pour éviter le doublon.
  await page.unroute('**/api/proxy/**');
  try {
    await openPage(page, scenario);
    if (actions) await actions(page);
    const entry = await capture(page, viewport, theme, slug, {
      scenario,
      consoleErrors: consoleErrors.length,
      ...(consoleErrors.length ? { consoleErrorTexts: consoleErrors.slice(0, 3) } : {}),
      ...extra,
    });
    if (!fullPage) entry.fullPage = false;
    return entry;
  } finally {
    await context.close();
  }
}

const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1280, height: 800 };
const TABLET = { width: 820, height: 1180 };
const MOBILE = { width: 390, height: 844 };
const SMALL = { width: 375, height: 812 };

async function openDecisionPanel(page) {
  await page
    .getByRole('button', { name: /Voir les \d+ autres interventions|Voir l’autre intervention/ })
    .click();
  await page.waitForTimeout(700);
}
async function openSimulation(page) {
  await page.getByRole('button', { name: /Voir l’impact/ }).click();
  await page.waitForTimeout(600);
}
async function openJournal(page) {
  await page.getByRole('button', { name: 'Journal' }).click();
  await page.waitForTimeout(900);
}
async function openDeepDive(page) {
  await page.getByRole('button', { name: /^Approfondir$/ }).click();
  await page.waitForTimeout(3200);
  // Attendre la fin des chargements internes (charts/appels/widgets).
  await page
    .waitForFunction(
      () => !document.querySelector('#pilotage-health-deep [aria-busy="true"]'),
      undefined,
      { timeout: 20000 },
    )
    .catch(() => {});
  await page.waitForTimeout(1200);
}
async function openServiceDetail(page) {
  const buttons = page.locator('button[aria-expanded][aria-controls^="pilotage-service-detail-"]');
  if ((await buttons.count()) > 0) {
    await buttons.first().click();
    await page.waitForTimeout(400);
  }
}
async function selectSlot(page) {
  const slot = page.locator('button[data-tone]').first();
  if ((await slot.count()) > 0) {
    await slot.click();
    await page.waitForTimeout(400);
  }
}

async function reviewGroup(browser) {
  const desktopDark = [
    ['avant-dejeuner', 'avant-dejeuner'],
    ['pendant-diner', 'pendant-diner'],
    ['avant-diner', 'avant-diner'],
    ['restaurant-ferme', 'restaurant-ferme'],
    ['tres-charge', 'tres-charge'],
    ['aucune-activite', 'aucune-activite'],
    ['erreur-decisions', 'erreur-decisions'],
    ['read-only', 'read-only'],
  ];
  for (const [scenario, slug] of desktopDark) {
    await runCase(browser, { scenario, viewport: DESKTOP, theme: 'dark', slug });
  }
  for (const [scenario, slug] of [
    ['avant-dejeuner', 'avant-dejeuner'],
    ['pendant-diner', 'pendant-diner'],
    ['tres-charge', 'tres-charge'],
  ]) {
    await runCase(browser, { scenario, viewport: DESKTOP, theme: 'light', slug });
  }
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: LAPTOP,
    theme: 'dark',
    slug: 'pendant-diner',
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: LAPTOP,
    theme: 'light',
    slug: 'pendant-diner',
  });
}

async function interactionsGroup(browser) {
  await runCase(browser, {
    scenario: 'demande-validation-humaine',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'intervention-principale',
  });
  await runCase(browser, {
    scenario: 'demande-validation-humaine',
    viewport: DESKTOP,
    theme: 'light',
    slug: 'intervention-principale',
  });
  await runCase(browser, {
    scenario: 'demande-validation-humaine',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'simulation',
    actions: openSimulation,
  });
  await runCase(browser, {
    scenario: 'demande-validation-humaine',
    viewport: DESKTOP,
    theme: 'light',
    slug: 'simulation',
    actions: openSimulation,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'detail-service',
    actions: openServiceDetail,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'detail-creneau',
    actions: selectSlot,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'journal',
    actions: openJournal,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'performances-approfondies',
    actions: openDeepDive,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: DESKTOP,
    theme: 'dark',
    slug: 'panneau-interventions',
    actions: openDecisionPanel,
  });
}

async function mobileGroup(browser) {
  for (const [viewport, vp] of [
    [MOBILE, '390x844'],
    [SMALL, '375x812'],
    [TABLET, '820x1180'],
  ]) {
    for (const theme of ['dark', 'light']) {
      await runCase(browser, {
        scenario: 'pendant-diner',
        viewport,
        theme,
        slug: 'pendant-diner',
      });
    }
  }
  await runCase(browser, {
    scenario: 'tres-charge',
    viewport: SMALL,
    theme: 'dark',
    slug: 'tres-charge',
  });
  await runCase(browser, {
    scenario: 'avant-dejeuner',
    viewport: MOBILE,
    theme: 'light',
    slug: 'avant-dejeuner',
  });
  await runCase(browser, {
    scenario: 'demande-validation-humaine',
    viewport: SMALL,
    theme: 'dark',
    slug: 'simulation',
    actions: openSimulation,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: MOBILE,
    theme: 'dark',
    slug: 'detail-creneau',
    actions: selectSlot,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: MOBILE,
    theme: 'dark',
    slug: 'journal',
    actions: openJournal,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: MOBILE,
    theme: 'dark',
    slug: 'performances-approfondies',
    actions: openDeepDive,
  });
  await runCase(browser, {
    scenario: 'pendant-diner',
    viewport: MOBILE,
    theme: 'dark',
    slug: 'detail-service',
    actions: openServiceDetail,
  });
  await runCase(browser, {
    scenario: 'read-only',
    viewport: MOBILE,
    theme: 'dark',
    slug: 'read-only',
  });
}

(async () => {
  fs.mkdirSync(CAPTURES, { recursive: true });
  fs.mkdirSync(PREUVES, { recursive: true });
  state.index = loadIndex();
  const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true });
  try {
    if (GROUP === 'review' || GROUP === 'all') await reviewGroup(browser);
    if (GROUP === 'interactions' || GROUP === 'all') await interactionsGroup(browser);
    if (GROUP === 'mobile' || GROUP === 'all') await mobileGroup(browser);
  } finally {
    await browser.close();
  }
  log.checks = {
    captures: log.captures.length,
    writes: log.network.writes.length,
    overflow: log.captures.filter((c) => c.scrollWidth !== c.innerWidth).map((c) => c.file),
    timeControls: log.captures.reduce((sum, c) => sum + (c.timeControls || 0), 0),
    fixtureTextLeak: log.captures.filter((c) => c.fixtureText).map((c) => c.file),
    lowContrastTotal: log.captures.reduce((sum, c) => sum + (c.contrastLowCount || 0), 0),
    moneyIssues: log.captures.flatMap((c) => c.money.map((m) => ({ file: c.file, ...m }))),
    consoleErrorCaptures: log.captures.filter((c) => (c.consoleErrors || 0) > 0).map((c) => c.file),
  };
  const logFile = path.join(PREUVES, `capture-log-${MODE}-${GROUP}.json`);
  fs.writeFileSync(logFile, `${JSON.stringify(log, null, 2)}\n`);
  fs.writeFileSync(INDEX_FILE, `${JSON.stringify({ next: state.index })}\n`);
  // eslint-disable-next-line no-console
  console.log(
    `OK ${log.captures.length} captures | écritures=${log.checks.writes} | débordements=${log.checks.overflow.length} | bas contraste=${log.checks.lowContrastTotal} | montants=${log.checks.moneyIssues.length}`,
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
