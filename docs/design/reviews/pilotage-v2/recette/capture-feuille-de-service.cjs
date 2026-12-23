/**
 * Recette navigateur — Pilotage V2, la feuille de service.
 *
 * Sert les fixtures isolées `preuves/feuille-de-service/scenario.json` par interception
 * `/api/proxy/**` (aucune donnée réelle, aucune écriture). Les routes de layout et les blocs
 * annexes (stats, analytics, activité, appels) sont relayés en GET vers l'API locale ou servis
 * depuis les fixtures Lot E. Le script journalise les actions réellement exécutées, les écritures
 * réseau observées et les mesures de débordement.
 *
 * Usage :
 *   node docs/design/reviews/pilotage-v2/recette/capture-feuille-de-service.cjs [filtre]
 *
 * Sans filtre : `journal.json` (rapport complet) et `planche.png`. Avec filtre : seuls les
 * contrôles dont le nom le contient, journalisés dans `journal-cible-<filtre>.json`.
 */
const fs = require('fs');
const path = require('path');

const {
  chromium,
} = require('/Users/hamza/Projects/Suppernote/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');

const ROOT = '/Users/hamza/Projects/Suppernote';
const BASE = 'http://localhost:3000';
const API = 'http://127.0.0.1:4000';
const SCENARIO = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/feuille-de-service/scenario.json'),
    'utf8',
  ),
);
const BASELINE = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json'),
    'utf8',
  ),
);
const BASELINE_ROUTES = BASELINE.scenarios['pendant-diner'].routes;
const OUT = path.join(ROOT, 'docs/design/reviews/pilotage-v2/captures/decider-pendant-le-service');
fs.mkdirSync(OUT, { recursive: true });

const EXECUTABLE_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/Users/hamza/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',
].filter(Boolean);
const EXECUTABLE = EXECUTABLE_CANDIDATES.find((candidate) => fs.existsSync(candidate));

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '820x1180', width: 820, height: 1180 },
  { name: '390x844', width: 390, height: 844 },
  { name: '375x812', width: 375, height: 812 },
];
const THEMES = ['dark', 'light'];

const log = {
  startedAt: new Date().toISOString(),
  actions: [],
  networkWrites: [],
  networkRequests: [],
  captures: [],
  measurements: {},
  limits: [],
};

function sitesPayload(role) {
  return {
    accountId: 'org_demo',
    activeSiteId: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
    sites: [
      {
        id: 'a8e765be-d9b4-4b30-94c5-b557f9046a05',
        name: 'Carmelo',
        siteStatus: 'ACTIVE',
        isPrimary: true,
        role: role || 'OWNER',
      },
    ],
  };
}

function baselineKey(pathname, search) {
  const fullKey = pathname + search;
  if (fullKey in BASELINE_ROUTES) return fullKey;
  if (pathname === 'dashboard/stats') return 'dashboard/stats?period=7d';
  if (pathname === 'dashboard/analytics') return 'dashboard/analytics?period=7d';
  if (pathname === 'decisions') {
    if (search.includes('category=ACTION_REQUIRED'))
      return 'decisions?category=ACTION_REQUIRED&limit=10';
    if (search.includes('category=SUGGESTION')) return 'decisions?category=SUGGESTION&limit=3';
  }
  return null;
}

