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
              role: scenario.role || 'OWNER',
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

async function open(browser, scenarioId, viewport, theme = 'dark') {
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
  await page.waitForTimeout(1800);
  return { context, page };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const out = {};

  // A) Mobile 390 / 375 — pendant dîner : scroll frise, position décision, cibles en-tête.
  for (const vp of [
    { width: 390, height: 844 },
    { width: 375, height: 812 },
  ]) {
    const { context, page } = await open(browser, 'pendant-diner', vp);
    out[`mobile-${vp.width}`] = await page.evaluate(() => {
      const scroller = document.querySelector(
        'section[aria-label="Mon restaurant aujourd’hui"] .overflow-x-auto',
      );
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return {
          top: Math.round(b.top + window.scrollY),
          bottom: Math.round(b.bottom + window.scrollY),
          h: Math.round(b.height),
          w: Math.round(b.width),
        };
      };
      const visibleSlots = scroller
        ? Array.from(scroller.querySelectorAll('button[data-tone]'))
            .filter((b) => {
              const r = b.getBoundingClientRect();
              const s = scroller.getBoundingClientRect();
              return r.left >= s.left - 1 && r.right <= s.right + 1;
            })
            .map((b) => b.getAttribute('aria-label').split(' · ')[0])
        : [];
      const headerButtons = Array.from(
        document.querySelectorAll(
          'a[aria-label="Voir les appels"], a[href="/dashboard/reservations"]',
        ),
      ).map((el) => {
        const b = el.getBoundingClientRect();
        return {
          label: el.getAttribute('aria-label') || el.textContent.trim(),
          w: Math.round(b.width),
          h: Math.round(b.height),
        };
      });
      return {
        timeline: scroller
          ? {
              clientWidth: scroller.clientWidth,
              scrollWidth: scroller.scrollWidth,
              scrollLeft: Math.round(scroller.scrollLeft),
            }
          : null,
        visibleSlots,
        card: rect('section[aria-label="Mon restaurant aujourd’hui"] .rounded-2xl'),
        attentionTitle: rect('#pilotage-attention-title'),
        headerButtons,
        innerHeight: window.innerHeight,
      };
    });
    await context.close();
  }

  // B) Desktop 1440 — alignements de padding, journal, fermé, avant-déjeuner, très chargé.
  {
    const { context, page } = await open(browser, 'pendant-diner', { width: 1440, height: 900 });
    out.desktop = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('main section > .rounded-2xl')).map(
        (el) => ({
          pLeft: getComputedStyle(el).paddingLeft,
          left: Math.round(el.getBoundingClientRect().left),
        }),
      );
      return { cards };
    });
    await page.getByRole('button', { name: 'Journal' }).click();
    await page.waitForTimeout(900);
    out.journalDesktop = await page.evaluate(() => {
      const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).find(
        (d) => d.getBoundingClientRect().width > 0,
      );
      if (!dialog) return null;
      const children = Array.from(dialog.children).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          cls: (el.className || '').toString().slice(0, 50),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          h: Math.round(r.height),
        };
      });
      const close = dialog.querySelector('button[type="button"]') || dialog.querySelector('button');
      const closeRect = close ? close.getBoundingClientRect() : null;
      const closeBtn =
        Array.from(dialog.querySelectorAll('button')).find((b) =>
          (b.getAttribute('aria-label') || b.textContent || '').includes('Fermer'),
        ) || dialog.querySelector(':scope > button');
      const closeB = closeBtn ? closeBtn.getBoundingClientRect() : null;
      return {
        rect: (() => {
          const r = dialog.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x) };
        })(),
        display: getComputedStyle(dialog).display,
        alignContent: getComputedStyle(dialog).alignContent,
        children,
        closeSize: closeB ? { w: Math.round(closeB.width), h: Math.round(closeB.height) } : null,
      };
    });
    await context.close();
  }
  {
    const { context, page } = await open(browser, 'pendant-diner', { width: 390, height: 844 });
    await page.getByRole('button', { name: 'Journal' }).click();
    await page.waitForTimeout(900);
    out.journalMobile = await page.evaluate(() => {
      const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).find(
        (d) => d.getBoundingClientRect().width > 0,
      );
      if (!dialog) return null;
      const closeBtn =
        Array.from(dialog.querySelectorAll('button')).find(
          (b) => (b.getAttribute('aria-label') || b.textContent || '').trim() === 'Fermer',
        ) || dialog.querySelector(':scope > button');
      const r = closeBtn ? closeBtn.getBoundingClientRect() : null;
      const children = Array.from(dialog.children).map((el) => {
        const b = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          top: Math.round(b.top),
          bottom: Math.round(b.bottom),
          h: Math.round(b.height),
        };
      });
      return {
        dialog: (() => {
          const b = dialog.getBoundingClientRect();
          return {
            x: Math.round(b.x),
            y: Math.round(b.y),
            w: Math.round(b.width),
            h: Math.round(b.height),
          };
        })(),
        closeSize: r
          ? {
              w: Math.round(r.width),
              h: Math.round(r.height),
              top: Math.round(r.top),
              right: Math.round(r.right),
            }
          : null,
        children,
      };
    });
    await context.close();
  }
  {
    const { context, page } = await open(browser, 'restaurant-ferme', { width: 1440, height: 900 });
    out.ferme = await page.evaluate(() => {
      const main = document.querySelector('main');
      const txt = main.textContent || '';
      const banner = document.querySelector('[data-day-banner]');
      return {
        fermeCount: (txt.match(/Fermé aujourd’hui/g) || []).length,
        bannerText: banner ? banner.textContent.replace(/\s+/g, ' ').trim() : null,
        headline: document
          .querySelector('section[aria-label="Mon restaurant aujourd’hui"] .text-2xl')
          ?.textContent?.trim(),
      };
    });
    await context.close();
  }
  {
    const { context, page } = await open(browser, 'avant-dejeuner', { width: 1440, height: 900 });
    out.avantDejeuner = await page.evaluate(() => {
      const emptyNote = Array.from(
        document.querySelectorAll('section[aria-label="Mon restaurant aujourd’hui"] span'),
      ).find((s) => s.textContent.trim() === 'Aucune arrivée prévue');
      const r = emptyNote ? emptyNote.getBoundingClientRect() : null;
      return {
        emptyNote: emptyNote
          ? {
              x: Math.round(r.x),
              y: Math.round(r.y),
              w: Math.round(r.width),
              h: Math.round(r.height),
              text: emptyNote.textContent.trim(),
            }
          : null,
      };
    });
    await context.close();
  }
  {
    const { context, page } = await open(browser, 'tres-charge', { width: 1440, height: 900 });
    out.tresCharge = await page.evaluate(() => {
      const capsules = Array.from(
        document.querySelectorAll(
          'section[aria-label="Mon restaurant aujourd’hui"] button[data-tone] span',
        ),
      ).filter((s) => /^\+\d+$/.test(s.textContent.trim()));
      return capsules.slice(0, 6).map((s) => {
        const st = getComputedStyle(s);
        const parentOpacity = getComputedStyle(s.parentElement).opacity;
        return {
          text: s.textContent.trim(),
          opacity: st.opacity,
          parentOpacity,
          color: st.color,
          tone: s.closest('button')?.getAttribute('data-tone'),
        };
      });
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
