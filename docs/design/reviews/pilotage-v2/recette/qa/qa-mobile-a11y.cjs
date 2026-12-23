/**
 * QA Pilotage V2 (t_8e6ef88a) — Mesures mobile/tablette, cibles tactiles, frise tactile + scroll,
 * nav flottante, montants, reduced-motion, contrastes calculés, périmètre (exclusions).
 * Fixtures isolées (interception /api/proxy/**, 0 écriture). Sortie : preuves/qa/06-mobile-a11y.json
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/qa-mobile-a11y.cjs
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
const LOG_PATH = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/qa/06-mobile-a11y.json');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));

const log = {
  generatedAt: new Date().toISOString(),
  browser: 'Chromium headless Playwright 1.61.1',
  viewports: {},
  reducedMotion: {},
  contrasts: {},
  scope: {},
  checks: {},
};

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

async function openHarness(browser, scenarioId, options = {}) {
  const scenario = FIXTURES.scenarios[scenarioId];
  const context = await browser.newContext({
    viewport: options.viewport,
    colorScheme: options.theme,
    timezoneId: 'Europe/Paris',
    ...(options.hasTouch ? { hasTouch: true, isMobile: true } : {}),
    ...(options.reducedMotion ? { reducedMotion: options.reducedMotion } : {}),
  });
  await context.addInitScript((themeValue) => {
    try {
      localStorage.setItem('sokar-dashboard-theme', themeValue);
    } catch {}
  }, options.theme);
  const page = await context.newPage();
  const writes = [];
  await page.route('**/api/proxy/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    if (req.method() !== 'GET') writes.push(`${req.method()} /${pathname}`);
    if (pathname === 'restaurants/sites') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sitesPayload()),
      });
    }
    const key = matchFixture(scenario, pathname, url.search);
    if (key) {
      if (scenario.errors?.[key]) {
        return route.fulfill({
          status: scenario.errors[key].status,
          contentType: 'application/json',
          body: JSON.stringify(scenario.errors[key].body),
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
  });
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('[data-day-banner]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  return { context, page, writes };
}

const MEASURE_FN = () => {
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.round(r.width),
      h: Math.round(r.height),
      bottom: Math.round(r.bottom),
      right: Math.round(r.right),
    };
  };
  const main = document.querySelector('main') ?? document.body;
  const header = document.querySelector('header');
  const interactive = Array.from(
    document.querySelectorAll(
      'main button, main a[href], main select, main [role="button"], body > div header button, body > div header a[href]',
    ),
  )
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return (
        r.width > 0 &&
        r.height > 0 &&
        s.visibility !== 'hidden' &&
        s.display !== 'none' &&
        !el.hasAttribute('disabled')
      );
    })
    .map((el) => ({
      label: (el.getAttribute('aria-label') || el.innerText || el.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 55),
      tag: el.tagName.toLowerCase(),
      ...rectOf(el),
      inHeader: Boolean(header?.contains(el)),
      inDialog: Boolean(el.closest('[role="dialog"]')),
    }));
  const undersized = interactive.filter((el) => (el.w < 44 || el.h < 44) && !el.inDialog);
  const svc = document.querySelector('section[aria-label="Mon restaurant aujourd’hui"]');
  const scroller =
    Array.from(svc?.querySelectorAll('.overflow-x-auto') ?? []).find(
      (el) => el.scrollWidth > el.clientWidth + 1,
    ) ?? null;
  let scrollerInfo = null;
  if (scroller) {
    const sr = scroller.getBoundingClientRect();
    sr; // bounds
    const sc = getComputedStyle(scroller);
    const slots = Array.from(scroller.querySelectorAll('button[aria-label]'))
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.left >= sr.left - 2 && r.right <= sr.right + 2;
      })
      .map((b) => (b.getAttribute('aria-label') ?? '').split(' · ')[0]);
    scrollerInfo = {
      scrollWidth: scroller.scrollWidth,
      clientWidth: scroller.clientWidth,
      scrollLeft: Math.round(scroller.scrollLeft),
      touchAction: sc.touchAction,
      overscrollBehaviorX: sc.overscrollBehaviorX,
      visibleSlots: slots,
    };
  }
  const healthSection = Array.from(document.querySelectorAll('section')).find((s) =>
    (s.textContent ?? '').includes('La santé de mon restaurant'),
  );
  const amounts = (
    healthSection
      ? Array.from(healthSection.querySelectorAll('span, p, div')).filter(
          (el) => el.children.length === 0 && /€/.test(el.textContent ?? ''),
        )
      : []
  ).map((el) => {
    const s = getComputedStyle(el);
    const text = (el.textContent ?? '').trim();
    const euroIdx = text.lastIndexOf('€');
    let euroSameLine = null;
    let digitsTop = null;
    if (euroIdx > 0) {
      try {
        const before = document.createRange();
        before.setStart(el.firstChild, Math.max(0, euroIdx - 2));
        before.setEnd(el.firstChild, euroIdx - 1);
        const euro = document.createRange();
        euro.setStart(el.firstChild, euroIdx);
        euro.setEnd(el.firstChild, euroIdx + 1);
        const br = before.getClientRects()[0];
        const er = euro.getClientRects()[0];
        if (br && er) {
          euroSameLine = Math.abs(br.top - er.top) < 2;
          digitsTop = Math.round(er.top);
        }
      } catch {
        euroSameLine = null;
      }
    }
    return {
      text,
      ...rectOf(el),
      whiteSpace: s.whiteSpace,
      clipped: el.scrollWidth > el.clientWidth + 1,
      euroSameLine,
    };
  });
  const tabs = document.querySelectorAll('[role="tab"], [role="tablist"]').length;
  const tables = main.querySelectorAll('table').length;
  const text = main.innerText ?? '';
  return {
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyHeight: document.body.scrollHeight,
    targetsCount: interactive.length,
    undersizedCount: undersized.length,
    undersized: undersized.map(
      (e) => `${e.tag}:${e.label} (${e.w}×${e.h})${e.inHeader ? ' [header]' : ''}`,
    ),
    timeline: scrollerInfo,
    amounts,
    tabs,
    tables,
    excludedHits: {
      floorPlan: /plan de salle|placer les tables|floor plan/i.test(text),
      chat: text.includes('Posez votre question') || text.includes('Demander à Companion'),
      notifications: /centre de notifications|notifications/i.test(text),
      callsTable: tables > 0,
    },
    healthText: (healthSection?.innerText ?? '').slice(0, 400).replace(/\n+/g, ' | '),
  };
};

