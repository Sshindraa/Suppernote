/**
 * Recette navigateur : restaurant à Paris, appareil réglé sur America/New_York. Données fictives,
 * tout `/api/proxy/**` est simulé ici : rien n'atteint une API ni une base. Demande le dashboard de
 * développement sur le port 3000.
 *
 *   node docs/design/reviews/pilotage-v2/recette/capture-heure-maison.cjs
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
const PREUVES = path.join(__dirname, '../preuves');
const json = (file) => JSON.parse(fs.readFileSync(path.join(PREUVES, file), 'utf8'));
const SCENARIOS = json('feuille-de-service/scenario.json').scenarios;
const BASELINE = json('lot-e/fixtures/scenarios.json').scenarios['pendant-diner'].routes;
const OUT = path.join(__dirname, '../captures/heure-maison');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900, touch: false },
  { name: '390x844', width: 390, height: 844, touch: true },
  { name: '820x1180', width: 820, height: 1180, touch: true },
];
const SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';
const at = (time) => `2027-01-15T${time}:00+01:00`;
const iso = (time) => new Date(at(time)).toISOString();

const row = (id, name, reserved, starts, tableId, extra = {}) => ({
  id,
  restaurantId: SITE,
  customerName: name,
  customerPhone: null,
  reservedAt: iso(reserved),
  startsAt: iso(starts),
  endsAt: new Date(Date.parse(iso(starts)) + 5_400_000).toISOString(),
  partySize: tableId === 't4' ? 2 : 4,
  status: 'CONFIRMED',
  state: 'CONFIRMED',
  tableId,
  tableName: tableId && tableId.toUpperCase(),
  table: tableId ? { name: tableId.toUpperCase() } : null,
  sectionName: null,
  seatedAt: null,
  estimatedRevenue: null,
  ...extra,
});
const reference = () => [
  row('res-alice', 'Alice Martin', '20:00', '20:30', 't4'),
  row('res-bob', 'Bob Lambert', '20:15', '20:15', 't6'),
  row('res-camille', 'Camille Roy', '21:00', '21:00', null, {
    status: 'PENDING',
    state: 'PENDING',
  }),
];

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

/** Contexte de service : les deux tables rangées à leur créneau effectif, comme le calcule l'API. */
function serviceContext() {
  const context = JSON.parse(
    JSON.stringify(SCENARIOS.reference.serviceContext).replaceAll('2026-12-21', '2027-01-15'),
  );
  Object.assign(context, { generatedAt: iso('20:10'), civilTime: '20:10' });
  const window = (from, to, covers, pendingCovers = 0) => ({
    start: iso(from),
    end: iso(to),
    startLocal: `2027-01-15T${from}`,
    endLocal: `2027-01-15T${to}`,
    arrivals: covers ? 1 : 0,
    covers,
    pendingArrivals: pendingCovers ? 1 : 0,
    pendingCovers,
  });
  const windows = [
    window('20:00', '20:30', 4),
    window('20:30', '21:00', 2),
    window('21:00', '21:30', 0, 4),
  ];
  // Six couverts confirmés (Alice 2, Bob 4), quatre en attente (Camille) : les mêmes qu'au carnet.
  const none = { reservations: 0, covers: 0 };
  const confirmed = { reservations: 2, covers: 6 };
  const pending = { reservations: 1, covers: 4 };
  const { indicators } = context.service;
  Object.assign(indicators.categories, {
    confirmedAwaiting: confirmed,
    awaitingHumanValidation: pending,
    seated: none,
  });
  Object.assign(indicators.totals, {
    reservations: 3,
    covers: 10,
    confirmedForService: confirmed,
    pending,
  });
  Object.assign(indicators.covers, {
    confirmedForService: 6,
    stillExpected: 6,
    seated: 0,
    alreadyWelcomed: 0,
    pending: 4,
    installedNow: 0,
  });
  Object.assign(indicators.reservations, {
    total: 3,
    confirmedForService: 2,
    stillExpected: 2,
    seated: 0,
    pending: 1,
  });
  Object.assign(context.service.arrivals, {
    windows,
    firstWindow: windows[0],
    peak: { covers: 4, windows: [windows[0]], tied: false },
    nextArrival: { at: iso('20:15'), localDateTime: '2027-01-15T20:15', arrivals: 1, covers: 4 },
    remaining: { arrivals: 2, covers: 6, pendingArrivals: 1, pendingCovers: 4 },
  });
  context.services[0] = context.service;
  context.currentService = context.service;
  return context;
}

