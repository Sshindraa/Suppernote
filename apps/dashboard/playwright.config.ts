import { defineConfig, devices } from '@playwright/test';

/**
 * Configuration Playwright pour le dashboard Suppernote.
 *
 * Deux familles de tests E2E :
 *
 *  1. Tests fonctionnels (dashboard.spec.ts) — 3 viewports :
 *     - vérifient que /dashboard se charge sans erreur,
 *     - que le header analytics ne chevauche pas les widgets,
 *     - que les KPIs/graphiques s'affichent.
 *
 *  2. Tests de régression visuelle (visual-regression.spec.ts) — 3 viewports :
 *     - capturent un screenshot de 6 pages critiques et le comparent à un
 *       baseline stocké dans e2e/__snapshots__/.
 *     - seuil de tolérance : 0.2 % de diff pixel (maxDiffPixelRatio: 0.002).
 *     - `pnpm test:visual` pour lancer uniquement ces tests.
 *     - `pnpm test:visual -- --update-snapshots` pour régénérer les baselines
 *       après un changement visuel intentionnel.
 *
 * Le dashboard tourne en dev sans clé Clerk (middleware bypass) → le rendu
 * utilise les données de démo (DEMO_ANALYTICS_BY_PERIOD), aucune API requise.
 * Les sous-pages (/dashboard/reservations, /calls, /gift-cards) restent en
 * état skeleton (loading) sans Clerk — c'est un état stable et déterministe.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 60_000,
  expect: {
    timeout: 15_000,
    // Seuil de tolérance pour les screenshots de régression visuelle :
    // 0.2 % de pixels peuvent différer entre le screenshot capturé et le
    // baseline. Cf. `maxDiffPixelRatio` dans toHaveScreenshot().
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.002,
      animations: 'disabled',
      caret: 'hide',
    },
  },

  // Les baselines sont stockés dans e2e/__snapshots__/ (via snapshotDir).
  // Playwright ajoute un suffixe plateforme (-darwin, -linux) par défaut.
  // En CI, un script copie les baselines -darwin vers -linux avant l'exécution
  // (voir ci.yml). Le seuil de 0.2 % absorbe les micro-différences de rendu
  // (anti-aliasing des fonts) entre plateformes.
  snapshotDir: 'e2e/__snapshots__',

  use: {
    // PLAYWRIGHT_BASE_URL permet de cibler un environnement distant (staging)
    // sans démarrer le dev server local. Utilisé par le workflow deploy-staging.
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    trace: 'on-first-retry',
    // Staging est fermé par mot de passe (nginx).
    httpCredentials: process.env.STAGING_BASIC_PASSWORD
      ? { username: 'suppernote', password: process.env.STAGING_BASIC_PASSWORD }
      : undefined,
    screenshot: 'only-on-failure',
  },

  projects: [
    // ── Tests fonctionnels (dashboard.spec.ts) ──
    {
      name: 'iphone-13',
      testIgnore: ['visual-regression.spec.ts'],
      use: {
        ...devices['iPhone 13'],
        // Force chromium : webkit n'est pas installé en CI (poids ~100 Mo).
        // L'émulation mobile (viewport + touch + UA) suffit pour valider le
        // rendu responsive du dashboard.
        defaultBrowserType: 'chromium',
      },
    },
    {
      name: 'ipad-mini',
      testIgnore: ['visual-regression.spec.ts'],
      use: {
        ...devices['iPad Mini'],
        defaultBrowserType: 'chromium',
      },
    },
    {
      name: 'desktop-1440',
      testIgnore: ['visual-regression.spec.ts'],
      use: { viewport: { width: 1440, height: 900 } },
    },

    // ── Tests de régression visuelle (visual-regression.spec.ts) ──
    // Les animations sont désactivées via `animations: 'disabled'` dans
    // expect.toHaveScreenshot + le CSS `e2e/visual-stability.css` injecté via
    // `stylePath` dans le test, qui neutralise aussi les transitions CSS.
    {
      name: 'visual-iphone-14',
      testMatch: ['visual-regression.spec.ts'],
      use: {
        // Les baselines conservent le suffixe historique `iphone-14`, mais
        // le contexte navigateur est bien celui d'un iPhone 13.
        ...devices['iPhone 13'],
        defaultBrowserType: 'chromium',
      },
    },
    {
      name: 'visual-ipad-mini',
      testMatch: ['visual-regression.spec.ts'],
      use: {
        ...devices['iPad Mini'],
        defaultBrowserType: 'chromium',
      },
    },
    {
      name: 'visual-desktop-1440',
      testMatch: ['visual-regression.spec.ts'],
      use: { viewport: { width: 1440, height: 900 } },
    },
  ],

  // webServer : démarre un serveur local pour les tests E2E.
  // Skip si PLAYWRIGHT_BASE_URL est défini (tests contre un environnement
  // distant comme staging — le serveur est déjà en ligne).
  //
  // En CI, on utilise le serveur standalone (production build) au lieu de
  // `next dev`. Le step Build du workflow CI a déjà produit .next/standalone/
  // — le serveur démarre en ~1s contre 60-90s pour `next dev` (compilation
  // JIT à la première requête). C'est la cause racine des timeouts E2E
  // (180s) observés en CI.
  //
  // Le standalone server ne copie pas auto .next/static → on le fait avant
  // de lancer le server (scripts/copy-static.sh est idempotent).
  //
  // En local, on garde `next dev` (hot reload, pas besoin de rebuild).
  ...(process.env.PLAYWRIGHT_BASE_URL
    ? {}
    : {
        webServer: {
          command: process.env.CI
            ? 'bash scripts/copy-static.sh && node .next/standalone/apps/dashboard/server.js'
            : 'pnpm dev',
          url: 'http://localhost:3000/dashboard',
          timeout: 60_000,
          reuseExistingServer: !process.env.CI,
          cwd: __dirname,
          env: {
            ...process.env,
            CI: '1', // bypass la garde-fou middleware sans clé Clerk
            // Le test fonctionnel du plan de salle utilise des réponses proxy mockées.
            // L'identifiant doit être disponible au build/client pour sortir du skeleton.
            NEXT_PUBLIC_DEMO_RESTAURANT_ID:
              process.env.NEXT_PUBLIC_DEMO_RESTAURANT_ID || 'e2e-demo-restaurant',
            NEXT_PUBLIC_DEMO_STAGING: process.env.NEXT_PUBLIC_DEMO_STAGING || 'true',
            PORT: '3000',
            HOSTNAME: '0.0.0.0', // IPv4+IPv6 — localhost résout en ::1 sur macOS
          },
        },
      }),
});
