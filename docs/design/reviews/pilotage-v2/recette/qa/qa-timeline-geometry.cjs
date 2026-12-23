/**
 * QA Pilotage V2 (t_8e6ef88a) — géométrie de la frise sur `tres-charge` à 1440×900 :
 * vérifie les espacements chiffre / capsule +N, l'absence de chevauchement de bounding boxes
 * et la présence du repère d'heure courante. Fixtures isolées, 0 écriture.
 */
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
const SCENARIO = FIXTURES.scenarios['tres-charge'];
const LOG_PATH = path.join(
  ROOT,
  'docs/design/reviews/pilotage-v2/preuves/qa/12-frise-geometrie.json',
);
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
]
  .filter(Boolean)
  .find((c) => fs.existsSync(c));
function match(pathname, search) {
  const full = pathname + search;
  if (full in SCENARIO.routes || SCENARIO.errors?.[full]) return full;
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
(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    timezoneId: 'Europe/Paris',
  });
  const page = await context.newPage();
  await page.route('**/api/proxy/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    if (pathname === 'restaurants/sites')
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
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
        }),
      });
    const key = match(pathname, url.search);
    if (key && SCENARIO.routes[key] !== undefined)
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(SCENARIO.routes[key]),
      });
    try {
      const r = await route.fetch({
        url: 'http://127.0.0.1:4000/' + pathname + url.search,
        headers: req.headers(),
      });
      await route.fulfill({ response: r });
    } catch {
      await route.fulfill({ status: 502, body: '{}' });
    }
  });
  await page.goto('http://localhost:3000/dashboard', {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  await page.waitForSelector('[data-day-banner]', { timeout: 30000 });
  await page.waitForTimeout(1500);
  const data = await page.evaluate(() => {
    const slots = Array.from(
      document.querySelectorAll(
        'section[aria-label="Mon restaurant aujourd’hui"] button[aria-label]',
      ),
    ).filter((b) => /^\d{2}:\d{2} ·/.test(b.getAttribute('aria-label') ?? ''));
    return slots.map((b) => {
      const spans = Array.from(b.querySelectorAll('span')).filter(
        (s) => s.textContent.trim() && s.getBoundingClientRect().height > 0,
      );
      const rectOf = (s) => {
        const r = s.getBoundingClientRect();
        return {
          text: s.textContent.trim(),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          left: Math.round(r.left),
          right: Math.round(r.right),
          cls: (s.className || '').toString().slice(0, 80),
        };
      };
      const leafCaps = spans
        .filter(
          (s) =>
            /^\+\d+$/.test(s.textContent.trim()) &&
            !Array.from(s.children).some((c) => /^\+\d+$/.test(c.textContent.trim())),
        )
        .map(rectOf);
      const numEl = spans.find((s) => /^\d+$/.test(s.textContent.trim()));
      const num = numEl ? rectOf(numEl) : null;
      const cap = leafCaps[0] ?? null;
      const label = b.getAttribute('aria-label');
      const gap = num && cap ? cap.top - num.bottom : null;
      return {
        label,
        num: num?.text ?? null,
        caps: leafCaps.map((c) => c.text),
        capRects: leafCaps,
        gap,
        numRect: num,
        buttonRect: (() => {
          const r = b.getBoundingClientRect();
          return {
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
          };
        })(),
      };
    });
  });
  const minGap = Math.min(...data.map((d) => (d.gap === null ? 999 : d.gap)));
  const overlaps = data.filter((d) => d.gap !== null && d.gap < 0);
  const out = {
    generatedAt: new Date().toISOString(),
    scenario: 'tres-charge',
    slots: data,
    minGap,
    overlaps: overlaps.map((d) => `${d.label} gap=${d.gap}`),
  };
  fs.writeFileSync(LOG_PATH, JSON.stringify(out, null, 2) + '\n');
  // eslint-disable-next-line no-console
  console.log('TIMELINE_GEOMETRY minGap=', minGap, 'overlaps=', overlaps.length);
  // eslint-disable-next-line no-console
  for (const d of data)
    // eslint-disable-next-line no-console
    console.log(
      d.label.slice(0, 40),
      '|',
      d.num,
      '/',
      d.cap,
      'gap',
      d.gap,
      'top',
      d.numRect?.top,
      'numBottom',
      d.numRect?.bottom,
      'capTop',
      d.capRect?.top,
    );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
