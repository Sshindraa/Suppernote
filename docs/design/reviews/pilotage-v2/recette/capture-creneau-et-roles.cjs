/**
 * Recette navigateur : un même créneau sur Carnet, Briefing, Salle et détail de Pilotage, et des
 * commandes qui suivent le rôle. Données fictives, tout `/api/proxy/**` est simulé ici : rien
 * n'atteint une API ni une base. Demande le dashboard de développement sur le port 3000.
 *
 * Cas de référence : le 22/12/2026 à 20 h 10 (Paris), la table d'Alice, demandée à 20 h, a été
 * déplacée à 20 h 30 ; celle de Bob est prévue à 20 h 15.
 *
 *   node docs/design/reviews/pilotage-v2/recette/capture-creneau-et-roles.cjs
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
const OUT = path.join(__dirname, '../captures/creneau-et-roles');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900, touch: false },
  { name: '390x844', width: 390, height: 844, touch: true },
  { name: '820x1180', width: 820, height: 1180, touch: true },
];
const SITE = 'a8e765be-d9b4-4b30-94c5-b557f9046a05';
const at = (time) => `2026-12-22T${time}:00+01:00`;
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
    JSON.stringify(SCENARIOS.reference.serviceContext).replaceAll('2026-12-21', '2026-12-22'),
  );
  Object.assign(context, { generatedAt: iso('20:10'), civilTime: '20:10' });
  const window = (from, to, covers, pendingCovers = 0) => ({
    start: iso(from),
    end: iso(to),
    startLocal: `2026-12-22T${from}`,
    endLocal: `2026-12-22T${to}`,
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
    nextArrival: { at: iso('20:15'), localDateTime: '2026-12-22T20:15', arrivals: 1, covers: 4 },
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
    if (request.method() !== 'GET') {
      state.writes.push(`${request.method()} ${pathname}`);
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
      return reply(url.searchParams.get('date') === '2026-12-22' ? state.rows : []);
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
const observed = {};
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  // eslint-disable-next-line no-console
  console.log(`${ok ? 'ok ' : 'KO '} ${name} ${detail}`);
};
const visible = (locator) => locator.filter({ visible: true }).first();
const count = (locator) => locator.filter({ visible: true }).count();
const byRole = (page, role, name) => visible(page.getByRole(role, { name }));

async function capture(page, name) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(`${name} : sans débordement horizontal`, overflow <= 0, `${overflow}px`);
  await page.waitForTimeout(600); // fin des glissements et transitions avant la prise de vue
  await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 75 });
}

/** Texte de la page, dans l'ordre : noms et heures tels que la personne les lit. */
const sequence = async (page) =>
  (await page.locator('main').innerText()).match(/Alice|Bob|Camille|\b2\d:\d\d\b/g) ?? [];

/** Actions secondaires : menu sur ordinateur et tablette, tiroir de la carte sur téléphone. */
async function secondary(page, name, phone) {
  if (phone) {
    const card = page.locator('main div.rounded-xl').filter({ hasText: name }).last();
    await card.getByRole('button', { name: 'Afficher les actions' }).tap();
    const labels = await card.locator('button.min-h-9 span:last-child').allInnerTexts();
    await card.getByRole('button', { name: 'Masquer les actions' }).tap();
    return labels.filter((label) => ['Annuler', 'Marquer absent'].includes(label));
  }
  await byRole(page, 'button', `Autres actions pour ${name}`).click();
  const labels = await page.getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  return labels;
}