async function measureViewport(
  browser,
  viewport,
  theme,
  scenario = 'pendant-diner',
  hasTouch = false,
) {
  const h = await openHarness(browser, scenario, { viewport, theme, hasTouch });
  const { page, context, writes } = h;
  try {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const result = await page.evaluate(MEASURE_FN);
    // Bas de page vs nav flottante
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    result.bottom = await page.evaluate(() => {
      const fixed = Array.from(document.querySelectorAll('body *'))
        .filter((el) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return (
            s.position === 'fixed' &&
            r.bottom >= window.innerHeight - 2 &&
            r.height > 30 &&
            r.width > 200
          );
        })
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: (el.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
          top: Math.round(el.getBoundingClientRect().top),
          h: Math.round(el.getBoundingClientRect().height),
        }));
      const nav = fixed.find((f) => f.text.length > 0) ?? fixed[0] ?? null;
      const sections = Array.from(document.querySelectorAll('main section'));
      const last = sections[sections.length - 1];
      const lastBottom = last ? Math.round(last.getBoundingClientRect().bottom) : null;
      const mainEl = document.querySelector('main');
      return {
        fixed,
        nav,
        lastSectionBottom: lastBottom,
        mainBottom: mainEl ? Math.round(mainEl.getBoundingClientRect().bottom) : null,
        overlap: nav && lastBottom !== null ? lastBottom > nav.top + 1 : null,
      };
    });
    result.writes = writes.length;
    // Interactions tactiles sur 390
    if (hasTouch) {
      await page.evaluate(() =>
        document
          .querySelector('section[aria-label="Mon restaurant aujourd’hui"]')
          ?.scrollIntoView({ block: 'start' }),
      );
      await page.waitForTimeout(400);
      const timeline = {};
      try {
        const slot = page.locator('button[aria-label^="20:00"]').first();
        await slot.tap({ timeout: 5000 });
        await page.waitForTimeout(500);
        timeline.tapOpensDetail = await page.evaluate(() =>
          Boolean(document.querySelector('[aria-label^="Détail du créneau"]')),
        );
        const close = page.locator('button[aria-label="Fermer le détail du créneau"]');
        if (await close.count()) {
          await close.first().tap();
          await page.waitForTimeout(400);
        }
        timeline.detailClosedByTap =
          (await page.locator('[aria-label^="Détail du créneau"]').count()) === 0;
      } catch (error) {
        timeline.tapError = String(error).slice(0, 200);
      }
      try {
        const scrollerBox = await page.evaluate(() => {
          const svc = document.querySelector('section[aria-label="Mon restaurant aujourd’hui"]');
          const sc = Array.from(svc?.querySelectorAll('.overflow-x-auto') ?? []).find(
            (el) => el.scrollWidth > el.clientWidth + 1,
          );
          if (!sc) return null;
          sc.scrollIntoView({ block: 'center' });
          const r = sc.getBoundingClientRect();
          return {
            x: Math.round(r.x + r.width / 2),
            y: Math.round(r.y + r.height / 2),
            left: Math.round(sc.scrollLeft),
          };
        });
        if (scrollerBox) {
          const cdp = await context.newCDPSession(page);
          const beforeY = await page.evaluate(() => window.scrollY);
          const beforeX = await page.evaluate(() => {
            const svc = document.querySelector('section[aria-label="Mon restaurant aujourd’hui"]');
            const sc = Array.from(svc?.querySelectorAll('.overflow-x-auto') ?? []).find(
              (el) => el.scrollWidth > el.clientWidth + 1,
            );
            return sc ? Math.round(sc.scrollLeft) : null;
          });
          await cdp.send('Input.synthesizeScrollGesture', {
            x: scrollerBox.x,
            y: scrollerBox.y,
            xDistance: -140,
            yDistance: 0,
            gestureSourceType: 'touch',
            speed: 800,
          });
          await page.waitForTimeout(500);
          const afterX = await page.evaluate(() => {
            const svc = document.querySelector('section[aria-label="Mon restaurant aujourd’hui"]');
            const sc = Array.from(svc?.querySelectorAll('.overflow-x-auto') ?? []).find(
              (el) => el.scrollWidth > el.clientWidth + 1,
            );
            return sc ? Math.round(sc.scrollLeft) : null;
          });
          await page.waitForTimeout(250);
          await cdp.send('Input.synthesizeScrollGesture', {
            x: scrollerBox.x,
            y: scrollerBox.y,
            xDistance: 0,
            yDistance: -200,
            gestureSourceType: 'touch',
            speed: 800,
          });
          await page.waitForTimeout(500);
          const afterY = await page.evaluate(() => window.scrollY);
          timeline.horizontalGesture = { beforeX, afterX, deltaX: afterX - beforeX };
          timeline.verticalGesture = { beforeY, afterY, deltaY: afterY - beforeY };
        }
      } catch (error) {
        timeline.gestureError = String(error).slice(0, 300);
      }
      result.touch = timeline;
    }
    log.viewports[`${viewport.width}x${viewport.height}-${theme}${hasTouch ? '-touch' : ''}`] =
      result;
  } finally {
    await context.close();
  }
}