async function install(page, state) {
  await page.route('**/api/proxy/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const reply = (body, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (state.refuse && pathname === 'reservations/res-camille/confirm') {
      return reply({ error: 'La demande a changé.', code: 'RESERVATION_CHANGED' }, 409);
    }
    if (pathname === 'v2/reservations/day') state.days.push(url.searchParams.get('date'));
    if (request.method() === 'POST' && pathname.endsWith('/staff-modification')) {
      const body = request.postDataJSON();
      state.writes.push({ path: pathname, body });
      Object.assign(
        state.rows.find((item) => pathname.includes(item.id)),
        body,
      );
      return reply({});
    }
    if (request.method() === 'POST' && pathname.endsWith('/no-show')) {
      state.writes.push({ path: pathname, body: request.postDataJSON() });
      return reply({ error: 'x', code: 'RESERVATION_CHANGED' }, 409);
    }
    if (request.method() !== 'GET') {
      state.writes.push({ path: `${request.method()} ${pathname}` });
      return reply({ error: 'Écriture inattendue' }, 500);
    }
    if (pathname === 'restaurants/sites') {
      return reply({
        accountId: 'org_demo',
        activeSiteId: SITE,
        sites: [
          {
            id: SITE,
            name: 'Carmelo',
            siteStatus: 'ACTIVE',
            isPrimary: true,
            role: state.role,
            timezone: 'Europe/Paris',
          },
        ],
      });
    }
    if (pathname === 'dashboard/service-context') return reply(serviceContext());
    if (pathname === 'decisions/summary') {
      return reply(SCENARIOS.emptyNoRequest.decisionsSummary);
    }
    if (pathname === 'v2/reservations/day') {
      return reply(url.searchParams.get('date') === '2027-01-15' ? state.rows : []);
    }
    if (pathname.includes('/suggest-table')) return reply({ suggestions: [] });
    if (pathname.endsWith('/floor-plans')) return reply([PLAN]);
    if (/floor-plans\/plan$|\/floor-plan$/.test(pathname)) return reply(PLAN);
    if (pathname.includes('floor-plan/reservations')) return reply(state.rows);
    if (pathname.includes('delay-recoveries')) return reply({ recoveries: [] });
    if (pathname.includes('waiting-list')) return reply([]);
    if (pathname === 'customers/service-cards') return reply({ data: [] });
    if (pathname === 'v2/reservations/customer-changes') return reply([]);
    const key = pathname + url.search;
    if (key in BASELINE) return reply(BASELINE[key]);
    if (pathname in BASELINE) return reply(BASELINE[pathname]);
    return reply({ error: 'Non simulé' }, 404);
  });
}

const results = [];
const readings = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  // eslint-disable-next-line no-console
  console.log(`${ok ? 'ok ' : 'KO '} ${name} ${detail}`);
};
const shown = (locator) => locator.filter({ visible: true });
const visible = (locator) => shown(locator).first();
const byRole = (page, role, name) => visible(page.getByRole(role, { name }));
async function capture(page, name) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(`${name} : sans débordement horizontal`, overflow <= 0, `${overflow}px`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 75 });
}
const text = async (page) => (await page.locator('main').innerText()).replace(/\s+/g, ' ');
const go = (page, route) => page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
const CARNET = '/dashboard/reservations?date=2027-01-15';

/** 20:30 → 21:00 au carnet, puis relecture au carnet, au Briefing et en Salle. */
async function deplacement(page, state, v) {
  await go(page, CARNET);
  await visible(page.getByText('Alice Martin')).waitFor();
  check(`${v} carnet : 20:30 affiché`, (await text(page)).includes('20:30'));
  await visible(page.getByText('Alice Martin')).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('button', { name: 'Modifier' }).click();
  const hour = dialog.getByLabel('Heure');
  check(`${v} modification : champ à 20:30`, (await hour.inputValue()) === '20:30');
  await hour.fill('21:00');
  const recap = (await dialog.innerText()).replace(/\s+/g, ' ');
  check(`${v} récapitulatif : 20:30 → 21:00`, /20:30 → 15\/01\/2027 21:00/.test(recap));
  await capture(page, `${v}-modification`);
  await dialog.getByRole('button', { name: /Enregistrer/ }).click();
  await visible(page.getByText('Réservation déplacée au 15/01 à 21:00')).waitFor();
  const sent = state.writes.at(-1)?.body.startsAt;
  check(`${v} envoi : 20:00 UTC`, sent === '2027-01-15T20:00:00.000Z', sent);
  await go(page, CARNET);
  await visible(page.getByText('Alice Martin')).waitFor();
  const carnet = await text(page);
  check(`${v} carnet relu : 21:00, plus de 20:30`, /21:00/.test(carnet) && !/20:30/.test(carnet));
  await capture(page, `${v}-carnet-relu`);
  await go(page, '/dashboard/briefing');
  await visible(page.getByText('Alice Martin')).waitFor();
  const list = await page.getByRole('list', { name: 'Réservations du jour' }).innerText();
  check(`${v} briefing : 21:00`, /21:00\s+Alice/.test(list), list.replace(/\s+/g, ' '));
  await capture(page, `${v}-briefing`);
  await go(page, '/dashboard/floor-plan');
  await byRole(page, 'button', /^Alice Martin · 2 · 21:00/).waitFor();
  check(`${v} salle : 21:00`, true);
  await capture(page, `${v}-salle`);
  readings.push({ largeur: v, jourDemande: state.days.at(-1), affiche: '21:00', envoye: sent });
}