async function carnet(page, state, viewport, note) {
  const phone = viewport.width < 768;
  await page.goto(`${BASE}/dashboard/reservations`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByText('Alice Martin')).waitFor();
  const seen = await sequence(page);
  const order = seen.filter((value) => ['Alice', 'Bob', 'Camille'].includes(value));
  check(`${viewport.name} carnet : ordre`, order.join() === 'Bob,Alice,Camille', seen.join(' '));
  check(
    `${viewport.name} carnet : 20:30, plus de 20:00`,
    seen.includes('20:30') && !seen.includes('20:00'),
  );
  const bob = await secondary(page, 'Bob Lambert', phone);
  const alice = await secondary(page, 'Alice Martin', phone);
  check(
    `${viewport.name} carnet 20 h 10 : Alice sans « Marquer absent »`,
    alice.join() === 'Annuler',
    alice.join(),
  );
  check(
    `${viewport.name} carnet 20 h 10 : Bob sans « Marquer absent »`,
    bob.join() === 'Annuler',
    bob.join(),
  );
  await capture(page, `${viewport.name}-carnet-20h10`);
  // Écran laissé ouvert jusqu'à 20 h 30, sans recharger.
  await page.clock.fastForward('20:01');
  const later = await secondary(page, 'Alice Martin', phone);
  check(
    `${viewport.name} carnet 20 h 30 : « Marquer absent » apparaît`,
    later.includes('Marquer absent'),
    later.join(),
  );
  note.carnet = `${seen.join(' ')} | 20 h 10 : ${alice.join(', ')} | 20 h 30 : ${later.join(', ')}`;
}

async function briefing(page, state, viewport, note) {
  await page.goto(`${BASE}/dashboard/briefing`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByText('Alice Martin')).waitFor();
  const times = await page.getByRole('list', { name: 'Réservations du jour' }).innerText();
  const seen = times.match(/Alice|Bob|Camille|\b2\d:\d\d\b/g) ?? [];
  check(
    `${viewport.name} briefing : créneaux`,
    seen.join(' ') === '20:15 Bob 20:30 Alice 21:00 Camille',
    seen.join(' '),
  );
  note.briefing = seen.join(' ');
  await capture(page, `${viewport.name}-briefing`);
}

async function salle(page, state, viewport, note) {
  await page.goto(`${BASE}/dashboard/floor-plan`, { waitUntil: 'domcontentloaded' });
  const t4 = byRole(page, 'button', /^Alice Martin · 2 · 20:30/);
  await t4.waitFor();
  check(
    `${viewport.name} salle : Bob à 20:15`,
    (await count(page.getByRole('button', { name: /^Bob Lambert · 4 · 20:15/ }))) > 0,
  );
  await t4.click();
  await visible(page.getByText(/20:30/)).waitFor();
  const absent = await count(page.getByRole('button', { name: /absent/i }));
  check(
    `${viewport.name} salle : 20:30 pour Alice, pas 20:00`,
    (await count(page.getByText(/20:00 ·/))) === 0,
  );
  check(`${viewport.name} salle : aucune commande « absent »`, absent === 0);
  const install_ = await count(page.getByRole('button', { name: /^Installer/ }));
  check(
    `${viewport.name} salle : installation selon le rôle`,
    state.role === 'READ_ONLY' ? install_ === 0 : install_ > 0,
    `${install_}`,
  );
  note.salle = `20:30 | ${install_ ? 'Installer' : 'aucune commande'}`;
  await capture(page, `${viewport.name}-salle${state.role === 'READ_ONLY' ? '-lecture' : ''}`);
}

async function pilotage(page, state, viewport, note) {
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
  const read = async (slot) => {
    const button = visible(page.getByRole('button', { name: slot }));
    await button.waitFor();
    await button.click();
    const region = visible(page.getByRole('region', { name: /Détail du créneau/ }));
    await region.waitFor();
    await region
      .getByText(/Alice|Bob/)
      .first()
      .waitFor();
    return (await region.innerText()).replace(/\s+/g, ' ');
  };
  const first = await read(/^20 h(?! 30)/);
  await capture(page, `${viewport.name}-pilotage-20h`);
  const second = await read(/^20 h 30/);
  check(
    `${viewport.name} pilotage 20 h : Bob à 20 h 15 seul`,
    /20 h 15/.test(first) && !/Alice/.test(first),
    first,
  );
  check(
    `${viewport.name} pilotage 20 h 30 : Alice seule`,
    /Alice/.test(second) && !/Bob/.test(second),
    second,
  );
  note.pilotage = `${first} / ${second}`;
  await capture(page, `${viewport.name}-pilotage-20h30`);
}

async function lectureCarnet(page, state, viewport, note) {
  await page.goto(`${BASE}/dashboard/reservations`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByText('Camille Roy')).waitFor();
  await visible(page.getByText(/Lecture seule/)).waitFor();
  const commands = await count(
    page.getByRole('button', {
      name: /^(Confirmer|Installer|Annuler|Marquer absent|\+ Réservation)|Autres actions|Afficher les actions/,
    }),
  );
  check(`${viewport.name} carnet lecture seule : aucune commande`, commands === 0, `${commands}`);
  note.carnetLecture = `${commands} commande(s)`;
  await capture(page, `${viewport.name}-carnet-lecture`);
}

