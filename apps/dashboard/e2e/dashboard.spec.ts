import { test, expect, type Page } from '@playwright/test';
import { mockPilotageApi } from './support/pilotage-fixtures';

/**
 * Garde-fou non-régression du dashboard Suppernote — Pilotage V2.
 *
 * Contexte : deux incidents client-visibles ont eu lieu en juillet 2026 :
 *  1. Un header analytics chevauchait les widgets à cause d'une règle CSS
 *     globale `header { position: fixed }` dans globals.css.
 *  2. Le dashboard affichait un état Error car toutes les requêtes API étaient
 *     rate-limitées comme venant de 127.0.0.1 (proxy Next.js).
 *
 * Depuis Pilotage V2, la page `/dashboard` est alimentée par les endpoints réels
 * (`/dashboard/service-context`, `/decisions*`, `/calls/performance`, `/dashboard/stats`,
 * `/dashboard/analytics`, `/dashboard/recent-activity`) et n'affiche plus de données
 * fictives en dur. Les tests interceptent `/api/proxy/**` avec les fixtures isolées
 * du Lot E (`preuves/lot-e/fixtures/scenarios.json`, aucune PII) : aucune API n'est
 * requise, aucune écriture n'est possible.
 *
 * Vérifié sur 3 viewports (iPhone 13, iPad Mini, desktop 1440px) :
 *  - le header Pilotage ne chevauche pas la première dimension (pas de position fixed) ;
 *  - les quatre dimensions s'affichent avec les données réelles du scénario, sans erreur ;
 *  - la frise ouvre/ferme son détail au clic et au clavier, sans écriture ;
 *  - la simulation « Voir l'impact » reste locale (zéro écriture) et se referme par Retour ;
 *  - les définitions s'ouvrent au clavier et rendent le focus ;
 *  - l'approfondissement analytique réutilise les graphiques et les canaux existants.
 */

async function openDashboard(page: Page, scenarioId = 'pendant-diner') {
  const mock = await mockPilotageApi(page, scenarioId);
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Pilotage' })).toBeVisible();
  const firstDimension = page.getByRole('region', { name: 'Mon restaurant aujourd’hui' });
  await expect(firstDimension).toBeVisible();
  await expect(firstDimension).toContainText('couverts encore attendus');
  return mock;
}