// Écritures isolées : une confirmation n'est acceptée que si le parcours l'attend explicitement.
async function installRoutes(page, scenario, state = {}) {
  const initial = scenario;
  await page.route('**/api/proxy/**', async (route) => {
    const scenario = state.confirmed ? SCENARIO.scenarios.confirmed : initial;
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/proxy\/?/, '');
    const method = req.method();
    if (method !== 'GET') {
      log.networkWrites.push(`${method} /${pathname}${url.search}`);
      state.writes = [...(state.writes ?? []), `${method} /${pathname} ${req.postData()}`];
      // Serveur restauré : la route dédiée n'existe plus. Réponse perdue : rien ne revient.
      if (state.server === 'restaurée') {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Route POST not found', error: 'Not Found' }),
        });
      }
      if (state.server === 'perdue') return route.abort('failed');
      if (state.conflict) {
        state.moved = true;
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Cette demande a changé.', code: 'RESERVATION_CHANGED' }),
        });
      }
      if (state.acceptWrite) {
        state.confirmed = true;
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      }
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Écriture inattendue en aperçu' }),
      });
    }
    log.networkRequests.push(`${method} /${pathname}${url.search}`.slice(0, 200));

    if (pathname === 'restaurants/sites') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sitesPayload('OWNER')),
      });
    }
    if (pathname === 'entitlements' && scenario.canManageReservations === false) {
      const body = structuredClone(BASELINE_ROUTES.entitlements);
      body.capabilities = { ...body.capabilities, 'reservations.manage': false };
      return route.fulfill({ status: 200, contentType: 'application/json', json: body });
    }
    if (pathname === 'dashboard/service-context') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          state.moved && state.conflict !== 'time'
            ? movedContext(scenario.serviceContext)
            : scenario.serviceContext,
        ),
      });
    }
    if (pathname === 'decisions/summary' && state.moved) {
      // Ce que le serveur dirait après la modification de l'autre session : six personnes.
      const fresh = structuredClone(scenario.decisionsSummary);
      fresh.generatedAt = new Date(Date.parse(fresh.generatedAt) + 60_000).toISOString();
      if (state.conflict === 'time') {
        fresh.priorities[0].serviceAt = new Date(
          Date.parse(fresh.priorities[0].serviceAt) + 30 * 60_000,
        ).toISOString();
      } else {
        fresh.priorities[0].context.partySize = 6;
      }
      return route.fulfill({ status: 200, contentType: 'application/json', json: fresh });
    }
    if (pathname === 'decisions/summary' && state.server) {
      const fresh = structuredClone(scenario.decisionsSummary);
      state.reads = (state.reads ?? 0) + 1;
      fresh.generatedAt = new Date(
        Date.parse(fresh.generatedAt) + state.reads * 1000,
      ).toISOString();
      return route.fulfill({ status: 200, contentType: 'application/json', json: fresh });
    }
    if (pathname === 'decisions/summary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          state.treatedElsewhere
            ? SCENARIO.scenarios.confirmed.decisionsSummary
            : scenario.decisionsSummary,
        ),
      });
    }
    if (pathname === 'v2/reservations/day') {
      if (scenario.reservationsError) {
        return route.fulfill({
          status: scenario.reservationsError.status,
          contentType: 'application/json',
          body: JSON.stringify(scenario.reservationsError.body),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          state.moved
            ? scenario.reservations.map((row) =>
                row.id === 'res-1' ? { ...row, partySize: 6 } : row,
              )
            : scenario.reservations,
        ),
      });
    }
    const key = baselineKey(pathname, url.search);
    if (key) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(BASELINE_ROUTES[key]),
      });
    }
    try {
      const response = await route.fetch({
        url: `${API}/${pathname}${url.search}`,
        headers: req.headers(),
      });
      await route.fulfill({ response });
    } catch {
      await route.fulfill({
        status: 502,
        body: JSON.stringify({ message: 'api locale indisponible' }),
      });
    }
  });
}

const assert = require('assert');
const REQUEST = /^Examiner la demande/;

// Les faits de la demande telle qu'elle est affichée : ce que la confirmation doit transmettre.
const REFERENCE_DECISION = SCENARIO.scenarios.reference.decisionsSummary.priorities[0];
const EXPECTED_WRITE = `POST /reservations/res-1/confirm ${JSON.stringify({
  expected: {
    startsAt: REFERENCE_DECISION.serviceAt,
    partySize: REFERENCE_DECISION.context.partySize,
  },
})}`;