async function measureReducedMotion(browser) {
  for (const vp of [
    { name: '1440x900', width: 1440, height: 900 },
    { name: '390x844', width: 390, height: 844 },
  ]) {
    const h = await openHarness(browser, 'pendant-diner', {
      viewport: vp,
      theme: 'dark',
      reducedMotion: 'reduce',
    });
    const { page, context } = h;
    try {
      await page.waitForTimeout(600);
      const res = await page.evaluate(() => {
        const parseMs = (v) => {
          if (!v) return 0;
          const parts = String(v)
            .split(',')
            .map((s) => s.trim());
          return Math.max(
            ...parts.map((p) => (p.endsWith('ms') ? parseFloat(p) : parseFloat(p) * 1000)),
          );
        };
        let maxAnim = 0;
        let maxTrans = 0;
        let infinite = 0;
        let over50 = [];
        for (const el of document.querySelectorAll('body *')) {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none')
            continue;
          const a = parseMs(s.animationDuration);
          const t = parseMs(s.transitionDuration);
          if (a > maxAnim) maxAnim = a;
          if (t > maxTrans) maxTrans = t;
          if (s.animationIterationCount === 'infinite' && a > 0) infinite += 1;
          if ((a > 50 || t > 50) && over50.length < 8)
            over50.push({
              tag: el.tagName.toLowerCase(),
              cls: (el.className || '').toString().slice(0, 60),
              a,
              t,
            });
        }
        return {
          maxAnimationDurationMs: maxAnim,
          maxTransitionDurationMs: maxTrans,
          infiniteAnimations: infinite,
          over50,
        };
      });
      log.reducedMotion[vp.name] = res;
    } finally {
      await context.close();
    }
  }
}