async function retardAnnonce(page, state, viewport, note) {
  await page.goto(`${BASE}/dashboard/reservations`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByText('Alice Martin')).waitFor();
  const badge = await visible(page.getByText('Retard annoncé · vers 20 h 20')).isVisible();
  const seen = await sequence(page);
  check(`${viewport.name} retard annoncé : badge visible`, badge);
  check(
    `${viewport.name} retard annoncé : créneau inchangé`,
    seen.includes('20:00') && !seen.includes('20:20'),
    seen.join(' '),
  );
  note.retard = `${seen.join(' ')} | badge « vers 20 h 20 »`;
  await capture(page, `${viewport.name}-carnet-retard-annonce`);
}

/** Après un refus de confirmation, « Actualiser la demande » doit offrir au moins 44 px. */
async function actualiser(page, state, viewport, note) {
  state.refuse = true;
  const height = async (screen) => {
    const reread = byRole(page, 'button', 'Actualiser la demande');
    await reread.waitFor();
    // Le bouton reprend le nœud de « Confirmer » : mesurer après sa transition de 200 ms.
    await page.waitForTimeout(500);
    const box = await reread.boundingBox();
    check(
      `${viewport.name} ${screen} : « Actualiser la demande » ≥ 44 px`,
      box.height >= 44,
      `${box.height}px`,
    );
    note[`actualiser-${screen}`] = `${box.height}px`;
  };
  await page.goto(`${BASE}/dashboard/reservations`, { waitUntil: 'domcontentloaded' });
  await byRole(page, 'button', 'Confirmer').click();
  await height('carnet');
  await capture(page, `${viewport.name}-carnet-actualiser`);
  await page.goto(`${BASE}/dashboard/floor-plan`, { waitUntil: 'domcontentloaded' });
  await byRole(page, 'button', /à placer|À placer/).click();
  await byRole(page, 'button', /Choisir une table pour Camille/).click();
  await byRole(page, 'button', 'Confirmer la réservation').click();
  await height('salle');
  await capture(page, `${viewport.name}-salle-actualiser`);
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  const flows = [
    ['carnet', carnet],
    ['briefing', briefing],
    ['salle', salle],
    ['pilotage', pilotage],
    ['carnet-lecture', lectureCarnet, 'READ_ONLY'],
    ['salle-lecture', salle, 'READ_ONLY'],
    ['actualiser', actualiser],
    [
      'retard-annonce',
      retardAnnonce,
      'MANAGER',
      () => [
        row('res-alice', 'Alice Martin', '20:00', '20:00', 't4', {
          reportedDelay: { minutes: 20, reportedAt: iso('19:50'), expectedAt: iso('20:20') },
        }),
      ],
    ],
  ];
  const filter = process.argv[2] ?? '';
  for (const viewport of VIEWPORTS) {
    observed[viewport.name] = {};
    for (const [label, run, role = 'MANAGER', rows = reference] of flows) {
      if (!label.includes(filter)) continue;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: viewport.touch,
        isMobile: viewport.touch,
        timezoneId: 'Europe/Paris',
        locale: 'fr-FR',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      await page.clock.install({ time: new Date(at('20:10')) });
      const state = { role, rows: rows(), writes: [] };
      await install(page, state);
      try {
        await run(page, state, viewport, observed[viewport.name]);
        check(
          `${viewport.name} ${label} : aucune écriture`,
          state.writes.length === 0,
          state.writes.join(),
        );
      } catch (error) {
        check(`${viewport.name} ${label}`, false, String(error.message).split('\n')[0]);
        await page.screenshot({ path: path.join(OUT, `echec-${viewport.name}-${label}.png`) });
      }
      await context.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'journal.json'), JSON.stringify({ results, observed }, null, 2));
  const failed = results.filter((result) => !result.ok);
  // eslint-disable-next-line no-console
  console.log(failed.length ? `${failed.length} échec(s)` : 'tout est vert');
  process.exit(failed.length ? 1 : 0);
})();
