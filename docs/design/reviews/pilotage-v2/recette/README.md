# Recette QA — Pilotage V2 : procédure reproductible (préparée par le Lot G)

> Ce dossier **n'est pas** le rapport QA. Il fournit la procédure, les fixtures et le script pour que la carte QA (`t_8e6ef88a`) produise `04-QA-REPORT.md`, les 15 captures finales et la planche contact sans repartir de zéro.

## 1. Prérequis et garde-fous

- Dashboard local : `http://localhost:3000/dashboard` (200).
- API locale : `http://127.0.0.1:4000/health` (200) — utilisée **en lecture seule** (GET) pour les appels de layout hors fixtures.
- PG17 `sokar_preview` sur **5433** : non modifiée. Ne pas toucher Hindsight (5432). Aucune donnée réelle modifiée.
- Fixtures : `preuves/lot-e/fixtures/scenarios.json` (**27 scénarios**, aucune PII, aucun sélecteur d'heure dans l'UI).
- Script : `recette/capture-15-situations.cjs` (interception `/api/proxy/**`, 0 écriture).
- Navigateur : Chromium headless Playwright 1.61.1. Le script utilise par défaut `~/Library/Caches/ms-playwright/chromium_headless_shell-1234/...` ; sur un autre poste : `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/chemin/chrome-headless-shell node …` (ou `pnpm --filter @suppernote/dashboard exec playwright install chromium`).
- Thème clair/sombre : la clé `localStorage` est `sokar-dashboard-theme` (`dark`/`light`), appliquée par le script.

## 2. Commande de capture

```zsh
# 14 situations sur fixtures (2 à 7, 9 à 15) — 1440×900 sombre/clair + 390×844 sombre :
node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs

# Ciblé :
node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs --only=2,3,14

# Matrice complète 5 formats × 2 thèmes (1440×900, 1280×800, 820×1180, 390×844, 375×812) :
node docs/design/reviews/pilotage-v2/recette/capture-15-situations.cjs --full

# Sortie par défaut : docs/design/reviews/pilotage-v2/captures/qa-wip/
# Dossier personnalisé : --out=/chemin/sortie
```

Sortie : PNG viewport (`<n°>-<slug>[-recupere]-<viewport>-<theme>.png`) + `capture-log.json` (`checks.writes`, `checks.overflow`, `checks.timeControls`, `network.proxyRequests`).

Régénérer les fixtures depuis les builders TS si besoin :

```zsh
pnpm --filter @suppernote/api exec tsx \
  /Users/hamza/Projects/Suppernote/apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/export-scenarios.ts
```

## 3. Les 15 situations (§19 du prompt)

| #   | Situation                                | Scénario / source                                                | Interaction                                                                           | Formats / thèmes                  |
| --- | ---------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | Pilotage avant modification              | `captures/avant/*.png` (Lot A, 10 captures 5 formats × 2 thèmes) | —                                                                                     | existant                          |
| 2   | Matin                                    | `avant-dejeuner` (Préparer, 10:30)                               | —                                                                                     | défaut (`--full` pour la matrice) |
| 3   | Déjeuner en cours                        | `pendant-dejeuner` (Accompagner, 12:45 — **ajouté Lot G**)       | —                                                                                     | défaut                            |
| 4   | Préparation du dîner                     | `avant-diner` (Anticiper, 17:30)                                 | —                                                                                     | défaut                            |
| 5   | Fermeture                                | `restaurant-ferme` (Comprendre)                                  | —                                                                                     | défaut                            |
| 6   | Intervention principale                  | `pendant-diner`                                                  | scroll sur `#pilotage-primary-decision-title`                                         | défaut                            |
| 7   | Simulation d'une réservation             | `pendant-diner`                                                  | clic `Voir l’impact` → attend « si vous acceptez »                                    | défaut                            |
| 8   | Confirmation réussie sur données isolées | **base isolée `sokar_lotc_fixture`** (voir § 4)                  | confirmation réelle (PATCH) via `preuves/lot-c/capture-scenario-lotc.cjs`             | 1440×900 sombre/clair, 390×844    |
| 9   | Détail d'un service                      | `pendant-diner`                                                  | clic `Service 19:00 – 23:00` → attend « Créneaux d’arrivée »                          | défaut                            |
| 10  | Journal d'activité                       | `pendant-diner`                                                  | clic `Journal` → attend le dialogue                                                   | défaut                            |
| 11  | Performances approfondies                | `pendant-diner`                                                  | clic `Approfondir` → attend « Réservations et couverts » + recharts                   | défaut                            |
| 12  | Restaurant sans activité                 | `aucune-activite`                                                | —                                                                                     | défaut                            |
| 13  | Journée très chargée                     | `tres-charge`                                                    | —                                                                                     | défaut                            |
| 14  | État d'erreur et récupération            | `erreur-decisions` (summary 503)                                 | capture erreur, puis clic `Réessayer` → capture `-recupere` (summary `pendant-diner`) | défaut                            |
| 15  | Mode lecture seule                       | `read-only` (READ_ONLY)                                          | —                                                                                     | défaut                            |

