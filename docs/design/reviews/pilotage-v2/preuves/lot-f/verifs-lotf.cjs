/**
 * Vérifications Lot F — barre mobile, clavier/focus, états de longueur et montants élevés.
 * Usage : node docs/design/reviews/pilotage-v2/preuves/lot-f/verifs-lotf.cjs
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
const API = 'http://127.0.0.1:4000';
const BASE = 'http://localhost:3000';
const EXE =
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DEMO_SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';

function handlerFor(scenario, options = {}) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    if (pathname === 'restaurants/sites') {
      const name = options.longSiteName || 'Carmelo';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accountId: 'org_demo',
          activeSiteId: DEMO_SITE,
          sites: [{ id: DEMO_SITE, name, siteStatus: 'ACTIVE', isPrimary: true, role: 'OWNER' }],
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
      let payload = scenario.routes[key];
      if (options.stressAmounts && key === 'dashboard/stats?period=7d') {
        payload = {
          ...payload,
          total_reservations: 12345,
          covers: 98765,
          estimated_revenue: 1234567,
        };
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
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

async function open(browser, viewport, theme, options = {}) {
  const scenario = FIXTURES.scenarios[options.scenario || 'pendant-diner'];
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
  await page.route('**/api/proxy/**', handlerFor(scenario, options));
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#pilotage-title', { timeout: 45000 });
  await page.waitForTimeout(1600);
  return { context, page };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const out = { barClearance: [], keyboard: {}, stress: [] };

  // 1) Barre mobile : rien de masqué définitivement en bas de page.
  for (const [vp, label] of [
    [{ width: 820, height: 1180 }, '820x1180'],
    [{ width: 390, height: 844 }, '390x844'],
    [{ width: 375, height: 812 }, '375x812'],
  ]) {
    for (const theme of ['dark', 'light']) {
      const { context, page } = await open(browser, vp, theme);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(400);
      const res = await page.evaluate(() => {
        const nav = document.querySelector('.dashboard-mobile-nav');
        const sections = Array.from(document.querySelectorAll('main section'));
        const last = sections[sections.length - 1];
        const navRect = nav.getBoundingClientRect();
        const lastRect = last.getBoundingClientRect();
        return {
          lastSectionLabel: last.getAttribute('aria-label') || last.getAttribute('aria-labelledby'),
          navTop: Math.round(navRect.top),
          lastBottom: Math.round(lastRect.bottom),
          clearance: Math.round(navRect.top - lastRect.bottom),
          atBottom:
            Math.abs(
              window.scrollY - (document.documentElement.scrollHeight - window.innerHeight),
            ) <= 2,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      out.barClearance.push({ viewport: label, theme, ...res });
      await context.close();
    }
  }

  // 2) Clavier : ordre logique, focus visible, frise (flèches/Entrée/Échap), fin de course.
  {
    const { context, page } = await open(browser, { width: 1440, height: 900 }, 'dark');
    const seen = [];
    let invisible = 0;
    await page.locator('body').click({ position: { x: 5, y: 400 } });
    for (let i = 0; i < 70; i += 1) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const ring =
          (s.boxShadow && s.boxShadow !== 'none') ||
          (s.outlineStyle && s.outlineStyle !== 'none' && parseFloat(s.outlineWidth || '0') > 0);
        const inMain = Boolean(el.closest('main'));
        return {
          tag: el.tagName,
          label: (el.getAttribute('aria-label') || el.textContent || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 48),
          inMain,
          ring: Boolean(ring),
          visible: r.width > 0 && r.height > 0,
          cls: (el.className || '').toString().slice(0, 80),
        };
      });
      if (!info) continue;
      seen.push(info);
      if (!info.ring) invisible += 1;
    }
    const mainSeen = seen.filter((s) => s.inMain);
    out.keyboard.tabOrder = {
      totalStops: seen.length,
      mainStops: mainSeen.length,
      withoutVisibleFocusRing: invisible,
      labels: mainSeen.map((s) => s.label).slice(0, 30),
    };

    // Frise au clavier : flèche droite, Entrée, Échap.
    const slot = page.locator('button[data-tone]').first();
    await slot.focus();
    const firstLabel = await page.evaluate(() =>
      document.activeElement?.getAttribute('aria-label'),
    );
    await page.keyboard.press('ArrowRight');
    const secondLabel = await page.evaluate(() =>
      document.activeElement?.getAttribute('aria-label'),
    );
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const detailOpen = await page
      .locator('[role="region"][aria-label^="Détail du créneau"]')
      .count();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const detailClosed = await page
      .locator('[role="region"][aria-label^="Détail du créneau"]')
      .count();
    const focusBack = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));

    // Contrôle de période (segmented) au clavier : ring visible.
    const period = page.getByRole('button', { name: '30 jours' });
    await period.focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(1200);
    const periodState = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === '30 jours',
      );
      const s = btn ? getComputedStyle(btn) : null;
      return {
        pressed: btn?.getAttribute('aria-pressed'),
        focusVisible: btn?.matches(':focus-visible') ?? null,
        boxShadow: s?.boxShadow ?? null,
      };
    });
    out.keyboard.timeline = { firstLabel, secondLabel, detailOpen, detailClosed, focusBack };
    out.keyboard.period = periodState;
    out.keyboard.periodRings = [];
    for (const label of ['Aujourd’hui', '7 jours', '30 jours']) {
      const btn = page.getByRole('button', { name: label }).first();
      await btn.focus();
      await page.waitForTimeout(350);
      const st = await btn.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          focusVisible: el.matches(':focus-visible'),
          boxShadow: s.boxShadow,
          height: Math.round(el.getBoundingClientRect().height),
        };
      });
      out.keyboard.periodRings.push({ label, ...st });
    }
    await context.close();
  }

  // 3) États de longueur : nom d'établissement long + valeurs élevées (stats surchargées), 375 & 1440.
  for (const [vp, label] of [
    [{ width: 375, height: 812 }, '375x812'],
    [{ width: 1440, height: 900 }, '1440x900'],
  ]) {
    for (const theme of ['dark', 'light']) {
      const { context, page } = await open(browser, vp, theme, {
        stressAmounts: true,
        longSiteName: 'Le Grand Restaurant du Vieux Port de Marseille — Établissement Principal',
      });
      await page.evaluate(() => {
        const heading = document.querySelector('#pilotage-health-title');
        if (heading) window.scrollTo(0, heading.getBoundingClientRect().top + window.scrollY - 80);
      });
      await page.waitForTimeout(500);
      const res = await page.evaluate(() => {
        const money = Array.from(
          document.querySelectorAll('#pilotage-health-title ~ div span, main span'),
        ).filter((s) => /€/.test(s.textContent || '') && s.children.length === 0);
        const amounts = money.map((el) => {
          const r = el.getBoundingClientRect();
          const card = el.closest('.rounded-2xl')?.getBoundingClientRect();
          return {
            text: el.textContent.trim(),
            right: Math.round(r.right),
            cardRight: card ? Math.round(card.right) : null,
            clipped: card ? r.right > card.right + 1 : false,
            lines: Math.round(r.height / parseFloat(getComputedStyle(el).lineHeight || '24')),
            height: Math.round(r.height),
          };
        });
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          amounts,
          headerSiteOverflow: document.documentElement.scrollWidth > window.innerWidth,
        };
      });
      out.stress.push({ viewport: label, theme, ...res });
      await context.close();
    }
  }

  const outFile = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-f/verifs-lotf.json');
  fs.writeFileSync(outFile, `${JSON.stringify(out, null, 2)}\n`);
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
