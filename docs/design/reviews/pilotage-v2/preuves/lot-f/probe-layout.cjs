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
const EXECUTABLE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DEMO_SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';

function handlerFor(scenario) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    if (pathname === 'restaurants/sites' && scenario.role) {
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
              role: scenario.role,
            },
          ],
        }),
      });
    }
    let key = null;
    const full = pathname + url.search;
    if (scenario.routes[full]) key = full;
    else if (pathname === 'decisions' && url.search.includes('ACTION_REQUIRED'))
      key = 'decisions?category=ACTION_REQUIRED&limit=10';
    else if (pathname === 'decisions' && url.search.includes('SUGGESTION'))
      key = 'decisions?category=SUGGESTION&limit=3';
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

async function open(browser, scenarioId, viewport, theme) {
  const scenario = FIXTURES.scenarios[scenarioId];
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
    timezoneId: 'Europe/Paris',
  });
  await context.addInitScript((t) => {
    try {
      localStorage.setItem('sokar-dashboard-theme', t);
    } catch {}
  }, theme);
  const page = await context.newPage();
  await page.route('**/api/proxy/**', handlerFor(scenario));
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#pilotage-title', { timeout: 45000 });
  await page.waitForTimeout(1600);
  return { context, page };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true });
  const out = {};

  // 1) Géométrie mobile 390×844 et 375×812 — pendant dîner.
  for (const vp of [
    { width: 390, height: 844 },
    { width: 375, height: 812 },
  ]) {
    const { context, page } = await open(browser, 'pendant-diner', vp, 'dark');
    out[`mobile-${vp.width}`] = await page.evaluate(() => {
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return {
          top: Math.round(b.top + window.scrollY),
          bottom: Math.round(b.bottom + window.scrollY),
          left: Math.round(b.left),
          right: Math.round(b.right),
          h: Math.round(b.height),
        };
      };
      const timelineScroll = document.querySelector(
        'section[aria-label="Mon restaurant aujourd’hui"] .overflow-x-auto',
      );
      const nav = document.querySelector('.dashboard-mobile-nav');
      const navB = nav ? nav.getBoundingClientRect() : null;
      const card = document.querySelector(
        'section[aria-label="Mon restaurant aujourd’hui"] .rounded-2xl',
      );
      const cardStyle = card ? getComputedStyle(card) : null;
      return {
        innerHeight: window.innerHeight,
        h1: r('h1'),
        card: r('section[aria-label="Mon restaurant aujourd’hui"] .rounded-2xl'),
        headline: r('section[aria-label="Mon restaurant aujourd’hui"] .text-4xl'),
        timelineTitle: r('section[aria-label="Mon restaurant aujourd’hui"] h3'),
        timelineScroll: timelineScroll
          ? {
              clientWidth: timelineScroll.clientWidth,
              scrollWidth: timelineScroll.scrollWidth,
              scrollLeft: Math.round(timelineScroll.scrollLeft),
            }
          : null,
        servicesTitle: Array.from(
          document.querySelectorAll('section[aria-label="Mon restaurant aujourd’hui"] h3'),
        ).map((el) => ({
          text: el.textContent.trim(),
          top: Math.round(el.getBoundingClientRect().top + window.scrollY),
        })),
        attentionTitle: r('#pilotage-attention-title'),
        attentionCard: r(
          '#pilotage-attention-title + .rounded-2xl, #pilotage-attention-title + div',
        ),
        attentionArticle: r('#pilotage-primary-decision-title'),
        navTop: navB ? Math.round(navB.top) : null,
        cardPadding: cardStyle ? { top: cardStyle.paddingTop, left: cardStyle.paddingLeft } : null,
      };
    });
    await context.close();
  }

  // 2) Alignements de padding des cartes (desktop 1440, pendant-dîner dark).
  {
    const { context, page } = await open(
      browser,
      'pendant-diner',
      { width: 1440, height: 900 },
      'dark',
    );
    out.desktopAlign = await page.evaluate(() => {
      const leftOf = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          left: Math.round(r.left),
          right: Math.round(r.right),
          paddingLeft: getComputedStyle(el).paddingLeft,
          paddingRight: getComputedStyle(el).paddingRight,
        };
      };
      const cards = Array.from(
        document.querySelectorAll('main section > .rounded-2xl, main section > div.rounded-2xl'),
      ).map((el) => ({
        cls: el.className.slice(0, 70),
        left: Math.round(el.getBoundingClientRect().left),
        right: Math.round(el.getBoundingClientRect().right),
        pLeft: getComputedStyle(el).paddingLeft,
      }));
      // positions d'éléments dans les cartes
      const innerLeft = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        return Math.round(el.getBoundingClientRect().left);
      };
      return {
        h1: leftOf('h1'),
        cards,
        inner: {
          headline: innerLeft('section[aria-label="Mon restaurant aujourd’hui"] .text-4xl'),
          timelineTitle: innerLeft('section[aria-label="Mon restaurant aujourd’hui"] h3'),
          attentionTitle: innerLeft('#pilotage-attention-title'),
          attentionBadge: innerLeft(
            '#pilotage-attention-title + .rounded-2xl [class*="rounded-full"], #pilotage-attention-title ~ .rounded-2xl span',
          ),
          suppernoteTitle: innerLeft('#pilotage-suppernote-title'),
          suppernoteFacts: innerLeft(
            '#pilotage-suppernote-title + div, #pilotage-suppernote-title ~ div',
          ),
          healthTitle: innerLeft('#pilotage-health-title'),
          healthCaption: innerLeft('#pilotage-health-title ~ span, #pilotage-health-title + div'),
        },
        headingTops: Array.from(document.querySelectorAll('main section h2')).map((h) => ({
          text: h.textContent.trim().slice(0, 40),
          fontSize: getComputedStyle(h).fontSize,
          top: Math.round(h.getBoundingClientRect().top + window.scrollY),
        })),
      };
    });
    await context.close();
  }

  // 3) Couleurs segments frise : contraste sur fond carte, passé/futur, dark + light.
  function relLum([r, g, b]) {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function contrast(a, b) {
    const l1 = relLum(a);
    const l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function blend(fg, bg, alpha) {
    return fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));
  }
  const brand = [142, 135, 123];
  const darkCard = [22, 22, 22];
  const lightCard = [250, 249, 248];
  out.segmentContrast = {
    brandOnDarkCard: contrast(brand, darkCard).toFixed(2),
    brandOnLightCard: contrast(brand, lightCard).toFixed(2),
    futureDark38: contrast(blend(brand, darkCard, 0.38), darkCard).toFixed(2),
    futureLight60: contrast(blend(brand, lightCard, 0.6), lightCard).toFixed(2),
    futureDark50: contrast(blend(brand, darkCard, 0.5), darkCard).toFixed(2),
    futureLight80: contrast(blend(brand, lightCard, 0.8), lightCard).toFixed(2),
    futureLight90: contrast(blend(brand, lightCard, 0.9), lightCard).toFixed(2),
    brand45OnLight: contrast(blend(brand, lightCard, 0.45), lightCard).toFixed(2),
  };

  // 4) Vérif tokens réels depuis le DOM (couleurs calculées).
  {
    const { context, page } = await open(
      browser,
      'pendant-diner',
      { width: 1440, height: 900 },
      'dark',
    );
    out.tokens = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        background: cs.getPropertyValue('--background').trim(),
        card: cs.getPropertyValue('--card').trim(),
        brand: cs.getPropertyValue('--brand').trim(),
        mutedForeground: cs.getPropertyValue('--muted-foreground').trim(),
        foreground: cs.getPropertyValue('--foreground').trim(),
        bodyBg: getComputedStyle(document.body).backgroundColor,
        cardBg: getComputedStyle(
          document.querySelector('section[aria-label="Mon restaurant aujourd’hui"] .rounded-2xl'),
        ).backgroundColor,
      };
    });
    await context.close();
  }

  // eslint-disable-next-line no-console
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
