const fs = require('fs');
const path = require('path');
const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');
const ROOT = '/Users/hamza/Projects/Suppernote';
const FIXTURES = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json'),
    'utf8',
  ),
);
const API = 'http://127.0.0.1:4000';
const BASE = 'http://localhost:3000';
const EXE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DEMO_SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';

function handlerFor(scenario) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    if (pathname === 'restaurants/sites') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accountId: 'org_demo',
          activeSiteId: DEMO_SITE,
          sites: [
            {
              id: DEMO_SITE,
              name: 'Carmelo',
              siteStatus: 'ACTIVE',
              isPrimary: true,
              role: 'OWNER',
            },
          ],
        }),
      });
    }
    let key = null;
    const full = pathname + url.search;
    if (scenario.routes[full]) key = full;
    else if (pathname === 'dashboard/service-context') key = 'dashboard/service-context';
    else if (pathname === 'dashboard/stats') key = 'dashboard/stats?period=7d';
    else if (pathname === 'dashboard/analytics') key = 'dashboard/analytics?period=7d';
    if (key && scenario.routes[key]) {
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
    } catch {
      await route.fulfill({ status: 502, body: '{}' });
    }
  };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    timezoneId: 'Europe/Paris',
  });
  const page = await context.newPage();
  await page.route('**/api/proxy/**', handlerFor(FIXTURES.scenarios['pendant-diner']));
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#pilotage-title', { timeout: 45000 });
  await page.waitForTimeout(1600);
  const before = await page.evaluate(() => {
    const main = document.querySelector('.dashboard-shell-content');
    const s = getComputedStyle(main);
    const last = Array.from(document.querySelectorAll('section')).pop();
    const nav = document.querySelector('.dashboard-mobile-nav');
    return {
      mainPaddingBottom: s.paddingBottom,
      mainPaddingTop: s.paddingTop,
      mainClass: main.className,
      mainScrollHeight: main.scrollHeight,
      docScrollHeight: document.documentElement.scrollHeight,
      lastSectionLabel: last?.getAttribute('aria-labelledby') || last?.getAttribute('aria-label'),
      lastSectionBottomDoc: Math.round(last.getBoundingClientRect().bottom + window.scrollY),
      navTop: Math.round(nav.getBoundingClientRect().top + window.scrollY),
      navHeight: Math.round(nav.getBoundingClientRect().height),
    };
  });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const last = Array.from(document.querySelectorAll('section')).pop();
    const nav = document.querySelector('.dashboard-mobile-nav');
    return {
      scrollY: Math.round(window.scrollY),
      maxScroll: document.documentElement.scrollHeight - window.innerHeight,
      lastSectionBottom: Math.round(last.getBoundingClientRect().bottom),
      navTop: Math.round(nav.getBoundingClientRect().top),
      gap: Math.round(nav.getBoundingClientRect().top - last.getBoundingClientRect().bottom),
    };
  });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ before, after }, null, 2));
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