/** À Paris le 16 à 00:05, l'appareil de New York est encore le 15 au soir. */
async function minuit(page, state, v) {
  state.rows = [];
  await go(page, '/dashboard/reservations');
  await visible(page.getByText(/Aucune réservation le/)).waitFor();
  const asked = [...new Set(state.days)].join();
  check(`${v} minuit : carnet du 16`, asked === '2027-01-16', asked);
  const device = await page.evaluate(() => new Date().toLocaleString('fr-FR'));
  readings.push({ largeur: v, jourDemande: asked, affiche: `appareil ${device}`, envoye: '-' });
  await capture(page, `${v}-minuit`);
}

/** Installée à 20:10 : rien à écrire avant 20:30, puis « Marquer absent » confirmé. */
async function installee(page, state, v) {
  state.rows = [
    row('res-alice', 'Alice Martin', '20:30', '20:30', 't4', {
      status: 'SEATED',
      state: 'SEATED',
      seatedAt: iso('20:10'),
    }),
  ];
  const none = async (name) => (await shown(page.getByRole('button', { name })).count()) === 0;
  await go(page, CARNET);
  await visible(page.getByText('Fin possible à 20 h 30')).waitFor();
  check(`${v} 20 h 10 : pas de « Terminer »`, await none('Terminer'));
  await capture(page, `${v}-installee-avant`);
  await go(page, '/dashboard/floor-plan');
  await byRole(page, 'button', /^Alice Martin/).click();
  await visible(page.getByText('Fin possible à 20 h 30')).waitFor();
  check(`${v} salle 20 h 10 : pas de « Libérer »`, await none(/Libérer/));
  await capture(page, `${v}-salle-avant`);
  await page.clock.fastForward('20:30');
  await visible(page.getByRole('button', { name: /Libérer/ })).waitFor();
  check(`${v} salle 20 h 30 : « Libérer » sans recharger`, true);
  await go(page, CARNET);
  await visible(page.getByRole('button', { name: 'Terminer' })).waitFor();
  if (v.startsWith('390')) {
    await byRole(page, 'button', 'Afficher les actions').tap();
    await byRole(page, 'button', 'Marquer absent').tap();
  } else {
    await byRole(page, 'button', 'Autres actions pour Alice Martin').click();
    await byRole(page, 'menuitem', 'Marquer absent').click();
  }
  const confirm = page
    .getByRole('dialog')
    .or(page.getByRole('alertdialog'))
    .filter({ hasText: 'indiquée comme installée' });
  await confirm.waitFor();
  check(`${v} absent : confirmation avant écriture`, state.writes.length === 0);
  await capture(page, `${v}-absent-confirmation`);
  await confirm.getByRole('button', { name: 'Marquer absent' }).dblclick();
  await page.waitForTimeout(800);
  check(
    `${v} absent : une seule écriture au double clic`,
    state.writes.length === 1,
    JSON.stringify(state.writes),
  );
  await capture(page, `${v}-absent-refus`);
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  const filter = process.argv[2] ?? '';
  const flows = [
    ['deplacement', deplacement, at('12:00')],
    ['minuit', minuit, '2027-01-15T23:05:00.000Z'],
    ['installee', installee, at('20:10')],
  ];
  for (const viewport of VIEWPORTS) {
    for (const [label, run, time] of flows) {
      if (!label.includes(filter)) continue;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: viewport.touch,
        isMobile: viewport.touch,
        timezoneId: 'America/New_York',
        locale: 'fr-FR',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      await page.clock.install({ time: new Date(time) });
      const state = {
        role: 'MANAGER',
        days: [],
        writes: [],
        rows: [row('res-alice', 'Alice Martin', '20:30', '20:30', 't4')],
      };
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
  fs.writeFileSync(path.join(OUT, 'journal.json'), JSON.stringify({ results, readings }, null, 2));
  console.table(readings);
  const failed = results.filter((result) => !result.ok);
  // eslint-disable-next-line no-console
  console.log(failed.length ? `${failed.length} échec(s)` : 'tout est vert');
  process.exit(failed.length ? 1 : 0);
})();
