import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

/**
 * Fixtures isolées pour les tests E2E de Pilotage V2 (page `/dashboard`).
 *
 * Source unique : `docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json`
 * (26+ scénarios synthétiques, aucune PII, aucun sélecteur de date/heure dans l'UI).
 * Toutes les requêtes `/api/proxy/**` sont interceptées : aucune API n'est requise,
 * aucune donnée réelle n'est lue ni modifiée, aucune écriture n'est possible.
 */

type ScenarioRouteError = { status: number; body: unknown };

export type PilotageScenario = {
  id: string;
  label?: string;
  description?: string;
  role?: string;
  routes: Record<string, unknown>;
  errors?: Record<string, ScenarioRouteError>;
  delaysMs?: Record<string, number>;
};

type FixturesFile = { scenarios: Record<string, PilotageScenario> };

const FIXTURES_PATH = path.resolve(
  __dirname,
  '../../../../docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json',
);

const DEMO_SITE = 'e2e-pilotage-site';

function json(status: number, body: unknown) {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  };
}

function sitesPayload(role: string) {
  return {
    accountId: 'org_e2e',
    activeSiteId: DEMO_SITE,
    sites: [
      {
        id: DEMO_SITE,
        name: 'Chez Suppernote',
        siteStatus: 'ACTIVE',
        isPrimary: true,
        role,
      },
    ],
  };
}

/** Routes de layout (hors pilotage) : réponses minimales ou 404, jamais l'API réelle. */
function layoutResponse(pathname: string, role: string): { status: number; body: unknown } | null {
  if (pathname === 'restaurants/sites') return { status: 200, body: sitesPayload(role) };
  if (pathname === 'admin/access') return { status: 403, body: { error: 'forbidden' } };
  if (pathname === 'billing/status') return { status: 200, body: {} };
  if (pathname === 'restaurant/onboarding') return { status: 404, body: { error: 'not mocked' } };
  if (/^restaurants\/[^/]+\/floor-plans$/.test(pathname)) return { status: 200, body: [] };
  if (/^restaurants\/[^/]+$/.test(pathname)) {
    return { status: 200, body: { id: 'e2e-demo-restaurant', name: 'Chez Suppernote' } };
  }
  if (pathname.startsWith('companion/tonight'))
    return { status: 404, body: { error: 'not mocked' } };
  if (pathname.startsWith('v2/reservations/'))
    return { status: 404, body: { error: 'not mocked' } };
  return null;
}

function matchScenarioKey(scenario: PilotageScenario, pathname: string, search: string) {
  const full = pathname + search;
  if (full in scenario.routes || scenario.errors?.[full]) return full;
  if (pathname === 'decisions') {
    if (search.includes('category=ACTION_REQUIRED')) {
      return 'decisions?category=ACTION_REQUIRED&limit=10';
    }
    if (search.includes('category=SUGGESTION')) return 'decisions?category=SUGGESTION&limit=3';
  }
  // Repli rétro-compatible du front (`?date=…&serviceId=…`) : on reste sur la fixture.
  if (pathname === 'dashboard/service-context') return 'dashboard/service-context';
  if (pathname === 'dashboard/stats') return 'dashboard/stats?period=7d';
  if (pathname === 'dashboard/analytics') return 'dashboard/analytics?period=7d';
  for (const key of Object.keys(scenario.routes)) {
    if (key.split('?')[0] === pathname) return key;
  }
  return null;
}

/**
 * Installe l'interception `/api/proxy/**` pour un scénario donné et retourne le compteur
 * des écritures observées (doit rester à 0 tant qu'aucune confirmation n'est cliquée).
 */
export async function mockPilotageApi(page: Page, scenarioId = 'pendant-diner') {
  const fixtures = JSON.parse(fs.readFileSync(FIXTURES_PATH, 'utf8')) as FixturesFile;
  const scenario = fixtures.scenarios[scenarioId];
  if (!scenario) throw new Error(`Scénario Pilotage inconnu : ${scenarioId}`);
  const role = scenario.role ?? 'OWNER';
  const writes: string[] = [];

  await page.route('**/api/proxy/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = decodeURIComponent(url.pathname.replace(/^\/api\/proxy\/?/, ''));
    const method = request.method();
    if (method !== 'GET') writes.push(`${method} /${pathname}`);

    const key = matchScenarioKey(scenario, pathname, url.search);
    if (key) {
      const delay = scenario.delaysMs?.[key];
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const error = scenario.errors?.[key];
      if (error) {
        await route.fulfill(json(error.status, error.body));
        return;
      }
      await route.fulfill(json(200, scenario.routes[key]));
      return;
    }

    const layout = layoutResponse(pathname, role);
    if (layout) {
      await route.fulfill(json(layout.status, layout.body));
      return;
    }

    await route.fulfill(json(404, { error: 'not mocked' }));
  });

  return { writes, scenario };
}
