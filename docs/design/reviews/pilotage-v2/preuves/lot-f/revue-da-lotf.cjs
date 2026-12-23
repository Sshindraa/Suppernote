/**
 * Revue DA navigateur réel — Pilotage V2, Lot F (captures viewport, sans fullPage).
 * Les captures pleine page sont trompeuses avec les éléments fixes (barre mobile, sélecteur
 * Copilot/Salle/Companion, panneaux) : ce script capture des cadres viewport à des positions
 * de scroll choisies, mesure les débordements, contrastes, cibles, montants et la clearance
 * de la barre mobile.
 *
 * Usage : node docs/design/reviews/pilotage-v2/preuves/lot-f/revue-da-lotf.cjs <avant|apres> [filtre]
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
const FILTER = process.argv[3] || '';
const START = MODE === 'avant' ? 200 : 260;

const log = {
  generatedAt: new Date().toISOString(),
  mode: MODE,
  browser: 'Chromium headless Playwright 1.61.1',
  url: BASE + '/dashboard',
  frames: [],
  checks: {},
  network: { proxyRequests: 0, writes: [] },
};
let index = START;

function matchFixture(scenario, pathname, search) {
  const full = pathname + search;
  if (scenario.routes[full] !== undefined || (scenario.errors && scenario.errors[full]))
    return full;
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
    log.network.proxyRequests += 1;
    if (req.method() !== 'GET') log.network.writes.push(`${req.method()} /${pathname}`);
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
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(scenario.routes[key]),
      });
    }
    try {
      const response = await route.fetch({
        url: API + '/' + pathname + url.search,
        headers: req.headers(),
      });
      await route.fulfill({ response });
    } catch (error) {
      await route.fulfill({
        status: 502,
        body: JSON.stringify({ message: 'api locale indisponible' }),
      });
    }
  };
}

async function openScenario(
  browser,
  { scenarioId, viewport, theme, reducedMotion = null, wait = 1500 },
) {
  const scenario = FIXTURES.scenarios[scenarioId];
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
    timezoneId: TZ,
    reducedMotion: reducedMotion || undefined,
  });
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
  await page.route('**/api/proxy/**', handlerFor(scenario));
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#pilotage-title', { timeout: 45000 });
  await page.waitForTimeout(wait);
  return { context, page, consoleErrors };
}

function dimensions(filePath) {
  const out = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
    encoding: 'utf8',
  });
  return `${/pixelWidth: (\d+)/.exec(out)?.[1]}x${/pixelHeight: (\d+)/.exec(out)?.[1]}`;
}

async function measureViewport(page, viewport) {
  return page.evaluate(
    ({ vw }) => {
      const root = document.documentElement;
      const all = Array.from(document.querySelectorAll('body *'));
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          s.visibility !== 'hidden' &&
          s.display !== 'none' &&
          r.bottom > 0 &&
          r.top < window.innerHeight
        );
      };
      const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70);
      const clippedAncestor = (el) => {
        let node = el.parentElement;
        while (node && node !== document.body) {
          if (/(auto|scroll|hidden)/.test(getComputedStyle(node).overflowX)) return true;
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
          if (overflowing.length >= 6) break;
        }
      }

      const smallTargets = [];
      for (const el of Array.from(
        document.querySelectorAll('button, a[href], select, summary, [role="button"]'),
      ).filter(visible)) {
        const r = el.getBoundingClientRect();
        if (r.height < 43.5 || r.width < 43.5) {
          smallTargets.push({
            tag: el.tagName,
            w: Math.round(r.width),
            h: Math.round(r.height),
            text: (el.getAttribute('aria-label') || textOf(el)).slice(0, 50),
          });
        }
      }

      // € orphelin : le symbole € est-il sur une autre ligne que le chiffre qui le précède ?
      const orphanEuros = [];
      for (const el of all) {
        if (!visible(el)) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const text = node.textContent || '';
          const pos = text.indexOf('€');
          if (pos < 0) continue;
          // Ne traiter que le nœud de texte qui contient le € (pas ses ancêtres).
          if (node.parentElement && node.parentElement.closest('[data-euro-checked]')) continue;
          const rangeEuro = document.createRange();
          rangeEuro.setStart(node, pos);
          rangeEuro.setEnd(node, pos + 1);
          const rectEuro = rangeEuro.getBoundingClientRect();
          // remonter au chiffre précédent dans le même élément
          let before = el.textContent || '';
          const idx = before.indexOf('€');
          const digits = before.slice(0, idx).match(/\d/);
          let rectDigit = null;
          if (digits) {
            const w2 = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let n2;
            let consumed = 0;
            const targetPos = idx;
            while ((n2 = w2.nextNode())) {
              const len = (n2.textContent || '').length;
              if (consumed + len >= targetPos) {
                const local = targetPos - consumed;
                // dernier chiffre avant idx
                const sub = (n2.textContent || '').slice(0, local);
                const lastDigit = sub.search(/\d(?=\D*$)/);
                if (lastDigit >= 0) {
                  const r2 = document.createRange();
                  r2.setStart(n2, lastDigit);
                  r2.setEnd(n2, lastDigit + 1);
                  rectDigit = r2.getBoundingClientRect();
                }
                break;
              }
              consumed += len;
            }
          }
          const clipped = rectEuro.right > vw + 1 || rectEuro.left < -1;
          const orphan = rectDigit ? Math.abs(rectDigit.top - rectEuro.top) > 6 : false;
          if (clipped || orphan) {
            orphanEuros.push({ text: before.slice(0, 60), orphan, clipped });
          }
          if (el.parentElement) el.setAttribute('data-euro-checked', '1');
        }
      }

      // Contrastes sur tout le DOM.
      function parseRgb(str) {
        const m = /rgba?\(([^)]+)\)/.exec(str || '');
        if (!m) return null;
        const parts = m[1]
          .split(/[ ,/]+/)
          .filter(Boolean)
          .map(Number);
        return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
      }
      function over(fg, bg) {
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
            acc = acc ? over(acc, bg) : bg;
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
        return acc ? over(acc, base) : base;
      }
      function lum(c) {
        const ch = [c.r, c.g, c.b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
      }
      function ratio(fg, bg) {
        const l1 = lum(fg);
        const l2 = lum(bg);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }
      const low = [];
      const seen = new Set();
      for (const el of all) {
        if (!visible(el)) continue;
        const own = Array.from(el.childNodes).some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 1,
        );
        if (!own) continue;
        const style = getComputedStyle(el);
        const fgRaw = parseRgb(style.color);
        if (!fgRaw) continue;
        let opacity = 1;
        let nodeOp = el;
        while (nodeOp && nodeOp !== document.documentElement) {
          opacity *= Number(getComputedStyle(nodeOp).opacity || 1);
          nodeOp = nodeOp.parentElement;
        }
        if (opacity <= 0.01) continue;
        const bg = effectiveBg(el);
        const fg = over({ ...fgRaw, a: fgRaw.a * opacity }, bg);
        const cr = ratio(fg, bg);
        const isLarge =
          parseFloat(style.fontSize) >= 24 ||
          (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 600);
        const required = isLarge ? 3 : 4.5;
        if (cr < required) {
          const key = `${style.color}|${Math.round(cr * 100)}|${textOf(el).slice(0, 20)}`;
          if (!seen.has(key)) {
            seen.add(key);
            low.push({
              text: textOf(el).slice(0, 45),
              fontSize: style.fontSize,
              opacity: Math.round(opacity * 100) / 100,
              ratio: Math.round(cr * 100) / 100,
              required,
            });
          }
        }
      }

      // Barre mobile : élément le plus bas du contenu et padding réservé.
      let mobileBar = null;
      if (vw < 768) {
        const nav = document.querySelector('.dashboard-mobile-nav');
        const main = document.querySelector('.dashboard-shell-content');
        if (nav && main) {
          const navRect = nav.getBoundingClientRect();
          const mainStyle = getComputedStyle(main);
          mobileBar = {
            navTop: Math.round(navRect.top),
            navHeight: Math.round(navRect.height),
            mainPaddingBottom: mainStyle.paddingBottom,
          };
        }
      }

      return {
        scrollWidth: root.scrollWidth,
        innerWidth: window.innerWidth,
        scrollHeight: root.scrollHeight,
        scrollY: Math.round(window.scrollY),
        overflowing,
        smallTargets: smallTargets.slice(0, 15),
        smallTargetCount: smallTargets.length,
        orphanEuros,
        lowContrast: low.slice(0, 12),
        lowContrastCount: low.length,
        mobileBar,
        timeControls: document.querySelectorAll(
          'input[type="time"], input[type="date"], input[type="datetime-local"]',
        ).length,
        fixtureText: /fixture|sc[ée]nario de test/i.test(document.body.textContent ?? ''),
      };
    },
    { vw: viewport.width },
  );
}

async function shot(page, viewport, theme, slug, note, scroll) {
  if (scroll === 'top') {
    await page.evaluate(() => window.scrollTo(0, 0));
  } else if (typeof scroll === 'number') {
    await page.evaluate((y) => window.scrollTo(0, y), scroll);
  } else if (typeof scroll === 'string') {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) {
        const y = el.getBoundingClientRect().top + window.scrollY - 72;
        window.scrollTo(0, Math.max(0, y));
      }
    }, scroll);
  }
  await page.waitForTimeout(350);
  const vp = `${viewport.width}x${viewport.height}`;
  const name = `${String(index).padStart(3, '0')}-pilotage-lotf-${MODE}-${slug}-${vp}-${theme}.png`;
  index += 1;
  const file = path.join(CAPTURES, name);
  await page.screenshot({ path: file, fullPage: false });
  const m = await measureViewport(page, viewport);
  const entry = {
    file: name,
    slug,
    viewport: vp,
    theme,
    note: note || null,
    dimensions: dimensions(file),
    ...m,
  };
  log.frames.push(entry);
  // eslint-disable-next-line no-console
  console.log(
    `${name} | sw=${m.scrollWidth}/${m.innerWidth} | low=${m.lowContrastCount} | small=${m.smallTargetCount} | euro=${m.orphanEuros.length}`,
  );
  return entry;
}

async function clickIf(page, role, name, options) {
  const locator = page.getByRole(role, { name, ...options });
  if ((await locator.count()) > 0) {
    await locator.first().click();
    await page.waitForTimeout(700);
  }
}

async function runCase(browser, spec) {
  if (FILTER && !JSON.stringify(spec).includes(FILTER)) return;
  const { scenarioId, viewport, theme, slug, frames } = spec;
  const { context, page, consoleErrors } = await openScenario(browser, {
    scenarioId,
    viewport,
    theme,
    wait: spec.wait ?? 1500,
  });
  try {
    for (const frame of frames) {
      if (frame.action) await frame.action(page);
      await shot(page, viewport, theme, slug, frame.note, frame.scroll ?? 'top');
    }
    log.frames[log.frames.length - 1].consoleErrors = consoleErrors.length;
    if (consoleErrors.length)
      log.frames[log.frames.length - 1].consoleErrorTexts = consoleErrors.slice(0, 3);
  } finally {
    await context.close();
  }
}

const D = { width: 1440, height: 900 };
const L = { width: 1280, height: 800 };
const T = { width: 820, height: 1180 };
const M = { width: 390, height: 844 };
const S = { width: 375, height: 812 };

const openDeepDive = async (page) => {
  await clickIf(page, 'button', /^Approfondir$/);
  await page.waitForTimeout(2800);
  await page
    .waitForFunction(
      () => !document.querySelector('#pilotage-health-deep [aria-busy="true"]'),
      undefined,
      { timeout: 20000 },
    )
    .catch(() => {});
  await page.waitForTimeout(1000);
};
const openSimulation = async (page) => clickIf(page, 'button', /Voir l’impact/);
const openJournal = async (page) => clickIf(page, 'button', 'Journal');
const openServiceDetail = async (page) => {
  const btn = page.locator('button[aria-expanded][aria-controls^="pilotage-service-detail-"]');
  if ((await btn.count()) > 0) {
    await btn.first().click();
    await page.waitForTimeout(400);
  }
};
const openPanel = async (page) =>
  clickIf(page, 'button', /Voir les \d+ autres interventions|Voir l’autre intervention/);
const selectSlot = async (page) => {
  const slot = page.locator('button[data-tone]').first();
  if ((await slot.count()) > 0) {
    await slot.click();
    await page.waitForTimeout(400);
  }
};

(async () => {
  fs.mkdirSync(CAPTURES, { recursive: true });
  fs.mkdirSync(PREUVES, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true });
  const cases = [];

  // 1) 5 viewports × 2 thèmes — état riche « pendant le dîner » (cadres par section).
  for (const [vp, vname] of [
    [D, 'desktop'],
    [L, 'laptop'],
    [T, 'tablette'],
    [M, 'mobile'],
    [S, 'petit-mobile'],
  ]) {
    for (const theme of ['dark', 'light']) {
      const frames =
        vp.width >= 1024
          ? [
              { scroll: 'top', note: 'premier écran' },
              { scroll: '#pilotage-attention-title', note: 'décision' },
              { scroll: '#pilotage-suppernote-title', note: 'activité' },
              { scroll: '#pilotage-health-title', note: 'santé' },
            ]
          : vp.width >= 768
            ? [
                { scroll: 'top', note: 'premier écran' },
                { scroll: '#pilotage-attention-title', note: 'décision' },
                { scroll: '#pilotage-health-title', note: 'santé' },
              ]
            : [
                { scroll: 'top', note: 'premier écran' },
                { scroll: '#pilotage-attention-title', note: 'décision' },
                { scroll: '#pilotage-suppernote-title', note: 'activité' },
                { scroll: '#pilotage-health-title', note: 'santé' },
              ];
      cases.push({ scenarioId: 'pendant-diner', viewport: vp, theme, slug: vname, frames });
    }
  }

  // 2) Contextes temporels et états (desktop sombre + mobile 390 sombre, premier écran).
  const states = [
    ['avant-dejeuner', 'matin'],
    ['avant-diner', 'prepa-diner'],
    ['restaurant-ferme', 'fermeture'],
    ['tres-charge', 'tres-charge'],
    ['aucune-activite', 'sans-activite'],
    ['erreur-decisions', 'erreur-decisions'],
    ['read-only', 'lecture-seule'],
    ['demande-validation-humaine', 'intervention'],
  ];
  for (const [scenarioId, slug] of states) {
    cases.push({ scenarioId, viewport: D, theme: 'dark', slug, frames: [{ scroll: 'top' }] });
    cases.push({ scenarioId, viewport: M, theme: 'dark', slug, frames: [{ scroll: 'top' }] });
  }
  // Matin / fermeture en clair desktop.
  cases.push({
    scenarioId: 'avant-dejeuner',
    viewport: D,
    theme: 'light',
    slug: 'matin',
    frames: [{ scroll: 'top' }, { scroll: '#pilotage-health-title' }],
  });
  cases.push({
    scenarioId: 'restaurant-ferme',
    viewport: D,
    theme: 'light',
    slug: 'fermeture',
    frames: [{ scroll: 'top' }],
  });

  // 3) Interactions (desktop sombre + mobile 390 sombre).
  cases.push({
    scenarioId: 'demande-validation-humaine',
    viewport: D,
    theme: 'dark',
    slug: 'simulation',
    frames: [{ action: openSimulation, scroll: 'top' }, { scroll: '#pilotage-attention-title' }],
  });
  cases.push({
    scenarioId: 'demande-validation-humaine',
    viewport: D,
    theme: 'light',
    slug: 'simulation',
    frames: [{ action: openSimulation, scroll: '#pilotage-attention-title' }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: D,
    theme: 'dark',
    slug: 'detail-service',
    frames: [{ action: openServiceDetail, scroll: '#pilotage-attention-title' }, { scroll: 'top' }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: D,
    theme: 'dark',
    slug: 'detail-creneau',
    frames: [{ action: selectSlot, scroll: '#pilotage-attention-title' }, { scroll: 120 }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: D,
    theme: 'dark',
    slug: 'journal',
    frames: [{ action: openJournal, scroll: 0 }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: D,
    theme: 'light',
    slug: 'journal',
    frames: [{ action: openJournal, scroll: 0 }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: D,
    theme: 'dark',
    slug: 'approfondissement',
    frames: [
      { action: openDeepDive, scroll: '#pilotage-health-title' },
      { scroll: '#pilotage-health-deep' },
      { scroll: '#pilotage-health-deep', note: 'bas' },
    ],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: D,
    theme: 'dark',
    slug: 'panneau-interventions',
    frames: [{ action: openPanel, scroll: '#pilotage-attention-title' }],
  });
  cases.push({
    scenarioId: 'demande-validation-humaine',
    viewport: M,
    theme: 'dark',
    slug: 'simulation',
    frames: [
      { action: openSimulation, scroll: '#pilotage-attention-title' },
      { action: openSimulation, scroll: 'top' },
    ],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: M,
    theme: 'dark',
    slug: 'detail-creneau',
    frames: [{ action: selectSlot, scroll: '#pilotage-attention-title' }, { scroll: 0 }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: M,
    theme: 'dark',
    slug: 'journal',
    frames: [{ action: openJournal, scroll: 0 }],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: M,
    theme: 'dark',
    slug: 'approfondissement',
    frames: [
      { action: openDeepDive, scroll: '#pilotage-health-title' },
      { scroll: '#pilotage-health-deep' },
    ],
  });
  cases.push({
    scenarioId: 'pendant-diner',
    viewport: M,
    theme: 'dark',
    slug: 'detail-service',
    frames: [{ action: openServiceDetail, scroll: '#pilotage-attention-title' }, { scroll: 0 }],
  });

  for (const spec of cases) await runCase(browser, spec);

  // 4) Vérifications dédiées : clearance barre mobile en bas de page, mouvement réduit.
  const checks = { bottomBar: [], reducedMotion: null, forbiddenDom: [] };
  for (const [vp, slug] of [
    [T, 'tablette'],
    [M, 'mobile'],
    [S, 'petit-mobile'],
  ]) {
    const { context, page } = await openScenario(browser, {
      scenarioId: 'pendant-diner',
      viewport: vp,
      theme: 'dark',
    });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(500);
    const res = await page.evaluate(() => {
      const nav = document.querySelector('.dashboard-mobile-nav');
      const main = document.querySelector('.dashboard-shell-content');
      const sections = Array.from(document.querySelectorAll('main section'));
      const last = sections[sections.length - 1];
      const navRect = nav.getBoundingClientRect();
      const lastRect = last ? last.getBoundingClientRect() : null;
      return {
        navTop: Math.round(navRect.top),
        lastSectionBottom: lastRect ? Math.round(lastRect.bottom) : null,
        mainBottom: Math.round(main.getBoundingClientRect().bottom),
        clearance: lastRect ? Math.round(navRect.top - lastRect.bottom) : null,
        scrollY: Math.round(window.scrollY),
        maxScroll: document.documentElement.scrollHeight - window.innerHeight,
      };
    });
    checks.bottomBar.push({ viewport: `${vp.width}x${vp.height}`, ...res });
    await context.close();
  }

  {
    const { context, page } = await openScenario(browser, {
      scenarioId: 'pendant-diner',
      viewport: D,
      theme: 'dark',
      reducedMotion: 'reduce',
    });
    const rm = await page.evaluate(() => {
      const toSeconds = (value) => {
        const parts = (value || '0s').split(',').map((v) => v.trim());
        return Math.max(
          ...parts.map((part) => {
            const n = parseFloat(part);
            if (Number.isNaN(n)) return 0;
            return part.endsWith('ms') ? n / 1000 : n;
          }),
        );
      };
      const significant = [];
      for (const el of Array.from(document.querySelectorAll('main *'))) {
        const s = getComputedStyle(el);
        const anim = s.animationName !== 'none' ? toSeconds(s.animationDuration) : 0;
        const trans = s.transitionProperty !== 'none' ? toSeconds(s.transitionDuration) : 0;
        if (anim > 0.05 || trans > 0.05) {
          significant.push({
            tag: el.tagName,
            cls: (el.className || '').toString().slice(0, 70),
            anim: Math.round(anim * 1000) / 1000,
            trans: Math.round(trans * 1000) / 1000,
            animName: s.animationName,
          });
        }
      }
      const running = document.getAnimations
        ? document.getAnimations().filter((a) => a.playState === 'running').length
        : null;
      return {
        significantCount: significant.length,
        sample: significant.slice(0, 10),
        runningAnimations: running,
      };
    });
    checks.reducedMotion = rm;
    await context.close();
  }

  // 5) Classes / styles interdits dans le DOM rendu de Pilotage.
  {
    const { context, page } = await openScenario(browser, {
      scenarioId: 'pendant-diner',
      viewport: D,
      theme: 'dark',
    });
    const bad = await page.evaluate(() => {
      const root = document.querySelector('main');
      if (!root) return [];
      const found = [];
      for (const el of root.querySelectorAll('*')) {
        const cls = (el.className || '').toString().replace(/first-letter:uppercase/g, '');
        const style = getComputedStyle(el);
        const reasons = [];
        if (
          /uppercase|tracking-wide|tracking-wider|tracking-widest|text-\[10px\]|text-\[11px\]/.test(
            cls,
          )
        )
          reasons.push('classe interdite');
        if (style.textTransform === 'uppercase') reasons.push('text-transform uppercase');
        if (
          style.backgroundImage &&
          style.backgroundImage !== 'none' &&
          el.getBoundingClientRect().width > 40
        )
          reasons.push('dégradé/image de fond');
        if (/gradient|shadow-\[|ring-\[#/.test(cls)) reasons.push('classe décorative');
        if (reasons.length) found.push({ tag: el.tagName, cls: cls.slice(0, 100), reasons });
        if (found.length >= 20) break;
      }
      return found;
    });
    checks.forbiddenDom = bad;
    await context.close();
  }

  log.checks = {
    ...checks,
    totalFrames: log.frames.length,
    overflow: log.frames.filter((f) => f.scrollWidth !== f.innerWidth).map((f) => f.file),
    timeControls: log.frames.reduce((n, f) => n + f.timeControls, 0),
    fixtureTextLeak: log.frames.filter((f) => f.fixtureText).map((f) => f.file),
    lowContrastFrames: log.frames
      .filter((f) => f.lowContrastCount > 0)
      .map((f) => ({ file: f.file, count: f.lowContrastCount, sample: f.lowContrast.slice(0, 4) })),
    euroIssues: log.frames.flatMap((f) => f.orphanEuros.map((e) => ({ file: f.file, ...e }))),
    smallTargetsMobile: log.frames
      .filter((f) => f.viewport.startsWith('390') || f.viewport.startsWith('375'))
      .map((f) => ({ file: f.file, count: f.smallTargetCount, items: f.smallTargets })),
    writes: log.network.writes.length,
    proxyRequests: log.network.proxyRequests,
    consoleErrorFrames: log.frames
      .filter((f) => f.consoleErrors > 0)
      .map((f) => ({ file: f.file, n: f.consoleErrors, sample: f.consoleErrorTexts })),
  };
  fs.writeFileSync(path.join(PREUVES, `revue-${MODE}.json`), `${JSON.stringify(log, null, 2)}\n`);
  await browser.close();
  // eslint-disable-next-line no-console
  console.log(
    `OK ${log.frames.length} cadres | débordements=${log.checks.overflow.length} | bas contraste=${log.checks.lowContrastFrames.length} cadres | €=${log.checks.euroIssues.length} | écritures=${log.checks.writes}`,
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