test.describe('Dashboard /dashboard — Pilotage V2, stabilité et non-régression', () => {
  let writes: string[] = [];

  test.beforeEach(async ({ page }) => {
    const mock = await openDashboard(page);
    writes = mock.writes;
  });

  test('le header Pilotage ne chevauche pas la première dimension', async ({ page }) => {
    const header = page.locator('header', { hasText: 'Pilotage' });
    await expect(header).toBeVisible();
    const position = await header.evaluate((el) => window.getComputedStyle(el).position);
    expect(position).not.toBe('fixed');
    expect(position).not.toBe('absolute');

    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();
    const firstDimension = page.getByRole('region', { name: 'Mon restaurant aujourd’hui' });
    const dimensionBox = await firstDimension.boundingBox();
    expect(dimensionBox).not.toBeNull();
    expect(dimensionBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height - 1);
  });

  test('les quatre dimensions s’affichent avec les données du scénario, sans état d’erreur', async ({
    page,
  }) => {
    const today = page.getByRole('region', { name: 'Mon restaurant aujourd’hui' });
    await expect(today).toContainText('couverts encore attendus');
    await expect(today).toContainText('Arrivées par demi-heure');

    const decisions = page.getByRole('region', { name: 'Ce qui mérite mon attention' });
    await expect(decisions).toContainText(/4 personnes à/);
    await expect(decisions.getByRole('button', { name: 'Voir l’impact' })).toBeVisible();

    await expect(page.getByRole('region', { name: 'Avec Suppernote' })).toContainText(
      'appels reçus depuis minuit',
    );

    const health = page.getByRole('region', { name: 'La santé de mon restaurant' });
    await expect(health).toContainText('Réservations prises');
    await expect(health).toContainText('102');

    await expect(page.getByRole('button', { name: /Réessayer/ })).toHaveCount(0);
    await expect(page.getByText('Indicateurs indisponibles pour le moment')).toHaveCount(0);
    // Aucun sélecteur de date/heure de démonstration, aucune duplication de région santé.
    expect(
      await page
        .locator('input[type="date"], input[type="time"], input[type="datetime-local"]')
        .count(),
    ).toBe(0);
    await expect(page.getByRole('region', { name: 'La santé de mon restaurant' })).toHaveCount(1);
  });

  test('la frise ouvre le détail au clic et le referme au clavier sans perdre le focus', async ({
    page,
  }) => {
    const slot = page.getByRole('button', { name: /^19 h · 9 couverts/ });
    await slot.click();
    const detail = page.getByRole('region', { name: 'Détail du créneau de 19 h' });
    await expect(detail).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
    await expect(slot).toBeFocused();
  });

  test('la simulation « Voir l’impact » reste locale (zéro écriture) et Carnet actuel restaure le focus', async ({
    page,
  }) => {
    const impact = page.getByRole('button', { name: /Voir l’impact/ });
    await impact.click();
    const sheet = page.getByRole('group', { name: 'Examen de la demande' });
    await expect(sheet).toBeVisible();
    const confirm = page.getByRole('button', { name: /^Confirmer à/ });
    await expect(confirm).toBeVisible();
    await page
      .getByRole('button', { name: /^Comparer à/ })
      .first()
      .click();
    await expect(confirm).toHaveCount(0);
    expect(writes).toEqual([]);
    await page.getByRole('button', { name: 'Carnet actuel' }).click();
    await expect(impact).toBeVisible();
    await expect(impact).toBeFocused();
    expect(writes).toEqual([]);
  });

  test('les définitions s’ouvrent depuis le chiffre concerné au clavier', async ({ page }) => {
    const help = page.getByRole('button', { name: 'Comprendre CA estimé', exact: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await help.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'CA estimé', exact: true });
    await expect(dialog.getByText(/ne mesure ni les encaissements/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(help).toBeFocused();
  });

  test('la période ne présente qu’une seule synthèse chiffrée et l’approfondissement réutilise les graphiques', async ({
    page,
  }) => {
    await expect(page.getByRole('region', { name: 'Indicateurs clés' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Activité Suppernote' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Analyser l’impact' })).toHaveCount(0);
    // Les graphiques restent disponibles, chargés à la demande dans l'approfondissement.
    await expect(page.getByRole('heading', { name: 'Réservations et couverts' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Approfondir' }).click();
    await expect(page.getByRole('heading', { name: 'Réservations et couverts' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('.recharts-surface').first()).toBeVisible();
    const chart = page
      .getByRole('heading', { name: 'Réservations et couverts' })
      .locator('..')
      .locator('..');
    const channels = page.getByRole('region', { name: 'Réservations par canal', exact: true });
    await expect(channels).toBeVisible();
    const chartBox = (await chart.boundingBox())!;
    const channelBox = (await channels.boundingBox())!;
    if (page.viewportSize()!.width >= 1280) {
      expect(chartBox.width).toBeGreaterThan(channelBox.width);
    } else {
      expect(chartBox.y).toBeLessThan(channelBox.y);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
  });
});

const isRemoteTarget = Boolean(process.env.PLAYWRIGHT_BASE_URL);

test.describe('Espace administration Suppernote — preview local', () => {
  test.skip(isRemoteTarget, 'Le mock API ne crée pas de session Clerk sur un serveur distant.');
  async function mockOperatorAccess(page: Page, allowed: boolean) {
    await page.route('**/api/proxy/admin/access', async (route) => {
      if (allowed) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ allowed: true }),
        });
        return;
      }

      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Suppernote operator access required' }),
      });
    });
  }

  async function mockOperatorOverview(page: Page) {
    await page.route('**/api/proxy/admin/provisioning/restaurants', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ count: 0, restaurants: [] }),
      }),
    );
    await page.route('**/api/proxy/admin/demo-requests/summary', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ byStatus: { NEW: 2 }, notificationUnconfirmed: 1 }),
      }),
    );
    await page.route('**/api/proxy/admin/onboarding-funnel/cohort', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ funnel: { timeToFirstReservation: { pending: 1 } } }),
      }),
    );
    await page.route('**/api/proxy/admin/usage/margin**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ rows: [{ unpricedEventCount: 3 }] }),
      }),
    );
  }

  test('ouvre un shell séparé sans contexte restaurant', async ({ page }) => {
    await mockOperatorAccess(page, true);
    await mockOperatorOverview(page);
    await page.goto('/admin', { waitUntil: 'networkidle' });

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('heading', { name: 'Espace administration' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Vue générale' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'À traiter' })).toBeVisible();
    await expect(page.locator('main a[href="/admin/demo-requests"]')).toBeVisible();
    await expect(page.locator('main a[href="/admin/onboarding"]')).toBeVisible();
    await expect(page.locator('main a[href="/admin/margin"]')).toBeVisible();
    await expect(page.getByText('Chez Suppernote HQ')).toHaveCount(0);
  });

  test('redirige une ancienne URL opérateur vers le nouvel espace', async ({ page }) => {
    await mockOperatorAccess(page, true);
    await page.goto('/dashboard/admin/margin', { waitUntil: 'networkidle' });

    await expect(page).toHaveURL(/\/admin\/margin$/);
    await expect(page.getByRole('heading', { name: 'Espace administration' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Coût opérationnel' })).toBeVisible();
  });

  test('renvoie un compte restaurant vers son dashboard', async ({ page }) => {
    await mockOperatorAccess(page, false);
    await page.goto('/admin', { waitUntil: 'domcontentloaded' });

    await page.waitForURL('**/dashboard', { timeout: 15_000 });
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Pilotage' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Admin Suppernote' })).toHaveCount(0);
  });
});

test.describe('Accès opérateur distant sans session', () => {
  test.skip(!isRemoteTarget, 'Ce contrôle exige le middleware Clerk réellement déployé.');

  for (const path of ['/admin', '/admin/provisioning', '/dashboard/admin/margin']) {
    test(`protège ${path} malgré un faux résultat API côté navigateur`, async ({ page }) => {
      await page.route('**/api/proxy/admin/access', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ allowed: true }),
        }),
      );
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
      await expect(page.getByRole('heading', { name: 'Ravis de vous revoir' })).toBeVisible();
      await expect(
        page.getByRole('textbox', { name: 'Adresse e-mail', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Espace administration' })).toHaveCount(0);
    });
  }
});
