/**
 * Recette navigateur : confirmation protégée depuis Salle et Réservations, sur téléphone et
 * tablette émulés. Tout `/api/proxy/**` est simulé ici : rien n'atteint une API ni une base.
 * Demande le dashboard de développement sur le port 3000.
 *
 *   node docs/design/reviews/pilotage-v2/recette/capture-confirmation-salle-reservations.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../../..');
const { chromium } = require(
  path.join(ROOT, 'node_modules/.pnpm/playwright@1.61.1/node_modules/playwright'),
);
const BASE = 'http://localhost:3000';
const EXECUTABLE = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  path.join(
    process.env.HOME,
    'Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  ),
].find((candidate) => candidate && fs.existsSync(candidate));
const OUT = path.join(__dirname, '../captures/confirmation-salle-reservations');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '820x1180', width: 820, height: 1180 },
];
// Un créneau à venir dans la journée locale.
const start = new Date();
start.setHours(Math.min(start.getHours() + 2, 23), start.getHours() >= 21 ? 45 : 0, 0, 0);
const STARTS_AT = start.toISOString();

const table = (name, capacity, positionX) => ({
  id: name.toLowerCase(),
  name,
  capacity,
  minCapacity: 1,
  isActive: true,
  positionX,
  positionY: 80,
  width: 80,
  height: 80,
  rotation: 0,
  shape: 'round',
});
const PLAN = {
  id: 'plan',
  name: 'Salle',
  isDefault: true,
  isActive: true,
  width: 700,
  height: 420,
  sections: [],
  tables: [table('T4', 4, 100), table('T6', 6, 360)],
  walls: [],
};

function server() {
  const state = {
    writes: [],
    mode: 'ok',
    partySize: 4,
    status: 'PENDING',
    tables: 'ok',
  };
  state.rows = () => ({
    id: 'res-1',
    restaurantId: 'demo',
    tableId: null,
    tableName: null,
    sectionName: null,
    table: null,
    startsAt: STARTS_AT,
    reservedAt: STARTS_AT,
    endsAt: new Date(start.getTime() + 5_400_000).toISOString(),
    partySize: state.partySize,
    customerName: 'Sarah B.',
    customerPhone: null,
    estimatedRevenue: null,
    state: state.status,
    status: state.status,
    seatedAt: null,
  });
  return state;
}

async function install(page, state) {
  await page.route('**/api/proxy/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const reply = (json, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json) });
    if (request.method() !== 'GET') {
      state.writes.push(`${request.method()} ${pathname} ${request.postData()}`);
      if (!/^reservations\/res-1\/confirm$/.test(pathname) || request.method() !== 'POST') {
        return reply({ error: 'Écriture inattendue' }, 500);
      }
      if (state.mode === 'conflit') {
        state.partySize = 6;
        return reply({ error: 'x', code: 'RESERVATION_CHANGED' }, 409);
      }
      if (state.mode === 'ancienne') return reply({ error: 'Not Found' }, 404);
      state.status = 'CONFIRMED';
      if (state.mode === 'perdue') return route.abort('failed');
      return reply(state.rows());
    }
    if (pathname.includes('/suggest-table')) {
      if (state.tables === 'panne') return reply({}, 500);
      return reply({
        suggestions: PLAN.tables
          .filter((item) => item.capacity >= state.partySize)
          .map((item) => ({
            tableId: item.id,
            name: item.name,
            capacity: item.capacity,
            score: 1,
          })),
      });
    }
    if (pathname === 'restaurants/sites') {
      return reply({ accountId: 'demo', activeSiteId: null, sites: [] });
    }
    if (pathname.endsWith('/floor-plans')) return reply([PLAN]);
    if (/floor-plans\/plan$|\/floor-plan$/.test(pathname)) return reply(PLAN);
    if (pathname.includes('floor-plan/reservations')) return reply([state.rows()]);
    if (pathname === 'v2/reservations/day') return reply([state.rows()]);
    if (pathname.includes('delay-recoveries')) return reply({ recoveries: [] });
    if (pathname.includes('waiting-list')) return reply([]);
    if (pathname === 'entitlements') return reply({ capabilities: {} });
    return reply({ error: 'Non simulé' }, 404);
  });
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  // eslint-disable-next-line no-console
  console.log(`${ok ? 'ok ' : 'KO '} ${name} ${detail}`);
};