La carte QA choisit sa matrice finale et ses noms de fichiers (`captures/apres/` + planche contact) ; le script ne prétend pas produire les livrables QA.

## 4. Situation 8 — confirmation sur données isolées

Le script fixtures n'écrit jamais (garde `checks.writes = 0`). Pour une confirmation **réelle** sans toucher aux données réelles, réutiliser la procédure du Lot C :

1. Base isolée PG17 5433 `sokar_lotc_fixture` (copie de `sokar_preview`) + seed `preuves/lot-c/fixture-seed-hors-ligne.sql` (5 réservations `CONFIRMED` = 34 couverts, 1 `PENDING` 8 pers. à 20:00 avec empreinte `AUTHORIZED`, etc.).
2. API isolée sur `127.0.0.1:4100` branchée sur cette base (lecture/écriture limitée à la base isolée).
3. Script existant : `node docs/design/reviews/pilotage-v2/preuves/lot-c/capture-scenario-lotc.cjs` (aperçu simulation = 0 écriture, `Retour` = 0 écriture, 1 seul `PATCH /reservations/a0000000-…-000000000001` `{status:"CONFIRMED"}` au clic de confirmation, toast « Réservation confirmée. »).
4. Réinitialiser la base isolée après capture (le seed commence par les `DELETE` idempotents).

Alternative sans base isolée (moins fidèle) : intercepter le `PATCH /reservations/:id` dans un handler de test et servir un résumé mis à jour — à signaler comme simulé.

## 5. Routes interceptées (fixtures)

| Route (`/api/proxy/` retiré)                                          | Source                                                                           |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `dashboard/service-context`                                           | `scenario.routes` (repli `?date=…&serviceId=…` servi par la même fixture)        |
| `decisions/summary`                                                   | `scenario.routes` ou `scenario.errors` (503/403)                                 |
| `decisions?category=ACTION_REQUIRED&limit=10` / `…SUGGESTION&limit=3` | `scenario.routes`                                                                |
| `calls/performance?periode=today`                                     | `scenario.routes`                                                                |
| `dashboard/recent-activity?limit=10`                                  | `scenario.routes`                                                                |
| `dashboard/stats?period=7d`                                           | `scenario.routes` ou `scenario.errors` (503/403)                                 |
| `dashboard/analytics?period=7d`                                       | `scenario.routes` ou `scenario.errors`                                           |
| `entitlements`                                                        | `scenario.routes`                                                                |
| `restaurants/sites`                                                   | rôle simulé (`OWNER` par défaut ; `STAFF`/`READ_ONLY` pour les scénarios dédiés) |

Toute autre requête de layout est relayée en GET vers `http://127.0.0.1:4000` (journalisée dans `capture-log.json → network.external`). Toute méthode non-GET est comptée dans `network.writes` (doit rester à 0).

## 6. Contrôles attendus

- `checks.writes === 0` (hors situation 8 isolée).
- `checks.overflow === []` (`scrollWidth === innerWidth` à chaque capture).
- `checks.timeControls === 0` (aucun `input[type=date|time|datetime-local]`).
- Aucun libellé de scénario/fixture visible, aucune PII dans les captures ni les logs.
- Limite connue de fixture : `calls/performance?periode=7d` n'est pas dans `scenarios.json` ; l'approfondissement retombe sur l'API locale (`Aucun appel sur cette période`) alors que l'en-tête « Réservations téléphone » vient de `dashboard/stats` — écart de fixture documenté (`02-DESIGN-DECISIONS.md` §15.6), pas un défaut d'interface.

## 7. Captures « avant »

Référence : `docs/design/reviews/pilotage-v2/captures/avant/` (10 PNG 1440/1280/820/390/375 × sombre/clair + `capture-log.json`) et `captures/frise/` (comparatif de la frise).
