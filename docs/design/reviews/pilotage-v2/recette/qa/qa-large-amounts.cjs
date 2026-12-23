/**
 * QA Pilotage V2 (t_8e6ef88a) — montants élevés et nom d'établissement long (375/390) :
 * vérifie qu'aucun montant n'est coupé ni aucun « € » orphelin, et qu'aucun débordement n'apparaît.
 * Fixtures isolées modifiées en interception QA (stats 7d surchargées), aucune écriture.
 * Sortie : captures/qa-etats/grosses-valeurs-*.png + preuves/qa/09-grosses-valeurs.json
 *
 * Usage : node docs/design/reviews/pilotage-v2/recette/qa/qa-large-amounts.cjs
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
const LOG_PATH = path.join(
  ROOT,
  'docs/design/reviews/pilotage-v2/preuves/qa/09-grosses-valeurs.json',
);
const OUT = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/qa-etats');
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((c) => fs.existsSync(c));

const SCENARIO = FIXTURES.scenarios['pendant-diner'];
const STATS_KEY = 'dashboard/stats?period=7d';
const BIG_STATS = {
  ...SCENARIO.routes[STATS_KEY],
  total_reservations: 3456,
  covers: 12345,
  estimated_revenue: 1234567,
  call_reservations: 987,
  total_calls: 4321,
};
const LONG_SITES = {
  accountId: 'org_demo',
  activeSiteId: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
  sites: [
    {
      id: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
      name: 'Le Grand Restaurant du Vieux Port — Table & Comptoir',
      siteStatus: 'ACTIVE',
      isPrimary: true,
      role: 'OWNER',
    },
  ],
};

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
  note: 'stats 7d surchargées (1 234 567 €, 12 345 couverts) + nom d’établissement long',
  viewports: {},
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  try {
    for (const [vp, theme] of [
      [{ width: 375, height: 812 }, 'dark'],
      [{ width: 390, height: 844 }, 'light'],
      [{ width: 1440, height: 900 }, 'dark'],
    ]) {
      const context = await browser.newContext({
        viewport: vp,
        colorScheme: theme,
        timezoneId: 'Europe/Paris',
      });
      await context.addInitScript((t) => {
        try {
          localStorage.setItem('sokar-dashboard-theme', t);
        } catch {}
      }, theme);
      const page = await context.newPage();
      await page.route('**/api/proxy/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
        if (pathname === 'restaurants/sites')
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(LONG_SITES),
          });
        const key = matchFixture(pathname, url.search);
        if (key === STATS_KEY)
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(BIG_STATS),
          });
        if (key && SCENARIO.routes[key] !== undefined)
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(SCENARIO.routes[key]),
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
      await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForSelector('[data-day-banner]', { timeout: 30000 });
      await page.waitForTimeout(1500);
      const data = await page.evaluate(() => {
        const health = Array.from(document.querySelectorAll('section')).find((s) =>
          (s.textContent ?? '').includes('La santé de mon restaurant'),
        );
        const amounts = [];
        for (const el of health?.querySelectorAll('span,p,div') ?? []) {
          if (el.children.length > 0 || !/€/.test(el.textContent ?? '')) continue;
          const s = getComputedStyle(el);
          const text = el.textContent.trim();
          const idx = text.lastIndexOf('€');
          let euroSameLine = null;
          try {
            const b = document.createRange();
            b.setStart(el.firstChild, Math.max(0, idx - 2));
            b.setEnd(el.firstChild, idx - 1);
            const e = document.createRange();
            e.setStart(el.firstChild, idx);
            e.setEnd(el.firstChild, idx + 1);
            const br = b.getClientRects()[0];
            const er = e.getClientRects()[0];
            if (br && er) euroSameLine = Math.abs(br.top - er.top) < 2;
          } catch {
            euroSameLine = null;
          }
          const r = el.getBoundingClientRect();
          amounts.push({
            text,
            rect: { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) },
            whiteSpace: s.whiteSpace,
            clipped: el.scrollWidth > el.clientWidth + 1,
            euroSameLine,
            insideViewport: r.right <= window.innerWidth && r.left >= 0,
          });
        }
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          amounts,
          healthText: (health?.innerText ?? '').slice(0, 400).replace(/\n+/g, ' | '),
          siteLabel: document
            .querySelector('header')
            ?.innerText?.slice(0, 120)
            ?.replace(/\n+/g, ' | '),
        };
      });
      const name = `grosses-valeurs-${vp.width}x${vp.height}-${theme}`;
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      log.viewports[`${vp.width}x${vp.height}-${theme}`] = { name, ...data };
      await context.close();
    }
  } finally {
    await browser.close();
  }
  log.checks = {
    overflow: Object.entries(log.viewports)
      .filter(([, v]) => v.scrollWidth !== v.innerWidth)
      .map(([k]) => k),
    amountsChecked: Object.values(log.viewports).reduce((s, v) => s + v.amounts.length, 0),
    clippedOrEuroOrphan: Object.entries(log.viewports).flatMap(([k, v]) =>
      v.amounts
        .filter((a) => a.clipped || a.euroSameLine === false || !a.insideViewport)
        .map(
          (a) =>
            `${k}: ${a.text} clipped=${a.clipped} euroSameLine=${a.euroSameLine} inViewport=${a.insideViewport}`,
        ),
    ),
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('LARGE_AMOUNTS', JSON.stringify(log.checks));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