const CONTRAST_FN = () => {
  const parse = (str) => {
    const m = String(str).match(/rgba?\(([^)]+)\)/);
    if (!m) return [0, 0, 0, 0];
    const p = m[1]
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  const composite = (fg, bg) => {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
      1,
    ];
  };
  const lum = (c) => {
    const v = c.slice(0, 3).map((x) => {
      const n = x / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const ratio = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const rootBg = parse(getComputedStyle(document.documentElement).backgroundColor);
  const bodyBg = parse(getComputedStyle(document.body).backgroundColor);
  const base = rootBg[3] > 0 ? rootBg : bodyBg[3] > 0 ? bodyBg : [255, 255, 255, 1];
  const failures = [];
  const all = [];
  for (const el of document.querySelectorAll('body *')) {
    const direct = Array.from(el.childNodes).filter(
      (n) => n.nodeType === 3 && n.textContent.trim().length > 0,
    );
    if (!direct.length) continue;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none')
      continue;
    if (el.closest('[aria-hidden="true"]')) continue;
    const chain = [];
    let n = el;
    while (n) {
      chain.push(n);
      n = n.parentElement;
    }
    chain.reverse();
    let bg = base.slice();
    let opacity = 1;
    for (const a of chain) {
      const as = getComputedStyle(a);
      const bgc = parse(as.backgroundColor);
      if (bgc[3] > 0) bg = composite(bgc, bg);
      opacity *= parseFloat(as.opacity || '1');
    }
    if (s.backgroundImage && s.backgroundImage !== 'none') {
      /* les dégradés ne sont pas gérés : signalé */
    }
    const fg = parse(s.color);
    const eff = composite([fg[0], fg[1], fg[2], fg[3] * opacity], bg);
    const size = parseFloat(s.fontSize);
    const weight = parseInt(s.fontWeight, 10) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const th = large ? 3 : 4.5;
    const cr = ratio(eff, bg);
    const textSnippet = direct
      .map((t) => t.textContent.trim())
      .join(' ')
      .slice(0, 60);
    const entry = {
      text: textSnippet,
      ratio: Math.round(cr * 100) / 100,
      threshold: th,
      size: Math.round(size * 10) / 10,
      weight,
      color: s.color,
      bg: `rgb(${Math.round(bg[0])}, ${Math.round(bg[1])}, ${Math.round(bg[2])})`,
      cls: (el.className || '').toString().slice(0, 50),
    };
    all.push(entry);
    if (cr + 0.02 < th) failures.push(entry);
  }
  all.sort((a, b) => a.ratio - b.ratio);
  return {
    checkedTextElements: all.length,
    failures: failures.length,
    worst: all.slice(0, 8),
    failuresList: failures.slice(0, 15),
  };
};

async function measureContrast(browser, scenario, viewport, theme) {
  const h = await openHarness(browser, scenario, { viewport, theme });
  const { page, context } = h;
  try {
    await page.waitForTimeout(400);
    log.contrasts[`${scenario}-${viewport.width}x${viewport.height}-${theme}`] =
      await page.evaluate(CONTRAST_FN);
  } finally {
    await context.close();
  }
}

async function measureScope(browser) {
  const h = await openHarness(browser, 'pendant-diner', {
    viewport: { width: 1440, height: 900 },
    theme: 'dark',
  });
  const { page, context } = h;
  try {
    log.scope = await page.evaluate(() => {
      const railLinks = Array.from(document.querySelectorAll('nav a[href], aside a[href]')).map(
        (a) => a.getAttribute('href'),
      );
      const main = document.querySelector('main');
      return {
        navLinksCount: railLinks.length,
        hasFloorPlanLinkInMain: /floor-plan/.test(main?.innerHTML ?? ''),
        hasNewTabRole: document.querySelectorAll('[role="tab"]').length,
        buttonsTop: Array.from(document.querySelectorAll('header button, header a[href]')).map(
          (b) => (b.getAttribute('aria-label') || b.textContent || '').trim(),
        ),
        headings: Array.from(document.querySelectorAll('main h1, main h2')).map((h) =>
          h.textContent.trim(),
        ),
        routeLinksInMain: Array.from(main?.querySelectorAll('a[href]') ?? [])
          .map((a) => a.getAttribute('href'))
          .filter((v, i, arr) => arr.indexOf(v) === i),
      };
    });
  } finally {
    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    await measureViewport(browser, { width: 390, height: 844 }, 'dark', 'pendant-diner', true);
    await measureViewport(browser, { width: 390, height: 844 }, 'light', 'pendant-diner', false);
    await measureViewport(browser, { width: 375, height: 812 }, 'dark', 'pendant-diner', true);
    await measureViewport(browser, { width: 375, height: 812 }, 'light', 'pendant-diner', false);
    await measureViewport(browser, { width: 820, height: 1180 }, 'dark', 'pendant-diner', true);
    await measureViewport(browser, { width: 820, height: 1180 }, 'light', 'pendant-diner', false);
    await measureReducedMotion(browser);
    await measureContrast(browser, 'pendant-diner', { width: 1440, height: 900 }, 'dark');
    await measureContrast(browser, 'pendant-diner', { width: 1440, height: 900 }, 'light');
    await measureContrast(browser, 'pendant-diner', { width: 390, height: 844 }, 'dark');
    await measureContrast(browser, 'pendant-diner', { width: 390, height: 844 }, 'light');
    await measureContrast(browser, 'tres-charge', { width: 1440, height: 900 }, 'dark');
    await measureScope(browser);
  } finally {
    await browser.close();
  }
  log.checks = {
    overflowViewports: Object.entries(log.viewports)
      .filter(([, v]) => v.scrollWidth !== v.innerWidth)
      .map(([k]) => k),
    viewportsMeasured: Object.keys(log.viewports).length,
    contrastFailures: Object.entries(log.contrasts).map(([k, v]) => ({
      key: k,
      failures: v.failures,
      checked: v.checkedTextElements,
    })),
    reducedMotionMaxOver50: Object.entries(log.reducedMotion).map(([k, v]) => ({
      key: k,
      over50: v.over50.length,
      infinite: v.infiniteAnimations,
    })),
    totalWrites: Object.values(log.viewports).reduce((s, v) => s + (v.writes ?? 0), 0),
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('MOBILE_A11Y', JSON.stringify(log.checks));
}

main().catch((error) => {
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  console.error(error);
  process.exit(1);
});
