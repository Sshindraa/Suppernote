/**
 * L'écran actuel de la Salle (copie de travail) avec le même plan, la même heure, les mêmes
 * réservations, le même rôle et les mêmes appareils que le prototype. `/api/proxy/**` est simulé :
 * rien n'atteint une API ni une base. Demande le dashboard de développement sur le port 3000.
 *   node docs/design/reviews/salle-service-v1/capture-existant.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const S = require('./donnees.js');

const ROOT = path.resolve(__dirname, '../../../..');
const { chromium } = require(
  path.join(ROOT, 'node_modules/.pnpm/playwright@1.61.1/node_modules/playwright'),
);
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  path.join(
    process.env.HOME,
    'Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  ),
].find((candidate) => candidate && fs.existsSync(candidate));
const PREUVES = path.join(__dirname, '../pilotage-v2/preuves');
const BASELINE = JSON.parse(
  fs.readFileSync(path.join(PREUVES, 'lot-e/fixtures/scenarios.json'), 'utf8'),
).scenarios['pendant-diner'].routes;
const OUT = path.join(__dirname, 'captures');
fs.mkdirSync(OUT, { recursive: true });

const SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';
const now = S.hm('19:45');
const iso = (minutes) => new Date(`2026-12-18T${S.clock(minutes)}:00+01:00`).toISOString();
const rows = S.reservationsAt(now).map((r) => ({
  id: r.id,
  tableId: r.table ? r.table.toLowerCase() : null,
  tableName: r.table,
  sectionName: null,
  startsAt: iso(r.start),
  endsAt: iso(r.start + S.MEAL),
  partySize: r.size,
  customerName: r.name,
  state: r.state,
  seatedAt: r.seatedAt ? iso(r.seatedAt) : null,
  reportedDelay: r.delay
    ? {
        minutes: r.delay.minutes,
        reportedAt: iso(r.delay.at),
        expectedAt: iso(r.start + r.delay.minutes),
      }
    : null,
}));
const plan = (name) => {
  const source = S.PLANS[name];
  return {
    id: 'plan',
    name: 'Salle',
    isDefault: true,
    isActive: true,
    width: source.width,
    height: source.height,
    sections: [],
    walls: [],
    tables: source.tables.map((t) => {
      /* T17 est une table tournée d'un quart dans la référence : même rendu côté application. */
      const turned = t.h > t.w;
      const shift = turned ? (t.h - t.w) / 2 : 0;
      return {
        id: t.id.toLowerCase(),
        name: t.id,
        capacity: t.capacity,
        minCapacity: t.minCapacity,
        isActive: true,
        positionX: t.x - shift,
        positionY: t.y + shift,
        width: turned ? t.h : t.w,
        height: turned ? t.w : t.h,
        rotation: turned ? 90 : 0,
        shape: t.shape === 'round' ? 'round' : 'rectangle',
      };
    }),
  };
};

async function install(page, planName) {
  await page.route('**/api/proxy/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const reply = (body, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (route.request().method() !== 'GET') return reply({ error: 'Écriture inattendue' }, 500);
    if (pathname === 'restaurants/sites')
      return reply({
        accountId: 'org_demo',
        activeSiteId: SITE,
        sites: [
          {
            id: SITE,
            name: 'Carmelo',
            siteStatus: 'ACTIVE',
            isPrimary: true,
            role: 'MANAGER',
            timezone: 'Europe/Paris',
          },
        ],
      });
    if (pathname.endsWith('/floor-plans')) return reply([plan(planName)]);
    if (/floor-plans\/plan$|\/floor-plan$/.test(pathname)) return reply(plan(planName));
    if (pathname.includes('suggest-table')) return reply({ suggestions: [] });
    if (pathname.includes('floor-plan/reservations'))
      return reply(planName === '17' ? rows : rows.filter((r) => ['t4', 't6'].includes(r.tableId)));
    if (pathname.includes('delay-recoveries')) return reply({ recoveries: [] });
    if (pathname.includes('waiting-list')) return reply([]);
    const key = pathname + url.search;
    if (key in BASELINE) return reply(BASELINE[key]);
    if (pathname in BASELINE) return reply(BASELINE[pathname]);
    return reply({ error: 'Non simulé' }, 404);
  });
}

const SHOTS = [
  ['820x1180', 820, 1180, '17'],
  ['1180x820', 1180, 820, '17'],
  ['375x812', 375, 812, '17'],
  ['390x844', 390, 844, '17'],
  ['1280x800', 1280, 800, '17'],
  ['1440x900', 1440, 900, '17'],
  ['390x844-2-tables', 390, 844, '2'],
  ['820x1180-40-tables', 820, 1180, '40'],
];

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  for (const [name, width, height, planName] of SHOTS) {
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch: width < 1200,
      isMobile: width < 1200,
      timezoneId: 'Europe/Paris',
      locale: 'fr-FR',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    await page.clock.install({ time: new Date(iso(now)) });
    await install(page, planName);
    await page.goto('http://localhost:3000/dashboard/floor-plan', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('button', { name: /Claire Martin|^T4|Famille Benali/ })
      .first()
      .waitFor();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `existant-${name}.jpg`), quality: 80 });
    // eslint-disable-next-line no-console
    console.log('ok', name);
    /* Parcours actuel « quatre personnes » : « 4 », puis une table, puis Walk-in, puis Placer. */
    if (['820x1180', '390x844'].includes(name)) {
      await page.getByRole('button', { name: 'Sans réservation, 4 personnes' }).click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(OUT, `existant-${name}-4.jpg`), quality: 80 });
      /* Suite du parcours actuel, sans rien envoyer : table, « Walk-in », formulaire. */
      await page.getByText('T14', { exact: true }).filter({ visible: true }).first().click();
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT, `existant-${name}-table.jpg`), quality: 80 });
      const count = (label) =>
        page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).count();
      /* Constat : une table proposée mais réservée plus tard n'offre pas « Walk-in ». */
      // eslint-disable-next-line no-console
      console.log(
        name,
        'T14 : Walk-in =',
        await count('Walk-in'),
        ', Installer =',
        await count('Installer'),
      );
      await page
        .getByRole('button', { name: 'Fermer' })
        .filter({ visible: true })
        .first()
        .click()
        .catch(() => page.keyboard.press('Escape'));
      await page.getByRole('button', { name: 'Sans réservation, 4 personnes' }).click();
      await page.getByText('T7', { exact: true }).filter({ visible: true }).first().click();
      await page.waitForTimeout(800);
      // eslint-disable-next-line no-console
      console.log(name, 'T7 occupée : Libérer la table =', await count('Libérer la table'));
    }
    await context.close();
  }
  await browser.close();
})();