/** Le contexte de service après la modification de l'autre session : six en attente, pas huit. */
function movedContext(context) {
  return JSON.parse(JSON.stringify(context), (key, value) => {
    if (key === 'awaitingHumanValidation' && value.covers === 8) return { ...value, covers: 6 };
    return (key === 'pendingCovers' || key === 'pending') && value === 8 ? 6 : value;
  });
}

/** La même demande, à 20 h 05 : dans le créneau de 20 h sans être à 20 h. */
function at2005() {
  const scenario = structuredClone(SCENARIO.scenarios.reference);
  const decision = scenario.decisionsSummary.priorities[0];
  const later = new Date(Date.parse(decision.serviceAt) + 5 * 60_000).toISOString();
  decision.serviceAt = later;
  scenario.reservations.find((row) => row.id === 'res-1').reservedAt = later;
  return scenario;
}
SCENARIO.scenarios.at2005 = at2005();

/**
 * Variantes de lisibilité : heure actuelle (`now`), créneau et minutes de la demande, nom.
 * Heures locales de Paris en hiver (UTC+1) ; le service commence à 19 h.
 */
function variant({ now, slot = 2, minutes = 0, name, allSeated, noneSeated }) {
  const scenario = structuredClone(SCENARIO.scenarios.reference);
  const at = (hhmm) => `2026-12-21T${hhmm}:00.000Z`;
  const utc = (local) => {
    const [h, m] = local.split(':').map(Number);
    return at(`${String(h - 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  };
  const requestedAt = new Date(Date.parse(at('18:00')) + (slot * 30 + minutes) * 60_000);
  const decision = scenario.decisionsSummary.priorities[0];
  decision.serviceAt = requestedAt.toISOString();
  const request = scenario.reservations.find((row) => row.id === 'res-1');
  request.reservedAt = decision.serviceAt;
  if (name) request.customerName = name;
  const nowAt = now ? utc(now) : scenario.serviceContext.generatedAt;
  scenario.serviceContext.generatedAt = nowAt;
  scenario.decisionsSummary.generatedAt = nowAt;
  for (const row of scenario.reservations) {
    if (row.id === 'res-1') continue;
    if (allSeated || row.reservedAt < nowAt) row.state = 'SEATED';
    if (noneSeated) row.state = 'CONFIRMED';
  }
  const next = scenario.reservations.find(
    (row) => row.state === 'CONFIRMED' && row.reservedAt >= nowAt,
  );
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.windows) && node.windows[2]) {
      const { pendingArrivals, pendingCovers } = node.windows[2];
      Object.assign(node.windows[2], { pendingArrivals: 0, pendingCovers: 0 });
      Object.assign(node.windows[slot], { pendingArrivals, pendingCovers });
      node.nextArrival = next
        ? {
            at: next.reservedAt,
            localDateTime: `2026-12-21T${new Date(Date.parse(next.reservedAt) + 3_600_000)
              .toISOString()
              .slice(11, 16)}`,
            arrivals: 1,
            covers: next.partySize,
          }
        : null;
    }
    Object.values(node).forEach(walk);
  })(scenario.serviceContext);
  return scenario;
}

const LONG_NAME = 'Marie-Charlotte de La Rochefoucauld-Montmorency';
const VARIANTS = {
  // Présent, prochaine arrivée et demande tous différents.
  distincts: { options: { now: '19:40' }, tag: '20 h · 8 pers. · Sarah B.' },
  // Les trois à la même heure.
  confondus: { options: { now: '20:00' }, tag: '20 h · 8 pers. · Sarah B.' },
  // Première colonne, avant le service.
  debut: { options: { now: '18:30', slot: 0, noneSeated: true }, tag: '19 h · 8 pers. · Sarah B.' },
  // Dernière colonne, présent dans la colonne voisine.
  fin: { options: { now: '22:15', slot: 7, allSeated: true }, tag: '22 h 30 · 8 pers. · Sarah B.' },
  horsDemiHeure: { options: { minutes: 5 }, tag: '20 h 05 · 8 pers. · Sarah B.' },
  nomLong: { options: { name: LONG_NAME }, tag: '20 h · 8 pers. · Marie-Charlotte R.' },
  nomTresLong: {
    options: { slot: 4, name: 'Maximilienne-Alexandrine-Bernadette Dupont' },
    tag: '21 h · 8 pers. · Maximilienne-Alexandrine-Bernadette D.',
  },
};
for (const [key, { options }] of Object.entries(VARIANTS)) {
  SCENARIO.scenarios[key] = variant(options);
}

/** L'étiquette est entière dans la frise, sans recouvrir le repère du présent ni rogner l'heure. */
const tagLayout = (page, text) =>
  page.evaluate((label) => {
    const spans = [...document.querySelectorAll('[data-service-sheet] span')];
    const tag = spans.find((node) => node.textContent === label);
    if (!tag)
      return { missing: spans.map((node) => node.textContent).filter((t) => /pers|Essai/.test(t)) };
    const box = tag.getBoundingClientRect();
    const view = tag.closest('.overflow-x-auto').getBoundingClientRect();
    const hits = spans
      .filter((node) => node !== tag && /^Il est|^\d+ h( \d+)?$/.test(node.textContent))
      .map((node) => node.getBoundingClientRect())
      .filter(
        (other) =>
          other.width > 0 &&
          other.left < box.right &&
          box.left < other.right &&
          other.top < box.bottom &&
          box.top < other.bottom,
      );
    // Largeur des seuls « heure · taille » : ils doivent tenir avant la troncature éventuelle.
    const probe = tag.cloneNode();
    probe.textContent = label.split(' · ').slice(0, 2).join(' · ');
    probe.style.cssText = 'position:absolute;max-width:none;visibility:hidden';
    tag.parentElement.append(probe);
    const essential = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      inside: box.left >= view.left - 1 && box.right <= view.right + 1,
      coversNow: hits.length,
      essentialFits: essential <= box.width + 1,
      truncated: tag.scrollWidth > tag.clientWidth,
    };
  }, text);

/** Ce qu'un lecteur d'écran annoncerait pour l'élément actif (vérification du DOM seulement). */
const focused = (page) =>
  page.evaluate(() => {
    const node = document.activeElement;
    return node === document.body
      ? 'body'
      : (node.getAttribute('aria-label') ?? node.textContent.trim().slice(0, 80));
  });

/** Aucune étiquette d'heure ne doit en recouvrir une autre. */
const hourOverlaps = (page) =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll('[data-service-sheet] [data-hour]')]
      .map((node) => ({ box: node.getBoundingClientRect(), text: node.innerText }))
      .filter(({ box }) => box.width > 0);
    return boxes.flatMap((a, index) =>
      boxes
        .slice(index + 1)
        .filter(
          (b) =>
            a.box.left < b.box.right &&
            b.box.left < a.box.right &&
            a.box.top < b.box.bottom &&
            b.box.top < a.box.bottom,
        )
        .map((b) => `${a.text}/${b.text}`),
    );
  });
const hourOf = (page, name) =>
  page.getByRole('button', { name }).locator('[data-hour]').innerText();

async function open(
  browser,
  { width, height, theme = 'dark', scenario = 'reference', state = {}, scale = 1, video },
) {
  const touch = width < 1024;
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: scale,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    ...(video ? { recordVideo: { dir: video, size: { width, height } } } : {}),
  });
  const page = await context.newPage();
  page.on('pageerror', (error) =>
    log.limits.push(`pageerror ${scenario} ${width}: ${error.message}`),
  );
  await installRoutes(page, SCENARIO.scenarios[scenario], state);
  await page.addInitScript((value) => localStorage.setItem('sokar-dashboard-theme', value), theme);
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('section[data-day-state]', { timeout: 60000 });
  await page.waitForTimeout(1300);
  const press = (locator) => (touch ? locator.tap() : locator.click());
  const shot = async (name) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    log.captures.push(`${name}.png`);
  };
  return { context, page, press, shot, state };
}

/** Position des repères qui ne doivent pas bouger pendant une comparaison (heures et réservés). */
const fixedPoints = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-segment="reserved"]')].map((node) => {
      const box = node.getBoundingClientRect();
      const left = node.closest('[role="group"]').getBoundingClientRect();
      return [box.left - left.left, box.top - left.top, box.width, box.height]
        .map(Math.round)
        .join();
    }),
  );

const inView = (page, selector) =>
  page.evaluate((query) => {
    const nav = [...document.querySelectorAll('nav')]
      .map((node) => node.getBoundingClientRect())
      .find((box) => box.height > 0 && box.height < 140 && box.bottom >= innerHeight - 4);
    const bottom = nav ? nav.top : innerHeight;
    return [...document.querySelectorAll(query)].every((node) => {
      const box = node.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= bottom + 1;
    });
  }, selector);

/** Planche courte : l'essai à 20 h 30 aux quatre largeurs, sombre puis clair. */
async function board(browser) {
  const image = (file) =>
    `data:image/png;base64,${fs.readFileSync(path.join(OUT, file)).toString('base64')}`;
  const rows = VIEWPORTS.map(
    ({ name }) =>
      `<h2>${name.split('x')[0]} px</h2><div class="${name.startsWith('1440') ? 'large' : ''}">${THEMES.map(
        (theme) => `<img src="${image(`${name}-${theme}-3-essai-20h30.png`)}">`,
      ).join('')}</div>`,
  ).join('');
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.setContent(
    `<style>body{margin:0;padding:16px;background:#777;font:14px sans-serif}h2{margin:12px 0 6px}
    div{display:flex;gap:12px;align-items:flex-start}img{width:calc(50% - 6px)}
    .large{flex-direction:column}.large img{width:100%}</style>${rows}`,
  );
  await page.screenshot({ path: path.join(OUT, 'planche.png'), fullPage: true });
  await page.close();
}

/** Le parcours du brief, sans jamais repositionner la page entre deux gestes. */
async function journey(browser, options, name) {
  const run = await open(browser, options);
  const { page, press, shot, state } = run;
  const confirm = page.getByRole('button', { name: /^Confirmer/ });
  const steps = [];
  const step = async (label) => {
    await shot(`${name}-${steps.length + 1}-${label}`);
    steps.push({ label, scrollY: await page.evaluate(() => scrollY) });
  };
  await step('carnet');
  const asked = '20 h · 8 pers. · Sarah B.';
  assert.equal((await tagLayout(page, asked)).inside, true, 'étiquette avant tout geste');
  const focus = {};
  const before = await fixedPoints(page);
  await press(page.getByRole('button', { name: REQUEST }));
  await page.locator('[data-request-sheet]').waitFor();
  await step('demande-20h');
  focus.ouverture = await focused(page);
  assert.equal(await confirm.innerText(), 'Confirmer à 20 h');
  assert(await inView(page, '[data-service-sheet] button'), 'geste hors écran');
  assert.equal(await hourOf(page, /^Heure demandée/), '20:00');
  await press(page.getByRole('button', { name: 'Comparer à 20 h 30' }));
  await step('essai-20h30');
  focus.essai = await focused(page);
  const tried = await tagLayout(page, 'Essai 20 h 30 · demandé 20 h');
  assert.deepEqual([tried.inside, tried.truncated, tried.coversNow], [true, false, 0]);
  assert.equal(await hourOf(page, /^Heure demandée/), '20:00');
  assert.equal(await hourOf(page, 'Comparer à 20 h 30'), '20:30');
  assert.deepEqual(await hourOverlaps(page), [], 'heures superposées');
  const narrowest = await page.evaluate(() =>
    Math.min(
      ...[...document.querySelectorAll('[data-service-sheet] button[aria-pressed]')].map(
        (node) => node.getBoundingClientRect().width,
      ),
    ),
  );
  assert(narrowest >= 40, `colonne tactile de ${narrowest} px`);
  assert(
    await page.evaluate(() => {
      const sheet = document.querySelector('[data-request-sheet]');
      return sheet.scrollWidth <= sheet.clientWidth;
    }),
    'la feuille sort de sa carte',
  );
  assert.equal(await confirm.count(), 0, 'confirmation possible depuis une autre heure');
  assert.deepEqual(await fixedPoints(page), before, 'la frise a bougé');
  assert(await inView(page, '[data-service-sheet] button'), 'geste hors écran');
  await press(page.getByRole('button', { name: 'Revenir à 20 h' }));
  await step('retour-demande');
  focus.retour = await focused(page);
  assert.equal((await tagLayout(page, asked)).inside, true);
  assert.equal((state.writes ?? []).length, 0);
  await press(page.getByRole('button', { name: 'Carnet actuel' }));
  await step('retour-carnet');
  focus.carnet = await focused(page);
  for (const [moment, name] of Object.entries(focus))
    assert(name !== 'body', `focus perdu : ${moment}`);
  assert.equal(steps.at(-1).scrollY, steps[0].scrollY, 'position de lecture perdue');
  assert.equal((state.writes ?? []).length, 0, 'écriture pendant l’exploration');
  log.measurements[name] = {
    steps,
    overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
    narrowestColumn: Math.round(narrowest),
    focus,
    writes: state.writes ?? [],
  };
  assert.equal(log.measurements[name].overflow, false, 'débordement');
  return run;
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE });
  const failures = [];
  const only = process.argv[2];
  // Quatre contextes isolés à la fois : la recette complète tient en moins d'une minute.
  const queue = [];
  const check = (label, work) => {
    if (!only || label.includes(only)) queue.push(() => attempt(label, work));
  };
  const attempt = async (label, work) => {
    try {
      await work();
      // eslint-disable-next-line no-console
      console.log('ok  ', label);
    } catch (error) {
      failures.push(label);
      // eslint-disable-next-line no-console
      console.log('ÉCHEC', label, error.message.split('\n').slice(0, 4).join(' | '));
    }
  };

  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      check(`parcours ${viewport.name} ${theme}`, async () => {
        const run = await journey(browser, { ...viewport, theme }, `${viewport.name}-${theme}`);
        await run.context.close();
      });
    }
  }

  for (const [key, { tag }] of Object.entries(VARIANTS)) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        check(`lisibilité ${key} ${viewport.name} ${theme}`, async () => {
          const state = {};
          const run = await open(browser, { ...viewport, theme, scenario: key, state });
          const layout = await tagLayout(run.page, tag);
          log.measurements[`lisibilité ${key} ${viewport.name} ${theme}`] = layout;
          if (viewport.width === 375 || (viewport.width === 1440 && theme === 'dark')) {
            await run.shot(`${viewport.name}-${theme}-lisibilite-${key}`);
          }
          assert.deepEqual(
            { ...layout, truncated: false },
            { inside: true, coversNow: 0, essentialFits: true, truncated: false },
            JSON.stringify(layout),
          );
          assert.equal((state.writes ?? []).length, 0);
          await run.context.close();
        });
      }
    }
  }

  check('confirmation unique', async () => {
    const state = { acceptWrite: true };
    const run = await open(browser, { width: 390, height: 844, state });
    await run.press(run.page.getByRole('button', { name: REQUEST }));
    await run.page.getByRole('button', { name: 'Confirmer à 20 h' }).dblclick();
    await run.page.waitForTimeout(1200);
    await run.shot('390x844-confirmee');
    log.measurements['confirmation unique'] = { writes: state.writes };
    assert.deepEqual(state.writes, [EXPECTED_WRITE]);
    await run.context.close();
  });

  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    check(`conflit ${width}`, async () => {
      const state = { conflict: 'size' };
      const run = await open(browser, { width, height, state });
      await run.press(run.page.getByRole('button', { name: REQUEST }));
      await run.press(run.page.getByRole('button', { name: 'Confirmer à 20 h' }));
      await run.page
        .getByText(/Cette demande a changé/)
        .first()
        .waitFor();
      await run.page.getByRole('button', { name: /, 6 personnes à 20 h$/ }).waitFor();
      await run.shot(`${width}x${height}-conflit`);
      assert.equal(await run.page.locator('[data-request-sheet]').count(), 0);
      assert.equal(await run.page.getByRole('button', { name: /^Confirmer/ }).count(), 0);
      await run.page.waitForTimeout(800);
      const focus = await focused(run.page);
      log.measurements[`conflit ${width}`] = { writes: state.writes, focus };
      assert.deepEqual(state.writes, [EXPECTED_WRITE], 'relance automatique');
      assert.notEqual(focus, 'body', 'focus perdu après le conflit');
      await run.context.close();
    });

    check(`conflit heure ${width}`, async () => {
      const state = { conflict: 'time' };
      const run = await open(browser, { width, height, state });
      await run.press(run.page.getByRole('button', { name: REQUEST }));
      await run.press(run.page.getByRole('button', { name: 'Confirmer à 20 h' }));
      await run.page
        .getByText(/Cette demande a changé/)
        .first()
        .waitFor();
      await run.page.getByRole('button', { name: /, 8 personnes à 20 h 30$/ }).waitFor();
      await run.shot(`${width}x${height}-conflit-heure`);
      assert.equal(await run.page.locator('[data-request-sheet]').count(), 0);
      assert.equal(await run.page.getByRole('button', { name: /^Confirmer/ }).count(), 0);
      await run.page.waitForTimeout(800);
      const focus = await focused(run.page);
      log.measurements[`conflit heure ${width}`] = { writes: state.writes, focus };
      assert.deepEqual(state.writes, [EXPECTED_WRITE], 'relance automatique');
      assert.notEqual(focus, 'body', 'focus perdu après le conflit');
      await run.context.close();
    });

    for (const [server, message] of [
      ['restaurée', 'Confirmation indisponible. Actualisez le carnet avant de réessayer.'],
      [
        'perdue',
        'Nous ne savons pas si la confirmation est passée. Vérifiez le carnet avant de réessayer.',
      ],
    ]) {
      check(`serveur ${server} ${width}`, async () => {
        const state = { server };
        const run = await open(browser, { width, height, state });
        await run.press(run.page.getByRole('button', { name: REQUEST }));
        await run.press(run.page.getByRole('button', { name: 'Confirmer à 20 h' }));
        await run.page.getByText(message).waitFor();
        await run.page.waitForTimeout(800);
        await run.shot(`${width}x${height}-serveur-${server}`);
        const focus = await focused(run.page);
        assert.equal(await run.page.getByRole('button', { name: /^Confirmer/ }).count(), 0);
        await run.press(run.page.getByRole('button', { name: 'Actualiser le carnet' }));
        await run.page.getByText(message).waitFor({ state: 'detached' });
        await run.page.waitForTimeout(500);
        const after = await focused(run.page);
        log.measurements[`serveur ${server} ${width}`] = { writes: state.writes, focus, after };
        assert.deepEqual(state.writes, [EXPECTED_WRITE], 'second envoi');
        assert.notEqual(focus, 'body', 'focus perdu après l’échec');
        assert.notEqual(after, 'body', 'focus perdu après la relecture');
        await run.context.close();
      });
    }

    check(`demande à 20 h 05 ${width}`, async () => {
      const state = {};
      const run = await open(browser, { width, height, scenario: 'at2005', state });
      await run.press(run.page.getByRole('button', { name: /à 20 h 05$/ }));
      await run.page.locator('[data-request-sheet]').waitFor();
      await run.shot(`${width}x${height}-demande-20h05`);
      assert.equal(await hourOf(run.page, /^Heure demandée/), '20:00');
      assert.equal((await tagLayout(run.page, '20 h 05 · 8 pers. · Sarah B.')).truncated, false);
      assert.match(await run.page.locator('[data-request-sheet]').innerText(), /20 h 05/);
      assert.equal(
        await run.page.getByRole('button', { name: /^Confirmer/ }).innerText(),
        'Confirmer à 20 h 05',
      );
      assert.deepEqual(await hourOverlaps(run.page), []);
      assert.equal((state.writes ?? []).length, 0);
      await run.context.close();
    });
  }

  check('traitée ailleurs', async () => {
    const state = { acceptWrite: true };
    const run = await open(browser, { width: 390, height: 844, state });
    await run.press(run.page.getByRole('button', { name: REQUEST }));
    state.treatedElsewhere = true;
    await run.press(run.page.getByRole('button', { name: 'Confirmer à 20 h' }));
    await run.page.getByText(/Rien n’a été confirmé/).waitFor();
    await run.shot('390x844-traitee-ailleurs');
    assert.equal((state.writes ?? []).length, 0);
    await run.context.close();
  });

  check('clavier', async () => {
    const run = await open(browser, { width: 1440, height: 900 });
    const { page } = run;
    await page.getByRole('button', { name: REQUEST }).focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-request-sheet]').waitFor();
    // Le focus rejoint l'heure demandée juste après l'ouverture.
    await page.waitForFunction(() =>
      document.activeElement.getAttribute('aria-label')?.startsWith('Heure demandée'),
    );
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Revenir à 20 h' }).waitFor();
    await run.shot('1440x900-clavier');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-request-sheet]').count(), 0);
    assert.match(
      await page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? ''),
      REQUEST,
    );
    await run.context.close();
  });

  check('depuis attention', async () => {
    const run = await open(browser, { width: 390, height: 844 });
    await run.press(run.page.getByRole('button', { name: /Voir l’impact/ }));
    await run.page.locator('[data-request-sheet]').waitFor();
    await run.shot('390x844-depuis-attention');
    assert.equal(await run.page.getByRole('button', { name: /^Confirmer/ }).count(), 1);
    assert(await inView(run.page, '[data-service-sheet] button'), 'geste hors écran');
    await run.context.close();
  });

  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    for (const scenario of [
      'emptyNoRequest',
      'empty',
      'calm',
      'busy',
      'partial',
      'detailError',
      'readOnly',
      'finished',
    ]) {
      check(`état ${scenario} ${width}`, async () => {
        const run = await open(browser, { width, height, scenario });
        await run.shot(`${width}x${height}-etat-${scenario}`);
        const request = run.page.getByRole('button', { name: REQUEST });
        if (await request.count()) {
          await run.press(request);
          await run.page.locator('[data-request-sheet]').waitFor();
          const compare = run.page.getByRole('button', { name: 'Comparer à 20 h 30' });
          if (scenario !== 'readOnly') await run.press(compare);
          await run.page.locator('[data-request-sheet] summary').click();
          await run.shot(`${width}x${height}-etat-${scenario}-ouvert`);
          assert.equal(await run.page.getByRole('button', { name: /^Confirmer/ }).count(), 0);
        } else if (scenario === 'calm') {
          await run.press(run.page.getByRole('button', { name: /^20 h/ }).first());
          await run.shot(`${width}x${height}-etat-calm-detail`);
        }
        assert(
          !(await run.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)),
          'débordement',
        );
        await run.context.close();
      });
    }
  }

  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) await queue.shift()();
    }),
  );
  if (!only) await board(browser);
  await browser.close();
  fs.writeFileSync(
    path.join(OUT, only ? `journal-cible-${only.replace(/\W+/g, '-')}.json` : 'journal.json'),
    `${JSON.stringify(
      { ...log, filter: only ?? null, networkRequests: undefined, failures },
      null,
      2,
    )}\n`,
  );
  // eslint-disable-next-line no-console
  console.log(failures.length ? `${failures.length} échec(s)` : 'tout est vert', log.limits);
  process.exitCode = failures.length ? 1 : 0;
})();