/** Cible visible la plus proche d'un geste réel : le panneau existe en colonne et en tiroir. */
const visible = (page, locator) => locator.filter({ visible: true }).first();
const button = (page, name) => visible(page, page.getByRole('button', { name }));
const text = (page, value) => visible(page, page.getByText(value));

async function capture(page, name) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(`${name} : sans débordement horizontal`, overflow <= 0, `${overflow}px`);
  await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80 });
}
const height = async (locator) => Math.round((await locator.boundingBox()).height);
const writes = (state) => state.writes.map((line) => line.replace(STARTS_AT, 'H'));
const confirmed = (size) =>
  `POST reservations/res-1/confirm {"expected":{"startsAt":"H","partySize":${size}}}`;

async function salle(page, state, name) {
  await page.goto(`${BASE}/dashboard/floor-plan`, { waitUntil: 'domcontentloaded' });
  await button(page, /réservations à placer/).tap();
  await button(page, /Choisir une table pour Sarah B\./).tap();

  state.mode = 'conflit';
  await button(page, 'Confirmer la réservation').tap();
  const reread = button(page, 'Actualiser la demande');
  await reread.waitFor();
  await text(page, /· 6 couverts/).waitFor();
  check(`${name} salle : refus expliqué`, await text(page, /Cette demande a changé/).isVisible());
  check(`${name} salle : reprise ≥ 44 px`, (await height(reread)) >= 44);
  await capture(page, `${name}-salle-refus`);
  await reread.tap();
  await button(page, 'Confirmer la réservation').waitFor();
  check(`${name} salle : relecture sans écriture`, state.writes.length === 1);
  await capture(page, `${name}-salle-relue`);

  state.mode = 'ok';
  state.tables = 'panne';
  await button(page, 'Confirmer la réservation').tap();
  const retry = button(page, 'Recharger les tables');
  await retry.waitFor();
  check(`${name} salle : confirmée malgré les tables`, await text(page, 'Confirmée').isVisible());
  await capture(page, `${name}-salle-tables-en-echec`);
  state.tables = 'ok';
  await retry.tap();
  await button(page, /T6 · 6 places/).waitFor();
  check(
    `${name} salle : deux POST exacts`,
    JSON.stringify(writes(state)) === JSON.stringify([confirmed(4), confirmed(6)]),
    JSON.stringify(writes(state)),
  );
}

async function reservations(page, state, name, mode, message) {
  await page.goto(`${BASE}/dashboard/reservations`, { waitUntil: 'domcontentloaded' });
  state.mode = mode;
  await button(page, 'Confirmer').tap();
  const reread = button(page, 'Actualiser la demande');
  await reread.waitFor();
  check(`${name} réservations ${mode} : message`, await text(page, message).isVisible());
  check(
    `${name} réservations ${mode} : reprise touchable`,
    (await height(reread)) >= (name.startsWith('390') ? 36 : 44),
    `${await height(reread)}px`,
  );
  await capture(page, `${name}-reservations-${mode}`);
  await reread.tap();
  await reread.waitFor({ state: 'detached' });
  check(
    `${name} réservations ${mode} : un seul POST`,
    JSON.stringify(writes(state)) === JSON.stringify([confirmed(4)]),
    JSON.stringify(writes(state)),
  );
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  const filter = process.argv[2] ?? '';
  for (const viewport of VIEWPORTS) {
    const flows = [
      ['salle', salle],
      [
        'reservations-ancienne',
        (page, state, name) =>
          reservations(page, state, name, 'ancienne', /Confirmation indisponible/),
      ],
      [
        'reservations-perdue',
        (page, state, name) => reservations(page, state, name, 'perdue', /Nous ne savons pas/),
      ],
    ];
    for (const [label, run] of flows) {
      if (!label.includes(filter)) continue;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      const state = server();
      await install(page, state);
      try {
        await run(page, state, viewport.name);
      } catch (error) {
        check(`${viewport.name} ${label}`, false, String(error.message).split('\n')[0]);
        await page.screenshot({ path: path.join(OUT, `echec-${viewport.name}-${label}.png`) });
      }
      await context.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'journal.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((result) => !result.ok);
  // eslint-disable-next-line no-console
  console.log(failed.length ? `${failed.length} échec(s)` : 'tout est vert');
  process.exit(failed.length ? 1 : 0);
})();
